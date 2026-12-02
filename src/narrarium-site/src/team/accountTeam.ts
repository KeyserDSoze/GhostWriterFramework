import type { TeamAccountEntry, TeamAccountFamily, TeamAccountSettings, TeamFamily } from "narrarium-engine";
import { mergeAccountWildcards, pruneAccountWildcardTombstones, type WildcardAccountSettings } from "@/wildcards/accountWildcards";

/**
 * The author's Provocateurs and Guardians of the account (`settings.team`), for every book: for each family the text of each profile's file, as a book keeps
 * it (`provocateurs/<slug>.md`, `guardians/<slug>.md`), and when it changed; a deleted one stays as a tombstone so that an older copy of the account data
 * does not bring it back. The engine reads them (`accountTeamProfiles`); here, without the engine, is what the account sync needs (the merge of copies that
 * diverged, loaded early) and what the pages write.
 */

const FAMILY_KEYS: Readonly<Record<TeamFamily, "provocateurs" | "guardians">> = { provocateur: "provocateurs", guardian: "guardians" };

function usable(entry: unknown): entry is TeamAccountEntry {
  if (!entry || typeof entry !== "object") return false;
  const record = entry as Record<string, unknown>;
  return typeof record.id === "string" && Boolean(record.id) && typeof record.slug === "string" && Boolean(record.slug) && typeof record.text === "string" && typeof record.updatedAt === "string";
}

/** The entries of a family as they are stored, whatever is in them: what a change starts from, so that an entry of a newer app is written back as it was. */
function storedEntries(settings: TeamAccountSettings | undefined, family: TeamFamily): TeamAccountEntry[] {
  const entries = settings && typeof settings === "object" ? settings[FAMILY_KEYS[family]]?.entries : undefined;
  return Array.isArray(entries) ? entries : [];
}

function withEntries(settings: TeamAccountSettings | undefined, family: TeamFamily, entries: TeamAccountEntry[]): TeamAccountSettings {
  const key = FAMILY_KEYS[family];
  return { ...(settings ?? {}), version: 1, [key]: { ...(settings?.[key] ?? {}), entries } };
}

/** The account's team after two or more copies diverged: for each family every profile of any copy, of one in more copies its newest version (or its deletion). */
export function mergeAccountTeam(chosen: TeamAccountSettings | undefined, ...others: Array<TeamAccountSettings | undefined>): TeamAccountSettings | undefined {
  const copies = [chosen, ...others].filter((copy): copy is TeamAccountSettings => Boolean(copy && typeof copy === "object"));
  if (!copies.length) return undefined;
  const merged: TeamAccountSettings = { ...copies[0] };
  for (const key of Object.values(FAMILY_KEYS)) {
    const family = mergeAccountWildcards(...(copies.map((copy) => copy[key]) as [WildcardAccountSettings | undefined, ...Array<WildcardAccountSettings | undefined>]));
    if (family) merged[key] = family as TeamAccountFamily;
  }
  return merged;
}

/** The account's team with `entry` written in its family (a new one at the end, a changed one in its place), the old tombstones dropped. */
export function upsertAccountTeamEntry(settings: TeamAccountSettings | undefined, family: TeamFamily, entry: Omit<TeamAccountEntry, "updatedAt" | "deletedAt">, now = new Date()): TeamAccountSettings {
  const stored = storedEntries(settings, family);
  const next: TeamAccountEntry = { ...entry, updatedAt: now.toISOString() };
  const index = stored.findIndex((current) => usable(current) && current.id === entry.id);
  const entries = index >= 0 ? stored.map((current, position) => (position === index ? next : current)) : [...stored, next];
  return withEntries(settings, family, pruneAccountWildcardTombstones(entries, now) as TeamAccountEntry[]);
}

/**
 * The account's team with one profile removed: it stays as a tombstone (with the old id it came from), so that another copy does not bring it back. A
 * profile the family has no entry of (one still read from the old container) gets its tombstone all the same.
 */
export function removeAccountTeamEntry(settings: TeamAccountSettings | undefined, family: TeamFamily, profile: { id: string; slug: string; legacyId?: string }, now = new Date()): TeamAccountSettings {
  const at = now.toISOString();
  const tombstone = (legacyId: string | undefined): TeamAccountEntry => ({ id: profile.id, slug: profile.slug, text: "", updatedAt: at, deletedAt: at, ...(legacyId ? { legacyId } : {}) });
  const stored = storedEntries(settings, family);
  const found = stored.some((entry) => usable(entry) && entry.id === profile.id);
  const entries = found ? stored.map((entry) => (usable(entry) && entry.id === profile.id ? tombstone(entry.legacyId ?? profile.legacyId) : entry)) : [...stored, tombstone(profile.legacyId)];
  return withEntries(settings, family, pruneAccountWildcardTombstones(entries, now) as TeamAccountEntry[]);
}
