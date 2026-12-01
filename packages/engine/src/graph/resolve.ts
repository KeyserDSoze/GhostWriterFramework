import { chapterKey, formatRef, readRef, type RefSegment } from "../refs/refs.js";
import { resolveRef, type RefResolutionStatus, type UidChapter, type UidScene } from "../refs/uids.js";
import type { GraphSources } from "./model.js";
import { graphRegistry, type GraphPlannedScene } from "./registry.js";

/**
 * How the graph finds what a reference names, and where it is in the book: every reference of the graph's files resolves through the uids of the book
 * (`resolveRef`), the scenes a chapter's plan has not written yet, and the records of the graph (threads and their points, arcs and their stages,
 * propositions, links, terms, decisions, voices). The reading order (`graphReadingOrder`) places a chapter or a scene in this book, or in another book of the
 * saga, so that the checks, the queries and the projections compare positions and never guess them.
 */

export interface GraphRefResolution {
  status: RefResolutionStatus;
  /** How the graph names it: chapters and scenes by uid when they have one, every reference as `formatRef` writes it. */
  canonical?: string;
  chapter?: UidChapter;
  scene?: UidScene;
  /** A scene of a chapter's plan that is not written. */
  planned?: GraphPlannedScene;
  problem?: string;
}

/** The reference of a written scene: by uid when it has one, else `<chapter>#<scene>`. */
export function canonicalSceneRef(scene: Pick<UidScene, "uid" | "chapterSlug" | "slug">): string {
  return scene.uid ? `scene:${scene.uid}` : `scene:${scene.chapterSlug}#${scene.slug}`;
}

/** The reference of a chapter of the book: by uid when it has one, else by number (else by its folder, for a chapter without a number). */
export function canonicalChapterRef(chapter: Pick<UidChapter, "uid" | "number" | "slug">): string {
  if (chapter.uid) return `chapter:${chapter.uid}`;
  return chapter.number > 0 || !chapter.slug ? `chapter:${chapter.number}` : `chapter:${chapter.slug}`;
}

/** The reference of the contract of a chapter (`<chapter>/contract:chapter`) or of a scene of it (`<chapter>/scene:<id>/contract:scene`). */
export function contractGraphRef(chapter: string, sceneId?: string): string {
  return sceneId ? `${chapter}/scene:${sceneId}/contract:scene` : `${chapter}/contract:chapter`;
}

function suffix(base: string, rest: readonly RefSegment[]): string {
  return rest.length ? `${base}/${rest.map((segment) => `${segment.kind}:${segment.id}`).join("/")}` : base;
}

function resolvePlace(sources: GraphSources, segments: readonly RefSegment[]): GraphRefResolution {
  let cut = 0;
  while (cut < segments.length && (segments[cut].kind === "chapter" || segments[cut].kind === "scene")) cut += 1;
  const place = segments.slice(0, cut);
  const rest = segments.slice(cut);
  const chapterSegment = place.find((segment) => segment.kind === "chapter");
  const sceneSegment = place.find((segment) => segment.kind === "scene");
  const base = resolveRef(sources.uidIndex, { segments: [...place] }, sources.files);
  const contract = rest[0]?.kind === "contract" && rest.length === 1 ? rest[0] : undefined;
  const finish = (chapter: UidChapter | undefined, sceneKeyId: string | undefined, placeCanonical: string): string => {
    if (contract && chapter) {
      const chapterCanonicalRef = canonicalChapterRef(chapter);
      return sceneKeyId ? `${chapterCanonicalRef}/scene:${sceneKeyId}/contract:${contract.id}` : `${chapterCanonicalRef}/contract:${contract.id}`;
    }
    return suffix(placeCanonical, rest);
  };
  if (base.status === "invalid") return { status: "invalid", problem: base.problem };
  if (base.status === "missing") {
    const plans = sceneSegment ? graphRegistry(sources).planned.get(sceneSegment.id) : undefined;
    if (sceneSegment && plans?.length) {
      const chapter = chapterSegment ? resolveRef(sources.uidIndex, { segments: [chapterSegment] }).chapter : undefined;
      const planned = plans.find((plan) => !chapterSegment || (chapter !== undefined && plan.entry.number === chapter.number));
      if (planned) {
        const owner = chapter ?? sources.uidIndex.chapterByNumber.get(planned.entry.number);
        const legacy = chapterSegment ? !("uid" in chapterKey(chapterSegment.id)) : false;
        return { status: legacy ? "legacy" : "resolved", canonical: finish(owner, sceneSegment.id, `scene:${sceneSegment.id}`), ...(owner ? { chapter: owner } : {}), planned };
      }
    }
    return { status: "missing", problem: base.problem };
  }
  const chapter = base.chapter;
  if (base.scene) {
    const canonical = canonicalSceneRef(base.scene);
    return { status: base.status, canonical: finish(chapter, canonical.slice("scene:".length), canonical), ...(chapter ? { chapter } : {}), scene: base.scene };
  }
  if (chapter) return { status: base.status, canonical: finish(chapter, undefined, canonicalChapterRef(chapter)), chapter };
  return { status: base.status, canonical: suffix(formatRef({ segments: [...place] }), rest) };
}

/**
 * What a reference names in this book: its status (`resolved`, `legacy`: found by a number or a slug, which a renumbering breaks, `missing`, `invalid`, or
 * `external`: another book or the saga, to resolve there with the caller's permissions), how the graph names it, and the chapter or scene it is.
 */
export function resolveGraphRef(sources: GraphSources, ref: string): GraphRefResolution {
  const reading = readRef(ref);
  if (!reading.ref) return { status: "invalid", problem: reading.problem };
  const value = reading.ref;
  const own = sources.uidIndex.bookUid;
  if (value.scope && !(value.scope.kind === "book" && own && value.scope.id === own)) return { status: "external", canonical: formatRef(value) };
  const segments = value.segments;
  if (!segments.length) return { status: "resolved", canonical: own ? `book:${own}` : formatRef(value) };
  const first = segments[0];
  if (first.kind === "chapter" || first.kind === "scene") return resolvePlace(sources, segments);
  const canonical = formatRef({ segments });
  const registry = graphRegistry(sources);
  const second = segments[1];
  const found = (exists: boolean, what: string): GraphRefResolution => (exists ? { status: "resolved", canonical } : { status: "missing", canonical, problem: `${what} does not exist` });
  switch (first.kind) {
    case "thread": {
      const thread = registry.threads.get(first.id);
      if (!thread) return found(false, `the thread ${first.id}`);
      if (second?.kind === "point") {
        const owned = thread.points.some((point) => point.id === second.id);
        const shared = (registry.points.get(second.id) ?? []).some((record) => record.point.threads.includes(first.id));
        return found(owned || shared, `the point ${second.id} of the thread ${first.id}`);
      }
      return found(true, "");
    }
    case "point":
      return found(registry.points.has(first.id), `the point ${first.id}`);
    case "arc": {
      const arc = registry.arcs.get(first.id);
      if (!arc) return found(false, `the arc ${first.id}`);
      if (second?.kind === "point") return found(arc.stages.some((stage) => stage.id === second.id), `the stage ${second.id} of the arc ${first.id}`);
      return found(true, "");
    }
    case "knowledge":
      return found(registry.propositionById.has(first.id), `the proposition ${first.id}`);
    case "causal":
      return found(registry.linkById.has(first.id), `the causal link ${first.id}`);
    case "glossary":
      return found(registry.terms.has(first.id), `the term ${first.id}`);
    case "decision":
      return found(registry.decisions.has(first.id), `the decision ${first.id}`);
    case "voice":
      return found(registry.voices.has(first.id), `the voice of ${first.id}`);
    case "character":
    case "location":
    case "faction":
    case "item":
    case "secret":
    case "timeline-event": {
      const base = resolveRef(sources.uidIndex, { segments: [...segments] }, sources.files);
      return { ...base, canonical };
    }
    default:
      return { status: "resolved", canonical };
  }
}

/** How the graph names what a reference names (chapters and scenes by uid when they have one); a reference that resolves to nothing is kept as written. */
export function canonicalGraphRef(sources: GraphSources, ref: string): string {
  const resolution = resolveGraphRef(sources, ref);
  if (resolution.canonical) return resolution.canonical;
  const reading = readRef(ref);
  return reading.ref ? formatRef(reading.ref) : ref.trim();
}

/**
 * The chapter a threshold names (`reveal_in`, `known_from` of a secret or an event: a reference, a number or the folder of a chapter), as the graph names it;
 * `undefined` when it names no chapter of the book.
 */
export function graphThresholdRef(sources: GraphSources, value: string | undefined): string | undefined {
  const text = (value ?? "").trim();
  if (!text) return undefined;
  for (const candidate of [text, /^\d+$/.test(text) ? `chapter:${Number(text)}` : `chapter:${text}`]) {
    const resolution = resolveGraphRef(sources, candidate);
    if ((resolution.status === "resolved" || resolution.status === "legacy") && resolution.chapter && resolution.canonical) return resolution.canonical;
  }
  return undefined;
}

/** The chapter from which a secret is revealed: its `reveal_in`, else its `known_from`. */
export function secretRevealRef(sources: GraphSources, slug: string): string | undefined {
  const secret = graphRegistry(sources).secrets.get(slug);
  const canon = graphRegistry(sources).canon.get(`secret:${slug}`);
  return graphThresholdRef(sources, secret?.revealIn ?? canon?.revealIn) ?? graphThresholdRef(sources, secret?.knownFrom ?? canon?.knownFrom);
}

// ─── Reading order ──────────────────────────────────────────────────────────

/**
 * Where something is in reading order: the book (its place in the saga's order; this book when there is none), the chapter and, when it says one, the
 * scene. `external`: a chapter of another book, whose order inside that book is not known here.
 */
export interface GraphPosition {
  book: number;
  chapter: number;
  scene?: number;
  external?: boolean;
}

/** The reading order of a book and of its saga (`graphReadingOrder`). */
export interface GraphReadingOrder {
  /** The uid of this book. */
  book?: string;
  /** The books of the saga in reading order (this one included), when the caller gives them. */
  books: readonly string[];
  /** Where a chapter or a scene is, or `undefined` when it is nowhere this order knows. */
  position(ref: string): GraphPosition | undefined;
}

/** How two positions compare in reading order (negative: `left` first). */
export function compareGraphPositions(left: GraphPosition, right: GraphPosition): number {
  if (left.book !== right.book) return left.book - right.book;
  if (left.external || right.external) return 0;
  if (left.chapter !== right.chapter) return left.chapter - right.chapter;
  return (left.scene ?? 0) - (right.scene ?? 0);
}

/** Whether `left` is surely before `right`: an earlier book, an earlier chapter, or an earlier scene of the same chapter when both name one. */
export function isGraphPositionBefore(left: GraphPosition, right: GraphPosition): boolean {
  if (left.book !== right.book) return left.book < right.book;
  if (left.external || right.external) return false;
  if (left.chapter !== right.chapter) return left.chapter < right.chapter;
  if (left.scene === undefined || right.scene === undefined) return false;
  return left.scene < right.scene;
}

/**
 * Whether a reader at `viewer` has read what is at `item`: an earlier book or chapter, or the same chapter read whole; inside the chapter being read, only
 * a scene up to the reader's own (what the chapter holds somewhere, without a scene, may still be ahead).
 */
export function isGraphPositionReached(item: GraphPosition, viewer: GraphPosition): boolean {
  if (item.book !== viewer.book) return item.book < viewer.book;
  if (item.external || viewer.external) return false;
  if (item.chapter !== viewer.chapter) return item.chapter < viewer.chapter;
  if (viewer.scene === undefined) return true;
  if (item.scene === undefined) return false;
  return item.scene <= viewer.scene;
}

/**
 * The reading order of a book: chapters by their number (whatever their folder), scenes by their number, planned scenes by their place in the plan, and the
 * books of the saga in the order `books` gives (the positions of another book are known only by book). Positions are kept once computed.
 */
export function graphReadingOrder(sources: GraphSources, options: { books?: readonly string[] } = {}): GraphReadingOrder {
  const own = sources.uidIndex.bookUid;
  const books: readonly string[] = options.books?.length ? [...options.books] : own ? [own] : [];
  const here = own && books.includes(own) ? books.indexOf(own) : 0;
  const cache = new Map<string, GraphPosition | undefined>();
  const compute = (ref: string): GraphPosition | undefined => {
    const reading = readRef(ref);
    if (!reading.ref) return undefined;
    const scope = reading.ref.scope;
    if (scope && !(scope.kind === "book" && own && scope.id === own)) {
      if (scope.kind !== "book") return undefined;
      const index = books.indexOf(scope.id);
      return index < 0 ? undefined : { book: index, chapter: 0, external: true };
    }
    const resolution = resolveGraphRef(sources, ref);
    if (resolution.status !== "resolved" && resolution.status !== "legacy") return undefined;
    if (resolution.scene) return { book: here, chapter: resolution.scene.chapterNumber, scene: resolution.scene.number };
    if (resolution.planned) return { book: here, chapter: resolution.planned.entry.number, scene: resolution.planned.index + 1 };
    if (resolution.chapter) return { book: here, chapter: resolution.chapter.number };
    return undefined;
  };
  return {
    ...(own ? { book: own } : {}),
    books,
    position(ref: string): GraphPosition | undefined {
      if (cache.has(ref)) return cache.get(ref);
      const position = compute(ref);
      cache.set(ref, position);
      return position;
    },
  };
}

/** Items sorted in reading order by the reference `refOf` gives (what has no position last), then by `tie`. */
export function sortByGraphReadingOrder<T>(items: readonly T[], order: GraphReadingOrder, refOf: (item: T) => string, tie: (item: T) => string = refOf): T[] {
  return items
    .map((item) => ({ item, at: order.position(refOf(item)), key: tie(item) }))
    .sort((left, right) => {
      if (left.at && right.at) {
        const compared = compareGraphPositions(left.at, right.at);
        if (compared !== 0) return compared;
      } else if (left.at || right.at) return left.at ? -1 : 1;
      return left.key < right.key ? -1 : left.key > right.key ? 1 : 0;
    })
    .map((entry) => entry.item);
}
