import {
  AUDITOR_MAX_CALLS,
  EDITORIAL_EVALUATION_AUDITOR_ID,
  builtinAuditors,
  selectAuditors,
  type AuditorProfile,
  type AuditorScope,
  type AuditorSelection,
} from "narrarium-engine";

/**
 * The auditors of a standalone Audit, as the site offers them: the engine selects (`selectAuditors`), the site only says which part of the book the Audit
 * is about and what it reads (prose). The «Editorial evaluation» auditor — the book's evaluation style — is the complete-coverage audit of the site: when
 * it is chosen, the chunked audit runs as its call, and it is never asked a second time on its own.
 */

/** The parts of the book the Audit of the site is about. */
export type AuditTargetScope = "book" | "chapter" | "paragraph";

/** What the auditors read in the standalone Audit. */
export const AUDIT_CONTENT_TYPE = "prose" as const;

/** The scope of the engine for the target of the Audit: a paragraph of the site is a scene file, a scene of the engine. */
export function auditorScopeOf(scope: AuditTargetScope): AuditorScope {
  return scope === "paragraph" ? "scene" : scope;
}

/** Whether an auditor is the «Editorial evaluation» one: the built-in one, or the book's evaluation style in its place. */
export function isEditorialAuditor(profile: Pick<AuditorProfile, "id" | "evaluationStyle">): boolean {
  return profile.id === EDITORIAL_EVALUATION_AUDITOR_ID || Boolean(profile.evaluationStyle);
}

/** Whether an auditor applies to the target of the Audit: its scope, and prose. */
function appliesHere(profile: AuditorProfile, scope: AuditTargetScope): boolean {
  return profile.scopes.includes(auditorScopeOf(scope)) && profile.contentTypes.includes(AUDIT_CONTENT_TYPE);
}

/**
 * The «Editorial evaluation» runs as the complete-coverage audit, which does not read the evaluation style: the problems of the style's file (the
 * auditor's warnings, which make the engine leave it out) do not stop it. Turned off by the author, it does not run.
 */
function runnableEditorial(auditors: readonly AuditorProfile[], scope: AuditTargetScope): AuditorProfile | undefined {
  return auditors.find((profile) => isEditorialAuditor(profile) && profile.enabled && appliesHere(profile, scope));
}

/** The auditors in their order in the catalog. */
function inCatalogOrder(auditors: readonly AuditorProfile[], chosen: readonly AuditorProfile[]): AuditorProfile[] {
  const order = new Map(auditors.map((profile, index) => [profile.id, index]));
  return [...chosen].sort((left, right) => (order.get(left.id) ?? 0) - (order.get(right.id) ?? 0));
}

/** What the engine would call for the target when no auditor is named: the ones on, without problems, that apply and run in the Audit. */
export function defaultAuditSelection(auditors: readonly AuditorProfile[], scope: AuditTargetScope): AuditorSelection {
  const selection = selectAuditors(auditors, { scope: auditorScopeOf(scope), contentType: AUDIT_CONTENT_TYPE, mode: "standalone" });
  const editorial = runnableEditorial(auditors, scope);
  if (!editorial || !editorial.activation.standalone || selection.selected.includes(editorial)) return selection;
  return { ...selection, selected: inCatalogOrder(auditors, [...selection.selected, editorial]), skipped: selection.skipped.filter((entry) => entry.id !== editorial.id) };
}

/** The auditors the author may choose for the target: on, without problems, for its scope and for prose (whether or not they run by themselves). */
export function offeredAuditors(auditors: readonly AuditorProfile[], scope: AuditTargetScope): AuditorProfile[] {
  const editorial = runnableEditorial(auditors, scope);
  return auditors.filter((profile) => profile === editorial || (profile.enabled && !profile.warnings?.length && appliesHere(profile, scope)));
}

/** The auditors a run calls for the ids the author chose, in their order (the engine checks them again: off, with problems, not applicable, over the limit). */
export function chosenAuditors(auditors: readonly AuditorProfile[], scope: AuditTargetScope, ids: readonly string[]): AuditorSelection {
  if (!ids.length) return { selected: [], skipped: [], droppedWildcards: [] };
  const editorial = runnableEditorial(auditors, scope);
  const withEditorial = Boolean(editorial && ids.includes(editorial.id));
  const order = new Map(auditors.map((profile, index) => [profile.id, index]));
  const explicitIds = ids.filter((id) => id !== editorial?.id).sort((left, right) => (order.get(left) ?? auditors.length) - (order.get(right) ?? auditors.length));
  const selection: AuditorSelection = explicitIds.length
    ? selectAuditors(auditors, { scope: auditorScopeOf(scope), contentType: AUDIT_CONTENT_TYPE, mode: "standalone", explicitIds, maxCalls: AUDITOR_MAX_CALLS })
    : { selected: [], skipped: [], droppedWildcards: [] };
  return withEditorial ? { ...selection, selected: inCatalogOrder(auditors, [...selection.selected, editorial!]) } : selection;
}

/** The calls the chosen auditors make: one per chunk of the text for each of them, the «Editorial evaluation» aside (it is the complete-coverage audit). */
export function auditorCallCount(chosen: readonly AuditorProfile[], chunkCount: number): number {
  return chosen.filter((profile) => !isEditorialAuditor(profile)).length * Math.max(chunkCount, 0);
}

/** Where an auditor of the book comes from, as the page says it. */
export type AuditorOrigin = "builtin" | "changed" | "custom" | "evaluation-style";

export function auditorOrigin(profile: Pick<AuditorProfile, "source" | "builtin" | "evaluationStyle">): AuditorOrigin {
  if (profile.source === "evaluation-style" || profile.evaluationStyle) return "evaluation-style";
  if (!profile.builtin) return "custom";
  return profile.source === "book" || profile.source === "account" ? "changed" : "builtin";
}

/** The name an auditor is shown with: the book's evaluation style is the «Editorial evaluation» auditor, whatever the title of the style. */
export function auditorDisplayName(profile: Pick<AuditorProfile, "name" | "evaluationStyle">, language?: string): string {
  if (!profile.evaluationStyle) return profile.name;
  return builtinAuditors(language).find((entry) => entry.id === EDITORIAL_EVALUATION_AUDITOR_ID)?.name ?? profile.name;
}
