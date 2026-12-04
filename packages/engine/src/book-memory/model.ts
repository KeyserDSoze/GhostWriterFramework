import { FrontmatterError, parseMarkdown, renderMarkdown } from "../markdown/frontmatter.js";
import { isItalian } from "../util/text.js";

/**
 * The book memory (`memory/book.md`): a living, compact, machine-maintained state of the FACTS of the book. It is not the description of the book
 * (`outline/book.md` is the author's: the memory is seeded from it and may only propose a draft of it) and it is not the register of the ideas and
 * decisions (`bible/ideas.yml`, the editorial memory): it says what is true now, in sections of a fixed budget, each entry with the sources it comes from.
 *
 * - The entries live in the frontmatter (the machine's), and the body is the same memory written for a reader (regenerated at every write, never read).
 * - An entry is pinned by the author (never touched by an update), excluded (never told to an agent, never added again), or edited by the author (an
 *   author's entry: it wins over every update).
 * - An entry says the chapter from which it holds and is known (`from`), the versions it replaced (`earlier`) and the secret it depends on with the
 *   chapter from which a reader may know it (`secret`): the views (`view.ts`) read nothing else to decide what an agent may be told.
 */

export const BOOK_MEMORY_FILE = "memory/book.md";
export const BOOK_MEMORY_LOG_FILE = "memory/book-log.yml";
export const BOOK_MEMORY_VERSION = 1;

export const MEMORY_SECTIONS = ["premise", "characters", "threads", "facts", "timeline", "style", "decisions"] as const;
export type MemorySection = (typeof MEMORY_SECTIONS)[number];

export const MEMORY_TIERS = ["compact", "extended"] as const;
export type MemoryTier = (typeof MEMORY_TIERS)[number];

/** The characters each section may take, in the compact size and in the extended one (four characters are about a token: the compact total is about 2 400 tokens). */
export const MEMORY_SECTION_BUDGETS: Readonly<Record<MemorySection, { compact: number; extended: number }>> = Object.freeze({
  premise: { compact: 700, extended: 1800 },
  characters: { compact: 2400, extended: 7000 },
  threads: { compact: 1800, extended: 5000 },
  facts: { compact: 1600, extended: 6000 },
  timeline: { compact: 1200, extended: 4000 },
  style: { compact: 800, extended: 2200 },
  decisions: { compact: 1000, extended: 3000 },
});

export const MEMORY_SECTION_LABELS: Readonly<Record<MemorySection, { en: string; it: string }>> = Object.freeze({
  premise: { en: "Premise", it: "Premessa" },
  characters: { en: "Characters now", it: "Personaggi ora" },
  threads: { en: "Open threads and promises", it: "Fili aperti e promesse" },
  facts: { en: "Established facts", it: "Fatti stabiliti" },
  timeline: { en: "Timeline", it: "Cronologia" },
  style: { en: "Style rules", it: "Regole di stile" },
  decisions: { en: "Locked decisions", it: "Decisioni bloccate" },
});

/** The longest text of an entry, and the most entries of a section. */
export const MEMORY_ENTRY_MAX_CHARS = 420;
export const MEMORY_SECTION_MAX_ENTRIES = 60;
export const MEMORY_REFS_MAX = 8;
export const MEMORY_EARLIER_MAX = 6;

export function memorySectionLabel(section: MemorySection, language?: string): string {
  return MEMORY_SECTION_LABELS[section][isItalian(language) ? "it" : "en"];
}

/** The secret an entry depends on: its slug, and the chapter from which a reader may know it (`null`: no chapter reveals it, only the author may know it). */
export interface MemorySecretMark {
  id: string;
  from: number | null;
}

/** A version of an entry that a change replaced: what the entry said, from which chapter and until which. */
export interface MemoryEarlier {
  text: string;
  from: number;
  until?: number;
  secret?: MemorySecretMark;
  refs: string[];
}

export interface MemoryEntry {
  /** `m-001`, `m-002`…: never reused. */
  id: string;
  section: MemorySection;
  text: string;
  tier: MemoryTier;
  /** What it comes from: `chapter:3`, `scene:3.2`, `decision:d-004`, `secret:the-wreck`, `book`, `vision`, `canon:character:mira`. */
  refs: string[];
  /** The chapter from which it holds and a reader may know it (0: from the start, it comes from the design). */
  from: number;
  /** The chapter from which it no longer holds, when it was replaced or ended. */
  until?: number;
  secret?: MemorySecretMark;
  earlier: MemoryEarlier[];
  pinned: boolean;
  excluded: boolean;
  by: "ai" | "author";
  at: string;
}

/** The monthly and the per-update limits of the cost of the updates, in money (absent: no limit). */
export interface MemoryLimits {
  monthly?: number;
  perUpdate?: number;
  currency?: string;
}

/** What the memory is behind: events that were not applied because a limit was reached (or the AI did not answer). */
export interface MemoryBehind {
  events: number;
  since: string;
  reason: "monthly-cap" | "update-cap" | "failed";
}

export interface BookMemory {
  version: number;
  entries: MemoryEntry[];
  nextId: number;
  updatedAt?: string;
  /** What the memory was last made from: the hash of every source it read (`resume:001-slug`, `book`, `decisions`, `vision`, `canon`, `secrets`). */
  sources: Record<string, string>;
  /** The last chapter whose summary the memory has read. */
  covered: number;
  limits: MemoryLimits;
  behind?: MemoryBehind;
}

export function emptyBookMemory(): BookMemory {
  return { version: BOOK_MEMORY_VERSION, entries: [], nextId: 1, sources: {}, covered: 0, limits: {} };
}

export interface BookMemoryReading {
  memory: BookMemory;
  /** What could not be read, in English. The file is never written over when its frontmatter cannot be read (`memoryUnreadable`). */
  problems: string[];
  /** Why the frontmatter cannot be read, when it cannot. */
  unreadable?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function moment(value: unknown): string | undefined {
  const raw = value instanceof Date ? value.toISOString() : typeof value === "string" ? value.trim() : "";
  const time = raw ? Date.parse(raw) : Number.NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}

function wholeNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : fallback;
}

function money(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function memoryText(value: unknown, max = MEMORY_ENTRY_MAX_CHARS): string {
  const text = typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

const REF = /^[a-z][a-z-]*(?::[A-Za-z0-9][A-Za-z0-9._:-]*)?$/;

export function memoryRefs(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const refs: string[] = [];
  for (const item of value) {
    const ref = typeof item === "string" ? item.trim() : "";
    if (ref && ref.length <= 80 && REF.test(ref) && !refs.includes(ref)) refs.push(ref);
  }
  return refs.slice(0, MEMORY_REFS_MAX);
}

/** The chapters a list of refs points at (`chapter:3`, `scene:3.2`). */
export function refChapters(refs: readonly string[]): number[] {
  const chapters: number[] = [];
  for (const ref of refs) {
    const match = /^(?:chapter|scene):(\d+)(?:\.\d+)?$/.exec(ref);
    if (match && Number(match[1]) > 0) chapters.push(Number(match[1]));
  }
  return chapters;
}

function readMark(value: unknown): MemorySecretMark | undefined {
  if (!isRecord(value)) return undefined;
  const id = memoryText(value.id, 120);
  if (!id) return undefined;
  const from = typeof value.from === "number" && Number.isSafeInteger(value.from) && value.from >= 0 ? value.from : null;
  return { id, from };
}

function readEarlier(value: unknown): MemoryEarlier | null {
  if (!isRecord(value)) return null;
  const text = memoryText(value.text);
  if (!text) return null;
  const secret = readMark(value.secret);
  return {
    text,
    from: wholeNumber(value.from, 0),
    ...(typeof value.until === "number" && Number.isSafeInteger(value.until) && value.until > 0 ? { until: value.until } : {}),
    ...(secret ? { secret } : {}),
    refs: memoryRefs(value.refs),
  };
}

function readEntry(value: unknown, problems: string[]): MemoryEntry | null {
  if (!isRecord(value)) {
    problems.push("an entry is not a mapping");
    return null;
  }
  const id = memoryText(value.id, 40);
  const section = MEMORY_SECTIONS.find((entry) => entry === value.section);
  const text = memoryText(value.text);
  const at = moment(value.at);
  if (!id || !section || !text || !at) {
    problems.push(`the entry ${id || "(no id)"} cannot be read (id, section, text and at are required)`);
    return null;
  }
  const secret = readMark(value.secret);
  const earlier = Array.isArray(value.earlier) ? value.earlier.map(readEarlier).filter((entry): entry is MemoryEarlier => entry !== null).slice(0, MEMORY_EARLIER_MAX) : [];
  return {
    id,
    section,
    text,
    tier: value.tier === "extended" ? "extended" : "compact",
    refs: memoryRefs(value.refs),
    from: wholeNumber(value.from, 0),
    ...(typeof value.until === "number" && Number.isSafeInteger(value.until) && value.until > 0 ? { until: value.until } : {}),
    ...(secret ? { secret } : {}),
    earlier,
    pinned: value.pinned === true,
    excluded: value.excluded === true,
    by: value.by === "author" ? "author" : "ai",
    at,
  };
}

/** The memory as `memory/book.md` says it, read softly: what cannot be read is said in `problems`. A missing file is an empty memory. */
export function readBookMemory(content: string | null | undefined): BookMemoryReading {
  if (!content || !content.trim()) return { memory: emptyBookMemory(), problems: [] };
  const document = parseMarkdown(content);
  if (document.error) return { memory: emptyBookMemory(), problems: [`the frontmatter cannot be read: ${document.error}`], unreadable: document.error };
  const fm = document.frontmatter;
  const problems: string[] = [];
  const seen = new Set<string>();
  const entries = (Array.isArray(fm.entries) ? fm.entries : []).map((item) => readEntry(item, problems)).filter((entry): entry is MemoryEntry => {
    if (!entry) return false;
    if (seen.has(entry.id)) {
      problems.push(`the entry ${entry.id} appears twice`);
      return false;
    }
    seen.add(entry.id);
    return true;
  });
  const highest = entries.reduce((top, entry) => Math.max(top, Number(/^m-(\d+)$/.exec(entry.id)?.[1] ?? 0)), 0);
  const sources: Record<string, string> = {};
  if (isRecord(fm.sources)) for (const [key, hash] of Object.entries(fm.sources)) if (typeof hash === "string" && hash) sources[key] = hash;
  const limits: MemoryLimits = {};
  if (isRecord(fm.limits)) {
    const monthly = money(fm.limits.monthly);
    const perUpdate = money(fm.limits.per_update);
    const currency = typeof fm.limits.currency === "string" && fm.limits.currency.trim() ? fm.limits.currency.trim().toUpperCase() : undefined;
    if (monthly !== undefined) limits.monthly = monthly;
    if (perUpdate !== undefined) limits.perUpdate = perUpdate;
    if (currency) limits.currency = currency;
  }
  let behind: MemoryBehind | undefined;
  if (isRecord(fm.behind)) {
    const since = moment(fm.behind.since);
    const reason = fm.behind.reason === "monthly-cap" || fm.behind.reason === "update-cap" || fm.behind.reason === "failed" ? fm.behind.reason : undefined;
    if (since && reason && typeof fm.behind.events === "number" && fm.behind.events > 0) behind = { events: Math.floor(fm.behind.events), since, reason };
  }
  const updatedAt = moment(fm.updated_at);
  return {
    memory: {
      version: wholeNumber(fm.version, BOOK_MEMORY_VERSION),
      entries,
      nextId: Math.max(wholeNumber(fm.next_id, 1), highest + 1),
      ...(updatedAt ? { updatedAt } : {}),
      sources,
      covered: wholeNumber(fm.covered, 0),
      limits,
      ...(behind ? { behind } : {}),
    },
    problems,
  };
}

/** `memory/book.md` is refused (never rewritten) when its frontmatter cannot be read. */
export function requireBookMemory(content: string | null | undefined, language?: string): BookMemory {
  const reading = readBookMemory(content);
  if (reading.unreadable) throw new FrontmatterError(BOOK_MEMORY_FILE, reading.unreadable, undefined, language);
  return reading.memory;
}

function entryRecord(entry: MemoryEntry): Record<string, unknown> {
  const mark = (secret: MemorySecretMark | undefined) => (secret ? { id: secret.id, from: secret.from } : undefined);
  return {
    id: entry.id,
    section: entry.section,
    text: entry.text,
    tier: entry.tier,
    refs: entry.refs,
    from: entry.from,
    until: entry.until,
    secret: mark(entry.secret),
    earlier: entry.earlier.length ? entry.earlier.map((earlier) => ({ text: earlier.text, from: earlier.from, until: earlier.until, secret: mark(earlier.secret), refs: earlier.refs })) : undefined,
    pinned: entry.pinned || undefined,
    excluded: entry.excluded || undefined,
    by: entry.by,
    at: entry.at,
  };
}

/** The memory written for a reader: the author's view of the entries that are not excluded, section by section. */
export function renderBookMemoryBody(memory: BookMemory, language?: string): string {
  const italian = isItalian(language);
  const lines: string[] = [italian ? "# Memoria del libro" : "# Book memory", "", italian ? "Mantenuta dalla macchina: modificala dalla pagina «Memoria del libro», non a mano." : "Kept by the machine: edit it from the «Book memory» page, not by hand.", ""];
  for (const section of MEMORY_SECTIONS) {
    const entries = memory.entries.filter((entry) => entry.section === section && !entry.excluded && entry.until === undefined);
    if (!entries.length) continue;
    lines.push(`## ${memorySectionLabel(section, language)}`, "");
    for (const entry of entries) lines.push(`- ${entry.pinned ? "📌 " : ""}${entry.text}${entry.refs.length ? ` (${entry.refs.join(", ")})` : ""}`);
    lines.push("");
  }
  return lines.join("\n").trimEnd();
}

export function serializeBookMemory(memory: BookMemory, language?: string): string {
  const entries = [...memory.entries].sort((left, right) => left.id.localeCompare(right.id, "en", { numeric: true }));
  return renderMarkdown({
    type: "book-memory",
    id: "memory:book",
    version: memory.version,
    updated_at: memory.updatedAt,
    covered: memory.covered,
    next_id: memory.nextId,
    limits: Object.keys(memory.limits).length ? { monthly: memory.limits.monthly, per_update: memory.limits.perUpdate, currency: memory.limits.currency } : undefined,
    behind: memory.behind,
    sources: Object.keys(memory.sources).length ? Object.fromEntries(Object.entries(memory.sources).sort(([left], [right]) => left.localeCompare(right))) : undefined,
    entries: entries.map(entryRecord),
  }, renderBookMemoryBody({ ...memory, entries }, language));
}

/** Four characters are about a token: the measure the sizes are given in. */
export function memoryTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
