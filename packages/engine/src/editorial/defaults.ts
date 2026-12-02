import type { BookStore } from "../book/store.js";
import { auditorPlannerContext, editorialAuditors, loadBookAuditors } from "./auditors.js";
import type { EditorialMaterial } from "./material.js";
import type { EditorialPlannerContext } from "./planner.js";
import type { EditorialAuditor } from "./steps.js";
import type { EditorialRunState } from "./types.js";

/**
 * What a run gets when its host lends nothing else: the book's auditors (built-in, account, book, evaluation style) and the sentinels they cover,
 * and the participants that cannot be called with the reason. Read from the book each phase (an auditor the author changes mid-run is the new one).
 */
export async function editorialDefaults(store: BookStore, state: EditorialRunState, material: EditorialMaterial, wanted: { auditors: boolean; plannerContext: boolean }): Promise<{ auditors?: ReadonlyMap<string, EditorialAuditor>; plannerContext?: EditorialPlannerContext }> {
  if (!state.config.participants.auditors.length || (!wanted.auditors && !wanted.plannerContext)) return {};
  const profiles = await loadBookAuditors(store, material.language);
  const auditors = editorialAuditors(profiles, state, material);
  const unavailable = new Map<string, string>();
  for (const id of state.config.participants.auditors) {
    if (!auditors.has(id)) unavailable.set(`auditor:${id}`, `The auditor «${id}» is missing, disabled, has warnings or does not apply to this content.`);
  }
  const covered = auditorPlannerContext(profiles, state);
  return {
    ...(wanted.auditors ? { auditors } : {}),
    ...(wanted.plannerContext ? { plannerContext: { ...covered, ...(unavailable.size ? { unavailable } : {}) } } : {}),
  };
}
