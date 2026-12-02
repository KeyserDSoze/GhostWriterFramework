import { stringify } from "yaml";
import { slugify } from "narrarium/slug";
import { REVIEW_CAPABILITY } from "../ai/types.js";
import { isSafeBookPath } from "../book/paths.js";
import type { BookFileChange } from "../book/store.js";
import { clampNumber, isEmptyValue, isMapping, numericValue, quoted, readProfileFile, switchValue } from "../profiles/read.js";
import { BUILTIN_AUDITORS, BUILTIN_AUDITOR_SLUGS } from "./builtin-auditors.js";
import { QUALITY_SEVERITIES, type QualitySeverity } from "./findings.js";
import { canonical, enumOf, textList, textOf, unique } from "./util.js";

/**
 * Auditors: the configurable checks of the Editorial Quality Engine. An auditor is a specialised reviewer with a mandate (its prompt), criteria, a method,
 * the scopes and content types it applies to, what each of its findings must carry, and where it runs (the standalone Audit, the editorial loops). The
 * twenty-one built-in auditors (`BUILTIN_AUDITORS`, the «Custodi» among them) are in English and Italian; a book changes one with a file of its id
 * (`auditors/<slug>.md`, frontmatter and the mandate as body) and adds its own (`auditor:custom:<slug>`); the author's account keeps copies of the same
 * text that every book of the author shares. A file that changes a built-in auditor says only what it changes, so a file of two lines can turn one off.
 *
 * `version` is the revision of what an auditor checks: `serializeAuditor` raises it with every edit of its definition (its mandate, criteria, method,
 * evidence, severity, scopes, content types, genres, secrets, mode, name and description), and a finding made by an older version is stale
 * (`refreshFindingStates`). Its settings are not edits of what it checks: whether and where it runs, its order, its limit of findings, its model task, its
 * blocking policy, its weight and the Guardians whose themes it shares.
 */

/** Where an auditor applies: the saga, the book, a chapter, a scene (a scene file: what the site calls a paragraph) or a passage of a scene. */
export type AuditorScope = "saga" | "book" | "chapter" | "scene" | "paragraph";
export const AUDITOR_SCOPES: readonly AuditorScope[] = ["saga", "book", "chapter", "scene", "paragraph"];

/** What an auditor reads: the Synopsis, the design of a chapter, the prose, the research. */
/** What an auditor checks: a Synopsis, a design, prose, research — or a Script (the direction of a scene: its events, staging, obligations, secrets). */
export type AuditorContentType = "synopsis" | "design" | "prose" | "research" | "script";
export const AUDITOR_CONTENT_TYPES: readonly AuditorContentType[] = ["synopsis", "design", "prose", "research", "script"];

/** What each finding of an auditor must carry: a verbatim quote of the text, a reference to where the problem is, or nothing more (it may be general). */
export type AuditorEvidence = "quote" | "reference" | "general";
export const AUDITOR_EVIDENCE_KINDS: readonly AuditorEvidence[] = ["quote", "reference", "general"];

/** What an auditor knows of the secrets: what the text may know (`threshold`), or what the author knows (`author`, to catch spoilers). */
export type AuditorSecretsAccess = "threshold" | "author";
export const AUDITOR_SECRETS_ACCESS: readonly AuditorSecretsAccess[] = ["threshold", "author"];

/** An auditor checks (`verify`), or checks and proposes (`verify_and_propose`): its proposals are recorded apart from its findings, never as defects. */
export type AuditorMode = "verify" | "verify_and_propose";
export const AUDITOR_MODES: readonly AuditorMode[] = ["verify", "verify_and_propose"];

export const AUDITOR_DIRECTORY = "auditors";
export const AUDITOR_FILE_TYPE = "auditor";
/** The most findings an auditor may give in one call. */
export const AUDITOR_MAX_FINDINGS = 50;
export const AUDITOR_DEFAULT_MAX_FINDINGS = 10;
/** The most criteria and categories a file should give, and the longest mandate: a file over them has a warning and is not run. */
export const AUDITOR_MAX_CRITERIA = 40;
export const AUDITOR_MAX_CATEGORIES = 40;
export const AUDITOR_MANDATE_MAX_CHARS = 12_000;
export const AUDITOR_CRITERION_ID_MAX_CHARS = 80;

/** One criterion of an auditor: its id (cited by its findings), its name and what it weighs. */
export interface AuditorCriterion {
  id: string;
  name: string;
  description: string;
}

/** The severity an auditor gives by default, and the one from which its findings block when a policy makes the auditor blocking. */
export interface AuditorSeverityPolicy {
  default: QualitySeverity;
  blockingFrom?: QualitySeverity;
}

/** Where an auditor runs when no auditor is named: in the standalone Audit, in the editorial loops. */
export interface AuditorActivation {
  standalone: boolean;
  loop: boolean;
}

/** An auditor as the engine uses it: its definition, its settings, and where it was read from. */
export interface AuditorProfile {
  /** `auditor:<slug>` for a built-in one, `auditor:custom:<slug>` for the author's own. */
  id: string;
  slug: string;
  /** The revision of what it checks: raised with every edit of its definition. */
  version: number;
  name: string;
  description: string;
  /** The prompt of the auditor: the body of its file. */
  mandate: string;
  categories: string[];
  criteria: AuditorCriterion[];
  methodology: string;
  evidence: AuditorEvidence;
  severity: AuditorSeverityPolicy;
  scopes: AuditorScope[];
  contentTypes: AuditorContentType[];
  secrets: AuditorSecretsAccess;
  activation: AuditorActivation;
  mode: AuditorMode;
  /** The task of the AI router it is asked through. */
  capability: string;
  maxFindings: number;
  /** Its findings block only when a policy says so: this is that policy for the auditor. */
  blocking: boolean;
  /** Whether it gives scores (most auditors do not). */
  scoring: boolean;
  weight?: number;
  /** The genres it is for; any genre when absent or empty. */
  genres?: string[];
  /**
   * The slugs of the Guardians whose themes it shares (`AUDITOR_RELATED_GUARDIANS`): a hint for the interface, never a reason to skip a Guardian (B37).
   */
  covers?: string[];
  enabled: boolean;
  builtin: boolean;
  /** Its priority and place in lists: lower first. */
  order: number;
  language: string;
  /** The keys of the frontmatter this version does not know, written back as they were. */
  extra?: Record<string, unknown>;
  /** Where it was read from: the built-in list, the author's account, the book, or the book's evaluation style (`migration.ts`). */
  source?: "builtin" | "account" | "book" | "evaluation-style";
  path?: string;
  /** The hash of the file it was read from (`expectedHash` when the file is deleted or replaced). */
  hash?: string;
  /** The fields its file set (`parseAuditor`): a file that changes an auditor of a lower layer changes only these. Absent: every field is its own. */
  fields?: string[];
  /** What is wrong with the file, each problem naming it; an auditor with warnings is never run. */
  warnings?: string[];
  /** For an auditor made from an evaluation style: the style, its file and whether the book selected it. */
  evaluationStyle?: { id: string; path: string; selected: boolean };
}

/**
 * The fields of the definition of an auditor, what makes its findings what they are: an edit of any of them is a new version, and the findings of the
 * older one become stale.
 */
const DEFINITION_FIELDS = [
  "name", "description", "mandate", "categories", "criteria", "methodology", "evidence", "severity", "scopes", "contentTypes", "secrets", "mode", "genres",
] as const;

/** The fields a file sets beside the definition: whether, where and how often it runs, its policy, its place and its language. */
const SETTING_FIELDS = ["enabled", "order", "activation", "language", "capability", "maxFindings", "blocking", "scoring", "weight", "covers"] as const;

type ProfileField = (typeof DEFINITION_FIELDS)[number] | (typeof SETTING_FIELDS)[number] | "version";

/** The frontmatter key of each field, in the order of a file. */
const FIELD_KEYS: ReadonlyArray<[ProfileField, string]> = [
  ["version", "version"], ["name", "name"], ["description", "description"], ["categories", "categories"], ["criteria", "criteria"], ["methodology", "methodology"],
  ["evidence", "evidence"], ["severity", "severity"], ["scopes", "scopes"], ["contentTypes", "content_types"], ["secrets", "secrets"], ["activation", "activation"],
  ["mode", "mode"], ["capability", "capability"], ["maxFindings", "max_findings"], ["blocking", "blocking"], ["scoring", "scoring"], ["weight", "weight"],
  ["genres", "genres"], ["covers", "covers"], ["enabled", "enabled"], ["order", "order"], ["language", "language"],
];

/** The keys an auditor file has: anything else is kept as `extra`. Both spellings of the keys of two words are read. */
const KNOWN_KEYS = new Set([
  "type", "id", "version", "name", "description", "categories", "criteria", "methodology", "evidence", "severity", "scopes", "content_types", "contentTypes",
  "secrets", "activation", "mode", "capability", "max_findings", "maxFindings", "blocking", "scoring", "weight", "genres", "covers", "enabled", "builtin",
  "order", "language",
]);

const ID_PATTERN = /^auditor:(custom:)?([a-z0-9][a-z0-9-]{0,79})$/;

/** The parts of an auditor id, or `null` for what is not one (or would name an unsafe file). */
function auditorIdParts(id: unknown): { custom: boolean; slug: string } | null {
  if (typeof id !== "string") return null;
  const match = ID_PATTERN.exec(id.trim());
  if (!match) return null;
  const custom = Boolean(match[1]);
  if (!custom && match[2] === "custom") return null;
  return isSafeBookPath(`${AUDITOR_DIRECTORY}/${match[2]}.md`) ? { custom, slug: match[2] } : null;
}

/** A slug that is a safe file name of `auditors/`: lower-case letters, digits and dashes, not starting with a dash, at most 80 characters. */
export function isValidAuditorSlug(slug: string): boolean {
  return typeof slug === "string" && /^[a-z0-9][a-z0-9-]{0,79}$/.test(slug) && isSafeBookPath(`${AUDITOR_DIRECTORY}/${slug}.md`);
}

/** Whether an id names a built-in auditor. */
export function isBuiltinAuditorId(id: string): boolean {
  const parts = auditorIdParts(id);
  return Boolean(parts && !parts.custom && BUILTIN_AUDITOR_SLUGS.includes(parts.slug));
}

/**
 * The one file an auditor id may be read from and written to: `auditors/<slug>.md` for `auditor:<slug>` (a file that changes a built-in auditor) and
 * for `auditor:custom:<slug>`. Anything else — another kind of id, a traversal, a name a file system would read otherwise — is `null`.
 */
export function auditorPath(id: unknown): string | null {
  const parts = auditorIdParts(id);
  return parts ? `${AUDITOR_DIRECTORY}/${parts.slug}.md` : null;
}

/** The auditor files of a book, from the list of its files. */
export function auditorFilePaths(paths: Iterable<string>): string[] {
  return [...paths].filter((path) => /^auditors\/[^/]+\.md$/.test(path)).sort();
}

function slugOfPath(path: string | undefined): string | null {
  const match = path ? /^auditors\/([^/]+)\.md$/.exec(path) : null;
  return match && isValidAuditorSlug(match[1]) ? match[1] : null;
}

function localizedLanguage(language?: string): "it" | "en" {
  return language?.toLowerCase().startsWith("it") ? "it" : "en";
}

/** The built-in auditors in a language (English unless it is Italian), in their order of presentation. */
export function builtinAuditors(language?: string): AuditorProfile[] {
  const lang = localizedLanguage(language);
  return BUILTIN_AUDITORS.map((entry) => {
    const text = entry[lang];
    return {
      id: `auditor:${entry.slug}`,
      slug: entry.slug,
      version: entry.version,
      name: text.name,
      description: text.description,
      mandate: text.mandate,
      categories: [...entry.categories],
      criteria: entry.criteria.map((id, index) => ({ id, name: text.criteria[index]?.name ?? id, description: text.criteria[index]?.description ?? "" })),
      methodology: text.methodology,
      evidence: entry.evidence,
      severity: { ...entry.severity },
      scopes: [...entry.scopes],
      contentTypes: [...entry.contentTypes],
      secrets: entry.secrets ?? "threshold",
      activation: entry.activation ? { ...entry.activation } : { standalone: true, loop: true },
      mode: entry.mode ?? "verify",
      capability: REVIEW_CAPABILITY,
      maxFindings: entry.maxFindings,
      blocking: false,
      scoring: entry.scoring ?? false,
      ...(entry.weight !== undefined ? { weight: entry.weight } : {}),
      ...(entry.covers?.length ? { covers: [...entry.covers] } : {}),
      enabled: true,
      builtin: true,
      order: entry.order,
      language: lang,
      source: "builtin" as const,
      warnings: [],
    };
  });
}

function builtinFor(id: string, language?: string): AuditorProfile | null {
  if (!isBuiltinAuditorId(id)) return null;
  return builtinAuditors(language).find((profile) => profile.id === id) ?? null;
}

// ─── Reading a file ─────────────────────────────────────────────────────────────────────────────────────────────────────

type Warn = (message: string) => void;

function readCriteria(value: unknown, warn: Warn): AuditorCriterion[] {
  if (isEmptyValue(value)) return [];
  const criteria: AuditorCriterion[] = [];
  const seen = new Set<string>();
  const add = (rawId: string, name: string, description: string) => {
    const id = (rawId.trim() || slugify(name) || name.trim().toLowerCase()).slice(0, AUDITOR_CRITERION_ID_MAX_CHARS);
    if (!id) return;
    if (seen.has(id)) {
      warn(`the criterion ${id} appears twice: the second is not read`);
      return;
    }
    seen.add(id);
    criteria.push({ id, name: name.trim() || id, description: description.trim() });
  };
  const fromEntry = (key: string, entry: unknown) => {
    if (isMapping(entry)) add(textOf(entry.id) || key, textOf(entry.name) || key, textOf(entry.description));
    else add(key, key, textOf(entry));
  };
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === "string" || typeof item === "number") {
        const text = String(item).trim();
        const colon = text.indexOf(": ");
        const name = colon > 0 ? text.slice(0, colon).trim() : text;
        if (name) add("", name, colon > 0 ? text.slice(colon + 2) : "");
      } else if (isMapping(item) && ["id", "name", "description"].some((key) => key in item)) {
        const name = textOf(item.name) || textOf(item.id);
        if (!name) warn(`a criterion has neither an id nor a name (${quoted(item)}): it is not read`);
        else add(textOf(item.id), name, textOf(item.description));
      } else if (isMapping(item) && Object.keys(item).length === 1) {
        const [key] = Object.keys(item);
        fromEntry(key, item[key]);
      } else if (item !== null && item !== undefined) {
        warn(`a criterion cannot be read (${quoted(item)}): it is not read`);
      }
    }
  } else if (isMapping(value)) {
    for (const [key, entry] of Object.entries(value)) if (key.trim()) fromEntry(key.trim(), entry);
  } else {
    warn(`criteria must be a list of criteria (${quoted(value)} is not one): no criterion is read`);
  }
  if (criteria.length > AUDITOR_MAX_CRITERIA) warn(`criteria gives ${criteria.length} criteria, more than ${AUDITOR_MAX_CRITERIA}`);
  return criteria;
}

/** The options of `parseAuditor`: the path of the file (it gives the slug), the id it is selected as, the hash of the file, and where it comes from. */
export interface ParseAuditorOptions {
  path?: string;
  id?: string;
  hash?: string;
  source?: AuditorProfile["source"];
}

/**
 * An auditor from its file (`auditors/<slug>.md`, or the same text in the author's account). It never throws: YAML that cannot be read, a value of a
 * closed list that is none of its values, a number or a switch that is not one, a list that is not one are warnings that name the file, and the value is
 * then the default. The name of the file wins over an id that names another file; a file named after a built-in auditor, without an id, changes that one.
 * Keys this version does not know are kept in `extra`; `fields` says which fields the file set.
 */
export function parseAuditor(raw: string | null | undefined, options: ParseAuditorOptions = {}): AuditorProfile {
  const pathSlug = slugOfPath(options.path);
  const optionId = auditorIdParts(options.id);
  const file = options.path ?? (optionId ? auditorPath(options.id) : null) ?? `${AUDITOR_DIRECTORY}/auditor.md`;
  const { frontmatter, body, warnings, warn } = readProfileFile(file, typeof raw === "string" ? raw : "");
  const fileIdText = typeof frontmatter.id === "string" ? frontmatter.id.trim() : "";
  const fileId = auditorIdParts(fileIdText);

  let slug: string;
  let id: string;
  if (optionId) {
    slug = optionId.slug;
    id = options.id!.trim();
    if (fileIdText && fileIdText !== id) warn(`id «${fileIdText}» is not the id this auditor is read as (${id}): ${id} is used`);
  } else if (pathSlug) {
    slug = pathSlug;
    if (fileId && fileId.slug === pathSlug) id = fileIdText;
    else {
      id = BUILTIN_AUDITOR_SLUGS.includes(pathSlug) ? `auditor:${pathSlug}` : `auditor:custom:${pathSlug}`;
      if (!isEmptyValue(frontmatter.id)) warn(`id ${quoted(frontmatter.id)} does not name the file ${file}: ${id} is used`);
    }
  } else if (fileId) {
    slug = fileId.slug;
    id = fileIdText;
  } else {
    slug = "auditor";
    id = "auditor:custom:auditor";
    if (!isEmptyValue(frontmatter.id)) warn(`id ${quoted(frontmatter.id)} is not an auditor id: ${id} is used`);
  }

  const fields = new Set<string>();
  const pick = (field: string, ...keys: string[]): unknown => {
    for (const key of keys) {
      if (!isEmptyValue(frontmatter[key])) {
        fields.add(field);
        return frontmatter[key];
      }
    }
    return undefined;
  };
  const text = (field: string, fallback: string, ...keys: string[]): string => {
    const value = pick(field, ...keys);
    if (value === undefined) return fallback;
    const read = textOf(value);
    if (read || typeof value === "string") return read;
    warn(`${keys[0]} must be text (${quoted(value)} is not): ${fallback ? `${fallback} is used` : "it is left empty"}`);
    return fallback;
  };
  const choice = <T extends string>(field: string, allowed: readonly T[], fallback: T, ...keys: string[]): T => {
    const value = pick(field, ...keys);
    if (value === undefined) return fallback;
    const read = enumOf(value, allowed);
    if (read) return read;
    warn(`${keys[0]} ${quoted(value)} is not one of ${allowed.join(", ")}: ${fallback} is used`);
    return fallback;
  };
  const toggle = (field: string, fallback: boolean, key: string): boolean => {
    const value = pick(field, key);
    if (value === undefined) return fallback;
    const read = switchValue(value);
    if (read !== undefined) return read;
    warn(`${key} ${quoted(value)} is neither yes nor no: ${fallback ? "yes" : "no"} is used`);
    return fallback;
  };
  const number = (field: string, key: string, check: (value: number) => string | null): number | undefined => {
    const value = pick(field, ...(key === "max_findings" ? ["max_findings", "maxFindings"] : [key]));
    if (value === undefined) return undefined;
    const read = numericValue(value);
    if (read === undefined) {
      warn(`${key} ${quoted(value)} is not a number: the default is used`);
      return undefined;
    }
    const problem = check(read);
    if (problem) warn(`${key} ${read} ${problem}`);
    return read;
  };
  const list = <T extends string>(field: string, allowed: readonly T[] | null, fallback: T[], ...keys: string[]): T[] => {
    const value = pick(field, ...keys);
    if (value === undefined) return fallback;
    const read = textList(value);
    if (read === null) {
      warn(`${keys[0]} must be a list (${quoted(value)} is not one): ${fallback.length ? fallback.join(", ") : "nothing"} is used`);
      return fallback;
    }
    if (!allowed) return unique(read) as T[];
    const known: T[] = [];
    const unknown: string[] = [];
    for (const entry of read) {
      const named = enumOf(entry, allowed);
      if (named) known.push(named);
      else unknown.push(entry);
    }
    if (unknown.length) warn(`${keys[0]} names what is not one of ${allowed.join(", ")} (${unknown.join(", ")}): ${unknown.length === 1 ? "it is" : "they are"} left out`);
    if (!known.length) return fallback;
    return unique(known);
  };

  const severity: AuditorSeverityPolicy = { default: "medium" };
  const rawSeverity = frontmatter.severity;
  if (isMapping(rawSeverity)) {
    if (!isEmptyValue(rawSeverity.default)) {
      fields.add("severity.default");
      const read = enumOf(rawSeverity.default, QUALITY_SEVERITIES);
      if (read) severity.default = read;
      else warn(`severity.default ${quoted(rawSeverity.default)} is not one of ${QUALITY_SEVERITIES.join(", ")}: medium is used`);
    }
    const blocking = isEmptyValue(rawSeverity.blocking_from) ? rawSeverity.blockingFrom : rawSeverity.blocking_from;
    if (!isEmptyValue(blocking)) {
      fields.add("severity.blockingFrom");
      const read = enumOf(blocking, QUALITY_SEVERITIES);
      if (read) severity.blockingFrom = read;
      else warn(`severity.blocking_from ${quoted(blocking)} is not one of ${QUALITY_SEVERITIES.join(", ")}: it is left out`);
    }
  } else if (!isEmptyValue(rawSeverity)) {
    fields.add("severity.default");
    const read = enumOf(rawSeverity, QUALITY_SEVERITIES);
    if (read) severity.default = read;
    else warn(`severity ${quoted(rawSeverity)} is not one of ${QUALITY_SEVERITIES.join(", ")}: medium is used`);
  }

  const activation: AuditorActivation = { standalone: true, loop: true };
  const rawActivation = frontmatter.activation;
  if (isMapping(rawActivation)) {
    for (const key of ["standalone", "loop"] as const) {
      if (isEmptyValue(rawActivation[key])) continue;
      fields.add(`activation.${key}`);
      const read = switchValue(rawActivation[key]);
      if (read === undefined) warn(`activation.${key} ${quoted(rawActivation[key])} is neither yes nor no: yes is used`);
      else activation[key] = read;
    }
  } else if (!isEmptyValue(rawActivation)) {
    warn(`activation must say standalone and loop (${quoted(rawActivation)} does not): both are on`);
  }

  const criteriaValue = pick("criteria", "criteria");
  const criteria = criteriaValue === undefined ? [] : readCriteria(criteriaValue, warn);
  const categories = list<string>("categories", null, [], "categories").map((category) => category.toLowerCase().replace(/[\s_]+/g, "-"));
  if (categories.length > AUDITOR_MAX_CATEGORIES) warn(`categories gives ${categories.length} categories, more than ${AUDITOR_MAX_CATEGORIES}`);

  const maxFindingsRead = number("maxFindings", "max_findings", (value) => (value < 1 || value > AUDITOR_MAX_FINDINGS || !Number.isInteger(value) ? `is not a whole number from 1 to ${AUDITOR_MAX_FINDINGS}: it is brought into that range` : null));
  const versionRead = number("version", "version", (value) => (value < 1 || !Number.isInteger(value) ? "is not a whole number from 1: 1 is used" : null));
  const orderRead = number("order", "order", () => null);
  const weightRead = number("weight", "weight", (value) => (value <= 0 ? "is not above zero: it is left out" : null));
  const mandate = body.trim();
  if (mandate) fields.add("mandate");
  if (mandate.length > AUDITOR_MANDATE_MAX_CHARS) warn(`the mandate is ${mandate.length} characters long, more than ${AUDITOR_MANDATE_MAX_CHARS}: shorten it`);
  const genres = pick("genres", "genres") === undefined ? undefined : list<string>("genres", null, [], "genres");
  const covers = pick("covers", "covers") === undefined ? undefined : list<string>("covers", null, [], "covers");

  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(frontmatter)) if (!KNOWN_KEYS.has(key)) extra[key] = value;

  const profile: AuditorProfile = {
    id,
    slug,
    version: versionRead !== undefined && Number.isInteger(versionRead) && versionRead >= 1 ? versionRead : 1,
    name: text("name", slug, "name"),
    description: text("description", "", "description"),
    mandate,
    categories,
    criteria,
    methodology: text("methodology", "", "methodology"),
    evidence: choice("evidence", AUDITOR_EVIDENCE_KINDS, "quote", "evidence"),
    severity,
    scopes: list("scopes", AUDITOR_SCOPES, ["chapter", "scene"], "scopes"),
    contentTypes: list("contentTypes", AUDITOR_CONTENT_TYPES, ["prose"], "content_types", "contentTypes"),
    secrets: choice("secrets", AUDITOR_SECRETS_ACCESS, "threshold", "secrets"),
    activation,
    mode: choice("mode", AUDITOR_MODES, "verify", "mode"),
    capability: text("capability", REVIEW_CAPABILITY, "capability") || REVIEW_CAPABILITY,
    maxFindings: maxFindingsRead === undefined ? AUDITOR_DEFAULT_MAX_FINDINGS : clampNumber(maxFindingsRead, 1, AUDITOR_MAX_FINDINGS),
    blocking: toggle("blocking", false, "blocking"),
    scoring: toggle("scoring", false, "scoring"),
    ...(weightRead !== undefined && weightRead > 0 ? { weight: weightRead } : {}),
    ...(genres !== undefined ? { genres } : {}),
    ...(covers !== undefined ? { covers } : {}),
    enabled: toggle("enabled", true, "enabled"),
    builtin: !auditorIdParts(id)?.custom && BUILTIN_AUDITOR_SLUGS.includes(slug),
    order: orderRead ?? 1000,
    language: text("language", "en", "language"),
    ...(Object.keys(extra).length ? { extra } : {}),
    ...(options.source ? { source: options.source } : {}),
    path: options.path ?? auditorPath(id) ?? file,
    ...(options.hash ? { hash: options.hash } : {}),
    fields: [...fields],
    warnings,
  };
  return profile;
}

// ─── Writing a file ─────────────────────────────────────────────────────────────────────────────────────────────────────

function fieldValue(profile: AuditorProfile, field: string): unknown {
  switch (field) {
    case "severity.default": return profile.severity.default;
    case "severity.blockingFrom": return profile.severity.blockingFrom;
    case "activation.standalone": return profile.activation.standalone;
    case "activation.loop": return profile.activation.loop;
    default: return (profile as unknown as Record<string, unknown>)[field];
  }
}

/** Whether two profiles check the same thing: the same definition (their version, whether they run, their order and language aside). */
function sameDefinition(left: AuditorProfile, right: AuditorProfile): boolean {
  return DEFINITION_FIELDS.every((field) => canonical(fieldValue(left, field)) === canonical(fieldValue(right, field)));
}

/** The frontmatter value of a field, as a file writes it. */
function frontmatterValue(profile: AuditorProfile, field: ProfileField): unknown {
  switch (field) {
    case "severity": return { default: profile.severity.default, ...(profile.severity.blockingFrom ? { blocking_from: profile.severity.blockingFrom } : {}) };
    case "activation": return { standalone: profile.activation.standalone, loop: profile.activation.loop };
    case "criteria": return profile.criteria.map((criterion) => ({ id: criterion.id, name: criterion.name, description: criterion.description }));
    case "maxFindings": return clampNumber(profile.maxFindings, 1, AUDITOR_MAX_FINDINGS);
    case "mandate": return undefined;
    default: {
      const value = (profile as unknown as Record<string, unknown>)[field];
      return Array.isArray(value) ? [...value] : value;
    }
  }
}

function render(frontmatter: Record<string, unknown>, body: string): string {
  const yaml = stringify(frontmatter).trimEnd();
  const text = body.trim();
  return text ? `---\n${yaml}\n---\n\n${text}\n` : `---\n${yaml}\n---\n`;
}

/** A profile with the fields a layer set over a lower one (or every field of the layer when it does not say which). */
function overlay(base: AuditorProfile, layer: AuditorProfile, source?: AuditorProfile["source"]): AuditorProfile {
  const set = layer.fields ? new Set(layer.fields) : null;
  const has = (field: string) => !set || set.has(field);
  const merged: AuditorProfile = { ...base };
  const target = merged as unknown as Record<string, unknown>;
  const from = layer as unknown as Record<string, unknown>;
  for (const field of [...DEFINITION_FIELDS, ...SETTING_FIELDS]) {
    if (field === "severity" || field === "activation") continue;
    if (has(field)) {
      if (from[field] === undefined) delete target[field];
      else target[field] = Array.isArray(from[field]) ? [...(from[field] as unknown[])] : from[field];
    }
  }
  const severitySet = has("severity") || has("severity.default");
  const blockingSet = has("severity") || has("severity.blockingFrom");
  const blockingFrom = blockingSet ? layer.severity.blockingFrom : base.severity.blockingFrom;
  merged.severity = { default: severitySet ? layer.severity.default : base.severity.default, ...(blockingFrom ? { blockingFrom } : {}) };
  merged.activation = {
    standalone: has("activation") || has("activation.standalone") ? layer.activation.standalone : base.activation.standalone,
    loop: has("activation") || has("activation.loop") ? layer.activation.loop : base.activation.loop,
  };
  merged.criteria = merged.criteria.map((criterion) => ({ ...criterion }));
  // The version: the layer's when it says one above the lower layer's; an edit of the definition that does not say one is a new version all the same.
  const layerVersion = has("version") ? layer.version : undefined;
  const changes = !sameDefinition(merged, base);
  let version = Math.max(base.version, layerVersion ?? 0);
  if (changes && (layerVersion === undefined || layerVersion <= base.version)) version = base.version + 1;
  merged.version = version;
  merged.id = base.id;
  merged.slug = base.slug;
  merged.builtin = base.builtin;
  if (source) merged.source = source;
  if (layer.path) merged.path = layer.path;
  if (layer.hash) merged.hash = layer.hash;
  else delete merged.hash;
  const warnings = [...(base.warnings ?? []), ...(layer.warnings ?? [])];
  merged.warnings = warnings;
  if (base.extra || layer.extra) merged.extra = { ...base.extra, ...layer.extra };
  delete merged.fields;
  return merged;
}

/** Options of `serializeAuditor`: the profile of the lower layers the file changes (the built-in one by default), for a file of another layer. */
export interface SerializeAuditorOptions {
  below?: AuditorProfile | null;
}

/**
 * The file of an auditor. Its version is kept when its definition did not change from what is there (`existing`, the file as it is, over the built-in one
 * it changes), and raised by one with every edit of it; an edit of its settings only (whether and where it runs, its order, its limit, its model task, its
 * policy, its weight, its language) keeps the version. The file of the author's own auditor says everything; the file that changes a built-in one says
 * only what differs from it (an unchanged built-in is a file of two lines), so that what a later release improves in it still reaches the book. Keys this
 * version does not know are written back.
 */
export function serializeAuditor(profile: AuditorProfile, existing?: string | null, options: SerializeAuditorOptions = {}): string {
  const below = options.below === undefined ? builtinFor(profile.id, profile.language) : options.below;
  const path = profile.path && /^auditors\/[^/]+\.md$/.test(profile.path) ? profile.path : auditorPath(profile.id) ?? undefined;
  const before = existing ? (below ? overlay(below, parseAuditor(existing, { path, id: profile.id })) : parseAuditor(existing, { path, id: profile.id })) : below;
  const ownVersion = Number.isInteger(profile.version) && profile.version >= 1 ? profile.version : 1;
  const version = before ? (sameDefinition(profile, before) ? Math.max(ownVersion, before.version) : Math.max(ownVersion, before.version + 1)) : ownVersion;
  const frontmatter: Record<string, unknown> = { type: AUDITOR_FILE_TYPE, id: profile.id };
  if (below) {
    if (!sameDefinition(profile, below)) frontmatter.version = version;
    for (const [field, key] of FIELD_KEYS) {
      if (field === "version") continue;
      if (canonical(frontmatterValue(profile, field)) !== canonical(frontmatterValue(below, field))) frontmatter[key] = frontmatterValue(profile, field);
    }
  } else {
    for (const [field, key] of FIELD_KEYS) {
      const value = field === "version" ? version : frontmatterValue(profile, field);
      if (value !== undefined) frontmatter[key] = value;
      if (field === "order") frontmatter.builtin = profile.builtin;
    }
  }
  for (const [key, value] of Object.entries(profile.extra ?? {})) if (!(key in frontmatter) && !KNOWN_KEYS.has(key)) frontmatter[key] = value;
  return render(frontmatter, below && profile.mandate.trim() === below.mandate.trim() ? "" : profile.mandate);
}

// ─── Layers ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The auditors in force: the built-in ones, then the author's account, then the book, each layer changing an auditor of the layers below by its id (only
 * the fields its file set; a built-in one stays built-in) and adding its own. A layer that changes the definition is a new version of it. Sorted by
 * order, then id.
 */
export function mergeAuditors(layers: { builtins?: readonly AuditorProfile[]; account?: readonly AuditorProfile[]; book?: readonly AuditorProfile[] } = {}): AuditorProfile[] {
  const byId = new Map<string, AuditorProfile>();
  for (const profile of layers.builtins ?? builtinAuditors()) byId.set(profile.id, { ...profile, source: profile.source ?? "builtin" });
  for (const [source, profiles] of [["account", layers.account ?? []], ["book", layers.book ?? []]] as const) {
    for (const profile of profiles) {
      const base = byId.get(profile.id);
      if (base) {
        byId.set(profile.id, overlay(base, profile, source));
      } else {
        const own: AuditorProfile = { ...profile, builtin: false, source };
        delete own.fields;
        byId.set(profile.id, own);
      }
    }
  }
  return [...byId.values()].sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));
}

/** What resetting an auditor gives: the layer without the override, the deletion of its file, or why there is nothing to reset. */
export interface AuditorReset {
  layer: AuditorProfile[];
  changes: BookFileChange[];
  problems: string[];
}

/**
 * The layer (the book's files, or the account's) without its override of an auditor of the layers below (the built-in ones by default), and the deletion
 * of the file that held it (guarded by its hash when the profile was read with one). An auditor of the author's own is not an override: it is deleted, not
 * reset.
 */
export function resetAuditor(layer: readonly AuditorProfile[], id: string, below: readonly AuditorProfile[] = builtinAuditors()): AuditorReset {
  const removed = layer.filter((profile) => profile.id === id);
  if (!removed.length) return { layer: [...layer], changes: [], problems: [`there is no override of ${id} here: nothing to reset`] };
  if (!below.some((profile) => profile.id === id)) return { layer: [...layer], changes: [], problems: [`${id} is not an override: it is an auditor of the author's own; delete it instead`] };
  const changes: BookFileChange[] = [];
  const problems: string[] = [];
  for (const profile of removed) {
    const path = profile.path && /^auditors\/[^/]+\.md$/.test(profile.path) && isSafeBookPath(profile.path) ? profile.path : auditorPath(id);
    if (!path) problems.push(`${id} has no file that can be deleted`);
    else changes.push({ path, content: null, ...(profile.hash ? { expectedHash: profile.hash } : {}) });
  }
  return { layer: layer.filter((profile) => profile.id !== id), changes, problems };
}

/**
 * A copy of an auditor as one of the author's own (`auditor:custom:<slug>`, version 1, enabled), with every field of its definition. A slug that is not a
 * safe file name is made one from its words; a slug of a built-in auditor gets `-copy`, so that a copy never takes the file of a built-in one.
 */
export function cloneAuditor(profile: AuditorProfile, slug: string): AuditorProfile {
  let safe = typeof slug === "string" ? slug.trim().toLowerCase() : "";
  if (!isValidAuditorSlug(safe)) safe = (slugify(String(slug ?? "")) || `${profile.slug}-copy`).slice(0, 80).replace(/-+$/g, "");
  if (!isValidAuditorSlug(safe)) safe = "auditor-copy";
  if (BUILTIN_AUDITOR_SLUGS.includes(safe)) safe = `${safe}-copy`;
  const copy: AuditorProfile = {
    id: `auditor:custom:${safe}`,
    slug: safe,
    version: 1,
    name: profile.name,
    description: profile.description,
    mandate: profile.mandate,
    categories: [...profile.categories],
    criteria: profile.criteria.map((criterion) => ({ ...criterion })),
    methodology: profile.methodology,
    evidence: profile.evidence,
    severity: { ...profile.severity },
    scopes: [...profile.scopes],
    contentTypes: [...profile.contentTypes],
    secrets: profile.secrets,
    activation: { ...profile.activation },
    mode: profile.mode,
    capability: profile.capability,
    maxFindings: profile.maxFindings,
    blocking: profile.blocking,
    scoring: profile.scoring,
    ...(profile.weight !== undefined ? { weight: profile.weight } : {}),
    ...(profile.genres ? { genres: [...profile.genres] } : {}),
    ...(profile.covers ? { covers: [...profile.covers] } : {}),
    enabled: true,
    builtin: false,
    order: profile.order,
    language: profile.language,
    ...(profile.extra ? { extra: structuredClone(profile.extra) } : {}),
    path: `${AUDITOR_DIRECTORY}/${safe}.md`,
    warnings: [],
  };
  return copy;
}
