import type { Capability, ScopeDefinition } from "./types.ts";

/** What decides whether a capability is on now: the Settings switches of the tools, the book, and the model. */
export interface ScopeAvailability {
  /** A tool of the catalogue or of the environments is on (Settings → Tools for Copilot, and what it needs). */
  toolEnabled(toolId: string): boolean;
  /** The switch «Change This Page» (`edit-page`): the tools of a page that propose its changes. */
  pageEditsEnabled: boolean;
  hasBook: boolean;
}

export type CapabilityOff = "no-book" | "tools-off" | "page-edits-off";

export interface CapabilityStatus {
  on: boolean;
  /** Why it is off. */
  reason?: CapabilityOff;
}

const APP_KINDS: ReadonlySet<string> = new Set(["app-home", "app-page", "other"]);

/** A tool of a page's pack has an id with underscores (`read_squads`, `propose_squad_changes`); the catalogue's and the environments' are kebab-case. */
export const isPackToolId = (id: string): boolean => /^[a-z]+(?:_[a-z]+)+$/.test(id);

/** A scope that is about a book needs it open; the pages of the app outside a book do not. */
export function scopeNeedsBook(scope: ScopeDefinition): boolean {
  return !scope.routes.every((route) => APP_KINDS.has(route.kind));
}

export function capabilityStatus(scope: ScopeDefinition, capability: Capability, availability: ScopeAvailability): CapabilityStatus {
  if (capability.kind === "explain") return { on: true };
  if (scopeNeedsBook(scope) && !availability.hasBook) return { on: false, reason: "no-book" };
  const tools = capability.tools.filter((id) => (isPackToolId(id) ? (id.startsWith("propose_") ? availability.pageEditsEnabled : true) : availability.toolEnabled(id)));
  if (capability.tools.length && !tools.length) return { on: false, reason: capability.tools.some((id) => id.startsWith("propose_")) ? "page-edits-off" : "tools-off" };
  return { on: true };
}
