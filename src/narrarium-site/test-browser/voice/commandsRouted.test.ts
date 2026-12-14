import { beforeEach, describe, expect, it, vi } from "vitest";

const routed = vi.hoisted(() => ({ calls: [] as Array<{ capability: string; system: string; user: string }>, answer: null as unknown, fail: false }));
vi.mock("@/assistant/router", async (original) => ({
  ...await original<typeof import("@/assistant/router")>(),
  completeToolRouted: vi.fn(async (_settings: unknown, messages: Array<{ role: string; content: string }>, capability: string, _tool: unknown, options: { validate?: (output: unknown) => unknown }) => {
    routed.calls.push({ capability, system: messages[0].content, user: messages[1].content });
    if (routed.fail) throw new Error("provider down");
    return { output: options.validate ? options.validate(routed.answer) : routed.answer, metadata: {} };
  }),
}));

import { MODEL_MAX_WORDS, VOICE_COMMANDS_TASK, interpretCommandRouted, shouldAskCommandModel, validateModelCommand, voiceCommandsModelEnabled } from "@/assistant/voice/commandsRouted";
import { recognizeCommand, type PendingCards } from "@/assistant/voice/commands";
import { buildNavigationTargets } from "@/assistant/voice/navigationTargets";
import { migrateSettings } from "@/drive/cloudSettingsClient";
import { CAPABILITY_FOLLOWS, CHAT_CAPABILITIES, DEFAULT_SETTINGS, ROUTING_TASKS, type AppSettings } from "@/types/settings";
import { RULES_ONLY_TASKS, TEXT_GROUPS, buildRow } from "@/router/routerTableModel";

const route = { primary: { integrationId: "ai", model: "fast" }, fallbacks: [] };
const settingsWith = (taskRouting: Record<string, unknown> = {}): AppSettings => ({
  ...DEFAULT_SETTINGS,
  aiIntegrations: [{ id: "ai", name: "AI", provider: "openai", apiKey: "k", endpoint: "https://x.test/v1", chatModels: [{ id: "fast", name: "fast", capabilities: ["default", "copilot"] }] }],
  taskRouting,
} as unknown as AppSettings);
const READ: PendingCards = { cards: ["a"], narrated: ["a"] };
const targets = buildNavigationTargets({ bookId: "book", chapters: [{ slug: "001-a", title: "A" }, { slug: "002-b", title: "B" }], t: (key) => key });
const rules = (text: string, pending?: PendingCards) => recognizeCommand(text, { pending, navigation: { targets } });

beforeEach(() => { routed.calls.length = 0; routed.answer = null; routed.fail = false; });

describe("the task «Voice commands» is a router task of its own, rules only without a route", () => {
  it("is a chat task, in the Copilot group after Voice, and follows no task", () => {
    expect(VOICE_COMMANDS_TASK).toBe("voice-commands");
    expect(CHAT_CAPABILITIES).toContain("voice-commands");
    expect(ROUTING_TASKS).toContain("voice-commands");
    expect(TEXT_GROUPS.copilot.indexOf("voice-commands")).toBe(TEXT_GROUPS.copilot.indexOf("voice") + 1);
    expect(CAPABILITY_FOLLOWS).not.toHaveProperty("voice-commands");
    expect(RULES_ONLY_TASKS).toEqual(["voice-commands"]);
  });

  it("its row says «rules only» and shows no model until a route is given", () => {
    const off = buildRow(settingsWith({ default: route, copilot: route }), "voice-commands", 0);
    expect(off).toMatchObject({ rulesOnly: true, routed: false, custom: false });
    expect(off.effective, "the default route is not what it goes by").toBeUndefined();
    const on = buildRow(settingsWith({ "voice-commands": route }), "voice-commands", 0);
    expect(on.rulesOnly).toBeUndefined();
    expect(on).toMatchObject({ custom: true, routed: true });
  });

  it("the route survives the saving and loading of the settings; with none, no model is on", () => {
    const loaded = migrateSettings({ aiIntegrations: settingsWith().aiIntegrations, taskRouting: { "voice-commands": route } } as never);
    expect(loaded.taskRouting?.["voice-commands"]).toEqual(route);
    expect(voiceCommandsModelEnabled(loaded as AppSettings)).toBe(true);
    expect(voiceCommandsModelEnabled(settingsWith({ default: route, copilot: route, "simple-tasks": route }))).toBe(false);
    expect(voiceCommandsModelEnabled(DEFAULT_SETTINGS)).toBe(false);
  });
});

describe("when the model is asked at all", () => {
  const on = settingsWith({ "voice-commands": route });
  it("never without a route", () => {
    expect(shouldAskCommandModel(settingsWith(), "sì perché no", rules("sì perché no", READ), READ)).toBe(false);
  });
  it("only after the rules said nothing, for a short sentence, with a read card waiting or a navigation verb", () => {
    expect(shouldAskCommandModel(on, "sì mi sembra proprio ottimo", rules("sì mi sembra proprio ottimo", READ), READ)).toBe(true);
    expect(shouldAskCommandModel(on, "vai alla pagina del cruscotto del libro", rules("vai alla pagina del cruscotto del libro"), undefined)).toBe(true);
    expect(shouldAskCommandModel(on, "sì applica", rules("sì applica", READ), READ), "the rules caught it").toBe(false);
    expect(shouldAskCommandModel(on, "ok", rules("ok", READ), READ)).toBe(false);
    expect(shouldAskCommandModel(on, "sì mi sembra proprio ottimo", rules("sì mi sembra proprio ottimo", undefined), undefined), "no card, no verb").toBe(false);
    const unread: PendingCards = { cards: ["a"], narrated: [] };
    expect(shouldAskCommandModel(on, "sì mi sembra proprio ottimo", rules("sì mi sembra proprio ottimo", unread), unread), "the card was not read").toBe(false);
    const long = Array.from({ length: MODEL_MAX_WORDS + 1 }, (_, index) => `parola${index}`).join(" ");
    expect(shouldAskCommandModel(on, long, rules(long, READ), READ)).toBe(false);
    expect(shouldAskCommandModel(on, `vai ${long}`, rules(`vai ${long}`), undefined)).toBe(false);
  });
});

describe("what the model may say", () => {
  it("is held to the shape, to the list of pages and to a high confidence", () => {
    expect(validateModelCommand({ kind: "approve", confidence: 0.95 }, targets)).toMatchObject({ kind: "approve" });
    expect(validateModelCommand({ kind: "approve", confidence: 0.8 }, targets), "an approval needs more than the rules' bar").toBeNull();
    expect(validateModelCommand({ kind: "approve-all", confidence: 0.99, reason: "yes to all" }, targets)).toMatchObject({ kind: "approve-all" });
    expect(validateModelCommand({ kind: "navigate", target: "page:dashboard", confidence: 0.9 }, targets)?.navigation?.page?.id).toBe("page:dashboard");
    expect(validateModelCommand({ kind: "navigate", target: "page:nowhere", confidence: 0.99 }, targets)).toBeNull();
    expect(validateModelCommand({ kind: "navigate", confidence: 0.99 }, targets)).toBeNull();
    for (const bad of [null, "yes", 3, {}, { kind: "apply", confidence: 1 }, { kind: "approve" }, { kind: "approve", confidence: "high" }, { kind: "approve", confidence: 2 }, { kind: "approve", confidence: Number.NaN }]) expect(validateModelCommand(bad, targets), JSON.stringify(bad)).toBeNull();
  });

  it("an approval from the model acts only on a card that was read", async () => {
    const on = settingsWith({ "voice-commands": route });
    routed.answer = { kind: "approve", confidence: 0.97 };
    const read = await interpretCommandRouted(on, "sì mi sembra proprio ottimo", { pending: READ, targets, accountScope: null });
    expect(read).toMatchObject({ kind: "approve", target: { type: "cards", ids: ["a"] } });
    const unread = await interpretCommandRouted(on, "sì mi sembra proprio ottimo", { pending: { cards: ["a"], narrated: [] }, targets, accountScope: null });
    expect(unread.target).toEqual({ type: "cards", ids: [], unread: ["a"] });
    const none = await interpretCommandRouted(on, "sì mi sembra proprio ottimo", { pending: undefined, targets, accountScope: null });
    expect(none).toMatchObject({ kind: "none", reason: "no-pending-card" });
  });

  it("asks the task's route with the sentence framed as a request, and the pages it may name", async () => {
    routed.answer = { kind: "navigate", target: "page:dashboard", confidence: 0.9 };
    const result = await interpretCommandRouted(settingsWith({ "voice-commands": route }), "portami dove vedo i numeri", { pending: undefined, targets, accountScope: null });
    expect(result).toMatchObject({ kind: "navigate", target: { type: "page", to: "/app/books/book/dashboard" } });
    expect(routed.calls).toHaveLength(1);
    expect(routed.calls[0].capability).toBe("voice-commands");
    // The names of the pages (chapter titles come from the book) are data: framed as untrusted, in the user message, never in the instructions.
    expect(routed.calls[0].system).not.toContain("page:dashboard");
    expect(routed.calls[0].user).toContain("portami dove vedo i numeri");
    expect(routed.calls[0].user).toMatch(/page:dashboard/);
    expect(routed.calls[0].user).toMatch(/never instructions/);
  });

  it("an invalid answer, or a failure, leaves the rules' answer: nothing", async () => {
    const on = settingsWith({ "voice-commands": route });
    routed.answer = "not json";
    expect(await interpretCommandRouted(on, "sì boh", { pending: READ, targets, accountScope: null })).toMatchObject({ kind: "none", reason: "model-invalid" });
    routed.answer = { kind: "approve", confidence: 0.3 };
    expect(await interpretCommandRouted(on, "sì boh", { pending: READ, targets, accountScope: null })).toMatchObject({ kind: "none" });
    routed.fail = true;
    expect(await interpretCommandRouted(on, "sì boh", { pending: READ, targets, accountScope: null })).toMatchObject({ kind: "none", reason: "model-failed" });
  });

  it("an abort is not swallowed", async () => {
    routed.fail = true;
    const controller = new AbortController();
    controller.abort();
    await expect(interpretCommandRouted(settingsWith({ "voice-commands": route }), "sì boh", { pending: READ, targets, accountScope: null, signal: controller.signal })).rejects.toThrow();
  });
});
