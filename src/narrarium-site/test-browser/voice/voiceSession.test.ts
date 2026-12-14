import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TurnSpeech } from "@/assistant/voice/engines";
import type { PreparedClip, SpeechEngine } from "@/assistant/voice/speechQueue";
import { VoiceSession, type VoicePhraseText, type VoiceSessionEvent, type VoiceState } from "@/assistant/voice/voiceSession";

function abortable(ms: number, signal: AbortSignal, onDone: () => void): void {
  if (signal.aborted) return onDone();
  const timer = setTimeout(() => {
    signal.removeEventListener("abort", abort);
    onDone();
  }, ms);
  const abort = () => {
    clearTimeout(timer);
    onDone();
  };
  signal.addEventListener("abort", abort, { once: true });
}

class FakeEngine implements SpeechEngine {
  synthCalls: Array<{ text: string; signal: AbortSignal; at: number }> = [];
  played: Array<{ text: string; start: number; end?: number }> = [];
  stops = 0;
  pauses = 0;
  resumes = 0;
  released: string[] = [];
  constructor(private readonly latency = 100, private readonly duration = 1000, private readonly failing: (text: string) => boolean = () => false) {}

  synthesize(text: string, signal: AbortSignal): Promise<PreparedClip> {
    this.synthCalls.push({ text, signal, at: Date.now() });
    return new Promise<PreparedClip>((resolve, reject) => {
      abortable(this.latency, signal, () => {
        if (signal.aborted) return reject(new DOMException("aborted", "AbortError"));
        if (this.failing(text)) return reject(new Error(`synthesis failed: ${text}`));
        resolve({
          play: (playSignal) => new Promise<void>((done) => {
            const entry: { text: string; start: number; end?: number } = { text, start: Date.now() };
            this.played.push(entry);
            abortable(this.duration, playSignal, () => {
              if (!playSignal.aborted) entry.end = Date.now();
              done();
            });
          }),
          release: () => this.released.push(text),
        });
      });
    });
  }

  stop() { this.stops += 1; }
  pause() { this.pauses += 1; }
  resume() { this.resumes += 1; }
}

const PHRASES: Record<string, VoicePhraseText[]> = {
  wait: [{ id: "w1", tone: "warm", text: "Hold on." }, { id: "w2", tone: "dry", text: "One second." }, { id: "w3", tone: "cheeky", text: "Shuffling notes." }],
  still: [{ id: "s1", tone: "warm", text: "Still here." }, { id: "s2", tone: "cheeky", text: "Scenic route." }],
  tool: [{ id: "t1", tone: "cheeky", text: "Rummaging." }, { id: "t2", tone: "warm", text: "Flipping pages." }],
  decide: [{ id: "d1", tone: "cheeky", text: "Your call." }],
};

interface Rig {
  session: VoiceSession;
  engine: FakeEngine;
  fallback: FakeEngine;
  phrases: Array<{ text: string; at: number; aborted: boolean }>;
  states: VoiceState[];
  events: VoiceSessionEvent[];
  speech: TurnSpeech;
  disposed: () => number;
}

function rig(engineOptions: { latency?: number; duration?: number; failing?: (text: string) => boolean } = {}, extra: { prefetch?: number; withFallback?: boolean; phrasePlayer?: boolean } = {}): Rig {
  const engine = new FakeEngine(engineOptions.latency, engineOptions.duration, engineOptions.failing);
  const fallback = new FakeEngine(10, 500);
  const phrases: Rig["phrases"] = [];
  let disposals = 0;
  const speech: TurnSpeech = {
    engine,
    ...(extra.withFallback ? { fallbackEngine: fallback } : {}),
    ...(extra.phrasePlayer === false ? {} : {
      phrasePlayer: (text, signal) => new Promise<void>((resolve) => {
        const entry = { text, at: Date.now(), aborted: false };
        phrases.push(entry);
        abortable(2000, signal, () => {
          entry.aborted = signal.aborted;
          resolve();
        });
      }),
    }),
    prefetch: extra.prefetch ?? 2,
    retries: 0,
    silent: null,
    dispose: () => { disposals += 1; },
  };
  const session = new VoiceSession({ phrases: (_language, kind) => PHRASES[kind] ?? [], say: (key, _language, params) => `[${key}${params?.tool ? `:${params.tool}` : ""}]`, random: () => 0.5 });
  const states: VoiceState[] = [];
  const events: VoiceSessionEvent[] = [];
  session.subscribe((event) => {
    events.push(event);
    if (event.type === "state") states.push(event.state);
  });
  return { session, engine, fallback, phrases, states, events, speech, disposed: () => disposals };
}

const textsOf = (kind: string) => PHRASES[kind].map((phrase) => phrase.text);

const turnOf = (r: Rig, options: { waitingPhrases?: boolean; speak?: boolean; linkSignal?: AbortSignal } = {}) =>
  r.session.beginTurn({ language: "en", speech: r.speech, waitingPhrases: options.waitingPhrases ?? true, speak: options.speak ?? true, ...(options.linkSignal ? { linkSignal: options.linkSignal } : {}) });

describe("VoiceSession: the dialogue of a turn", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("transcript → waiting phrase at 700 ms → first sentence plays after the grace → queue drains → ended → idle", async () => {
    const r = rig({ latency: 100, duration: 1500 });
    const t0 = Date.now();
    r.session.setInput("transcribing");
    const turn = turnOf(r);
    turn.markSent();
    expect(r.session.state).toBe("waiting");

    await vi.advanceTimersByTimeAsync(699);
    expect(r.phrases).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.phrases).toHaveLength(1);
    expect(r.phrases[0].at - t0).toBe(700);
    expect(textsOf("wait")).toContain(r.phrases[0].text);

    // The model's first sentence arrives while the phrase is on: it is synthesised at once, and starts after the 600 ms grace at the latest.
    turn.onSpoken("I found the chapter you asked for. ", false);
    turn.onSpoken("It is chapter three.", true);
    expect(r.session.state).toBe("streaming");
    await vi.advanceTimersByTimeAsync(100);
    expect(r.engine.synthCalls[0].text).toBe("I found the chapter you asked for.");
    expect(r.engine.played).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(700);
    expect(r.engine.played[0]?.text).toBe("I found the chapter you asked for.");
    expect(r.phrases[0].aborted).toBe(true);
    expect(r.session.state).toBe("speaking");

    const finished = turn.finish({ text: "Chapter three, written." });
    await vi.advanceTimersByTimeAsync(4000);
    const outcome = await finished;
    expect(outcome).toEqual({ status: "ended", heard: "I found the chapter you asked for. It is chapter three.", clips: 2 });
    expect(r.states).toEqual(["transcribing", "waiting", "streaming", "speaking", "ended", "idle"]);
    expect(r.session.turn).toBeNull();
    expect(r.disposed()).toBe(1);
    expect(r.phrases).toHaveLength(1);
  });

  it("says no phrase when the first sentence is already speaking, and none during speech", async () => {
    const r = rig({ latency: 50, duration: 5000 });
    const turn = turnOf(r);
    turn.markSent();
    await vi.advanceTimersByTimeAsync(100);
    turn.onSpoken("Here is the answer to your question.", true);
    await vi.advanceTimersByTimeAsync(100);
    expect(r.session.state).toBe("speaking");
    await vi.advanceTimersByTimeAsync(5000);
    expect(r.phrases).toHaveLength(0);
    void turn.finish({});
    await vi.advanceTimersByTimeAsync(10);
  });

  it("never says more than three phrases per turn, 6 s apart at least", async () => {
    const r = rig();
    const turn = turnOf(r);
    turn.markSent();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(r.phrases.length).toBe(3);
    const gaps = r.phrases.slice(1).map((phrase, index) => phrase.at - r.phrases[index].at);
    for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(6000);
    turn.interrupt();
  });

  it("says no phrase when waiting phrases are off, and speaks nothing when speak is off", async () => {
    const off = rig();
    const quiet = turnOf(off, { waitingPhrases: false });
    quiet.markSent();
    await vi.advanceTimersByTimeAsync(5000);
    expect(off.phrases).toHaveLength(0);
    quiet.onSpoken("Hello there, friend.", true);
    await vi.advanceTimersByTimeAsync(500);
    expect(off.engine.played).toHaveLength(1);
    quiet.interrupt();

    const mute = rig();
    const silent = turnOf(mute, { speak: false });
    silent.markSent();
    silent.onSpoken("Hello there, friend.", true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(mute.engine.synthCalls).toHaveLength(0);
    expect(mute.phrases).toHaveLength(0);
    const outcome = await silent.finish({ text: "Hello." });
    expect(outcome.status).toBe("ended");
  });

  it("prefetches the next clips: no gap above 150 ms between clips, at most the window synthesised ahead", async () => {
    const r = rig({ latency: 300, duration: 1000 });
    const turn = turnOf(r, { waitingPhrases: false });
    turn.markSent();
    turn.onSpoken("First sentence of the answer. Second sentence of the answer. Third sentence of the answer. Fourth sentence of the answer.", true);
    const finished = turn.finish({});
    await vi.advanceTimersByTimeAsync(10_000);
    await finished;
    expect(r.engine.played.map((entry) => entry.text)).toEqual([
      "First sentence of the answer.",
      "Second sentence of the answer.",
      "Third sentence of the answer.",
      "Fourth sentence of the answer.",
    ]);
    for (let index = 1; index < r.engine.played.length; index += 1) expect(r.engine.played[index].start - r.engine.played[index - 1].end!).toBeLessThanOrEqual(150);
    // 3 clips ahead of the one playing at the start (window = prefetch + 1), the fourth waits for a free slot.
    expect(r.engine.synthCalls[3].at).toBeGreaterThan(r.engine.synthCalls[0].at);
  });

  it("skips a failing clip, tells the author once, and still ends the turn", async () => {
    const r = rig({ latency: 50, duration: 500, failing: (text) => text.startsWith("Second") });
    const turn = turnOf(r, { waitingPhrases: false });
    turn.markSent();
    turn.onSpoken("First sentence of the answer. Second sentence of the answer. Third sentence of the answer.", true);
    const finished = turn.finish({});
    await vi.advanceTimersByTimeAsync(10_000);
    const outcome = await finished;
    expect(r.engine.played.map((entry) => entry.text)).toEqual(["First sentence of the answer.", "Third sentence of the answer."]);
    expect(outcome.status).toBe("ended");
    expect(r.events.filter((event) => event.type === "notice")).toEqual([{ type: "notice", notice: "audioSkipped" }]);
    expect(r.states[r.states.length - 1]).toBe("idle");
  });

  it("uses the fallback engine for a clip the main engine failed", async () => {
    const r = rig({ latency: 20, duration: 300, failing: (text) => text.startsWith("Second") }, { withFallback: true });
    const turn = turnOf(r, { waitingPhrases: false });
    turn.markSent();
    turn.onSpoken("First sentence of the answer. Second sentence of the answer.", true);
    const finished = turn.finish({});
    await vi.advanceTimersByTimeAsync(5000);
    await finished;
    expect(r.engine.played.map((entry) => entry.text)).toEqual(["First sentence of the answer."]);
    expect(r.fallback.played.map((entry) => entry.text)).toEqual(["Second sentence of the answer."]);
  });

  it("interrupt: silences at once, aborts the pending requests, the turn's signal and the phrases, keeps what was heard, back to idle", async () => {
    const r = rig({ latency: 100, duration: 5000 });
    const turn = turnOf(r);
    turn.markSent();
    await vi.advanceTimersByTimeAsync(700);
    turn.onSpoken("First sentence of the answer. Second sentence of the answer. Third sentence of the answer.", false);
    await vi.advanceTimersByTimeAsync(1500);
    expect(r.session.state).toBe("speaking");
    const pending = r.engine.synthCalls.map((call) => call.signal);
    const stopsBefore = r.engine.stops;
    expect(r.session.interrupt()).toBe(true);
    expect(turn.signal.aborted).toBe(true);
    expect(pending.every((signal) => signal.aborted)).toBe(true);
    expect(r.engine.stops).toBeGreaterThan(stopsBefore);
    const outcome = await turn.done;
    expect(outcome).toEqual({ status: "interrupted", heard: "First sentence of the answer.", clips: 1 });
    expect(r.states.slice(-2)).toEqual(["interrupted", "idle"]);
    expect(r.session.interrupt()).toBe(false);
    // Nothing comes out of an interrupted turn, however late the model still writes.
    turn.onSpoken("Late words that nobody hears.", true);
    const played = r.engine.played.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(r.engine.played).toHaveLength(played);
    expect(r.disposed()).toBe(1);
  });

  it("interrupt while waiting: the phrase stops, the turn signal aborts", async () => {
    const r = rig();
    const turn = turnOf(r);
    turn.markSent();
    await vi.advanceTimersByTimeAsync(800);
    expect(r.phrases).toHaveLength(1);
    turn.interrupt();
    expect(r.phrases[0].aborted).toBe(true);
    expect(turn.signal.aborted).toBe(true);
    expect((await turn.done).status).toBe("interrupted");
  });

  it("follows the signal of the media operation: aborting it ends the turn, aborting the turn does not abort the media operation", async () => {
    const r = rig();
    const media = new AbortController();
    const turn = turnOf(r, { linkSignal: media.signal });
    turn.markSent();
    media.abort();
    expect(turn.signal.aborted).toBe(true);
    expect((await turn.done).status).toBe("interrupted");

    const other = new AbortController();
    const second = turnOf(r, { linkSignal: other.signal });
    second.interrupt();
    expect(other.signal.aborted).toBe(false);
  });

  it("closing the session aborts its turn through the root signal", async () => {
    const r = rig();
    const turn = turnOf(r);
    turn.markSent();
    r.session.dispose();
    expect(r.session.signal.aborted).toBe(true);
    expect(turn.signal.aborted).toBe(true);
    expect((await turn.done).status).toBe("interrupted");
  });

  // CHANGED BY THE AUTHOR (it used to abort the earlier turn's model call): a new turn only silences the one still going; the model call is stopped by the author's «Stop the request» alone.
  it("a new turn silences the one still going, without aborting its model call", async () => {
    const r = rig();
    const first = turnOf(r);
    first.markSent();
    const second = turnOf(r);
    expect(first.audioStopped).toBe(true);
    expect(first.signal.aborted).toBe(false);
    expect(second.signal.aborted).toBe(false);
    expect(r.session.turn).toBe(second);
  });

  describe("stopAudio: the sound stops, the request does not", () => {
    it("while speaking: silences at once, aborts the pending syntheses, keeps the model signal alive, drops what was not spoken, and the turn ends when the model does, without waiting for any sound", async () => {
      const r = rig({ latency: 100, duration: 5000 });
      const turn = turnOf(r);
      turn.markSent();
      await vi.advanceTimersByTimeAsync(700);
      turn.onSpoken("First sentence of the answer. Second sentence of the answer. Third sentence of the answer.", false);
      await vi.advanceTimersByTimeAsync(1500);
      expect(r.session.state).toBe("speaking");
      const pending = r.engine.synthCalls.map((call) => call.signal);
      const stopsBefore = r.engine.stops;
      const phrasesBefore = r.phrases.length;
      expect(r.session.stopAudio()).toBe(true);
      expect(turn.audioStopped).toBe(true);
      expect(pending.every((signal) => signal.aborted)).toBe(true);
      expect(r.engine.stops).toBeGreaterThan(stopsBefore);
      expect(turn.signal.aborted).toBe(false);
      expect(turn.active).toBe(true);
      expect(r.session.state).not.toBe("interrupted");
      expect(r.events.some((event) => event.type === "audioStopped")).toBe(true);

      // The model goes on: nothing it says is spoken, the request ends in its own time.
      const played = r.engine.played.length;
      turn.onSpoken("Late words that nobody hears.", true);
      turn.onToolCall("search", false);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(r.engine.played).toHaveLength(played);
      expect(r.phrases).toHaveLength(phrasesBefore);
      const outcome = await turn.finish({ text: "The whole written answer." });
      expect(outcome).toEqual({ status: "ended", heard: "First sentence of the answer.", clips: 1, audioStopped: true });
      expect(turn.signal.aborted).toBe(false);
      expect(r.states.slice(-2)).toEqual(["ended", "idle"]);
      expect(r.session.state).toBe("idle");
      expect(r.disposed()).toBe(1);
    });

    it("while waiting: the waiting phrase stops, no other is scheduled, and the turn signal is not aborted", async () => {
      const r = rig();
      const turn = turnOf(r);
      turn.markSent();
      await vi.advanceTimersByTimeAsync(800);
      expect(r.phrases).toHaveLength(1);
      turn.stopAudio();
      expect(r.phrases[0].aborted).toBe(true);
      expect(turn.signal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(r.phrases).toHaveLength(1);
      expect(turn.active).toBe(true);
      expect((await turn.finish({ text: "Done." })).status).toBe("ended");
    });

    it("a request that fails after the sound was stopped ends failed, and says nothing", async () => {
      const r = rig({ latency: 20, duration: 300 });
      const turn = turnOf(r);
      turn.markSent();
      turn.stopAudio();
      const outcome = await turn.finish({ failed: true });
      expect(outcome).toMatchObject({ status: "failed", audioStopped: true });
      expect(r.engine.played).toHaveLength(0);
      expect(r.states).toContain("error");
    });

    it("«Stop the request» after the sound was stopped still aborts the model call", async () => {
      const r = rig();
      const turn = turnOf(r);
      turn.markSent();
      turn.stopAudio();
      expect(turn.signal.aborted).toBe(false);
      expect(r.session.interrupt()).toBe(true);
      expect(turn.signal.aborted).toBe(true);
      expect((await turn.done).status).toBe("interrupted");
    });

    it("while paused: the pause is dropped and the sound is gone; and without a turn there is nothing to stop", async () => {
      const r = rig({ latency: 50, duration: 5000 });
      expect(r.session.stopAudio()).toBe(false);
      const turn = turnOf(r);
      turn.markSent();
      turn.onSpoken("A sentence that is long enough to play. ", true);
      await vi.advanceTimersByTimeAsync(1000);
      r.session.togglePause();
      expect(turn.isPaused).toBe(true);
      turn.stopAudio();
      expect(turn.isPaused).toBe(false);
      turn.togglePause();
      expect(turn.isPaused).toBe(false);
      expect(turn.signal.aborted).toBe(false);
    });

    it("the input never touches a request in progress: its state is the request's, and setInput(idle) does not abort it", async () => {
      const r = rig();
      const turn = turnOf(r);
      turn.markSent();
      expect(r.session.state).toBe("waiting");
      r.session.setInput("listening");
      r.session.setInput("transcribing");
      r.session.setInput("idle");
      expect(r.session.state).toBe("waiting");
      expect(turn.signal.aborted).toBe(false);
      await turn.finish({ text: "Done." });
      r.session.setInput("listening");
      expect(r.session.state).toBe("listening");
    });
  });

  it("narrates a tool the model did not narrate, once, and not one it did", async () => {
    const r = rig({ latency: 20, duration: 300 });
    const turn = turnOf(r, { waitingPhrases: false });
    turn.markSent();
    turn.onToolCall("read_chapter", false);
    turn.onToolCall("read_chapter", false);
    await vi.advanceTimersByTimeAsync(100);
    expect(r.engine.synthCalls.map((call) => call.text)).toEqual(["[toolRunning:read chapter]"]);
    // A round the model narrated: its `spoken` is the narration, no templated line.
    turn.onSpoken("Looking at chapter three now.", true);
    turn.onToolCall("search_canon", true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(r.engine.synthCalls.map((call) => call.text)).toEqual(["[toolRunning:read chapter]", "Looking at chapter three now."]);
    turn.interrupt();
  });

  it("a tool that runs without narration earns a tool-kind waiting phrase", async () => {
    const r = rig();
    const turn = turnOf(r);
    turn.markSent();
    await vi.advanceTimersByTimeAsync(700);
    expect(r.phrases).toHaveLength(1);
    expect(textsOf("wait")).toContain(r.phrases[0].text);
    turn.onToolCall("deep_search", true);
    // The model narrated the round: no tool phrase, a «still» one after the gap.
    await vi.advanceTimersByTimeAsync(9000);
    expect(r.phrases).toHaveLength(2);
    expect(textsOf("still")).toContain(r.phrases[1].text);
    turn.interrupt();

    // A tool nobody narrated: a tool-kind phrase 1.5 s after it starts (and not before the gap since the last phrase).
    const bare = rig();
    const quiet = turnOf(bare);
    quiet.markSent();
    quiet.onToolCall("deep_search", false);
    await vi.advanceTimersByTimeAsync(0);
    expect(bare.engine.synthCalls.map((call) => call.text)).toEqual(["[toolRunning:deep search]"]);
    turn.interrupt();
  });

  it("adds the details-on-screen line after a rule-fallback sentence, and not after the model's own", async () => {
    const r = rig({ latency: 20, duration: 200 });
    const turn = turnOf(r, { waitingPhrases: false });
    turn.markSent();
    const reply = "The chapter opens in the harbour at dawn. The captain waits for news. More follows below in the notes for the author to check later.";
    turn.onSpoken("The chapter opens in the harbour at dawn. The captain waits for news.", true);
    const finished = turn.finish({ text: reply });
    await vi.advanceTimersByTimeAsync(3000);
    await finished;
    expect(r.engine.played.map((entry) => entry.text).slice(-1)[0]).toBe("[detailsOnScreen]");

    const own = rig({ latency: 20, duration: 200 });
    const modelTurn = turnOf(own, { waitingPhrases: false });
    modelTurn.markSent();
    modelTurn.onSpoken("I rewrote the opening and kept the harbour.", true);
    const done = modelTurn.finish({ text: reply });
    await vi.advanceTimersByTimeAsync(3000);
    await done;
    expect(own.engine.played.map((entry) => entry.text)).toEqual(["I rewrote the opening and kept the harbour."]);
  });

  it("a failed request is said briefly and ends in error then idle", async () => {
    const r = rig({ latency: 20, duration: 200 });
    const turn = turnOf(r, { waitingPhrases: false });
    turn.markSent();
    const finished = turn.finish({ failed: true });
    await vi.advanceTimersByTimeAsync(2000);
    const outcome = await finished;
    expect(outcome.status).toBe("failed");
    expect(r.engine.played.map((entry) => entry.text)).toEqual(["[status.error]"]);
    expect(r.states.slice(-2)).toEqual(["error", "idle"]);
  });

  it("hands over to a local tool: no more sound from the turn, its state is left to the tool", async () => {
    const r = rig({ latency: 20, duration: 1000 });
    const turn = turnOf(r);
    turn.markSent();
    await vi.advanceTimersByTimeAsync(800);
    turn.handOver();
    expect((await turn.done).status).toBe("yielded");
    expect(r.phrases[0].aborted).toBe(true);
    r.session.setExternal("speaking");
    expect(r.session.state).toBe("speaking");
    turn.onSpoken("Ignored sentence of the answer.", true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(r.engine.synthCalls).toHaveLength(0);
  });

  it("pause freezes playback and the scheduler; resume continues in the same state", async () => {
    const r = rig({ latency: 20, duration: 1000 });
    const turn = turnOf(r, { waitingPhrases: false });
    turn.markSent();
    turn.onSpoken("First sentence of the answer. Second sentence of the answer.", true);
    await vi.advanceTimersByTimeAsync(100);
    expect(r.session.state).toBe("speaking");
    r.session.togglePause();
    expect(r.session.state).toBe("paused");
    expect(r.engine.pauses).toBe(1);
    expect(turn.isPaused).toBe(true);
    r.session.togglePause();
    expect(r.session.state).toBe("speaking");
    expect(r.engine.resumes).toBe(1);
    turn.interrupt();
  });

  it("says a note once for code left out of a spoken sentence", async () => {
    const r = rig({ latency: 20, duration: 200 });
    const turn = turnOf(r, { waitingPhrases: false });
    turn.markSent();
    turn.onSpoken("Here is the fix for the loop.\n```js\nlet a = 1;\n```\nThat is all of it.", true);
    const finished = turn.finish({});
    await vi.advanceTimersByTimeAsync(3000);
    await finished;
    expect(r.engine.played.map((entry) => entry.text)).toContain("[codeOmitted]");
  });

  it("without a voice on the device the turn follows the model and says so once", async () => {
    const r = rig();
    r.speech.engine = null;
    r.speech.silent = "no-voice";
    const turn = turnOf(r);
    turn.markSent();
    turn.onSpoken("Nobody can hear this sentence.", true);
    const outcome = await turn.finish({ text: "Nobody can hear this sentence." });
    expect(outcome.status).toBe("ended");
    expect(r.events.filter((event) => event.type === "notice")).toEqual([{ type: "notice", notice: "noVoice" }]);
  });
});
