import { describe, expect, it } from "vitest";
import { DEFAULT_VAD_CONFIG, createVad, type Vad, type VadEvent } from "@/assistant/voice/vad";

const STEP = 50;

/** Feeds a script of [rms, durationMs] segments at 50 ms per sample from `from`; returns the events with their times and the end time. */
function feed(vad: Vad, script: Array<[number, number]>, from = 0): { events: VadEvent[]; end: number } {
  const events: VadEvent[] = [];
  let at = from;
  for (const [rms, duration] of script) {
    for (let elapsed = 0; elapsed < duration; elapsed += STEP) {
      events.push(...vad.push(rms, at));
      at += STEP;
    }
  }
  return { events, end: at };
}

const kinds = (events: VadEvent[]) => events.map((event) => event.type);
const QUIET = 0.004;
const SPEECH = 0.1;

describe("vad", () => {
  it("finds an utterance: start after 250 ms of speech, end after 900 ms of quiet", () => {
    const vad = createVad();
    const { events } = feed(vad, [[QUIET, 2000], [SPEECH, 1500], [QUIET, 1500]]);
    expect(kinds(events)).toEqual(["speechStart", "speechEnd"]);
    const [start, end] = events as [Extract<VadEvent, { type: "speechStart" }>, Extract<VadEvent, { type: "speechEnd" }>];
    expect(start.startedAt).toBe(2000);
    expect(start.at).toBe(2250);
    expect(end.reason).toBe("silence");
    expect(end.durationMs).toBe(1450);
    expect(end.at).toBe(3450 + 900);
    expect(vad.phase()).toBe("idle");
  });

  it("ends the utterance exactly 900 ms after the last loud sample", () => {
    const vad = createVad();
    const { events } = feed(vad, [[SPEECH, 1000], [QUIET, 2000]]);
    const end = events.find((event) => event.type === "speechEnd")!;
    expect(end.at - 950).toBe(900);
  });

  it("does not start on a short burst (a click, a cough under 250 ms)", () => {
    const vad = createVad();
    const { events } = feed(vad, [[QUIET, 1000], [SPEECH, 200], [QUIET, 2000]]);
    expect(events).toEqual([]);
    expect(vad.phase()).toBe("idle");
  });

  it("discards an utterance shorter than 400 ms as too short", () => {
    const vad = createVad({ speechMs: 100 });
    const { events } = feed(vad, [[QUIET, 1000], [SPEECH, 300], [QUIET, 2000]]);
    expect(kinds(events)).toEqual(["speechStart", "tooShort"]);
    expect((events[1] as Extract<VadEvent, { type: "tooShort" }>).durationMs).toBeLessThan(400);
  });

  it("a pause inside the utterance shorter than 900 ms does not end it", () => {
    const vad = createVad();
    const { events } = feed(vad, [[QUIET, 1000], [SPEECH, 1000], [QUIET, 800], [SPEECH, 1000], [QUIET, 1500]]);
    expect(kinds(events)).toEqual(["speechStart", "speechEnd"]);
    expect((events[1] as Extract<VadEvent, { type: "speechEnd" }>).durationMs).toBeGreaterThan(2500);
  });

  it("forces the end of an utterance at 60 s", () => {
    const vad = createVad();
    const { events } = feed(vad, [[QUIET, 500], [SPEECH, 61_000]]);
    expect(kinds(events).slice(0, 2)).toEqual(["speechStart", "speechEnd"]);
    expect(events[1]).toMatchObject({ reason: "max-length", durationMs: 60_000 });
  });

  it("adapts to a noisy room: the noise floor is the median of the last 1.5 s, speech must stand 3× above it", () => {
    const vad = createVad();
    feed(vad, [[0.01, 2000]]);
    expect(vad.noiseFloor()).toBeCloseTo(0.01);
    const moderate = feed(vad, [[0.025, 1000], [0.01, 1500]], 2000);
    expect(moderate.events).toEqual([]);
    const loud = feed(vad, [[0.08, 1000], [0.01, 1500]], moderate.end);
    expect(kinds(loud.events)).toEqual(["speechStart", "speechEnd"]);
  });

  it("the floor forgets the old noise after the window", () => {
    const vad = createVad();
    feed(vad, [[0.012, 2000], [0.005, 2000]]);
    expect(vad.noiseFloor()).toBeCloseTo(0.005);
  });

  it("an empty floor is 0 and the absolute minimum 0.015 applies", () => {
    const vad = createVad();
    expect(vad.noiseFloor()).toBe(0);
    expect(kinds(feed(vad, [[0.014, 1000]]).events)).toEqual([]);
    expect(kinds(feed(createVad(), [[0.02, 1000]]).events)).toEqual(["speechStart"]);
  });

  it("the median of an even number of samples is the mean of the two in the middle", () => {
    const vad = createVad();
    vad.push(0.002, 0);
    vad.push(0.004, 50);
    expect(vad.noiseFloor()).toBeCloseTo(0.003);
  });

  it("while the assistant speaks the threshold doubles and the onset must last 400 ms", () => {
    const vad = createVad();
    vad.setPlayback(true);
    const weak = feed(vad, [[QUIET, 1000], [0.025, 1000], [QUIET, 1000]]);
    expect(weak.events).toEqual([]);
    const clap = feed(vad, [[0.1, 350], [QUIET, 1000]], weak.end);
    expect(kinds(clap.events)).toEqual(["onset", "onsetRejected"]);
    const real = feed(vad, [[0.1, 1500], [QUIET, 1500]], clap.end);
    expect(kinds(real.events)).toEqual(["onset", "speechStart", "speechEnd"]);
    const start = real.events.find((event) => event.type === "speechStart")!;
    expect(start.at - (real.events[0] as { at: number }).at).toBe(400);
  });

  it("reports no onset outside playback", () => {
    const vad = createVad();
    expect(kinds(feed(vad, [[SPEECH, 100], [QUIET, 500]]).events)).toEqual([]);
  });

  it("playback can start and stop between utterances", () => {
    const vad = createVad();
    vad.setPlayback(true);
    vad.setPlayback(false);
    expect(kinds(feed(vad, [[QUIET, 500], [SPEECH, 500], [QUIET, 1500]]).events)).toEqual(["speechStart", "speechEnd"]);
  });

  it("reset forgets everything", () => {
    const vad = createVad();
    feed(vad, [[0.05, 2000], [SPEECH, 100]]);
    vad.reset();
    expect(vad.phase()).toBe("idle");
    expect(vad.noiseFloor()).toBe(0);
  });

  it("a second utterance works after the first", () => {
    const vad = createVad();
    const { events } = feed(vad, [[QUIET, 1000], [SPEECH, 1000], [QUIET, 2000], [SPEECH, 1000], [QUIET, 2000]]);
    expect(kinds(events)).toEqual(["speechStart", "speechEnd", "speechStart", "speechEnd"]);
  });

  it("takes overrides of the configuration", () => {
    expect(DEFAULT_VAD_CONFIG).toMatchObject({ speechMs: 250, endSilenceMs: 900, minUtteranceMs: 400, maxUtteranceMs: 60_000 });
    const vad = createVad({ endSilenceMs: 300 });
    const { events } = feed(vad, [[SPEECH, 1000], [QUIET, 600]]);
    expect(kinds(events)).toEqual(["speechStart", "speechEnd"]);
  });
});
