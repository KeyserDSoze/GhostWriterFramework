import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSettings } from "@/types/settings";

const speechCreate = vi.hoisted(() => vi.fn());
const transcriptionCreate = vi.hoisted(() => vi.fn());
const recordUsage = vi.hoisted(() => vi.fn());
const pricing = vi.hoisted(() => ({ ttsPerMChar: 15, sttPerHour: 0.36 }));
const openaiCandidate = vi.hoisted(() => ({
  integration: { id: "tts", name: "TTS", provider: "openai" as const, apiKey: "key", modelTextToSpeech: "tts-1" },
  model: "tts-1",
  pricing: { ttsPerMChar: 15, sttPerHour: 0.36 },
}));
const candidates = vi.hoisted(() => [] as unknown[]);
const debugBegin = vi.hoisted(() => vi.fn());
const debugFinish = vi.hoisted(() => vi.fn());

vi.mock("openai", () => {
  class AudioClient {
    audio = { speech: { create: speechCreate }, transcriptions: { create: transcriptionCreate } };
  }
  return { default: AudioClient, AzureOpenAI: AudioClient };
});
vi.mock("@/assistant/router", () => ({ resolveTaskCandidates: () => candidates }));
vi.mock("@/costs/recordUsage", () => ({ recordUsage }));
vi.mock("@/debug/llmDebugStore", () => ({ useLlmDebugStore: { getState: () => ({ begin: debugBegin, finish: debugFinish }) } }));

import * as speech from "@/assistant/speech";
import { createClipSynthesizer, recordingExtension, speakBrowserClip, speakText, transcribeAudio } from "@/assistant/speech";

const settings = { speech: { ttsVoice: "nova", ttsRate: 1.25 }, ui: { language: "en" }, costCurrency: "USD" } as AppSettings;
const audioResponse = () => ({ arrayBuffer: async () => new ArrayBuffer(4) });

describe("recordings", () => {
  beforeEach(() => {
    transcriptionCreate.mockReset();
    recordUsage.mockReset();
    debugBegin.mockReset().mockReturnValue("debug");
    debugFinish.mockReset();
    candidates.splice(0, candidates.length, openaiCandidate);
  });

  it("names the file after the recording's format: Safari's mp4 is not webm", () => {
    expect(recordingExtension("audio/webm;codecs=opus")).toBe("webm");
    expect(recordingExtension("audio/mp4")).toBe("mp4");
    expect(recordingExtension("audio/x-m4a")).toBe("mp4");
    expect(recordingExtension("audio/ogg;codecs=opus")).toBe("ogg");
    expect(recordingExtension("audio/wav")).toBe("wav");
    expect(recordingExtension("audio/mpeg")).toBe("mp3");
    expect(recordingExtension("")).toBe("webm");
  });

  it("sends the file with the extension of its MIME type", async () => {
    transcriptionCreate.mockResolvedValue({ text: "hello" });
    await transcribeAudio(new Blob(["a"], { type: "audio/mp4" }), settings, undefined, 0, null);
    const file = transcriptionCreate.mock.calls[0][0].file as File;
    expect(file.name).toBe("speech.mp4");
    expect(file.type).toBe("audio/mp4");
  });

  it("counts the STT hours from the real duration of the recording, not from the size of the file", async () => {
    transcriptionCreate.mockResolvedValue({ text: "hello" });
    await transcribeAudio(new Blob([new Uint8Array(500_000)], { type: "audio/webm" }), settings, undefined, 0, null, { durationMs: 36_000 });
    const record = recordUsage.mock.calls[0][0];
    expect(record.legacy.sttHours).toBeCloseTo(0.01, 6);
    expect(record.cost).toBeCloseTo(0.0036, 6);
    // Without a measured duration the size gives the estimate, as before.
    recordUsage.mockClear();
    transcriptionCreate.mockClear();
    await transcribeAudio(new Blob([new Uint8Array(57_600)], { type: "audio/webm" }), settings, undefined, 0, null);
    expect(recordUsage.mock.calls[0][0].legacy.sttHours).toBeCloseTo(57_600 / (16000 * 3600), 9);
  });
});

describe("single-clip speech", () => {
  beforeEach(() => {
    speechCreate.mockReset().mockResolvedValue(audioResponse());
    recordUsage.mockReset();
    debugBegin.mockReset().mockImplementation(() => `debug-${debugBegin.mock.calls.length}`);
    debugFinish.mockReset();
    candidates.splice(0, candidates.length, openaiCandidate);
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:clip") });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  });

  it("the old paragraph chunker is gone", () => {
    expect((speech as Record<string, unknown>).splitSpeechText).toBeUndefined();
  });

  it("makes a clip with the AI voice at the speed of the settings, and records only the characters of that sentence", async () => {
    const synthesizer = createClipSynthesizer(settings, { accountScope: null });
    const clip = await synthesizer.synthesize("A short spoken sentence.", new AbortController().signal);
    expect(clip?.url).toBe("blob:clip");
    expect(speechCreate.mock.calls[0][0]).toMatchObject({ model: "tts-1", voice: "nova", input: "A short spoken sentence.", speed: 1.25 });
    expect(recordUsage).toHaveBeenCalledTimes(1);
    expect(recordUsage.mock.calls[0][0]).toMatchObject({ capability: "tts", legacy: { ttsChars: "A short spoken sentence.".length } });
    clip?.settle(true);
    clip?.settle(false);
    expect(debugFinish).toHaveBeenCalledTimes(1);
    expect(debugFinish.mock.calls[0][1].response).toBe("24 generated chars, 24 played chars");
    synthesizer.dispose();
  });

  it("the ledger counts the spoken sentences only: three clips, their characters and not a character more", async () => {
    const synthesizer = createClipSynthesizer(settings, { accountScope: null });
    const sentences = ["One.", "Second sentence.", "The third one is the longest."];
    for (const sentence of sentences) await synthesizer.synthesize(sentence, new AbortController().signal);
    const chars = recordUsage.mock.calls.map(([record]) => record.legacy.ttsChars);
    expect(chars).toEqual(sentences.map((sentence) => sentence.length));
    expect(chars.reduce((sum, value) => sum + value, 0)).toBe(4 + 16 + 29);
    synthesizer.dispose();
  });

  it("a speed outside what the models take is clamped, and an invalid one is not sent", async () => {
    const fast = createClipSynthesizer({ ...settings, speech: { ...settings.speech, ttsRate: 9 } }, { accountScope: null });
    await fast.synthesize("Fast.", new AbortController().signal);
    expect(speechCreate.mock.calls[0][0].speed).toBe(4);
    fast.dispose();
    speechCreate.mockClear();
    const odd = createClipSynthesizer({ ...settings, speech: { ...settings.speech, ttsRate: Number.NaN } }, { accountScope: null });
    await odd.synthesize("Odd.", new AbortController().signal);
    expect("speed" in speechCreate.mock.calls[0][0]).toBe(false);
    odd.dispose();
  });

  it("aborting the clip's signal aborts the request and settles nothing as played", async () => {
    let requestSignal: AbortSignal | undefined;
    speechCreate.mockImplementationOnce((_input, options) => new Promise((_resolve, reject) => {
      requestSignal = options.signal;
      options.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
    }));
    const synthesizer = createClipSynthesizer(settings, { accountScope: null });
    const controller = new AbortController();
    const pending = synthesizer.synthesize("Never heard.", controller.signal);
    await Promise.resolve();
    controller.abort();
    await expect(pending).rejects.toBeDefined();
    expect(requestSignal?.aborted).toBe(true);
    synthesizer.dispose();
  });

  it("a route whose candidate is the browser answers null: the clip is the browser voice's", async () => {
    candidates.splice(0, candidates.length, { browser: true });
    const synthesizer = createClipSynthesizer(settings, { accountScope: null });
    expect(synthesizer.browserFirst).toBe(true);
    await expect(synthesizer.synthesize("Local.", new AbortController().signal)).resolves.toBeNull();
    expect(speechCreate).not.toHaveBeenCalled();
    synthesizer.dispose();
  });

  it("without a route there is nothing to synthesise with", () => {
    candidates.splice(0, candidates.length);
    expect(() => createClipSynthesizer(settings, { accountScope: null })).toThrow("No text-to-speech route");
  });

  it("the read-aloud path asks for the same speed", async () => {
    class FakeAudio {
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      play = vi.fn().mockResolvedValue(undefined);
      pause = vi.fn();
      load = vi.fn();
      removeAttribute = vi.fn();
    }
    vi.stubGlobal("Audio", FakeAudio);
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { cancel: vi.fn(), pause: vi.fn(), resume: vi.fn(), getVoices: vi.fn(() => []) } });
    const controller = await speakText("Only one.", settings, { accountScope: null, segments: ["Only one."] });
    for (let index = 0; index < 10; index += 1) await Promise.resolve();
    expect(speechCreate.mock.calls[0][0].speed).toBe(1.25);
    controller.stop();
    vi.unstubAllGlobals();
  });
});

describe("a sentence with the browser voice", () => {
  class FakeUtterance {
    text: string;
    voice: unknown = null;
    lang = "";
    rate = 1;
    onend: (() => void) | null = null;
    onerror: ((event: { error: string }) => void) | null = null;
    constructor(text: string) { this.text = text; }
  }
  const spoken: FakeUtterance[] = [];
  const synthesis = {
    speak: vi.fn((utterance: FakeUtterance) => { spoken.push(utterance); }),
    cancel: vi.fn(),
    getVoices: vi.fn(() => [{ name: "Alice", lang: "it-IT" }, { name: "Bob", lang: "en-US" }]),
    onvoiceschanged: null as unknown,
  };

  beforeEach(() => {
    spoken.length = 0;
    synthesis.speak.mockClear();
    synthesis.cancel.mockClear();
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: synthesis });
  });

  it("speaks with the voice of the sentence's language and resolves when it ends", async () => {
    const done = speakBrowserClip("Ciao a tutti.", { voiceName: "", rate: 0.9, lang: "it-IT" });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(spoken[0]).toMatchObject({ text: "Ciao a tutti.", lang: "it-IT", rate: 0.9, voice: { name: "Alice" } });
    spoken[0].onend?.();
    await expect(done).resolves.toBeUndefined();
  });

  it("aborting cancels the synthesiser and resolves quietly; a real failure rejects", async () => {
    const controller = new AbortController();
    const aborted = speakBrowserClip("Stop me.", { voiceName: "", rate: 1, lang: "en-US", signal: controller.signal });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    controller.abort();
    await expect(aborted).resolves.toBeUndefined();
    expect(synthesis.cancel).toHaveBeenCalled();

    const failing = speakBrowserClip("Broken.", { voiceName: "", rate: 1, lang: "en-US" });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    spoken[spoken.length - 1]?.onerror?.({ error: "synthesis-failed" });
    await expect(failing).rejects.toThrow("synthesis-failed");

    await expect(speakBrowserClip("Already aborted.", { voiceName: "", rate: 1, lang: "en-US", signal: AbortSignal.abort() })).resolves.toBeUndefined();
  });
});
