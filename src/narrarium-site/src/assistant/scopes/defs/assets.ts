import { GENERIC_STARTERS, defineScope } from "../define.ts";
import type { ScopeDefinition } from "../types.ts";

/** The assets (images) page. Owned by the team work package (texts: `copilotScopes.team.*`). */
export const assetsScopes: readonly ScopeDefinition[] = [
  defineScope({
    id: "assets",
    routes: [{ kind: "book-assets" }],
    pack: "assets",
    capabilities: [
      { id: "read-assets", kind: "read", tools: ["read_assets"], example: true },
      { id: "explain-assets", kind: "explain" },
    ],
    starters: ["missing", ...GENERIC_STARTERS.slice(0, 2)],
    context: ["images"],
  }),
];
