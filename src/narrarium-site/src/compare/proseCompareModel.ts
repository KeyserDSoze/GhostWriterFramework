import {
  EditorialVersionError,
  changeSetItemsFromChanges,
  compareProseCandidate,
  createChangeSet,
  identicalVersions,
  parseChapterFreeze,
  parseMarkdown,
  promoteProseCandidate,
  proseDraftUpstream,
  validateChangeSet,
  withFrontmatter,
  type BookFileChange,
  type BookStore,
  type ProseComparison,
  type ProsePromotion,
  type ProseSceneView,
  type UpstreamState,
} from "narrarium-engine";

/**
 * A draft of a chapter's prose (a candidate in the core's `drafts/<chapter>/`, its frontmatter saying the candidate, the run and its origin) next to the
 * chapter. The rules are the engine's: the pairing of the scenes (`compareProseCandidate`), the promotion as one set of changes for one commit
 * (`promoteProseCandidate`, which refuses a final that changed since the draft was made), the guards of a ChangeSet (`validateChangeSet`: a frozen
 * chapter, a locked decision) and what the run assumed of the Synopsis (`proseDraftUpstream`: a draft written from drafts of the Synopsis not adopted yet
 * waits for them, and is stale once one of them is rejected). This module reads the chapter through a `BookStore` and gathers what the panel shows.
 */

/** The key of the chapter's draft that records the author's (or the Director's) choice to keep the final: the draft stays in the drafts. */
export const PROSE_CHOICE_KEY = "choice";

export interface ProseKept {
  by: "author" | "director";
  at: string;
  rationale?: string;
}

/** Where the drafts stand with the drafts of the Synopsis their runs assumed (the engine's `proseDraftUpstream`). */
export type ProseUpstream = UpstreamState & { runs: string[] };

export interface ProseDraftsView {
  slug: string;
  candidate: { id: string; run?: string; round?: number; origin: string; createdAt?: string };
  comparison: ProseComparison;
  /** The chapter's draft as it was read: what a choice expects. */
  chapterDraft: { path: string; content: string; hash: string };
  /** The scenes whose draft was already used (their slot holds the final it replaced). */
  used: string[];
  /** The files that changed since the draft was made: the promotion refuses them. */
  stale: string[];
  frozen: boolean;
  kept: ProseKept | null;
  /** What the runs that wrote the drafts assumed of the Synopsis; `null`: it could not be read. */
  upstream: ProseUpstream | null;
  /** The chapter as it is and as the draft would make it, as the Director reads them. */
  texts: { current: string; draft: string };
  identical: boolean;
}

export type ProseRowKind = "chapter" | "pair" | "added" | "removed" | "used";

/** One row of the comparison: the chapter's own text, a scene and its draft, a scene the draft adds, one it leaves out, one already used. */
export interface ProseRow {
  key: string;
  kind: ProseRowKind;
  number: number;
  title: string;
  final?: ProseSceneView;
  draft?: ProseSceneView;
  /** The draft puts the scene at another place. */
  moved?: { from: number; to: number };
  identical: boolean;
  /** Its final changed since the draft was made: the draft of this scene cannot be used. */
  stale: boolean;
}

const SCENE = /^\/(\d{3}(?:-[^/]*)?|chapter)\.md$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function keptOf(value: unknown): ProseKept | null {
  if (!isRecord(value) || value.action !== "keep_current") return null;
  const by = value.by === "director" ? "director" : "author";
  return { by, at: typeof value.at === "string" ? value.at : "", ...(typeof value.rationale === "string" && value.rationale.trim() ? { rationale: value.rationale.trim() } : {}) };
}

/** The text of a scene as the Director reads it: its title, then its prose. */
function sceneText(scene: Pick<ProseSceneView, "title" | "body">): string {
  return [scene.title.trim() ? `### ${scene.title.trim()}` : "", scene.body.trim()].filter(Boolean).join("\n\n");
}

/** The chapter as it is (its text and its scenes in order) and as it would be with the draft: a scene the draft leaves out stays as it is. */
export function proseTexts(comparison: ProseComparison): { current: string; draft: string } {
  const ordered = (scenes: Array<{ number: number; text: string }>) => scenes.sort((left, right) => left.number - right.number).map((scene) => scene.text);
  const current = ordered([...comparison.pairs.map((pair) => ({ number: pair.final.number, text: sceneText(pair.final) })), ...comparison.removed.map((scene) => ({ number: scene.number, text: sceneText(scene) }))]);
  const draft = ordered([
    ...comparison.pairs.map((pair) => ({ number: pair.draft.number, text: sceneText(pair.draft) })),
    ...comparison.added.map((scene) => ({ number: scene.number, text: sceneText(scene) })),
    ...comparison.removed.map((scene) => ({ number: scene.number, text: sceneText(scene) })),
  ]);
  const finalChapter = comparison.chapter.final?.body.trim() ?? "";
  const draftChapter = comparison.chapter.draft?.body.trim() ?? finalChapter;
  return { current: [finalChapter, ...current].filter(Boolean).join("\n\n"), draft: [draftChapter, ...draft].filter(Boolean).join("\n\n") };
}

async function readAll(store: BookStore, paths: string[]): Promise<Array<{ path: string; content: string; hash: string }>> {
  if (!paths.length) return [];
  const files = store.readMany ? await store.readMany(paths) : (await Promise.all(paths.map((path) => store.read(path)))).filter((file) => file !== null);
  return files.map((file) => ({ path: file.path, content: file.content, hash: file.hash }));
}

/** The files that changed since the draft was made, as the engine's promotion finds them (a dry run: nothing is written). */
async function staleOf(store: BookStore, slug: string, candidate: string): Promise<string[]> {
  try {
    await promoteProseCandidate({ read: (path) => store.read(path), chapterSlug: slug, now: new Date(), by: "author", candidateId: candidate });
    return [];
  } catch (error) {
    if (error instanceof EditorialVersionError && error.code === "stale") return error.paths;
    return [];
  }
}

/** What the runs that wrote the chapter's drafts assumed of the Synopsis; `null` when it cannot be read (a run id or a run file that is not the engine's). */
async function upstreamOf(store: BookStore, slug: string): Promise<ProseUpstream | null> {
  try {
    return await proseDraftUpstream(store, slug);
  } catch {
    return null;
  }
}

/** Why the draft cannot be used for the whole chapter now (none: it can), in the order they are said. */
export type ProseBlock = "frozen" | "upstreamStale" | "upstreamPending" | "stale" | "identical";

export function proseBlocks(view: Pick<ProseDraftsView, "frozen" | "upstream" | "stale" | "identical">): ProseBlock[] {
  const blocks: ProseBlock[] = [];
  if (view.frozen) blocks.push("frozen");
  if (view.upstream?.state === "stale") blocks.push("upstreamStale");
  if (view.upstream?.state === "pending") blocks.push("upstreamPending");
  if (view.stale.length) blocks.push("stale");
  if (view.identical) blocks.push("identical");
  return blocks;
}

/** The chapter and its draft side by side; `null` when the drafts of the chapter hold no candidate. */
export async function loadProseDrafts(store: BookStore, slug: string): Promise<ProseDraftsView | null> {
  const entries = await store.list();
  const finalPaths = entries.map((entry) => entry.path).filter((path) => path.startsWith(`chapters/${slug}/`) && SCENE.test(path.slice(`chapters/${slug}`.length)));
  const draftPaths = entries.map((entry) => entry.path).filter((path) => path.startsWith(`drafts/${slug}/`) && SCENE.test(path.slice(`drafts/${slug}`.length)));
  const [finals, drafts] = await Promise.all([readAll(store, finalPaths), readAll(store, draftPaths)]);
  const chapterDraft = drafts.find((file) => file.path === `drafts/${slug}/chapter.md`);
  if (!chapterDraft) return null;
  const document = parseMarkdown(chapterDraft.content);
  const candidate = document.frontmatter.candidate;
  if (document.error || typeof candidate !== "string" || !candidate.trim()) return null;
  const comparison = compareProseCandidate({ finals, drafts, candidateId: candidate });
  const used = drafts.filter((file) => file.path !== chapterDraft.path && parseMarkdown(file.content).frontmatter.replaced_by === candidate).map((file) => file.path.slice(`drafts/${slug}/`.length, -3));
  const finalChapter = finals.find((file) => file.path === `chapters/${slug}/chapter.md`);
  const finalDocument = finalChapter ? parseMarkdown(finalChapter.content) : null;
  const frozen = Boolean(finalDocument && !finalDocument.error && parseChapterFreeze(finalDocument.frontmatter.frozen).freeze);
  const texts = proseTexts(comparison);
  const fm = document.frontmatter;
  return {
    slug,
    candidate: {
      id: candidate,
      ...(typeof fm.run === "string" && fm.run ? { run: fm.run } : {}),
      ...(typeof fm.round === "number" ? { round: fm.round } : {}),
      origin: typeof fm.origin === "string" && fm.origin ? fm.origin : "unknown",
      ...(typeof fm.created_at === "string" ? { createdAt: fm.created_at } : fm.created_at instanceof Date ? { createdAt: fm.created_at.toISOString() } : {}),
    },
    comparison,
    chapterDraft,
    used,
    stale: await staleOf(store, slug, candidate),
    frozen,
    kept: keptOf(fm[PROSE_CHOICE_KEY]),
    upstream: await upstreamOf(store, slug),
    texts,
    identical: identicalVersions(texts.current, texts.draft),
  };
}

/** The rows of the comparison, in the order of the chapter: its own text when the draft changes it, then the scenes. */
export function proseRows(view: ProseDraftsView): ProseRow[] {
  const { comparison, slug } = view;
  const staleScene = (draft: ProseSceneView) => view.stale.includes(`chapters/${slug}/${draft.slug}.md`) || view.stale.includes(draft.path);
  const rows: ProseRow[] = [];
  const chapter = comparison.chapter;
  if (chapter.draft && !chapter.identical) {
    rows.push({ key: "chapter", kind: "chapter", number: 0, title: "", ...(chapter.final ? { final: chapter.final } : {}), draft: chapter.draft, identical: false, stale: view.stale.includes(`chapters/${slug}/chapter.md`) });
  }
  for (const pair of comparison.pairs) {
    rows.push({ key: pair.draft.slug, kind: "pair", number: pair.draft.number, title: pair.draft.title || pair.final.title, final: pair.final, draft: pair.draft, ...(pair.moved ? { moved: { from: pair.final.number, to: pair.draft.number } } : {}), identical: pair.identical, stale: staleScene(pair.draft) });
  }
  for (const draft of comparison.added) rows.push({ key: draft.slug, kind: "added", number: draft.number, title: draft.title, draft, identical: false, stale: staleScene(draft) });
  for (const final of comparison.removed) rows.push({ key: final.slug, kind: view.used.includes(final.slug) ? "used" : "removed", number: final.number, title: final.title, final, identical: false, stale: false });
  return rows.sort((left, right) => left.number - right.number || left.key.localeCompare(right.key));
}

/** «Keep the final»: the chapter's draft records the choice (every other key kept); no final changes, and the draft stays in the drafts. */
export function keepFinalChange(view: ProseDraftsView, by: "author" | "director", now: Date, rationale?: string): BookFileChange {
  const choice = { action: "keep_current", by, at: now.toISOString(), ...(rationale?.trim() ? { rationale: rationale.trim() } : {}) };
  return { path: view.chapterDraft.path, content: withFrontmatter(view.chapterDraft.content, { [PROSE_CHOICE_KEY]: choice }), expectedHash: view.chapterDraft.hash };
}

export type PromotionRefusal =
  | { kind: "stale"; paths: string[] }
  | { kind: "frozen" }
  | { kind: "upstream"; state: "pending" | "stale"; reason: string }
  | { kind: "blocked"; messages: string[] }
  | { kind: "notFound" };

/**
 * The changes that use the draft — for the whole chapter, or for some scenes (`scenes`: the names of their files) — as ONE set for one commit, checked
 * before: never while the drafts of the Synopsis it was written from wait for the author or were rejected, and as a ChangeSet (a frozen chapter, a locked
 * decision, a file that changed). What would be refused is said, and nothing is written.
 */
export async function promotionChanges(store: BookStore, view: Pick<ProseDraftsView, "slug" | "candidate">, options: { scenes?: string[]; by: "author" | "director"; now: Date; language: string }): Promise<{ kind: "ok"; promotion: ProsePromotion } | { kind: "refused"; refusal: PromotionRefusal }> {
  const upstream = await upstreamOf(store, view.slug);
  if (upstream && upstream.state !== "clear") return { kind: "refused", refusal: { kind: "upstream", state: upstream.state, reason: upstream.reason ?? "" } };
  let promotion: ProsePromotion;
  try {
    promotion = await promoteProseCandidate({ read: (path) => store.read(path), chapterSlug: view.slug, now: options.now, by: options.by, candidateId: view.candidate.id, ...(options.scenes ? { scenes: options.scenes } : {}) });
  } catch (error) {
    if (!(error instanceof EditorialVersionError)) throw error;
    if (error.code === "stale") return { kind: "refused", refusal: { kind: "stale", paths: error.paths } };
    if (error.code === "not_found") return { kind: "refused", refusal: { kind: "notFound" } };
    return { kind: "refused", refusal: { kind: "blocked", messages: [error.message] } };
  }
  if (!promotion.changes.length) return { kind: "ok", promotion };
  const changeset = createChangeSet({ title: `Use the draft ${promotion.candidate} of ${view.slug}`, reason: "apply", items: changeSetItemsFromChanges(promotion.changes) });
  const blocking = (await validateChangeSet({ read: (path) => store.read(path) }, changeset, { language: options.language })).filter((validation) => validation.severity === "blocking");
  if (blocking.some((validation) => validation.code === "frozen_chapter" || validation.code === "frozen_record")) return { kind: "refused", refusal: { kind: "frozen" } };
  if (blocking.some((validation) => validation.code === "stale")) return { kind: "refused", refusal: { kind: "stale", paths: blocking.filter((validation) => validation.code === "stale").map((validation) => validation.path ?? "") } };
  if (blocking.length) return { kind: "refused", refusal: { kind: "blocked", messages: blocking.map((validation) => validation.message) } };
  return { kind: "ok", promotion };
}

/** The chapters whose drafts hold a candidate that waits for a choice (not kept, not used), with the title of the draft. */
export async function pendingProseChapters(store: BookStore): Promise<Array<{ slug: string; title: string }>> {
  const paths = (await store.list()).map((entry) => entry.path).filter((path) => /^drafts\/[^/]+\/chapter\.md$/.test(path));
  const files = await readAll(store, paths);
  return files.flatMap((file) => {
    const document = parseMarkdown(file.content);
    const candidate = document.frontmatter.candidate;
    if (document.error || typeof candidate !== "string" || !candidate.trim() || keptOf(document.frontmatter[PROSE_CHOICE_KEY])) return [];
    const slug = file.path.slice("drafts/".length, -"/chapter.md".length);
    return [{ slug, title: typeof document.frontmatter.title === "string" && document.frontmatter.title.trim() ? document.frontmatter.title.trim() : slug }];
  }).sort((left, right) => left.slug.localeCompare(right.slug));
}
