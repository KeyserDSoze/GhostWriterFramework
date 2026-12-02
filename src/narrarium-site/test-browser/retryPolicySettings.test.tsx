import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/drive/useSettings", () => ({
  useSettings: () => ({ load: async () => undefined, save: async () => undefined, resolveOfflineConflict: async () => undefined, syncStatus: "idle", lastSynced: null }),
}));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: () => undefined }), toast: () => undefined }));

import i18n from "@/i18n";
import { SettingsPage } from "@/pages/SettingsPage";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type AIIntegration, type AppSettings } from "@/types/settings";

// The retries before the fallback in the AI settings (mandate §16, B53): the global policy in the routing options of the AI Router (empty fields are the defaults, «Reset»
// forgets it, an invalid value is said and never saved), the policy each integration is asked with, and an integration's own policy in its card in AI Integrations, which
// inherits what it does not say and can go back to the global one. What is saved is what a reload shows.

type Language = "en" | "it";
const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;

const ALPHA = { id: "alpha", name: "Alpha", provider: "openai", endpoint: "https://alpha.example.test/v1", apiKey: "k", chatModels: [{ id: "a1", name: "alpha-model", capabilities: ["default"] }] } as AIIntegration;
const BETA = { id: "beta", name: "Beta", provider: "openai", endpoint: "https://beta.example.test/v1", apiKey: "k", chatModels: [{ id: "b1", name: "beta-model", capabilities: ["default"] }], retryPolicy: { retries: 1 } } as AIIntegration;

async function show(path: string, patch: Partial<AppSettings> = {}, language: Language = "en") {
  await i18n.changeLanguage(language);
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, ui: { ...DEFAULT_SETTINGS.ui, language }, aiIntegrations: [ALPHA, BETA], ...patch } });
  return render(<MemoryRouter initialEntries={[path]}><SettingsPage /></MemoryRouter>);
}

const section = () => document.querySelector("[data-retry-policy]") as HTMLElement;
const field = (scope: HTMLElement, key: string) => within(scope).getByLabelText(t(key)) as HTMLInputElement;
const stored = () => useSettingsStore.getState().settings;
const change = (control: HTMLElement, value: string) => fireEvent.change(control, { target: { value } });
const cardOf = (name: string) => Array.from(document.querySelectorAll("details > summary p.font-semibold")).find((title) => title.textContent === name)!.closest("details") as HTMLElement;

/** Opens a select from the keyboard (the arrow), moves to the option by its name and takes it with Enter. */
async function choose(trigger: HTMLElement, option: string) {
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const item = await screen.findByRole("option", { name: option });
  fireEvent.keyDown(item, { key: "Enter" });
  await waitFor(() => expect(screen.queryByRole("option")).not.toBeInTheDocument());
}

vi.setConfig({ testTimeout: 60_000 });
const scrollIntoView = Element.prototype.scrollIntoView;
beforeAll(() => i18n.changeLanguage("en"));
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  if (scrollIntoView) Element.prototype.scrollIntoView = scrollIntoView;
  else delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await i18n.changeLanguage("en");
});

describe("the global policy, in the routing options of the AI Router", () => {
  it("shows the defaults in the empty fields and the policy in use: three retries five seconds apart, four attempts and fifteen seconds of waits per model", async () => {
    await show("/app/settings/ai-router");
    const box = section();
    expect(field(box, "routing.retry.retries").value).toBe("");
    expect(field(box, "routing.retry.retries").placeholder).toBe(t("routing.retry.defaultValue", { value: "3" }));
    expect(field(box, "routing.retry.wait").placeholder).toBe(t("routing.retry.defaultValue", { value: "5 s" }));
    const effective = box.querySelector("[data-retry-effective]") as HTMLElement;
    expect(effective).toHaveTextContent(t("routing.retry.summaryFixed", { count: 3, wait: "5 s", jitter: "" }).trim());
    expect(effective).toHaveTextContent(t("routing.retry.worstCase", { attempts: 4, waits: "15 s" }));
    expect(within(box).getByRole("button", { name: t("routing.retry.reset") })).toBeDisabled();
  });

  it("saves what is typed, says the policy in use at once, and never saves a value outside its limits", async () => {
    await show("/app/settings/ai-router");
    const box = section();
    change(field(box, "routing.retry.retries"), "0");
    expect(stored().aiRetryPolicy).toEqual({ retries: 0 });
    expect(box.querySelector("[data-retry-effective]")).toHaveTextContent(t("routing.retry.summaryNone"));

    change(field(box, "routing.retry.retries"), "11");
    const retries = field(box, "routing.retry.retries");
    expect(retries).toHaveAttribute("aria-invalid", "true");
    expect(within(box).getByRole("alert")).toHaveTextContent(t("routing.retry.invalidRetries", { max: 10 }));
    expect(stored().aiRetryPolicy, "the value outside the limits is not saved").toEqual({ retries: 0 });

    change(field(box, "routing.retry.retries"), "2");
    change(field(box, "routing.retry.wait"), "2.5");
    expect(stored().aiRetryPolicy).toEqual({ retries: 2, waitMs: 2500 });
    expect(within(box).queryByRole("alert")).toBeNull();
  });

  it("Reset to defaults forgets the global policy, and the fields are empty again", async () => {
    await show("/app/settings/ai-router", { aiRetryPolicy: { retries: 5, waitMs: 1000 } });
    const box = section();
    expect(field(box, "routing.retry.retries").value).toBe("5");
    fireEvent.click(within(box).getByRole("button", { name: t("routing.retry.reset") }));
    expect(stored().aiRetryPolicy).toBeUndefined();
    expect(field(section(), "routing.retry.retries").value).toBe("");
  });

  it("shows after a reload what was saved, and the policy each integration is asked with: its own, or this one", async () => {
    await show("/app/settings/ai-router", { aiRetryPolicy: { retries: 2, waitMs: 2000 } });
    const box = section();
    expect(field(box, "routing.retry.retries").value).toBe("2");
    expect(field(box, "routing.retry.wait").value).toBe("2");
    const alpha = box.querySelector('[data-retry-integration="alpha"]') as HTMLElement;
    const beta = box.querySelector('[data-retry-integration="beta"]') as HTMLElement;
    expect(alpha).toHaveTextContent(t("routing.retry.summaryFixed", { count: 2, wait: "2 s", jitter: "" }).trim());
    expect(alpha).toHaveTextContent(t("routing.retry.inherits"));
    expect(beta).toHaveTextContent(t("routing.retry.summaryFixed", { count: 1, wait: "2 s", jitter: "" }).trim());
    expect(beta).toHaveTextContent(t("routing.retry.own"));
    expect(within(beta).getByRole("link", { name: "Beta" })).toHaveAttribute("href", "/app/settings/ai-integrations#integration-beta");
  });

  it("offers the cap and the jitter of the exponential strategy only when it is chosen, and warns when the waits do not fit the routing time", async () => {
    await show("/app/settings/ai-router", { routingExecution: { ...DEFAULT_SETTINGS.routingExecution, maxTotalDurationMs: 10_000 } });
    const box = section();
    expect(within(box).queryByLabelText(t("routing.retry.cap"))).toBeNull();
    await choose(within(box).getByRole("combobox", { name: t("routing.retry.strategy") }), t("routing.retry.exponential"));
    expect(stored().aiRetryPolicy).toEqual({ strategy: "exponential" });
    expect(within(section()).getByLabelText(t("routing.retry.cap"))).toBeInTheDocument();
    expect(within(section()).getByRole("switch", { name: t("routing.retry.jitter") })).toBeInTheDocument();
    expect(within(section()).getByRole("status")).toHaveTextContent(t("routing.retry.beyondRouting", { waits: "35 s", routing: "10 s" }));
  });

  it("says it in Italian", async () => {
    await show("/app/settings/ai-router", {}, "it");
    const box = section();
    expect(within(box).getByRole("heading", { name: "Tentativi prima del fallback" })).toBeInTheDocument();
    expect(field(box, "routing.retry.retries").placeholder).toBe("3 (predefinito)");
  });
});

describe("an integration's own policy, in its card in AI Integrations", () => {
  it("inherits the global policy until it has its own, and says the policy it is asked with", async () => {
    await show("/app/settings/ai-integrations", { aiRetryPolicy: { retries: 2, waitMs: 2000 } });
    const card = cardOf("Alpha");
    const box = card.querySelector("[data-integration-retry]") as HTMLElement;
    const own = within(box).getByRole("switch", { name: t("routing.retry.integrationTitle") });
    expect(own).toHaveAttribute("aria-checked", "false");
    expect(box.querySelector("[data-retry-effective]")).toHaveTextContent(t("routing.retry.effectiveInherited"));
    expect(box.querySelector("[data-retry-effective]")).toHaveTextContent(t("routing.retry.summaryFixed", { count: 2, wait: "2 s", jitter: "" }).trim());

    fireEvent.click(own);
    const retries = within(box).getByLabelText(t("routing.retry.retries")) as HTMLInputElement;
    expect(retries.placeholder, "an empty field shows the inherited value").toBe(t("routing.retry.inheritedValue", { value: "2" }));
    change(retries, "4");
    expect(stored().aiIntegrations.find((entry) => entry.id === "alpha")?.retryPolicy).toEqual({ retries: 4 });
    expect(box.querySelector("[data-retry-effective]")).toHaveTextContent(t("routing.retry.effectiveOwn"));
    expect(box.querySelector("[data-retry-effective]")).toHaveTextContent(t("routing.retry.summaryFixed", { count: 4, wait: "2 s", jitter: "" }).trim());
    expect(stored().aiRetryPolicy, "the global policy is not touched").toEqual({ retries: 2, waitMs: 2000 });
  });

  it("goes back to the global policy: its own values are forgotten", async () => {
    await show("/app/settings/ai-integrations");
    const box = cardOf("Beta").querySelector("[data-integration-retry]") as HTMLElement;
    expect((within(box).getByLabelText(t("routing.retry.retries")) as HTMLInputElement).value, "a saved policy of its own is shown after a reload").toBe("1");
    fireEvent.click(within(box).getByRole("button", { name: t("routing.retry.useGlobal") }));
    expect(stored().aiIntegrations.find((entry) => entry.id === "beta")?.retryPolicy).toBeUndefined();
    expect(within(box).queryByLabelText(t("routing.retry.retries"))).toBeNull();
    expect(box.querySelector("[data-retry-effective]")).toHaveTextContent(t("routing.retry.effectiveInherited"));
  });
});
