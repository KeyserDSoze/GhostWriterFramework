import type { BookStore } from "../book/store.js";
import { teamUnavailable } from "../team/run.js";
import { editorialAuditorSkips, editorialAuditors, loadBookAuditors } from "./auditors.js";
import type { EditorialMaterial } from "./material.js";
import type { EditorialPlannerContext } from "./planner.js";
import type { EditorialAuditor } from "./steps.js";
import type { EditorialRunState } from "./types.js";

/**
 * What a run gets when its host lends nothing else: the book's auditors (built-in, account, book, every evaluation style) and the participants that
 * cannot be called with the reason — an auditor that is missing, off or not for this content, a voice of the team that is missing, off, has problems
 * in its file or does not take part in the run's workflow (A42). Read from the book each phase (a profile the author changes mid-run is the new one).
 */
export async function editorialDefaults(store: BookStore, state: EditorialRunState, material: EditorialMaterial, wanted: { auditors: boolean; plannerContext: boolean }): Promise<{ auditors?: ReadonlyMap<string, EditorialAuditor>; plannerContext?: EditorialPlannerContext }> {
  if (!wanted.auditors && !wanted.plannerContext) return {};
  const unavailable = wanted.plannerContext ? teamUnavailable(material.team, state.config) : new Map<string, string>();
  let auditors: ReadonlyMap<string, EditorialAuditor> | undefined;
  if (state.config.participants.auditors.length) {
    const profiles = await loadBookAuditors(store, material.language);
    auditors = editorialAuditors(profiles, state, material);
    const reasons = editorialAuditorSkips(profiles, state);
    for (const id of state.config.participants.auditors) {
      if (!auditors.has(id)) unavailable.set(`auditor:${id}`, reasons.get(id) ?? `The auditor «${id}» is missing, disabled, has warnings or does not apply to this content.`);
    }
  }
  return {
    ...(wanted.auditors && auditors ? { auditors } : {}),
    ...(wanted.plannerContext ? { plannerContext: unavailable.size ? { unavailable } : {} } : {}),
  };
}
