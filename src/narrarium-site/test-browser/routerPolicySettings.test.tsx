import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/drive/useSettings", () => ({
  useSettings: () => ({ load: async () => undefined, save: async () => undefined, resolveOfflineConflict: async () => undefined, syncStatus: "idle", lastSynced: null }),
}));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: () => undefined }), toast: () => undefined }));

import i18n from "@/i18n";
import { SettingsPage } from "@/pages/SettingsPage";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type AIIntegration, type AppSettings } from "@/types/settings";
import { routerPolicyView, worstCaseMs } from "@/components/settings/router/routerPolicyModel";
import { accessibilityProblems } from "./helpers/a11y";

type Language = "en" | "it";
const LANGUAGES: Language[] = ["en", "it"];
const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const LLM = { id: "llm", name: "LlmProxy", provider: "openai", endpoint: "http://llm.test/v1", apiKey: "k", chatModels: [{ id: "m1", name: "muse", capabilities: ["default"] }] } as unknown as AIIntegration;

async function show(patch: Partial<AppSettings> = {}, language: Language = "en") {
  await i18n.changeLanguage(language);
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, aiIntegrations: [LLM], ui: { ...DEFAULT_SETTINGS.ui, language }, ...patch } });
  render(<MemoryRouter initialEntries={["/app/settings/ai-router"]}><SettingsPage /></MemoryRouter>);
  return within(document.querySelector("[data-router-policy]") as HTMLElement);
}
const stored = () => useSettingsStore.getState().settings;
const change = (control: HTMLElement, value: string) => fireEvent.change(control, { target: { value } });

afterEach(() => cleanup());

describe("the one policy of the AI Router: «Timeouts, retries and fallback»", () => {
  for (const language of LANGUAGES) {
    it(`is one section with every field, the order of what happens and the summary, in ${language}`, async () => {
      const section = await show({}, language);
      expect(section.getByRole("heading", { name: t("routing.policy.title") })).toBeInTheDocument();
      for (const label of ["routing.policy.timeouts.start", "routing.policy.timeouts.idle", "routing.retry.retries", "routing.retry.wait", "routing.retry.strategy", "routing.maxCandidates", "routing.maxTokenAttempts", "routing.maxEstimatedCost"]) {
        expect(section.getByLabelText(t(label)), label).toBeInTheDocument();
      }
      expect(section.getByRole("switch", { name: t("routing.policy.loop.enable") })).not.toBeChecked();
      expect(section.getByRole("switch", { name: t("routing.sameBoundaryOnly") })).toBeInTheDocument();
      expect(section.getByRole("switch", { name: t("routing.requireAcknowledgement") })).toBeInTheDocument();
      const order = document.querySelector("[data-router-order]") as HTMLElement;
      expect(within(order).getAllByRole("listitem")).toHaveLength(3);
      const summary = document.querySelector("[data-router-summary]") as HTMLElement;
      expect(summary).toHaveTextContent(t("routing.retry.effective"));
      expect(summary.textContent).toContain(language === "en" ? "start timeout 10 min" : "timeout di avvio 10 min");
      expect(summary).toHaveTextContent(t("routing.policy.summary.typical"));
      expect(document.body.textContent).not.toMatch(/routing\.policy\.|routing\.retry\./);
      expect(accessibilityProblems(document.querySelector("[data-router-policy]") as HTMLElement)).toEqual([]);
    });
  }

  it("has no total routing time and no per-integration policy anywhere", async () => {
    await show();
    expect(document.body.textContent).not.toMatch(/maxTotalDuration|Total routing time|Tempo totale di routing/);
  });

  it("saves the timeouts as the new `aiTimeouts` key, in milliseconds, kept within bounds, and an empty field is the default again", async () => {
    const section = await show();
    const start = section.getByLabelText(t("routing.policy.timeouts.start")) as HTMLInputElement;
    change(start, "90");
    expect(stored().aiTimeouts).toEqual({ startMs: 90_000 });
    change(section.getByLabelText(t("routing.policy.timeouts.idle")), "120");
    expect(stored().aiTimeouts).toEqual({ startMs: 90_000, idleMs: 120_000 });
    change(start, "5");
    expect(stored().aiTimeouts, "5 s is under the minimum: said, never saved").toEqual({ startMs: 90_000, idleMs: 120_000 });
    expect(section.getByRole("alert")).toHaveTextContent(/30/);
    change(start, "");
    expect(stored().aiTimeouts).toEqual({ idleMs: 120_000 });
  });

  it("turns the loop on and saves it as `aiLoop`, with unlimited rounds, the pause and its strategy; the order of what happens says it", async () => {
    const section = await show();
    fireEvent.click(section.getByRole("switch", { name: t("routing.policy.loop.enable") }));
    expect(stored().aiLoop).toMatchObject({ enabled: true, maxRounds: null, pauseMs: 60_000, pauseStrategy: "fixed" });
    expect(document.querySelector("[data-router-order]")).toHaveTextContent(/until a model answers|finché un modello risponde/);
    fireEvent.click(section.getByRole("switch", { name: t("routing.policy.loop.unlimited") }));
    expect(stored().aiLoop?.maxRounds).toBe(5);
    change(section.getByLabelText(t("routing.policy.loop.maxRounds")), "3");
    expect(stored().aiLoop?.maxRounds).toBe(3);
    change(section.getByLabelText(t("routing.policy.loop.pause")), "30");
    expect(stored().aiLoop?.pauseMs).toBe(30_000);
    expect(document.querySelector("[data-router-summary]")).toHaveTextContent(/3/);
  });

  it("saves the retries as `aiRetryPolicy`", async () => {
    const section = await show();
    change(section.getByLabelText(t("routing.retry.retries")), "5");
    expect(stored().aiRetryPolicy).toEqual({ retries: 5 });
    change(section.getByLabelText(t("routing.retry.wait")), "2");
    expect(stored().aiRetryPolicy).toEqual({ retries: 5, waitMs: 2000 });
  });

  it("lets every safety limit be «No limit», says what the token limit is, and puts the default back when the limit is switched on again", async () => {
    const section = await show();
    expect(section.getByText(t("routing.policy.limits.explainTokens"))).toBeInTheDocument();
    const fields = document.querySelectorAll("[data-limit-field]");
    expect(fields).toHaveLength(3);
    const keys = ["maxCandidates", "maxTokenAttempts", "maxEstimatedCost"] as const;
    keys.forEach((key, index) => {
      const none = within(fields[index] as HTMLElement).getByRole("switch");
      fireEvent.click(none);
      expect(stored().routingExecution[key], key).toBeNull();
      expect(within(fields[index] as HTMLElement).getByRole("textbox")).toBeDisabled();
      fireEvent.click(none);
      expect(stored().routingExecution[key], key).toBe(DEFAULT_SETTINGS.routingExecution[key]);
    });
    expect(document.querySelector("[data-router-summary]")).toBeInTheDocument();
  });

  it("reads the policy with its defaults, and the worst case of one model that never answers", () => {
    const view = routerPolicyView({ aiTimeouts: { startMs: 60_000 }, aiRetryPolicy: { retries: 2, waitMs: 1000 }, aiLoop: undefined, routingExecution: DEFAULT_SETTINGS.routingExecution });
    expect(view.timeouts).toEqual({ startMs: 60_000, idleMs: 600_000 });
    expect(view.loop.enabled).toBe(false);
    expect(worstCaseMs(view)).toMatchObject({ attempts: 3, waitsMs: 2000, totalMs: 3 * 60_000 + 2000 });
  });
});
