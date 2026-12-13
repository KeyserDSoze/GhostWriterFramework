import { GENERIC_STARTERS, defineScope } from "../define.ts";
import type { ScopeDefinition } from "../types.ts";

const generic = (id: Parameters<typeof defineScope>[0]["id"], kinds: Array<Parameters<typeof defineScope>[0]["routes"][number]["kind"]>, capabilities: Parameters<typeof defineScope>[0]["capabilities"]) =>
  defineScope({ id, routes: kinds.map((kind) => ({ kind })), capabilities, starters: GENERIC_STARTERS });

/** The overview of the book and its read-and-explain pages. Owned by the app work package (texts: `copilotScopes.app.*`). */
export const overviewScopes: readonly ScopeDefinition[] = [
  defineScope({
    id: "overview",
    routes: [{ kind: "book" }, { kind: "book-dashboard" }],
    pack: "autopilot",
    capabilities: [
      { id: "explain-overview", kind: "explain", example: true },
      { id: "read-pilot", kind: "read", tools: ["read_pilot"], example: true },
      { id: "read-next", kind: "read", tools: ["read_pilot_next"], example: true },
      { id: "search-book", kind: "read", tools: ["search-book"] },
      { id: "open-pages", kind: "navigate", tools: ["navigate-app"] },
    ],
    starters: ["core:whatCanIDo", "next", "doing", "core:explain"],
    context: ["core:book", "pilot"],
  }),
  generic("saga", ["book-saga"], [{ id: "explain-saga", kind: "explain", example: true }, { id: "open-pages", kind: "navigate", tools: ["navigate-app"] }]),
  generic("memory", ["book-memory"], [{ id: "explain-memory", kind: "explain", example: true }, { id: "read-memory", kind: "read", tools: ["query-memory"], example: true }]),
  generic("annotations", ["book-annotations"], [{ id: "explain-annotations", kind: "explain", example: true }, { id: "create-note", kind: "run", tools: ["create-note"], example: true }]),
  generic("export", ["book-export"], [{ id: "explain-export", kind: "explain", example: true }, { id: "open-pages", kind: "navigate", tools: ["navigate-app"] }]),
  generic("reader", ["reader"], [{ id: "explain-reader", kind: "explain", example: true }, { id: "open-pages", kind: "navigate", tools: ["navigate-app"] }]),
  generic("book-settings", ["book-settings"], [{ id: "explain-book-settings", kind: "explain", example: true }, { id: "open-pages", kind: "navigate", tools: ["navigate-app"] }]),
  generic("audit", ["book-audit"], [
    { id: "explain-audit", kind: "explain", example: true },
    { id: "open-audit", kind: "read", tools: ["open-audit"], example: true },
    { id: "run-audit", kind: "run", tools: ["run-audit", "update-audit"], example: true },
    { id: "set-finding-status", kind: "propose", tools: ["set-audit-finding-status"] },
  ]),
];
