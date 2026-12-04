import { secretKeywords } from "../book/spoilers.js";
import {
  MEMORY_EARLIER_MAX,
  MEMORY_SECTIONS,
  MEMORY_SECTION_MAX_ENTRIES,
  MEMORY_TIERS,
  memoryRefs,
  memoryText,
  refChapters,
  type BookMemory,
  type MemoryEntry,
  type MemorySecretMark,
  type MemorySection,
  type MemoryTier,
} from "./model.js";

/**
 * Changes to the book memory: the patches an AI update proposes (add, modify, remove) and the changes the author makes (edit, pin, exclude, add, delete).
 * Both are applied here, once, by rules that do not depend on who asks:
 * - an update never touches what the author pinned, excluded or wrote or edited (the author's change wins), and says so in `rejected`;
 * - what an entry says is never earlier than the chapters it comes from (`from`), and a change of what it says never makes the new text visible before
 *   the chapter that brought it (the old version is kept in `earlier`);
 * - an entry that states a secret (by its id, its title or its truth) is marked with the chapter from which a reader may know it, whatever the update said.
 */

/** A secret as the memory reads it: the chapter from which a reader may know it (`null`: none reveals it) and the words that say it. */
export interface MemorySecretRule {
  slug: string;
  title: string;
  threshold: number | null;
  keywords: string[];
}

export function memorySecretRule(secret: { slug: string; title: string; truth?: string; revealIn?: number; knownFrom?: number }): MemorySecretRule {
  const chapters = [secret.revealIn, secret.knownFrom].filter((value): value is number => typeof value === "number" && value > 0);
  return { slug: secret.slug, title: secret.title, threshold: chapters.length ? Math.max(...chapters) : null, keywords: secretKeywords(secret.truth ?? "") };
}

function normalize(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[«»"'“”‘’]/g, " ").toLowerCase();
}

function words(value: string): string[] {
  return normalize(value).split(/[^a-z0-9]+/).filter(Boolean);
}

/** The strictest of two secret marks: a chapter that no one reaches (`null`) is stricter than any chapter, and a later chapter than an earlier one. */
export function stricterMark(left: MemorySecretMark | undefined, right: MemorySecretMark | undefined): MemorySecretMark | undefined {
  if (!left) return right;
  if (!right) return left;
  if (left.from === null) return left;
  if (right.from === null) return right;
  return right.from > left.from ? right : left;
}

/** The secret a text (and the refs it comes from) depends on, as the strictest mark of the secrets it states, or `undefined`. */
export function guardSecret(text: string, refs: readonly string[], rules: readonly MemorySecretRule[]): MemorySecretMark | undefined {
  let mark: MemorySecretMark | undefined;
  const spaced = ` ${words(text).join(" ")} `;
  const present = new Set(words(text));
  for (const rule of rules) {
    const title = words(rule.title).join(" ");
    const needed = rule.keywords.length <= 3 ? rule.keywords.length : Math.max(3, Math.ceil(rule.keywords.length * 0.6));
    const states =
      refs.includes(`secret:${rule.slug}`) ||
      normalize(text).includes(`secret:${rule.slug}`) ||
      (title.length > 3 && spaced.includes(` ${title} `)) ||
      (needed >= 2 && rule.keywords.filter((keyword) => present.has(keyword)).length >= needed);
    if (states) mark = stricterMark(mark, { id: rule.slug, from: rule.threshold });
  }
  return mark;
}

export type MemoryOp =
  | { op: "add"; section: MemorySection; text: string; tier?: MemoryTier; refs?: string[]; from?: number; secret?: string }
  | { op: "modify"; id: string; text?: string; tier?: MemoryTier; refs?: string[]; from?: number; secret?: string | null }
  | { op: "remove"; id: string };

export interface MemoryRejection {
  op: MemoryOp["op"];
  id?: string;
  reason: "unknown-entry" | "pinned" | "excluded" | "author-entry" | "ended" | "no-sources" | "empty" | "duplicate" | "section-full" | "no-change" | "invalid";
}

export interface MemoryPatchResult {
  memory: BookMemory;
  added: string[];
  modified: string[];
  removed: string[];
  rejected: MemoryRejection[];
}

export interface MemoryApplyContext {
  now: Date;
  secrets: readonly MemorySecretRule[];
  /** The highest chapter whose summary exists: a source cannot be a later chapter, and a change that names no newer source holds from here. */
  lastChapter: number;
}

/** The most ended entries (replaced or resolved) kept, so that the memory stays small: the oldest go first. */
export const MEMORY_ENDED_MAX = 40;

const same = (text: string) => words(text).join(" ");

function markFor(secretId: string | null | undefined, text: string, refs: readonly string[], rules: readonly MemorySecretRule[]): MemorySecretMark | undefined {
  const named = secretId ? rules.find((rule) => rule.slug === secretId || `secret:${rule.slug}` === secretId) : undefined;
  const given = named ? { id: named.slug, from: named.threshold } : secretId ? { id: secretId, from: null } : undefined;
  return stricterMark(given, guardSecret(text, refs, rules));
}

function validRefs(value: unknown, lastChapter: number): string[] {
  return memoryRefs(value).filter((ref) => refChapters([ref]).every((chapter) => chapter <= lastChapter));
}

function tierOf(value: unknown, fallback: MemoryTier): MemoryTier {
  return MEMORY_TIERS.find((tier) => tier === value) ?? fallback;
}

function active(entries: readonly MemoryEntry[]): MemoryEntry[] {
  return entries.filter((entry) => entry.until === undefined);
}

function prune(entries: MemoryEntry[]): MemoryEntry[] {
  const ended = entries.filter((entry) => entry.until !== undefined && !entry.excluded && !entry.pinned);
  if (ended.length <= MEMORY_ENDED_MAX) return entries;
  const drop = new Set(ended.sort((left, right) => left.at.localeCompare(right.at)).slice(0, ended.length - MEMORY_ENDED_MAX).map((entry) => entry.id));
  return entries.filter((entry) => !drop.has(entry.id));
}

function nextEntry(memory: BookMemory): { id: string; nextId: number } {
  return { id: `m-${String(memory.nextId).padStart(3, "0")}`, nextId: memory.nextId + 1 };
}

/** Applies the operations of an update, in order. What cannot be applied is left out and said in `rejected`; nothing throws. */
export function applyMemoryPatch(memory: BookMemory, ops: readonly MemoryOp[], context: MemoryApplyContext): MemoryPatchResult {
  let entries = memory.entries.map((entry) => ({ ...entry }));
  let nextId = memory.nextId;
  const added: string[] = [];
  const modified: string[] = [];
  const removed: string[] = [];
  const rejected: MemoryRejection[] = [];
  const at = context.now.toISOString();
  for (const op of ops) {
    if (op.op === "add") {
      const section = MEMORY_SECTIONS.find((entry) => entry === op.section);
      const text = memoryText(op.text);
      if (!section || !text) {
        rejected.push({ op: "add", reason: section ? "empty" : "invalid" });
        continue;
      }
      const refs = validRefs(op.refs, context.lastChapter);
      if (!refs.length) {
        rejected.push({ op: "add", reason: "no-sources" });
        continue;
      }
      const copy = entries.find((entry) => entry.section === section && same(entry.text) === same(text));
      if (copy) {
        rejected.push({ op: "add", id: copy.id, reason: copy.excluded ? "excluded" : "duplicate" });
        continue;
      }
      if (active(entries).filter((entry) => entry.section === section).length >= MEMORY_SECTION_MAX_ENTRIES) {
        rejected.push({ op: "add", reason: "section-full" });
        continue;
      }
      const chapters = refChapters(refs);
      const given = typeof op.from === "number" && Number.isSafeInteger(op.from) && op.from > 0 ? Math.min(op.from, context.lastChapter) : 0;
      const from = Math.max(given, ...chapters, 0);
      const secret = markFor(op.secret, text, refs, context.secrets);
      const next = nextEntry({ ...memory, nextId });
      nextId = next.nextId;
      entries.push({ id: next.id, section, text, tier: tierOf(op.tier, "compact"), refs, from, ...(secret ? { secret } : {}), earlier: [], pinned: false, excluded: false, by: "ai", at });
      added.push(next.id);
      continue;
    }
    const target = entries.find((entry) => entry.id === op.id);
    if (!target) {
      rejected.push({ op: op.op, id: op.id, reason: "unknown-entry" });
      continue;
    }
    const refusal: MemoryRejection["reason"] | null = target.pinned ? "pinned" : target.excluded ? "excluded" : target.by === "author" ? "author-entry" : target.until !== undefined ? "ended" : null;
    if (refusal) {
      rejected.push({ op: op.op, id: op.id, reason: refusal });
      continue;
    }
    if (op.op === "remove") {
      target.until = Math.max(context.lastChapter, target.from, 1);
      target.at = at;
      removed.push(target.id);
      continue;
    }
    const text = op.text === undefined ? target.text : memoryText(op.text);
    if (!text) {
      rejected.push({ op: "modify", id: op.id, reason: "empty" });
      continue;
    }
    const refs = op.refs === undefined ? target.refs : validRefs(op.refs, context.lastChapter);
    if (!refs.length) {
      rejected.push({ op: "modify", id: op.id, reason: "no-sources" });
      continue;
    }
    const tier = tierOf(op.tier, target.tier);
    const secretChanged = op.secret !== undefined;
    if (same(text) === same(target.text) && tier === target.tier && !secretChanged && refs.join() === target.refs.join()) {
      rejected.push({ op: "modify", id: op.id, reason: "no-change" });
      continue;
    }
    if (entries.some((entry) => entry.id !== target.id && entry.section === target.section && same(entry.text) === same(text))) {
      rejected.push({ op: "modify", id: op.id, reason: "duplicate" });
      continue;
    }
    const textChanged = same(text) !== same(target.text);
    let from = target.from;
    if (textChanged) {
      const given = typeof op.from === "number" && Number.isSafeInteger(op.from) && op.from > 0 ? Math.min(op.from, context.lastChapter) : 0;
      from = Math.max(target.from, given, ...refChapters(refs));
      if (from <= target.from) from = Math.max(target.from, context.lastChapter);
      target.earlier = [...target.earlier, { text: target.text, from: target.from, until: from > target.from ? from : undefined, ...(target.secret ? { secret: target.secret } : {}), refs: target.refs }].slice(-MEMORY_EARLIER_MAX);
    }
    const given = secretChanged ? (op.secret === null ? undefined : markFor(op.secret, text, refs, context.secrets)) : target.secret;
    const secret = stricterMark(given, guardSecret(text, refs, context.secrets));
    target.text = text;
    target.tier = tier;
    target.refs = refs;
    target.from = from;
    if (secret) target.secret = secret;
    else delete target.secret;
    target.at = at;
    modified.push(target.id);
  }
  entries = prune(entries);
  return { memory: { ...memory, entries, nextId, updatedAt: at }, added, modified, removed, rejected };
}

// ─── The author's changes ───────────────────────────────────────────────────

export type AuthorMemoryChange =
  | { kind: "add"; section: MemorySection; text: string; tier?: MemoryTier; from?: number; secret?: string }
  | { kind: "edit"; id: string; text?: string; tier?: MemoryTier; section?: MemorySection; from?: number; secret?: string | null }
  | { kind: "pin" | "unpin" | "exclude" | "include" | "delete"; id: string };

export interface AuthorMemoryResult {
  memory: BookMemory;
  /** The entry the change is about (the new one for an `add`). */
  id?: string;
  problem?: "unknown-entry" | "empty" | "invalid" | "section-full";
}

/**
 * The author's change to the memory. An edited or added entry is the author's (`by: "author"`): no update touches it. Pinning keeps an entry out of every update
 * and out of a rebuild; excluding it keeps it out of every prompt and out of every update (an update never adds the same text again).
 */
export function applyAuthorMemoryChange(memory: BookMemory, change: AuthorMemoryChange, context: { now: Date; secrets: readonly MemorySecretRule[] }): AuthorMemoryResult {
  const at = context.now.toISOString();
  if (change.kind === "add") {
    const text = memoryText(change.text);
    if (!MEMORY_SECTIONS.includes(change.section)) return { memory, problem: "invalid" };
    if (!text) return { memory, problem: "empty" };
    if (active(memory.entries).filter((entry) => entry.section === change.section).length >= MEMORY_SECTION_MAX_ENTRIES) return { memory, problem: "section-full" };
    const next = nextEntry(memory);
    const from = typeof change.from === "number" && Number.isSafeInteger(change.from) && change.from > 0 ? change.from : 0;
    const secret = markFor(change.secret, text, [], context.secrets);
    const entry: MemoryEntry = { id: next.id, section: change.section, text, tier: tierOf(change.tier, "compact"), refs: ["author"], from, ...(secret ? { secret } : {}), earlier: [], pinned: false, excluded: false, by: "author", at };
    return { memory: { ...memory, entries: [...memory.entries, entry], nextId: next.nextId, updatedAt: at }, id: entry.id };
  }
  const target = memory.entries.find((entry) => entry.id === change.id);
  if (!target) return { memory, problem: "unknown-entry" };
  const replace = (entry: MemoryEntry): AuthorMemoryResult => ({ memory: { ...memory, entries: memory.entries.map((item) => (item.id === entry.id ? entry : item)), updatedAt: at }, id: entry.id });
  switch (change.kind) {
    case "pin":
      return replace({ ...target, pinned: true, at });
    case "unpin":
      return replace({ ...target, pinned: false, at });
    case "exclude":
      return replace({ ...target, excluded: true, at });
    case "include":
      return replace({ ...target, excluded: false, at });
    case "delete":
      return { memory: { ...memory, entries: memory.entries.filter((entry) => entry.id !== change.id), updatedAt: at }, id: change.id };
    case "edit": {
      const text = change.text === undefined ? target.text : memoryText(change.text);
      if (!text) return { memory, problem: "empty" };
      if (change.section !== undefined && !MEMORY_SECTIONS.includes(change.section)) return { memory, problem: "invalid" };
      const given = change.secret === undefined ? target.secret : change.secret === null ? undefined : markFor(change.secret, text, target.refs, context.secrets);
      const secret = stricterMark(given, guardSecret(text, target.refs, context.secrets));
      const from = typeof change.from === "number" && Number.isSafeInteger(change.from) && change.from >= 0 ? change.from : target.from;
      const edited: MemoryEntry = { ...target, text, section: change.section ?? target.section, tier: tierOf(change.tier, target.tier), from, by: "author", at };
      if (secret) edited.secret = secret;
      else delete edited.secret;
      return replace(edited);
    }
  }
}

/** The entries an update must leave alone: pinned, excluded or the author's. */
export function untouchableEntries(memory: BookMemory): MemoryEntry[] {
  return memory.entries.filter((entry) => entry.pinned || entry.excluded || entry.by === "author");
}
