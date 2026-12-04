import "fake-indexeddb/auto";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }), toast: vi.fn() }));
vi.mock("@/drive/useSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/drive/useSettings")>()),
  useSettings: () => ({ load: async () => undefined, save: async () => undefined, resolveOfflineConflict: async () => undefined, syncStatus: "idle", lastSynced: null }),
}));

import i18n from "@/i18n";
import "@/i18n/debugAttempt";
import { LearnedContextTiersField } from "@/components/settings/LearnedContextTiersField";
import { forgetLearnedContextTiers, rememberLearnedContextTier, withLearnedContextTier } from "@/autopilot/learnedModels";
import { useSettingsStore } from "@/store/settingsStore";
import { attemptBadges } from "@/debug/attemptBadges";
import { redactLlmDebugEntry, type LlmDebugEntry } from "@/debug/llmDebugStore";
import { DEFAULT_SETTINGS, type AppSettings, type ChatModel } from "@/types/settings";

// What a call learned about the prompt size a model takes is kept with the model's settings, listed in its row with a way to forget each kind of call or all of them, and said in the details of the call.

const model = (extra: Partial<ChatModel> = {}): ChatModel => ({ id: "m1", name: "gpt-6-luna", capabilities: ["default"], ...extra });
function settingsOf(chat: ChatModel): AppSettings {
  return { ...DEFAULT_SETTINGS, aiIntegrations: [{ id: "a", name: "A", provider: "openai", apiKey: "k", chatModels: [chat] } as never] };
}
const learnedOf = (settings: AppSettings | null) => settings?.aiIntegrations[0].chatModels?.[0].learnedContextTiers;

beforeAll(async () => {
  await i18n.changeLanguage("en");
});
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("en");
});

describe("the tier learned for a model, in the settings", () => {
  it("is set for one kind of call, replaced by a later learning, and left alone when it is the same", () => {
    const first = withLearnedContextTier(settingsOf(model()), "a", "gpt-6-luna", "provocateur:ideate", { tier: "compact", reduced: true });
    expect(learnedOf(first)).toEqual({ "provocateur:ideate": { tier: "compact", reduced: true } });
    expect(withLearnedContextTier(first!, "a", "gpt-6-luna", "provocateur:ideate", { tier: "compact", reduced: true })).toBeNull();
    const second = withLearnedContextTier(first!, "a", "gpt-6-luna", "director:decide", { tier: "minimal", reduced: false });
    expect(learnedOf(second)).toEqual({ "provocateur:ideate": { tier: "compact", reduced: true }, "director:decide": { tier: "minimal" } });
    expect(learnedOf(withLearnedContextTier(second!, "a", "gpt-6-luna", "provocateur:ideate", { tier: "minimal", reduced: true }))?.["provocateur:ideate"]).toEqual({ tier: "minimal", reduced: true });
    expect(withLearnedContextTier(settingsOf(model()), "a", "another-model", "x", { tier: "compact", reduced: false })).toBeNull();
  });

  it("is forgotten for one kind of call, or for all of them, and the key goes away with the last", () => {
    const both = withLearnedContextTier(withLearnedContextTier(settingsOf(model()), "a", "gpt-6-luna", "a:b", { tier: "compact", reduced: false })!, "a", "gpt-6-luna", "c:d", { tier: "minimal", reduced: true })!;
    const one = withLearnedContextTier(both, "a", "gpt-6-luna", "a:b", null);
    expect(learnedOf(one)).toEqual({ "c:d": { tier: "minimal", reduced: true } });
    const none = withLearnedContextTier(one!, "a", "gpt-6-luna", null, null);
    expect(none?.aiIntegrations[0].chatModels?.[0]).not.toHaveProperty("learnedContextTiers");
    expect(withLearnedContextTier(none!, "a", "gpt-6-luna", null, null)).toBeNull();
  });
});

describe("what the engine learns reaches the settings of this browser", () => {
  it("is kept with the model by the learning of a call, and forgotten by the author", () => {
    useSettingsStore.setState({ settings: settingsOf(model()) });
    rememberLearnedContextTier({ integrationId: "a", integrationName: "A", model: "gpt-6-luna", step: "provocateur:ideate", tier: "compact", reduced: true });
    expect(useSettingsStore.getState().settings.aiIntegrations[0].chatModels?.[0].learnedContextTiers).toEqual({ "provocateur:ideate": { tier: "compact", reduced: true } });
    expect(forgetLearnedContextTiers("a", "gpt-6-luna", "provocateur:ideate")).toBe(true);
    expect(useSettingsStore.getState().settings.aiIntegrations[0].chatModels?.[0].learnedContextTiers).toBeUndefined();
    expect(forgetLearnedContextTiers("a", "gpt-6-luna")).toBe(false);
  });
});

describe("the row of the model", () => {
  it.each([
    ["en", "Learned prompt size", "provocateur:ideate: compact prompt, less thinking, shorter answer", "Forget", "Forget all"],
    ["it", "Dimensione del prompt appresa", "provocateur:ideate: prompt compatto, meno ragionamento, risposta più breve", "Dimentica", "Dimentica tutto"],
  ])("lists what was learned and forgets it [%s]", async (language, title, line, forget, all) => {
    await i18n.changeLanguage(language);
    const onForget = vi.fn();
    render(<LearnedContextTiersField model={model({ learnedContextTiers: { "provocateur:ideate": { tier: "compact", reduced: true }, "director:decide": { tier: "minimal" } } })} onForget={onForget} />);
    const section = document.querySelector("[data-learned-tiers]") as HTMLElement;
    expect(within(section).getByRole("heading", { name: new RegExp(title) })).toBeInTheDocument();
    expect(within(section).getByText(line)).toBeInTheDocument();
    fireEvent.click(within(section).getAllByRole("button", { name: new RegExp(forget) })[0]);
    expect(onForget).toHaveBeenCalledWith("provocateur:ideate");
    fireEvent.click(screen.getByRole("button", { name: all }));
    expect(onForget).toHaveBeenLastCalledWith(null);
  });

  it("is not there for a model that learned nothing", () => {
    render(<LearnedContextTiersField model={model()} onForget={vi.fn()} />);
    expect(document.querySelector("[data-learned-tiers]")).toBeNull();
  });
});

describe("the details of a call say which tier it used and why", () => {
  const entry = (tier: LlmDebugEntry["tier"]): LlmDebugEntry => ({ id: "x", kind: "chat", status: "done", label: "editorial:provocateur:poet", ...(tier ? { tier } : {}) } as never);

  it.each([
    ["window", "Context: compact prompt, the largest that fits the model's window"],
    ["learned", "Context: compact prompt, as learned for this model"],
    ["escalated", "Context: compact prompt, asked again smaller after a cut reply"],
    ["default", "Context: compact prompt"],
  ] as const)("says «%s»", async (why, words) => {
    const badges = attemptBadges(entry({ tier: "compact", why, reduced: false }));
    const found = badges.find((badge) => badge.id === "tier")!;
    expect(i18n.t(found.key, found.params)).toBe(words);
    expect(badges.some((badge) => badge.id === "tierReduced")).toBe(false);
  });

  it("says that the thinking was lowered and a shorter answer asked, in both languages, and the store keeps the tier", async () => {
    const reduced = entry({ tier: "minimal", why: "escalated", reduced: true });
    const badge = attemptBadges(reduced).find((item) => item.id === "tierReduced")!;
    expect(i18n.t(badge.key)).toBe("Thinking lowered and a shorter answer asked");
    await i18n.changeLanguage("it");
    expect(i18n.t(badge.key)).toBe("Ragionamento ridotto e risposta più breve richiesta");
    expect(redactLlmDebugEntry(reduced).tier).toEqual({ tier: "minimal", why: "escalated", reduced: true });
    expect(redactLlmDebugEntry({ ...reduced, tier: { tier: "huge", why: "window", reduced: false } as never }).tier).toBeUndefined();
    expect(attemptBadges(entry(undefined)).some((item) => item.id === "tier")).toBe(false);
  });
});
