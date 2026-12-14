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
      { id: "read-sagas", kind: "read", tools: ["read_sagas"], example: true },
      { id: "create-saga", kind: "propose", tools: ["propose_create_saga"], example: true },
    ],
    starters: ["core:whatCanIDo", "createSaga", "listSagas", "core:explain"],
    context: ["core:page"],
  }),
  defineScope({
    id: "add-book",
    routes: [{ kind: "app-page", match: (route) => route.kind === "app-page" && route.page === "books/add" }],
    pack: "saga",
    capabilities: [
      { id: "explain-add-book", kind: "explain", example: true },
      { id: "read-sagas", kind: "read", tools: ["read_sagas"], example: true },
      { id: "create-saga", kind: "propose", tools: ["propose_create_saga"], example: true },
    ],
    starters: ["core:whatCanIDo", "createSaga", "howBook", "core:explain"],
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
