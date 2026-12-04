import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/drive/useSettings", () => ({
  useSettings: () => ({ load: async () => undefined, save: async () => undefined, resolveOfflineConflict: async () => undefined, syncStatus: "idle", lastSynced: null }),
}));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: () => undefined }), toast: () => undefined }));

import i18n from "@/i18n";
import { SettingsPage } from "@/pages/SettingsPage";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type AIIntegration } from "@/types/settings";

const OPENAI = { id: "oa", name: "Compat", provider: "openai", endpoint: "https://api.example.com/v1", apiKey: "k", chatModels: [{ id: "m2", name: "llama", capabilities: ["default"] }] } as unknown as AIIntegration;

afterEach(() => cleanup());

describe("the integrations screen has no timeout and no retry fields: they are the AI Router's", () => {
  for (const language of ["en", "it"] as const) {
    it(`keeps Streaming and the default thinking, and nothing about timeouts or retries, in ${language}`, async () => {
      await i18n.changeLanguage(language);
      useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, aiIntegrations: [OPENAI], ui: { ...DEFAULT_SETTINGS.ui, language } } });
      render(<MemoryRouter initialEntries={["/app/settings/ai-integrations"]}><SettingsPage /></MemoryRouter>);
      expect(screen.getAllByRole("combobox", { name: i18n.t("settings.streamMode") as string })[0]).toBeInTheDocument();
      expect(screen.getAllByRole("combobox", { name: i18n.t("settings.thinkingDefault") as string })[0]).toBeInTheDocument();
      expect(screen.queryByLabelText(/timeout|inattività|tentativi|retries/i)).toBeNull();
      expect(document.body.textContent?.match(/Provider timeout|Timeout provider|Idle timeout \(ms\)|own retry policy|politica di tentativi propria/i)?.[0]).toBeUndefined();
    });
  }
});
