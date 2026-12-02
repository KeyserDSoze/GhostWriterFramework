import type { BookFileChange, BookStore } from "../book/store.js";
import { parseWildcard } from "../profiles/wildcards.js";
import { LEGACY_BUILTIN_FAMILIES, TEAM_FAMILIES, teamProfileId, type TeamFamily } from "./families.js";
import { bookTeamLayer, legacyTeamFilePaths, readLegacyTeamFiles, teamProfilesFromLegacy } from "./legacy.js";
import { mergeTeamProfiles, parseTeamFiles, parseTeamProfile, serializeTeamProfile, teamDirectory, teamFilePaths, type TeamLayers, type TeamProfile } from "./profiles.js";

/**
 * The explicit, idempotent migrations of the old voices («Fuori dal coro», D10) to the two families, and the readers that work before and after them:
 *
 * - a book's `wildcards/<slug>.md` become `provocateurs/<slug>.md` or `guardians/<slug>.md` with their id mapped, `legacy_id`, the body and every key
 *   this version does not know kept, in ONE commit that also removes the old files (each with the hash it was read with): never a file deleted
 *   without its content written elsewhere, never a file that cannot be read overwritten (a file with problems is left where it is, and said);
 * - the account's `settings.wildcards` entries become `settings.team` entries of each family, the old ones kept as tombstones marked `migratedTo`, so
 *   that a stale copy of the account data cannot bring them back and a second run changes nothing.
 * Until a book (or an account) is migrated, the readers read both: the result is the same team before and after.
 */

export interface TeamMigrationMove {
  /** The old file. */
  from: string;
  /** The new files written from it (two when an old built-in voice had been moved to the other group). */
  to: string[];
  legacyId: string;
  ids: string[];
}

export interface TeamMigrationPlan {
  /** The changes of the one commit: the new files (they must not exist) and the removal of the old ones (with the hash they were read with). */
  changes: BookFileChange[];
  moved: TeamMigrationMove[];
  /** Old files that are left where they are, with the reason (problems in the file, a new file of the same name that is not its copy). */
  skipped: Array<{ path: string; reason: string }>;
  /** Old files whose copy is already in the new folders (a migration done before): never used, named so that the author can remove them. */
  leftovers: string[];
  /** What the migration had to do, in words. */
  notes: string[];
}

/** The text of a migrated profile: a change of a built-in profile keeps only the fields it really changed; a profile of the author's is written whole. */
function migratedText(profile: TeamProfile): string {
  return serializeTeamProfile(profile, profile.builtin && profile.fields ? { only: profile.fields } : {});
}

/**
 * What the migration of a book's old voices would do, without writing anything: the commit's changes, the files it moves, the ones it leaves and why.
 * A second plan after the commit is empty (idempotent).
 */
export async function planTeamMigration(store: BookStore): Promise<TeamMigrationPlan> {
  const listing = await store.list();
  const paths = listing.map((entry) => entry.path);
  const legacyPaths = legacyTeamFilePaths(paths);
  const plan: TeamMigrationPlan = { changes: [], moved: [], skipped: [], leftovers: [], notes: [] };
  if (!legacyPaths.length) return plan;
  const newPaths = new Set(teamFilePaths(paths));
  const newFiles = (await Promise.all([...newPaths].map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
  const existing = new Map(parseTeamFiles(newFiles).map((profile) => [profile.path!, profile]));
  const taken = new Set(newPaths);
  for (const path of legacyPaths) {
    const file = await store.read(path);
    if (!file) continue;
    const slug = path.slice("wildcards/".length, -3);
    const old = parseWildcard(slug, file.content, path);
    if (old.warnings?.length) {
      plan.skipped.push({ path, reason: `the file has problems and is left as it is (correct it, then migrate again): ${old.warnings.join("; ")}` });
      continue;
    }
    const reading = teamProfilesFromLegacy({ ...old, source: "book" });
    const targets = reading.profiles.map((profile) => ({ profile, path: `${teamDirectory(profile.family)}/${profile.slug}.md` }));
    const copies = targets.filter((target) => existing.get(target.path)?.legacyId === old.id);
    if (copies.length === targets.length) {
      plan.leftovers.push(path);
      continue;
    }
    const clash = targets.find((target) => taken.has(target.path) && existing.get(target.path)?.legacyId !== old.id);
    if (clash) {
      plan.skipped.push({ path, reason: `${clash.path} already exists and is not its copy: the old file is left as it is (rename one of the two, then migrate again)` });
      continue;
    }
    for (const target of targets) {
      if (existing.get(target.path)?.legacyId === old.id) continue;
      const profile: TeamProfile = { ...target.profile };
      delete profile.source;
      delete profile.path;
      delete profile.warnings;
      plan.changes.push({ path: target.path, content: migratedText(profile), expectedHash: null });
      taken.add(target.path);
    }
    plan.changes.push({ path, content: null, expectedHash: file.hash });
    plan.moved.push({ from: path, to: targets.map((target) => target.path), legacyId: old.id, ids: targets.map((target) => target.profile.id) });
    plan.notes.push(...reading.notes.map((note) => `${path}: ${note}`));
  }
  return plan;
}

/**
 * Migrates a book's old voices in one commit (see `planTeamMigration`); a book with nothing to migrate is not touched. Returns the plan, and whether a
 * commit was made. The commit expects every old file as it was read and every new file absent: a book that changed meanwhile is refused as a whole.
 */
export async function migrateTeamProfiles(store: BookStore, options: { message?: string } = {}): Promise<TeamMigrationPlan & { committed: boolean }> {
  const plan = await planTeamMigration(store);
  if (!plan.moved.length) return { ...plan, committed: false };
  await store.commit(plan.changes, options.message ?? `Team: ${plan.moved.length} ${plan.moved.length === 1 ? "voice" : "voices"} moved to the Provocateurs and the Guardians`);
  return { ...plan, committed: true };
}

/**
 * The team of a book as every host reads it, before and after the migration: the built-in profiles, the account's (from the host, or recorded by a
 * run), the saga's, then the book's new folders and its old voices that no new file replaces. `leftovers` are old files never used.
 */
export async function loadTeamProfiles(store: BookStore, input: { language?: string; account?: readonly TeamProfile[]; saga?: readonly TeamProfile[]; paths?: Iterable<string> } = {}): Promise<{ team: TeamProfile[]; book: TeamProfile[]; leftovers: string[]; notes: string[] }> {
  const paths = input.paths ? [...input.paths] : (await store.list()).map((entry) => entry.path);
  const read = async (list: string[]) => {
    if (!list.length) return [];
    if (store.readMany) return store.readMany(list);
    return (await Promise.all(list.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
  };
  const [newFiles, oldFiles] = await Promise.all([read(teamFilePaths(paths)), read(legacyTeamFilePaths(paths))]);
  const files = parseTeamFiles(newFiles).map((profile) => ({ ...profile, source: "book" as const }));
  const legacy = readLegacyTeamFiles(oldFiles);
  const layer = bookTeamLayer({ files, legacy: legacy.profiles });
  const layers: TeamLayers = { ...(input.account ? { account: input.account } : {}), ...(input.saga ? { saga: input.saga } : {}), book: layer.profiles };
  return { team: mergeTeamProfiles(input.language, layers), book: layer.profiles, leftovers: layer.leftovers, notes: legacy.notes };
}

// ─── The account ─────────────────────────────────────────────────────────────

/** One profile of the author's account: the text of its file, as a book keeps one, and when it changed. A deleted one is a tombstone without text. */
export interface TeamAccountEntry {
  id: string;
  slug: string;
  text: string;
  updatedAt: string;
  deletedAt?: string;
  /** The id it had in the old container, when the migration made it. */
  legacyId?: string;
}

export interface TeamAccountFamily {
  entries?: TeamAccountEntry[];
}

/** The author's profiles of the two families (`settings.team`), for every book. Keys this version does not know are kept. */
export interface TeamAccountSettings {
  version?: 1;
  provocateurs?: TeamAccountFamily;
  guardians?: TeamAccountFamily;
}

/** An entry of the old container (`settings.wildcards.entries`); `migratedTo` marks the tombstone the migration left. */
export interface LegacyTeamAccountEntry {
  id: string;
  slug: string;
  text: string;
  updatedAt: string;
  deletedAt?: string;
  migratedTo?: string;
}

export interface LegacyTeamAccountSettings {
  version?: 1;
  entries?: LegacyTeamAccountEntry[];
}

const FAMILY_KEY: Readonly<Record<TeamFamily, "provocateurs" | "guardians">> = { provocateur: "provocateurs", guardian: "guardians" };

/** The key of a family in `settings.team`. */
export function teamAccountKey(family: TeamFamily): "provocateurs" | "guardians" {
  return FAMILY_KEY[family];
}

function usableEntry(entry: unknown): entry is TeamAccountEntry {
  if (!entry || typeof entry !== "object") return false;
  const record = entry as Record<string, unknown>;
  return typeof record.id === "string" && Boolean(record.id) && typeof record.slug === "string" && Boolean(record.slug) && typeof record.text === "string" && typeof record.updatedAt === "string";
}

function timeOf(value: string | undefined): number {
  const time = Date.parse(value ?? "");
  return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY;
}

/** The entries of a family as they are stored, whatever is in them. */
export function storedTeamAccountEntries(settings: TeamAccountSettings | undefined, family: TeamFamily): TeamAccountEntry[] {
  const entries = settings && typeof settings === "object" ? settings[FAMILY_KEY[family]]?.entries : undefined;
  return Array.isArray(entries) ? entries : [];
}

/** The old entries that are still to migrate: in force or deleted, never the tombstones the migration left. */
function pendingLegacyEntries(legacy: LegacyTeamAccountSettings | undefined): LegacyTeamAccountEntry[] {
  const entries = legacy && typeof legacy === "object" && Array.isArray(legacy.entries) ? legacy.entries : [];
  return entries.filter((entry) => usableEntry(entry) && !(entry as LegacyTeamAccountEntry).migratedTo) as LegacyTeamAccountEntry[];
}

/** How many old entries of the account the migration would move (the in-force ones; the deletions are carried too). */
export function pendingAccountTeamMigrations(legacy: LegacyTeamAccountSettings | undefined): number {
  return pendingLegacyEntries(legacy).filter((entry) => !entry.deletedAt && entry.text.trim()).length;
}

/** The newer of two versions of an entry: the later `updatedAt`; at the same moment a deletion wins, then the longer text, then the text itself. */
export function newerTeamAccountEntry(left: TeamAccountEntry, right: TeamAccountEntry): TeamAccountEntry {
  const leftTime = timeOf(left.updatedAt);
  const rightTime = timeOf(right.updatedAt);
  if (leftTime !== rightTime) return leftTime > rightTime ? left : right;
  if (Boolean(left.deletedAt) !== Boolean(right.deletedAt)) return left.deletedAt ? left : right;
  if (left.text.length !== right.text.length) return left.text.length > right.text.length ? left : right;
  return left.text >= right.text ? left : right;
}

/** The entries the old ones become, by family (in force: their converted text; deleted: tombstones under the new ids). */
function migratedAccountEntries(entries: readonly LegacyTeamAccountEntry[]): Record<TeamFamily, TeamAccountEntry[]> {
  const out: Record<TeamFamily, TeamAccountEntry[]> = { provocateur: [], guardian: [] };
  for (const entry of entries) {
    if (entry.deletedAt || !entry.text.trim()) {
      // A deletion: under the new id of each family it may belong to (an old voice of the author's says no family once its text is gone).
      const builtin = /^wildcard:([^:]+)$/.exec(entry.id)?.[1];
      const custom = /^wildcard:custom:(.+)$/.exec(entry.id)?.[1];
      const families = builtin && LEGACY_BUILTIN_FAMILIES[builtin] ? [LEGACY_BUILTIN_FAMILIES[builtin]] : TEAM_FAMILIES;
      for (const family of families) {
        const id = builtin && LEGACY_BUILTIN_FAMILIES[builtin] ? teamProfileId(family, builtin) : teamProfileId(family, custom ?? entry.slug, true);
        out[family].push({ id, slug: entry.slug, text: "", updatedAt: entry.updatedAt, deletedAt: entry.deletedAt ?? entry.updatedAt, legacyId: entry.id });
      }
      continue;
    }
    const old = { ...parseWildcard(entry.slug, entry.text, `account:${entry.slug}`), id: entry.id, source: "account" as const };
    for (const profile of teamProfilesFromLegacy(old).profiles) {
      const clean: TeamProfile = { ...profile };
      delete clean.source;
      delete clean.path;
      delete clean.warnings;
      out[profile.family].push({ id: profile.id, slug: profile.slug, text: serializeTeamProfile(clean, clean.builtin && clean.fields ? { only: clean.fields } : {}), updatedAt: entry.updatedAt, legacyId: entry.id });
    }
  }
  return out;
}

/**
 * The migration of the account's old voices (`settings.wildcards`) to the families (`settings.team`): each old entry in force becomes the entry of its
 * family with the id mapped and its text converted, each deletion a tombstone under the new ids; an entry the team already has in a newer version is
 * kept. The old entries become tombstones marked `migratedTo: "team"` (their content is in the team entries written in the same save), so that a stale
 * copy cannot bring them back. Pure; a second run returns `changed: false`.
 */
export function migrateAccountTeam(input: { legacy?: LegacyTeamAccountSettings; team?: TeamAccountSettings; now: Date }): { team: TeamAccountSettings; legacy?: LegacyTeamAccountSettings; migrated: number; changed: boolean } {
  const pending = pendingLegacyEntries(input.legacy);
  const team: TeamAccountSettings = { ...(input.team ?? {}), version: 1 };
  if (!pending.length) return { team: input.team ?? team, ...(input.legacy ? { legacy: input.legacy } : {}), migrated: 0, changed: false };
  const converted = migratedAccountEntries(pending);
  for (const family of TEAM_FAMILIES) {
    const stored = storedTeamAccountEntries(input.team, family);
    const order = stored.map((entry) => (usableEntry(entry) ? entry.id : ""));
    const byId = new Map(stored.filter(usableEntry).map((entry) => [entry.id, entry]));
    for (const entry of converted[family]) {
      const current = byId.get(entry.id);
      if (!current) order.push(entry.id);
      byId.set(entry.id, current ? newerTeamAccountEntry(current, entry) : entry);
    }
    const kept = stored.filter((entry) => !usableEntry(entry));
    team[FAMILY_KEY[family]] = { ...(input.team?.[FAMILY_KEY[family]] ?? {}), entries: [...kept, ...order.filter(Boolean).map((id) => byId.get(id)!).filter(Boolean)] };
  }
  const at = input.now.toISOString();
  const migratedIds = new Set(pending.map((entry) => entry.id));
  const legacyEntries = (input.legacy?.entries ?? []).map((entry) => (usableEntry(entry) && migratedIds.has(entry.id) && !(entry as LegacyTeamAccountEntry).migratedTo ? { id: entry.id, slug: entry.slug, text: "", updatedAt: at, deletedAt: at, migratedTo: "team" } : entry));
  return { team, legacy: { ...(input.legacy ?? {}), version: 1, entries: legacyEntries }, migrated: pending.filter((entry) => !entry.deletedAt && entry.text.trim()).length, changed: true };
}

/**
 * The account's profiles in force, read from their texts: the team entries, and the old entries that are still to migrate (converted as they are read),
 * a team entry winning over the old one it came from. A text that cannot be read is a profile with warnings, never asked.
 */
export function accountTeamProfiles(input: { team?: TeamAccountSettings; legacy?: LegacyTeamAccountSettings }): TeamProfile[] {
  const profiles = new Map<string, TeamProfile>();
  const deleted = new Set<string>();
  for (const family of TEAM_FAMILIES) {
    for (const entry of storedTeamAccountEntries(input.team, family)) {
      if (!usableEntry(entry)) continue;
      if (entry.deletedAt || !entry.text.trim()) {
        deleted.add(entry.id);
        if (entry.legacyId) deleted.add(entry.legacyId);
        continue;
      }
      const profile = { ...parseTeamProfile(family, entry.slug, entry.text, `account:${teamDirectory(family)}/${entry.slug}`), id: entry.id, source: "account" as const };
      delete profile.path;
      profiles.set(entry.id, entry.legacyId && !profile.legacyId ? { ...profile, legacyId: entry.legacyId } : profile);
    }
  }
  const covered = new Set([...profiles.values()].map((profile) => profile.legacyId).filter(Boolean));
  for (const entry of pendingLegacyEntries(input.legacy)) {
    if (entry.deletedAt || !entry.text.trim() || covered.has(entry.id) || deleted.has(entry.id)) continue;
    const old = { ...parseWildcard(entry.slug, entry.text, `account:${entry.slug}`), id: entry.id, source: "account" as const };
    for (const profile of teamProfilesFromLegacy(old).profiles) {
      if (profiles.has(profile.id) || deleted.has(profile.id)) continue;
      const read = { ...profile, source: "account" as const };
      delete read.path;
      profiles.set(profile.id, read);
    }
  }
  return [...profiles.values()];
}
