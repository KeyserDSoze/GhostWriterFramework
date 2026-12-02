import { builtinWildcards, mergeWildcards, parseWildcard, type WildcardProfile } from "../profiles/wildcards.js";
import { LEGACY_BUILTIN_FAMILIES, LEGACY_TEAM_DIRECTORY, resolveTeamRef, teamProfileId, type TeamFamily } from "./families.js";
import { TEAM_OUTPUT_FORMATS, TEAM_PROFILE_FORMAT_VERSION, builtinTeamProfiles, type TeamOutputFormat, type TeamProfile } from "./profiles.js";

/**
 * The voices of the old container («Fuori dal coro», `wildcards/<slug>.md` and the account's `settings.wildcards`) read as profiles of the two families
 * (D10: the old names are read only to migrate and to read what was written before). Nothing here writes: `migration.ts` writes what this reads.
 *
 * - The nine old provocateurs stay Provocateurs, with the same slugs; the five old sentinels are Guardians, with the same slugs (`LEGACY_BUILTIN_FAMILIES`).
 * - An author's own voice goes to the family of its old group (`sentinel` → Guardian).
 * - A file that changed an old built-in voice changes the new one in the fields it really changed: a field whose value is the old built-in text (in
 *   either language: the app used to write every field of a voice when the author only turned it off) is not a change, so the new Guardian texts apply.
 * - The output format `findings` (the checks of the old sentinels) is a Guardian's `defence`, or a Provocateur's `objections`; the old value is kept in
 *   `legacy_output_format`, never lost.
 * - A file that moved an old built-in voice to the other group (the Poet set to `sentinel`) becomes one of the author's own in the other family, and the
 *   built-in one is turned off, so that the book behaves as it did.
 */

/** The old folder of the voices, and the paths of its files. */
export function legacyTeamFilePaths(paths: Iterable<string>): string[] {
  return [...paths].filter((path) => new RegExp(`^${LEGACY_TEAM_DIRECTORY}/[^/]+\\.md$`).test(path)).sort();
}

/** The family the old voice belongs to now: its built-in family by slug, else its old group (`sentinel` → Guardian). */
export function legacyFamilyOf(profile: Pick<WildcardProfile, "id" | "slug" | "group">): TeamFamily {
  const builtin = /^wildcard:([^:]+)$/.exec(profile.id)?.[1];
  if (builtin && LEGACY_BUILTIN_FAMILIES[builtin]) return LEGACY_BUILTIN_FAMILIES[builtin];
  return profile.group === "sentinel" ? "guardian" : "provocateur";
}

/** The legacy fields a profile of the new model has (the old `group` is the family, so it is not a field any more). */
const FIELD_NAMES = ["name", "mandate", "temperament", "audacity", "canonRespect", "outputFormat", "domain", "secrets", "language", "enabled", "order", "builtin", "version", "body"] as const;

function mappedOutputFormat(family: TeamFamily, format: string): { format: TeamOutputFormat; legacy?: string } {
  if ((TEAM_OUTPUT_FORMATS[family] as readonly string[]).includes(format)) return { format: format as TeamOutputFormat };
  if (family === "guardian") return { format: "defence", legacy: format };
  return { format: "objections", legacy: format };
}

/** The values of an old built-in voice in both languages, to tell a field the author changed from one the app wrote as it was. */
const OLD_BUILTIN_VALUES = new Map<string, Map<string, Set<string>>>();
function oldBuiltinValues(slug: string): Map<string, Set<string>> | undefined {
  if (!OLD_BUILTIN_VALUES.size) {
    for (const language of ["en", "it"]) {
      for (const profile of builtinWildcards(language)) {
        const values = OLD_BUILTIN_VALUES.get(profile.slug) ?? new Map<string, Set<string>>();
        for (const field of FIELD_NAMES) {
          const set = values.get(field) ?? new Set<string>();
          set.add(JSON.stringify(profile[field]));
          values.set(field, set);
        }
        OLD_BUILTIN_VALUES.set(profile.slug, values);
      }
    }
  }
  return OLD_BUILTIN_VALUES.get(slug);
}

export interface LegacyTeamReading {
  /** The profiles the old voice is now: one, or two when a built-in voice was moved to the other group (the copy, and the built-in turned off). */
  profiles: TeamProfile[];
  /** What the reading had to do, in words (a format mapped, a voice moved to the other family). */
  notes: string[];
}

/**
 * An old voice (read by `parseWildcard`) as profiles of the new model. `source` and `path` stay the old ones (the reader of a book that has not been
 * migrated yet uses them as they are); `legacyId` names the old id.
 */
export function teamProfilesFromLegacy(old: WildcardProfile): LegacyTeamReading {
  const notes: string[] = [];
  const family = legacyFamilyOf(old);
  const builtinSlug = /^wildcard:([^:]+)$/.exec(old.id)?.[1];
  const isBuiltin = Boolean(builtinSlug && LEGACY_BUILTIN_FAMILIES[builtinSlug]);
  const movedFamily = old.group === "sentinel" ? "guardian" : "provocateur";
  const moved = isBuiltin && old.fields?.includes("group") && movedFamily !== family;
  const output = mappedOutputFormat(moved ? movedFamily : family, old.outputFormat);
  const ownFields = (() => {
    if (!old.fields) return undefined;
    const fields = old.fields.filter((field) => field !== "group" && field !== "id" && field !== "slug");
    if (!isBuiltin || moved) return fields;
    // A field that holds the old built-in value (in either language) is not a change of the author's: the new built-in text applies.
    const values = oldBuiltinValues(builtinSlug!);
    return fields.filter((field) => {
      const known = values?.get(field);
      if (!known) return true;
      return !known.has(JSON.stringify(old[field as keyof WildcardProfile]));
    });
  })();
  // The old output format is kept when it was the author's own choice (a voice of the author's, or a field the file really changed).
  const keepsFormat = output.legacy !== undefined && (!ownFields || ownFields.includes("outputFormat"));
  if (keepsFormat) notes.push(`the output format «${output.legacy}» is «${output.format}» for a ${moved ? movedFamily : family}`);
  const extra = { ...(old.extra ?? {}), ...(keepsFormat ? { legacy_output_format: output.legacy } : {}) };
  const resolved = resolveTeamRef(old.id, family);
  const id = moved ? teamProfileId(movedFamily, builtinSlug!, true) : resolved?.id ?? teamProfileId(family, old.slug, true);
  const target = moved ? movedFamily : family;
  const base: TeamProfile = {
    id,
    slug: old.slug,
    family: target,
    name: old.name,
    mandate: old.mandate,
    temperament: old.temperament,
    audacity: old.audacity,
    canonRespect: old.canonRespect,
    outputFormat: output.format,
    domain: old.domain,
    secrets: target === "guardian" ? old.secrets : "threshold",
    language: old.language,
    enabled: old.enabled,
    order: old.order,
    builtin: isBuiltin && !moved,
    version: TEAM_PROFILE_FORMAT_VERSION,
    workflows: [],
    legacyId: old.id,
    body: old.body,
    ...(Object.keys(extra).length ? { extra } : {}),
    ...(old.source ? { source: old.source } : {}),
    ...(old.path ? { path: old.path } : {}),
    ...(ownFields ? { fields: ownFields } : {}),
    warnings: [...(old.warnings ?? [])],
  };
  if (!moved) return { profiles: [base], notes };
  // The built-in voice that was moved: the author's copy in the other family (every field of the voice as the book had it: the old built-in one with
  // what the file changed), and the built-in one off.
  const full = mergeWildcards(old.language, { book: [old] }).find((profile) => profile.id === old.id) ?? old;
  const builtin = builtinTeamProfiles(old.language, family).find((profile) => profile.slug === builtinSlug);
  notes.push(`«${full.name}» was moved to the other group: it is now one of the author's ${target === "guardian" ? "Guardians" : "Provocateurs"}, and the built-in one is turned off`);
  const copy: TeamProfile = { ...base, name: full.name, mandate: full.mandate, temperament: full.temperament, audacity: full.audacity, canonRespect: full.canonRespect, domain: full.domain, language: full.language, enabled: full.enabled, order: full.order, body: full.body, builtin: false };
  delete copy.fields;
  const off: TeamProfile = { ...(builtin ?? base), id: teamProfileId(family, builtinSlug!), slug: builtinSlug!, family, enabled: false, builtin: true, legacyId: old.id, fields: ["enabled"], ...(old.source ? { source: old.source } : {}), ...(old.path ? { path: old.path } : {}), warnings: [] };
  return { profiles: [copy, off], notes };
}

/** The old voice files of a book, read as profiles of the new model (with what the reading had to do). */
export function readLegacyTeamFiles(files: ReadonlyArray<{ path: string; content: string }>): { profiles: TeamProfile[]; notes: string[] } {
  const profiles: TeamProfile[] = [];
  const notes: string[] = [];
  for (const file of files) {
    const slug = file.path.slice(LEGACY_TEAM_DIRECTORY.length + 1, -3);
    const reading = teamProfilesFromLegacy({ ...parseWildcard(slug, file.content, file.path), source: "book" });
    profiles.push(...reading.profiles.map((profile) => ({ ...profile, source: "book" as const, path: file.path })));
    notes.push(...reading.notes.map((note) => `${file.path}: ${note}`));
  }
  return { profiles, notes };
}

/**
 * The book layer of a team before and after its migration: the profiles of the new folders, and the old voices that no new file replaces (by
 * `legacy_id`). An old file that sits next to a migrated one is a leftover: it is never used, and it is named so that the author can remove it.
 */
export function bookTeamLayer(input: { files: readonly TeamProfile[]; legacy: readonly TeamProfile[] }): { profiles: TeamProfile[]; leftovers: string[] } {
  const migrated = new Set(input.files.map((profile) => profile.legacyId).filter((id): id is string => Boolean(id)));
  const ids = new Set(input.files.map((profile) => profile.id));
  const leftovers = new Set<string>();
  const kept: TeamProfile[] = [];
  for (const profile of input.legacy) {
    if ((profile.legacyId && migrated.has(profile.legacyId)) || ids.has(profile.id)) {
      if (profile.path) leftovers.add(profile.path);
      continue;
    }
    kept.push(profile);
  }
  return { profiles: [...kept, ...input.files], leftovers: [...leftovers].sort() };
}
