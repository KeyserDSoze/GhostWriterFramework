import { defineScope } from "../define.ts";
import type { ScopeDefinition } from "../types.ts";

/** The Auditors page. Owned by the squads work package (texts: `copilotScopes.team2.*`). */
export const auditorsScopes: readonly ScopeDefinition[] = [
  defineScope({
    id: "auditors",
    routes: [{ kind: "book-auditors" }],
    pack: "auditors",
    capabilities: [
      { id: "read-auditors", kind: "read", tools: ["read_auditors"], example: true },
      { id: "create-auditors", kind: "propose", tools: ["propose_auditor_changes"], example: true },
      { id: "edit-auditors", kind: "propose", tools: ["propose_auditor_changes"] },
      { id: "toggle-auditors", kind: "propose", tools: ["propose_auditor_changes"], example: true },
      { id: "explain-auditors", kind: "explain" },
    ],
    starters: ["list", "toggle", "create"],
    context: ["profiles"],
  }),
];
