import type { AuditorContentType, AuditorProfile, AuditorScope } from "./auditors.js";

/**
 * The auditors of one run: the standalone Audit, or a step of an editorial loop. Applicability comes first (the scope, the content type, the genre), then
 * the mode (where an auditor runs when none is named), then the budget of calls: a micro-fix never costs twenty calls. Every auditor that is left out
 * says why. The Guardians of the editorial team never take an auditor's place, nor an auditor a Guardian's (B37): they are not selected here.
 */

export type AuditorRunMode = "standalone" | "loop";

/** Why an auditor is not run: off, a file with warnings, not for this text, not asked in this mode, over the budget, unknown. */
export type AuditorSkipReason = "disabled" | "invalid" | "not_applicable" | "not_in_mode" | "budget" | "unknown";

/** The most calls of auditors a loop makes for one text when the caller does not say, and the most any run makes. */
export const AUDITOR_LOOP_MAX_CALLS = 6;
export const AUDITOR_MAX_CALLS = 40;

/** What a run is about and how far it may go: the scope and content type of the text, the mode, and the limits. */
export interface AuditorSelectionInput {
  scope: AuditorScope;
  contentType: AuditorContentType;
  mode: AuditorRunMode;
  /** The genre of the book: an auditor for some genres only runs for them (any auditor runs when the genre is unknown). */
  genre?: string;
  /** The auditors asked by name (id or slug), in this order; they run in either mode. Without them every applicable auditor is a candidate. */
  explicitIds?: readonly string[];
  /** The most auditors called; `AUDITOR_LOOP_MAX_CALLS` in a loop, `AUDITOR_MAX_CALLS` otherwise. */
  maxCalls?: number;
}

/** The auditors to call, in order, and every one left out with its reason. */
export interface AuditorSelection {
  selected: AuditorProfile[];
  skipped: Array<{ id: string; reason: AuditorSkipReason; detail?: string }>;
}

const normalizedGenre = (genre: string) => genre.trim().toLowerCase();

function applicable(profile: AuditorProfile, input: AuditorSelectionInput): boolean {
  if (!profile.scopes.includes(input.scope) || !profile.contentTypes.includes(input.contentType)) return false;
  const genres = (profile.genres ?? []).map(normalizedGenre).filter(Boolean);
  const genre = input.genre ? normalizedGenre(input.genre) : "";
  return !genres.length || !genre || genres.includes(genre);
}

/**
 * The auditors to call for a text, in the order to call them: the ones asked by name in their order, else by priority (an auditor a policy makes blocking
 * first, then by `order`). Disabled ones, ones with warnings, ones that do not apply to the scope, the content type or the genre, ones that do not run in
 * this mode (unless asked by name) are skipped with their reason; what exceeds the budget is skipped as `budget`.
 */
export function selectAuditors(profiles: readonly AuditorProfile[], input: AuditorSelectionInput): AuditorSelection {
  const skipped: AuditorSelection["skipped"] = [];
  const explicit = input.explicitIds?.length ? [...new Set(input.explicitIds)] : null;
  let candidates: AuditorProfile[];
  if (explicit) {
    candidates = [];
    for (const wanted of explicit) {
      const profile = profiles.find((entry) => entry.id === wanted) ?? profiles.find((entry) => entry.slug === wanted);
      if (!profile) skipped.push({ id: wanted, reason: "unknown" });
      else if (!candidates.includes(profile)) candidates.push(profile);
    }
  } else {
    candidates = [...profiles];
  }

  const eligible: AuditorProfile[] = [];
  for (const profile of candidates) {
    if (!profile.enabled) skipped.push({ id: profile.id, reason: "disabled" });
    else if (profile.warnings?.length) skipped.push({ id: profile.id, reason: "invalid", detail: profile.warnings[0] });
    else if (!applicable(profile, input)) skipped.push({ id: profile.id, reason: "not_applicable" });
    else if (!explicit && !profile.activation[input.mode]) skipped.push({ id: profile.id, reason: "not_in_mode" });
    else eligible.push(profile);
  }

  const kept = eligible;

  const ordered = explicit ? kept : [...kept].sort((left, right) => Number(right.blocking) - Number(left.blocking) || left.order - right.order || left.id.localeCompare(right.id));
  const requested = input.maxCalls ?? (input.mode === "loop" ? AUDITOR_LOOP_MAX_CALLS : AUDITOR_MAX_CALLS);
  const cap = Math.max(0, Math.min(AUDITOR_MAX_CALLS, Number.isFinite(requested) ? Math.floor(requested) : AUDITOR_MAX_CALLS));
  const selected = ordered.slice(0, cap);
  for (const profile of ordered.slice(cap)) skipped.push({ id: profile.id, reason: "budget" });
  return { selected, skipped };
}
