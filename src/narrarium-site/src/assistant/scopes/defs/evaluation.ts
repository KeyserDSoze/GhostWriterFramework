import { defineScope } from "../define.ts";
import type { ScopeDefinition } from "../types.ts";

/** The evaluation style page. Owned by the team work package (texts: `copilotScopes.team.*`). */
export const evaluationScopes: readonly ScopeDefinition[] = [
  defineScope({
    id: "evaluation-style",
    routes: [{ kind: "book-evaluation-style" }],
    pack: "evaluation-style",
    capabilities: [
      { id: "read-criteria", kind: "read", tools: ["read_evaluation_style"], example: true },
      { id: "edit-criteria", kind: "propose", tools: ["propose_evaluation_style_changes"], example: true },
      { id: "edit-method", kind: "propose", tools: ["propose_evaluation_style_changes"] },
      { id: "explain-evaluation", kind: "explain" },
    ],
    starters: ["list", "add", "method"],
    context: ["criteria"],
  }),
];
