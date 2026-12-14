import { randomId } from "../util/hash.js";

/**
 * Stable references between the parts of a book or of a saga: what a thread point, an edge of the narrative graph, a contract, a finding, a
 * research or an editorial decision points to. A reference is a path of segments `kind:id` joined by `/`: `chapter:ch-k3v9q2a7`,
 * `book:bk-3f9a…/chapter:ch-…/scene:sc-…`, `secret:the-wreck`, `thread:t-001/point:p-002`. A reference that starts with `book:` (or `saga:`)
 * points into another repository and must be resolved through the catalog and the permissions of the caller, never through the text.
 *
 * Chapters and scenes are named by their stable uid (`ch-…`, `sc-…`, kept in `uid:` of their frontmatter through renames, renumbering and
 * moves); a reference written before uids existed may still name a chapter by its number (`chapter:7`) or a scene by its slug
 * (`scene:007-the-wreck/001-arrival`): `resolveRef` (see `uids.ts`) follows both, and says when a legacy reference no longer resolves.
 */

export const REF_KINDS = [
  "saga",
  "book",
  "chapter",
  "scene",
  "outline",
  "character",
  "location",
  "faction",
  "item",
  "secret",
  "timeline-event",
  "event",
  "thread",
  "point",
  "arc",
  "promise",
  "knowledge",
  "causal",
  "contract",
  "decision",
  "question",
  "research",
  "evidence",
  "idea",
  "finding",
  "run",
  "candidate",
  "changeset",
  "theme",
  "motif",
  "glossary",
  "voice",
] as const;

export type RefKind = (typeof REF_KINDS)[number];

export interface RefSegment {
  kind: RefKind;
  id: string;
}

/** A parsed reference: the segments in order, and the repository it points into when it is not the book that holds it. */
export interface NarrativeRef {
  /** `book:<uid>` or `saga:<uid>` of another repository; absent for a reference inside the same repository. */
  scope?: RefSegment;
  segments: RefSegment[];
}

const KIND_SET: ReadonlySet<string> = new Set(REF_KINDS);
/** Letters of any script, digits and `._-#`: what slugs, uids, numbers and ids of the book files use. No `/`, `:`, spaces or control characters. */
const ID_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N}._#-]{0,159}$/u;
export const REF_MAX_CHARS = 600;
const MAX_SEGMENTS = 6;

export class RefError extends Error {
  constructor(readonly ref: string, message: string) {
    super(message);
    this.name = "RefError";
  }
}

/** The reference as a value, or why it is not one (in English): never a guess. */
export function readRef(value: unknown): { ref?: NarrativeRef; problem?: string } {
  if (typeof value !== "string") return { problem: "a reference must be text" };
  const text = value.trim();
  if (!text) return { problem: "the reference is empty" };
  if (text.length > REF_MAX_CHARS) return { problem: `the reference is longer than ${REF_MAX_CHARS} characters` };
  const parts = text.split("/");
  if (parts.length > MAX_SEGMENTS) return { problem: `the reference has more than ${MAX_SEGMENTS} segments` };
  const segments: RefSegment[] = [];
  for (const part of parts) {
    const separator = part.indexOf(":");
    if (separator <= 0) return { problem: `«${part}» is not kind:id` };
    const kind = part.slice(0, separator);
    const id = part.slice(separator + 1);
    if (!KIND_SET.has(kind)) return { problem: `«${kind}» is not a kind of reference` };
    if (!ID_PATTERN.test(id)) return { problem: `«${id}» is not a valid id` };
    segments.push({ kind: kind as RefKind, id });
  }
  let scope: RefSegment | undefined;
  if (segments[0].kind === "book" || segments[0].kind === "saga") {
    scope = segments[0];
    segments.shift();
  }
  if (scope && segments.some((segment) => segment.kind === "book" || segment.kind === "saga")) return { problem: "a reference points into one repository at most" };
  if (!scope && segments.slice(1).some((segment) => segment.kind === "book" || segment.kind === "saga")) return { problem: "book and saga can only start a reference" };
  return { ref: { ...(scope ? { scope } : {}), segments } };
}

export function parseRef(value: string): NarrativeRef {
  const reading = readRef(value);
  if (!reading.ref) throw new RefError(String(value), `Invalid reference «${String(value)}»: ${reading.problem}.`);
  return reading.ref;
}

export function isRef(value: unknown): value is string {
  return readRef(value).ref !== undefined;
}

export function formatRef(ref: NarrativeRef): string {
  const segments = ref.scope ? [ref.scope, ...ref.segments] : ref.segments;
  return segments.map((segment) => `${segment.kind}:${segment.id}`).join("/");
}

/** `kind:id` (and the scope, when given), checked. */
export function makeRef(kind: RefKind, id: string, scope?: RefSegment): string {
  return formatRef(parseRef(scope ? `${scope.kind}:${scope.id}/${kind}:${id}` : `${kind}:${id}`));
}

/** The last segment: what the reference finally names (`scene` of `chapter:…/scene:…`). */
export function refTarget(ref: NarrativeRef): RefSegment | undefined {
  return ref.segments[ref.segments.length - 1] ?? ref.scope;
}

/** The reference without its repository: how the repository it points into names the same thing. */
export function localPart(ref: NarrativeRef): NarrativeRef {
  return { segments: ref.segments };
}

/** Whether the reference points into another repository (a book of the saga, the saga itself). */
export function isCrossRepository(ref: NarrativeRef, here?: RefSegment): boolean {
  if (!ref.scope) return false;
  return !here || ref.scope.kind !== here.kind || ref.scope.id !== here.id;
}

/** The same reference seen from another repository: the scope is added (`book:<uid>/…`), or removed when it is that repository. */
export function scopedRef(ref: NarrativeRef, repository: RefSegment): NarrativeRef {
  if (ref.scope) return ref;
  return { scope: repository, segments: ref.segments };
}

export function sameRef(left: string, right: string): boolean {
  const a = readRef(left).ref;
  const b = readRef(right).ref;
  return Boolean(a && b) && formatRef(a!) === formatRef(b!);
}

// ─── Uids ───────────────────────────────────────────────────────────────────

/** The prefixes of the stable uids the engine assigns. */
export const UID_PREFIXES = {
  book: "bk",
  saga: "sg",
  project: "pj",
  chapter: "ch",
  scene: "sc",
  point: "p",
  arc: "arc",
  knowledge: "kn",
  causal: "cz",
  contract: "ct",
  evidence: "ev",
  run: "run",
  candidate: "cand",
  changeset: "cs",
  idea: "idea",
  finding: "fd",
  research: "rq",
} as const;

export type UidKind = keyof typeof UID_PREFIXES;

const UID_PATTERN = /^(bk|sg|pj|ch|sc|p|arc|kn|cz|ct|ev|run|cand|cs|idea|fd|rq)-[0-9a-z]{6,32}$/;

/** A new stable uid: the prefix of its kind and twelve base-36 characters of a random UUID (`ch-k3v9q2a7m1x0`). */
export function newUid(kind: UidKind): string {
  const hex = randomId().replace(/-/g, "");
  const value = BigInt(`0x${hex.slice(0, 16)}`).toString(36).padStart(12, "0").slice(-12);
  return `${UID_PREFIXES[kind]}-${value}`;
}

export function isUid(value: unknown, kind?: UidKind): boolean {
  if (typeof value !== "string" || !UID_PATTERN.test(value)) return false;
  return kind === undefined || value.startsWith(`${UID_PREFIXES[kind]}-`);
}

/** What a chapter key of a reference is: a stable uid, a legacy number, or the slug of the chapter folder. */
export function chapterKey(id: string): { uid: string } | { number: number } | { slug: string } {
  if (isUid(id, "chapter")) return { uid: id };
  if (/^\d{1,6}$/.test(id)) return { number: Number(id) };
  return { slug: id };
}

/** What a scene key is: a stable uid, or `<chapter-slug>#<scene-slug>` for a legacy scene. */
export function sceneKey(id: string): { uid: string } | { chapter: string; scene: string } | { invalid: true } {
  if (isUid(id, "scene")) return { uid: id };
  const hash = id.indexOf("#");
  if (hash > 0 && hash < id.length - 1) return { chapter: id.slice(0, hash), scene: id.slice(hash + 1) };
  return { invalid: true };
}

/** The reference of a chapter: by uid when it has one, else by number (legacy). */
export function chapterRef(chapter: { uid?: string; number?: number }): string {
  if (chapter.uid && isUid(chapter.uid, "chapter")) return `chapter:${chapter.uid}`;
  if (typeof chapter.number === "number" && Number.isSafeInteger(chapter.number) && chapter.number > 0) return `chapter:${chapter.number}`;
  throw new RefError(String(chapter.uid ?? chapter.number), "A chapter reference needs a uid or a number.");
}

/** The reference of a scene: by uid when it has one, else by the slugs of its chapter and of its file (legacy). */
export function sceneRef(scene: { uid?: string; chapter?: string; slug?: string }): string {
  if (scene.uid && isUid(scene.uid, "scene")) return `scene:${scene.uid}`;
  if (scene.chapter && scene.slug) return `scene:${scene.chapter}#${scene.slug}`;
  throw new RefError(String(scene.uid ?? scene.slug), "A scene reference needs a uid or the slugs of its chapter and file.");
}
