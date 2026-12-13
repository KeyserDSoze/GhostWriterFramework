import { defineScope } from "../define.ts";
import type { ScopeDefinition } from "../types.ts";

/** The research pages. Owned by the app work package (texts: `copilotScopes.app.*`). */
export const researchScopes: readonly ScopeDefinition[] = [
  defineScope({
    id: "research",
    routes: [{ kind: "research" }, { kind: "research-detail" }],
    pack: "research",
    capabilities: [
      { id: "read-research", kind: "read", tools: ["read_research"], example: true },
      { id: "edit-research", kind: "propose", tools: ["propose_research_changes"], example: true },
      { id: "remove-research", kind: "propose", tools: ["propose_research_changes"] },
      { id: "search-book", kind: "read", tools: ["search-book"], example: true },
      { id: "deep-research", kind: "run", tools: ["deep-research"], example: true },
      { id: "create-from-research", kind: "run", tools: ["create-from-research"], example: true },
      { id: "open-pages", kind: "navigate", tools: ["navigate-app"] },
    ],
    starters: ["summarize", "online", "make", "use"],
    context: ["files"],
  }),
];
