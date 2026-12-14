import { describe, expect, it } from "vitest";
import * as engine from "narrarium-engine";
import { inputModeOf, savedInputMode, voiceProvidersOf } from "@/assistant/voice/inputMode";
import { migrateSettings } from "@/drive/cloudSettingsClient";
import { followOrder } from "@/assistant/llm";
import { resolveTaskCandidates } from "@/assistant/router";
import { BROWSER_ROUTING_ID } from "@/assistant/router";
import { CAPABILITY_FOLLOWS, CHAT_CAPABILITIES, DEFAULT_SETTINGS, ROUTING_TASKS, type AppSettings } from "@/types/settings";
import { TEXT_GROUPS } from "@/router/routerTableModel";

const base = (speech: Partial<AppSettings["speech"]>, routing: Record<string, unknown> = {}): AppSettings => ({
  ...DEFAULT_SETTINGS,
  aiIntegrations: [{ id: "ai", name: "Studio AI", provider: "openai", apiKey: "k", endpoint: "https://x.test/v1", modelSpeechToText: "whisper", modelTextToSpeech: "tts-1", chatModels: [{ id: "m", name: "m", capabilities: ["default", "copilot"] }, { id: "f", name: "fast", capabilities: ["voice"] }] }],
  taskRouting: routing,
  speech: { ...DEFAULT_SETTINGS.speech, ...speech },
} as unknown as AppSettings);
const ai = { primary: { integrationId: "ai", model: "whisper" }, fallbacks: [] };
const browser = { primary: { integrationId: BROWSER_ROUTING_ID, model: "" }, fallbacks: [] };

describe("how the author talks", () => {
  it("is push to talk by default and for anything unknown", () => {
    expect(savedInputMode(DEFAULT_SETTINGS)).toBe("push");
    expect(savedInputMode(base({ voice: { mode: "nonsense" as never } }))).toBe("push");
  });

  it("persists through the settings that are saved and loaded", () => {
    const loaded = migrateSettings({ speech: { voice: { mode: "handsFree", privacyAccepted: true, headphonesNoteDismissed: true } } } as never);
    expect(loaded.speech.voice).toEqual({ mode: "handsFree", privacyAccepted: true, headphonesNoteDismissed: true });
    expect(loaded.speech.ttsRate).toBe(DEFAULT_SETTINGS.speech.ttsRate);
  });

  it("offers hands-free only with an AI speech-to-text route, and says why not otherwise", () => {
    const withAi = inputModeOf(base({ voice: { mode: "handsFree" } }, { stt: ai }));
    expect(withAi).toMatchObject({ chosen: "handsFree", effective: "handsFree", handsFreeAvailable: true, handsFreeBlockedBy: null });
    const withBrowser = inputModeOf(base({ voice: { mode: "handsFree" } }, { stt: browser }));
    expect(withBrowser).toMatchObject({ chosen: "handsFree", effective: "autoSend", handsFreeAvailable: false, handsFreeBlockedBy: "browser-stt" });
    expect(inputModeOf(base({ voice: { mode: "push" } }, { stt: browser })).effective).toBe("push");
  });

  it("knows when the assistant's voice is the browser's (headphones matter most then)", () => {
    expect(inputModeOf(base({}, { stt: ai, tts: browser })).browserVoice).toBe(true);
    expect(inputModeOf(base({}, { stt: ai, tts: { primary: { integrationId: "ai", model: "tts-1" }, fallbacks: [] } })).browserVoice).toBe(false);
  });

  it("names the providers the voice goes to, and none for the browser's engines", () => {
    expect(voiceProvidersOf(base({}, { stt: ai, tts: browser }))).toEqual({ stt: "Studio AI", tts: null });
    expect(voiceProvidersOf(base({}, { stt: browser, tts: browser }))).toEqual({ stt: null, tts: null });
  });
});

describe("the Voice task of the AI Router", () => {
  it("is a chat task, in the Copilot's group (after Brainstorm), with the engine's name and follow rule", () => {
    expect(CHAT_CAPABILITIES).toContain("voice");
    expect(ROUTING_TASKS).toContain("voice");
    expect(engine.VOICE_CAPABILITY).toBe("voice");
    expect(CAPABILITY_FOLLOWS).toEqual({ ...engine.AI_CAPABILITY_FOLLOWS });
    expect(CAPABILITY_FOLLOWS.voice).toBe("copilot");
    expect(followOrder("voice")).toEqual(["voice", "copilot"]);
    expect(TEXT_GROUPS.copilot.indexOf("voice")).toBe(TEXT_GROUPS.copilot.indexOf("brainstorming") + 1);
  });

  it("follows the Copilot's route until it has its own", () => {
    const target = (model: string) => ({ integrationId: "ai", model });
    const route = (settings: AppSettings) => resolveTaskCandidates(settings, "voice").map((candidate) => candidate.model);
    const copilotOnly = base({}, { copilot: { primary: target("m"), fallbacks: [] } });
    expect(route(copilotOnly)).toEqual(["m"]);
    const own = base({}, { copilot: { primary: target("m"), fallbacks: [] }, voice: { primary: target("fast"), fallbacks: [] } });
    expect(route(own)).toEqual(["fast"]);
    expect(resolveTaskCandidates(own, "copilot").map((candidate) => candidate.model)).toEqual(["m"]);
  });
});
