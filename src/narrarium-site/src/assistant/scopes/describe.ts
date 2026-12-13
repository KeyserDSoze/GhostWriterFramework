import type { PageId } from "@/assistant/pages/types";
import { capabilityStatus, type CapabilityOff, type ScopeAvailability } from "./enabled.ts";
import { capabilitiesOf } from "./index.ts";
import type { CapabilityKind, ScopeDefinition, ScopeMode } from "./types.ts";

/** The text of a key in a language (the caller picks the language: i18next's `getFixedT`). */
export type Translate = (key: string, vars?: Record<string, string | number>) => string;

export interface ScopeHelpCapability {
  id: string;
  kind: CapabilityKind;
  text: string;
  on: boolean;
  reason?: CapabilityOff;
  example?: string;
}

/** What a scope says of itself, resolved to words: one structure for the chat answer and the info popover. */
export interface ScopeHelp {
  scope: ScopeDefinition["id"];
  mode: ScopeMode;
  /** «Copilot» or «Copilot · Brainstorm». */
  modeName: string;
  title: string;
  summary: string;
  capabilities: ScopeHelpCapability[];
  /** The examples of the capabilities that are on, in the author's words. */
  examples: string[];
  /** The lines of «It reads». */
  context: string[];
}

export function scopeHelp(scope: ScopeDefinition, t: Translate, availability: ScopeAvailability): ScopeHelp {
  const capabilities = capabilitiesOf(scope).map((capability): ScopeHelpCapability => {
    const status = capabilityStatus(scope, capability, availability);
    return { id: capability.id, kind: capability.kind, text: t(capability.text), on: status.on, ...(status.reason ? { reason: status.reason } : {}), ...(capability.example ? { example: t(capability.example) } : {}) };
  });
  return {
    scope: scope.id,
    mode: scope.mode,
    modeName: t(`copilotScopes.mode.${scope.mode}`),
    title: t(scope.title),
    summary: t(scope.summary),
    capabilities,
    examples: capabilities.filter((capability) => capability.on && capability.example).map((capability) => capability.example!),
    context: scope.context.map((key) => t(key)),
  };
}

const ICONS: Record<CapabilityKind, string> = { explain: "💬", read: "🔎", propose: "✏️", run: "▶️", navigate: "↗" };
const OFF_KEYS: Record<CapabilityOff, string> = { "no-book": "copilotScopes.help.off.noBook", "tools-off": "copilotScopes.help.off.tools", "page-edits-off": "copilotScopes.help.off.pageEdits" };

/**
 * «What can I do here?» as a chat message (markdown): the scope's title and summary, one line per capability (what it does, and that the author reviews or
 * confirms where it changes something or spends), the examples, and `everywhere` (the catalogue's line) last. Pure: it calls no model.
 */
export function capabilitiesAnswer(scope: ScopeDefinition, t: Translate, availability: ScopeAvailability, everywhere = ""): string {
  const help = scopeHelp(scope, t, availability);
  const lines = help.capabilities.map((capability) => {
    const label = t(`copilotScopes.help.kind.${capability.kind}`);
    if (!capability.on) return `- ${ICONS[capability.kind]} ~~${capability.text}~~ _(${t(OFF_KEYS[capability.reason ?? "tools-off"])})_`;
    const note = capability.kind === "propose" || capability.kind === "run" ? ` _(${t(`copilotScopes.help.note.${capability.kind}`)})_` : "";
    return `- ${ICONS[capability.kind]} **${label}** — ${capability.text}${note}`;
  });
  return [
    t("copilotScopes.help.heading", { mode: help.modeName, page: help.title }),
    help.summary,
    lines.join("\n"),
    help.examples.length ? `${t("copilotScopes.help.try")}: ${help.examples.map((example) => `«${example}»`).join(" · ")}` : "",
    everywhere,
  ].filter(Boolean).join("\n\n");
}

/** The short paragraph about the page that every request carries: its name and what the Copilot is there (what it can do is in its tools, in the ⓘ and in «what can I do?»). */
export function scopeBrief(scope: ScopeDefinition, t: Translate): string {
  return `THE PAGE. The author is on «${t(scope.title)}» (${t(`copilotScopes.mode.${scope.mode}`)}): ${t(scope.summary)}`;
}

/** What the model is told of the scope, in its instructions (it answers «can you create a squad?» truthfully): `t` speaks English. */
export function scopeInstruction(scope: ScopeDefinition, t: Translate): string {
  const caps = capabilitiesOf(scope).map((capability) => `- ${t(capability.text)}${capability.tools.length ? ` (${capability.tools.join(", ")})` : ""}`);
  return [
    `THE SCOPE. The author is on the page «${t(scope.title)}» (${t(`copilotScopes.mode.${scope.mode}`)}): ${t(scope.summary)}`,
    `What you offer here, in the author's terms:\n${caps.join("\n")}`,
  ].join("\n");
}

/** The tools a scope offers: its pack's first, then the catalogue (`"all"` or an explicit list). */
export function toolsOfScope(scope: ScopeDefinition): { pack: PageId | null; catalogue: "all" | readonly string[]; named: readonly string[] } {
  const named = [...new Set(capabilitiesOf(scope).flatMap((capability) => capability.tools))];
  return { pack: scope.pack, catalogue: scope.catalogue, named };
}
