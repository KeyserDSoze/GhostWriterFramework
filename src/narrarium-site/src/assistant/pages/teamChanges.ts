import { TEAM_CANON_RESPECT, TEAM_OUTPUT_FORMATS, emptyTeamProfile, parseTeamProfile, serializeTeamProfile, teamDirectory, teamProfileId, type TeamCanonRespect, type TeamFamily, type TeamOutputFormat, type TeamProfile } from "narrarium-engine";
import { slugifyAny } from "@/narrarium/canon";
import { matchKey } from "@/lib/matchText";
import type { PageChangeRow } from "@/assistant/store";

/**
 * A batch of changes to the Provocateurs or the Guardians of a book (one family, the page's), as one proposal: profiles created, edited, turned on or off,
 * and removed, with the resulting state of every profile of the family. The Copilot changes the book's team: a built-in profile, or one of the author's
 * account, is changed in the book with a file of its own (and removing one turns it off in the book); only a profile the book itself made is deleted. A
 * profile still read from the old container (`wildcards/`) is changed once it is moved, as on the page. Pure: the files are computed from the files it was given.
 */

/** The fields of a profile a change may set. */
export const TEAM_FIELDS = ["name", "mandate", "temperament", "audacity", "canonRespect", "outputFormat", "domain", "body"] as const;
export type TeamField = (typeof TEAM_FIELDS)[number];
export type TeamFieldChanges = Partial<Pick<TeamProfile, TeamField>>;

/** A new profile of the family, as the model writes it. */
export interface TeamDraft {
  name: string;
  mandate: string;
  temperament: string;
  audacity: number;
  canonRespect: TeamCanonRespect;
  outputFormat: TeamOutputFormat;
  domain: string;
  prompt: string;
}

export interface TeamBatch {
  create?: readonly TeamDraft[];
  update?: ReadonlyArray<{ voice: string; set: TeamFieldChanges }>;
  /** By id, slug or name, or a group: `@all`, `@builtin`, `@custom`, `@on`, `@off`. */
  enable?: readonly string[];
  disable?: readonly string[];
  remove?: readonly string[];
}

export const TEAM_GROUPS = ["@all", "@builtin", "@custom", "@on", "@off"] as const;

export interface TeamPlan {
  rows: PageChangeRow[];
  /** The profiles to write into the book: created, edited, turned on or off. */
  write: TeamProfile[];
  /** The book's own profiles to delete. */
  remove: TeamProfile[];
  problems: string[];
}

const isGroup = (selector: string) => selector.trim().startsWith("@");
const isLegacy = (profile: Pick<TeamProfile, "path">) => Boolean(profile.path?.startsWith("wildcards/"));

/** The profiles a selector names: a group, or one profile by id, slug or name (exact first, then the single one whose name contains it). */
export function selectTeamProfiles(selector: string, team: readonly TeamProfile[]): TeamProfile[] | null {
  const wanted = selector.trim();
  switch (wanted.toLowerCase()) {
    case "@all": return [...team];
    case "@builtin":
    case "@default": return team.filter((profile) => profile.builtin);
    case "@custom": return team.filter((profile) => !profile.builtin);
    case "@on": return team.filter((profile) => profile.enabled);
    case "@off": return team.filter((profile) => !profile.enabled);
  }
  if (isGroup(wanted)) return null;
  const exact = team.filter((profile) => profile.id === wanted || profile.legacyId === wanted || profile.slug === wanted || matchKey(profile.name) === matchKey(wanted));
  if (exact.length) return exact.slice(0, 1);
  const key = matchKey(wanted);
  const containing = key ? team.filter((profile) => matchKey(profile.name).includes(key)) : [];
  return containing.length === 1 ? containing : null;
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** The fields a change sets, as a profile of the family holds them: an audacity from 1 to 10, known values for the choices, texts trimmed. */
function normalizeFields(family: TeamFamily, set: TeamFieldChanges): TeamFieldChanges {
  const fields: TeamFieldChanges = {};
  for (const key of TEAM_FIELDS) {
    const value = set[key];
    if (value === undefined) continue;
    if (key === "audacity") fields.audacity = Math.min(10, Math.max(1, Math.round(Number(value) || 5)));
    else if (key === "canonRespect") { if ((TEAM_CANON_RESPECT as readonly unknown[]).includes(value)) fields.canonRespect = value as TeamCanonRespect; }
    else if (key === "outputFormat") { if ((TEAM_OUTPUT_FORMATS[family] as readonly unknown[]).includes(value)) fields.outputFormat = value as TeamOutputFormat; }
    else if (typeof value === "string") (fields as Record<string, unknown>)[key] = value.trim();
  }
  return fields;
}

function freeSlug(name: string, family: TeamFamily, taken: Set<string>): string {
  const base = slugifyAny(name, family, true);
  let slug = base;
  for (let index = 2; taken.has(slug); index += 1) slug = `${base}-${index}`;
  taken.add(slug);
  return slug;
}

export function planTeamChanges(family: TeamFamily, current: readonly TeamProfile[], batch: TeamBatch, options: { language: string }): TeamPlan {
  const problems: string[] = [];
  const next = new Map(current.map((profile) => [profile.id, { ...profile }]));
  const fields = new Map<string, Set<string>>();
  const touched = (id: string, field: string) => fields.set(id, new Set([...(fields.get(id) ?? []), field]));
  const kept = new Set<string>();
  const removed = new Set<string>();
  const legacy = (profile: TeamProfile) => {
    if (!isLegacy(profile)) return false;
    problems.push(`«${profile.name}» is still in the old container (wildcards/): move the old profiles first, from the banner of the page.`);
    return true;
  };

  const names = new Set(current.map((profile) => matchKey(profile.name)));
  const slugs = new Set(current.map((profile) => profile.slug));
  const created: TeamProfile[] = [];
  let order = Math.max(999, ...current.map((profile) => profile.order));
  for (const draft of batch.create ?? []) {
    const name = draft.name.trim();
    if (!name) continue;
    if (names.has(matchKey(name))) {
      problems.push(`A profile named «${name}» already exists: it was not created again.`);
      continue;
    }
    names.add(matchKey(name));
    const slug = freeSlug(name, family, slugs);
    order += 1;
    created.push({
      ...emptyTeamProfile(family, options.language, order),
      ...normalizeFields(family, { name, mandate: draft.mandate, temperament: draft.temperament, audacity: draft.audacity, canonRespect: draft.canonRespect, outputFormat: draft.outputFormat, domain: draft.domain, body: draft.prompt }),
      id: teamProfileId(family, slug, true),
      slug,
    });
  }
  for (const profile of created) next.set(profile.id, profile);

  const resolve = (selector: string, pool: readonly TeamProfile[]): TeamProfile[] => {
    const found = selectTeamProfiles(selector, pool);
    if (!found) problems.push(isGroup(selector) ? `«${selector}» is not a group (the groups are ${TEAM_GROUPS.join(", ")}).` : `No profile is called «${selector}».`);
    return found ?? [];
  };
  const existing = () => current.map((profile) => next.get(profile.id)!).filter((profile) => !removed.has(profile.id));
  const anyone = () => [...existing(), ...created];

  for (const change of batch.update ?? []) {
    const set = normalizeFields(family, change.set);
    for (const profile of resolve(change.voice, isGroup(change.voice) ? existing() : anyone())) {
      if (legacy(profile)) continue;
      const target = next.get(profile.id)!;
      for (const [key, value] of Object.entries(set)) {
        if (key === "name" && typeof value === "string" && value && matchKey(value) !== matchKey(target.name) && [...next.values()].some((other) => other.id !== target.id && matchKey(other.name) === matchKey(value))) {
          problems.push(`«${target.name}» cannot be renamed «${value}»: another profile has that name.`);
          continue;
        }
        if (!value && key === "name") continue;
        if (same((target as unknown as Record<string, unknown>)[key], value)) continue;
        (target as unknown as Record<string, unknown>)[key] = value;
        if (!created.includes(target)) touched(target.id, key);
      }
    }
  }

  const setEnabled = (profile: TeamProfile, enabled: boolean) => {
    if (!legacy(profile)) next.get(profile.id)!.enabled = enabled;
  };
  const switches = (selectors: readonly string[] | undefined, groups: boolean) => (selectors ?? []).filter((selector) => isGroup(selector) === groups);
  for (const selector of switches(batch.disable, true)) for (const profile of resolve(selector, existing())) setEnabled(profile, false);
  for (const selector of switches(batch.enable, true)) for (const profile of resolve(selector, existing())) setEnabled(profile, true);
  for (const selector of switches(batch.disable, false)) for (const profile of resolve(selector, anyone())) setEnabled(profile, false);
  for (const selector of switches(batch.enable, false)) for (const profile of resolve(selector, anyone())) setEnabled(profile, true);

  for (const selector of batch.remove ?? []) {
    for (const profile of resolve(selector, isGroup(selector) ? existing() : anyone())) {
      if (created.some((entry) => entry.id === profile.id)) {
        created.splice(created.findIndex((entry) => entry.id === profile.id), 1);
        next.delete(profile.id);
      } else if (legacy(profile)) {
        continue;
      } else if (profile.source === "book" && !profile.builtin) {
        removed.add(profile.id);
      } else {
        // A built-in profile, or one of the account, stays: removing it turns it off in this book.
        setEnabled(profile, false);
        kept.add(profile.id);
      }
    }
  }

  const rows: PageChangeRow[] = [];
  const write: TeamProfile[] = [];
  const remove: TeamProfile[] = [];
  for (const profile of current) {
    const after = next.get(profile.id)!;
    const changedFields = [...(fields.get(profile.id) ?? [])];
    const base = { id: profile.id, name: after.name, kind: family, builtin: profile.builtin, before: profile.enabled };
    if (removed.has(profile.id)) {
      rows.push({ ...base, name: profile.name, after: null, change: "removed" });
      remove.push(profile);
      continue;
    }
    const switched = after.enabled !== profile.enabled;
    const change: PageChangeRow["change"] = changedFields.length ? "edited" : switched ? (after.enabled ? "turned-on" : "turned-off") : "unchanged";
    rows.push({ ...base, after: after.enabled, change, ...(changedFields.length ? { fields: changedFields } : {}), ...(kept.has(profile.id) ? { kept: true } : {}) });
    if (change !== "unchanged") write.push(after);
  }
  for (const profile of created) {
    rows.push({ id: profile.id, name: profile.name, kind: family, builtin: false, before: null, after: profile.enabled, change: "created" });
    write.push(profile);
  }
  const rank: Record<PageChangeRow["change"], number> = { created: 0, edited: 1, "turned-on": 2, "turned-off": 3, removed: 4, unchanged: 5 };
  rows.sort((left, right) => rank[left.change] - rank[right.change]);
  return { rows, write, remove, problems: [...new Set(problems)] };
}

/** The path of a profile's file in the book: its own file, else `<family folder>/<slug>.md` (a built-in or account one gets one the first time the book changes it). */
export function teamFilePath(profile: Pick<TeamProfile, "family" | "slug" | "source" | "path">): string {
  const folder = `${teamDirectory(profile.family)}/`;
  return profile.source === "book" && profile.path?.startsWith(folder) ? profile.path : `${folder}${profile.slug}.md`;
}

/** The file of a profile: what the profile says, with the keys of the file now there that this version does not know kept. */
export function teamFileContent(profile: TeamProfile, existing: string | null): string {
  const kept = existing ? parseTeamProfile(profile.family, profile.slug, existing).extra ?? {} : {};
  return serializeTeamProfile({ ...profile, extra: { ...kept, ...(profile.extra ?? {}) } });
}
