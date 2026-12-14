import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ save: vi.fn(async () => undefined) }));
vi.mock("@/drive/useSettings", () => ({ useSettings: () => ({ load: vi.fn(async () => undefined), save: mocks.save, resolveOfflineConflict: vi.fn(async () => undefined), syncStatus: "idle", lastSynced: null }) }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }), toast: vi.fn() }));

import i18n from "@/i18n";
import { SettingsPage } from "@/pages/SettingsPage";
import { BROWSER_ROUTING_ID } from "@/assistant/router";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type AppSettings } from "@/types/settings";

const ai = { primary: { integrationId: "ai", model: "whisper" }, fallbacks: [] };
const browser = { primary: { integrationId: BROWSER_ROUTING_ID, model: "" }, fallbacks: [] };
function settings(language: "en" | "it", stt: typeof ai, voice: NonNullable<AppSettings["speech"]["voice"]> = {}): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    ui: { ...DEFAULT_SETTINGS.ui, language },
    aiIntegrations: [{ id: "ai", name: "Studio AI", provider: "openai", apiKey: "k", endpoint: "https://x.test/v1", modelSpeechToText: "whisper", chatModels: [] }],
    taskRouting: { stt, tts: browser },
    speech: { ...DEFAULT_SETTINGS.speech, voice },
  } as unknown as AppSettings;
}
async function show(language: "en" | "it", stt: typeof ai, voice?: NonNullable<AppSettings["speech"]["voice"]>) {
  await i18n.changeLanguage(language);
  useSettingsStore.setState({ settings: settings(language, stt, voice) });
  return render(<MemoryRouter initialEntries={["/app/settings/speech"]}><SettingsPage /></MemoryRouter>);
}

vi.setConfig({ testTimeout: 60_000 });
beforeEach(() => {
  Object.defineProperty(navigator, "permissions", { configurable: true, value: { query: vi.fn(async () => ({ state: "denied" })) } });
});
afterEach(async () => {
  cleanup();
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await i18n.changeLanguage("en");
});

describe.each([["en"], ["it"]] as const)("the speech card of the settings, in %s", (language) => {
  const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;

  it("offers the three ways of talking with their hints, push to talk chosen by default", async () => {
    await show(language, ai);
    const group = screen.getByRole("group", { name: t("voice.settings.mode") });
    const radios = within(group).getAllByRole("radio");
    expect(radios).toHaveLength(3);
    expect(within(group).getByRole("radio", { name: new RegExp("^" + t("voice.settings.modeOptions.push")) })).toBeChecked();
    for (const mode of ["push", "autoSend", "handsFree"] as const) expect(within(group).getByText(t(`voice.settings.modeHints.${mode}`))).toBeInTheDocument();
    for (const label of Array.from(group.querySelectorAll("label"))) expect(label.className).toContain("min-h-11");
  });

  it("saves the mode the author picks, and the hands-free note recommends headphones", async () => {
    await show(language, ai);
    fireEvent.click(screen.getByRole("radio", { name: new RegExp("^" + t("voice.settings.modeOptions.handsFree")) }));
    expect(useSettingsStore.getState().settings.speech.voice?.mode).toBe("handsFree");
    expect(await screen.findByTestId("voice-hands-free-headphones")).toHaveTextContent(t("voice.headphones.browserVoice"));
  });

  it("does not offer hands-free with the browser's recognition, and says why", async () => {
    await show(language, browser as never);
    const handsFree = screen.getByRole("radio", { name: new RegExp("^" + t("voice.settings.modeOptions.handsFree")) });
    expect(handsFree).toBeDisabled();
    expect(screen.getByTestId("voice-hands-free-blocked")).toHaveTextContent(t("voice.headphones.needsAiStt"));
    expect(screen.getByRole("radio", { name: new RegExp("^" + t("voice.settings.modeOptions.push")) })).not.toBeDisabled();
  });

  it("shows the permission of the microphone, with how to allow it when it is blocked", async () => {
    await show(language, ai);
    const permission = await screen.findByText(t("voice.settings.permissionStatus.denied"));
    expect(permission).toBeInTheDocument();
    expect(screen.getByTestId("voice-permission")).toHaveTextContent(t("voice.mic.deniedHelp"));
  });

  it("tells where the voice goes, naming the provider of the recognition", async () => {
    await show(language, ai);
    const note = screen.getByTestId("voice-privacy");
    expect(note).toHaveTextContent("Studio AI");
    expect(note).toHaveTextContent(t("voice.privacy.title"));
  });

  it("tells that the browser's recognition may send the audio to the browser's vendor", async () => {
    await show(language, browser as never);
    expect(screen.getByTestId("voice-privacy")).toHaveTextContent(t("voice.privacy.browser"));
  });
});
