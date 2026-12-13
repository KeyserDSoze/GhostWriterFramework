import type { BookFileChange } from "narrarium-engine";
import { matchKey } from "@/lib/matchText";
import type { PageChangeRow } from "@/assistant/store";

/**
 * A batch of changes to a family of profiles of the book that the Copilot proposes in one go — the auditors, the researchers: profiles created (from scratch or as
 * the copy of another), edited, turned on or off and removed, with the resulting state of every profile it touches. The family says how a profile is read, edited,
 * checked and written (an adapter: the page's own functions); this module only orders the work and writes the review. A built-in profile is never deleted: removing
 * it turns it off in the book. Pure: the file changes are computed from the files it was given.
 */

export interface ProfileAdapter<P> {
  one: { en: string; it: string };
  plural: { en: string; it: string };
  profiles: readonly P[];
  idOf(profile: P): string;
  slugOf(profile: P): string;
  nameOf(profile: P): string;
  enabledOf(profile: P): boolean;
  builtinOf(profile: P): boolean;
  warningsOf(profile: P): readonly string[];
  /** Why a profile cannot be edited here (its settings are changed elsewhere), or `null`. */
  editRefusal?(profile: P): string | null;
  setEnabled(profile: P, enabled: boolean): P;
  /** The profile with the fields of `set` applied (the page's form), the keys of what changed, and what a field refused. */
  applySet(profile: P, set: Record<string, unknown>): { profile: P; fields: string[]; problems: string[] };
  labelOf(field: string, italian: boolean): string;
  /** The change that writes an existing profile (a built-in one is written as what differs from it). */
  edit(profile: P): BookFileChange;
  /** A new profile with this name: its file is not written yet (`materialize`). */
  create(name: string, language: string): { profile: P; change: BookFileChange };
  /** A copy of a profile as one of the author's own. */
  duplicate(profile: P, name: string): { profile: P; change: BookFileChange };
  /** The file of a created or duplicated profile after `applySet`. */
  materialize(profile: P): BookFileChange;
  /** What the file says once read back: its problems. */
  readBack(change: BookFileChange): { warnings: readonly string[]; name: string };
  /** The change that deletes the book's own profile (its file), or `null` when it has none to delete (a built-in one). */
  remove(profile: P): BookFileChange | null;
}

export interface ProfileBatch {
  create?: ReadonlyArray<{ name: string; from?: string; set?: Record<string, unknown> }>;
  update?: ReadonlyArray<{ voice: string; set: Record<string, unknown> }>;
  /** By id, slug or name, or a group: `@all`, `@builtin`, `@custom`, `@on`, `@off`. */
  enable?: readonly string[];
  disable?: readonly string[];
  remove?: readonly string[];
}

export const PROFILE_GROUPS = ["@all", "@builtin", "@custom", "@on", "@off"] as const;

export interface ProfilePlan {
  changes: BookFileChange[];
  rows: PageChangeRow[];
  problems: string[];
}

interface Work<P> { profile: P; before: P | null; state: "new" | "edit"; fields: Set<string>; basedOn?: string; removed?: boolean }

export function planProfileChanges<P>(adapter: ProfileAdapter<P>, batch: ProfileBatch, options: { italian: boolean; language: string; kind?: string }): ProfilePlan {
  const it = options.italian;
  const word = (which: "one" | "plural") => adapter[which][it ? "it" : "en"];
  const problems: string[] = [];
  const work = new Map<string, Work<P>>();
  const current = () => adapter.profiles.map((profile) => work.get(adapter.idOf(profile))?.profile ?? profile).concat([...work.values()].filter((entry) => entry.state === "new" && !entry.removed).map((entry) => entry.profile));
  const touch = (profile: P): Work<P> => {
    const id = adapter.idOf(profile);
    const found = work.get(id);
    if (found) return found;
    const next: Work<P> = { profile, before: profile, state: "edit", fields: new Set() };
    work.set(id, next);
    return next;
  };

  const select = (ref: string): P[] => {
    const all = current();
    const key = ref.trim().toLowerCase();
    if (key === "@all") return all;
    if (key === "@builtin") return all.filter((profile) => adapter.builtinOf(profile));
    if (key === "@custom") return all.filter((profile) => !adapter.builtinOf(profile));
    if (key === "@on") return all.filter((profile) => adapter.enabledOf(profile));
    if (key === "@off") return all.filter((profile) => !adapter.enabledOf(profile));
    const wanted = matchKey(ref);
    const exact = all.filter((profile) => adapter.idOf(profile) === ref || matchKey(adapter.slugOf(profile)) === wanted || matchKey(adapter.nameOf(profile)) === wanted);
    if (exact.length) return exact;
    return wanted.length >= 3 ? all.filter((profile) => matchKey(adapter.nameOf(profile)).includes(wanted)) : [];
  };
  const one = (ref: string): P | null => {
    const found = select(ref);
    if (found.length === 1) return found[0];
    problems.push(found.length ? `«${ref}» could mean several ${word("plural")} (${found.map(adapter.nameOf).join(", ")}).` : `No ${word("one")} is called «${ref}».`);
    return null;
  };

  const taken = (name: string) => current().some((profile) => matchKey(adapter.nameOf(profile)) === matchKey(name));
  for (const draft of batch.create ?? []) {
    const name = draft.name.trim();
    if (taken(name)) { problems.push(`«${name}»: a ${word("one")} with that name already exists.`); continue; }
    let made: { profile: P; change: BookFileChange };
    let basedOn: string | undefined;
    if (draft.from !== undefined) {
      const source = one(draft.from);
      if (!source) continue;
      basedOn = adapter.nameOf(source);
      made = adapter.duplicate(source, name);
    } else made = adapter.create(name, options.language);
    let profile = made.profile;
    const fields = new Set<string>();
    if (draft.set && Object.keys(draft.set).length) {
      const done = adapter.applySet(profile, draft.set);
      if (done.problems.length) { problems.push(`«${name}»: ${done.problems.join("; ")}.`); continue; }
      profile = done.profile;
      for (const field of done.fields) fields.add(field);
    }
    work.set(adapter.idOf(profile), { profile, before: null, state: "new", fields, ...(basedOn ? { basedOn } : {}) });
  }

  for (const entry of batch.update ?? []) {
    const target = one(entry.voice);
    if (!target) continue;
    const refusal = adapter.editRefusal?.(target);
    if (refusal) { problems.push(`«${adapter.nameOf(target)}»: ${refusal}`); continue; }
    const done = adapter.applySet(work.get(adapter.idOf(target))?.profile ?? target, entry.set);
    if (done.problems.length) { problems.push(`«${adapter.nameOf(target)}»: ${done.problems.join("; ")}.`); continue; }
    const item = touch(target);
    item.profile = done.profile;
    for (const field of done.fields) item.fields.add(field);
  }

  for (const [list, enabled] of [[batch.enable, true], [batch.disable, false]] as const) {
    for (const ref of list ?? []) {
      const found = select(ref);
      if (!found.length) { problems.push(`No ${word("one")} is called «${ref}».`); continue; }
      for (const target of found) {
        const latest = work.get(adapter.idOf(target))?.profile ?? target;
        if (adapter.enabledOf(latest) === enabled) continue;
        const item = touch(target);
        item.profile = adapter.setEnabled(item.profile, enabled);
      }
    }
  }

  const kept = new Set<string>();
  for (const ref of batch.remove ?? []) {
    const found = select(ref);
    if (!found.length) { problems.push(`No ${word("one")} is called «${ref}».`); continue; }
    for (const target of found) {
      const id = adapter.idOf(target);
      const pending = work.get(id);
      if (pending?.state === "new") { work.delete(id); continue; }
      if (adapter.remove(target) === null) {
        kept.add(id);
        const latest = work.get(id)?.profile ?? target;
        if (adapter.enabledOf(latest)) touch(target).profile = adapter.setEnabled(latest, false);
        continue;
      }
      touch(target).removed = true;
    }
  }

  const changes: BookFileChange[] = [];
  const rows: PageChangeRow[] = [];
  for (const [id, item] of work) {
    const name = adapter.nameOf(item.profile);
    const kind = options.kind ?? (adapter.builtinOf(item.profile) ? (it ? "predefinito" : "built-in") : item.basedOn ? (it ? "copia" : "copy") : (it ? "personalizzato" : "custom"));
    if (item.removed) {
      const change = adapter.remove(item.before!);
      if (change) { changes.push(change); rows.push({ id, name, kind, change: "removed", before: adapter.enabledOf(item.before!), after: null }); }
      continue;
    }
    const change = item.state === "new" ? adapter.materialize(item.profile) : adapter.edit(item.profile);
    const back = adapter.readBack(change);
    if (back.warnings.length) { problems.push(`«${name}» is not valid, so it is not proposed: ${back.warnings.join("; ")}.`); continue; }
    const fields = [...item.fields].map((field) => adapter.labelOf(field, it));
    const before = item.before ? adapter.enabledOf(item.before) : null;
    const after = adapter.enabledOf(item.profile);
    if (item.state === "new") {
      changes.push(change);
      rows.push({ id, name, kind, change: "created", before: null, after, ...(item.basedOn ? { to: it ? `a partire da «${item.basedOn}»` : `from «${item.basedOn}»` } : {}), ...(fields.length ? { fields } : {}) });
      continue;
    }
    const switched = before !== after;
    if (!fields.length && !switched) continue;
    changes.push(change);
    rows.push({ id, name, kind, builtin: adapter.builtinOf(item.profile), change: fields.length ? "edited" : after ? "turned-on" : "turned-off", before, after, ...(fields.length ? { fields } : {}), ...(kept.has(id) ? { kept: true } : {}) });
  }
  return { changes, rows, problems };
}
