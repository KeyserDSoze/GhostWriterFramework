import type { EditorialRunTemplate } from "narrarium-engine";

/**
 * The run presets of the author's account (`settings.editorialTemplates`), for every book: each a template of an editorial run (`EditorialRunTemplate`) and when it
 * changed. A deleted one stays as a tombstone (`deletedAt`, without its template) so that a copy of the account data that still has it does not bring it back when
 * two copies are reconciled. Nothing of the engine at run time here: the account sync loads this early; the engine reads (`normalizeEditorialTemplate`) and checks
 * (`validateEditorialTemplate`) what is stored, in the page and the launcher.
 */

/** A template as the account keeps it: the author's own, never a built-in one. */
export type StoredEditorialTemplate = Omit<EditorialRunTemplate, "builtin">;

export interface EditorialTemplateAccountEntry {
  id: string;
  updatedAt: string;
  deletedAt?: string;
  /** Absent for a tombstone. */
  template?: StoredEditorialTemplate;
}

export interface EditorialTemplateAccountSettings {
  version?: 1;
  /** In the order they were added; deleted ones are tombstones and are not used. */
  entries?: EditorialTemplateAccountEntry[];
}

/** Tombstones older than this many days are dropped when the account's templates are written. */
export const EDITORIAL_TEMPLATE_TOMBSTONE_DAYS = 90;

function usable(entry: unknown): entry is EditorialTemplateAccountEntry {
  if (!entry || typeof entry !== "object") return false;
  const record = entry as Record<string, unknown>;
  return typeof record.id === "string" && Boolean(record.id) && typeof record.updatedAt === "string";
}

/** The entries as they are stored, whatever is in them: what a change starts from, so that an entry of a newer app is written back as it was. */
export function storedAccountTemplates(settings: EditorialTemplateAccountSettings | undefined): EditorialTemplateAccountEntry[] {
  const entries = settings && typeof settings === "object" ? settings.entries : undefined;
  return Array.isArray(entries) ? entries : [];
}

/** The templates of the account that are in force: not deleted, with an object for a template (what it says is read by the engine). */
export function liveAccountTemplates(settings: EditorialTemplateAccountSettings | undefined): EditorialTemplateAccountEntry[] {
  return storedAccountTemplates(settings).filter(usable).filter((entry) => !entry.deletedAt && entry.template !== null && typeof entry.template === "object");
}

function timeOf(value: string | undefined): number {
  const time = Date.parse(value ?? "");
  return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY;
}

/** The newer of two versions of a template: the later `updatedAt`; at the same moment a deletion wins, then the one with more to say, then the one that sorts first. */
export function newerTemplateEntry(left: EditorialTemplateAccountEntry, right: EditorialTemplateAccountEntry): EditorialTemplateAccountEntry {
  const leftTime = timeOf(left.updatedAt);
  const rightTime = timeOf(right.updatedAt);
  if (leftTime !== rightTime) return leftTime > rightTime ? left : right;
  if (Boolean(left.deletedAt) !== Boolean(right.deletedAt)) return left.deletedAt ? left : right;
  const leftText = JSON.stringify(left.template ?? null);
  const rightText = JSON.stringify(right.template ?? null);
  if (leftText.length !== rightText.length) return leftText.length > rightText.length ? left : right;
  return leftText >= rightText ? left : right;
}

/** The templates of the account after two or more copies diverged: every template of any copy, of one in more copies its newest version, in the chosen copy's order. */
export function mergeAccountTemplates(chosen: EditorialTemplateAccountSettings | undefined, ...others: Array<EditorialTemplateAccountSettings | undefined>): EditorialTemplateAccountSettings | undefined {
  const copies = [chosen, ...others].filter((copy): copy is EditorialTemplateAccountSettings => Boolean(copy && typeof copy === "object"));
  if (!copies.length) return undefined;
  const order: string[] = [];
  const newest = new Map<string, EditorialTemplateAccountEntry>();
  for (const copy of copies) {
    for (const entry of storedAccountTemplates(copy)) {
      if (!usable(entry)) continue;
      const current = newest.get(entry.id);
      if (!current) order.push(entry.id);
      newest.set(entry.id, current ? newerTemplateEntry(current, entry) : entry);
    }
  }
  const merged: EditorialTemplateAccountSettings = { ...copies[0] };
  if (order.length) merged.entries = order.map((id) => newest.get(id)!);
  return merged;
}

/** The entries without the tombstones older than `days`; an entry this app cannot read is left as it is. */
export function pruneAccountTemplateTombstones(entries: readonly EditorialTemplateAccountEntry[], now: Date, days = EDITORIAL_TEMPLATE_TOMBSTONE_DAYS): EditorialTemplateAccountEntry[] {
  const limit = now.getTime() - days * 24 * 60 * 60 * 1000;
  return entries.filter((entry) => !entry || typeof entry !== "object" || !entry.deletedAt || timeOf(entry.deletedAt) >= limit);
}

/** The account's templates with one saved (added at the end, or replaced where it is): the rest as it was. */
export function upsertAccountTemplate(settings: EditorialTemplateAccountSettings | undefined, template: StoredEditorialTemplate, now: Date): EditorialTemplateAccountSettings {
  const entries = storedAccountTemplates(settings);
  const entry: EditorialTemplateAccountEntry = { id: template.id, updatedAt: now.toISOString(), template };
  const index = entries.findIndex((current) => current && typeof current === "object" && current.id === template.id);
  const next = index < 0 ? [...entries, entry] : entries.map((current, position) => (position === index ? entry : current));
  return { ...(settings ?? {}), version: 1, entries: pruneAccountTemplateTombstones(next, now) };
}

/** The account's templates with one deleted: a tombstone in its place, without its template. */
export function removeAccountTemplate(settings: EditorialTemplateAccountSettings | undefined, id: string, now: Date): EditorialTemplateAccountSettings {
  const entries = storedAccountTemplates(settings);
  const stamp = now.toISOString();
  const tombstone: EditorialTemplateAccountEntry = { id, updatedAt: stamp, deletedAt: stamp };
  const index = entries.findIndex((current) => current && typeof current === "object" && current.id === id);
  const next = index < 0 ? [...entries, tombstone] : entries.map((current, position) => (position === index ? tombstone : current));
  return { ...(settings ?? {}), version: 1, entries: pruneAccountTemplateTombstones(next, now) };
}

/** A fresh id for a template of the author's (`tpl-` and a random suffix: the engine's id pattern). */
export function newTemplateId(random: () => string = () => crypto.randomUUID()): string {
  return `tpl-${random().replace(/[^A-Za-z0-9]/g, "").slice(0, 12).toLowerCase()}`;
}
