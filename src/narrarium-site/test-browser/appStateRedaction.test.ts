import { describe, expect, it } from "vitest";
import { appStatePage, costsStateText, settingsStateText, syncStateText } from "@/assistant/pages/appState";
import { researchPage } from "@/assistant/pages/research";
import { DEFAULT_SETTINGS, type AppSettings } from "@/types/settings";
import type { UsageRow } from "@/costs/ledger";

const SECRET = "ZZ-SECRET-MARKER";

function settings(): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    defaultGitHubToken: `ghp_${SECRET}`,
    extraGitHubTokens: [{ label: "x", token: `ghp_${SECRET}2` } as never],
    readerAccess: { "o/r": [{ password: SECRET } as never] },
    azureOpenAI: { ...DEFAULT_SETTINGS.azureOpenAI, apiKey: SECRET },
    aiIntegrations: [{ id: "i1", name: "Main", provider: "openai", apiKey: `sk-${SECRET}`, endpoint: `https://user:${SECRET}@api.example.com/v1?key=${SECRET}`, chatModels: [{ id: "m", name: "gpt-x", capabilities: ["copilot"] }] }],
    taskRouting: { copilot: { primary: { integrationId: "i1", model: "gpt-x" }, fallbacks: [] } },
    deepSearch: { ...DEFAULT_SETTINGS.deepSearch, braveApiKey: SECRET, tavilyApiKey: SECRET },
    personalServer: { url: `https://srv.example.com/?t=${SECRET}`, token: SECRET },
  } as AppSettings;
}

const row = (patch: Partial<UsageRow>): UsageRow => ({ period: "2026-12-09", bookId: "", source: "autopilot", capability: "autopilot", integrationId: "i1", model: "gpt-x", currency: "USD", writer: "w", calls: 3, tasks: 1, inputTokens: 100, cachedTokens: 0, outputTokens: 50, cost: 1.5, unpricedCalls: 0, unknownUsageCalls: 0, estimatedInputTokens: 0, estimatedOutputTokens: 0, estimatedCost: 0, cachedSavings: 0, ...patch });

describe("the app state read by the Copilot", () => {
  it("shows the configuration without any key, token, password or credential in an address", () => {
    for (const italian of [false, true]) {
      const text = settingsStateText(settings(), italian);
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain("ghp_");
      expect(text).not.toContain("sk-");
      expect(text).toContain("api.example.com");
      expect(text).toContain("gpt-x");
    }
  });

  it("explains a cost from the ledger and the budgets, with no secret", () => {
    const s = { ...settings(), costBudgets: { global: { USD: { month: 2 } } } } as AppSettings;
    const text = costsStateText({ rows: [row({}), row({ capability: "copilot", source: "copilot", cost: 0.25 })], settings: s, today: "2026-12-10", italian: false });
    expect(text).toContain("1.75 USD");
    expect(text).toContain("By task of the router");
    expect(text).toContain("autopilot");
    expect(text).toContain("2026-12-09");
    expect(text).toMatch(/Budgets/);
    expect(text).not.toContain(SECRET);
    expect(costsStateText({ rows: [], settings: s, today: "2026-12-10", italian: true })).toContain("Costi");
  });

  it("states the sync without a token", () => {
    const book = { name: "B", owner: "o", repo: "r" };
    const text = syncStateText({ book, branch: "main", settings: settings(), snapshot: { meta: { remoteStatus: "clean" }, status: { modified: 1, new: 2, deleted: 0, dirty: 3, ahead: 1 } }, italian: false });
    expect(text).toContain("1 modified");
    expect(text).not.toContain(SECRET);
    expect(syncStateText({ book, branch: "main", settings: settings(), snapshot: null, italian: true })).toContain("copia di lavoro");
  });

  it("has read tools and one reviewed proposal (the route of one task), and the research page reads besides the one reviewed proposal it makes", () => {
    for (const tool of appStatePage.tools.filter((entry) => entry.id !== "propose_route_change")) {
      expect(tool.id).toMatch(/^read_/);
      expect(tool.writes).toBeUndefined();
    }
    expect(researchPage.tools.map((tool) => [tool.id, Boolean(tool.writes)])).toEqual([["read_research", false], ["propose_research_changes", true]]);
    expect(appStatePage.tools.map((tool) => [tool.id, Boolean(tool.writes)])).toEqual([["read_app_settings", false], ["read_costs", false], ["read_sync_state", false], ["propose_route_change", true]]);
  });
});
