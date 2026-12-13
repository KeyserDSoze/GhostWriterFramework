import { defineScope } from "../define.ts";
import type { ScopeDefinition } from "../types.ts";

const page = (route: { kind: string; page?: string }): string => (route.kind === "app-page" ? route.page ?? "" : "");

/** Settings, costs and the autopilot hub of the app: read and explain, and one proposal — the route of one task of the AI router, to a model already configured, on the author's confirmation. Keys, money, limits and sync are never changed by the Copilot. Owned by the app work package. */
export const settingsScopes: readonly ScopeDefinition[] = [
  defineScope({
    id: "costs",
    routes: [{ kind: "app-page", match: (route) => page(route) === "costs" || page(route) === "settings/costs" }],
    pack: "app-state",
    capabilities: [
      { id: "read-costs", kind: "read", tools: ["read_costs"], example: true },
      { id: "explain-budgets", kind: "explain", example: true },
      { id: "change-route", kind: "propose", tools: ["propose_route_change"], example: true },
    ],
    starters: ["month", "why", "budgets", "core:explain"],
    context: ["costs"],
  }),
  defineScope({
    id: "settings",
    routes: [{ kind: "app-page", match: (route) => (page(route) === "settings" || page(route).startsWith("settings/")) && page(route) !== "settings/costs" }],
    pack: "app-state",
    capabilities: [
      { id: "read-config", kind: "read", tools: ["read_app_settings"], example: true },
      { id: "read-sync", kind: "read", tools: ["read_sync_state"], example: true },
      { id: "explain-settings", kind: "explain", example: true },
      { id: "change-route", kind: "propose", tools: ["propose_route_change"], example: true },
    ],
    starters: ["config", "router", "sync", "core:explain"],
    context: ["config"],
  }),
  defineScope({
    id: "autopilot-hub",
    routes: [{ kind: "app-page", match: (route) => page(route) === "autopilot" }],
    capabilities: [{ id: "explain-autopilot-hub", kind: "explain", example: true }],
    starters: ["core:whatCanIDo", "core:explain", "core:next"],
    context: ["core:page"],
  }),
];
