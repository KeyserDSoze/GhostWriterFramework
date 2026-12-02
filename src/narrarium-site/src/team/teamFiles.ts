import {
  accountTeamProfiles, legacyTeamFilePaths, loadTeamProfiles, mergeTeamProfiles, migrateAccountTeam, migrateTeamProfiles, parseTeamProfile, parseWildcard,
  pendingAccountTeamMigrations, serializeTeamProfile, teamDirectory, teamProfilePath, teamProfilesFromLegacy,
  type TeamAccountSettings, type TeamFamily, type TeamMigrationPlan, type TeamProfile,
} from "narrarium-engine";
import { slugifyAny } from "@/narrarium/canon";
import { captureImmediateMutation, commitImmediateMutation, commitImmediateMutations } from "@/assistant/immediateMutation";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import type { AppSettings, BookEntry } from "@/types/settings";
import { removeAccountTeamEntry, upsertAccountTeamEntry } from "@/team/accountTeam";
import type { WildcardAccountSettings } from "@/wildcards/accountWildcards";

/**
 * The Provocateurs and the Guardians of a book as the web app reads and writes them: the book's files (`provocateurs/<slug>.md`, `guardians/<slug>.md`, and
 * its old `wildcards/<slug>.md` until they are moved), the author's account ones (`settings.team`, and the old `settings.wildcards` until they are moved)
 * and the built-in ones, read and merged by the engine (`loadTeamProfiles`: built-in, then account, then book) — the same team an editorial run, the
 * autopilot and a consultation of the book use (B36). The files are the engine's format; what a file has that this version does not know is kept.
 */

/** The largest profile file that is imported. */
export const MAX_TEAM_IMPORT_BYTES = 64 * 1024;

export type TeamSettings = Pick<AppSettings, "team" | "wildcards">;

export interface TeamLayers {
  /** Every profile in force for the book (the old ones not moved yet included), merged; without a book, the account's over the built-in ones. */
  team: TeamProfile[];
  /** The book's own profiles, read. */
  book: TeamProfile[];
  /** The account's, read. */
  account: TeamProfile[];
  /** Old files of the book never used, because their copy is in the new folders: named so that the author can remove them. */
  leftovers: string[];
  /** Old files of the book still to move. */
  pendingBook: number;
  /** Old profiles of the account still to move. */
  pendingAccount: number;
}

/** The account's profiles in force (`settings.team`, and the old entries not moved yet, read as they are). */
export function accountTeamOf(settings: TeamSettings): TeamProfile[] {
  return accountTeamProfiles({ team: settings.team, legacy: settings.wildcards });
}

/** The team of a book (or, without a book, of the account), as every host reads it. */
export async function loadTeamLayers(input: { settings: TeamSettings; language?: string; book?: BookEntry | null; branch?: string }): Promise<TeamLayers> {
  const account = accountTeamOf(input.settings);
  const pendingAccount = pendingAccountTeamMigrations(input.settings.wildcards);
  if (!input.book) return { team: mergeTeamProfiles(input.language, { account }), book: [], account, leftovers: [], pendingBook: 0, pendingAccount };
  const store = createBrowserBookStore(input.book, input.branch ?? "");
  const paths = (await store.list()).map((entry) => entry.path);
  const read = await loadTeamProfiles(store, { ...(input.language ? { language: input.language } : {}), account, paths });
  const leftovers = new Set(read.leftovers);
  return { team: read.team, book: read.book, account, leftovers: read.leftovers, pendingBook: legacyTeamFilePaths(paths).filter((path) => !leftovers.has(path)).length, pendingAccount };
}

/** Whether a profile is still read from the old container: it is changed once it is moved (the page offers the move). */
export function isLegacyTeamProfile(profile: Pick<TeamProfile, "path" | "source" | "legacyId">, settings: TeamSettings): boolean {
  if (profile.source === "book") return Boolean(profile.path?.startsWith("wildcards/"));
  if (profile.source !== "account" || !profile.legacyId) return false;
  const moved = new Set([...(settings.team?.provocateurs?.entries ?? []), ...(settings.team?.guardians?.entries ?? [])].map((entry) => entry?.id));
  return !moved.has((profile as TeamProfile).id) && (settings.wildcards?.entries ?? []).some((entry) => entry?.id === profile.legacyId && !(entry as { migratedTo?: string }).migratedTo);
}

/** The slug of a profile's file: its own when it is a file name, else made from its name. */
export function teamProfileSlug(profile: Pick<TeamProfile, "slug" | "name" | "family">): string {
  return teamProfilePath(profile).slice(teamDirectory(profile.family).length + 1, -3);
}

/** Write a profile into the book (its file in its family's folder, created or rewritten): the keys of the file this version does not know are kept. */
export async function saveBookTeamProfile(input: { token: string; book: BookEntry; branch: string; profile: TeamProfile; signal?: AbortSignal }): Promise<string> {
  const slug = teamProfileSlug(input.profile);
  const path = `${teamDirectory(input.profile.family)}/${slug}.md`;
  const snapshot = await captureImmediateMutation({ token: input.token, book: input.book, branch: input.branch, path, ...(input.signal ? { signal: input.signal } : {}) });
  const existing = snapshot.content ? parseTeamProfile(input.profile.family, slug, snapshot.content, path) : null;
  const content = serializeTeamProfile({ ...input.profile, slug, extra: { ...(existing?.extra ?? {}), ...(input.profile.extra ?? {}) } });
  await commitImmediateMutation({ token: input.token, book: input.book, branch: input.branch, snapshot, content, message: `${snapshot.content ? "Update" : "Add"} ${input.profile.family} ${input.profile.name || slug}` });
  return path;
}

/** Remove a profile's file from the book: a built-in one goes back to what the account or Narrarium says, one of the author's own is gone. */
export async function deleteBookTeamProfile(input: { token: string; book: BookEntry; branch: string; profile: Pick<TeamProfile, "path" | "slug" | "name" | "family"> }): Promise<boolean> {
  const folder = `${teamDirectory(input.profile.family)}/`;
  const path = input.profile.path?.startsWith(folder) ? input.profile.path : `${folder}${input.profile.slug}.md`;
  const snapshot = await captureImmediateMutation({ token: input.token, book: input.book, branch: input.branch, path });
  if (!snapshot.content) return false;
  await commitImmediateMutations({ token: input.token, book: input.book, branch: input.branch, snapshots: [{ snapshot, content: null }], message: `Remove ${input.profile.family} ${input.profile.name || input.profile.slug}` });
  return true;
}

/** The account's team with one profile written in (its text is the file a book would have). */
export function withAccountTeamProfile(settings: TeamSettings, profile: TeamProfile, now = new Date()): TeamAccountSettings {
  const slug = teamProfileSlug(profile);
  return upsertAccountTeamEntry(settings.team, profile.family, { id: profile.id, slug, text: serializeTeamProfile({ ...profile, slug }), ...(profile.legacyId ? { legacyId: profile.legacyId } : {}) }, now);
}

/** The account's team with one profile removed (a tombstone, so that another copy does not bring it back). */
export function withoutAccountTeamProfile(settings: TeamSettings, profile: Pick<TeamProfile, "id" | "slug" | "family" | "legacyId">, now = new Date()): TeamAccountSettings {
  return removeAccountTeamEntry(settings.team, profile.family, { id: profile.id, slug: profile.slug, ...(profile.legacyId ? { legacyId: profile.legacyId } : {}) }, now);
}

/** The file a profile is exported as (`<slug>.provocateur.md`, `<slug>.guardian.md`), and its name. */
export function exportedTeamProfile(profile: TeamProfile): { name: string; text: string } {
  const slug = teamProfileSlug(profile);
  return { name: `${slug}.${profile.family}.md`, text: serializeTeamProfile({ ...profile, slug }) };
}

/** The family a file says it is of: its `type`, or the suffix of its name (`.provocateur.md`, `.guardian.md`); `legacy` for an old voice's file. */
function familyOfFile(fileName: string, text: string): TeamFamily | "legacy" | undefined {
  const type = /^---[\s\S]*?^type:\s*["']?(provocateur|guardian|wildcard)["']?\s*$/m.exec(text)?.[1];
  if (type === "wildcard" || /\.wildcard\.md$/i.test(fileName)) return "legacy";
  if (type === "provocateur" || type === "guardian") return type;
  return /\.(provocateur|guardian)\.md$/i.exec(fileName)?.[1]?.toLowerCase() as TeamFamily | undefined;
}

/**
 * A profile from a file the author imports into a family: its slug from the file's name (`hacker.provocateur.md`, `hacker.md`), else from its name. An old
 * voice's file (`*.wildcard.md`) is read by its group. A file of the other family, too large, or not text, is refused with a reason; what cannot be read
 * in it is the profile's warnings, as for a book's file.
 */
export function importedTeamProfile(family: TeamFamily, fileName: string, text: string): TeamProfile {
  if (new TextEncoder().encode(text).byteLength > MAX_TEAM_IMPORT_BYTES) throw new Error(`«${fileName}» is larger than ${MAX_TEAM_IMPORT_BYTES / 1024} KB.`);
  if (/\u0000/.test(text)) throw new Error(`«${fileName}» is not a text file.`);
  const base = fileName.replace(/\.(?:provocateur\.|guardian\.|wildcard\.)?md$/i, "").replace(/\.txt$/i, "");
  const fromName = slugifyAny(base, family, true);
  const of = familyOfFile(fileName, text);
  let profile: TeamProfile | undefined;
  if (of === "legacy") {
    const read = teamProfilesFromLegacy(parseWildcard(fromName, text, fileName)).profiles;
    profile = read.find((entry) => entry.family === family && entry.enabled) ?? read.find((entry) => entry.family === family);
    if (!profile) throw new Error(`«${fileName}» is a ${family === "provocateur" ? "Guardian" : "Provocateur"}: import it on that page.`);
  } else {
    if (of && of !== family) throw new Error(`«${fileName}» is a ${of === "guardian" ? "Guardian" : "Provocateur"}: import it on that page.`);
    profile = parseTeamProfile(family, fromName, text, fileName);
  }
  const slug = fromName === family && profile.name ? slugifyAny(profile.name, family, true) : fromName;
  return { ...profile, slug, path: undefined, source: undefined, warnings: profile.warnings ?? [] };
}

/** What moving the old profiles would do now: the book's files, the account's entries and the settings (see `migrateTeamSettings`). */
export interface TeamMigrationResult {
  book: (TeamMigrationPlan & { committed: boolean }) | null;
  /** The account's team and the old entries, when they changed (the caller saves them). */
  account: { team: TeamAccountSettings; wildcards: WildcardAccountSettings; migrated: number } | null;
}

/**
 * Moves the old profiles: the book's files in one commit (the engine's `migrateTeamProfiles`: a file that cannot be read stays, and is said), and the
 * account's entries into `settings.team`, the old ones left as tombstones (the caller saves the settings). Idempotent: a second run moves nothing.
 */
export async function migrateTeam(input: { settings: TeamSettings; book?: BookEntry | null; branch?: string; now?: Date }): Promise<TeamMigrationResult> {
  const book = input.book ? await migrateTeamProfiles(createBrowserBookStore(input.book, input.branch ?? "")) : null;
  const account = migrateAccountTeam({ ...(input.settings.wildcards ? { legacy: input.settings.wildcards } : {}), ...(input.settings.team ? { team: input.settings.team } : {}), now: input.now ?? new Date() });
  return { book, account: account.changed ? { team: account.team, wildcards: (account.legacy ?? {}) as WildcardAccountSettings, migrated: account.migrated } : null };
}
