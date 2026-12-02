/**
 * The researchers of the author's account (`settings.researchers`), for every book: each the text of its file, as a book keeps one
 * (`researchers/<slug>.md`), and when it changed. A deleted one stays as a tombstone (`deletedAt`, without its text) so that a copy of the account
 * data that still has it does not bring it back when two copies are reconciled. No YAML and nothing of the engine here: the account sync loads this.
 */

export interface ResearcherAccountEntry {
  /** The id of the researcher (`researcher:<slug>` changes a built-in one or is the author's own). */
  id: string;
  slug: string;
  /** The file of the researcher, as a book keeps it. Empty for a tombstone. */
  text: string;
  updatedAt: string;
  deletedAt?: string;
}

export interface ResearcherAccountSettings {
  version?: 1;
  /** In the order they were added; deleted ones are tombstones and are not used. */
  entries?: ResearcherAccountEntry[];
}

/** Tombstones older than this many days are dropped when the account's researchers are written. */
export const RESEARCHER_TOMBSTONE_DAYS = 90;

function usable(entry: unknown): entry is ResearcherAccountEntry {
  if (!entry || typeof entry !== "object") return false;
  const record = entry as Record<string, unknown>;
  return typeof record.id === "string" && Boolean(record.id) && typeof record.slug === "string" && Boolean(record.slug) && typeof record.text === "string" && typeof record.updatedAt === "string";
}

/** The entries as they are stored, whatever is in them: what a change starts from, so that an entry of a newer app is written back as it was. */
export function storedAccountResearchers(settings: ResearcherAccountSettings | undefined): ResearcherAccountEntry[] {
  const entries = settings && typeof settings === "object" ? settings.entries : undefined;
  return Array.isArray(entries) ? entries : [];
}

/** The researchers of the account that are in force: not deleted, with an id, a slug and a text. */
export function liveAccountResearchers(settings: ResearcherAccountSettings | undefined): ResearcherAccountEntry[] {
  return storedAccountResearchers(settings).filter(usable).filter((entry) => !entry.deletedAt && entry.text.trim());
}

function timeOf(value: string | undefined): number {
  const time = Date.parse(value ?? "");
  return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY;
}

/** The newer of two versions of a researcher: the later `updatedAt`; at the same moment a deletion wins, then the longer text, then the text itself. */
export function newerResearcherEntry(left: ResearcherAccountEntry, right: ResearcherAccountEntry): ResearcherAccountEntry {
  const leftTime = timeOf(left.updatedAt);
  const rightTime = timeOf(right.updatedAt);
  if (leftTime !== rightTime) return leftTime > rightTime ? left : right;
  if (Boolean(left.deletedAt) !== Boolean(right.deletedAt)) return left.deletedAt ? left : right;
  if (left.text.length !== right.text.length) return left.text.length > right.text.length ? left : right;
  return left.text >= right.text ? left : right;
}

/** The researchers of the account after two or more copies diverged: every researcher of any copy, of one in more copies its newest version, in the chosen copy's order. */
export function mergeAccountResearchers(chosen: ResearcherAccountSettings | undefined, ...others: Array<ResearcherAccountSettings | undefined>): ResearcherAccountSettings | undefined {
  const copies = [chosen, ...others].filter((copy): copy is ResearcherAccountSettings => Boolean(copy && typeof copy === "object"));
  if (!copies.length) return undefined;
  const order: string[] = [];
  const newest = new Map<string, ResearcherAccountEntry>();
  for (const copy of copies) {
    for (const entry of storedAccountResearchers(copy)) {
      if (!usable(entry)) continue;
      const current = newest.get(entry.id);
      if (!current) order.push(entry.id);
      newest.set(entry.id, current ? newerResearcherEntry(current, entry) : entry);
    }
  }
  const merged: ResearcherAccountSettings = { ...copies[0] };
  if (order.length) merged.entries = order.map((id) => newest.get(id)!);
  return merged;
}

/** The entries without the tombstones older than `days`; an entry this app cannot read is left as it is. */
export function pruneAccountResearcherTombstones(entries: readonly ResearcherAccountEntry[], now: Date, days = RESEARCHER_TOMBSTONE_DAYS): ResearcherAccountEntry[] {
  const limit = now.getTime() - days * 24 * 60 * 60 * 1000;
  return entries.filter((entry) => !entry || typeof entry !== "object" || !entry.deletedAt || timeOf(entry.deletedAt) >= limit);
}
