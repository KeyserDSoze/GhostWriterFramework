import { GENERIC_STARTERS, defineScope } from "../define.ts";
import type { ScopeDefinition, ScopeId } from "../types.ts";

/**
 * What a Brainstorm scope offers besides its own tools: the Design tools of the Studio, each with its confirm card and cost (`designEnvironmentTools` runs exactly
 * these), and the catalogue tools that only read the book or open a page (`search-book`, `get-book`, `get-chapter`, `get-paragraph`, `get-character`, `get-location`,
 * `get-faction`, `get-item`, `navigate-app`: `brainstormReadTools` runs exactly these, through the Copilot's own handlers). The tools that answer or ask a room
 * (`deep-research`, `ask-provocateurs`, `ask-guardians`) are not run by its runner, so they are not promised, and neither are `tools_of` or the secrets and timeline reads.
 * Never a tool that writes prose, changes a chapter, touches git, exports or speaks (`test/copilotScopes.test.mjs`); `test-browser/brainstormAllowlist.test.ts` checks
 * that every id here is a tool the runner runs.
 */
export const BRAINSTORM_CATALOGUE: readonly string[] = [
  "unit-status", "consolidate-units", "reopen-units", "set-instruction", "decide-proposal", "start-editorial-run", "compare-versions", "merge-versions", "regenerate-with-prompt",
  "ask-readers", "ask-director", "query-network", "query-memory", "control-run", "restore-design-version", "propose-memory-change",
  "search-book", "get-book", "get-chapter", "get-paragraph", "get-character", "get-location", "get-faction", "get-item", "navigate-app",
];

type View = "bible" | "studio" | "network" | "memory";
type CapabilityInput = Parameters<typeof defineScope>[0]["capabilities"][number];

const view = (id: ScopeId, view: View | undefined, capabilities: readonly CapabilityInput[]): ScopeDefinition =>
  defineScope({
    id,
    routes: [{ kind: "book-outline", match: (route) => route.kind === "book-outline" && route.view === view }],
    mode: "brainstorm",
    pack: "planning",
    capabilities,
    starters: GENERIC_STARTERS,
    catalogue: BRAINSTORM_CATALOGUE,
    context: ["core:page", "core:book"],
  });

/** The five views of the Planning page, in Brainstorm mode. Owned by the Brainstorm work package (texts: `copilotScopes.planning.*`). Their tools are the Brainstormer's (`@/assistant/pages/planning`) and the Design tools of the Studio. */
export const planningScopes: readonly ScopeDefinition[] = [
  view("planning-synopsis", undefined, [
    { id: "explain-planning-synopsis", kind: "explain", example: true },
    { id: "read-synopsis", kind: "read", tools: ["read_synopsis", "read_synopsis_entry", "read_chapter_summary", "read_canon_entry"], example: true },
    { id: "edit-synopsis", kind: "propose", tools: ["propose_synopsis_edits"], example: true },
    { id: "import-synopsis", kind: "run", tools: ["import_synopsis_text"] },
    { id: "check-synopsis", kind: "read", tools: ["check_synopsis"], example: true },
    { id: "save-notes", kind: "propose", tools: ["save_brainstorm_notes"] },
    { id: "ask-room", kind: "run", tools: ["ask_the_room"], example: true },
  ]),
  view("planning-bible", "bible", [
    { id: "explain-planning-bible", kind: "explain", example: true },
    { id: "edit-bible", kind: "propose", tools: ["propose_bible_edits"], example: true },
    { id: "capture-decisions", kind: "propose", tools: ["propose_bible_decisions"], example: true },
    { id: "read-bible-sources", kind: "read", tools: ["read_synopsis", "read_canon_entry"] },
    { id: "ask-room", kind: "run", tools: ["ask_the_room"] },
  ]),
  view("planning-studio", "studio", [
    { id: "explain-planning-studio", kind: "explain", example: true },
    { id: "unit-state", kind: "read", tools: ["unit-status", "compare-versions"] },
    { id: "start-design-run", kind: "run", tools: ["start-editorial-run"], example: true },
    { id: "consolidate-design", kind: "propose", tools: ["consolidate-units", "reopen-units", "decide-proposal"], example: true },
    { id: "design-instructions", kind: "propose", tools: ["set-instruction"] },
    { id: "improve-proposals", kind: "run", tools: ["regenerate-with-prompt", "merge-versions"] },
    { id: "ask-judges", kind: "run", tools: ["ask-readers", "ask-director"] },
    { id: "control-run", kind: "propose", tools: ["control-run"], example: true },
    { id: "restore-design", kind: "propose", tools: ["restore-design-version"], example: true },
  ]),
  view("planning-network", "network", [
    { id: "explain-planning-network", kind: "explain", example: true },
    { id: "read-network", kind: "read", tools: ["query-network"], example: true },
    { id: "read-synopsis", kind: "read", tools: ["read_synopsis", "read_synopsis_entry"] },
  ]),
  view("planning-memory", "memory", [
    { id: "explain-planning-memory", kind: "explain", example: true },
    { id: "read-memory", kind: "read", tools: ["query-memory"], example: true },
    { id: "change-memory", kind: "propose", tools: ["propose-memory-change"], example: true },
  ]),
];
