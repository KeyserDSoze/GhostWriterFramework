import { GENERIC_STARTERS, defineScope } from "../define.ts";
import type { ScopeDefinition } from "../types.ts";

/** The pages of the app outside a book. Owned by the app work package (texts: `copilotScopes.app.*`). */
export const appScopes: readonly ScopeDefinition[] = [
  defineScope({ id: "books", routes: [{ kind: "app-home" }], capabilities: [{ id: "explain-books", kind: "explain", example: true }], starters: GENERIC_STARTERS, context: ["core:page"] }),
  defineScope({
    id: "app",
    routes: [{ kind: "app-page" }, { kind: "other" }],
    capabilities: [{ id: "explain-app", kind: "explain", example: true }],
    starters: GENERIC_STARTERS,
    context: ["core:page"],
  }),
];
