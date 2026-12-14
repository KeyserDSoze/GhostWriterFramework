/**
 * The voice session: one object that owns a voice dialogue, so that nothing about it is scattered in refs of a component.
 *
 * State machine of what the author sees and hears:
 *   idle → listening → transcribing → waiting → streaming → speaking → ended → idle
 *   waiting|streaming|speaking → interrupted → idle (a tap), → error → idle (the model failed), paused ⇄ speaking (the author's pause)
 *
 * Signal tree. The session holds a root `AbortController` (aborted when the voice is closed). Each turn has TWO child controllers, because stopping the sound
 * and stopping the request are different acts (docs-internal/voice-review.md §4.5):
 *   - the AUDIO signal: the speech queue and the TTS requests of the turn hang from it (the queue makes a child per clip, and a child per waiting phrase).
 *     `stopAudio()` (a tap on the microphone, the author's voice over the answer in hands-free) aborts only this one: the sound stops, the pending syntheses and the
 *     waiting phrases are aborted and the sentences not yet spoken are dropped, but THE MODEL CALL KEEPS RUNNING and its written answer arrives in full;
 *   - the MODEL signal (`turn.signal`): the one the model call and its tools run with. Only `interrupt()` (the author's «Stop the request», the voice being closed, the
 *     media operation of the panel ending) aborts it, and with it the audio; the written text that already arrived stays where it is (the panel marks it interrupted).
 * Both follow the root signal and the media operation of the panel.
 *
 * Pure over ports (the speech engines, a clock, the texts): no DOM, no React, no globals except the default clock.
 */
import type { TurnSpeech } from "./engines";
import { createNarrationPolicy, omissionNotes, type NarrationLine, type NarrationPolicy } from "./narration";
import { DEFAULT_PHRASE_POLICY, createPhrasePicker, decidePhrase, mulberry32, type PhraseBags, type PhraseKind, type PhrasePicker, type PhrasePolicy, type PhraseRef, type PhraseTone, type Rng } from "./phrasePicker";
import { SentenceSegmenter, type Omission, type SegmenterLanguage, type SpeechClip } from "./sentenceSegmenter";
import { SpeechQueue, systemClock, type QueueClock, type QueueEvent } from "./speechQueue";
import { fallbackSpoken } from "./spokenStream";

export type VoiceState = "idle" | "listening" | "transcribing" | "waiting" | "streaming" | "speaking" | "paused" | "interrupted" | "ended" | "error" | "not-heard";

/** The states in which a tap means «stop» (the dialogue is working or speaking and the author did not ask for it to continue). */
export const VOICE_BUSY_STATES: readonly VoiceState[] = ["transcribing", "waiting", "streaming", "speaking"];

export interface VoicePhraseText extends PhraseRef {
  tone: PhraseTone;
  text: string;
}

export type VoiceNotice = "audioSkipped" | "fallbackBrowser" | "noVoice";

export type VoiceTurnStatus = "ended" | "interrupted" | "failed" | "yielded";

export interface VoiceTurnOutcome {
  status: VoiceTurnStatus;
  /** The author stopped the sound while the request went on (a tap, or the voice over it): the written answer completed anyway. */
  audioStopped?: boolean;
  /** What was actually spoken (the clips that started), in order: what the next turn can be told the author heard. */
  heard: string;
  /** Clips that were played. */
  clips: number;
}

export type VoiceSessionEvent =
  | { type: "state"; state: VoiceState; previous: VoiceState }
  | { type: "clipStart"; index: number; text: string }
  | { type: "notice"; notice: VoiceNotice }
  | { type: "audioStopped" }
  | { type: "turnEnd"; outcome: VoiceTurnOutcome };

export interface VoiceSessionOptions {
  clock?: QueueClock;
  random?: Rng;
  /** The waiting phrases of a kind, in a language. */
  phrases(language: SegmenterLanguage, kind: PhraseKind): readonly VoicePhraseText[];
  /** What the voice says besides the model's words, in the turn's language (an i18n key and its parameters). */
  say(key: string, language: SegmenterLanguage, params?: Record<string, string | number>): string;
  phrasePolicy?: PhrasePolicy;
}

export interface BeginTurnOptions {
  language: SegmenterLanguage;
  speech: TurnSpeech;
  /** Waiting phrases on or off (the setting). */
  waitingPhrases: boolean;
  /** Speak at all (the setting «read the answer aloud»); off: the turn only follows the model. */
  speak: boolean;
  /** Another signal that ends the turn when it aborts (the panel's media operation). */
  linkSignal?: AbortSignal;
  emoji?: "skip" | "say";
}

/** The texts of what the narration says (language-neutral keys of `narration.ts` → names of the narration texts, which the app prefixes with its namespace). */
const LINE_TEXT_KEYS: Record<string, string> = {
  "voice.omitted.code": "codeOmitted",
  "voice.omitted.table": "tableOmitted",
  "voice.detailsOnScreen": "detailsOnScreen",
  "voice.narrate.tool": "toolRunning",
};

const humanTool = (tool: string): string => tool.replace(/[_-]+/g, " ").trim();

export class VoiceSession {
  private readonly options: VoiceSessionOptions;
  private readonly clock: QueueClock;
  private readonly rng: Rng;
  private readonly root = new AbortController();
  private readonly listeners = new Set<(event: VoiceSessionEvent) => void>();
  private readonly pickers = new Map<SegmenterLanguage, PhrasePicker>();
  private current: VoiceTurn | null = null;
  private currentState: VoiceState = "idle";

  constructor(options: VoiceSessionOptions) {
    this.options = options;
    this.clock = options.clock ?? systemClock;
    this.rng = options.random ?? Math.random;
  }

  /** The root signal: aborted when the session is disposed. */
  get signal(): AbortSignal {
    return this.root.signal;
  }

  get state(): VoiceState {
    return this.currentState;
  }

  /** The turn in progress, if any (after `beginTurn` and until it ends or is interrupted). */
  get turn(): VoiceTurn | null {
    return this.current;
  }

  subscribe(listener: (event: VoiceSessionEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * The input side sets what it does (the recorder or the recognition): `listening`, `transcribing`, `not-heard`, or `idle`. While a request is in progress the state is the
   * request's (the author may be talking over it: the panel shows that through its own flags): the input never changes it, and never stops the request.
   */
  setInput(state: "listening" | "transcribing" | "not-heard" | "idle" | "error"): void {
    if (this.current?.active) return;
    this.setState(state);
  }

  /** Something else speaks (the local read-aloud tools): the session shows it. */
  setExternal(state: "speaking" | "paused" | "waiting" | "idle"): void {
    this.setState(state);
  }

  /** A turn starts when the transcript is sent. An earlier turn still going is silenced (its model call is not aborted: only the author's «Stop the request» does that). */
  beginTurn(options: BeginTurnOptions): VoiceTurn {
    this.current?.stopAudio();
    const turn = new VoiceTurn(this, options, this.clock);
    this.current = turn;
    return turn;
  }

  /** The author's «Stop the request»: stops everything the turn does, the model call included. Returns whether there was a turn to interrupt. */
  interrupt(): boolean {
    const turn = this.current;
    if (!turn) return false;
    turn.interrupt();
    return true;
  }

  /** The tap on the microphone, or the author's voice over the answer: stops the SOUND of the turn only (the model call goes on). Returns whether there was a turn. */
  stopAudio(): boolean {
    const turn = this.current;
    if (!turn) return false;
    turn.stopAudio();
    return true;
  }

  /** Pause or resume what the turn is saying. */
  togglePause(): void {
    this.current?.togglePause();
  }

  /** The voice is closed: aborts the root signal, and with it the turn. */
  dispose(): void {
    this.current?.interrupt();
    this.root.abort(new DOMException("The voice session was closed.", "AbortError"));
    this.listeners.clear();
  }

  /** @internal */
  setState(next: VoiceState): void {
    if (next === this.currentState) return;
    const previous = this.currentState;
    this.currentState = next;
    this.emit({ type: "state", state: next, previous });
  }

  /** @internal */
  emit(event: VoiceSessionEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }

  /** @internal */
  turnEnded(turn: VoiceTurn): void {
    if (this.current === turn) this.current = null;
  }

  /** @internal */
  picker(language: SegmenterLanguage): PhrasePicker {
    let picker = this.pickers.get(language);
    if (!picker) {
      const bags: PhraseBags = {};
      for (const kind of ["wait", "still", "tool", "decide"] as const) bags[kind] = this.options.phrases(language, kind).map(({ id, tone }) => ({ id, tone }));
      picker = createPhrasePicker(bags, mulberry32(Math.floor(this.rng() * 0x7fffffff)));
      this.pickers.set(language, picker);
    }
    return picker;
  }

  /** @internal */
  textOf(language: SegmenterLanguage, kind: PhraseKind, id: string): string | null {
    return this.options.phrases(language, kind).find((phrase) => phrase.id === id)?.text ?? null;
  }

  /** @internal */
  say(key: string, language: SegmenterLanguage, params?: Record<string, string | number>): string {
    return this.options.say(key, language, params);
  }

  /** @internal */
  get phrasePolicy(): PhrasePolicy {
    return this.options.phrasePolicy ?? DEFAULT_PHRASE_POLICY;
  }

  /** @internal The root signal of the session is a parent of every turn's. */
  get rootSignal(): AbortSignal {
    return this.root.signal;
  }
}

export interface VoiceTurnResult {
  /** The written reply (for the rule-fallback pointer to the screen). */
  text?: string;
  /** The model failed: the voice says so, briefly. */
  failed?: boolean;
}

export class VoiceTurn {
  /** The signal of the turn: give it to the model call. */
  readonly signal: AbortSignal;
  /** Resolves when the turn is over, for whatever reason. */
  readonly done: Promise<VoiceTurnOutcome>;

  private readonly session: VoiceSession;
  private readonly options: BeginTurnOptions;
  private readonly clock: QueueClock;
  /** What the model call runs with (`signal`). */
  private readonly modelController = new AbortController();
  /** What the speech queue and the TTS requests run with. */
  private readonly audioController = new AbortController();
  private readonly queue: SpeechQueue | null;
  private readonly segmenter: SentenceSegmenter;
  private readonly narration: NarrationPolicy;
  private readonly toldOmissions = new Set<Omission>();
  private readonly ready = new Set<number>();
  private readonly running = new Set<string>();
  private readonly heardClips: string[] = [];
  private readonly cleanups: Array<() => void> = [];
  private resolveDone!: (outcome: VoiceTurnOutcome) => void;
  private timer: unknown = null;
  private readonly sentAt: number;
  private sent = false;
  private over = false;
  private yielded = false;
  private muted = false;
  private paused = false;
  private stateBeforePause: VoiceState = "speaking";
  private playing = false;
  private segmentOpen = false;
  private segmentRaw = "";
  private lastSegmentRaw = "";
  private phrasesSpoken = 0;
  private lastPhraseAt: number | null = null;
  private lastClipEnd: number | null = null;
  private noticed = new Set<VoiceNotice>();

  /** @internal Use `VoiceSession.beginTurn`. */
  constructor(session: VoiceSession, options: BeginTurnOptions, clock: QueueClock) {
    this.session = session;
    this.options = options;
    this.clock = clock;
    this.sentAt = clock.now();
    this.signal = this.modelController.signal;
    this.done = new Promise<VoiceTurnOutcome>((resolve) => {
      this.resolveDone = resolve;
    });
    this.narration = createNarrationPolicy({ clock });
    this.segmenter = new SentenceSegmenter({ language: options.language, ...(options.emoji ? { emoji: options.emoji } : {}) });
    const link = (parent: AbortSignal | undefined) => {
      if (!parent) return;
      if (parent.aborted) {
        this.abortAll(parent.reason);
        return;
      }
      const onAbort = () => this.abortAll(parent.reason);
      parent.addEventListener("abort", onAbort, { once: true });
      this.cleanups.push(() => parent.removeEventListener("abort", onAbort));
    };
    link(session.rootSignal);
    link(options.linkSignal);
    const speech = options.speech;
    if (options.speak && speech.engine) {
      this.queue = new SpeechQueue({
        engine: speech.engine,
        ...(speech.fallbackEngine ? { fallbackEngine: speech.fallbackEngine } : {}),
        ...(speech.phrasePlayer ? { phrasePlayer: speech.phrasePlayer } : {}),
        prefetch: speech.prefetch,
        retries: speech.retries,
        clock,
        signal: this.audioController.signal,
      });
      this.queue.on((event) => this.onQueueEvent(event));
    } else {
      this.queue = null;
      if (options.speak && speech.silent === "no-voice") this.notice("noVoice");
    }
    if (this.modelController.signal.aborted) queueMicrotask(() => this.onAborted());
    else this.modelController.signal.addEventListener("abort", () => this.onAborted(), { once: true });
  }

  /** The transcript was sent to the model: the dialogue is waiting, and the first waiting phrase is due in a moment. */
  markSent(): void {
    if (this.over || this.sent) return;
    this.sent = true;
    this.session.setState("waiting");
    this.reschedule();
  }

  /** A piece of what is to be said (`onSpoken` of the Copilot's turn); `done` closes the model's segment of this round. */
  onSpoken(delta: string, done: boolean): void {
    if (this.over || this.yielded || !this.options.speak) return;
    if (this.muted) {
      // The sound was stopped: the model's words go on to the chat only. The state still follows the request.
      if (delta && this.session.state === "waiting") this.session.setState("streaming");
      return;
    }
    if (delta) {
      if (!this.segmentOpen) {
        this.segmentOpen = true;
        this.narration.roundSpoke();
        this.endTools();
      }
      this.segmentRaw += delta;
      if (this.session.state === "waiting") this.session.setState("streaming");
      this.enqueueClips(this.segmenter.push(delta));
    }
    if (done) this.closeSegment();
  }

  /** A tool of the turn starts: the narration says what it does when the model did not. */
  onToolCall(tool: string, narrated: boolean): void {
    if (this.over || this.yielded || this.muted) return;
    if (narrated) this.narration.roundSpoke();
    const line = this.narration.toolStart(tool);
    this.running.add(tool);
    if (line && this.options.speak) this.enqueueLine(line, { tool: humanTool(tool) });
    this.reschedule();
  }

  /** The panel's local tools (read aloud, strofe commands) took the turn: nothing is said by this turn any more, and the state is theirs. */
  handOver(): void {
    if (this.over || this.yielded) return;
    this.yielded = true;
    this.stopTimer();
    this.queue?.interrupt();
    this.finishTurn("yielded", false);
  }

  /** The model's call returned (or failed): the last sentence is flushed, the queue closed, and the turn ends when everything was said. */
  async finish(result: VoiceTurnResult = {}): Promise<VoiceTurnOutcome> {
    if (this.over || this.yielded) return this.done;
    this.stopTimer();
    this.closeSegment();
    this.endTools();
    if (this.queue && this.options.speak && !this.muted) {
      if (result.failed) this.enqueueLine({ key: "status.error" });
      else if (result.text) {
        const fallback = fallbackSpoken(result.text, { language: this.options.language });
        if (fallback.detailsKey && this.lastSegmentRaw.trim() !== "" && this.lastSegmentRaw.trim() === fallback.text.trim()) this.enqueueLine({ key: fallback.detailsKey });
      }
      this.queue.close();
      await this.queue.drained;
    }
    if (this.over) return this.done;
    this.finishTurn(result.failed ? "failed" : "ended", true);
    return this.done;
  }

  /**
   * «Stop the request» (the author's deliberate act): everything stops now, locally; the model call and the TTS requests are aborted; the partial written text is the
   * panel's to keep, marked interrupted.
   */
  interrupt(): void {
    if (this.over) return;
    this.queue?.interrupt();
    this.abortAll(new DOMException("The author interrupted the answer.", "AbortError"));
  }

  /**
   * The tap on the microphone, or the author's voice over the answer: the SOUND stops (what plays, the pending syntheses, the waiting phrases, the sentences not yet
   * spoken) and the turn stays silent from here on. The model call is NOT aborted: it runs to its end and the written answer arrives in full (`finish` then ends the turn
   * without waiting for any sound).
   */
  stopAudio(): void {
    if (this.over || this.muted) return;
    this.muted = true;
    this.paused = false;
    this.stopTimer();
    this.queue?.interrupt();
    this.audioController.abort(new DOMException("The author stopped the sound.", "AbortError"));
    if (this.session.state === "speaking" || this.session.state === "paused") this.session.setState("streaming");
    this.session.emit({ type: "audioStopped" });
  }

  /** The sound of this turn was stopped (the request goes on). */
  get audioStopped(): boolean {
    return this.muted;
  }

  private abortAll(reason: unknown): void {
    this.audioController.abort(reason);
    this.modelController.abort(reason);
  }

  togglePause(): void {
    if (this.over || !this.queue || this.muted) return;
    if (this.paused) {
      this.paused = false;
      this.queue.resume();
      this.session.setState(this.stateBeforePause);
      this.reschedule();
    } else if (this.playing || this.session.state === "speaking") {
      this.paused = true;
      this.stateBeforePause = this.session.state;
      this.stopTimer();
      this.queue.pause();
      this.session.setState("paused");
    }
  }

  get isPaused(): boolean {
    return this.paused;
  }

  /** What was actually said so far. */
  heard(): string {
    return this.heardClips.join(" ");
  }

  get active(): boolean {
    return !this.over;
  }

  private onAborted(): void {
    if (this.over) return;
    this.stopTimer();
    this.queue?.interrupt();
    this.session.setState("interrupted");
    this.finishTurn("interrupted", false);
  }

  private finishTurn(status: VoiceTurnStatus, settle: boolean): void {
    if (this.over) return;
    this.over = true;
    this.stopTimer();
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    this.options.speech.dispose();
    const outcome: VoiceTurnOutcome = { status, heard: this.heard(), clips: this.heardClips.length, ...(this.muted ? { audioStopped: true } : {}) };
    this.session.turnEnded(this);
    if (status === "failed") this.session.setState("error");
    else if (settle) this.session.setState("ended");
    if (status !== "yielded") this.session.setState("idle");
    this.session.emit({ type: "turnEnd", outcome });
    this.resolveDone(outcome);
  }

  private endTools(): void {
    for (const tool of this.running) this.narration.toolEnd(tool);
    this.running.clear();
  }

  private closeSegment(): void {
    if (!this.segmentOpen && this.segmentRaw === "") {
      this.enqueueClips(this.segmenter.flush());
      return;
    }
    this.enqueueClips(this.segmenter.flush());
    this.lastSegmentRaw = this.segmentRaw;
    this.segmentRaw = "";
    this.segmentOpen = false;
    this.narration.startRound();
  }

  private enqueueClips(clips: SpeechClip[]): void {
    for (const clip of clips) {
      if (clip.text) this.queue?.enqueue(clip.text);
      for (const note of omissionNotes(clip.omitted, this.toldOmissions)) this.enqueueLine(note);
    }
  }

  private enqueueLine(line: NarrationLine, params?: Record<string, string | number>): void {
    const textKey = LINE_TEXT_KEYS[line.key] ?? line.key;
    // The omitted link is not said (only code and tables have a note).
    if (line.key.startsWith("voice.omitted.") && !LINE_TEXT_KEYS[line.key]) return;
    const text = this.session.say(textKey, this.options.language, { ...line.params, ...params });
    if (text) this.queue?.enqueue(text);
  }

  private notice(notice: VoiceNotice): void {
    if (this.noticed.has(notice)) return;
    this.noticed.add(notice);
    this.session.emit({ type: "notice", notice });
  }

  private realAudio(): boolean {
    return this.playing || this.ready.size > 0;
  }

  private onQueueEvent(event: QueueEvent): void {
    switch (event.type) {
      case "clipReady":
        this.ready.add(event.index);
        break;
      case "clipStart":
        this.ready.delete(event.index);
        this.playing = true;
        this.heardClips.push(event.text);
        if (!this.paused) this.session.setState("speaking");
        this.session.emit({ type: "clipStart", index: event.index, text: event.text });
        this.stopTimer();
        break;
      case "clipEnd":
        this.playing = false;
        this.lastClipEnd = event.at;
        if (!this.paused && this.queue && this.queue.snapshot().pending === 0 && !this.queue.snapshot().closed && this.session.state === "speaking") this.session.setState("streaming");
        this.reschedule();
        break;
      case "clipSkipped":
        this.ready.delete(event.index);
        this.notice("audioSkipped");
        break;
      case "engineSwitched":
        this.notice("fallbackBrowser");
        break;
      case "phraseEnd":
        this.reschedule();
        break;
      default:
        break;
    }
  }

  private stopTimer(): void {
    if (this.timer !== null) this.clock.clearTimeout(this.timer);
    this.timer = null;
  }

  /** The waiting-phrase scheduler: asks `decidePhrase` what is due, says it through the queue's phrase port, and looks again when it says so or when an event may change the answer. */
  private reschedule(): void {
    this.stopTimer();
    const queue = this.queue;
    if (!queue || !this.sent || this.over || this.yielded || this.paused || this.muted || !this.options.waitingPhrases || !this.options.speech.phrasePlayer) return;
    const now = this.clock.now();
    const decision = decidePhrase({
      now,
      sentAt: this.sentAt,
      spoken: this.phrasesSpoken,
      lastPhraseAt: this.lastPhraseAt ?? this.lastClipEnd,
      realAudio: this.realAudio(),
      tool: this.narration.runningTool(),
      decision: false,
    }, this.session.phrasePolicy);
    if (decision.kind) {
      const picked = this.session.picker(this.options.language).pick(decision.kind);
      const text = picked ? this.session.textOf(this.options.language, decision.kind, picked.id) : null;
      if (text && queue.speakPhrase(text)) {
        this.phrasesSpoken += 1;
        this.lastPhraseAt = now;
      }
      return;
    }
    if (decision.retryInMs !== null) this.timer = this.clock.setTimeout(() => this.reschedule(), decision.retryInMs);
  }
}
