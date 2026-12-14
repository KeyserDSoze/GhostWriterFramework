import { describe, expect, it } from "vitest";
import fixtures from "./fixtures/copilotSpoken.json";
import { copilotTurnTool, instructionFor } from "@/assistant/copilotLoop";
import { completeToolRouted } from "@/assistant/router";
import { spokenProblems } from "@/assistant/spokenTurn";
import { toolTurnOf } from "@/assistant/toolLoop";
import { DEFAULT_SETTINGS, type AppSettings } from "@/types/settings";

/**
 * The `spoken` eval against a REAL model, on demand (like `copilotDiscoveryLive.test.ts`): without COPILOT_EVAL_ENDPOINT it is skipped, so it never runs in the checks.
 * Each prompt of the fixtures is sent as a voice turn (the function with `spoken` first, the voice block in the instructions) through the app's own AI client; a prompt counts
 * as a hit when `spoken` is present, at most 220 characters, plain text, and not the written reply. Set COPILOT_EVAL_MODEL (and, when needed, COPILOT_EVAL_PROVIDER and
 * COPILOT_EVAL_API_KEY); COPILOT_SPOKEN_EVAL_MIN is the number of hits required (default 8 of 10).
 */

const endpoint = process.env.COPILOT_EVAL_ENDPOINT;
const model = process.env.COPILOT_EVAL_MODEL ?? "";

function settings(): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    ui: { ...DEFAULT_SETTINGS.ui, language: "en" },
    aiIntegrations: [{ id: "eval", name: "Eval", provider: process.env.COPILOT_EVAL_PROVIDER ?? "openai", endpoint: endpoint!, apiKey: process.env.COPILOT_EVAL_API_KEY ?? "", streamMode: "off", chatModels: [{ id: model, name: model, capabilities: ["default", "copilot"], supportsToolCalls: true }] }],
    taskRouting: { copilot: { primary: { integrationId: "eval", model }, fallbacks: [] } },
  } as AppSettings;
}

describe.skipIf(!endpoint)("the spoken eval against a model", () => {
  it("measures how often the model gives a short, plain `spoken` that is not its reply", { timeout: 900_000 }, async () => {
    const system = instructionFor(null, { page: [], environment: [], catalogue: [] }, null, undefined, true);
    const rows: string[] = [];
    let hits = 0;
    for (const fixture of fixtures) {
      const response = await completeToolRouted<unknown>(settings(), [{ role: "system", content: system }, { role: "user", content: `${fixture.prompt}\n\n(Context: the author's book is «The Glass Harbor», a story told by Mara.)` }], "copilot", copilotTurnTool({ voice: true }), { accountScope: null, label: "copilot:spoken-eval" });
      const spoken = (response.output as { spoken?: string } | null)?.spoken;
      const problems = spokenProblems(spoken, toolTurnOf(response.output).reply);
      hits += problems.length === 0 ? 1 : 0;
      rows.push(`${problems.length === 0 ? "ok  " : "MISS"} ${fixture.prompt} → ${problems.join(", ") || JSON.stringify(spoken)}`);
    }
    console.info(`spoken eval (${model}): ${hits}/${fixtures.length}\n${rows.join("\n")}`);
    expect(hits).toBeGreaterThanOrEqual(Number(process.env.COPILOT_SPOKEN_EVAL_MIN ?? 8));
  });
});
