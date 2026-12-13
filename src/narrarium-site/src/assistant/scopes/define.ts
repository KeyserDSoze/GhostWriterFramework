import type { Capability, CapabilityKind, ScopeDefinition, ScopeId, Starter, TextKey } from "./types.ts";

/**
 * The key of a text of a scope, in the `copilotScopes` namespace: `copilotScopes.scopes.<scope>.<part>.<name>`. A name that starts with `core:` is a text shared by
 * many scopes (`copilotScopes.starters.<name>` / `copilotScopes.context.<name>`), kept in the core catalogue.
 */
export function scopeText(scope: ScopeId, ...path: string[]): TextKey {
  return `copilotScopes.scopes.${scope}.${path.join(".")}`;
}

const SHARED = { starter: "starters", ctx: "context" } as const;

function partKey(scope: ScopeId, part: "starter" | "ctx", name: string, leaf?: string): TextKey {
  if (name.startsWith("core:")) return `copilotScopes.${SHARED[part]}.${name.slice(5)}${leaf ? `.${leaf}` : ""}`;
  return scopeText(scope, part, name, ...(leaf ? [leaf] : []));
}

export interface CapabilityInput {
  id: string;
  kind: CapabilityKind;
  tools?: readonly string[];
  /** The capability has an example request (`…ex.<id>`). */
  example?: boolean;
}

export interface ScopeInput extends Omit<ScopeDefinition, "title" | "summary" | "mode" | "pack" | "capabilities" | "starters" | "catalogue" | "context"> {
  mode?: ScopeDefinition["mode"];
  pack?: ScopeDefinition["pack"];
  capabilities: readonly CapabilityInput[];
  /** Starter ids: `<id>` (its label and prompt are the scope's) or `core:<name>` (shared). */
  starters: readonly string[];
  catalogue?: ScopeDefinition["catalogue"];
  /** Names of the lines of «It reads»: `<name>` (the scope's) or `core:<name>` (shared). */
  context?: readonly string[];
}

/** Builds a scope from its structure: every text of it is the key that the scope's i18n group files hold, in EN and IT. */
export function defineScope(input: ScopeInput): ScopeDefinition {
  const { capabilities, starters, context, mode, pack, catalogue, ...rest } = input;
  return {
    ...rest,
    title: scopeText(input.id, "title"),
    summary: scopeText(input.id, "summary"),
    mode: mode ?? "copilot",
    pack: pack ?? null,
    capabilities: capabilities.map((capability): Capability => ({
      id: capability.id,
      kind: capability.kind,
      text: scopeText(input.id, "cap", capability.id),
      tools: capability.tools ?? [],
      ...(capability.example ? { example: scopeText(input.id, "ex", capability.id) } : {}),
    })),
    starters: starters.map((name): Starter => ({ id: name.replace(/^core:/, ""), label: partKey(input.id, "starter", name, "label"), prompt: partKey(input.id, "starter", name, "prompt") })),
    catalogue: catalogue ?? "all",
    context: (context ?? ["core:book"]).map((name) => partKey(input.id, "ctx", name)),
  };
}

/** The three starters every page can have until its work package writes its own. */
export const GENERIC_STARTERS = ["core:whatCanIDo", "core:explain", "core:next"] as const;
