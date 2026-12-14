/**
 * The speech queue of a voice turn: sentences go in as they are completed, clips come out in order, with a few synthesised ahead.
 * Pure over injected ports (an engine that makes and plays clips, a phrase player, a clock): no DOM, no globals except the default clock.
 *
 * Guarantees: clips play in the order they were enqueued; at most `prefetch + 1` clips are being synthesised or waiting at a time; one failing clip
 * never stops the dialogue (retry, then the fallback engine for that clip, then skipped); `interrupt()` aborts everything pending, drops the rest,
 * stops what is playing at once and resolves `drained`.
 */

/** A clip that is ready to play (an object URL, a browser utterance...). The engine that made it knows how to play and free it. */
export interface PreparedClip {
  /** Resolves when the clip has ended, or when `signal` aborts (the engine must stop the sound at once). */
  play(signal: AbortSignal): Promise<void>;
  /** Frees what the clip holds (revokes the object URL). Called once, after the clip ended, failed or was dropped. */
  release?(): void;
}

export interface SpeechEngine {
  /** Makes the clip of a sentence (the AI engine fetches the audio; the browser engine wraps the text). Rejects on failure; honours `signal`. */
  synthesize(text: string, signal: AbortSignal): Promise<PreparedClip>;
  pause?(): void;
  resume?(): void;
  /** Stops whatever sounds right now (`audio.pause()`, `speechSynthesis.cancel()`): barge-in must be silent in well under 150 ms, locally. */
  stop?(): void;
}

/** Speaks a waiting phrase (browser voice). Resolves when done or when `signal` aborts. */
export type PhrasePlayer = (text: string, signal: AbortSignal) => Promise<void>;

export interface QueueClock {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const systemClock: QueueClock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
};

export type QueueEvent =
  | { type: "clipQueued"; index: number; text: string; at: number }
  | { type: "clipReady"; index: number; at: number }
  | { type: "clipStart"; index: number; text: string; at: number }
  | { type: "clipEnd"; index: number; at: number }
  | { type: "clipFailed"; index: number; stage: "synthesize" | "play"; error: unknown; willRetry: boolean; at: number }
  | { type: "clipSkipped"; index: number; at: number }
  | { type: "engineSwitched"; at: number }
  | { type: "phraseStart"; text: string; at: number }
  | { type: "phraseEnd"; aborted: boolean; at: number }
  | { type: "paused"; at: number }
  | { type: "resumed"; at: number }
  | { type: "interrupted"; dropped: number; at: number }
  | { type: "drained"; at: number };

export interface SpeechQueueOptions {
  engine: SpeechEngine;
  /** Used for a clip the main engine failed twice, and for the rest of the turn after `switchAfterFailures` failures in a row (the browser voice). */
  fallbackEngine?: SpeechEngine;
  phrasePlayer?: PhrasePlayer;
  clock?: QueueClock;
  /** Clips synthesised ahead of the one playing (AI: 2; the browser engine queues natively: 0). */
  prefetch?: number;
  /** One more clip ahead when synthesising takes more than half of what a clip lasts. */
  adaptivePrefetch?: boolean;
  /** Extra attempts of a failing synthesis before the fallback (default 1: one retry). */
  retries?: number;
  switchAfterFailures?: number;
  /** A waiting phrase in progress may finish for this long once the first real clip is ready, then it is cut. */
  phraseGraceMs?: number;
  /** A waiting phrase is cut after this long whatever happens. */
  phraseMaxMs?: number;
  /** The turn's signal: aborting it interrupts the queue. */
  signal?: AbortSignal;
}

type EntryStatus = "queued" | "synthesizing" | "ready" | "playing" | "done" | "skipped";

interface Entry {
  index: number;
  text: string;
  status: EntryStatus;
  controller: AbortController;
  clip?: PreparedClip;
  synthesisStartedAt?: number;
}

export interface QueueSnapshot {
  playing: number | null;
  /** Clips enqueued and not yet finished (including the playing one). */
  pending: number;
  paused: boolean;
  closed: boolean;
  interrupted: boolean;
  phraseActive: boolean;
  prefetch: number;
  engineSwitched: boolean;
}

export class SpeechQueue {
  /** Resolves when the queue is closed and everything has been spoken, or when it was interrupted. */
  readonly drained: Promise<void>;

  private readonly options: SpeechQueueOptions;
  private readonly clock: QueueClock;
  private readonly basePrefetch: number;
  private readonly retries: number;
  private readonly switchAfter: number;
  private readonly graceMs: number;
  private readonly phraseMaxMs: number;
  private readonly listeners = new Set<(event: QueueEvent) => void>();
  private engine: SpeechEngine;
  private engineSwitched = false;
  private entries: Entry[] = [];
  private cursor = 0;
  private counter = 0;
  private paused = false;
  private closed = false;
  private dead = false;
  private wasInterrupted = false;
  private consecutiveFailures = 0;
  private averageSynthesisMs = 0;
  private averagePlayMs = 0;
  private resolveDrained!: () => void;
  private phrase: { controller: AbortController; maxTimer?: unknown } | null = null;
  private graceTimer: unknown = null;
  private rootAbort: (() => void) | null = null;

  constructor(options: SpeechQueueOptions) {
    this.options = options;
    this.clock = options.clock ?? systemClock;
    this.engine = options.engine;
    this.basePrefetch = Math.max(0, options.prefetch ?? 2);
    this.retries = Math.max(0, options.retries ?? 1);
    this.switchAfter = options.switchAfterFailures ?? 3;
    this.graceMs = options.phraseGraceMs ?? 600;
    this.phraseMaxMs = options.phraseMaxMs ?? 2500;
    this.drained = new Promise<void>((resolve) => {
      this.resolveDrained = resolve;
    });
    const signal = options.signal;
    if (signal) {
      if (signal.aborted) this.interrupt();
      else {
        this.rootAbort = () => this.interrupt();
        signal.addEventListener("abort", this.rootAbort, { once: true });
      }
    }
  }

  on(listener: (event: QueueEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  snapshot(): QueueSnapshot {
    const playing = this.entries.find((entry) => entry.status === "playing");
    return {
      playing: playing ? playing.index : null,
      pending: this.entries.filter((entry) => entry.status !== "done" && entry.status !== "skipped").length,
      paused: this.paused,
      closed: this.closed,
      interrupted: this.wasInterrupted,
      phraseActive: this.phrase !== null,
      prefetch: this.prefetchDepth(),
      engineSwitched: this.engineSwitched,
    };
  }

  /** Adds a sentence to speak. Returns its index, or -1 when it was ignored (empty, queue closed or interrupted). */
  enqueue(text: string): number {
    const clean = text.trim();
    if (this.dead || this.closed || !clean) return -1;
    const entry: Entry = { index: this.counter, text: clean, status: "queued", controller: new AbortController() };
    this.counter += 1;
    this.entries.push(entry);
    this.emit({ type: "clipQueued", index: entry.index, text: clean, at: this.clock.now() });
    this.pump();
    return entry.index;
  }

  /** No more sentences will come: `drained` resolves once the last one has been spoken. */
  close(): void {
    if (this.dead || this.closed) return;
    this.closed = true;
    this.pump();
  }

  pause(): void {
    if (this.dead || this.paused) return;
    this.paused = true;
    this.cancelGrace();
    this.stopPhrase();
    this.engine.pause?.();
    this.emit({ type: "paused", at: this.clock.now() });
  }

  resume(): void {
    if (this.dead || !this.paused) return;
    this.paused = false;
    this.engine.resume?.();
    this.emit({ type: "resumed", at: this.clock.now() });
    this.pump();
  }

  /**
   * Barge-in: aborts the pending syntheses, stops the sound, drops the sentences not yet spoken, stops the waiting phrase and resolves `drained`.
   * The queue is dead afterwards (a new turn makes a new queue). Returns how many sentences were dropped.
   */
  interrupt(): number {
    if (this.dead) return 0;
    this.dead = true;
    this.wasInterrupted = true;
    const dropped = this.entries.filter((entry) => entry.status !== "done" && entry.status !== "skipped").length;
    this.cancelGrace();
    for (const entry of this.entries) {
      entry.controller.abort();
      this.release(entry);
    }
    this.entries = [];
    this.stopPhrase();
    this.engine.stop?.();
    this.options.fallbackEngine?.stop?.();
    this.detachRoot();
    this.emit({ type: "interrupted", dropped, at: this.clock.now() });
    this.resolveDrained();
    return dropped;
  }

  /**
   * Speaks a waiting phrase now, unless a real clip is playing or ready, the queue is paused or interrupted, or a phrase is already on.
   * Returns whether it started. A phrase in progress yields to the first real clip after `phraseGraceMs`.
   */
  speakPhrase(text: string): boolean {
    const player = this.options.phrasePlayer;
    if (!player || this.dead || this.paused || this.phrase) return false;
    if (this.hasRealAudio()) return false;
    const controller = new AbortController();
    const phrase: NonNullable<SpeechQueue["phrase"]> = { controller };
    this.phrase = phrase;
    this.emit({ type: "phraseStart", text, at: this.clock.now() });
    phrase.maxTimer = this.clock.setTimeout(() => this.endPhrase(phrase, true), this.phraseMaxMs);
    const finish = () => this.endPhrase(phrase, false);
    player(text, controller.signal).then(finish, finish);
    return true;
  }

  private hasRealAudio(): boolean {
    const head = this.entries[this.cursor];
    return head !== undefined && (head.status === "playing" || head.status === "ready");
  }

  private prefetchDepth(): number {
    if (this.basePrefetch === 0 || this.options.adaptivePrefetch === false) return this.basePrefetch;
    const slow = this.averageSynthesisMs > 0 && this.averagePlayMs > 0 && this.averageSynthesisMs > this.averagePlayMs / 2;
    return this.basePrefetch + (slow ? 1 : 0);
  }

  private emit(event: QueueEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }

  private detachRoot(): void {
    if (this.rootAbort && this.options.signal) this.options.signal.removeEventListener("abort", this.rootAbort);
    this.rootAbort = null;
  }

  private release(entry: Entry): void {
    const clip = entry.clip;
    entry.clip = undefined;
    clip?.release?.();
  }

  private cancelGrace(): void {
    if (this.graceTimer !== null) this.clock.clearTimeout(this.graceTimer);
    this.graceTimer = null;
  }

  private stopPhrase(): void {
    if (this.phrase) this.endPhrase(this.phrase, true);
  }

  private endPhrase(phrase: NonNullable<SpeechQueue["phrase"]>, aborted: boolean): void {
    if (this.phrase !== phrase) return;
    this.phrase = null;
    if (phrase.maxTimer !== undefined) this.clock.clearTimeout(phrase.maxTimer);
    this.cancelGrace();
    if (aborted) phrase.controller.abort();
    this.emit({ type: "phraseEnd", aborted, at: this.clock.now() });
    this.pump();
  }

  private pump(): void {
    if (this.dead) return;
    while (this.cursor < this.entries.length && this.entries[this.cursor].status === "skipped") this.cursor += 1;
    if (!this.paused) this.startSyntheses();
    const head = this.entries[this.cursor];
    if (head && head.status === "ready" && !this.paused) this.startPlayback(head);
    if (this.closed && this.cursor >= this.entries.length) {
      this.dead = true;
      this.detachRoot();
      this.emit({ type: "drained", at: this.clock.now() });
      this.resolveDrained();
    }
  }

  private startSyntheses(): void {
    const window = this.prefetchDepth() + 1;
    let active = 0;
    for (let index = this.cursor; index < this.entries.length; index += 1) {
      const entry = this.entries[index];
      if (entry.status === "skipped") continue;
      if (entry.status === "queued") {
        if (active >= window) break;
        this.synthesize(entry);
      }
      active += 1;
    }
  }

  private synthesize(entry: Entry): void {
    entry.status = "synthesizing";
    entry.synthesisStartedAt = this.clock.now();
    void this.makeClip(entry);
  }

  private async makeClip(entry: Entry): Promise<void> {
    const signal = entry.controller.signal;
    let usedFallback = this.engineSwitched;
    let engine = this.engine;
    const attempts = this.retries + 1;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        const clip = await engine.synthesize(entry.text, signal);
        if (signal.aborted || this.dead) {
          clip.release?.();
          return;
        }
        if (!usedFallback) this.consecutiveFailures = 0;
        this.clipReady(entry, clip);
        return;
      } catch (error) {
        if (signal.aborted || this.dead) return;
        this.emit({ type: "clipFailed", index: entry.index, stage: "synthesize", error, willRetry: attempt + 1 < attempts, at: this.clock.now() });
      }
    }
    const fallback = this.options.fallbackEngine;
    if (fallback && !usedFallback) {
      usedFallback = true;
      engine = fallback;
      try {
        const clip = await engine.synthesize(entry.text, signal);
        if (signal.aborted || this.dead) {
          clip.release?.();
          return;
        }
        this.noteFailure();
        this.clipReady(entry, clip);
        return;
      } catch (error) {
        if (signal.aborted || this.dead) return;
        this.emit({ type: "clipFailed", index: entry.index, stage: "synthesize", error, willRetry: false, at: this.clock.now() });
      }
    }
    this.noteFailure();
    this.skip(entry);
  }

  private clipReady(entry: Entry, clip: PreparedClip): void {
    const now = this.clock.now();
    if (entry.synthesisStartedAt !== undefined) this.averageSynthesisMs = this.average(this.averageSynthesisMs, now - entry.synthesisStartedAt);
    entry.clip = clip;
    entry.status = "ready";
    this.emit({ type: "clipReady", index: entry.index, at: now });
    this.pump();
  }

  private average(previous: number, sample: number): number {
    return previous === 0 ? sample : previous * 0.5 + sample * 0.5;
  }

  private noteFailure(): void {
    this.consecutiveFailures += 1;
    if (!this.engineSwitched && this.options.fallbackEngine && this.consecutiveFailures >= this.switchAfter) {
      this.engineSwitched = true;
      this.engine = this.options.fallbackEngine;
      this.emit({ type: "engineSwitched", at: this.clock.now() });
    }
  }

  private skip(entry: Entry): void {
    if (this.dead) return;
    entry.status = "skipped";
    this.release(entry);
    this.emit({ type: "clipSkipped", index: entry.index, at: this.clock.now() });
    this.pump();
  }

  private startPlayback(entry: Entry): void {
    if (this.phrase) {
      if (this.graceTimer === null) {
        this.graceTimer = this.clock.setTimeout(() => {
          this.graceTimer = null;
          this.stopPhrase();
        }, this.graceMs);
      }
      return;
    }
    const clip = entry.clip;
    if (!clip) return;
    entry.status = "playing";
    const startedAt = this.clock.now();
    this.emit({ type: "clipStart", index: entry.index, text: entry.text, at: startedAt });
    const signal = entry.controller.signal;
    clip.play(signal).then(
      () => {
        if (this.dead || signal.aborted) return;
        const now = this.clock.now();
        this.averagePlayMs = this.average(this.averagePlayMs, now - startedAt);
        entry.status = "done";
        this.release(entry);
        this.cursor += 1;
        this.emit({ type: "clipEnd", index: entry.index, at: now });
        this.pump();
      },
      (error) => {
        if (this.dead || signal.aborted) return;
        this.emit({ type: "clipFailed", index: entry.index, stage: "play", error, willRetry: false, at: this.clock.now() });
        this.noteFailure();
        this.skip(entry);
      },
    );
  }
}
