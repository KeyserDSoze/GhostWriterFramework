import { defineScope } from "../define.ts";
import type { ScopeDefinition } from "../types.ts";

/** The autopilot pages. Owned by the app work package (texts: `copilotScopes.app.*`). The pilot is read only: it explains the plan and what comes next, and never starts, stops or changes it. */
export const autopilotScopes: readonly ScopeDefinition[] = [
  defineScope({
    id: "autopilot",
    routes: [{ kind: "book-autopilot" }],
    pack: "autopilot",
    capabilities: [
      { id: "read-pilot", kind: "read", tools: ["read_pilot"], example: true },
      { id: "read-next", kind: "read", tools: ["read_pilot_next"], example: true },
      { id: "explain-where", kind: "explain" },
      { id: "open-pages", kind: "navigate", tools: ["navigate-app"] },
    ],
    starters: ["doing", "next", "left", "change"],
    context: ["pilot"],
  }),
  defineScope({
    id: "autopilot-settings",
    routes: [{ kind: "book-autopilot-settings" }],
    pack: "autopilot-settings",
    capabilities: [
      { id: "read-settings", kind: "read", tools: ["read_autopilot_settings"], example: true },
      { id: "explain-where", kind: "explain" },
    ],
    starters: ["describe", "where", "budget"],
    context: ["settings"],
  }),
];
