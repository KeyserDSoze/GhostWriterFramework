import { renderMarkdown, parseMarkdown } from "../markdown/frontmatter.js";
import { sha256Hex } from "../util/hash.js";
import { OUTLINE_DESIGN_FIELDS, designMapping, readOutlineDesign, type OutlineChapterDesign, type OutlineDesignKey } from "./design.js";
import { DESIGN_HISTORY_DIR, isDesignFile, type DesignSnapshot } from "./design-history.js";
import { parseOutline, serializeOutlineChapter, type OutlineChapterEntry } from "./outline.js";
import { formatOrdinal, parseOutlineChapterPath } from "./paths.js";
import type { BookFileChange } from "./store.js";

/**
 * The Synopsis before and after a run of the design (#131): a version of the Synopsis and the Bible (`history/design/`, the one kept when a run began, or any other)
 * compared with the files as they are now, chapter by chapter and field by field, and what the author chose for each chapter: keep what was there (`old`), keep what
 * the run made (`new`), or ask the AI with a prompt (`prompt`). A choice is a file of its own, `outline-review/<version>/<NNN>.md`, outside `outline/`, so that no
 * reader of the Synopsis ever takes it for an entry; it says the fingerprints of the two entries it was made on, so that a choice made on an entry that changed since is
 * told apart (stale), never applied. Nothing here writes: the changes are returned, each expecting the file as it was read. Pure.
 */

export const OUTLINE_REVIEW_DIR = "outline-review";

export type OutlineChoiceKind = "old" | "new" | "prompt";
export const OUTLINE_CHOICE_KINDS: readonly OutlineChoiceKind[] = ["old", "new", "prompt"];

/** A prompt the author writes next to a chapter, at most. */
export const OUTLINE_CHOICE_PROMPT_MAX_CHARS = 4000;

export interface OutlineChoice {
  /** The version the chapter is compared with (`history/design/<when>-<why>.json`). */
  version: string;
  chapter: number;
  choice: OutlineChoiceKind;
  /** What the author asks of the AI for this chapter (a choice `prompt`); kept with any choice, so that changing one's mind loses nothing. */
  prompt: string;
  /** The fingerprint (`contentDigest`) of the entry in the version, and of the entry as it was when the author chose; empty: there was none. */
  before: string;
  after: string;
  /** When the author chose. */
  at: string;
  /** When the choice was carried out in the Synopsis. */
  applied?: string;
  /** What the AI proposed from the prompt (Phase 2): never in the Synopsis until the author applies it. */
  result?: OutlineChoiceResult;
}

/** The entry the AI proposes for a chapter from the author's prompt, the two versions and the book (`synopsis-merge`). */
export interface OutlineChoiceResult {
  at: string;
  title: string;
  body: string;
  ghostwriter?: string;
  design?: OutlineChapterDesign;
  /** What the AI did, in a line, in the language of the book. */
  note?: string;
  /** The fingerprints of what it was made from (`outlinePromptDigest` of the prompt, and the two entries): made from others, it is stale. */
  from: { prompt: string; before: string; after: string };
  /** When the author put it in the Synopsis, or let it go. */
  applied?: string;
  discarded?: string;
}

/** The fingerprint of a prompt, as a result says what it was made from. */
export async function outlinePromptDigest(prompt: string): Promise<string> {
  return (await sha256Hex(prompt.replace(/\r\n?/g, "\n").trim())).slice(0, 16);
}

/** The name of the comparisons with a version: the name of its file without `.json`. `null` for a path that is no version. */
export function outlineReviewKey(versionPath: string): string | null {
  const match = new RegExp(`^${DESIGN_HISTORY_DIR}/([^/]+)\\.json$`).exec(versionPath);
  return match ? match[1] : null;
}

/** The folder of the choices made against a version. */
export function outlineChoiceFolder(versionPath: string): string {
  const key = outlineReviewKey(versionPath);
  if (!key) throw new Error(`${versionPath} is not a version of the Synopsis.`);
  return `${OUTLINE_REVIEW_DIR}/${key}/`;
}

/** Where the choice for a chapter, against a version, is kept. */
export function outlineChoicePath(versionPath: string, chapter: number): string {
  return `${outlineChoiceFolder(versionPath)}${formatOrdinal(chapter)}.md`;
}

export function serializeOutlineChoice(choice: OutlineChoice): string {
  const result = choice.result;
  return renderMarkdown({
    type: "outline-review-choice",
    format: 1,
    compared_with: choice.version,
    chapter: choice.chapter,
    choice: choice.choice,
    before_digest: choice.before || undefined,
    after_digest: choice.after || undefined,
    chosen_at: choice.at,
    applied_at: choice.applied,
    ...(result ? {
      result: {
        at: result.at,
        title: result.title || undefined,
        body: result.body,
        ghostwriter: result.ghostwriter || undefined,
        note: result.note || undefined,
        prompt_digest: result.from.prompt,
        before_digest: result.from.before || undefined,
        after_digest: result.from.after || undefined,
        applied_at: result.applied,
        discarded_at: result.discarded,
        ...(result.design ? { design: designMapping(result.design) } : {}),
      },
    } : {}),
  }, choice.prompt.slice(0, OUTLINE_CHOICE_PROMPT_MAX_CHARS));
}

function readResult(value: unknown, moment: (value: unknown) => string | undefined): OutlineChoiceResult | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const at = moment(record.at);
  const prompt = typeof record.prompt_digest === "string" ? record.prompt_digest.trim() : "";
  if (!at || !prompt || typeof record.body !== "string") return undefined;
  const text = (key: string) => (typeof record[key] === "string" ? (record[key] as string).trim() : "");
  const design = record.design !== undefined ? readOutlineDesign(record.design).design : undefined;
  const applied = moment(record.applied_at);
  const discarded = moment(record.discarded_at);
  return {
    at,
    title: text("title"),
    body: record.body.trim(),
    ...(text("ghostwriter") ? { ghostwriter: text("ghostwriter") } : {}),
    ...(design ? { design } : {}),
    ...(text("note") ? { note: text("note") } : {}),
    from: { prompt, before: text("before_digest"), after: text("after_digest") },
    ...(applied ? { applied } : {}),
    ...(discarded ? { discarded } : {}),
  };
}

/** A choice as its file says it, or `null` when the file is not one (another file, a later format, a choice that is none of the three). */
export function readOutlineChoice(content: string | null | undefined): OutlineChoice | null {
  if (!content) return null;
  const { frontmatter, body, error } = parseMarkdown(content);
  if (error || frontmatter.type !== "outline-review-choice" || frontmatter.format !== 1) return null;
  const chapter = frontmatter.chapter;
  const choice = frontmatter.choice;
  const version = frontmatter.compared_with;
  const at = frontmatter.chosen_at;
  if (typeof chapter !== "number" || !Number.isSafeInteger(chapter) || chapter < 1) return null;
  if (!OUTLINE_CHOICE_KINDS.includes(choice as OutlineChoiceKind) || typeof version !== "string" || !outlineReviewKey(version)) return null;
  const moment = (value: unknown) => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : value instanceof Date ? value.toISOString() : undefined);
  const chosenAt = moment(at);
  if (!chosenAt) return null;
  const digest = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const applied = moment(frontmatter.applied_at);
  const result = readResult(frontmatter.result, moment);
  return {
    version,
    chapter,
    choice: choice as OutlineChoiceKind,
    prompt: body.slice(0, OUTLINE_CHOICE_PROMPT_MAX_CHARS),
    before: digest(frontmatter.before_digest),
    after: digest(frontmatter.after_digest),
    at: chosenAt,
    ...(applied ? { applied } : {}),
    ...(result ? { result } : {}),
  };
}

// ─── The comparison ─────────────────────────────────────────────────────────

/** A field of an entry the comparison tells apart: the four of the entry, then the seventeen of its design. */
export type OutlineFieldKey = "title" | "body" | "ghostwriter" | "origin" | OutlineDesignKey;
/** The value of a field (`null`: the entry does not say it). */
export type OutlineFieldValue = string | string[] | boolean | null;

export const OUTLINE_ENTRY_FIELDS: readonly OutlineFieldKey[] = ["title", "body", "ghostwriter", "origin"];

export interface OutlineFieldDifference {
  key: OutlineFieldKey;
  /** Whether it is a field of the design of the chapter. */
  design: boolean;
  before: OutlineFieldValue;
  after: OutlineFieldValue;
}

export interface OutlineChapterDifference {
  number: number;
  /** The entry changed, came after the version (`added`), or the version had it and the Synopsis no longer has (`removed`). */
  kind: "changed" | "added" | "removed";
  /** The entry in the version, and as it is now. */
  before: OutlineChapterEntry | null;
  after: OutlineChapterEntry | null;
  /** The fields that differ, in the order of the entry and of its design. */
  fields: OutlineFieldDifference[];
}

/** A file of the Synopsis that is no entry (the description, the brief, the notes of Brainstorming) or of the Bible, that differs from the version. */
export interface OutlineFileDifference {
  path: string;
  kind: "changed" | "added" | "removed";
  before: string | null;
  after: string | null;
}

export interface OutlineComparison {
  chapters: OutlineChapterDifference[];
  files: OutlineFileDifference[];
  /** The chapters that are the same in both. */
  unchanged: number[];
}

const text = (value: string | undefined | null) => (value ?? "").replace(/\r\n?/g, "\n").trim();

function designValue(design: OutlineChapterDesign | undefined, key: OutlineDesignKey): OutlineFieldValue {
  const value = design?.[key];
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    const items = value.map((item) => text(String(item))).filter(Boolean);
    return items.length ? items : null;
  }
  return text(String(value)) || null;
}

function fieldValue(entry: OutlineChapterEntry | null, key: OutlineFieldKey): OutlineFieldValue {
  if (!entry) return null;
  switch (key) {
    case "title": return text(entry.title) || null;
    case "body": return text(entry.body) || null;
    case "ghostwriter": return text(entry.ghostwriter) || null;
    case "origin": return entry.origin;
    default: return designValue(entry.design, key);
  }
}

function sameValue(left: OutlineFieldValue, right: OutlineFieldValue): boolean {
  if (Array.isArray(left) || Array.isArray(right)) return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((item, index) => item === right[index]);
  return left === right;
}

const FIELDS: ReadonlyArray<{ key: OutlineFieldKey; design: boolean }> = [
  ...OUTLINE_ENTRY_FIELDS.map((key) => ({ key, design: false })),
  ...OUTLINE_DESIGN_FIELDS.map((field) => ({ key: field.key as OutlineFieldKey, design: true })),
];

/** The fields that differ between two entries (either may be missing: then every field the other says). */
export function outlineFieldDifferences(before: OutlineChapterEntry | null, after: OutlineChapterEntry | null): OutlineFieldDifference[] {
  const differences: OutlineFieldDifference[] = [];
  for (const { key, design } of FIELDS) {
    const left = fieldValue(before, key);
    const right = fieldValue(after, key);
    if (!sameValue(left, right)) differences.push({ key, design, before: left, after: right });
  }
  return differences;
}

/**
 * A version of the Synopsis and the Bible against the files as they are now (`current`, with the hash of each file: what a change of them expects). The entries are
 * matched by the number of their chapter, whatever the name of their file; an entry whose fields are all the same is unchanged, whatever else of its file moved.
 */
export async function compareOutlineVersion(version: Pick<DesignSnapshot, "files">, current: ReadonlyArray<{ path: string; content: string; hash?: string }>): Promise<OutlineComparison> {
  const now = current.filter((file) => isDesignFile(file.path));
  const then = Object.entries(version.files).map(([path, content]) => ({ path, content }));
  const [before, after] = await Promise.all([parseOutline(then), parseOutline(now)]);
  const beforeOf = new Map(before.chapters.map((entry) => [entry.number, entry]));
  const afterOf = new Map(after.chapters.map((entry) => [entry.number, entry]));
  const numbers = [...new Set([...beforeOf.keys(), ...afterOf.keys()])].sort((left, right) => left - right);
  const chapters: OutlineChapterDifference[] = [];
  const unchanged: number[] = [];
  for (const number of numbers) {
    const old = beforeOf.get(number) ?? null;
    const fresh = afterOf.get(number) ?? null;
    const fields = outlineFieldDifferences(old, fresh);
    if (old && fresh && !fields.length) {
      unchanged.push(number);
      continue;
    }
    chapters.push({ number, kind: !old ? "added" : !fresh ? "removed" : "changed", before: old, after: fresh, fields });
  }
  const isEntry = (path: string) => parseOutlineChapterPath(path) !== null;
  const nowByPath = new Map(now.map((file) => [file.path, file.content]));
  const paths = [...new Set([...now.map((file) => file.path), ...then.map((file) => file.path)])].filter((path) => !isEntry(path)).sort((left, right) => left.localeCompare(right));
  const files: OutlineFileDifference[] = [];
  for (const path of paths) {
    const old = version.files[path] ?? null;
    const fresh = nowByPath.get(path) ?? null;
    if (old !== null && fresh !== null && text(old) === text(fresh)) continue;
    files.push({ path, kind: old === null ? "added" : fresh === null ? "removed" : "changed", before: old, after: fresh });
  }
  return { chapters, files, unchanged };
}

// ─── The choices ─────────────────────────────────────────────────────────────

/** Where a chapter stands: nothing chosen, a choice made on the entries as they are, or a choice made on an entry that changed since (`stale`: it is chosen again). */
export type OutlineChoiceState = "undecided" | "chosen" | "stale";

/** Whether a choice still holds for a chapter: it was made on the entry the Synopsis has now. */
export function outlineChoiceState(difference: Pick<OutlineChapterDifference, "after">, choice: OutlineChoice | undefined): OutlineChoiceState {
  if (!choice) return "undecided";
  return choice.after === (difference.after?.contentDigest ?? "") ? "chosen" : "stale";
}

/** The choice of a chapter as the author makes it now, on the entries the comparison has. */
export function outlineChoiceFor(versionPath: string, difference: Pick<OutlineChapterDifference, "number" | "before" | "after">, choice: OutlineChoiceKind, at: string, prompt = ""): OutlineChoice {
  return {
    version: versionPath,
    chapter: difference.number,
    choice,
    prompt,
    before: difference.before?.contentDigest ?? "",
    after: difference.after?.contentDigest ?? "",
    at,
  };
}

/** The change that writes a choice in its file (`existing`: the file as it was read, with its hash; absent: there is none yet). */
export function outlineChoiceChange(choice: OutlineChoice, existing?: { hash?: string } | null): BookFileChange {
  return { path: outlineChoicePath(choice.version, choice.chapter), content: serializeOutlineChoice(choice), expectedHash: existing?.hash ?? null };
}

/**
 * What carrying out the choices writes in the Synopsis: every chapter whose choice is `old` (and still holds) gets the entry of the version back (an entry that came
 * after the version is removed; one the Synopsis lost comes back), each change expecting the file as it was read. `new` writes nothing: the entry is already the one
 * the author keeps. `prompt` is the AI's (Phase 2), and is left out here. The chapters carried out are returned with the changes.
 */
export function outlineChoiceChanges(
  version: Pick<DesignSnapshot, "files">,
  comparison: Pick<OutlineComparison, "chapters">,
  choices: ReadonlyMap<number, OutlineChoice>,
): { changes: BookFileChange[]; restored: number[] } {
  const changes: BookFileChange[] = [];
  const restored: number[] = [];
  for (const difference of comparison.chapters) {
    const choice = choices.get(difference.number);
    if (!choice || choice.choice !== "old" || outlineChoiceState(difference, choice) !== "chosen") continue;
    const { before, after } = difference;
    if (before) {
      const content = version.files[before.path];
      if (content === undefined) continue;
      if (after && after.path !== before.path) changes.push({ path: after.path, content: null, expectedHash: after.hash ?? null });
      changes.push({ path: before.path, content, expectedHash: after && after.path === before.path ? after.hash ?? null : null });
    } else if (after) {
      changes.push({ path: after.path, content: null, expectedHash: after.hash ?? null });
    }
    restored.push(difference.number);
  }
  return { changes, restored };
}

// ─── What the AI proposes (Phase 2) ─────────────────────────────────────────

/** Where the AI's version of a chapter stands: none yet, a proposal that holds, one made from another prompt or other entries (`stale`), applied, or let go. */
export type OutlineResultState = "none" | "proposed" | "stale" | "applied" | "discarded";

/** Whether the AI's version of a chapter still holds: made from the prompt the choice has now and from the two entries the comparison has. */
export async function outlineResultState(difference: Pick<OutlineChapterDifference, "before" | "after">, choice: OutlineChoice | undefined): Promise<OutlineResultState> {
  const result = choice?.result;
  if (!result) return "none";
  if (result.applied) return "applied";
  if (result.discarded) return "discarded";
  const held = result.from.prompt === (await outlinePromptDigest(choice.prompt))
    && result.from.before === (difference.before?.contentDigest ?? "")
    && result.from.after === (difference.after?.contentDigest ?? "");
  return held ? "proposed" : "stale";
}

/**
 * The chapters whose prompt waits for the AI («Execute all the actions»): a choice `prompt` that holds, with a prompt, and no version of the AI that holds for it (none,
 * stale, or let go). In the order of the chapters.
 */
export async function outlinePromptChapters(comparison: Pick<OutlineComparison, "chapters">, choices: ReadonlyMap<number, OutlineChoice>): Promise<number[]> {
  const chapters: number[] = [];
  for (const difference of comparison.chapters) {
    const choice = choices.get(difference.number);
    if (!choice || choice.choice !== "prompt" || !choice.prompt.trim() || outlineChoiceState(difference, choice) !== "chosen") continue;
    const state = await outlineResultState(difference, choice);
    if (state === "none" || state === "stale" || state === "discarded") chapters.push(difference.number);
  }
  return chapters;
}

/** The entry an AI's version of a chapter writes once the author uses it: hers now, keeping the keys of the entry it replaces, expecting it as it was read. */
function authorEntryChange(difference: Pick<OutlineChapterDifference, "number" | "before" | "after">, entry: Pick<OutlineChoiceResult, "title" | "body" | "ghostwriter" | "design">): BookFileChange {
  const after = difference.after;
  const content = serializeOutlineChapter({
    number: difference.number,
    title: entry.title,
    body: entry.body,
    ...(entry.ghostwriter ? { ghostwriter: entry.ghostwriter } : {}),
    ...(entry.design ? { design: entry.design } : {}),
    origin: "author",
    ...(after ? { frontmatter: Object.fromEntries(Object.entries(after.frontmatter).filter(([key]) => key !== "design" && key !== "digest")) } : {}),
  });
  const path = after?.path ?? difference.before?.path ?? `outline/chapters/${formatOrdinal(difference.number)}.md`;
  return { path, content, expectedHash: after?.hash ?? null };
}

/**
 * What putting the AI's version of a chapter in the Synopsis writes: the entry, the author's now (the author chose it), keeping the keys of the entry it replaces and
 * expecting it as it was read; and the choice, which says when. `null` when the version no longer holds.
 */
export async function outlineResultChanges(difference: Pick<OutlineChapterDifference, "number" | "before" | "after">, choice: OutlineChoice, existing: { hash?: string } | null, now: string): Promise<BookFileChange[] | null> {
  const result = choice.result;
  if (!result || (await outlineResultState(difference, choice)) !== "proposed") return null;
  return [authorEntryChange(difference, result), outlineChoiceChange({ ...choice, applied: now, result: { ...result, applied: now } }, existing)];
}

// ─── What a review on request that rewrites proposes (Phase 3) ──────────────

/**
 * The version a review on request that rewrites (`DesignReviewRequest.rewrite`) made of an entry of the author's, which it never rewrites: it is kept for her, against
 * the version the review kept when it began, in a file of its own next to the choice of the chapter (`<NNN>.review.md`), and written in the Synopsis only when she uses
 * it. It holds while the entry is the one it was made from.
 */
export interface OutlineReviewVersion {
  /** The version the review kept when it began (`history/design/<when>-run.json`). */
  version: string;
  chapter: number;
  at: string;
  title: string;
  body: string;
  ghostwriter?: string;
  design?: OutlineChapterDesign;
  note?: string;
  /** The vote the review gave the entry, and the one it was asked to reach. */
  overall: number | null;
  target: number;
  /** The fingerprints of the entry in the version and of the entry it was made from. */
  from: { before: string; after: string };
  applied?: string;
  discarded?: string;
}

/** Where the review's version of a chapter, against a version, is kept. */
export function outlineReviewVersionPath(versionPath: string, chapter: number): string {
  return `${outlineChoiceFolder(versionPath)}${formatOrdinal(chapter)}.review.md`;
}

export function serializeOutlineReviewVersion(entry: OutlineReviewVersion): string {
  return renderMarkdown({
    type: "outline-review-version",
    format: 1,
    compared_with: entry.version,
    chapter: entry.chapter,
    source: "review",
    at: entry.at,
    overall: entry.overall ?? undefined,
    target: entry.target,
    title: entry.title || undefined,
    ghostwriter: entry.ghostwriter || undefined,
    note: entry.note || undefined,
    before_digest: entry.from.before || undefined,
    after_digest: entry.from.after || undefined,
    applied_at: entry.applied,
    discarded_at: entry.discarded,
    ...(entry.design ? { design: designMapping(entry.design) } : {}),
  }, entry.body);
}

/** The review's version as its file says it, or `null` when the file is not one. */
export function readOutlineReviewVersion(content: string | null | undefined): OutlineReviewVersion | null {
  if (!content) return null;
  const { frontmatter, body, error } = parseMarkdown(content);
  if (error || frontmatter.type !== "outline-review-version" || frontmatter.format !== 1) return null;
  const moment = (value: unknown) => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : value instanceof Date ? value.toISOString() : undefined);
  const text = (key: string) => (typeof frontmatter[key] === "string" ? (frontmatter[key] as string).trim() : "");
  const { chapter, compared_with: version, overall, target } = frontmatter;
  const at = moment(frontmatter.at);
  if (typeof chapter !== "number" || !Number.isSafeInteger(chapter) || chapter < 1 || typeof version !== "string" || !outlineReviewKey(version) || !at || !body.trim()) return null;
  if (typeof target !== "number" || !Number.isFinite(target)) return null;
  const design = frontmatter.design !== undefined ? readOutlineDesign(frontmatter.design).design : undefined;
  const applied = moment(frontmatter.applied_at);
  const discarded = moment(frontmatter.discarded_at);
  return {
    version,
    chapter,
    at,
    title: text("title"),
    body: body.trim(),
    ...(text("ghostwriter") ? { ghostwriter: text("ghostwriter") } : {}),
    ...(design ? { design } : {}),
    ...(text("note") ? { note: text("note") } : {}),
    overall: typeof overall === "number" && Number.isFinite(overall) ? overall : null,
    target,
    from: { before: text("before_digest"), after: text("after_digest") },
    ...(applied ? { applied } : {}),
    ...(discarded ? { discarded } : {}),
  };
}

/** Where the review's version of a chapter stands (`OutlineResultState`): it holds while the entry in the version and the entry now are the ones it was made from. */
export function outlineReviewVersionState(entries: { before: Pick<OutlineChapterEntry, "contentDigest"> | null; after: Pick<OutlineChapterEntry, "contentDigest"> | null }, entry: OutlineReviewVersion | undefined): OutlineResultState {
  if (!entry) return "none";
  if (entry.applied) return "applied";
  if (entry.discarded) return "discarded";
  return entry.from.before === (entries.before?.contentDigest ?? "") && entry.from.after === (entries.after?.contentDigest ?? "") ? "proposed" : "stale";
}

/** The change that writes the review's version in its file (`existing`: the file as it was read). */
export function outlineReviewVersionChange(entry: OutlineReviewVersion, existing?: { hash?: string } | null): BookFileChange {
  return { path: outlineReviewVersionPath(entry.version, entry.chapter), content: serializeOutlineReviewVersion(entry), expectedHash: existing?.hash ?? null };
}

/** What using the review's version writes: the entry, the author's, and the file of the version, which says when. `null` when it no longer holds. */
export function outlineReviewVersionChanges(difference: Pick<OutlineChapterDifference, "number" | "before" | "after">, entry: OutlineReviewVersion, existing: { hash?: string } | null, now: string): BookFileChange[] | null {
  if (outlineReviewVersionState(difference, entry) !== "proposed") return null;
  return [authorEntryChange(difference, entry), outlineReviewVersionChange({ ...entry, applied: now }, existing)];
}
