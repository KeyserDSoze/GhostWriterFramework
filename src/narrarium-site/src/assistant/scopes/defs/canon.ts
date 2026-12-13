import { defineScope } from "../define.ts";
import type { ScopeDefinition } from "../types.ts";

const CANON_SECTIONS: readonly string[] = ["characters", "locations", "factions", "items"];

/**
 * The canon pages. Owned by the book work package (texts: `copilotScopes.book.*`). A character, location, faction or item is read, changed and created through the
 * canon pack, every change reviewed; secrets and the timeline are read and explain only in this release (a wrong threshold spoils the book).
 */
export const canonScopes: readonly ScopeDefinition[] = [
  defineScope({
    id: "canon-entity",
    routes: [{ kind: "canon", match: (route) => route.kind === "canon" && CANON_SECTIONS.includes(route.section) }, { kind: "canon" }],
    pack: "canon",
    capabilities: [
      { id: "read-entry", kind: "read", tools: ["read_canon_entry"], example: true },
      { id: "edit-entry", kind: "propose", tools: ["propose_canon_entry_changes"], example: true },
      { id: "create-entries", kind: "propose", tools: ["propose_canon_entries"], example: true },
      { id: "from-research", kind: "propose", tools: ["create-from-research"], example: true },
      { id: "check-facts", kind: "read", tools: ["search-book"], example: true },
      { id: "explain-canon", kind: "explain" },
    ],
    starters: ["describe", "facts", "aliases", "create"],
    context: ["entry"],
  }),
  defineScope({
    id: "secrets",
    routes: [{ kind: "canon", match: (route) => route.kind === "canon" && route.section === "secrets" }],
    capabilities: [
      { id: "read-secret", kind: "read", tools: ["get-secret"], example: true },
      { id: "check-threshold", kind: "read", tools: ["search-book"], example: true },
      { id: "open-page", kind: "navigate", tools: ["navigate-app"] },
      { id: "explain-secrets", kind: "explain", example: true },
    ],
    starters: ["when", "mentions", "core:explain"],
    context: ["secret"],
  }),
  defineScope({
    id: "timeline",
    routes: [{ kind: "canon", match: (route) => route.kind === "canon" && route.section === "timeline" }],
    capabilities: [
      { id: "read-event", kind: "read", tools: ["get-timeline-event"], example: true },
      { id: "check-dates", kind: "read", tools: ["search-book"], example: true },
      { id: "open-page", kind: "navigate", tools: ["navigate-app"] },
      { id: "explain-timeline", kind: "explain", example: true },
    ],
    starters: ["event", "dates", "core:explain"],
    context: ["core:page"],
  }),
];
