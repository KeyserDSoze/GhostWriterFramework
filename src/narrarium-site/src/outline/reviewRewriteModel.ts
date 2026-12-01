import {
  AI_CAPABILITIES,
  designText,
  estimateDesignReview,
  estimateModelOf,
  outlineReviewVersionChange,
  outlineReviewVersionChanges,
  outlineReviewVersionState,
  parseOutline,
  pickAiRuntimeConfig,
  readOutlineReviewVersion,
  type BookFileChange,
  type DesignReviewEstimate,
  type DesignReviewRequest,
  type OutlineChapterEntry,
  type OutlineResultState,
  type OutlineReviewVersion,
} from "narrarium-engine";
import type { AppSettings } from "@/types/settings";

/**
 * A review of the design on request that writes again what falls short (#131, Phase 3), in the Studio: what a start asks (`DesignReviewRequest`), what it costs before it
 * runs (the engine's `estimateDesignReview`, priced with the models this browser routes the director's and the writer's roles to), and the versions it made of the
 * author's chapters (`OutlineReviewVersion`), which wait for her in «Before and after». The rules are the engine's.
 */

/** The personal server from which a review on request rewrites (`autopilot-design-review-rewrite`). */
export const REVIEW_REWRITE_SERVER_VERSION = "0.1.34";

/** The target and the rounds as the author sets them: `target` empty is the director's approval score. */
export interface RewriteSettings {
  rewrite: boolean;
  target: string;
  rounds: number;
  forceFinalDecision?: boolean;
}

export const REWRITE_DEFAULTS: RewriteSettings = { rewrite: false, target: "", rounds: 2 };
export const REWRITE_TARGETS = [6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10];
export const REWRITE_ROUNDS = [2, 3, 4, 5];

/** The review a start asks: the whole design or chosen chapters, and, with `rewrite`, its target, its rounds and the version it starts from. */
export function reviewRequestOf(settings: RewriteSettings, chapters?: readonly number[], from?: string): DesignReviewRequest {
  const request: DesignReviewRequest = chapters?.length ? { chapters: [...chapters].sort((left, right) => left - right) } : {};
  if (!settings.rewrite) return request;
  const target = Number(settings.target);
  return { ...request, rewrite: true, review: { ...(settings.target && Number.isFinite(target) ? { targetScore: target } : {}), maxRounds: settings.rounds, ...(settings.forceFinalDecision ? { forceFinalDecision: true } : {}) }, ...(from ? { from } : {}) };
}

/** The settings of a review as it was asked, to ask it again (`AutopilotDesign.lastReview`). */
export function settingsOf(request: DesignReviewRequest | undefined): RewriteSettings {
  if (!request?.rewrite) return REWRITE_DEFAULTS;
  return { rewrite: true, target: request.review?.targetScore !== undefined ? String(request.review.targetScore) : "", rounds: request.review?.maxRounds ?? REWRITE_DEFAULTS.rounds, forceFinalDecision: request.review?.forceFinalDecision === true };
}

const entryChars = (entry: OutlineChapterEntry) => entry.title.length + entry.body.length + designText(entry.design, 12_000).length;

function modelOf(settings: AppSettings, capability: string) {
  try {
    return estimateModelOf(pickAiRuntimeConfig(settings), capability);
  } catch {
    return null;
  }
}

/** What the review costs: the chapters it judges (the ones asked, else every entry), the structure for the whole design, the rewrites and the judgements again. */
export function reviewEstimate(settings: AppSettings, entries: readonly OutlineChapterEntry[], request: DesignReviewRequest): DesignReviewEstimate {
  const judged = request.chapters ? entries.filter((entry) => request.chapters!.includes(entry.number)) : entries;
  return estimateDesignReview({
    chapters: judged.map((entry) => ({ chars: entryChars(entry) })),
    whole: !request.chapters,
    rewrite: Boolean(request.rewrite),
    maxRounds: (request.review?.maxRounds ?? 1) + (request.review?.forceFinalDecision ? 1 : 0),
    judge: modelOf(settings, AI_CAPABILITIES.director),
    writer: modelOf(settings, AI_CAPABILITIES.writer),
    ...(settings.costCurrency ? { currency: settings.costCurrency } : {}),
  });
}

// ─── The versions the review made of the author's chapters ──────────────────

export interface ReviewVersionRow {
  number: number;
  entry: OutlineReviewVersion;
  /** The hash of its file: what a change of it expects. */
  hash: string;
  /** The chapter in the version and now. */
  before: OutlineChapterEntry | null;
  after: OutlineChapterEntry | null;
  state: OutlineResultState;
}

/**
 * The review's versions kept against a version (`<NNN>.review.md` in its folder of `outline-review/`), with where each stands against the chapter in the version and now.
 * `folder`: the files of the folder; `version`: the files of the version; `current`: the Synopsis now.
 */
export async function reviewVersionRows(versionPath: string, folder: ReadonlyArray<{ path: string; content: string; hash: string }>, version: Readonly<Record<string, string>>, current: ReadonlyArray<{ path: string; content: string; hash?: string }>): Promise<ReviewVersionRow[]> {
  const kept = folder.filter((file) => file.path.endsWith(".review.md")).map((file) => ({ entry: readOutlineReviewVersion(file.content), hash: file.hash })).filter((item): item is { entry: OutlineReviewVersion; hash: string } => item.entry !== null && item.entry.version === versionPath);
  if (!kept.length) return [];
  const [then, now] = await Promise.all([parseOutline(Object.entries(version).map(([path, content]) => ({ path, content }))), parseOutline(current)]);
  const thenOf = new Map(then.chapters.map((entry) => [entry.number, entry]));
  const nowOf = new Map(now.chapters.map((entry) => [entry.number, entry]));
  return kept
    .map(({ entry, hash }) => {
      const before = thenOf.get(entry.chapter) ?? null;
      const after = nowOf.get(entry.chapter) ?? null;
      return { number: entry.chapter, entry, hash, before, after, state: outlineReviewVersionState({ before, after }, entry) };
    })
    .sort((left, right) => left.number - right.number);
}

/** What using the review's version of a chapter writes: the entry, the author's from now on, and its file, which says when (`null`: it no longer holds). */
export function reviewVersionChangesToUse(row: ReviewVersionRow, now: Date): BookFileChange[] | null {
  return outlineReviewVersionChanges({ number: row.number, before: row.before, after: row.after }, row.entry, { hash: row.hash }, now.toISOString());
}

/** The change that lets the review's version of a chapter go: kept, said as let go. */
export function discardReviewVersionChange(row: ReviewVersionRow, now: Date): BookFileChange {
  return outlineReviewVersionChange({ ...row.entry, discarded: now.toISOString() }, { hash: row.hash });
}
