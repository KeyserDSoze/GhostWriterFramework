import type { BookStore } from "../book/store.js";
import { editorialPreset, editorialPresetWorkflow } from "../editorial/presets.js";
import type { EditorialProfileSnapshot, EditorialRunConfig } from "../editorial/types.js";
import { parseTeamProfileId, resolveTeamRef, type TeamFamily } from "./families.js";
import { loadTeamProfiles } from "./migration.js";
import { findTeamProfile, isBuiltinTeamId, parseTeamProfile, serializeTeamProfile, teamProfileFingerprint, teamProfileUnavailability, type TeamProfile } from "./profiles.js";

/**
 * The voices of the team as an editorial run sees them: which profile a participant names (an id of either kind, or a slug of its family), why one cannot
 * take part (A42: missing, off, a file with problems, not for this workflow — said, never called), and the snapshot a run records of the profiles it
 * uses (§3, B36).
 */

/** The family of a role of a run, when it is one of the two. */
function familyOfRole(role: string): TeamFamily | undefined {
  return role === "provocateur" || role === "guardian" ? role : undefined;
}

/** The profile a participant of a family names: its id (an old one too, D10), or a slug of the family. */
export function teamParticipantProfile(team: readonly TeamProfile[], family: TeamFamily, participant: string): TeamProfile | undefined {
  const resolved = participant.includes(":") ? resolveTeamRef(participant, family) : null;
  return findTeamProfile(team, resolved?.id ?? participant, family) ?? (resolved?.legacy ? findTeamProfile(team, participant, family) : undefined);
}

const FAMILY_NAMES: Readonly<Record<TeamFamily, string>> = { provocateur: "Provocateur", guardian: "Guardian" };

/**
 * The voices of a run that cannot take part, keyed as the planner reads them (`provocateur:<participant>`, `guardian:<participant>`), with the reason in
 * words: a profile that is not there, one turned off, one whose file has problems, one that does not take part in the run's workflow.
 */
export function teamUnavailable(team: readonly TeamProfile[], config: Pick<EditorialRunConfig, "participants" | "preset">): Map<string, string> {
  const workflow = editorialPresetWorkflow(editorialPreset(config.preset));
  const unavailable = new Map<string, string>();
  for (const [family, list] of [["provocateur", config.participants.provocateurs], ["guardian", config.participants.guardians]] as const) {
    for (const participant of list ?? []) {
      const profile = teamParticipantProfile(team, family, participant);
      if (!profile) {
        unavailable.set(`${family}:${participant}`, `There is no ${FAMILY_NAMES[family]} «${participant}» in this book.`);
        continue;
      }
      const why = teamProfileUnavailability(profile, workflow);
      if (why) unavailable.set(`${family}:${participant}`, why.reason);
    }
  }
  return unavailable;
}

/**
 * What a run records of the profiles of its voices when it is created: for each participant its id, slug, version and hash, where it was read from, and —
 * for one of the author's account — its text, so that the run uses it wherever it is driven (the personal server has no account data). A participant
 * with no profile is not recorded (the run says why it skips it).
 */
export async function teamProfileSnapshots(store: BookStore, config: Pick<EditorialRunConfig, "participants" | "language">, input: { account?: readonly TeamProfile[]; paths?: Iterable<string> } = {}): Promise<EditorialProfileSnapshot[]> {
  const wanted = [...config.participants.provocateurs.map((participant) => ["provocateur", participant] as const), ...config.participants.guardians.map((participant) => ["guardian", participant] as const)];
  if (!wanted.length) return [];
  const { team } = await loadTeamProfiles(store, { language: config.language, ...(input.account ? { account: input.account } : {}), ...(input.paths ? { paths: input.paths } : {}) });
  const snapshots: EditorialProfileSnapshot[] = [];
  for (const [family, participant] of wanted) {
    const profile = teamParticipantProfile(team, family, participant);
    if (!profile || snapshots.some((entry) => entry.id === profile.id)) continue;
    const fingerprint = await teamProfileFingerprint(profile);
    const own = profile.source === "account" ? input.account?.find((entry) => entry.id === profile.id) : undefined;
    snapshots.push({
      id: profile.id,
      slug: profile.slug,
      role: family,
      version: fingerprint.version,
      hash: fingerprint.hash,
      source: profile.source ?? "builtin",
      ...(own ? { text: serializeTeamProfile(own, isBuiltinTeamId(own.id) && own.fields ? { only: own.fields } : {}) } : {}),
    });
  }
  return snapshots;
}

/** Whether a role of a run is a voice of the team. */
export function isTeamStepRole(role: string): role is TeamFamily {
  return familyOfRole(role) !== undefined;
}

/**
 * Profiles a run or an autopilot recorded with their text (the author's account ones, B36), read back as the account layer: each with the id it was
 * recorded with. An entry that is not of a family, or has no text, is left out.
 */
export function recordedTeamProfiles(entries: ReadonlyArray<{ id: string; slug?: string; text?: string }> | undefined): TeamProfile[] {
  const read: TeamProfile[] = [];
  for (const entry of entries ?? []) {
    const parsed = parseTeamProfileId(entry.id);
    if (!parsed || !entry.text?.trim()) continue;
    const profile = parseTeamProfile(parsed.family, entry.slug || parsed.key, entry.text, `account:${entry.id}`);
    const recorded: TeamProfile = { ...profile, id: entry.id, source: "account" };
    delete recorded.path;
    read.push(recorded);
  }
  return read;
}
