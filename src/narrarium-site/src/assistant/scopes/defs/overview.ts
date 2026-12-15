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
  defineScope({
    id: "saga",
    routes: [{ kind: "book-saga" }],
    pack: "saga",
    capabilities: [
      { id: "explain-saga", kind: "explain", example: true },
      { id: "read-sagas", kind: "read", tools: ["read_sagas", "read_projects"], example: true },
      { id: "change-saga", kind: "propose", tools: ["propose_saga_changes"], example: true },
      { id: "add-book", kind: "propose", tools: ["propose_add_book"], example: true },
      { id: "add-volume", kind: "propose", tools: ["propose_add_volume"], example: true },
      { id: "remove-volume", kind: "propose", tools: ["propose_remove_volume"], example: true },
      { id: "rename", kind: "propose", tools: ["propose_rename"], example: true },
      { id: "create-saga", kind: "propose", tools: ["propose_create_saga", "propose_create_project"], example: true },
      { id: "open-pages", kind: "navigate", tools: ["navigate-app"] },
    ],
    starters: ["core:whatCanIDo", "volumes", "constitution", "firstVolume"],
  }),
  generic("memory", ["book-memory"], [{ id: "explain-memory", kind: "explain", example: true }, { id: "read-memory", kind: "read", tools: ["query-memory"], example: true }]),
  defineScope({
    id: "annotations",
    routes: [{ kind: "book-annotations" }],
    pack: "annotations",
    capabilities: [
      { id: "explain-annotations", kind: "explain", example: true },
      { id: "read-annotations", kind: "read", tools: ["read_annotations"], example: true },
      { id: "set-annotation-status", kind: "propose", tools: ["propose_annotation_status"], example: true },
      { id: "create-note", kind: "run", tools: ["create-note"], example: true },
    ],
    starters: GENERIC_STARTERS,
  }),
  generic("export", ["book-export"], [{ id: "explain-export", kind: "explain", example: true }, { id: "open-pages", kind: "navigate", tools: ["navigate-app"] }]),
  generic("reader", ["reader"], [{ id: "explain-reader", kind: "explain", example: true }, { id: "open-pages", kind: "navigate", tools: ["navigate-app"] }]),
  defineScope({
    id: "book-settings",
    routes: [{ kind: "book-settings" }],
    pack: "book-settings",
    capabilities: [
      { id: "explain-book-settings", kind: "explain", example: true },
      { id: "read-book-settings", kind: "read", tools: ["read_book_settings"], example: true },
      { id: "change-book-settings", kind: "propose", tools: ["propose_book_settings"], example: true },
      { id: "open-pages", kind: "navigate", tools: ["navigate-app"] },
    ],
    starters: GENERIC_STARTERS,
  }),
  defineScope({
    id: "audit",
    routes: [{ kind: "book-audit" }],
    pack: "audit",
    capabilities: [
      { id: "explain-audit", kind: "explain", example: true },
      { id: "open-audit", kind: "read", tools: ["open-audit"], example: true },
      { id: "read-findings", kind: "read", tools: ["read_audit_findings"], example: true },
      { id: "run-audit", kind: "run", tools: ["run-audit", "update-audit"], example: true },
      { id: "set-finding-status", kind: "propose", tools: ["set-audit-finding-status"] },
      { id: "set-findings-status", kind: "propose", tools: ["propose_audit_finding_status"], example: true },
    ],
    starters: GENERIC_STARTERS,
  }),
];
