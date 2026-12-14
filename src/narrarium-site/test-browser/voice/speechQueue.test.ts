import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SpeechQueue, systemClock, type PreparedClip, type QueueEvent, type SpeechEngine, type SpeechQueueOptions } from "@/assistant/voice/speechQueue";

interface FakeEngineOptions {
  latency?: (text: string) => number;
  duration?: (text: string) => number;
  failSynthesis?: (text: string, attempt: number) => boolean;
  failPlay?: (text: string) => boolean;
}

function abortable(ms: number, signal: AbortSignal, onDone: () => void, onFail: (error: unknown) => void): void {
  const timer = setTimeout(() => {
    signal.removeEventListener("abort", abort);
    onDone();
  }, ms);
  const abort = () => {
    clearTimeout(timer);
    onFail(new DOMException("aborted", "AbortError"));
  };
  if (signal.aborted) abort();
  else signal.addEventListener("abort", abort, { once: true });
}

class FakeEngine implements SpeechEngine {
  synthCalls: Array<{ text: string; signal: AbortSignal }> = [];
  attempts = new Map<string, number>();
  active = 0;
  maxActive = 0;
  played: string[] = [];
  released: string[] = [];
  stops = 0;
  pauses = 0;
  resumes = 0;
  private readonly options: FakeEngineOptions;

  constructor(options: FakeEngineOptions = {}) {
    this.options = options;
  }

  synthesize(text: string, signal: AbortSignal): Promise<PreparedClip> {
    this.synthCalls.push({ text, signal });
    const attempt = (this.attempts.get(text) ?? 0) + 1;
    this.attempts.set(text, attempt);
    this.active += 1;
    this.maxActive = Math.max(this.maxActive, this.active);
    return new Promise<PreparedClip>((resolve, reject) => {
      abortable(
        this.options.latency?.(text) ?? 100,
        signal,
        () => {
          this.active -= 1;
          if (this.options.failSynthesis?.(text, attempt)) {
            reject(new Error(`synthesis failed: ${text}`));
            return;
          }
          resolve({
            play: (playSignal) =>
              new Promise<void>((done, fail) => {
                this.played.push(text);
                abortable(this.options.duration?.(text) ?? 1000, playSignal, () => (this.options.failPlay?.(text) ? fail(new Error(`play failed: ${text}`)) : done()), fail);
              }),
            release: () => this.released.push(text),
          });
        },
        (error) => {
          this.active -= 1;
          reject(error);
        },
      );
    });
  }

  stop(): void {
    this.stops += 1;
  }

  pause(): void {
    this.pauses += 1;
  }

  resume(): void {
    this.resumes += 1;
  }
}

function setup(options: Partial<Omit<SpeechQueueOptions, "engine">> & { engine?: SpeechEngine } = {}) {
  const engine = options.engine ?? new FakeEngine();
  const events: QueueEvent[] = [];
  const queue = new SpeechQueue({ ...options, engine });
  queue.on((event) => events.push(event));
  return { queue, engine: engine as FakeEngine, events };
}

let T0 = 0;
const last = <T,>(items: T[]): T => items[items.length - 1];
const types = (events: QueueEvent[]) => events.map((event) => event.type);
const starts = (events: QueueEvent[]): Array<[number, number]> => events.flatMap((event): Array<[number, number]> => (event.type === "clipStart" ? [[event.index, event.at - T0]] : []));

beforeEach(() => {
  vi.useFakeTimers();
  T0 = Date.now();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("speech queue: ordering and prefetch", () => {
  it("plays the clips in order, each starting when the previous one ends, with no gap when the next was prefetched", async () => {
    const { queue, events } = setup({ engine: new FakeEngine({ latency: () => 100, duration: () => 1000 }) });
    queue.enqueue("uno");
    queue.enqueue("due");
    queue.enqueue("tre");
    queue.close();
    await vi.advanceTimersByTimeAsync(10_000);
    await queue.drained;
    expect(starts(events)).toEqual([[0, 100], [1, 1100], [2, 2100]]);
    expect(types(events).filter((type) => type === "clipEnd")).toHaveLength(3);
    expect(last(types(events))).toBe("drained");
  });

  it("keeps the order when a later clip is synthesised first", async () => {
    const { queue, events } = setup({ engine: new FakeEngine({ latency: (text) => (text === "uno" ? 900 : 50), duration: () => 200 }) });
    queue.enqueue("uno");
    queue.enqueue("due");
    queue.enqueue("tre");
    queue.close();
    await vi.advanceTimersByTimeAsync(5000);
    expect(events.flatMap((event) => (event.type === "clipReady" ? [event.index] : []))).toEqual([1, 2, 0]);
    expect(starts(events).map(([index]) => index)).toEqual([0, 1, 2]);
    expect(starts(events)[0]).toEqual([0, 900]);
  });

  it("synthesises at most prefetch + 1 clips at once and slides the window as clips are played", async () => {
    const engine = new FakeEngine({ latency: () => 100, duration: () => 1000 });
    const { queue } = setup({ engine, prefetch: 2, adaptivePrefetch: false });
    for (const text of ["a", "b", "c", "d", "e", "f"]) queue.enqueue(text);
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.synthCalls.map((call) => call.text)).toEqual(["a", "b", "c"]);
    await vi.advanceTimersByTimeAsync(100);
    expect(engine.synthCalls).toHaveLength(3);
    expect(queue.snapshot().playing).toBe(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(engine.synthCalls.map((call) => call.text)).toEqual(["a", "b", "c", "d"]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(engine.synthCalls.map((call) => call.text)).toEqual(["a", "b", "c", "d", "e"]);
    expect(engine.maxActive).toBeLessThanOrEqual(3);
  });

  it("a prefetch of 0 synthesises just in time (the browser engine)", async () => {
    const engine = new FakeEngine({ latency: () => 0, duration: () => 500 });
    const { queue } = setup({ engine, prefetch: 0 });
    queue.enqueue("a");
    queue.enqueue("b");
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.synthCalls.map((call) => call.text)).toEqual(["a"]);
    expect(queue.snapshot().prefetch).toBe(0);
    await vi.advanceTimersByTimeAsync(500);
    expect(engine.synthCalls.map((call) => call.text)).toEqual(["a", "b"]);
  });

  it("looks one clip further ahead when synthesis is slow against playback", async () => {
    const engine = new FakeEngine({ latency: () => 800, duration: () => 1000 });
    const { queue } = setup({ engine, prefetch: 2 });
    for (const text of ["a", "b", "c", "d", "e", "f", "g"]) queue.enqueue(text);
    expect(queue.snapshot().prefetch).toBe(2);
    await vi.advanceTimersByTimeAsync(800);
    await vi.advanceTimersByTimeAsync(1000);
    expect(queue.snapshot().prefetch).toBe(3);
    expect(engine.synthCalls.map((call) => call.text)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("does not look further ahead when synthesis is fast, or when adaptive prefetch is off", async () => {
    const fast = setup({ engine: new FakeEngine({ latency: () => 100, duration: () => 1000 }), prefetch: 2 });
    const off = setup({ engine: new FakeEngine({ latency: () => 800, duration: () => 1000 }), prefetch: 2, adaptivePrefetch: false });
    for (const text of ["a", "b", "c"]) {
      fast.queue.enqueue(text);
      off.queue.enqueue(text);
    }
    await vi.advanceTimersByTimeAsync(3000);
    expect(fast.queue.snapshot().prefetch).toBe(2);
    expect(off.queue.snapshot().prefetch).toBe(2);
  });

  it("ignores empty sentences and trims the text", async () => {
    const engine = new FakeEngine();
    const { queue } = setup({ engine });
    expect(queue.enqueue("   ")).toBe(-1);
    expect(queue.enqueue("  ciao  ")).toBe(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.synthCalls[0].text).toBe("ciao");
  });
});

describe("speech queue: failures never stop the dialogue", () => {
  it("retries a failing synthesis once, then skips that clip and plays the rest", async () => {
    const engine = new FakeEngine({ failSynthesis: (text) => text === "rotta" });
    const { queue, events } = setup({ engine });
    queue.enqueue("uno");
    queue.enqueue("rotta");
    queue.enqueue("tre");
    queue.close();
    await vi.advanceTimersByTimeAsync(10_000);
    await queue.drained;
    expect(engine.played).toEqual(["uno", "tre"]);
    expect(engine.attempts.get("rotta")).toBe(2);
    expect(events.flatMap((event) => (event.type === "clipFailed" ? [event.willRetry] : []))).toEqual([true, false]);
    expect(events.flatMap((event) => (event.type === "clipSkipped" ? [event.index] : []))).toEqual([1]);
  });

  it("a retry that works plays the clip", async () => {
    const engine = new FakeEngine({ failSynthesis: (_text, attempt) => attempt === 1 });
    const { queue, events } = setup({ engine });
    queue.enqueue("uno");
    queue.close();
    await vi.advanceTimersByTimeAsync(5000);
    await queue.drained;
    expect(engine.played).toEqual(["uno"]);
    expect(types(events)).not.toContain("clipSkipped");
  });

  it("with retries 0 the first failure goes straight to the fallback", async () => {
    const main = new FakeEngine({ failSynthesis: () => true });
    const fallback = new FakeEngine();
    const { queue } = setup({ engine: main, fallbackEngine: fallback, retries: 0 });
    queue.enqueue("uno");
    queue.close();
    await vi.advanceTimersByTimeAsync(5000);
    expect(main.attempts.get("uno")).toBe(1);
    expect(fallback.played).toEqual(["uno"]);
  });

  it("a clip the main engine fails twice goes to the fallback engine for that clip only", async () => {
    const main = new FakeEngine({ failSynthesis: (text) => text === "rotta" });
    const fallback = new FakeEngine();
    const { queue, events } = setup({ engine: main, fallbackEngine: fallback });
    for (const text of ["uno", "rotta", "tre"]) queue.enqueue(text);
    queue.close();
    await vi.advanceTimersByTimeAsync(10_000);
    await queue.drained;
    expect(main.played).toEqual(["uno", "tre"]);
    expect(fallback.played).toEqual(["rotta"]);
    expect(types(events)).not.toContain("clipSkipped");
    expect(types(events)).not.toContain("engineSwitched");
  });

  it("skips a clip when the fallback fails too", async () => {
    const main = new FakeEngine({ failSynthesis: () => true });
    const fallback = new FakeEngine({ failSynthesis: () => true });
    const { queue, events } = setup({ engine: main, fallbackEngine: fallback, switchAfterFailures: 99 });
    queue.enqueue("uno");
    queue.close();
    await vi.advanceTimersByTimeAsync(5000);
    await queue.drained;
    expect(types(events)).toContain("clipSkipped");
    expect(last(types(events))).toBe("drained");
  });

  it("after three failures in a row the rest of the turn uses the fallback engine, announced once", async () => {
    const main = new FakeEngine({ failSynthesis: () => true });
    const fallback = new FakeEngine();
    const { queue, events } = setup({ engine: main, fallbackEngine: fallback, prefetch: 0 });
    for (const text of ["a", "b", "c", "d", "e"]) queue.enqueue(text);
    queue.close();
    await vi.advanceTimersByTimeAsync(30_000);
    await queue.drained;
    expect(types(events).filter((type) => type === "engineSwitched")).toHaveLength(1);
    expect(fallback.played).toEqual(["a", "b", "c", "d", "e"]);
    expect(main.attempts.has("d")).toBe(false);
    expect(main.attempts.has("e")).toBe(false);
    expect(queue.snapshot().engineSwitched).toBe(true);
  });

  it("a success resets the count of failures in a row", async () => {
    const main = new FakeEngine({ failSynthesis: (text) => text.startsWith("x") });
    const fallback = new FakeEngine();
    const { queue, events } = setup({ engine: main, fallbackEngine: fallback, prefetch: 0 });
    for (const text of ["x1", "x2", "ok", "x3", "x4"]) queue.enqueue(text);
    queue.close();
    await vi.advanceTimersByTimeAsync(30_000);
    await queue.drained;
    expect(types(events)).not.toContain("engineSwitched");
    expect(main.played).toEqual(["ok"]);
  });

  it("without a fallback, failing clips are skipped and the engine is never switched", async () => {
    const main = new FakeEngine({ failSynthesis: () => true });
    const { queue, events } = setup({ engine: main, prefetch: 0 });
    for (const text of ["a", "b", "c", "d"]) queue.enqueue(text);
    queue.close();
    await vi.advanceTimersByTimeAsync(30_000);
    await queue.drained;
    expect(types(events).filter((type) => type === "clipSkipped")).toHaveLength(4);
    expect(types(events)).not.toContain("engineSwitched");
  });

  it("a clip that fails while playing is skipped and the next one plays", async () => {
    const engine = new FakeEngine({ failPlay: (text) => text === "uno", duration: () => 500 });
    const { queue, events } = setup({ engine });
    queue.enqueue("uno");
    queue.enqueue("due");
    queue.close();
    await vi.advanceTimersByTimeAsync(5000);
    await queue.drained;
    expect(engine.played).toEqual(["uno", "due"]);
    expect(events.find((event) => event.type === "clipFailed")).toMatchObject({ type: "clipFailed", index: 0, stage: "play", willRetry: false });
    expect(engine.released).toEqual(["uno", "due"]);
    expect(types(events)).toContain("clipSkipped");
  });

  it("a skipped clip in the middle does not stall the window", async () => {
    const engine = new FakeEngine({ failSynthesis: (text) => text === "b", latency: () => 100, duration: () => 1000 });
    const { queue, events } = setup({ engine, prefetch: 1 });
    for (const text of ["a", "b", "c", "d"]) queue.enqueue(text);
    queue.close();
    await vi.advanceTimersByTimeAsync(20_000);
    await queue.drained;
    expect(engine.played).toEqual(["a", "c", "d"]);
    expect(starts(events).map(([index]) => index)).toEqual([0, 2, 3]);
  });
});

describe("speech queue: interrupt", () => {
  it("aborts pending syntheses, stops the sound, drops the rest, releases clips and resolves drained", async () => {
    const engine = new FakeEngine({ latency: (text) => (text === "lenta" ? 5000 : 100), duration: () => 3000 });
    const { queue, events } = setup({ engine, prefetch: 2 });
    for (const text of ["uno", "due", "lenta", "quattro", "cinque"]) queue.enqueue(text);
    await vi.advanceTimersByTimeAsync(1000);
    expect(queue.snapshot().playing).toBe(0);
    expect(queue.interrupt()).toBe(5);
    expect(engine.stops).toBe(1);
    expect(engine.synthCalls.map((call) => call.text)).toEqual(["uno", "due", "lenta"]);
    expect(engine.synthCalls.every((call) => call.signal.aborted)).toBe(true);
    expect(engine.released).toEqual(expect.arrayContaining(["uno", "due"]));
    await expect(queue.drained).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(engine.played).toEqual(["uno"]);
    expect(types(events)).not.toContain("clipEnd");
    expect(last(events)).toMatchObject({ type: "interrupted", dropped: 5 });
    expect(types(events)).not.toContain("drained");
    expect(queue.snapshot()).toMatchObject({ interrupted: true, pending: 0, playing: null });
  });

  it("counts every sentence not yet spoken as dropped, also the ones not synthesised yet", async () => {
    const { queue } = setup({ prefetch: 0 });
    for (const text of ["a", "b", "c", "d"]) queue.enqueue(text);
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.interrupt()).toBe(4);
  });

  it("is ignored by everything afterwards: enqueue, close, pause, resume, a second interrupt", async () => {
    const engine = new FakeEngine();
    const { queue, events } = setup({ engine });
    queue.interrupt();
    expect(queue.enqueue("tardi")).toBe(-1);
    queue.close();
    queue.pause();
    queue.resume();
    expect(queue.interrupt()).toBe(0);
    expect(queue.speakPhrase("x")).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(engine.synthCalls).toHaveLength(0);
    expect(types(events)).toEqual(["interrupted"]);
  });

  it("an interrupted synthesis that fails because of the abort is not reported as a failure", async () => {
    const { queue, events } = setup({ engine: new FakeEngine({ latency: () => 1000 }) });
    queue.enqueue("uno");
    await vi.advanceTimersByTimeAsync(10);
    queue.interrupt();
    await vi.advanceTimersByTimeAsync(5000);
    expect(types(events)).not.toContain("clipFailed");
    expect(types(events)).not.toContain("clipSkipped");
  });

  it("a clip that finishes synthesising after the interrupt is released and never played", async () => {
    let resolveLate: (clip: PreparedClip) => void = () => undefined;
    const released: string[] = [];
    const played: string[] = [];
    const engine: SpeechEngine = { synthesize: () => new Promise<PreparedClip>((resolve) => (resolveLate = resolve)) };
    const { queue } = setup({ engine });
    queue.enqueue("uno");
    queue.interrupt();
    resolveLate({ play: async () => void played.push("uno"), release: () => released.push("uno") });
    await vi.advanceTimersByTimeAsync(10);
    expect(released).toEqual(["uno"]);
    expect(played).toEqual([]);
  });

  it("a fallback clip that finishes after the interrupt is released too", async () => {
    let resolveLate: (clip: PreparedClip) => void = () => undefined;
    const released: string[] = [];
    const main: SpeechEngine = { synthesize: () => Promise.reject(new Error("no")) };
    const fallback: SpeechEngine = { synthesize: () => new Promise<PreparedClip>((resolve) => (resolveLate = resolve)), stop: vi.fn() };
    const { queue } = setup({ engine: main, fallbackEngine: fallback, retries: 0 });
    queue.enqueue("uno");
    await vi.advanceTimersByTimeAsync(10);
    queue.interrupt();
    resolveLate({ play: async () => undefined, release: () => released.push("fb") });
    await vi.advanceTimersByTimeAsync(10);
    expect(released).toEqual(["fb"]);
    expect(fallback.stop).toHaveBeenCalledTimes(1);
  });

  it("a fallback synthesis that fails after the interrupt is ignored", async () => {
    let rejectLate: (error: Error) => void = () => undefined;
    const main: SpeechEngine = { synthesize: () => Promise.reject(new Error("no")) };
    const fallback: SpeechEngine = { synthesize: () => new Promise<PreparedClip>((_resolve, reject) => (rejectLate = reject)) };
    const { queue, events } = setup({ engine: main, fallbackEngine: fallback, retries: 0 });
    queue.enqueue("uno");
    await vi.advanceTimersByTimeAsync(10);
    queue.interrupt();
    rejectLate(new Error("late"));
    await vi.advanceTimersByTimeAsync(10);
    expect(types(events)).toEqual(["clipQueued", "clipFailed", "interrupted"]);
  });

  it("a play failure after the interrupt is ignored", async () => {
    let rejectPlay: (error: Error) => void = () => undefined;
    const engine: SpeechEngine = { synthesize: async () => ({ play: () => new Promise<void>((_resolve, reject) => (rejectPlay = reject)) }) };
    const { queue, events } = setup({ engine });
    queue.enqueue("uno");
    await vi.advanceTimersByTimeAsync(10);
    queue.interrupt();
    rejectPlay(new Error("late"));
    await vi.advanceTimersByTimeAsync(10);
    expect(types(events)).not.toContain("clipFailed");
  });

  it("a play that ends after the interrupt does not advance anything", async () => {
    let endPlay: () => void = () => undefined;
    const engine: SpeechEngine = { synthesize: async () => ({ play: () => new Promise<void>((resolve) => (endPlay = resolve)) }) };
    const { queue, events } = setup({ engine });
    queue.enqueue("uno");
    await vi.advanceTimersByTimeAsync(10);
    queue.interrupt();
    endPlay();
    await vi.advanceTimersByTimeAsync(10);
    expect(types(events)).not.toContain("clipEnd");
  });

  it("aborting the turn's signal interrupts the queue", async () => {
    const controller = new AbortController();
    const { queue, engine } = setup({ signal: controller.signal });
    queue.enqueue("uno");
    await vi.advanceTimersByTimeAsync(10);
    controller.abort();
    expect(queue.snapshot().interrupted).toBe(true);
    expect(engine.stops).toBe(1);
    await expect(queue.drained).resolves.toBeUndefined();
  });

  it("a signal that is already aborted gives an interrupted queue", async () => {
    const controller = new AbortController();
    controller.abort();
    const { queue } = setup({ signal: controller.signal });
    expect(queue.enqueue("uno")).toBe(-1);
    await expect(queue.drained).resolves.toBeUndefined();
  });

  it("a queue that drained detaches from the turn's signal", async () => {
    const controller = new AbortController();
    const { queue, engine } = setup({ signal: controller.signal });
    queue.close();
    await queue.drained;
    controller.abort();
    expect(engine.stops).toBe(0);
    expect(queue.snapshot().interrupted).toBe(false);
  });

  it("interrupting stops a waiting phrase too", async () => {
    const aborted: boolean[] = [];
    const phrasePlayer = (_text: string, signal: AbortSignal) =>
      new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => {
          aborted.push(true);
          resolve();
        }),
      );
    const { queue, events } = setup({ phrasePlayer });
    expect(queue.speakPhrase("Un attimo")).toBe(true);
    queue.interrupt();
    expect(aborted).toEqual([true]);
    expect(types(events)).toEqual(["phraseStart", "phraseEnd", "interrupted"]);
  });
});

describe("speech queue: pause and resume", () => {
  it("freezes playback and prefetch, and picks up again on resume", async () => {
    const engine = new FakeEngine({ latency: () => 100, duration: () => 1000 });
    const { queue, events } = setup({ engine, prefetch: 1, adaptivePrefetch: false });
    for (const text of ["a", "b", "c", "d"]) queue.enqueue(text);
    await vi.advanceTimersByTimeAsync(150);
    expect(queue.snapshot().playing).toBe(0);
    queue.pause();
    queue.pause();
    expect(engine.pauses).toBe(1);
    expect(queue.snapshot().paused).toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(engine.synthCalls.map((call) => call.text)).toEqual(["a", "b"]);
    queue.resume();
    queue.resume();
    expect(engine.resumes).toBe(1);
    expect(types(events).filter((type) => type === "paused" || type === "resumed")).toEqual(["paused", "resumed"]);
    queue.close();
    await vi.advanceTimersByTimeAsync(20_000);
    await queue.drained;
    expect(engine.played).toEqual(["a", "b", "c", "d"]);
  });

  it("a clip that becomes ready while paused waits for the resume", async () => {
    const engine = new FakeEngine({ latency: () => 500, duration: () => 100 });
    const { queue } = setup({ engine });
    queue.enqueue("a");
    queue.pause();
    await vi.advanceTimersByTimeAsync(2000);
    expect(engine.played).toEqual([]);
    queue.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.played).toEqual(["a"]);
  });

  it("enqueue while paused starts no synthesis until the resume", async () => {
    const engine = new FakeEngine();
    const { queue } = setup({ engine });
    queue.pause();
    queue.enqueue("a");
    await vi.advanceTimersByTimeAsync(1000);
    expect(engine.synthCalls).toHaveLength(0);
    queue.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.synthCalls).toHaveLength(1);
  });

  it("pausing stops a waiting phrase and refuses a new one", () => {
    const phrasePlayer = (_text: string, signal: AbortSignal) => new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
    const { queue } = setup({ phrasePlayer });
    expect(queue.speakPhrase("uno")).toBe(true);
    queue.pause();
    expect(queue.snapshot().phraseActive).toBe(false);
    expect(queue.speakPhrase("due")).toBe(false);
  });
});

describe("speech queue: waiting phrases", () => {
  function phraseSetup(phraseMs: number, extra: Partial<SpeechQueueOptions> = {}) {
    const spoken: string[] = [];
    const aborted: string[] = [];
    const phrasePlayer = (text: string, signal: AbortSignal) =>
      new Promise<void>((resolve) => {
        spoken.push(text);
        const timer = setTimeout(resolve, phraseMs);
        signal.addEventListener("abort", () => {
          clearTimeout(timer);
          aborted.push(text);
          resolve();
        });
      });
    const engine = new FakeEngine({ latency: () => 100, duration: () => 1000 });
    return { ...setup({ ...extra, engine, phrasePlayer }), spoken, aborted };
  }

  it("a phrase in progress yields to the first real clip after the grace period", async () => {
    const { queue, events, spoken, aborted } = phraseSetup(2400);
    expect(queue.speakPhrase("Un attimo")).toBe(true);
    queue.enqueue("Ecco la risposta.");
    await vi.advanceTimersByTimeAsync(100);
    expect(starts(events)).toEqual([]);
    await vi.advanceTimersByTimeAsync(599);
    expect(starts(events)).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(spoken).toEqual(["Un attimo"]);
    expect(aborted).toEqual(["Un attimo"]);
    expect(starts(events)).toEqual([[0, 700]]);
    expect(events.find((event) => event.type === "phraseEnd")).toMatchObject({ aborted: true });
  });

  it("a phrase that ends within the grace lets the clip start at once", async () => {
    const { queue, events, aborted } = phraseSetup(400);
    queue.speakPhrase("Un attimo");
    queue.enqueue("Ecco.");
    await vi.advanceTimersByTimeAsync(1000);
    expect(starts(events)).toEqual([[0, 400]]);
    expect(aborted).toEqual([]);
    expect(events.find((event) => event.type === "phraseEnd")).toMatchObject({ aborted: false });
  });

  it("with no clip around, a phrase is cut at the maximum length", async () => {
    const { queue, events, aborted } = phraseSetup(10_000);
    queue.speakPhrase("Una frase molto lunga");
    await vi.advanceTimersByTimeAsync(2499);
    expect(aborted).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(aborted).toEqual(["Una frase molto lunga"]);
    expect(types(events)).toEqual(["phraseStart", "phraseEnd"]);
  });

  it("honours a custom grace and maximum", async () => {
    const { queue, events } = phraseSetup(5000, { phraseGraceMs: 100, phraseMaxMs: 300 });
    queue.speakPhrase("x");
    queue.enqueue("Ecco.");
    await vi.advanceTimersByTimeAsync(250);
    expect(starts(events)).toEqual([[0, 200]]);
  });

  it("a second phrase is refused while one is on, and a phrase is refused while a real clip is playing", async () => {
    const { queue } = phraseSetup(300);
    expect(queue.speakPhrase("uno")).toBe(true);
    expect(queue.speakPhrase("due")).toBe(false);
    await vi.advanceTimersByTimeAsync(300);
    queue.enqueue("Ecco.");
    await vi.advanceTimersByTimeAsync(100);
    expect(queue.snapshot().playing).toBe(0);
    expect(queue.speakPhrase("tre")).toBe(false);
  });

  it("a phrase is refused while a clip is ready", async () => {
    const engine = new FakeEngine({ latency: () => 50, duration: () => 1000 });
    const { queue } = setup({ engine, phrasePlayer: async () => undefined });
    queue.pause();
    queue.enqueue("a");
    queue.resume();
    queue.pause();
    await vi.advanceTimersByTimeAsync(50);
    queue.resume();
    expect(queue.speakPhrase("x")).toBe(false);
  });

  it("is refused when there is no phrase player", () => {
    const { queue } = setup();
    expect(queue.speakPhrase("x")).toBe(false);
  });

  it("a rejecting phrase player ends the phrase", async () => {
    const { queue, events } = setup({ phrasePlayer: () => Promise.reject(new Error("no voice")) });
    expect(queue.speakPhrase("x")).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(types(events)).toEqual(["phraseStart", "phraseEnd"]);
    expect(queue.snapshot().phraseActive).toBe(false);
  });

  it("the grace period is armed once per phrase", async () => {
    const { queue, events } = phraseSetup(5000);
    queue.speakPhrase("x");
    queue.enqueue("uno");
    queue.enqueue("due");
    await vi.advanceTimersByTimeAsync(400);
    await vi.advanceTimersByTimeAsync(400);
    expect(starts(events)).toEqual([[0, 700]]);
  });

  it("pausing during the grace cancels it", async () => {
    const { queue, events } = phraseSetup(5000);
    queue.speakPhrase("x");
    queue.enqueue("uno");
    await vi.advanceTimersByTimeAsync(200);
    queue.pause();
    await vi.advanceTimersByTimeAsync(2000);
    expect(starts(events)).toEqual([]);
    queue.resume();
    expect(starts(events)).toEqual([[0, 2200]]);
  });
});

describe("speech queue: closing and events", () => {
  it("closing an empty queue drains at once", async () => {
    const { queue, events } = setup();
    queue.close();
    queue.close();
    await queue.drained;
    expect(types(events)).toEqual(["drained"]);
  });

  it("does not drain before the last clip has been spoken, even when closed early", async () => {
    const { queue, events } = setup({ engine: new FakeEngine({ latency: () => 100, duration: () => 1000 }) });
    queue.enqueue("uno");
    queue.close();
    expect(queue.enqueue("tardi")).toBe(-1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(types(events)).not.toContain("drained");
    await vi.advanceTimersByTimeAsync(100);
    expect(last(types(events))).toBe("drained");
  });

  it("the snapshot follows the clips", async () => {
    const { queue } = setup({ engine: new FakeEngine({ latency: () => 100, duration: () => 1000 }) });
    expect(queue.snapshot()).toMatchObject({ playing: null, pending: 0, paused: false, closed: false, interrupted: false, phraseActive: false, engineSwitched: false });
    queue.enqueue("uno");
    queue.enqueue("due");
    expect(queue.snapshot().pending).toBe(2);
    await vi.advanceTimersByTimeAsync(200);
    expect(queue.snapshot()).toMatchObject({ playing: 0, pending: 2 });
    queue.close();
    expect(queue.snapshot().closed).toBe(true);
  });

  it("a listener can unsubscribe", () => {
    const { queue } = setup();
    const seen: string[] = [];
    const off = queue.on((event) => seen.push(event.type));
    queue.enqueue("uno");
    off();
    queue.enqueue("due");
    expect(seen).toEqual(["clipQueued"]);
  });

  it("clip events carry the text and the time", async () => {
    const { queue, events } = setup({ engine: new FakeEngine({ latency: () => 250, duration: () => 100 }) });
    queue.enqueue("uno");
    await vi.advanceTimersByTimeAsync(400);
    expect(events.find((event) => event.type === "clipStart")).toMatchObject({ index: 0, text: "uno", at: T0 + 250 });
    expect(events.find((event) => event.type === "clipEnd")).toMatchObject({ index: 0, at: T0 + 350 });
  });
});

describe("system clock", () => {
  it("is the real clock", () => {
    const handle = systemClock.setTimeout(() => undefined, 1_000_000);
    systemClock.clearTimeout(handle);
    expect(typeof systemClock.now()).toBe("number");
  });

  it("a queue with the default clock speaks and drains", async () => {
    vi.useRealTimers();
    const engine: SpeechEngine = { synthesize: async () => ({ play: async () => undefined }) };
    const queue = new SpeechQueue({ engine });
    queue.enqueue("uno");
    queue.close();
    await queue.drained;
    expect(queue.snapshot().pending).toBe(0);
  });
});
