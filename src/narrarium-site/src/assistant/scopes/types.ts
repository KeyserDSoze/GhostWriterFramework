import type { AppRouteContext } from "@/assistant/context";
import type { PageId } from "@/assistant/pages/types";

/**
 * A scope is what the Copilot is for on the page the author is on: its name, what it tells the author it can do, which tools it offers and its mode. It is static and
 * light (no heavy imports; every text is an i18n key): the panel, the info button, the answer to «what can I do?» and the instruction of the model all read it.
 */

/** Stable id of a scope. The list is closed: `test/copilotScopes.test.mjs` enumerates it. */
export type ScopeId =
  | "app" | "books" | "add-book" | "project" | "settings" | "costs" | "autopilot-hub"
  | "overview" | "saga" | "memory" | "annotations" | "export" | "reader" | "book-settings" | "audit"
  | "planning-synopsis" | "planning-bible" | "planning-studio" | "planning-network" | "planning-memory"
  | "scripting" | "writing" | "chapter" | "paragraph"
  | "canon-entity" | "secrets" | "timeline"
  | "team" | "squads" | "director" | "brainstormer" | "ghostwriters" | "provocateurs" | "guardians"
  | "researchers" | "auditors" | "evaluation-style" | "readers" | "assets"
  | "autopilot" | "autopilot-settings" | "research";

export type ScopeMode = "copilot" | "brainstorm";

/** A full key of the `copilotScopes` i18n namespace (`copilotScopes.scopes.<scope>.title`…); EN and IT must both exist (test). */
export type TextKey = string;

export type CapabilityKind =
  /** Answers in words: no tool, no AI spend beyond the answer. */
  | "explain"
  /** A tool reads the book and tells: no write, no AI spend. */
  | "read"
  /** A tool proposes a change the author reviews and applies (the review of the page, or a confirm card). */
  | "propose"
  /** Spends AI credits once the author confirms (an editorial run, a proposal of prose, an audit). */
  | "run"
  /** Opens a page or filters; never changes data. */
  | "navigate";

export interface Capability {
  /** Unique inside the scope, kebab-case. */
  id: string;
  kind: CapabilityKind;
  /** Plain words, one sentence: what the author can ask (EN/IT). */
  text: TextKey;
  /** The tools that do it: pack tool ids, catalogue tool ids or environment tool ids. Empty only for `explain`. */
  tools: readonly string[];
  /** An example request, in the author's words (EN/IT), shown as «Try: …». */
  example?: TextKey;
}

/** Fills the composer, never sends. */
export interface Starter {
  id: string;
  label: TextKey;
  prompt: TextKey;
}

export interface ScopeDefinition {
  id: ScopeId;
  /** The route kinds (and, when needed, a refinement) that this scope serves. A kind without `match` is the fallback of that kind. */
  routes: ReadonlyArray<{ kind: AppRouteContext["kind"]; match?: (route: AppRouteContext) => boolean }>;
  /** Plain name of the page, EN/IT: «Squads», «Squadre». */
  title: TextKey;
  /** One sentence: what the Copilot is on this page. */
  summary: TextKey;
  mode: ScopeMode;
  /** The pack that executes this scope's tools; `null` = no pack of its own (only the catalogue). A pack id without a loader yet is ignored by the registry. */
  pack: PageId | null;
  /** What the Copilot tells it can do here. Ordered; the first four are the starters of the empty chat when `starters` is empty. */
  capabilities: readonly Capability[];
  /** 3 to 5. */
  starters: readonly Starter[];
  /** The catalogue and environment tools offered besides the pack's: `"all"` is every enabled tool; a list narrows (the brainstorm scopes: no prose). */
  catalogue: "all" | readonly string[];
  /** What the page contributes to the request, in words (the «It reads» line). */
  context: readonly TextKey[];
  /** A scope that inherits another's capabilities (paragraph → chapter): its own are appended. */
  inherits?: ScopeId;
}
