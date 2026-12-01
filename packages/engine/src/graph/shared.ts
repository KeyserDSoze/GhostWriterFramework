import { assertFrontmatterReadable, parseMarkdown, renderMarkdown, type MarkdownDocument } from "../markdown/frontmatter.js";
import { formatRef, readRef, refTarget, type RefKind } from "../refs/refs.js";
import { truncate } from "../util/text.js";
import { NARRATIVE_ITEMS_MAX, NARRATIVE_LIST_MAX, NARRATIVE_TEXT_MAX_CHARS, type NarrativeEvidence, type NarrativeText, type NarrativeTexts } from "./model.js";

/**
 * What the readers and the writers of the graph's files share (not part of the public API): reading a field softly and saying, in English, what cannot be
 * read; keeping the keys the engine does not know; rendering a file of `bible/` with the keys of the file it replaces.
 */

export type RawMapping = Record<string, unknown>;

/** Whether a value is a mapping of keys (not a list, not a date). */
export function isMapping(value: unknown): value is RawMapping {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date);
}

/** A scalar as text: line endings made one, trimmed; anything else is no text. */
export function scalarText(value: unknown): string {
  if (typeof value === "string") return value.replace(/\r\n?/g, "\n").trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return String(value);
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  return "";
}

/** A value as a message names it. */
export function describe(value: unknown): string {
  if (Array.isArray(value)) return "a list";
  if (isMapping(value)) return "a mapping";
  return `«${truncate(String(value), 40)}»`;
}

/** Whether `id` can be the id of a segment of a reference (`point:<id>`): letters, digits, `.`, `_`, `-`, `#`. */
export function isRefId(id: string): boolean {
  return Boolean(id) && readRef(`point:${id}`).ref !== undefined;
}

/** How `refOf` reads a reference. */
export interface RefReadOptions {
  /** The kinds the reference may name (its last segment, or its repository when it has no segment). */
  kinds?: readonly RefKind[];
  /** A bare number is a chapter (`7` → `chapter:7`), as the older files say it. */
  allowNumber?: boolean;
}

/** A reference as the files keep it (checked, written as `formatRef` writes it), or why it is not one. */
export function refOf(value: unknown, options: RefReadOptions = {}): { ref?: string; problem?: string } {
  if (options.allowNumber && typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return { ref: `chapter:${value}` };
  if (typeof value !== "string") return { problem: `must be a reference such as chapter:<id> (${describe(value)} is not)` };
  const text = value.trim();
  if (options.allowNumber && /^\d{1,6}$/.test(text)) return { ref: `chapter:${Number(text)}` };
  const reading = readRef(text);
  if (!reading.ref) return { problem: `«${truncate(text, 60)}» is not a reference (${reading.problem})` };
  if (options.kinds) {
    const kind = refTarget(reading.ref)?.kind;
    if (!kind || !options.kinds.includes(kind)) return { problem: `«${truncate(text, 60)}» must name a ${options.kinds.join(" or ")}` };
  }
  return { ref: formatRef(reading.ref) };
}

/** The id of a thread as a list of the files may give it: `t-002` or `thread:t-002`. */
export function threadIdOf(value: unknown): string | undefined {
  const text = scalarText(value);
  if (!text) return undefined;
  const id = text.startsWith("thread:") ? text.slice("thread:".length).trim() : text;
  return isRefId(id) ? id : undefined;
}

/** The fields of one item of a file, read softly: every field that cannot be read is said once (`<where>: <what>`) and left out of the value. */
export class FieldReader {
  constructor(readonly raw: RawMapping, readonly where: string, readonly problems: string[]) {}

  say(message: string): void {
    this.problems.push(`${this.where}: ${message}`);
  }

  present(key: string): boolean {
    const value = this.raw[key];
    return value !== undefined && value !== null && value !== "";
  }

  text(key: string, required = false): string {
    const value = this.raw[key];
    if (value === undefined || value === null) {
      if (required) this.say(`${key} is required`);
      return "";
    }
    if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean" && !(value instanceof Date)) {
      this.say(`${key} must be text (${describe(value)} is not): it is not read`);
      return "";
    }
    const text = scalarText(value);
    if (required && !text) this.say(`${key} is required`);
    if (text.length > NARRATIVE_TEXT_MAX_CHARS) this.say(`${key} is longer than ${NARRATIVE_TEXT_MAX_CHARS} characters`);
    return text;
  }

  optionalText(key: string): string | undefined {
    const text = this.text(key);
    return text || undefined;
  }

  choice<T extends string>(key: string, values: readonly T[], fallback: T, required = false): T {
    const value = this.raw[key];
    if (value === undefined || value === null || value === "") {
      if (required) this.say(`${key} is required`);
      return fallback;
    }
    const found = values.find((entry) => entry === scalarText(value).toLowerCase());
    if (found) return found;
    this.say(`${key} must be one of ${values.join(", ")} (${describe(value)} is not)`);
    return fallback;
  }

  optionalChoice<T extends string>(key: string, values: readonly T[]): T | undefined {
    if (!this.present(key)) return undefined;
    const found = values.find((entry) => entry === scalarText(this.raw[key]).toLowerCase());
    if (!found) this.say(`${key} must be one of ${values.join(", ")} (${describe(this.raw[key])} is not)`);
    return found;
  }

  flag(key: string): boolean | undefined {
    const value = this.raw[key];
    if (value === undefined || value === null || value === "") return undefined;
    if (typeof value === "boolean") return value;
    const word = scalarText(value).toLowerCase();
    if (word === "true" || word === "yes") return true;
    if (word === "false" || word === "no") return false;
    this.say(`${key} must be true or false (${describe(value)} is not)`);
    return undefined;
  }

  number(key: string, min: number, max: number): number | undefined {
    const value = this.raw[key];
    if (value === undefined || value === null || value === "") return undefined;
    const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value.trim()) : Number.NaN;
    if (!Number.isFinite(number) || number < min || number > max) {
      this.say(`${key} must be a number from ${min} to ${max} (${describe(value)} is not)`);
      return undefined;
    }
    return number;
  }

  /** A list of lines (one line may be given as text): what is not a line is said, what is beyond `max` is not read and said. */
  texts(key: string, max = NARRATIVE_LIST_MAX): string[] {
    const value = this.raw[key];
    if (value === undefined || value === null) return [];
    const items = typeof value === "string" || typeof value === "number" ? [value] : Array.isArray(value) ? value : null;
    if (!items) {
      this.say(`${key} must be a list of lines (${describe(value)} is not): it is not read`);
      return [];
    }
    const lines: string[] = [];
    let skipped = 0;
    for (const item of items) {
      if (typeof item === "string" || typeof item === "number" || typeof item === "boolean") {
        const text = scalarText(item);
        if (text) lines.push(text);
      } else if (item !== null && item !== undefined) skipped += 1;
    }
    if (skipped) this.say(`${key}: ${skipped === 1 ? "an item is" : `${skipped} items are`} not a line of text and not read`);
    if (lines.length > max) this.say(`${key} has more than ${max} items: the rest is not read`);
    if (lines.some((line) => line.length > NARRATIVE_TEXT_MAX_CHARS)) this.say(`${key} has an item longer than ${NARRATIVE_TEXT_MAX_CHARS} characters`);
    return lines.slice(0, max);
  }

  ref(key: string, options: RefReadOptions & { required?: boolean } = {}): string | undefined {
    const value = this.raw[key];
    if (value === undefined || value === null || value === "") {
      if (options.required) this.say(`${key} is required`);
      return undefined;
    }
    const reading = refOf(value, options);
    if (reading.problem) this.say(`${key} ${reading.problem}${options.required ? ": it is not read" : ""}`);
    return reading.ref;
  }

  refs(key: string, options: RefReadOptions = {}, max = NARRATIVE_LIST_MAX): string[] {
    const value = this.raw[key];
    if (value === undefined || value === null) return [];
    const items = typeof value === "string" ? [value] : Array.isArray(value) ? value : null;
    if (!items) {
      this.say(`${key} must be a list of references (${describe(value)} is not): it is not read`);
      return [];
    }
    const refs: string[] = [];
    for (const item of items) {
      const reading = refOf(item, options);
      if (reading.ref) {
        if (!refs.includes(reading.ref)) refs.push(reading.ref);
      } else this.say(`${key}: ${reading.problem}`);
    }
    if (refs.length > max) this.say(`${key} has more than ${max} references: the rest is not read`);
    return refs.slice(0, max);
  }

  /** The ids of threads (`t-002` or `thread:t-002`). */
  threadIds(key: string, max = NARRATIVE_LIST_MAX): string[] {
    const value = this.raw[key];
    if (value === undefined || value === null) return [];
    const items = typeof value === "string" ? [value] : Array.isArray(value) ? value : null;
    if (!items) {
      this.say(`${key} must be a list of thread ids (${describe(value)} is not): it is not read`);
      return [];
    }
    const ids: string[] = [];
    for (const item of items) {
      const id = threadIdOf(item);
      if (id) {
        if (!ids.includes(id)) ids.push(id);
      } else this.say(`${key}: ${describe(item)} is not the id of a thread`);
    }
    if (ids.length > max) this.say(`${key} has more than ${max} threads: the rest is not read`);
    return ids.slice(0, max);
  }

  mapping(key: string): RawMapping | undefined {
    const value = this.raw[key];
    if (value === undefined || value === null) return undefined;
    if (isMapping(value)) return value;
    this.say(`${key} must be a mapping of fields (${describe(value)} is not): it is not read`);
    return undefined;
  }

  list(key: string, max: number): unknown[] {
    const value = this.raw[key];
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) {
      this.say(`${key} must be a list (${describe(value)} is not): it is not read`);
      return [];
    }
    if (value.length > max) this.say(`${key} has more than ${max} items: the rest is not read`);
    return value.slice(0, max);
  }

  extra(known: ReadonlySet<string>): Record<string, unknown> | undefined {
    return extraOf(this.raw, known);
  }
}

/** The keys of `raw` the format does not manage: kept as they are and written back. */
export function extraOf(raw: RawMapping, known: ReadonlySet<string>): Record<string, unknown> | undefined {
  const extra = Object.fromEntries(Object.entries(raw).filter(([key, value]) => !known.has(key) && value !== undefined));
  return Object.keys(extra).length ? extra : undefined;
}

/** A copy of a value read from YAML (lists and mappings copied deep): the writer never emits the same object twice, which YAML would write as an alias. */
export function cloneValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (isMapping(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneValue(item)]));
  return value;
}

/** The managed keys of an item (an `undefined` value is no key), then the keys it had that the format does not manage. */
export function withExtra(managed: RawMapping, extra?: Record<string, unknown>): RawMapping {
  const out: RawMapping = {};
  for (const [key, value] of Object.entries(managed)) if (value !== undefined) out[key] = value;
  if (extra) for (const [key, value] of Object.entries(extra)) if (!(key in managed) && value !== undefined) out[key] = cloneValue(value);
  return out;
}

/** The text a reference names among `texts`: by the reference as written, or as `formatRef` writes it. */
export function textFor(texts: NarrativeTexts, ref: string): NarrativeText | undefined {
  const direct = texts.get(ref);
  if (direct) return direct;
  const reading = readRef(ref);
  return reading.ref ? texts.get(formatRef(reading.ref)) : undefined;
}

/** A list key of a file of `bible/`, read softly: the items to read, and what could not be read of the file and of the list. */
export function readListFile(content: string | null | undefined, key: string): { document: MarkdownDocument; items: unknown[]; problems: string[] } {
  const problems: string[] = [];
  const document = parseMarkdown(content ?? "");
  if (document.error) problems.push(`the frontmatter cannot be read: ${document.error}`);
  const raw = document.frontmatter[key];
  if (raw !== undefined && raw !== null && !Array.isArray(raw)) problems.push(`${key} must be a list: it is not read`);
  if (Array.isArray(raw) && raw.length > NARRATIVE_ITEMS_MAX) problems.push(`${key} has more than ${NARRATIVE_ITEMS_MAX} entries: the rest is not read`);
  return { document, items: Array.isArray(raw) ? raw.slice(0, NARRATIVE_ITEMS_MAX) : [], problems };
}

/**
 * A file of `bible/` with these managed keys: `head` after the title, then the keys of `existing` the format does not manage, then `tail`; the body is `notes`
 * (or the body of `existing`). A frontmatter that cannot be read is refused.
 */
export function renderBibleFile(path: string, input: { id: string; title: string; head?: RawMapping; tail: RawMapping; notes?: string }, existing: string | null | undefined): string {
  const document = parseMarkdown(existing ?? "");
  assertFrontmatterReadable(path, document);
  const rest: RawMapping = { ...document.frontmatter };
  const title = typeof rest.title === "string" && rest.title.trim() ? rest.title : input.title;
  for (const key of ["type", "id", "title", ...Object.keys(input.head ?? {}), ...Object.keys(input.tail)]) delete rest[key];
  return renderMarkdown({ type: "bible", id: input.id, title, ...(input.head ?? {}), ...rest, ...input.tail }, (input.notes ?? document.body ?? "").trim());
}

/** The next id of a sequence the files number (`t-001`, `g-001`): one more than the highest, never reused. */
export function nextSequentialId(prefix: string, ids: readonly string[]): string {
  const pattern = new RegExp(`^${prefix}-(\\d+)$`);
  const highest = ids.reduce((most, id) => {
    const match = pattern.exec(id);
    return match ? Math.max(most, Number(match[1])) : most;
  }, 0);
  return `${prefix}-${String(highest + 1).padStart(3, "0")}`;
}

/** A short, stable fingerprint of a text (two 32-bit FNV-1a hashes in base 36): the same text, the same value, on every host. */
export function stableHash(text: string): string {
  let first = 0x811c9dc5;
  let second = 0x9747b28c;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193) >>> 0;
    second = Math.imul(second ^ code, 0x5bd1e995) >>> 0;
    second = (second ^ (second >>> 15)) >>> 0;
  }
  return `${first.toString(36)}${second.toString(36)}`;
}

/** A text as a quote is looked for in it: the same characters, whatever the spacing and the line breaks. */
export function normalizeQuoteText(text: string): string {
  return (text ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
}

/** Whether the quote is in the text, spacing aside. An empty quote is never found. */
export function quoteInText(text: string, quote: string): boolean {
  const wanted = normalizeQuoteText(quote);
  return wanted.length > 0 && normalizeQuoteText(text).includes(wanted);
}

const EVIDENCE_KEYS: ReadonlySet<string> = new Set(["quote", "ref", "text_hash", "verified_at", "by"]);

/** The evidence of a point or of a stage, or nothing (what cannot be read of it is said). */
export function readEvidence(value: unknown, where: string, problems: string[]): NarrativeEvidence | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isMapping(value)) {
    problems.push(`${where}: evidence must be a mapping of fields (${describe(value)} is not): it is not read`);
    return undefined;
  }
  const reader = new FieldReader(value, `${where}, evidence`, problems);
  const quote = reader.text("quote", true);
  const ref = reader.ref("ref", { required: true, kinds: ["chapter", "scene"], allowNumber: true });
  const textHash = reader.optionalText("text_hash");
  const verifiedAt = reader.optionalText("verified_at");
  const by = reader.optionalText("by");
  const extra = reader.extra(EVIDENCE_KEYS);
  if (!quote || !ref) return undefined;
  return { quote, ref, ...(textHash ? { textHash } : {}), ...(verifiedAt ? { verifiedAt } : {}), ...(by ? { by } : {}), ...(extra ? { extra } : {}) };
}

/** Evidence as the files write it. */
export function evidenceMapping(evidence: NarrativeEvidence): RawMapping {
  return withExtra({ quote: evidence.quote, ref: evidence.ref, text_hash: evidence.textHash, verified_at: evidence.verifiedAt, by: evidence.by }, evidence.extra);
}

/** `{ reason }` of an intentional exception (or its reason given as text), with the keys the format does not manage. */
export function readReason(value: unknown, where: string, key: string, problems: string[]): { reason: string; extra?: Record<string, unknown> } | undefined {
  if (value === undefined || value === null || value === false) return undefined;
  if (typeof value === "string" && value.trim()) return { reason: value.trim() };
  if (!isMapping(value)) {
    problems.push(`${where}: ${key} must be a mapping with a reason (${describe(value)} is not): it is not read`);
    return undefined;
  }
  const reader = new FieldReader(value, `${where}, ${key}`, problems);
  const reason = reader.text("reason", true);
  const extra = reader.extra(new Set(["reason"]));
  return reason ? { reason, ...(extra ? { extra } : {}) } : undefined;
}

/** The day of an instant, as the files keep it (`YYYY-MM-DD`). */
export function dayOf(now: Date): string {
  return now.toISOString().slice(0, 10);
}
