import {
  identicalVersions,
  keepCurrentProseChanges,
  listProseCandidates,
  loadProseCandidate,
  parseChapterFreeze,
  parseMarkdown,
  parseProseCandidatePath,
  planWritingPromotion,
  proseCandidateHash,
  proseCandidateStalePaths,
  proseCandidateState,
  proseDraftUpstream,
  compareProseCandidate,
  type BookFileChange,
  type BookStore,
  type ProseCandidate,
  type ProseCandidateState,
  type ProseComparison,
  type ProsePromotion,
  type ProseSceneView,
  type UpstreamState,
  type WritingMaintenanceItem,
  type WritingPromotionRefusal,
} from "narrarium-engine";

/**
 * The proposals of a chapter's prose (D11: each in its own folder, `editorial/candidates/prose/<id>/`, never in the working drafts) next to the text they
 * would replace — the consolidated text, or the working draft for a proposal made for the drafts. The rules are the engine's: the pairing of the scenes
 * (`compareProseCandidate`), where a proposal stands (`proseCandidateState`: a target changed since it was made makes it stale until the author compares it
 * again), the promotion as one commit with the derived data refreshed from the adopted text and the guards of a ChangeSet (`planWritingPromotion`), what
 * the run that wrote it assumed of the Synopsis (`proseDraftUpstream`). This module reads a chapter through a `BookStore` and gathers what the panel shows.
 */

export interface ProseKept {
  by: "author" | "director";
  at: string;
  rationale?: string;
}

/** Where the proposals stand with the drafts of the Synopsis their runs assumed (the engine's `proseDraftUpstream`). */
export type ProseUpstream = UpstreamState & { runs: string[] };

/** One proposal of the chapter, as the panel shows it. */
export interface ProseDraftsView {
  slug: string;
  candidate: { id: string; run?: string; round?: number; origin: string; createdAt?: string; prompt?: string; ghostwriter?: string; target: "final" | "draft"; status: ProseCandidate["status"]; error?: string; parents: string[] };
  /** The proposal as it was read, and its fingerprint then: what a choice expects (a proposal changed since is refused). */
  proposal: ProseCandidate;
  hash: string;
  comparison: ProseComparison;
  /** The scenes of the proposal already used. */
  used: string[];
  /** The target files that changed since the proposal was made (not compared again yet): it cannot be used over them. */
  stale: string[];
  /** The hashes of the target files as they are now (what «compare again» confirms). */
  current: Record<string, string>;
  frozen: boolean;
  kept: ProseKept | null;
  state: ProseCandidateState;
  /** What the runs that wrote the proposal assumed of the Synopsis; `null`: it could not be read. */
  upstream: ProseUpstream | null;
  /** The chapter as it is and as the proposal would make it, as the Director reads them. */
  texts: { current: string; draft: string };
  identical: boolean;
}

export type ProseRowKind = "chapter" | "pair" | "added" | "removed" | "used";

/** One row of the comparison: the chapter's own text, a scene and its proposal, a scene the proposal adds, one it leaves out, one already used. */
export interface ProseRow {
  key: string;
  kind: ProseRowKind;
  number: number;
  title: string;
  final?: ProseSceneView;
  draft?: ProseSceneView;
  /** The proposal puts the scene at another place. */
  moved?: { from: number; to: number };
  identical: boolean;
  /** Its target changed since the proposal was made: the proposal of this scene cannot be used until compared again. */
  stale: boolean;
}

const SCENE = /^\/(\d{3}(?:-[^/]*)?|chapter)\.md$/;
/** The proposals the panel shows: those waiting for a choice, kept, used in part, or stopped while being made. */
const SHOWN: ReadonlySet<ProseCandidate["status"]> = new Set(["proposed", "kept_current", "partially_applied", "failed", "generating"]);

function keptOf(candidate: ProseCandidate): ProseKept | null {
  const choice = candidate.choice;
  if (candidate.status !== "kept_current" || !choice) return null;
  return { by: choice.by, at: choice.at, ...(choice.rationale ? { rationale: choice.rationale } : {}) };
}

/** The text of a scene as the Director reads it: its title, then its prose. */
function sceneText(scene: Pick<ProseSceneView, "title" | "body">): string {
  return [scene.title.trim() ? `### ${scene.title.trim()}` : "", scene.body.trim()].filter(Boolean).join("\n\n");
}

/** The chapter as it is (its text and its scenes in order) and as it would be with the proposal: a scene the proposal leaves out stays as it is. */
export function proseTexts(comparison: ProseComparison): { current: string; draft: string } {
  const ordered = (scenes: Array<{ number: number; text: string }>) => scenes.sort((left, right) => left.number - right.number).map((scene) => scene.text);
  const current = ordered([...comparison.pairs.map((pair) => ({ number: pair.current.number, text: sceneText(pair.current) })), ...comparison.removed.map((scene) => ({ number: scene.number, text: sceneText(scene) }))]);
  const draft = ordered([
    ...comparison.pairs.map((pair) => ({ number: pair.proposed.number, text: sceneText(pair.proposed) })),
    ...comparison.added.map((scene) => ({ number: scene.number, text: sceneText(scene) })),
    ...comparison.removed.map((scene) => ({ number: scene.number, text: sceneText(scene) })),
  ]);
  const finalChapter = comparison.chapter.current?.body.trim() ?? "";
  const draftChapter = comparison.chapter.proposed?.body.trim() ?? finalChapter;
  return { current: [finalChapter, ...current].filter(Boolean).join("\n\n"), draft: [draftChapter, ...draft].filter(Boolean).join("\n\n") };
}

async function readAll(store: BookStore, paths: string[]): Promise<Array<{ path: string; content: string; hash: string }>> {
  if (!paths.length) return [];
  const files = store.readMany ? await store.readMany(paths) : (await Promise.all(paths.map((path) => store.read(path)))).filter((file) => file !== null);
  return files.map((file) => ({ path: file.path, content: file.content, hash: file.hash }));
}

/** What the runs that wrote a proposal assumed of the Synopsis; `null` when it cannot be read (a run id or a run file that is not the engine's). */
async function upstreamOf(store: BookStore, slug: string, candidate: string): Promise<ProseUpstream | null> {
  try {
    return await proseDraftUpstream(store, slug, candidate);
  } catch {
    return null;
  }
}

/** Why a proposal cannot be used for the whole chapter now (none: it can), in the order they are said. */
export type ProseBlock = "frozen" | "upstreamStale" | "upstreamPending" | "stale" | "identical" | "incomplete";

export function proseBlocks(view: Pick<ProseDraftsView, "frozen" | "upstream" | "stale" | "identical" | "state">): ProseBlock[] {
  const blocks: ProseBlock[] = [];
  if (view.state === "failed" || view.state === "generating") blocks.push("incomplete");
  if (view.frozen) blocks.push("frozen");
  if (view.upstream?.state === "stale") blocks.push("upstreamStale");
  if (view.upstream?.state === "pending") blocks.push("upstreamPending");
  if (view.stale.length) blocks.push("stale");
  if (view.identical) blocks.push("identical");
  return blocks;
}

/**
 * The proposals of a chapter next to its text, newest first (`scene`: only those that propose that scene; `only`: that proposal alone), each made into the
 * view the panel shows. An empty list when the chapter has none waiting.
 */
export async function loadProseDrafts(store: BookStore, slug: string, options: { scene?: string; only?: string } = {}): Promise<ProseDraftsView[]> {
  const entries = await store.list();
  const hashes = new Map(entries.map((entry) => [entry.path, entry.hash]));
  const manifests = await readAll(store, entries.map((entry) => entry.path).filter((path) => parseProseCandidatePath(path)?.file === "manifest" && (!options.only || parseProseCandidatePath(path)?.id === options.only)));
  const listed = listProseCandidates(manifests, slug).candidates.filter((candidate) => SHOWN.has(candidate.status) || (options.only !== undefined && candidate.id === options.only));
  const views: ProseDraftsView[] = [];
  const read = (path: string) => store.read(path);
  const finalPaths = entries.map((entry) => entry.path).filter((path) => path.startsWith(`chapters/${slug}/`) && SCENE.test(path.slice(`chapters/${slug}`.length)));
  const draftPaths = entries.map((entry) => entry.path).filter((path) => path.startsWith(`drafts/${slug}/`) && SCENE.test(path.slice(`drafts/${slug}`.length)));
  const [finals, drafts] = await Promise.all([readAll(store, finalPaths), readAll(store, draftPaths)]);
  const finalChapter = finals.find((file) => file.path === `chapters/${slug}/chapter.md`);
  const finalDocument = finalChapter ? parseMarkdown(finalChapter.content) : null;
  const frozen = Boolean(finalDocument && !finalDocument.error && parseChapterFreeze(finalDocument.frontmatter.frozen).freeze);
  for (const manifest of listed.reverse()) {
    const loaded = await loadProseCandidate(read, manifest.id);
    if (!loaded) continue;
    const candidate = loaded.candidate;
    if (options.scene && !candidate.slots.includes(options.scene)) continue;
    const current = candidate.target === "draft" ? drafts : finals;
    const comparison = compareProseCandidate({ current, candidate });
    const stale = proseCandidateStalePaths(candidate, hashes);
    const texts = proseTexts(comparison);
    views.push({
      slug,
      candidate: {
        id: candidate.id,
        ...(candidate.run ? { run: candidate.run } : {}),
        ...(candidate.round ? { round: candidate.round } : {}),
        origin: candidate.origin,
        createdAt: candidate.created_at,
        ...(candidate.prompt ? { prompt: candidate.prompt } : {}),
        ...(candidate.ghostwriter ? { ghostwriter: candidate.ghostwriter.slug } : {}),
        target: candidate.target,
        status: candidate.status,
        ...(candidate.error ? { error: candidate.error } : {}),
        parents: candidate.parents,
      },
      proposal: candidate,
      hash: proseCandidateHash(candidate),
      comparison,
      used: candidate.applied,
      stale,
      current: Object.fromEntries(current.map((file) => [file.path, file.hash])),
      frozen: candidate.target === "final" && frozen,
      kept: keptOf(candidate),
      state: proseCandidateState(candidate, hashes),
      upstream: await upstreamOf(store, slug, candidate.id),
      texts,
      identical: identicalVersions(texts.current, texts.draft),
    });
  }
  return views;
}

/** The rows of the comparison, in the order of the chapter: its own text when the proposal changes it, then the scenes (`scene`: that one only). */
export function proseRows(view: ProseDraftsView, scene?: string): ProseRow[] {
  const { comparison, slug } = view;
  const folder = view.candidate.target === "draft" ? "drafts" : "chapters";
  const staleScene = (draft: ProseSceneView) => view.stale.includes(`${folder}/${slug}/${draft.slug}.md`);
  const rows: ProseRow[] = [];
  const chapter = comparison.chapter;
  if (!scene && chapter.proposed && !chapter.identical) {
    rows.push({ key: "chapter", kind: "chapter", number: 0, title: "", ...(chapter.current ? { final: chapter.current } : {}), draft: chapter.proposed, identical: false, stale: view.stale.includes(`${folder}/${slug}/chapter.md`) });
  }
  for (const pair of comparison.pairs) {
    const used = view.used.includes(pair.proposed.slug);
    rows.push({ key: pair.proposed.slug, kind: used ? "used" : "pair", number: pair.proposed.number, title: pair.proposed.title || pair.current.title, final: pair.current, ...(used ? {} : { draft: pair.proposed }), ...(pair.moved ? { moved: { from: pair.current.number, to: pair.proposed.number } } : {}), identical: pair.identical, stale: !used && staleScene(pair.proposed) });
  }
  for (const draft of comparison.added) rows.push({ key: draft.slug, kind: view.used.includes(draft.slug) ? "used" : "added", number: draft.number, title: draft.title, draft, identical: false, stale: staleScene(draft) });
  if (!scene) for (const final of comparison.removed) rows.push({ key: final.slug, kind: "removed", number: final.number, title: final.title, final, identical: false, stale: false });
  return rows.filter((row) => !scene || row.key === scene).sort((left, right) => left.number - right.number || left.key.localeCompare(right.key));
}

/** «Keep the current text»: only the proposal changes (kept current, with the choice); no text of the book changes. No AI. */
export function keepFinalChange(view: ProseDraftsView, by: "author" | "director", now: Date, rationale?: string): BookFileChange {
  return keepCurrentProseChanges(view.proposal, by, now, rationale)[0];
}

export type PromotionRefusal =
  | WritingPromotionRefusal
  | { kind: "upstream"; state: "pending" | "stale"; reason: string };

/**
 * The changes that use a proposal — for the whole chapter, or for some scenes (`scenes`: their slots) — as ONE set for one commit with what the book derives
 * from the adopted text (the engine's `planWritingPromotion`), checked first: never while the drafts of the Synopsis it was written from wait for the author
 * or were rejected, never over a target that changed since (unless the author compared it again: `reviewed`), never when the proposal changed since it was
 * shown (`view.hash`), never over a frozen chapter or a locked decision. What would be refused is said, and nothing is written.
 */
export async function promotionChanges(store: BookStore, view: Pick<ProseDraftsView, "slug" | "candidate" | "hash">, options: { scenes?: string[]; by: "author" | "director"; now: Date; language: string; reviewed?: Record<string, string>; rationale?: string; replaceDraft?: boolean }): Promise<{ kind: "ok"; promotion: ProsePromotion; changes: BookFileChange[]; pending: WritingMaintenanceItem[] } | { kind: "refused"; refusal: PromotionRefusal }> {
  const upstream = await upstreamOf(store, view.slug, view.candidate.id);
  if (upstream && upstream.state !== "clear") return { kind: "refused", refusal: { kind: "upstream", state: upstream.state, reason: upstream.reason ?? "" } };
  const plan = await planWritingPromotion(store, { candidateId: view.candidate.id, by: options.by, expectedHash: view.hash, ...(options.scenes ? { scenes: options.scenes } : {}), ...(options.reviewed ? { reviewed: options.reviewed } : {}), ...(options.rationale ? { rationale: options.rationale } : {}), ...(options.replaceDraft ? { replaceDraft: true } : {}) }, { now: options.now, language: options.language });
  if (plan.status === "refused") return { kind: "refused", refusal: plan.refusal };
  return { kind: "ok", promotion: plan.promotion, changes: plan.changes, pending: plan.pending };
}

/** The chapters whose proposals wait for a choice (not kept, not used), with the title of the chapter the proposal names. */
export async function pendingProseChapters(store: BookStore): Promise<Array<{ slug: string; title: string }>> {
  const paths = (await store.list()).map((entry) => entry.path).filter((path) => parseProseCandidatePath(path)?.file === "manifest");
  const { candidates } = listProseCandidates(await readAll(store, paths));
  const chapters = new Map<string, string>();
  for (const candidate of candidates) {
    if (candidate.status !== "proposed" && candidate.status !== "partially_applied") continue;
    if (!chapters.has(candidate.chapter.slug)) chapters.set(candidate.chapter.slug, candidate.chapter.title || candidate.chapter.slug);
  }
  return [...chapters].map(([slug, title]) => ({ slug, title })).sort((left, right) => left.slug.localeCompare(right.slug));
}
