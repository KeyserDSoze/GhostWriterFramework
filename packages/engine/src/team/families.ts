import { GUARDIANS_CAPABILITY, PROVOCATEURS_CAPABILITY } from "../ai/types.js";

/**
 * The two families of voices of the editorial team (mandate 2 §4), which replace the old container of the «wildcards» («Fuori dal coro»):
 *
 * - the **Provocateurs** (`provocateur`): divergent thinking, bold ideas, broken clichés, radical alternatives; the Devil's Advocate is one of them;
 * - the **Guardians** (`guardian`): they defend and enhance what works, contest the changes that make the work worse, answer the Provocateurs and
 *   propose coherent innovations. A Guardian is not an auditor: the auditors check criteria with evidence (the Custodians are auditors); a Guardian
 *   takes part creatively and never returns findings.
 *
 * These names are the role names of the editorial engine (`EDITORIAL_ROLES`), the families of the profiles, the groups of the ideas journal and the
 * prefixes of the ids. The old names (`wildcard`, `sentinel`, `weaver`) are read only to migrate or to read what was written before (D10): see
 * `teamFamilyOf` and `resolveTeamRef`.
 */

export type TeamFamily = "provocateur" | "guardian";
export const PROVOCATEUR_ROLE = "provocateur" as const;
export const GUARDIAN_ROLE = "guardian" as const;
/** The families, in the order the interface shows them. */
export const TEAM_FAMILIES: readonly TeamFamily[] = [PROVOCATEUR_ROLE, GUARDIAN_ROLE];

/** The folder of a family's profiles in a book (and in a saga): `provocateurs/<slug>.md`, `guardians/<slug>.md`. */
export const TEAM_FAMILY_DIRECTORIES: Readonly<Record<TeamFamily, string>> = Object.freeze({ provocateur: "provocateurs", guardian: "guardians" });
/** The `type` of the frontmatter of a family's profile file. */
export const TEAM_FAMILY_FILE_TYPES: Readonly<Record<TeamFamily, string>> = Object.freeze({ provocateur: "provocateur", guardian: "guardian" });
/** The router's task each family is asked through, unless a profile names its own (`TeamProfile.capability`). */
export const TEAM_FAMILY_CAPABILITIES: Readonly<Record<TeamFamily, string>> = Object.freeze({ provocateur: PROVOCATEURS_CAPABILITY, guardian: GUARDIANS_CAPABILITY });

/** The workflows a voice may take part in (mandate 2 §4: «attivazione … per workflow»). A profile without a list takes part in all of them. */
export const TEAM_WORKFLOWS = ["design", "scripting", "writing", "review"] as const;
export type TeamWorkflow = (typeof TEAM_WORKFLOWS)[number];

/** The prefix of the ids of the old container, read only to migrate (D10). */
export const LEGACY_TEAM_ID_PREFIX = "wildcard:";
/** The old folder of the voices of a book, read only to migrate (D10). */
export const LEGACY_TEAM_DIRECTORY = "wildcards";
/** The old router task both families shared: its route is copied to each family that has none (the migration of the settings). */
export const LEGACY_TEAM_CAPABILITY = "wildcards";
/** The old Copilot tool that asked the voices, and the tools that replace it: a setting of the old one is copied to each new one that has none. */
export const LEGACY_TEAM_COPILOT_TOOLS: Readonly<Record<string, readonly string[]>> = Object.freeze({ "ask-wildcards": Object.freeze(["ask-provocateurs", "ask-guardians"]) });

/**
 * The family a group, a role or a family name says, the old names read as aliases: `sentinel` (the old checking group) and `weaver` (the old fixed
 * role of the creative weaving, now the Guardian «Plot weaver») are Guardians; `wildcard` alone says nothing about the family (`fallback`).
 */
export function teamFamilyOf(value: unknown, fallback?: TeamFamily): TeamFamily | undefined {
  if (typeof value !== "string") return fallback;
  const name = value.trim().toLowerCase();
  if (name === "provocateur" || name === "provocateurs") return "provocateur";
  if (name === "guardian" || name === "guardians" || name === "sentinel" || name === "sentinels" || name === "weaver") return "guardian";
  return fallback;
}

/** Whether a role (of a run, of the memory) is one of the two families, the old names included. */
export function isTeamRole(value: unknown): boolean {
  return teamFamilyOf(value) !== undefined;
}

/** The id of a family's profile: `provocateur:<slug>` for a built-in one, `provocateur:custom:<key>` for one of the author's. */
export function teamProfileId(family: TeamFamily, key: string, custom = false): string {
  return `${family}:${custom ? "custom:" : ""}${key}`;
}

/** The family and the key of an id of the new kind (`guardian:custom:x` → guardian, `x`, custom), or null. */
export function parseTeamProfileId(id: string): { family: TeamFamily; key: string; custom: boolean } | null {
  const match = /^(provocateur|guardian):(custom:)?([\p{L}\p{N}][\p{L}\p{N}._-]{0,99})$/u.exec(id.trim());
  if (!match) return null;
  return { family: match[1] as TeamFamily, key: match[3], custom: Boolean(match[2]) };
}

/** The family of the old built-in voices by slug: the nine provocateurs stay Provocateurs, the five sentinels are Guardians. */
export const LEGACY_BUILTIN_FAMILIES: Readonly<Record<string, TeamFamily>> = Object.freeze({
  subversive: "provocateur",
  "devils-advocate": "provocateur",
  "cliche-hunter": "provocateur",
  "twist-engineer": "provocateur",
  "genre-guest": "provocateur",
  naive: "provocateur",
  antagonist: "provocateur",
  "chaos-maker": "provocateur",
  poet: "provocateur",
  "ledger-keeper": "guardian",
  "continuity-keeper": "guardian",
  "secrets-guardian": "guardian",
  "domain-expert": "guardian",
  "moral-stress-test": "guardian",
});

/**
 * An id as the new model names it, from any id or slug a file, a run, a journal or a setting may hold (D10):
 * - `provocateur:…` / `guardian:…`: as it is;
 * - `wildcard:<slug>` of an old built-in voice: the family of that voice (`wildcard:poet` → `provocateur:poet`);
 * - `wildcard:custom:<key>`: the author's own, in the family `legacyFamily` says (its old group, read from its file), else a Provocateur;
 * - `weaver` (the old fixed role): the Guardian «Plot weaver»;
 * - a bare slug of a built-in voice: its id.
 * Null for what is none of these.
 */
export function resolveTeamRef(ref: string, legacyFamily?: TeamFamily): { id: string; family: TeamFamily; key: string; custom: boolean; legacy: boolean } | null {
  const value = typeof ref === "string" ? ref.trim() : "";
  if (!value) return null;
  const current = parseTeamProfileId(value);
  if (current) return { id: teamProfileId(current.family, current.key, current.custom), ...current, legacy: false };
  if (value === "weaver") return { id: "guardian:weaver", family: "guardian", key: "weaver", custom: false, legacy: true };
  const legacy = /^wildcard:(custom:)?([\p{L}\p{N}][\p{L}\p{N}._-]{0,99})$/u.exec(value);
  if (legacy) {
    const key = legacy[2];
    if (!legacy[1] && LEGACY_BUILTIN_FAMILIES[key]) return { id: teamProfileId(LEGACY_BUILTIN_FAMILIES[key], key), family: LEGACY_BUILTIN_FAMILIES[key], key, custom: false, legacy: true };
    const family = legacyFamily ?? "provocateur";
    return { id: teamProfileId(family, key, true), family, key, custom: true, legacy: true };
  }
  if (LEGACY_BUILTIN_FAMILIES[value]) return { id: teamProfileId(LEGACY_BUILTIN_FAMILIES[value], value), family: LEGACY_BUILTIN_FAMILIES[value], key: value, custom: false, legacy: true };
  return null;
}
