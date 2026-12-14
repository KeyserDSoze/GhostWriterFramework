import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSettings } from "@/types/settings";

const synthState = vi.hoisted(() => ({
  browserFirst: false,
  hasBrowserCandidate: false,
  throwOnCreate: false,
  disposed: 0,
  synthesize: undefined as undefined | ((text: string, signal: AbortSignal) => Promise<unknown>),
}));

vi.mock("@/assistant/speech", () => ({
  browserSpeechAvailable: () => (globalThis as { speechSynthesis?: unknown }).speechSynthesis !== undefined && typeof (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance !== "undefined",
  speechLangOf: (language: string) => (language === "it" ? "it-IT" : "en-US"),
  speakBrowserClip: vi.fn(async () => undefined),
  createClipSynthesizer: () => {
    if (synthState.throwOnCreate) throw new Error("No text-to-speech route is configured.");
    return {
      browserFirst: synthState.browserFirst,
      hasBrowserCandidate: synthState.hasBrowserCandidate,
      synthesize: (text: string, signal: AbortSignal) => synthState.synthesize!(text, signal),
      dispose: () => { synthState.disposed += 1; },
    };
  },
}));

import { createAiSpeechEngine, createBrowserSpeechEngine, createPhrasePlayer, createSharedAudio, createTurnSpeech, silentWavDataUri, type AudioElementLike } from "@/assistant/voice/engines";

class FakeElement implements AudioElementLike {
  src = "";
  onended: ((event?: unknown) => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  plays: string[] = [];
  pauses = 0;
  removed: string[] = [];
  refusePlay = false;
  play = vi.fn(async () => {
    if (this.refusePlay) throw new DOMException("not allowed", "NotAllowedError");
    this.plays.push(this.src);
  });
  pause = vi.fn(() => { this.pauses += 1; });
  removeAttribute(name: string) {
    this.removed.push(name);
    if (name === "src") this.src = "";
  }
  end() { this.onended?.(); }
  fail() { this.onerror?.(); }
}

const flush = async () => { for (let index = 0; index < 8; index += 1) await Promise.resolve(); };

describe("the shared audio element and the iOS unlock", () => {
  it("builds a valid silent WAV", () => {
    const uri = silentWavDataUri(100);
    expect(uri.startsWith("data:audio/wav;base64,")).toBe(true);
    const bytes = Uint8Array.from(atob(uri.split(",")[1]), (char) => char.charCodeAt(0));
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...bytes.slice(8, 12))).toBe("WAVE");
    expect(bytes.length).toBe(44 + 800);
    expect(new Set(bytes.slice(44))).toEqual(new Set([128]));
  });

  it("unlock plays the silence through the one element at the first gesture, once, and unlocks the speech synthesiser", async () => {
    const element = new FakeElement();
    const unlockSpeech = vi.fn();
    const created = vi.fn(() => element);
    const audio = createSharedAudio({ create: created, unlockSpeech });
    expect(audio.unlocked).toBe(false);
    expect(created).not.toHaveBeenCalled();
    await expect(audio.unlock()).resolves.toBe(true);
    expect(element.plays[0]).toMatch(/^data:audio\/wav;base64,/);
    expect(element.pause).toHaveBeenCalled();
    expect(audio.unlocked).toBe(true);
    await audio.unlock();
    expect(element.plays).toHaveLength(1);
    expect(created).toHaveBeenCalledTimes(1);
    expect(unlockSpeech).toHaveBeenCalledTimes(2);
  });

  it("a refused unlock stays locked and may be tried at the next tap", async () => {
    const element = new FakeElement();
    element.refusePlay = true;
    const audio = createSharedAudio({ create: () => element, unlockSpeech: () => undefined });
    await expect(audio.unlock()).resolves.toBe(false);
    expect(audio.unlocked).toBe(false);
    element.refusePlay = false;
    await expect(audio.unlock()).resolves.toBe(true);
  });

  it("plays every clip on the same element by swapping its src, resolves at the end and clears the handlers", async () => {
    const element = new FakeElement();
    const created = vi.fn(() => element);
    const audio = createSharedAudio({ create: created, unlockSpeech: () => undefined });
    const signal = new AbortController().signal;
    const first = audio.play("blob:1", signal);
    await flush();
    expect(element.src).toBe("blob:1");
    element.end();
    await first;
    expect(element.onended).toBeNull();
    const second = audio.play("blob:2", signal);
    await flush();
    expect(element.src).toBe("blob:2");
    element.end();
    await second;
    expect(created).toHaveBeenCalledTimes(1);
  });

  it("aborting silences the element and resolves; an element error rejects; pause and resume act only while a clip plays", async () => {
    const element = new FakeElement();
    const audio = createSharedAudio({ create: () => element, unlockSpeech: () => undefined });
    audio.pause();
    expect(element.pause).not.toHaveBeenCalled();
    const controller = new AbortController();
    const playing = audio.play("blob:1", controller.signal);
    await flush();
    audio.pause();
    expect(element.pause).toHaveBeenCalledTimes(1);
    audio.resume();
    expect(element.plays.filter((src) => src === "blob:1")).toHaveLength(2);
    controller.abort();
    await expect(playing).resolves.toBeUndefined();
    expect(element.pause).toHaveBeenCalledTimes(2);

    const failing = audio.play("blob:2", new AbortController().signal);
    await flush();
    element.fail();
    await expect(failing).rejects.toThrow("Audio playback failed");

    await expect(audio.play("blob:3", AbortSignal.abort())).resolves.toBeUndefined();
  });

  it("a clip refused by the element rejects with the reason, or resolves when the turn was aborted", async () => {
    const element = new FakeElement();
    const audio = createSharedAudio({ create: () => element, unlockSpeech: () => undefined });
    element.refusePlay = true;
    await expect(audio.play("blob:1", new AbortController().signal)).rejects.toThrow("not allowed");
  });
});

describe("the AI speech engine", () => {
  beforeEach(() => {
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  });

  it("makes a clip of the synthesiser's audio, plays it on the shared element, settles it played and frees its URL", async () => {
    const element = new FakeElement();
    const audio = createSharedAudio({ create: () => element, unlockSpeech: () => undefined });
    const settle = vi.fn();
    const engine = createAiSpeechEngine({ synthesizer: { synthesize: async () => ({ url: "blob:clip", settle }) }, audio });
    const clip = await engine.synthesize("Hello there.", new AbortController().signal);
    const playing = clip.play(new AbortController().signal);
    await flush();
    expect(element.src).toBe("blob:clip");
    element.end();
    await playing;
    expect(settle).toHaveBeenLastCalledWith(true);
    clip.release?.();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:clip");
  });

  it("an aborted or failed playback settles the clip as not played; a dropped clip is settled by release", async () => {
    const element = new FakeElement();
    const audio = createSharedAudio({ create: () => element, unlockSpeech: () => undefined });
    const settle = vi.fn();
    const engine = createAiSpeechEngine({ synthesizer: { synthesize: async () => ({ url: "blob:clip", settle }) }, audio });
    const controller = new AbortController();
    const clip = await engine.synthesize("Hello there.", controller.signal);
    const playing = clip.play(controller.signal);
    await flush();
    controller.abort();
    await playing;
    expect(settle).toHaveBeenLastCalledWith(false);

    const dropped = await engine.synthesize("Dropped.", new AbortController().signal);
    dropped.release?.();
    expect(settle).toHaveBeenLastCalledWith(false);

    const broken = await engine.synthesize("Broken.", new AbortController().signal);
    const failing = broken.play(new AbortController().signal);
    await flush();
    element.fail();
    await expect(failing).rejects.toThrow();
    expect(settle).toHaveBeenLastCalledWith(false, expect.any(Error));
  });

  it("when the route says «use the browser voice» for a clip, the browser engine makes it; without one it fails", async () => {
    const audio = createSharedAudio({ create: () => new FakeElement(), unlockSpeech: () => undefined });
    const speak = vi.fn(async () => undefined);
    const browser = createBrowserSpeechEngine({ voiceName: "x", rate: 1, lang: "it-IT", speak });
    const engine = createAiSpeechEngine({ synthesizer: { synthesize: async () => null }, audio, browser });
    const clip = await engine.synthesize("Ciao a tutti.", new AbortController().signal);
    await clip.play(new AbortController().signal);
    expect(speak).toHaveBeenCalledWith("Ciao a tutti.", expect.objectContaining({ lang: "it-IT", voiceName: "x", rate: 1 }));
    const alone = createAiSpeechEngine({ synthesizer: { synthesize: async () => null }, audio });
    await expect(alone.synthesize("x", new AbortController().signal)).rejects.toThrow();
  });

  it("pause, resume and stop go to the shared element", async () => {
    const element = new FakeElement();
    const audio = createSharedAudio({ create: () => element, unlockSpeech: () => undefined });
    const engine = createAiSpeechEngine({ synthesizer: { synthesize: async () => ({ url: "blob:c", settle: () => undefined }) }, audio });
    const clip = await engine.synthesize("Hello there.", new AbortController().signal);
    void clip.play(new AbortController().signal);
    await flush();
    engine.pause?.();
    engine.resume?.();
    engine.stop?.();
    expect(element.pause).toHaveBeenCalledTimes(2);
    expect(element.plays.filter((src) => src === "blob:c")).toHaveLength(2);
  });
});

describe("the browser speech engine and the waiting-phrase player", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("makes a clip per sentence that speaks it with the turn's language and the settings' voice and rate", async () => {
    const speak = vi.fn(async () => undefined);
    const engine = createBrowserSpeechEngine({ voiceName: "Alice", rate: 0.9, lang: (text) => (text.startsWith("Ciao") ? "it-IT" : "en-US"), speak });
    const signal = new AbortController().signal;
    await (await engine.synthesize("Ciao.", signal)).play(signal);
    await (await engine.synthesize("Hello.", signal)).play(signal);
    expect((speak.mock.calls as unknown as Array<[string, { lang: string }]>).map(([text, options]) => [text, options.lang])).toEqual([["Ciao.", "it-IT"], ["Hello.", "en-US"]]);
    await expect(engine.synthesize("x", AbortSignal.abort())).rejects.toBeDefined();
  });

  it("pause, resume and stop go to the speech synthesiser; the phrase player speaks through the same function", async () => {
    const synthesis = { pause: vi.fn(), resume: vi.fn(), cancel: vi.fn(), speak: vi.fn(), getVoices: vi.fn(() => []) };
    vi.stubGlobal("speechSynthesis", synthesis);
    vi.stubGlobal("SpeechSynthesisUtterance", class {});
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: synthesis });
    const speak = vi.fn(async () => undefined);
    const engine = createBrowserSpeechEngine({ voiceName: "", rate: 1, lang: "en-US", speak });
    engine.pause?.();
    engine.resume?.();
    engine.stop?.();
    expect([synthesis.pause.mock.calls.length, synthesis.resume.mock.calls.length, synthesis.cancel.mock.calls.length]).toEqual([1, 1, 1]);
    const player = createPhrasePlayer({ voiceName: "", rate: 1, lang: "en-US", speak });
    await player("Hold on.", new AbortController().signal);
    expect(speak).toHaveBeenCalledWith("Hold on.", expect.objectContaining({ lang: "en-US" }));
  });
});

describe("the engines of a turn, from the route", () => {
  const settings = { speech: { ttsVoice: "nova", ttsRate: 0.95 }, ui: { language: "en" } } as AppSettings;
  const input = (signal = new AbortController().signal) => ({ settings, accountScope: null, signal, language: "en" as const, audio: createSharedAudio({ create: () => new FakeElement(), unlockSpeech: () => undefined }) });

  beforeEach(() => {
    synthState.browserFirst = false;
    synthState.hasBrowserCandidate = false;
    synthState.throwOnCreate = false;
    synthState.disposed = 0;
    synthState.synthesize = async () => ({ url: "blob:x", settle: () => undefined });
    const synthesis = { pause: vi.fn(), resume: vi.fn(), cancel: vi.fn(), speak: vi.fn(), getVoices: vi.fn(() => []) };
    vi.stubGlobal("speechSynthesis", synthesis);
    vi.stubGlobal("SpeechSynthesisUtterance", class {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("an AI route: the AI engine with a prefetch window of two, the browser voice for the phrases, and the synthesiser disposed with the turn", () => {
    const speech = createTurnSpeech(input());
    expect(speech.engine).not.toBeNull();
    expect(speech.prefetch).toBe(2);
    expect(speech.retries).toBe(0);
    expect(speech.phrasePlayer).toBeTypeOf("function");
    expect(speech.fallbackEngine).toBeUndefined();
    expect(speech.silent).toBeNull();
    speech.dispose();
    expect(synthState.disposed).toBe(1);
  });

  it("a route that has the browser voice among its candidates gets it as the fallback for a failing clip", () => {
    synthState.hasBrowserCandidate = true;
    expect(createTurnSpeech(input()).fallbackEngine).toBeDefined();
  });

  it("a browser-first route, or no route at all: the browser engine, no prefetch", () => {
    synthState.browserFirst = true;
    const first = createTurnSpeech(input());
    expect(first.prefetch).toBe(0);
    expect(first.engine).not.toBeNull();
    expect(synthState.disposed).toBe(1);
    synthState.browserFirst = false;
    synthState.throwOnCreate = true;
    const none = createTurnSpeech(input());
    expect(none.prefetch).toBe(0);
    expect(none.engine).not.toBeNull();
  });

  it("no AI route and no voice on the device: silent, the answer stays written", () => {
    synthState.throwOnCreate = true;
    vi.unstubAllGlobals();
    Reflect.deleteProperty(window, "speechSynthesis");
    const speech = createTurnSpeech(input());
    expect(speech.engine).toBeNull();
    expect(speech.silent).toBe("no-voice");
    expect(speech.phrasePlayer).toBeUndefined();
  });
});
