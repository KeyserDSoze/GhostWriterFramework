import type { AuditorContentType, AuditorProfile, AuditorScope } from "./auditors.js";

/**
 * The auditors of one run: the standalone Audit, or a step of an editorial loop. Applicability comes first (the scope, the content type, the genre), then
 * the mode (where an auditor runs when none is named), then the sentinel wildcards already in the room (an auditor and a sentinel never do the same job
 * twice), then the budget of calls: a micro-fix never costs twenty calls. Every auditor that is left out says why.
 */

export type AuditorRunMode = "standalone" | "loop";

/** Why an auditor is not run: off, a file with warnings, not for this text, not asked in this mode, its job done by a sentinel, over the budget, unknown. */
export type AuditorSkipReason = "disabled" | "invalid" | "not_applicable" | "not_in_mode" | "covered" | "budget" | "unknown";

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
  /** The slugs of the sentinel wildcards already selected in the loop. */
  coveredWildcards?: readonly string[];
  /** Keep the auditors and drop the sentinels whose job they do (the default is the other way round). */
  preferAuditors?: boolean;
}

/** The auditors to call, in order, and every one left out with its reason. */
export interface AuditorSelection {
  selected: AuditorProfile[];
  skipped: Array<{ id: string; reason: AuditorSkipReason; detail?: string }>;
  /** With `preferAuditors`: the sentinels the caller drops, each with the auditor that does its job (only auditors that run). */
  droppedWildcards: Array<{ slug: string; by: string }>;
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
 * this mode (unless asked by name) and ones whose job a sentinel of the room already does are skipped with their reason; what exceeds the budget is
 * skipped as `budget`.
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

  const covered = new Set((input.coveredWildcards ?? []).map((slug) => slug.trim()).filter(Boolean));
  const proposedDrops: AuditorSelection["droppedWildcards"] = [];
  const kept: AuditorProfile[] = [];
  for (const profile of eligible) {
    const overlap = (profile.covers ?? []).filter((slug) => covered.has(slug));
    if (!overlap.length) kept.push(profile);
    else if (input.preferAuditors) {
      kept.push(profile);
      for (const slug of overlap) proposedDrops.push({ slug, by: profile.id });
    } else {
      skipped.push({ id: profile.id, reason: "covered", detail: overlap.join(", ") });
    }
  }

  const ordered = explicit ? kept : [...kept].sort((left, right) => Number(right.blocking) - Number(left.blocking) || left.order - right.order || left.id.localeCompare(right.id));
  const requested = input.maxCalls ?? (input.mode === "loop" ? AUDITOR_LOOP_MAX_CALLS : AUDITOR_MAX_CALLS);
  const cap = Math.max(0, Math.min(AUDITOR_MAX_CALLS, Number.isFinite(requested) ? Math.floor(requested) : AUDITOR_MAX_CALLS));
  const selected = ordered.slice(0, cap);
  for (const profile of ordered.slice(cap)) skipped.push({ id: profile.id, reason: "budget" });
  const running = new Set(selected.map((profile) => profile.id));
  const droppedWildcards: AuditorSelection["droppedWildcards"] = [];
  for (const drop of proposedDrops) if (running.has(drop.by) && !droppedWildcards.some((entry) => entry.slug === drop.slug)) droppedWildcards.push(drop);
  return { selected, skipped, droppedWildcards };
}
