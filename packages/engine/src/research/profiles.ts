import { stringify } from "yaml";
import { slugify } from "narrarium/slug";
import { RESEARCHERS_CAPABILITY } from "../ai/types.js";
import { isSafeBookPath } from "../book/paths.js";
import type { BookFileChange, BookStore } from "../book/store.js";
import type { ResearchDepth } from "../editorial/research.js";
import { clampNumber, isEmptyValue, isMapping, numericValue, quoted, readProfileFile, switchValue } from "../profiles/read.js";
import { canonical, enumOf, textList, textOf, unique } from "../quality/util.js";
import { RESEARCH_INTERNAL_KINDS, RESEARCH_MODES, RESEARCH_PROVIDER_IDS, RESEARCH_ROUTABLE_INTENTS, type ResearchInternalKind, type ResearchMode, type ResearchProviderId, type ResearchRoutableIntent } from "./types.js";

/**
 * The Researchers (§11 of the mandate): a family of profiles layered like the Auditors. A researcher has a mandate (the body of its file: its prompt),
 * the prompts of its planning and synthesis, the modes it may work in (`deep` with external sources, `ai-only` with the model alone, `internal` on the
 * book's sources), the allowlist of intents, providers and internal sources it may use, whether it reads result pages, its depth and its limits, the
 * AI Router task it is asked through, whether a human must authorise it, and whether it is on. The built-in «General researcher / Deep Research» is on;
 * the specialised templates are off until the author turns them on. A book changes one with `researchers/<slug>.md` (only what it changes) and adds its
 * own (`researcher:custom:<slug>`); the account, the saga and the run change them the same way, field by field (`mergeResearchers`).
 */

export const RESEARCHER_DIRECTORY = "researchers";
export const RESEARCHER_FILE_TYPE = "researcher";
export const DEFAULT_RESEARCHER_ID = "researcher:deep-research";
/**
 * The AI Router task of the research calls (planning, synthesis, AI-only analysis): the Researchers' own (`RESEARCHERS_CAPABILITY`), which follows the
 * Deep Research's route while the author gives it none — so nothing changes until the author routes it. A researcher may name another.
 */
export const RESEARCH_AI_CAPABILITY = RESEARCHERS_CAPABILITY;
export const RESEARCHER_MANDATE_MAX_CHARS = 12_000;
export const RESEARCHER_PROMPT_MAX_CHARS = 4_000;

/** Whether a researcher may run without the author: `never` asks no one; `always` waits for the author's authorisation before each research. */
export type ResearcherApproval = "never" | "always";
const APPROVALS: readonly ResearcherApproval[] = ["never", "always"];
const DEPTHS: readonly ResearchDepth[] = ["low", "medium", "high"];
const DEPTH_RANK: Record<ResearchDepth, number> = { low: 1, medium: 2, high: 3 };

/** The limits of one research of a researcher: queries, results, sources, pages read, model calls, cost, time. */
export interface ResearcherLimits {
  maxQueries: number;
  maxResultsPerQuery: number;
  maxSources: number;
  maxFetches: number;
  maxCalls: number;
  /** In the currency of the settings; absent: no limit of its own (the run's budget applies). */
  maxCost?: number;
  timeoutMs: number;
  providerTimeoutMs: number;
}

export interface ResearcherProfile {
  /** `researcher:<slug>` for a built-in one, `researcher:custom:<slug>` for the author's own. */
  id: string;
  slug: string;
  /** The revision of what it does: raised with every edit of its definition. */
  version: number;
  name: string;
  description: string;
  /** Its prompt: the body of its file. */
  mandate: string;
  /** The fields it knows (history, geography, the book's universe…): what the Director reads to choose it. */
  domains: string[];
  /** Extra instructions for the planning of the queries and for the synthesis, after the engine's own. */
  prompts: { planning?: string; synthesis?: string };
  modes: ResearchMode[];
  defaultMode: ResearchMode;
  intents: ResearchRoutableIntent[];
  providers: ResearchProviderId[];
  /** Whether it reads the pages of its results (where the host can). */
  fetchPages: boolean;
  internalSources: ResearchInternalKind[];
  /** What an internal research may read of the secrets: nothing (`never`), or what the author knows (`author`). */
  secrets: "never" | "author";
  depth: ResearchDepth;
  maxDepth: ResearchDepth;
  limits: ResearcherLimits;
  capability: string;
  approval: ResearcherApproval;
  enabled: boolean;
  builtin: boolean;
  order: number;
  language: string;
  extra?: Record<string, unknown>;
  source?: "builtin" | "account" | "saga" | "book" | "run";
  path?: string;
  hash?: string;
  /** The fields its file set: a layer changes only these. Absent: every field is its own. */
  fields?: string[];
  /** What is wrong with its file; a researcher with warnings never runs. */
  warnings?: string[];
}

export const DEFAULT_RESEARCHER_LIMITS: Readonly<ResearcherLimits> = Object.freeze({ maxQueries: 6, maxResultsPerQuery: 8, maxSources: 24, maxFetches: 6, maxCalls: 4, timeoutMs: 300_000, providerTimeoutMs: 15_000 });

const LIMIT_KEYS: ReadonlyArray<[keyof ResearcherLimits, string, number, number]> = [
  ["maxQueries", "max_queries", 1, 12],
  ["maxResultsPerQuery", "max_results_per_query", 1, 20],
  ["maxSources", "max_sources", 1, 60],
  ["maxFetches", "max_fetches", 0, 20],
  ["maxCalls", "max_calls", 1, 20],
  ["maxCost", "max_cost", 0, 1_000_000],
  ["timeoutMs", "timeout_ms", 10_000, 3_600_000],
  ["providerTimeoutMs", "provider_timeout_ms", 1_000, 120_000],
];

/** The fields of the definition: an edit of any of them is a new version. */
const DEFINITION_FIELDS = ["name", "description", "mandate", "domains", "prompts", "modes", "intents", "providers", "fetchPages", "internalSources", "secrets"] as const;
/** The fields of its settings: whether and how it runs, not what it is. */
const SETTING_FIELDS = ["defaultMode", "depth", "maxDepth", "limits", "capability", "approval", "enabled", "order", "language"] as const;
type ProfileField = (typeof DEFINITION_FIELDS)[number] | (typeof SETTING_FIELDS)[number];

const FIELD_KEYS: ReadonlyArray<[ProfileField | "version", string]> = [
  ["version", "version"], ["name", "name"], ["description", "description"], ["domains", "domains"], ["modes", "modes"], ["defaultMode", "default_mode"],
  ["intents", "intents"], ["providers", "providers"], ["fetchPages", "fetch_pages"], ["internalSources", "internal_sources"], ["secrets", "secrets"],
  ["depth", "depth"], ["maxDepth", "max_depth"], ["limits", "limits"], ["prompts", "prompts"], ["capability", "capability"], ["approval", "approval"],
  ["enabled", "enabled"], ["order", "order"], ["language", "language"],
];

const KNOWN_KEYS = new Set([
  "type", "id", "version", "name", "description", "domains", "modes", "default_mode", "defaultMode", "intents", "providers", "fetch_pages", "fetchPages",
  "internal_sources", "internalSources", "secrets", "depth", "max_depth", "maxDepth", "limits", "prompts", "planning_prompt", "synthesis_prompt", "capability",
  "approval", "enabled", "builtin", "order", "language",
]);

const ID_PATTERN = /^researcher:(custom:)?([a-z0-9][a-z0-9-]{0,79})$/;

function idParts(id: unknown): { custom: boolean; slug: string } | null {
  if (typeof id !== "string") return null;
  const match = ID_PATTERN.exec(id.trim());
  if (!match) return null;
  const custom = Boolean(match[1]);
  if (!custom && match[2] === "custom") return null;
  return isSafeBookPath(`${RESEARCHER_DIRECTORY}/${match[2]}.md`) ? { custom, slug: match[2] } : null;
}

/** A slug that is a safe file name of `researchers/`. */
export function isValidResearcherSlug(slug: string): boolean {
  return typeof slug === "string" && /^[a-z0-9][a-z0-9-]{0,79}$/.test(slug) && isSafeBookPath(`${RESEARCHER_DIRECTORY}/${slug}.md`);
}

/** The one file a researcher id may be read from and written to (`researchers/<slug>.md`), or `null` for what is not a researcher id. */
export function researcherPath(id: unknown): string | null {
  const parts = idParts(id);
  return parts ? `${RESEARCHER_DIRECTORY}/${parts.slug}.md` : null;
}

/** The researcher files of a book, from the list of its files. */
export function researcherFilePaths(paths: Iterable<string>): string[] {
  return [...paths].filter((path) => /^researchers\/[^/]+\.md$/.test(path)).sort();
}

function slugOfPath(path: string | undefined): string | null {
  const match = path ? /^researchers\/([^/]+)\.md$/.exec(path) : null;
  return match && isValidResearcherSlug(match[1]) ? match[1] : null;
}

// ─── The built-in researchers ───────────────────────────────────────────────────────────────────────────────────────────

interface BuiltinText {
  name: string;
  description: string;
  mandate: string;
}

interface BuiltinResearcher {
  slug: string;
  version: number;
  enabled: boolean;
  order: number;
  domains: string[];
  modes: ResearchMode[];
  defaultMode: ResearchMode;
  intents: ResearchRoutableIntent[];
  providers: ResearchProviderId[];
  fetchPages: boolean;
  internalSources: ResearchInternalKind[];
  depth: ResearchDepth;
  maxDepth: ResearchDepth;
  en: BuiltinText;
  it: BuiltinText;
}

const ALL_INTENTS = [...RESEARCH_ROUTABLE_INTENTS];
const ALL_PROVIDERS = [...RESEARCH_PROVIDER_IDS];
const BOOK_SOURCES: ResearchInternalKind[] = ["canon", "bible", "outline", "research", "notes", "guidelines"];

const BUILTIN: readonly BuiltinResearcher[] = [
  {
    slug: "deep-research", version: 1, enabled: true, order: 10, domains: [], modes: ["deep", "ai-only", "internal"], defaultMode: "deep", intents: ALL_INTENTS, providers: ALL_PROVIDERS, fetchPages: true, internalSources: BOOK_SOURCES, depth: "medium", maxDepth: "high",
    en: { name: "General researcher / Deep Research", description: "Any question of facts: plans the queries, searches the allowed sources, reads them and writes a report with its sources and its limits.", mandate: "Answer the question with facts you can support. Distinguish what the sources establish, what is a plausible reconstruction and what is a hypothesis; say where the sources disagree and what they do not establish. For history, name the period, the place and the population a fact belongs to, and never extend it beyond them." },
    it: { name: "Ricercatore generale / Deep Research", description: "Qualsiasi domanda di fatto: pianifica le ricerche, interroga le fonti consentite, le legge e scrive un report con fonti e limiti.", mandate: "Rispondi alla domanda con fatti che puoi sostenere. Distingui ciò che le fonti stabiliscono, ciò che è una ricostruzione plausibile e ciò che è un'ipotesi; di' dove le fonti divergono e che cosa non stabiliscono. Per la storia, indica periodo, luogo e popolazione a cui un fatto appartiene, e non estenderlo oltre." },
  },
  {
    slug: "historian", version: 1, enabled: false, order: 20, domains: ["history"], modes: ["deep", "ai-only"], defaultMode: "deep", intents: ["encyclopedia", "internet"], providers: ["wikipedia", "wikidata", "brave", "tavily", "duckduckgo_instant"], fetchPages: true, internalSources: [], depth: "medium", maxDepth: "high",
    en: { name: "Historian", description: "Daily life, customs, institutions and events of a period and a place.", mandate: "Work as a historian: always situate a fact in its period, region and social group; separate evidence (primary, scholarly) from tradition and later reconstruction; give dates and their uncertainty; never assume a convention (a calendar, a year zero, a custom) without saying it." },
    it: { name: "Storico", description: "Vita quotidiana, usi, istituzioni ed eventi di un periodo e di un luogo.", mandate: "Lavora da storico: colloca sempre un fatto nel suo periodo, regione e gruppo sociale; separa le evidenze (primarie, accademiche) dalla tradizione e dalle ricostruzioni successive; indica le date e la loro incertezza; non dare per scontata una convenzione (un calendario, un anno zero, un'usanza) senza dirlo." },
  },
  {
    slug: "scientist", version: 1, enabled: false, order: 30, domains: ["science", "medicine"], modes: ["deep", "ai-only"], defaultMode: "deep", intents: ["encyclopedia", "internet"], providers: ["wikipedia", "wikidata", "brave", "tavily", "duckduckgo_instant"], fetchPages: true, internalSources: [], depth: "medium", maxDepth: "high",
    en: { name: "Scientific researcher", description: "Science, medicine and nature: what is established, what is debated, what is plausible in fiction.", mandate: "Report the scientific consensus and its limits; separate established knowledge from open questions; say when a detail is plausible only as fiction. Prefer reference and scholarly sources." },
    it: { name: "Ricercatore scientifico", description: "Scienza, medicina e natura: ciò che è stabilito, ciò che è dibattuto, ciò che è plausibile in narrativa.", mandate: "Riporta il consenso scientifico e i suoi limiti; separa le conoscenze stabilite dalle questioni aperte; di' quando un dettaglio è plausibile solo come finzione. Preferisci fonti di riferimento e accademiche." },
  },
  {
    slug: "geographer", version: 1, enabled: false, order: 40, domains: ["geography", "places"], modes: ["deep", "ai-only"], defaultMode: "deep", intents: ["encyclopedia", "internet"], providers: ["wikipedia", "wikidata", "brave", "tavily", "duckduckgo_instant"], fetchPages: true, internalSources: [], depth: "medium", maxDepth: "high",
    en: { name: "Geographer", description: "Places, distances, climate, landscape and travel times, of today or of a period.", mandate: "Describe places as they were at the time asked: names, borders, distances and travel times by the means of that time, climate and seasons, landscape. Say when a place changed name or shape." },
    it: { name: "Geografo", description: "Luoghi, distanze, clima, paesaggio e tempi di viaggio, di oggi o di un periodo.", mandate: "Descrivi i luoghi come erano al tempo richiesto: nomi, confini, distanze e tempi di viaggio con i mezzi dell'epoca, clima e stagioni, paesaggio. Di' quando un luogo ha cambiato nome o forma." },
  },
  {
    slug: "culture", version: 1, enabled: false, order: 50, domains: ["culture", "religion", "language", "food", "clothing"], modes: ["deep", "ai-only"], defaultMode: "deep", intents: ["encyclopedia", "internet"], providers: ["wikipedia", "wikidata", "brave", "tavily", "duckduckgo_instant"], fetchPages: true, internalSources: [], depth: "medium", maxDepth: "high",
    en: { name: "Cultural researcher", description: "Customs, beliefs, language, food, clothing and rituals.", mandate: "Describe customs as practised by a given group, in a given place and time; say how practice varied by class, region and belief; avoid generalising a culture from one source." },
    it: { name: "Ricercatore culturale", description: "Usanze, credenze, lingua, cibo, abbigliamento e riti.", mandate: "Descrivi le usanze come praticate da un gruppo dato, in un luogo e un tempo dati; di' come la pratica variava per classe, regione e credo; non generalizzare una cultura da una sola fonte." },
  },
  {
    slug: "technical", version: 1, enabled: false, order: 60, domains: ["technology", "crafts", "weapons", "vehicles"], modes: ["deep", "ai-only"], defaultMode: "deep", intents: ["encyclopedia", "internet"], providers: ["wikipedia", "wikidata", "brave", "tavily", "duckduckgo_instant"], fetchPages: true, internalSources: [], depth: "medium", maxDepth: "high",
    en: { name: "Technical researcher", description: "How things worked: tools, crafts, machines, weapons, vehicles, procedures.", mandate: "Explain how a technique or a device worked at the time asked, what it could and could not do, how long it took and who could use it. Say what is attested and what is reconstructed." },
    it: { name: "Ricercatore tecnico", description: "Come funzionavano le cose: strumenti, mestieri, macchine, armi, veicoli, procedure.", mandate: "Spiega come funzionava una tecnica o un dispositivo al tempo richiesto, che cosa poteva e non poteva fare, quanto tempo richiedeva e chi poteva usarlo. Di' ciò che è attestato e ciò che è ricostruito." },
  },
  {
    slug: "universe", version: 1, enabled: false, order: 70, domains: ["the book's universe"], modes: ["internal"], defaultMode: "internal", intents: [], providers: [], fetchPages: false, internalSources: BOOK_SOURCES, depth: "medium", maxDepth: "high",
    en: { name: "Specialist of the book's universe", description: "What the book's own canon, Bible, Synopsis and archive establish: never the web.", mandate: "Answer only from the book's material you are given; cite the file of every fact; say what the material does not establish and where it contradicts itself. Never add facts from outside the book." },
    it: { name: "Specialista dell'universo del libro", description: "Ciò che canone, Bibbia, Sinossi e archivio del libro stabiliscono: mai il web.", mandate: "Rispondi solo dal materiale del libro che ti è dato; cita il file di ogni fatto; di' che cosa il materiale non stabilisce e dove si contraddice. Non aggiungere mai fatti esterni al libro." },
  },
];

export const BUILTIN_RESEARCHER_SLUGS: readonly string[] = BUILTIN.map((entry) => entry.slug);

const localized = (language?: string): "it" | "en" => (language?.toLowerCase().startsWith("it") ? "it" : "en");

/** The built-in researchers in a language (English unless it is Italian), in their order. */
export function builtinResearchers(language?: string): ResearcherProfile[] {
  const lang = localized(language);
  return BUILTIN.map((entry) => ({
    id: `researcher:${entry.slug}`,
    slug: entry.slug,
    version: entry.version,
    name: entry[lang].name,
    description: entry[lang].description,
    mandate: entry[lang].mandate,
    domains: [...entry.domains],
    prompts: {},
    modes: [...entry.modes],
    defaultMode: entry.defaultMode,
    intents: [...entry.intents],
    providers: [...entry.providers],
    fetchPages: entry.fetchPages,
    internalSources: [...entry.internalSources],
    secrets: "never",
    depth: entry.depth,
    maxDepth: entry.maxDepth,
    limits: { ...DEFAULT_RESEARCHER_LIMITS },
    capability: RESEARCH_AI_CAPABILITY,
    approval: "never",
    enabled: entry.enabled,
    builtin: true,
    order: entry.order,
    language: lang,
    source: "builtin",
    warnings: [],
  }));
}

function isBuiltinId(id: string): boolean {
  const parts = idParts(id);
  return Boolean(parts && !parts.custom && BUILTIN_RESEARCHER_SLUGS.includes(parts.slug));
}

function builtinFor(id: string, language?: string): ResearcherProfile | null {
  return isBuiltinId(id) ? builtinResearchers(language).find((profile) => profile.id === id) ?? null : null;
}

// ─── Reading a file ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ParseResearcherOptions {
  path?: string;
  id?: string;
  hash?: string;
  source?: ResearcherProfile["source"];
}

/**
 * A researcher from its file (`researchers/<slug>.md`, or the same text of the account or the saga). It never throws: what cannot be read is a warning
 * that names the file, and the value is then the default. Keys this version does not know are kept in `extra`; `fields` says what the file set.
 */
export function parseResearcher(raw: string | null | undefined, options: ParseResearcherOptions = {}): ResearcherProfile {
  const pathSlug = slugOfPath(options.path);
  const optionId = idParts(options.id);
  const file = options.path ?? (optionId ? researcherPath(options.id) : null) ?? `${RESEARCHER_DIRECTORY}/researcher.md`;
  const { frontmatter, body, warnings, warn } = readProfileFile(file, typeof raw === "string" ? raw : "");
  const fileIdText = typeof frontmatter.id === "string" ? frontmatter.id.trim() : "";
  const fileId = idParts(fileIdText);
  let slug: string;
  let id: string;
  if (optionId) {
    slug = optionId.slug;
    id = options.id!.trim();
  } else if (pathSlug) {
    slug = pathSlug;
    if (fileId && fileId.slug === pathSlug) id = fileIdText;
    else {
      id = BUILTIN_RESEARCHER_SLUGS.includes(pathSlug) ? `researcher:${pathSlug}` : `researcher:custom:${pathSlug}`;
      if (!isEmptyValue(frontmatter.id)) warn(`id ${quoted(frontmatter.id)} does not name the file ${file}: ${id} is used`);
    }
  } else if (fileId) {
    slug = fileId.slug;
    id = fileIdText;
  } else {
    slug = "researcher";
    id = "researcher:custom:researcher";
    if (!isEmptyValue(frontmatter.id)) warn(`id ${quoted(frontmatter.id)} is not a researcher id: ${id} is used`);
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
  const toggle = (field: string, fallback: boolean, ...keys: string[]): boolean => {
    const value = pick(field, ...keys);
    if (value === undefined) return fallback;
    const read = switchValue(value);
    if (read !== undefined) return read;
    warn(`${keys[0]} ${quoted(value)} is neither yes nor no: ${fallback ? "yes" : "no"} is used`);
    return fallback;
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
    return unique(known);
  };

  const builtin = builtinFor(id, typeof frontmatter.language === "string" ? frontmatter.language : undefined);
  const base = builtin ?? builtinResearchers("en")[0];
  const modes = list<ResearchMode>("modes", RESEARCH_MODES, builtin ? [...builtin.modes] : ["deep"], "modes");
  if (pick("modes", "modes") !== undefined && !modes.length) warn("modes allows no mode: the researcher cannot run");
  const defaultMode = choice("defaultMode", RESEARCH_MODES, modes[0] ?? "deep", "default_mode", "defaultMode");

  const limits: ResearcherLimits = { ...(builtin?.limits ?? DEFAULT_RESEARCHER_LIMITS) };
  const rawLimits = frontmatter.limits;
  if (isMapping(rawLimits)) {
    for (const [field, key, min, max] of LIMIT_KEYS) {
      const value = rawLimits[key] ?? rawLimits[field];
      if (isEmptyValue(value)) continue;
      fields.add(`limits.${field}`);
      const read = numericValue(value);
      if (read === undefined) {
        warn(`limits.${key} ${quoted(value)} is not a number: the default is used`);
        continue;
      }
      if (read < min || read > max) warn(`limits.${key} ${read} is not from ${min} to ${max}: it is brought into that range`);
      limits[field] = clampNumber(read, min, max, field === "maxCost" ? 4 : 0);
    }
  } else if (!isEmptyValue(rawLimits)) {
    warn(`limits must be a mapping of limits (${quoted(rawLimits)} is not one): the defaults are used`);
  }

  const prompts: ResearcherProfile["prompts"] = {};
  const rawPrompts = isMapping(frontmatter.prompts) ? frontmatter.prompts : {};
  for (const [key, flat] of [["planning", "planning_prompt"], ["synthesis", "synthesis_prompt"]] as const) {
    const value = rawPrompts[key] ?? frontmatter[flat];
    if (isEmptyValue(value)) continue;
    fields.add(`prompts.${key}`);
    const read = textOf(value);
    if (!read) warn(`prompts.${key} must be text: it is left out`);
    else {
      if (read.length > RESEARCHER_PROMPT_MAX_CHARS) warn(`prompts.${key} is ${read.length} characters long, more than ${RESEARCHER_PROMPT_MAX_CHARS}: shorten it`);
      prompts[key] = read;
    }
  }

  const versionValue = pick("version", "version");
  const versionRead = versionValue === undefined ? undefined : numericValue(versionValue);
  if (versionValue !== undefined && (versionRead === undefined || versionRead < 1 || !Number.isInteger(versionRead))) warn(`version ${quoted(versionValue)} is not a whole number from 1: 1 is used`);
  const orderValue = pick("order", "order");
  const orderRead = orderValue === undefined ? undefined : numericValue(orderValue);
  const mandate = body.trim();
  if (mandate) fields.add("mandate");
  if (mandate.length > RESEARCHER_MANDATE_MAX_CHARS) warn(`the mandate is ${mandate.length} characters long, more than ${RESEARCHER_MANDATE_MAX_CHARS}: shorten it`);

  const depth = choice("depth", DEPTHS, base.depth, "depth");
  const maxDepth = choice("maxDepth", DEPTHS, base.maxDepth, "max_depth", "maxDepth");
  if (DEPTH_RANK[depth] > DEPTH_RANK[maxDepth]) warn(`depth ${depth} is deeper than max_depth ${maxDepth}: ${maxDepth} is used`);

  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(frontmatter)) if (!KNOWN_KEYS.has(key)) extra[key] = value;

  return {
    id,
    slug,
    version: versionRead !== undefined && Number.isInteger(versionRead) && versionRead >= 1 ? versionRead : 1,
    name: text("name", builtin?.name ?? slug, "name"),
    description: text("description", builtin?.description ?? "", "description"),
    mandate: mandate || builtin?.mandate || "",
    domains: list<string>("domains", null, builtin ? [...builtin.domains] : [], "domains"),
    prompts,
    modes,
    defaultMode: modes.includes(defaultMode) || !modes.length ? defaultMode : modes[0],
    intents: list("intents", RESEARCH_ROUTABLE_INTENTS, builtin ? [...builtin.intents] : [...RESEARCH_ROUTABLE_INTENTS], "intents"),
    providers: list("providers", RESEARCH_PROVIDER_IDS, builtin ? [...builtin.providers] : [...RESEARCH_PROVIDER_IDS], "providers"),
    fetchPages: toggle("fetchPages", builtin?.fetchPages ?? true, "fetch_pages", "fetchPages"),
    internalSources: list("internalSources", RESEARCH_INTERNAL_KINDS, builtin ? [...builtin.internalSources] : [...BOOK_SOURCES], "internal_sources", "internalSources"),
    secrets: choice("secrets", ["never", "author"] as const, "never", "secrets"),
    depth: DEPTH_RANK[depth] > DEPTH_RANK[maxDepth] ? maxDepth : depth,
    maxDepth,
    limits,
    capability: text("capability", RESEARCH_AI_CAPABILITY, "capability") || RESEARCH_AI_CAPABILITY,
    approval: choice("approval", APPROVALS, "never", "approval"),
    enabled: toggle("enabled", builtin?.enabled ?? true, "enabled"),
    builtin: !idParts(id)?.custom && BUILTIN_RESEARCHER_SLUGS.includes(slug),
    order: orderRead ?? builtin?.order ?? 1000,
    language: text("language", builtin?.language ?? "en", "language"),
    ...(Object.keys(extra).length ? { extra } : {}),
    ...(options.source ? { source: options.source } : {}),
    path: options.path ?? researcherPath(id) ?? file,
    ...(options.hash ? { hash: options.hash } : {}),
    fields: [...fields],
    warnings,
  };
}

// ─── Writing a file ─────────────────────────────────────────────────────────────────────────────────────────────────────

const valueOf = (profile: Partial<ResearcherProfile>, field: string): unknown => (profile as Record<string, unknown>)[field];

function sameDefinition(left: Partial<ResearcherProfile>, right: Partial<ResearcherProfile>): boolean {
  return DEFINITION_FIELDS.every((field) => canonical(valueOf(left, field)) === canonical(valueOf(right, field)));
}

function frontmatterValue(profile: ResearcherProfile, field: ProfileField | "version"): unknown {
  switch (field) {
    case "limits": {
      const out: Record<string, number> = {};
      for (const [name, key] of LIMIT_KEYS) if (profile.limits[name] !== undefined) out[key] = profile.limits[name] as number;
      return out;
    }
    case "prompts": {
      const out: Record<string, string> = {};
      if (profile.prompts.planning) out.planning = profile.prompts.planning;
      if (profile.prompts.synthesis) out.synthesis = profile.prompts.synthesis;
      return Object.keys(out).length ? out : undefined;
    }
    case "mandate":
      return undefined;
    default: {
      const value = valueOf(profile, field);
      return Array.isArray(value) ? [...value] : value;
    }
  }
}

function render(frontmatter: Record<string, unknown>, body: string): string {
  const yaml = stringify(frontmatter).trimEnd();
  const text = body.trim();
  return text ? `---\n${yaml}\n---\n\n${text}\n` : `---\n${yaml}\n---\n`;
}

/** A profile with what a layer changed over a lower one: the fields its file set (or every field the layer has, when it does not say which). */
function overlay(base: ResearcherProfile, layer: Partial<ResearcherProfile>, source?: ResearcherProfile["source"]): ResearcherProfile {
  const set = layer.fields ? new Set(layer.fields) : null;
  const has = (field: string) => (set ? set.has(field) : valueOf(layer, field) !== undefined);
  const merged: ResearcherProfile = { ...base, limits: { ...base.limits }, prompts: { ...base.prompts } };
  const target = merged as unknown as Record<string, unknown>;
  for (const field of [...DEFINITION_FIELDS, ...SETTING_FIELDS]) {
    if (field === "limits" || field === "prompts") continue;
    if (has(field) && valueOf(layer, field) !== undefined) {
      const value = valueOf(layer, field);
      target[field] = Array.isArray(value) ? [...value] : value;
    }
  }
  for (const [name] of LIMIT_KEYS) {
    if ((has("limits") || has(`limits.${name}`)) && layer.limits?.[name] !== undefined) merged.limits[name] = layer.limits[name] as never;
  }
  for (const name of ["planning", "synthesis"] as const) {
    if ((has("prompts") || has(`prompts.${name}`)) && layer.prompts?.[name] !== undefined) merged.prompts[name] = layer.prompts[name];
  }
  if (!merged.modes.includes(merged.defaultMode) && merged.modes.length) merged.defaultMode = merged.modes[0];
  if (DEPTH_RANK[merged.depth] > DEPTH_RANK[merged.maxDepth]) merged.depth = merged.maxDepth;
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
  merged.warnings = [...(base.warnings ?? []), ...(layer.warnings ?? [])];
  if (base.extra || layer.extra) merged.extra = { ...base.extra, ...layer.extra };
  delete merged.fields;
  return merged;
}

export interface SerializeResearcherOptions {
  /** The profile of the lower layers the file changes (the built-in one by default; `null` for one of the author's own, which says everything). */
  below?: ResearcherProfile | null;
}

/**
 * The file of a researcher. The file of the author's own says everything; the file that changes a built-in one says only what differs from it (an
 * unchanged built-in turned off is a file of a few lines), so that what a later release improves still reaches the book. An edit of the definition
 * raises its version; an edit of its settings keeps it. Keys this version does not know are written back.
 */
export function serializeResearcher(profile: ResearcherProfile, existing?: string | null, options: SerializeResearcherOptions = {}): string {
  const below = options.below === undefined ? builtinFor(profile.id, profile.language) : options.below;
  const path = profile.path && /^researchers\/[^/]+\.md$/.test(profile.path) ? profile.path : researcherPath(profile.id) ?? undefined;
  const before = existing ? (below ? overlay(below, parseResearcher(existing, { path, id: profile.id })) : parseResearcher(existing, { path, id: profile.id })) : below;
  const own = Number.isInteger(profile.version) && profile.version >= 1 ? profile.version : 1;
  const version = before ? (sameDefinition(profile, before) ? Math.max(own, before.version) : Math.max(own, before.version + 1)) : own;
  const frontmatter: Record<string, unknown> = { type: RESEARCHER_FILE_TYPE, id: profile.id };
  if (below) {
    if (!sameDefinition(profile, below)) frontmatter.version = version;
    for (const [field, key] of FIELD_KEYS) {
      if (field === "version") continue;
      const value = frontmatterValue(profile, field);
      if (canonical(value) !== canonical(frontmatterValue(below, field)) && value !== undefined) frontmatter[key] = value;
    }
  } else {
    for (const [field, key] of FIELD_KEYS) {
      const value = field === "version" ? version : frontmatterValue(profile, field);
      if (value !== undefined) frontmatter[key] = value;
    }
  }
  for (const [key, value] of Object.entries(profile.extra ?? {})) if (!(key in frontmatter) && !KNOWN_KEYS.has(key)) frontmatter[key] = value;
  return render(frontmatter, below && profile.mandate.trim() === below.mandate.trim() ? "" : profile.mandate);
}

// ─── Layers ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A change of a researcher by a run: its id and the fields it sets (absent `fields`: every field it has). */
export type ResearcherOverride = Partial<ResearcherProfile> & { id: string };

/**
 * The researchers in force: the built-in ones, then the author's account, the saga, the book and the run, each layer changing a researcher of the
 * layers below by its id (only the fields it set) and adding its own. A layer that changes the definition is a new version. Sorted by order, then id.
 */
export function mergeResearchers(layers: { builtins?: readonly ResearcherProfile[]; account?: readonly ResearcherProfile[]; saga?: readonly ResearcherProfile[]; book?: readonly ResearcherProfile[]; run?: readonly ResearcherOverride[] } = {}): ResearcherProfile[] {
  const byId = new Map<string, ResearcherProfile>();
  for (const profile of layers.builtins ?? builtinResearchers()) byId.set(profile.id, { ...profile, source: profile.source ?? "builtin" });
  for (const [source, profiles] of [["account", layers.account ?? []], ["saga", layers.saga ?? []], ["book", layers.book ?? []], ["run", layers.run ?? []]] as const) {
    for (const profile of profiles) {
      const base = byId.get(profile.id);
      if (base) byId.set(profile.id, overlay(base, profile, source));
      else if (source !== "run") {
        const own = { ...(profile as ResearcherProfile), builtin: false, source };
        delete own.fields;
        byId.set(profile.id, own);
      }
    }
  }
  return [...byId.values()].sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));
}

/** The researchers of a book: the built-in ones in the book's language, the account's and the saga's when the host lends them, then `researchers/*.md`. */
export async function loadBookResearchers(store: BookStore, language: string, layers: { account?: readonly ResearcherProfile[]; saga?: readonly ResearcherProfile[] } = {}): Promise<ResearcherProfile[]> {
  const paths = researcherFilePaths((await store.list()).map((entry) => entry.path));
  const files = store.readMany ? await store.readMany(paths) : (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
  const book = files.map((file) => parseResearcher(file.content, { path: file.path, hash: file.hash, source: "book" }));
  return mergeResearchers({ builtins: builtinResearchers(language), ...layers, book });
}

export interface ResearcherReset {
  layer: ResearcherProfile[];
  changes: BookFileChange[];
  problems: string[];
}

/** The layer without its override of a researcher of the layers below, and the deletion of the file that held it (guarded by its hash). */
export function resetResearcher(layer: readonly ResearcherProfile[], id: string, below: readonly ResearcherProfile[] = builtinResearchers()): ResearcherReset {
  const removed = layer.filter((profile) => profile.id === id);
  if (!removed.length) return { layer: [...layer], changes: [], problems: [`there is no override of ${id} here: nothing to reset`] };
  if (!below.some((profile) => profile.id === id)) return { layer: [...layer], changes: [], problems: [`${id} is not an override: it is a researcher of the author's own; delete it instead`] };
  const changes: BookFileChange[] = [];
  const problems: string[] = [];
  for (const profile of removed) {
    const path = profile.path && /^researchers\/[^/]+\.md$/.test(profile.path) && isSafeBookPath(profile.path) ? profile.path : researcherPath(id);
    if (!path) problems.push(`${id} has no file that can be deleted`);
    else changes.push({ path, content: null, ...(profile.hash ? { expectedHash: profile.hash } : {}) });
  }
  return { layer: layer.filter((profile) => profile.id !== id), changes, problems };
}

/** A copy of a researcher as one of the author's own (`researcher:custom:<slug>`, version 1, on), with every field of its definition. */
export function cloneResearcher(profile: ResearcherProfile, slug: string): ResearcherProfile {
  let safe = typeof slug === "string" ? slug.trim().toLowerCase() : "";
  if (!isValidResearcherSlug(safe)) safe = (slugify(String(slug ?? "")) || `${profile.slug}-copy`).slice(0, 80).replace(/-+$/g, "");
  if (!isValidResearcherSlug(safe)) safe = "researcher-copy";
  if (BUILTIN_RESEARCHER_SLUGS.includes(safe)) safe = `${safe}-copy`;
  const copy: ResearcherProfile = {
    ...profile,
    id: `researcher:custom:${safe}`,
    slug: safe,
    version: 1,
    domains: [...profile.domains],
    prompts: { ...profile.prompts },
    modes: [...profile.modes],
    intents: [...profile.intents],
    providers: [...profile.providers],
    internalSources: [...profile.internalSources],
    limits: { ...profile.limits },
    enabled: true,
    builtin: false,
    ...(profile.extra ? { extra: structuredClone(profile.extra) } : {}),
    path: `${RESEARCHER_DIRECTORY}/${safe}.md`,
    warnings: [],
  };
  delete copy.source;
  delete copy.hash;
  delete copy.fields;
  return copy;
}

/** A new researcher of the author's own with the engine's defaults (the General researcher's tools and limits) and the name given. */
export function newResearcher(slug: string, name: string, language: string): ResearcherProfile {
  const general = builtinResearchers(language)[0];
  const copy = cloneResearcher(general, slug);
  return { ...copy, name: name.trim() || copy.slug, description: "", mandate: "", domains: [], order: 1000, language: localized(language) };
}

/** Whether a researcher may run at all: on, without problems, with a mode. The reason when it may not. */
export function researcherRunProblem(profile: ResearcherProfile): string | null {
  if (!profile.enabled) return `the researcher «${profile.name}» is turned off`;
  if (profile.warnings?.length) return `the researcher «${profile.name}» has problems in its file: ${profile.warnings.join("; ")}`;
  if (!profile.modes.length) return `the researcher «${profile.name}» allows no mode`;
  return null;
}
