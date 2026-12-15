import { GENERIC_STARTERS, defineScope } from "../define.ts";
import type { ScopeDefinition } from "../types.ts";

/** The pages of the app outside a book. Owned by the app work package (texts: `copilotScopes.app.*`). */
export const appScopes: readonly ScopeDefinition[] = [
  defineScope({
    id: "books",
    routes: [{ kind: "app-home" }],
    pack: "saga",
    capabilities: [
      { id: "explain-books", kind: "explain", example: true },
      { id: "read-projects", kind: "read", tools: ["read_projects"], example: true },
      { id: "read-sagas", kind: "read", tools: ["read_sagas"], example: true },
      { id: "create-project", kind: "propose", tools: ["propose_create_project"], example: true },
      { id: "create-saga", kind: "propose", tools: ["propose_create_saga"], example: true },
    ],
    starters: ["core:whatCanIDo", "createSaga", "listProjects", "core:explain"],
    context: ["core:page"],
  }),
  defineScope({
    id: "add-book",
    routes: [{ kind: "app-page", match: (route) => route.kind === "app-page" && route.page === "books/add" }],
    pack: "saga",
    capabilities: [
      { id: "explain-add-book", kind: "explain", example: true },
      { id: "read-projects", kind: "read", tools: ["read_projects"], example: true },
      { id: "read-sagas", kind: "read", tools: ["read_sagas"], example: true },
      { id: "create-project", kind: "propose", tools: ["propose_create_project"], example: true },
      { id: "create-saga", kind: "propose", tools: ["propose_create_saga"], example: true },
    ],
    starters: ["core:whatCanIDo", "createSaga", "howBook", "core:explain"],
    context: ["core:page"],
  }),
  defineScope({
    id: "project",
    routes: [{ kind: "project" }],
    pack: "saga",
    capabilities: [
      { id: "explain-project", kind: "explain", example: true },
      { id: "read-projects", kind: "read", tools: ["read_projects", "read_sagas"], example: true },
      { id: "add-book", kind: "propose", tools: ["propose_add_book"], example: true },
      { id: "add-saga", kind: "propose", tools: ["propose_add_saga"], example: true },
      { id: "add-volume", kind: "propose", tools: ["propose_add_volume"], example: true },
      { id: "remove-volume", kind: "propose", tools: ["propose_remove_volume"], example: true },
      { id: "rename", kind: "propose", tools: ["propose_rename"], example: true },
      { id: "open-pages", kind: "navigate", tools: ["navigate-app"] },
    ],
    starters: ["core:whatCanIDo", "whatIn", "addBook", "addSaga"],
    context: ["core:page"],
  }),
  defineScope({
    id: "app",
    routes: [{ kind: "app-page" }, { kind: "other" }],
    capabilities: [{ id: "explain-app", kind: "explain", example: true }],
    starters: GENERIC_STARTERS,
    context: ["core:page"],
  }),
];
