import type { AppRouteContext } from "@/assistant/context";
import { appScopes } from "./defs/app.ts";
import { assetsScopes } from "./defs/assets.ts";
import { auditorsScopes } from "./defs/auditors.ts";
import { autopilotScopes } from "./defs/autopilot.ts";
import { brainstormerScopes } from "./defs/brainstormer.ts";
import { canonScopes } from "./defs/canon.ts";
import { chapterScopes } from "./defs/chapter.ts";
import { directorScopes } from "./defs/director.ts";
import { environmentScopes } from "./defs/environments.ts";
import { evaluationScopes } from "./defs/evaluation.ts";
import { ghostwritersScopes } from "./defs/ghostwriters.ts";
import { overviewScopes } from "./defs/overview.ts";
import { planningScopes } from "./defs/planning.ts";
import { readersScopes } from "./defs/readers.ts";
import { researchScopes } from "./defs/research.ts";
import { researchersScopes } from "./defs/researchers.ts";
import { settingsScopes } from "./defs/settings.ts";
import { squadsScopes } from "./defs/squads.ts";
import { teamScopes } from "./defs/team.ts";
import type { Capability, ScopeDefinition, ScopeId } from "./types.ts";

/** Every scope of the Copilot: the single source of truth of what it is for on each page. A work package edits its own `defs/` file, never this list's order. */
export const SCOPES: readonly ScopeDefinition[] = [
  ...appScopes,
  ...settingsScopes,
  ...overviewScopes,
  ...planningScopes,
  ...environmentScopes,
  ...chapterScopes,
  ...canonScopes,
  ...teamScopes,
  ...squadsScopes,
  ...directorScopes,
  ...brainstormerScopes,
  ...ghostwritersScopes,
  ...researchersScopes,
  ...auditorsScopes,
  ...evaluationScopes,
  ...readersScopes,
  ...assetsScopes,
  ...autopilotScopes,
  ...researchScopes,
];

export function allScopes(): readonly ScopeDefinition[] {
  return SCOPES;
}

export function scopeById(id: ScopeId): ScopeDefinition | undefined {
  return SCOPES.find((scope) => scope.id === id);
}

/** The scope of a route, the only function that maps routes to scopes: the first whose refinement holds, else the one that serves the kind as a whole. */
export function scopeForRoute(route: AppRouteContext): ScopeDefinition | undefined {
  const serving = SCOPES.flatMap((scope) => scope.routes.filter((entry) => entry.kind === route.kind).map((entry) => ({ scope, entry })));
  return (serving.find(({ entry }) => entry.match?.(route)) ?? serving.find(({ entry }) => !entry.match))?.scope;
}

/** The capabilities of a scope: those it inherits (a paragraph has the chapter's) first, then its own. */
export function capabilitiesOf(scope: ScopeDefinition): readonly Capability[] {
  const parent = scope.inherits ? scopeById(scope.inherits) : undefined;
  if (!parent) return scope.capabilities;
  const own = new Set(scope.capabilities.map((capability) => capability.id));
  return [...capabilitiesOf(parent).filter((capability) => !own.has(capability.id)), ...scope.capabilities];
}
