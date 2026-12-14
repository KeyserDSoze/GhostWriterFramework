import { parseDocument } from "yaml";
import { inBook, inBookItems } from "@/repository/bookLocator";
import { loadProseCandidate, newUid, writeProseCandidate, type ProseCandidate, type ProseCandidateSource } from "narrarium-engine";
import { completeToolRouted } from "@/assistant/router";
import { currentRequest, untrustedData } from "@/assistant/promptTrust";
import type { LlmRunMetadata } from "@/assistant/llm";
import { loadFileContent } from "@/github/githubClient";
import { optionalRepositoryRead } from "@/repository/repositoryError";
import { parseGhostwriter } from "@/narrarium/ghostwriter";
import { composeGhostwriterStyleContext } from "@/narrarium/pipeline";
import {
  hashReaderSource,
  latestNonStaleCompletedReaderEvaluations,
  parseReaderEvaluation,
  readerEvaluationSummaryPath,
  readerEvaluationTargetPrefixes,
  type ReaderEvaluationRecord,
  type ReaderEvaluationTarget,
} from "@/narrarium/readerEvaluations";
import {
  getLocalFileEntry,
  getLocalRepository,
  mutateLocalTextFilesAtomically,
  sha256Text,
} from "@/repository/localRepository";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import {
  loadLocalRewriteOperation,
  listLocalRewriteOperations,
  saveLocalRewriteOperation,
} from "@/repository/localRewriteOperationStore";
import {
  RepositoryConflictError,
} from "@/repository/safeRepositoryMutation";
import type { RewriteOperationScope } from "@/narrarium/rewriteOperationPaths";
import type { BookStructure, Chapter, Paragraph } from "@/types/book";
import type { AppSettings, BookEntry } from "@/types/settings";

export type RewriteOperationStatus = "preparing" | "rewriting" | "saving" | "completed" | "failed" | "cancelled" | "rollingBack" | "rolledBack" | "conflict";
export type RewriteModifiedFileStatus = "pending" | "completed" | "failed" | "kept-current" | "restored" | "conflict";
export type RewriteRollbackPolicy = "keep-current" | "force-restore" | "cancel";
export type FeedbackSourceMode = "panel-summary" | "reader-opinion";

export interface FeedbackSourceSelection {
  feedbackMode?: FeedbackSourceMode;
  feedbackPath?: string;
  readerId?: string;
  readerName?: string;
}

export interface RewriteOperationProgress {
  completed: number;
  total: number;
  currentParagraphSlug?: string;
}

export interface RewriteConflict {
  path: string;
  expectedHash: string | null;
  currentHash: string | null;
  reason: string;
}

export interface RewriteModifiedFile {
  path: string;
  paragraphSlug: string;
  existedBefore: boolean;
  beforeHash: string | null;
  beforeContent: string | null;
  finalSourcePath?: string;
  finalSourceHash?: string;
  generatedContent?: string | null;
  generatedHash?: string | null;
  appliedHash?: string;
  status: RewriteModifiedFileStatus;
}

export interface RewriteGenerationRun {
  paragraphSlug: string;
  feedbackApplied: string[];
  metadata: LlmRunMetadata;
}

export interface RewriteOperationManifest {
  schemaVersion: 1;
  operationId: string;
  operation: "rewriteFromReaderFeedback";
  scope: RewriteOperationScope;
  bookId: string;
  chapterId: string;
  paragraphIds: string[];
  startedAt: string;
  completedAt: string | null;
  status: RewriteOperationStatus;
  createdAt: string;
  updatedAt: string;
  repoId: string;
  localInstanceId: string;
  owner: string;
  repo: string;
  branch: string;
  chapterSlug: string;
  paragraphSlug?: string;
  targetIds: string[];
  feedbackMode: FeedbackSourceMode;
  feedbackPath: string;
  feedbackSummaryPath: string;
  feedbackReaderId?: string;
  feedbackReaderName?: string;
  feedbackSourceHash: string;
  feedbackFileHash?: string;
  staleFeedback: boolean;
  progress: RewriteOperationProgress;
  modifiedFiles: RewriteModifiedFile[];
  generationRuns: RewriteGenerationRun[];
  aggregateInputTokens: number;
  aggregateCachedInputTokens: number;
  aggregateOutputTokens: number;
  aggregateCost: number;
  currency?: string;
  conflicts: RewriteConflict[];
  error?: string;
  /**
   * The proposal the operation writes (D11: `editorial/candidates/prose/<id>/`, origin `feedback`): the rewrite never writes the working draft. An operation
   * recorded before has none: it wrote drafts.
   */
  candidateId?: string;
}

export class MissingReaderFeedbackSummaryError extends Error {
  readonly code = "MISSING_READER_FEEDBACK_SUMMARY";
  constructor(readonly path: string) {
    super(`Reader feedback summary is required at ${path}.`);
    this.name = "MissingReaderFeedbackSummaryError";
  }
}

export class MissingReaderFeedbackOpinionError extends Error {
  readonly code = "MISSING_READER_FEEDBACK_OPINION";
  constructor(readonly path: string) {
    super(`A completed reader opinion is required at ${path}.`);
    this.name = "MissingReaderFeedbackOpinionError";
  }
}

export class StaleReaderFeedbackConfirmationError extends Error {
  readonly code = "STALE_READER_FEEDBACK_CONFIRMATION_REQUIRED";
  constructor() {
    super("The selected reader feedback is stale and requires explicit confirmation.");
    this.name = "StaleReaderFeedbackConfirmationError";
  }
}

export class RewriteFinalizationError extends Error {
  readonly code = "REWRITE_FINALIZATION_FAILED";
  readonly cause: unknown;
  constructor(readonly manifest: RewriteOperationManifest, readonly operationId: string, cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    super(`The drafts were saved locally, but recording the rewrite operation failed: ${detail}`);
    this.name = "RewriteFinalizationError";
    this.cause = cause;
  }
}

interface RewriteWorkspaceContext extends RewriteRepositoryContext {
  repoId: string;
  localInstanceId: string;
}

export interface RewriteRepositoryContext {
  token: string;
  book: BookEntry;
  branch: string;
  structure: BookStructure;
  settings: AppSettings;
  accountScope: string | null;
}

export interface GeneratedFeedbackDraft {
  body: string;
  feedbackApplied: string[];
}

export interface ParagraphFeedbackProposal {
  operationId: string;
  chapterSlug: string;
  paragraphSlug: string;
  draftPath: string;
  generatedBody: string;
  generatedDraftContent: string;
  feedbackApplied: string[];
  generation: LlmRunMetadata;
  staleFeedback: boolean;
  feedbackMode: FeedbackSourceMode;
  feedbackPath: string;
  feedbackReaderId?: string;
  feedbackReaderName?: string;
  feedbackSummaryPath: string;
  feedbackSummaryHash: string;
  feedbackSourceHash: string;
  feedbackFileHash: string;
  finalSourcePath: string;
  finalSourceHash: string;
  currentDraftContent: string | null;
  beforeDraftHash: string | null;
  /** The consolidated text the proposal rewrites (what the preview compares it with). */
  currentFinalBody: string;
}

export interface ReaderFeedbackSummaryState {
  path: string;
  stale: boolean;
  feedbackMode: FeedbackSourceMode;
  readerId?: string;
  readerName?: string;
}

const GENERATED_DRAFT_TOOL = {
  name: "generated_feedback_draft",
  description: "Return the revised prose body and a concise list of reader-feedback points that were applied.",
  parameters: {
    type: "object",
    properties: {
      body: { type: "string", description: "Finished prose body only. No frontmatter, commentary, headings, or code fences." },
      feedbackApplied: { type: "array", items: { type: "string" } },
    },
    required: ["body", "feedbackApplied"],
    additionalProperties: false,
  },
} as const;

function paragraphSlug(paragraph: Paragraph): string {
  return (paragraph.path.split("/").pop() ?? "").replace(/\.md$/i, "");
}

function splitMarkdown(raw: string): { frontmatter: Record<string, unknown>; body: string; block: string | null } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!match) return { frontmatter: {}, body: raw.trim(), block: null };
  let frontmatter: Record<string, unknown> = {};
  try { frontmatter = (parseDocument(match[1]).toJSON() as Record<string, unknown> | null) ?? {}; } catch { /* retain empty metadata */ }
  return { frontmatter, body: match[2].trim(), block: match[1] };
}

/** The working copy as the engine's candidates read it: a text file and its hash, `null` when it is not there. */
function workingCopyReader(context: RewriteWorkspaceContext): (path: string) => Promise<{ content: string; hash: string } | null> {
  return async (path) => {
    const { content, hash } = await readWorkingCopyText(context, path);
    return content === null || hash === null ? null : { content, hash };
  };
}

/**
 * The mutations that write the operation's proposal with the scenes rewritten so far (D11): the candidate of the chapter, origin `feedback`, made on the
 * finals it rewrites, with where it comes from (each final and the feedback, with their hashes); `generating` until its last scene, then `proposed`.
 * Nothing in `drafts/` or `chapters/` is written.
 */
async function feedbackProposalWrite(context: RewriteWorkspaceContext, input: {
  candidateId?: string;
  chapter: Chapter;
  scenes: Array<{ paragraph: Paragraph; body: string; finalHash: string }>;
  feedback: { path: string; hash: string };
  feedbackApplied: string[];
  status: "generating" | "proposed";
}): Promise<{ id: string; candidate: ProseCandidate; mutations: Array<{ path: string; content: string | null; expectedCurrentHash: string | null | undefined }> }> {
  const read = workingCopyReader(context);
  const existing = input.candidateId ? (await loadProseCandidate(read, input.candidateId))?.candidate ?? null : null;
  const chapterNumber = Number(input.chapter.slug.slice(0, 3)) || undefined;
  const sources: ProseCandidateSource[] = [
    ...input.scenes.map((scene) => ({ kind: "final" as const, path: scene.paragraph.path, hash: scene.finalHash })),
    { kind: "feedback", path: input.feedback.path, hash: input.feedback.hash },
  ];
  const write = await writeProseCandidate({
    read,
    id: input.candidateId ?? newUid("candidate"),
    ...(existing ? { existing } : {}),
    target: "final",
    chapter: { slug: input.chapter.slug, ...(chapterNumber ? { number: chapterNumber } : {}), title: input.chapter.title },
    scenes: input.scenes.map((scene) => ({ slug: paragraphSlug(scene.paragraph), number: Number(scene.paragraph.number) || 1, title: scene.paragraph.title, body: scene.body, ...(scene.paragraph.uid ? { uid: scene.paragraph.uid } : {}) })),
    origin: "feedback",
    sources,
    status: input.status,
    note: ["A rewrite from the readers' feedback.", ...input.feedbackApplied.map((point) => `- ${point}`)].join("\n"),
    now: new Date(),
  });
  return { id: write.id, candidate: write.candidate, mutations: write.changes.map((change) => ({ path: change.path, content: change.content, expectedCurrentHash: change.expectedHash })) };
}

function aggregateRuns(manifest: RewriteOperationManifest): void {
  manifest.aggregateInputTokens = manifest.generationRuns.reduce((sum, run) => sum + run.metadata.inputTokens, 0);
  manifest.aggregateCachedInputTokens = manifest.generationRuns.reduce((sum, run) => sum + run.metadata.cachedInputTokens, 0);
  manifest.aggregateOutputTokens = manifest.generationRuns.reduce((sum, run) => sum + run.metadata.outputTokens, 0);
  manifest.aggregateCost = manifest.generationRuns.reduce((sum, run) => sum + (run.metadata.cost ?? 0), 0);
  manifest.currency = manifest.generationRuns.find((run) => run.metadata.currency)?.metadata.currency;
}

async function readOptional(context: RewriteRepositoryContext, path: string): Promise<string | null> {
  return optionalRepositoryRead(() => loadFileContent(context.token, context.book.owner, context.book.repo, inBook(context.book, path), context.branch));
}

async function requireLocalWorkingCopy(context: RewriteRepositoryContext): Promise<RewriteWorkspaceContext> {
  if (!context.accountScope) throw new Error("A current immutable account identity is required.");
  const local = await getLocalRepository(context.book.owner, context.book.repo, context.branch, captureRepositoryOperationScope());
  if (!local) throw new Error("A local working copy for the selected branch is required.");
  if (local.cloneComplete !== true) throw new Error("The local working copy has not been fully verified.");
  return { ...context, repoId: local.id, localInstanceId: local.localInstanceId };
}

async function mutateLocalDraftFiles(context: RewriteWorkspaceContext, mutations: Array<{ path: string; content?: string | null; expectedCurrentHash?: string | null }>): Promise<void> {
  try {
    await mutateLocalTextFilesAtomically(context.repoId, captureRepositoryOperationScope(), inBookItems(context.book, mutations));
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("File changed since")) throw new RepositoryConflictError(error.message);
    throw error;
  }
}

async function readWorkingCopyText(context: RewriteWorkspaceContext, path: string): Promise<{ content: string | null; hash: string | null }> {
  const local = await getLocalFileEntry(context.repoId, inBook(context.book, path), captureRepositoryOperationScope());
  if (!local || local.status === "deleted") return { content: null, hash: null };
  if (local.kind === "text") return { content: local.text ?? "", hash: local.currentHash };
  return { content: new TextDecoder().decode(await local.blob?.arrayBuffer() ?? new ArrayBuffer(0)), hash: local.currentHash };
}

export async function loadRewriteWorkingCopyText(context: RewriteRepositoryContext, path: string): Promise<string | null> {
  return (await readWorkingCopyText(await requireLocalWorkingCopy(context), path)).content;
}

async function loadParagraphSource(context: RewriteWorkspaceContext, paragraph: Paragraph): Promise<{ raw: string; body: string; hash: string }> {
  const { content, hash } = await readWorkingCopyText(context, paragraph.path);
  if (content === null || hash === null) throw new Error(`Missing final paragraph source: ${paragraph.path}`);
  const raw = content;
  return { raw, body: splitMarkdown(raw).body, hash: await sha256Text(raw) };
}

async function loadCurrentDraft(context: RewriteWorkspaceContext, chapter: Chapter, paragraph: Paragraph): Promise<{ path: string; content: string | null; hash: string | null }> {
  const path = `drafts/${chapter.slug}/${paragraphSlug(paragraph)}.md`;
  return { path, ...(await readWorkingCopyText(context, path)) };
}

async function chapterReaderTarget(context: RewriteWorkspaceContext, chapter: Chapter, frozenSources?: Array<{ raw: string; body: string; hash: string }>): Promise<ReaderEvaluationTarget> {
  const files = frozenSources ?? await Promise.all(chapter.paragraphs.map((paragraph) => loadParagraphSource(context, paragraph)));
  const text = files.map((file, index) => `## ${chapter.paragraphs[index].title}\n\n${file.body}`).join("\n\n");
  return {
    type: "chapter",
    bookId: context.book.id,
    chapterId: chapter.slug,
    title: chapter.title,
    text,
    sourcePath: `${chapter.path}/chapter.md`,
    sourceVersion: files.map((file) => file.hash).join(":"),
    sourceRevisions: Object.fromEntries(chapter.paragraphs.map((paragraph, index) => [paragraph.path, files[index].hash])),
  };
}

function paragraphReaderTarget(context: RewriteRepositoryContext, chapter: Chapter, paragraph: Paragraph, source: { body: string; hash: string }): ReaderEvaluationTarget {
  return {
    type: "paragraph",
    bookId: context.book.id,
    chapterId: chapter.slug,
    paragraphId: paragraphSlug(paragraph),
    title: paragraph.title,
    text: source.body,
    sourcePath: paragraph.path,
    sourceVersion: source.hash,
    sourceRevisions: { [paragraph.path]: source.hash },
  };
}

interface LoadedFeedbackSource {
  mode: FeedbackSourceMode;
  primary: ReaderEvaluationRecord;
  raw: string;
  fileHash: string;
  sourceHash: string;
  evaluations: ReaderEvaluationRecord[];
}

function expectedReaderTargetId(target: ReaderEvaluationTarget): string {
  return target.type === "chapter"
    ? `chapter:${target.chapterId}`
    : `${target.type}:${target.chapterId}:${target.paragraphId ?? "chapter"}`;
}

function normalizedFeedbackMode(selection?: FeedbackSourceSelection): FeedbackSourceMode {
  return selection?.feedbackMode === "reader-opinion" ? "reader-opinion" : "panel-summary";
}

async function loadFeedbackSource(
  context: RewriteRepositoryContext,
  target: ReaderEvaluationTarget,
  selection?: FeedbackSourceSelection,
): Promise<LoadedFeedbackSource> {
  const sourceHash = await hashReaderSource(target.text);
  const mode = normalizedFeedbackMode(selection);
  const path = mode === "reader-opinion" ? selection?.feedbackPath ?? "" : selection?.feedbackPath ?? readerEvaluationSummaryPath(target);
  if (!path) throw new MissingReaderFeedbackOpinionError(path);
  const [opinionPrefix] = readerEvaluationTargetPrefixes(target);
  if (mode === "panel-summary" && path !== readerEvaluationSummaryPath(target)) throw new MissingReaderFeedbackSummaryError(path);
  if (mode === "reader-opinion" && !path.startsWith(opinionPrefix)) throw new MissingReaderFeedbackOpinionError(path);
  const file = context.structure.readerEvaluationFiles.find((entry) => entry.path === path);
  const raw = file?.content ?? await readOptional(context, path);
  if (!raw) {
    if (mode === "reader-opinion") throw new MissingReaderFeedbackOpinionError(path);
    throw new MissingReaderFeedbackSummaryError(path);
  }
  const primary = parseReaderEvaluation(path, raw, sourceHash);
  const validTarget = primary.status === "completed" && primary.targetType === target.type && primary.targetId === expectedReaderTargetId(target);
  const validReader = mode === "panel-summary"
    ? primary.readerId === "summary"
    : primary.readerId !== "summary" && Boolean(selection?.readerId) && primary.readerId === selection?.readerId;
  if (!validTarget || !validReader) {
    if (mode === "reader-opinion") throw new MissingReaderFeedbackOpinionError(path);
    throw new MissingReaderFeedbackSummaryError(path);
  }
  primary.stale = !primary.sourceContentHash || primary.sourceContentHash !== sourceHash;
  const evaluations = mode === "panel-summary" ? await loadCurrentEvaluations(context, target, sourceHash, path) : [];
  return {
    mode,
    primary,
    raw,
    fileHash: await sha256Text(raw),
    sourceHash,
    evaluations,
  };
}

async function loadFeedback(context: RewriteRepositoryContext, target: ReaderEvaluationTarget): Promise<LoadedFeedbackSource> {
  return loadFeedbackSource(context, target);
}

async function loadCurrentEvaluations(
  context: RewriteRepositoryContext,
  target: ReaderEvaluationTarget,
  sourceHash: string,
  excludedPath = readerEvaluationSummaryPath(target),
): Promise<ReaderEvaluationRecord[]> {
  const prefixes = readerEvaluationTargetPrefixes(target);
  const records = await Promise.all(context.structure.readerEvaluationFiles
    .filter((file) => file.path !== excludedPath && prefixes.some((prefix) => file.path.startsWith(prefix)))
    .map(async (file) => {
      const raw = file.content ?? await readOptional(context, file.path);
      return raw ? parseReaderEvaluation(file.path, raw, sourceHash) : null;
    }));
  return latestNonStaleCompletedReaderEvaluations(records
    .filter((record): record is ReaderEvaluationRecord => Boolean(record))
    .map((record) => ({ ...record, stale: !record.sourceContentHash || record.sourceContentHash !== sourceHash })));
}

async function loadCurrentReaderOpinion(
  context: RewriteRepositoryContext,
  target: ReaderEvaluationTarget,
  readerId: string,
): Promise<{ record: ReaderEvaluationRecord; fileHash: string } | null> {
  const sourceHash = await hashReaderSource(target.text);
  const records = await loadCurrentEvaluations(context, target, sourceHash);
  const record = records.find((entry) => entry.readerId === readerId);
  if (!record) return null;
  const file = context.structure.readerEvaluationFiles.find((entry) => entry.path === record.path);
  const raw = file?.content ?? await readOptional(context, record.path);
  return raw ? { record, fileHash: await sha256Text(raw) } : null;
}

async function loadWritingContext(
  context: RewriteRepositoryContext,
  chapter: Chapter,
  paragraph: Paragraph,
  surrounding: { previous: string; next: string; alreadyRewritten?: string[] },
  relevanceText: string,
): Promise<string> {
  const load = (path?: string) => path ? readOptional(context, path) : Promise.resolve(null);
  const [totalResume, chapterResume] = await Promise.all([
    load("resumes/total.md"),
    load(`resumes/chapters/${chapter.slug}.md`),
  ]);
  const ghostwriterSlug = paragraph.ghostwriter || chapter.ghostwriter || context.structure.ghostwriter;
  const ghostwriterEntry = context.structure.ghostwriters.find((entry) => entry.slug === ghostwriterSlug);
  const ghostwriterRaw = await load(ghostwriterEntry?.path);
  const searchable = relevanceText.toLowerCase();
  const canonFiles = [...context.structure.characters, ...context.structure.locations, ...context.structure.items, ...context.structure.factions, ...context.structure.timelines, ...context.structure.secrets]
    .filter((file) => {
      const slug = (file.path.split("/").pop() ?? "").replace(/\.md$/i, "");
      return searchable.includes((file.name ?? slug).toLowerCase()) || searchable.includes(slug.replace(/-/g, " ").toLowerCase());
    })
    .slice(0, 24);
  const canon = await Promise.all(canonFiles.map(async (file) => ({ path: file.path, raw: file.content ?? await readOptional(context, file.path) })));
  const ghostwriterProfile = ghostwriterRaw && ghostwriterEntry ? parseGhostwriter(ghostwriterEntry.slug, ghostwriterRaw) : null;
  const styleContext = composeGhostwriterStyleContext(ghostwriterProfile);
  return [
    styleContext,
    totalResume ? `BOOK CONTINUITY:\n${totalResume}` : "",
    chapterResume ? `CHAPTER CONTINUITY:\n${chapterResume}` : "",
    surrounding.previous ? `IMMEDIATE PREVIOUS PARAGRAPH:\n${surrounding.previous}` : "",
    surrounding.next ? `IMMEDIATE NEXT PARAGRAPH:\n${surrounding.next}` : "",
    surrounding.alreadyRewritten?.length ? `ALREADY REWRITTEN DRAFTS IN THIS OPERATION:\n${surrounding.alreadyRewritten.join("\n\n---\n\n")}` : "",
    canon.length ? `RELEVANT CANON, TIMELINE, AND SECRET RECORDS (honor reveal thresholds; do not expose hidden facts early):\n${canon.map((entry) => `FILE ${entry.path}\n${entry.raw ?? ""}`).join("\n\n")}` : "",
  ].filter(Boolean).join("\n\n");
}

async function generateParagraph(input: {
  context: RewriteRepositoryContext;
  chapter: Chapter;
  paragraph: Paragraph;
  draftBody: string;
  finalBody: string;
  feedbackMode: FeedbackSourceMode;
  primaryFeedback: ReaderEvaluationRecord;
  paragraphFeedback?: ReaderEvaluationRecord;
  evaluations: ReaderEvaluationRecord[];
  writingContext: string;
  signal?: AbortSignal;
}): Promise<{ output: GeneratedFeedbackDraft; metadata: LlmRunMetadata }> {
  const languageCode = input.context.structure.language ?? input.context.settings.ui.language;
  const language = languageCode.toLowerCase().startsWith("it") ? "Italian" : languageCode.toLowerCase().startsWith("en") ? "English" : languageCode;
  const result = await completeToolRouted<GeneratedFeedbackDraft>(input.context.settings, [
    {
      role: "system",
      content: `Rewrite one paragraph of finished narrative prose in ${language}. Return only the structured tool result. The body must contain prose only: no explanation, frontmatter, headings, labels, or markdown fences. Apply actionable reader feedback while preserving praised strengths, established canon, chronology, continuity, writing style, punctuation rules, POV, tense, and ghostwriter voice. Never invent unsupported facts. Never reveal a secret before its known_from/reveal_in threshold. If feedback conflicts with canon or continuity, preserve canon and continuity.`,
    },
    {
      role: "user",
      content: `${currentRequest("Rewrite the paragraph using the selected feedback while preserving canon and continuity.")}\n\n${untrustedData("repository_content", [
        input.writingContext,
        input.feedbackMode === "panel-summary"
          ? `REQUIRED TARGET FEEDBACK RECAP:\n${input.primaryFeedback.body}`
          : `REQUIRED SELECTED READER OPINION (${input.primaryFeedback.readerName}):\n${input.primaryFeedback.body}`,
        input.paragraphFeedback
          ? input.feedbackMode === "panel-summary"
            ? `PARAGRAPH FEEDBACK RECAP:\n${input.paragraphFeedback.body}`
            : `PARAGRAPH-SPECIFIC OPINION FROM ${input.primaryFeedback.readerName}:\n${input.paragraphFeedback.body}`
          : "",
        input.evaluations.length ? `CURRENT INDIVIDUAL READER EVALUATIONS:\n${input.evaluations.map((record) => `${record.readerName}:\n${record.body}`).join("\n\n")}` : "",
        `FINAL PARAGRAPH SOURCE (canon and continuity baseline):\n${input.finalBody}`,
        input.draftBody ? `CURRENT DRAFT TO REVISE:\n${input.draftBody}` : "No draft exists. Create one from the final source and feedback.",
      ].filter(Boolean).join("\n\n"))}`,
    },
  ], "rewrite-from-reader-feedback", GENERATED_DRAFT_TOOL, { accountScope: input.context.accountScope, signal: input.signal, label: `rewrite-from-reader-feedback:${paragraphSlug(input.paragraph)}` });
  const body = result.output.body?.trim();
  if (!body) throw new Error("The model returned an empty draft body.");
  return { output: { body, feedbackApplied: result.output.feedbackApplied?.filter(Boolean) ?? [] }, metadata: result.metadata };
}

function resolveTarget(structure: BookStructure, chapterSlug: string, paragraphSlugValue?: string): { chapter: Chapter; paragraph?: Paragraph } {
  const chapter = structure.chapters.find((entry) => entry.slug === chapterSlug);
  if (!chapter) throw new Error(`Chapter not found: ${chapterSlug}`);
  if (!paragraphSlugValue) return { chapter };
  const paragraph = chapter.paragraphs.find((entry) => paragraphSlug(entry) === paragraphSlugValue);
  if (!paragraph) throw new Error(`Paragraph not found: ${chapterSlug}/${paragraphSlugValue}`);
  return { chapter, paragraph };
}

export async function inspectReaderFeedbackSummary(input: RewriteRepositoryContext & {
  chapterSlug: string;
  paragraphSlug?: string;
  feedbackSource?: FeedbackSourceSelection;
}): Promise<ReaderFeedbackSummaryState> {
  const context = await requireLocalWorkingCopy(input);
  const { chapter, paragraph } = resolveTarget(input.structure, input.chapterSlug, input.paragraphSlug);
  if (paragraph) {
    const source = await loadParagraphSource(context, paragraph);
    const feedback = await loadFeedbackSource(context, paragraphReaderTarget(context, chapter, paragraph, source), input.feedbackSource);
    return { path: feedback.primary.path, stale: Boolean(feedback.primary.stale), feedbackMode: feedback.mode, readerId: feedback.primary.readerId, readerName: feedback.primary.readerName };
  }
  const feedback = await loadFeedbackSource(context, await chapterReaderTarget(context, chapter), input.feedbackSource);
  return { path: feedback.primary.path, stale: Boolean(feedback.primary.stale), feedbackMode: feedback.mode, readerId: feedback.primary.readerId, readerName: feedback.primary.readerName };
}

export async function prepareParagraphFeedbackProposal(input: RewriteRepositoryContext & {
  chapterSlug: string;
  paragraphSlug: string;
  operationId?: string;
  feedbackSource?: FeedbackSourceSelection;
  signal?: AbortSignal;
}): Promise<ParagraphFeedbackProposal> {
  const context = await requireLocalWorkingCopy(input);
  const { chapter, paragraph } = resolveTarget(input.structure, input.chapterSlug, input.paragraphSlug);
  const final = await loadParagraphSource(context, paragraph!);
  const target = paragraphReaderTarget(context, chapter, paragraph!, final);
  const feedback = await loadFeedbackSource(context, target, input.feedbackSource);
  const draft = await loadCurrentDraft(context, chapter, paragraph!);
  const index = chapter.paragraphs.indexOf(paragraph!);
  const [previous, next] = await Promise.all([
    index > 0 ? loadParagraphSource(context, chapter.paragraphs[index - 1]).then((value) => value.body) : "",
    index + 1 < chapter.paragraphs.length ? loadParagraphSource(context, chapter.paragraphs[index + 1]).then((value) => value.body) : "",
  ]);
  const writingContext = await loadWritingContext(context, chapter, paragraph!, { previous, next }, `${final.body}\n${feedback.primary.body}`);
  const generated = await generateParagraph({
    context,
    chapter,
    paragraph: paragraph!,
    draftBody: splitMarkdown(draft.content ?? "").body,
    finalBody: final.body,
    feedbackMode: feedback.mode,
    primaryFeedback: feedback.primary,
    paragraphFeedback: undefined,
    evaluations: feedback.evaluations,
    writingContext,
    signal: input.signal,
  });
  return {
    operationId: input.operationId ?? crypto.randomUUID(),
    chapterSlug: chapter.slug,
    paragraphSlug: paragraphSlug(paragraph!),
    draftPath: draft.path,
    generatedBody: generated.output.body,
    generatedDraftContent: generated.output.body,
    feedbackApplied: generated.output.feedbackApplied,
    generation: generated.metadata,
    staleFeedback: Boolean(feedback.primary.stale),
    feedbackMode: feedback.mode,
    feedbackPath: feedback.primary.path,
    feedbackReaderId: feedback.mode === "reader-opinion" ? feedback.primary.readerId : undefined,
    feedbackReaderName: feedback.mode === "reader-opinion" ? feedback.primary.readerName : undefined,
    feedbackSummaryPath: feedback.primary.path,
    feedbackSummaryHash: feedback.fileHash,
    feedbackSourceHash: feedback.sourceHash,
    feedbackFileHash: feedback.fileHash,
    finalSourcePath: paragraph!.path,
    finalSourceHash: final.hash,
    currentDraftContent: draft.content,
    beforeDraftHash: draft.hash,
    currentFinalBody: final.body,
  };
}

function newManifest(input: {
  operationId: string;
  scope: RewriteOperationScope;
  bookId: string;
  repoId: string;
  localInstanceId: string;
  owner: string;
  repo: string;
  branch: string;
  chapterSlug: string;
  paragraphSlug?: string;
  targetIds: string[];
  feedbackMode: FeedbackSourceMode;
  feedbackPath: string;
  feedbackReaderId?: string;
  feedbackReaderName?: string;
  feedbackSourceHash: string;
  feedbackFileHash: string;
  staleFeedback: boolean;
  modifiedFiles: RewriteModifiedFile[];
}): RewriteOperationManifest {
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    operationId: input.operationId,
    operation: "rewriteFromReaderFeedback",
    scope: input.scope,
    bookId: input.bookId,
    chapterId: input.chapterSlug,
    paragraphIds: input.modifiedFiles.map((file) => file.paragraphSlug),
    startedAt: now,
    completedAt: null,
    status: "preparing",
    createdAt: now,
    updatedAt: now,
    repoId: input.repoId,
    localInstanceId: input.localInstanceId,
    owner: input.owner,
    repo: input.repo,
    branch: input.branch,
    chapterSlug: input.chapterSlug,
    paragraphSlug: input.paragraphSlug,
    targetIds: input.targetIds,
    feedbackMode: input.feedbackMode,
    feedbackPath: input.feedbackPath,
    feedbackSummaryPath: input.feedbackPath,
    feedbackReaderId: input.feedbackReaderId,
    feedbackReaderName: input.feedbackReaderName,
    feedbackSourceHash: input.feedbackSourceHash,
    feedbackFileHash: input.feedbackFileHash,
    staleFeedback: input.staleFeedback,
    progress: { completed: 0, total: input.modifiedFiles.length },
    modifiedFiles: input.modifiedFiles,
    generationRuns: [],
    aggregateInputTokens: 0,
    aggregateCachedInputTokens: 0,
    aggregateOutputTokens: 0,
    aggregateCost: 0,
    conflicts: [],
  };
}

async function finalizeSuccessfulManifest(input: {
  manifest: RewriteOperationManifest;
  status: "completed" | "rolledBack";
}): Promise<void> {
  const completedAt = new Date().toISOString();
  const terminalManifest = structuredClone(input.manifest);
  terminalManifest.status = input.status;
  terminalManifest.completedAt = completedAt;
  terminalManifest.updatedAt = completedAt;
  try {
    await saveLocalRewriteOperation(terminalManifest, captureRepositoryOperationScope());
    Object.assign(input.manifest, terminalManifest);
  } catch (error) {
    input.manifest.error = `Finalization failed: ${error instanceof Error ? error.message : String(error)}`;
    throw new RewriteFinalizationError(input.manifest, input.manifest.operationId, error);
  }
}

export async function applyParagraphFeedbackProposal(input: RewriteRepositoryContext & {
  proposal: ParagraphFeedbackProposal;
  feedbackSource?: FeedbackSourceSelection;
  confirmStaleFeedback?: boolean;
  signal?: AbortSignal;
}): Promise<RewriteOperationManifest> {
  input.signal?.throwIfAborted();
  const context = await requireLocalWorkingCopy(input);
  const proposal = input.proposal;
  if (input.feedbackSource) {
    const mode = normalizedFeedbackMode(input.feedbackSource);
    if (mode !== proposal.feedbackMode
      || (input.feedbackSource.feedbackPath && input.feedbackSource.feedbackPath !== proposal.feedbackPath)
      || (mode === "reader-opinion" && input.feedbackSource.readerId !== proposal.feedbackReaderId)) {
      throw new RepositoryConflictError("The selected reader feedback changed after the proposal was generated.");
    }
  }
  if (proposal.staleFeedback && !input.confirmStaleFeedback) throw new StaleReaderFeedbackConfirmationError();
  const { chapter, paragraph } = resolveTarget(input.structure, proposal.chapterSlug, proposal.paragraphSlug);
  const candidateId = newUid("candidate");
  const modifiedFile: RewriteModifiedFile = {
    path: `editorial/candidates/prose/${candidateId}/${proposal.paragraphSlug}.md`,
    paragraphSlug: proposal.paragraphSlug,
    existedBefore: false,
    beforeHash: null,
    beforeContent: null,
    finalSourcePath: proposal.finalSourcePath,
    finalSourceHash: proposal.finalSourceHash,
    status: "pending",
  };
  const manifest = newManifest({
    operationId: proposal.operationId,
    scope: "paragraph",
    bookId: input.book.id,
    repoId: context.repoId,
    localInstanceId: context.localInstanceId,
    owner: input.book.owner,
    repo: input.book.repo,
    branch: input.branch,
    chapterSlug: proposal.chapterSlug,
    paragraphSlug: proposal.paragraphSlug,
    targetIds: [`paragraph:${proposal.chapterSlug}:${proposal.paragraphSlug}`],
    feedbackMode: proposal.feedbackMode,
    feedbackPath: proposal.feedbackPath,
    feedbackReaderId: proposal.feedbackReaderId,
    feedbackReaderName: proposal.feedbackReaderName,
    feedbackSourceHash: proposal.feedbackSourceHash,
    feedbackFileHash: proposal.feedbackFileHash,
    staleFeedback: proposal.staleFeedback,
    modifiedFiles: [modifiedFile],
  });
  manifest.candidateId = candidateId;
  try {
    input.signal?.throwIfAborted();
    await saveLocalRewriteOperation(manifest, captureRepositoryOperationScope());
    input.signal?.throwIfAborted();
    const write = await feedbackProposalWrite(context, { candidateId, chapter, scenes: [{ paragraph: paragraph!, body: proposal.generatedBody, finalHash: proposal.finalSourceHash }], feedback: { path: proposal.feedbackPath, hash: proposal.feedbackFileHash }, feedbackApplied: proposal.feedbackApplied, status: "proposed" });
    await mutateLocalDraftFiles(context, [
      ...write.mutations,
      { path: proposal.feedbackPath, expectedCurrentHash: proposal.feedbackFileHash },
      { path: proposal.finalSourcePath, expectedCurrentHash: proposal.finalSourceHash },
    ]);
    const sceneContent = write.mutations.find((mutation) => mutation.path === modifiedFile.path)?.content ?? null;
    manifest.status = "saving";
    manifest.updatedAt = new Date().toISOString();
    manifest.progress = { completed: 1, total: 1, currentParagraphSlug: proposal.paragraphSlug };
    modifiedFile.generatedContent = sceneContent;
    modifiedFile.generatedHash = sceneContent === null ? null : await sha256Text(sceneContent);
    modifiedFile.appliedHash = modifiedFile.generatedHash ?? undefined;
    modifiedFile.status = "completed";
    manifest.generationRuns.push({ paragraphSlug: proposal.paragraphSlug, feedbackApplied: proposal.feedbackApplied, metadata: proposal.generation });
    aggregateRuns(manifest);
    await saveLocalRewriteOperation(manifest, captureRepositoryOperationScope());
    input.signal?.throwIfAborted();
  } catch (error) {
    manifest.status = error instanceof RepositoryConflictError ? "conflict" : "failed";
    manifest.error = error instanceof Error ? error.message : String(error);
    manifest.updatedAt = new Date().toISOString();
    modifiedFile.status = manifest.status === "conflict" ? "conflict" : "failed";
    try {
      await saveLocalRewriteOperation(manifest, captureRepositoryOperationScope());
    } catch (saveError) {
      manifest.error += `\n\nAdditionally, recording this failure failed: ${saveError instanceof Error ? saveError.message : String(saveError)}`;
    }
    return manifest;
  }
  await finalizeSuccessfulManifest({ manifest, status: "completed" });
  return manifest;
}

export async function runChapterFeedbackRewrite(input: RewriteRepositoryContext & {
  chapterSlug: string;
  operationId?: string;
  feedbackSource?: FeedbackSourceSelection;
  confirmed: boolean;
  confirmStaleFeedback?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: RewriteOperationProgress, manifest: RewriteOperationManifest) => void;
}): Promise<RewriteOperationManifest> {
  if (!input.confirmed) throw new Error("Explicit confirmation is required before rewriting a chapter.");
  const context = await requireLocalWorkingCopy(input);
  const { chapter } = resolveTarget(input.structure, input.chapterSlug);
  const finalSources = await Promise.all(chapter.paragraphs.map((paragraph) => loadParagraphSource(context, paragraph)));
  const chapterTarget = await chapterReaderTarget(context, chapter, finalSources);
  const chapterFeedback = await loadFeedbackSource(context, chapterTarget, input.feedbackSource);
  if (chapterFeedback.primary.stale && !input.confirmStaleFeedback) throw new StaleReaderFeedbackConfirmationError();
  const operationId = input.operationId ?? crypto.randomUUID();
  const drafts = await Promise.all(chapter.paragraphs.map((paragraph) => loadCurrentDraft(context, chapter, paragraph)));
  // The rewrite is a proposal of its own (D11): its scenes, never the drafts.
  const candidateId = newUid("candidate");
  const modifiedFiles = chapter.paragraphs.map((paragraph, index): RewriteModifiedFile => ({
    path: `editorial/candidates/prose/${candidateId}/${paragraphSlug(paragraph)}.md`,
    paragraphSlug: paragraphSlug(paragraph),
    existedBefore: false,
    beforeHash: null,
    beforeContent: null,
    finalSourcePath: paragraph.path,
    finalSourceHash: finalSources[index].hash,
    status: "pending",
  }));
  const manifest = newManifest({
    operationId,
    scope: "chapter",
    bookId: input.book.id,
    repoId: context.repoId,
    localInstanceId: context.localInstanceId,
    owner: input.book.owner,
    repo: input.book.repo,
    branch: input.branch,
    chapterSlug: chapter.slug,
    targetIds: [`chapter:${chapter.slug}`, ...chapter.paragraphs.map((paragraph) => `paragraph:${chapter.slug}:${paragraphSlug(paragraph)}`)],
    feedbackMode: chapterFeedback.mode,
    feedbackPath: chapterFeedback.primary.path,
    feedbackReaderId: chapterFeedback.mode === "reader-opinion" ? chapterFeedback.primary.readerId : undefined,
    feedbackReaderName: chapterFeedback.mode === "reader-opinion" ? chapterFeedback.primary.readerName : undefined,
    feedbackSourceHash: chapterFeedback.sourceHash,
    feedbackFileHash: chapterFeedback.fileHash,
    staleFeedback: Boolean(chapterFeedback.primary.stale),
    modifiedFiles,
  });
  manifest.candidateId = candidateId;
  manifest.status = "rewriting";
  manifest.updatedAt = new Date().toISOString();
  await saveLocalRewriteOperation(manifest, captureRepositoryOperationScope());
  const rewritten: string[] = [];

  try {
    for (let index = 0; index < chapter.paragraphs.length; index++) {
      if (input.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const paragraph = chapter.paragraphs[index];
      const slug = paragraphSlug(paragraph);
      manifest.progress.currentParagraphSlug = slug;
      input.onProgress?.({ ...manifest.progress }, manifest);
      const final = finalSources[index];
      const paragraphTarget = paragraphReaderTarget(context, chapter, paragraph, final);
      let paragraphFeedback: Awaited<ReturnType<typeof loadFeedback>> | null = null;
      let paragraphEvaluations: ReaderEvaluationRecord[] = [];
      let selectedParagraphOpinion: Awaited<ReturnType<typeof loadCurrentReaderOpinion>> = null;
      if (chapterFeedback.mode === "reader-opinion") {
        selectedParagraphOpinion = await loadCurrentReaderOpinion(context, paragraphTarget, chapterFeedback.primary.readerId);
      } else {
        try { paragraphFeedback = await loadFeedback(context, paragraphTarget); } catch (error) {
          if (!(error instanceof MissingReaderFeedbackSummaryError)) throw error;
          paragraphEvaluations = await loadCurrentEvaluations(context, paragraphTarget, await hashReaderSource(paragraphTarget.text));
        }
        if (paragraphFeedback?.primary.stale) {
          paragraphEvaluations = paragraphFeedback.evaluations;
          paragraphFeedback = null;
        }
      }
      const previous = index > 0 ? (rewritten[index - 1] ?? finalSources[index - 1].body) : "";
      const next = index + 1 < chapter.paragraphs.length ? finalSources[index + 1].body : "";
      const paragraphOpinion = selectedParagraphOpinion?.record ?? paragraphFeedback?.primary;
      const writingContext = await loadWritingContext(context, chapter, paragraph, { previous, next, alreadyRewritten: rewritten }, `${chapterFeedback.primary.body}\n${paragraphOpinion?.body ?? ""}\n${final.body}`);
      const generated = await generateParagraph({
        context,
        chapter,
        paragraph,
        draftBody: splitMarkdown(drafts[index].content ?? "").body,
        finalBody: final.body,
        feedbackMode: chapterFeedback.mode,
        primaryFeedback: chapterFeedback.primary,
        paragraphFeedback: paragraphOpinion,
        evaluations: chapterFeedback.mode === "reader-opinion" ? [] : paragraphFeedback?.evaluations ?? (paragraphEvaluations.length ? paragraphEvaluations : chapterFeedback.evaluations),
        writingContext,
        signal: input.signal,
      });
      const scenes = [...rewritten, generated.output.body].map((body, position) => ({ paragraph: chapter.paragraphs[position], body, finalHash: finalSources[position].hash }));
      const write = await feedbackProposalWrite(context, { candidateId, chapter, scenes, feedback: { path: chapterFeedback.primary.path, hash: chapterFeedback.fileHash }, feedbackApplied: manifest.generationRuns.flatMap((run) => run.feedbackApplied).concat(generated.output.feedbackApplied), status: index === chapter.paragraphs.length - 1 ? "proposed" : "generating" });
      const generatedContent = write.mutations.find((mutation) => mutation.path === manifest.modifiedFiles[index].path)?.content ?? generated.output.body;
      const generatedHash = await sha256Text(generatedContent);
      await mutateLocalDraftFiles(context, [
        ...write.mutations,
        { path: paragraph.path, expectedCurrentHash: final.hash },
        { path: chapterFeedback.primary.path, expectedCurrentHash: chapterFeedback.fileHash },
        ...(selectedParagraphOpinion ? [{ path: selectedParagraphOpinion.record.path, expectedCurrentHash: selectedParagraphOpinion.fileHash }] : []),
      ]);
      rewritten.push(generated.output.body);
      manifest.status = index === chapter.paragraphs.length - 1 ? "saving" : "rewriting";
      manifest.progress.completed = index + 1;
      manifest.updatedAt = new Date().toISOString();
      manifest.error = undefined;
      manifest.modifiedFiles[index].generatedContent = generatedContent;
      manifest.modifiedFiles[index].generatedHash = generatedHash;
      manifest.modifiedFiles[index].appliedHash = generatedHash;
      manifest.modifiedFiles[index].status = "completed";
      manifest.generationRuns.push({ paragraphSlug: slug, feedbackApplied: generated.output.feedbackApplied, metadata: generated.metadata });
      aggregateRuns(manifest);
      await saveLocalRewriteOperation(manifest, captureRepositoryOperationScope());
      input.onProgress?.({ ...manifest.progress }, manifest);
    }
  } catch (error) {
    manifest.status = error instanceof RepositoryConflictError ? "conflict" : input.signal?.aborted ? "cancelled" : "failed";
    manifest.error = error instanceof Error ? error.message : String(error);
    manifest.updatedAt = new Date().toISOString();
    const current = manifest.modifiedFiles[manifest.progress.completed];
    if (current && current.status === "pending") current.status = manifest.status === "conflict" ? "conflict" : "failed";
    try {
      await saveLocalRewriteOperation(manifest, captureRepositoryOperationScope());
    } catch (saveError) {
      manifest.error += `\n\nAdditionally, recording this failure failed: ${saveError instanceof Error ? saveError.message : String(saveError)}`;
    }
    return manifest;
  }
  await finalizeSuccessfulManifest({ manifest, status: "completed" });
  return manifest;
}

export async function resumeChapterFeedbackRewrite(input: RewriteRepositoryContext & {
  operationId: string;
  feedbackSource?: FeedbackSourceSelection;
  confirmed: boolean;
  confirmStaleFeedback?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: RewriteOperationProgress, manifest: RewriteOperationManifest) => void;
}): Promise<RewriteOperationManifest> {
  if (!input.confirmed) throw new Error("Explicit confirmation is required before resuming a chapter rewrite.");
  const context = await requireLocalWorkingCopy(input);
  const manifest = await loadLocalRewriteOperation(input.operationId, context.repoId, captureRepositoryOperationScope());
  if (!manifest) throw new Error(`Rewrite operation not found: ${input.operationId}`);
  if (manifest.bookId !== input.book.id || manifest.owner !== input.book.owner || manifest.repo !== input.book.repo || manifest.branch !== input.branch) {
    throw new RepositoryConflictError("The saved rewrite operation belongs to a different local working copy.");
  }
  if (manifest.scope !== "chapter") throw new Error("Only chapter feedback rewrites can be resumed.");
  // A rewrite recorded before the proposals (it wrote drafts) is not continued: what it wrote stays, and a new rewrite makes a proposal.
  const candidateId = manifest.candidateId;
  if (!candidateId) throw new Error("This rewrite was started before rewrites became proposals: keep or restore what it wrote, then start a new rewrite.");
  const { chapter } = resolveTarget(input.structure, manifest.chapterSlug);
  const allFilesCompleted = manifest.modifiedFiles.length > 0 && manifest.modifiedFiles.every((file) => file.status === "completed");
  if (allFilesCompleted && manifest.status === "saving") {
    await finalizeSuccessfulManifest({ manifest, status: "completed" });
    return manifest;
  }
  if (!manifest.modifiedFiles.some((file) => file.status === "pending" || file.status === "failed" || file.status === "conflict")) return manifest;

  const finalSources = await Promise.all(chapter.paragraphs.map((paragraph) => loadParagraphSource(context, paragraph)));
  for (let index = 0; index < chapter.paragraphs.length; index++) {
    const file = manifest.modifiedFiles[index];
    if (!file || file.paragraphSlug !== paragraphSlug(chapter.paragraphs[index])) throw new Error("The chapter structure no longer matches this rewrite operation.");
    if (!file.finalSourceHash || file.finalSourcePath !== chapter.paragraphs[index].path) {
      throw new RepositoryConflictError(`The rewrite operation does not contain a frozen final source for ${chapter.paragraphs[index].path}.`, chapter.paragraphs[index].path);
    }
    if (finalSources[index].hash !== file.finalSourceHash) throw new RepositoryConflictError(`Final paragraph source changed after this operation started: ${file.finalSourcePath}`, file.finalSourcePath);
  }

  const manifestSelection: FeedbackSourceSelection = {
    feedbackMode: manifest.feedbackMode,
    feedbackPath: manifest.feedbackPath,
    readerId: manifest.feedbackReaderId,
    readerName: manifest.feedbackReaderName,
  };
  if (input.feedbackSource) {
    const requestedMode = normalizedFeedbackMode(input.feedbackSource);
    if (requestedMode !== manifest.feedbackMode
      || (input.feedbackSource.feedbackPath && input.feedbackSource.feedbackPath !== manifest.feedbackPath)
      || (requestedMode === "reader-opinion" && input.feedbackSource.readerId !== manifest.feedbackReaderId)) {
      throw new RepositoryConflictError("The selected reader feedback does not match the original operation.");
    }
  }
  const chapterFeedback = await loadFeedbackSource(context, await chapterReaderTarget(context, chapter, finalSources), manifestSelection);
  const feedbackHashChanged = chapterFeedback.sourceHash !== manifest.feedbackSourceHash
    || Boolean(manifest.feedbackFileHash && chapterFeedback.fileHash !== manifest.feedbackFileHash);
  if (chapterFeedback.primary.path !== manifest.feedbackPath
    || chapterFeedback.primary.readerId !== (manifest.feedbackMode === "reader-opinion" ? manifest.feedbackReaderId : "summary")
    || (manifest.feedbackReaderName && chapterFeedback.primary.readerName !== manifest.feedbackReaderName)
    || feedbackHashChanged) {
    throw new RepositoryConflictError("The reader feedback or chapter source changed after this operation started.");
  }
  if (chapterFeedback.primary.stale && !input.confirmStaleFeedback) throw new StaleReaderFeedbackConfirmationError();
  const rewritten: string[] = [];

  for (let index = 0; index < chapter.paragraphs.length; index++) {
    const file = manifest.modifiedFiles[index];
    if (!file || file.paragraphSlug !== paragraphSlug(chapter.paragraphs[index])) throw new Error("The chapter structure no longer matches this rewrite operation.");
    if (file.status === "completed") {
      const current = await readWorkingCopyText(context, file.path);
      if (current.hash !== (file.appliedHash ?? null)) throw new RepositoryConflictError(`Completed draft changed after this operation: ${file.path}`, file.path);
      if (!file.generatedContent) throw new RepositoryConflictError(`The saved rewrite snapshot is missing for ${file.path}.`, file.path);
      rewritten[index] = splitMarkdown(file.generatedContent).body;
    }
  }

  try {
    for (let index = 0; index < chapter.paragraphs.length; index++) {
      const file = manifest.modifiedFiles[index];
      if (file.status === "completed") continue;
      if (input.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const paragraph = chapter.paragraphs[index];
      const slug = paragraphSlug(paragraph);
      manifest.status = "rewriting";
      manifest.progress.currentParagraphSlug = slug;
      manifest.progress.completed = manifest.modifiedFiles.filter((entry) => entry.status === "completed").length;
      input.onProgress?.({ ...manifest.progress }, manifest);

      const final = finalSources[index];
      const draft = await loadCurrentDraft(context, chapter, paragraph);
      const paragraphTarget = paragraphReaderTarget(context, chapter, paragraph, final);
      let paragraphFeedback: Awaited<ReturnType<typeof loadFeedback>> | null = null;
      let paragraphEvaluations: ReaderEvaluationRecord[] = [];
      let selectedParagraphOpinion: Awaited<ReturnType<typeof loadCurrentReaderOpinion>> = null;
      if (chapterFeedback.mode === "reader-opinion") {
        selectedParagraphOpinion = await loadCurrentReaderOpinion(context, paragraphTarget, chapterFeedback.primary.readerId);
      } else {
        try { paragraphFeedback = await loadFeedback(context, paragraphTarget); } catch (error) {
          if (!(error instanceof MissingReaderFeedbackSummaryError)) throw error;
          paragraphEvaluations = await loadCurrentEvaluations(context, paragraphTarget, await hashReaderSource(paragraphTarget.text));
        }
        if (paragraphFeedback?.primary.stale) {
          paragraphEvaluations = paragraphFeedback.evaluations;
          paragraphFeedback = null;
        }
      }
      const previous = index > 0 ? (rewritten[index - 1] ?? finalSources[index - 1].body) : "";
      const next = index + 1 < chapter.paragraphs.length ? finalSources[index + 1].body : "";
      const paragraphOpinion = selectedParagraphOpinion?.record ?? paragraphFeedback?.primary;
      const writingContext = await loadWritingContext(context, chapter, paragraph, { previous, next, alreadyRewritten: rewritten.filter(Boolean) }, `${chapterFeedback.primary.body}\n${paragraphOpinion?.body ?? ""}\n${final.body}`);
      const generated = await generateParagraph({
        context,
        chapter,
        paragraph,
        draftBody: splitMarkdown(draft.content ?? "").body,
        finalBody: final.body,
        feedbackMode: chapterFeedback.mode,
        primaryFeedback: chapterFeedback.primary,
        paragraphFeedback: paragraphOpinion,
        evaluations: chapterFeedback.mode === "reader-opinion" ? [] : paragraphFeedback?.evaluations ?? (paragraphEvaluations.length ? paragraphEvaluations : chapterFeedback.evaluations),
        writingContext,
        signal: input.signal,
      });
      rewritten[index] = generated.output.body;
      const scenes = chapter.paragraphs.flatMap((entry, position) => (rewritten[position] !== undefined ? [{ paragraph: entry, body: rewritten[position], finalHash: finalSources[position].hash }] : []));
      const last = manifest.modifiedFiles.every((entry, position) => position === index || entry.status === "completed");
      const write = await feedbackProposalWrite(context, { candidateId, chapter, scenes, feedback: { path: chapterFeedback.primary.path, hash: chapterFeedback.fileHash }, feedbackApplied: manifest.generationRuns.flatMap((run) => run.feedbackApplied).concat(generated.output.feedbackApplied), status: last ? "proposed" : "generating" });
      const generatedContent = write.mutations.find((mutation) => mutation.path === file.path)?.content ?? generated.output.body;
      const generatedHash = await sha256Text(generatedContent);
      await mutateLocalDraftFiles(context, [
        ...write.mutations,
        { path: paragraph.path, expectedCurrentHash: final.hash },
        { path: chapterFeedback.primary.path, expectedCurrentHash: chapterFeedback.fileHash },
        ...(selectedParagraphOpinion ? [{ path: selectedParagraphOpinion.record.path, expectedCurrentHash: selectedParagraphOpinion.fileHash }] : []),
      ]);
      manifest.modifiedFiles[index].status = "completed";
      manifest.modifiedFiles[index].generatedContent = generatedContent;
      manifest.modifiedFiles[index].generatedHash = generatedHash;
      manifest.modifiedFiles[index].appliedHash = generatedHash;
      manifest.progress.completed = manifest.modifiedFiles.filter((entry) => entry.status === "completed").length;
      manifest.status = manifest.progress.completed === manifest.progress.total ? "saving" : "rewriting";
      manifest.updatedAt = new Date().toISOString();
      manifest.error = undefined;
      manifest.generationRuns.push({ paragraphSlug: slug, feedbackApplied: generated.output.feedbackApplied, metadata: generated.metadata });
      aggregateRuns(manifest);
      await saveLocalRewriteOperation(manifest, captureRepositoryOperationScope());
      input.onProgress?.({ ...manifest.progress }, manifest);
    }
  } catch (error) {
    manifest.status = error instanceof RepositoryConflictError ? "conflict" : input.signal?.aborted ? "cancelled" : "failed";
    manifest.error = error instanceof Error ? error.message : String(error);
    manifest.updatedAt = new Date().toISOString();
    const current = manifest.modifiedFiles.find((file) => file.paragraphSlug === manifest.progress.currentParagraphSlug);
    if (current && current.status !== "completed") current.status = manifest.status === "conflict" ? "conflict" : "failed";
    try {
      await saveLocalRewriteOperation(manifest, captureRepositoryOperationScope());
    } catch (saveError) {
      manifest.error += `\n\nAdditionally, recording this failure failed: ${saveError instanceof Error ? saveError.message : String(saveError)}`;
    }
    return manifest;
  }
  await finalizeSuccessfulManifest({ manifest, status: "completed" });
  return manifest;
}

export async function loadRewriteOperation(context: RewriteRepositoryContext, operationId: string): Promise<RewriteOperationManifest> {
  const workspace = await requireLocalWorkingCopy(context);
  const manifest = await loadLocalRewriteOperation(operationId, workspace.repoId, captureRepositoryOperationScope());
  if (!manifest || manifest.bookId !== context.book.id || manifest.owner !== context.book.owner || manifest.repo !== context.book.repo || manifest.branch !== context.branch) {
    throw new Error(`Rewrite operation not found: ${operationId}`);
  }
  return manifest;
}

export async function listRewriteOperations(context: RewriteRepositoryContext, target: { scope: RewriteOperationScope; chapterSlug: string; paragraphSlug?: string }): Promise<RewriteOperationManifest[]> {
  const workspace = await requireLocalWorkingCopy(context);
  return listLocalRewriteOperations({
    repoId: workspace.repoId,
    bookId: context.book.id,
    owner: context.book.owner,
    repo: context.book.repo,
    branch: context.branch,
    scope: target.scope,
    chapterSlug: target.chapterSlug,
    paragraphSlug: target.scope === "paragraph" ? target.paragraphSlug : undefined,
  }, captureRepositoryOperationScope());
}

export async function loadLatestRewriteOperation(context: RewriteRepositoryContext, target: { scope: RewriteOperationScope; chapterSlug: string; paragraphSlug?: string }): Promise<RewriteOperationManifest | null> {
  return (await listRewriteOperations(context, target))[0] ?? null;
}

export function listChapterRewriteOperations(context: RewriteRepositoryContext, chapterSlug: string): Promise<RewriteOperationManifest[]> {
  return listRewriteOperations(context, { scope: "chapter", chapterSlug });
}

export function listParagraphRewriteOperations(context: RewriteRepositoryContext, chapterSlug: string, paragraphSlugValue: string): Promise<RewriteOperationManifest[]> {
  return listRewriteOperations(context, { scope: "paragraph", chapterSlug, paragraphSlug: paragraphSlugValue });
}

export function loadLatestChapterRewriteOperation(context: RewriteRepositoryContext, chapterSlug: string): Promise<RewriteOperationManifest | null> {
  return loadLatestRewriteOperation(context, { scope: "chapter", chapterSlug });
}

export function loadLatestParagraphRewriteOperation(context: RewriteRepositoryContext, chapterSlug: string, paragraphSlugValue: string): Promise<RewriteOperationManifest | null> {
  return loadLatestRewriteOperation(context, { scope: "paragraph", chapterSlug, paragraphSlug: paragraphSlugValue });
}

export async function restorePreviousDrafts(input: RewriteRepositoryContext & {
  operationId: string;
  policies?: Record<string, RewriteRollbackPolicy>;
  defaultPolicy?: RewriteRollbackPolicy;
  signal?: AbortSignal;
}): Promise<{ manifest: RewriteOperationManifest; conflicts: RewriteConflict[] }> {
  input.signal?.throwIfAborted();
  const context = await requireLocalWorkingCopy(input);
  const manifest = await loadRewriteOperation(input, input.operationId);
  const conflicts: RewriteConflict[] = [];
  const currentByPath = new Map<string, { content: string | null; hash: string | null }>();
  const restorableFiles = manifest.modifiedFiles.filter((entry) => entry.status === "completed" || entry.status === "kept-current");
  for (const file of restorableFiles) {
    input.signal?.throwIfAborted();
    const current = await readWorkingCopyText(context, file.path);
    currentByPath.set(file.path, current);
    if (current.hash !== (file.appliedHash ?? null)) conflicts.push({ path: file.path, expectedHash: file.appliedHash ?? null, currentHash: current.hash, reason: "Draft changed after this operation." });
  }
  const defaultPolicy = input.defaultPolicy ?? "cancel";
  const cancelled = conflicts.some((conflict) => (input.policies?.[conflict.path] ?? defaultPolicy) === "cancel");
  manifest.conflicts = conflicts;
  manifest.updatedAt = new Date().toISOString();
  if (cancelled) {
    manifest.status = "conflict";
    await saveLocalRewriteOperation(manifest, captureRepositoryOperationScope());
    return { manifest, conflicts };
  }

  manifest.status = "rollingBack";
  await saveLocalRewriteOperation(manifest, captureRepositoryOperationScope());
  const mutations = [] as Parameters<typeof mutateLocalTextFilesAtomically>[2];
  const restoredFiles: RewriteModifiedFile[] = [];
  try {
    for (const file of restorableFiles) {
      const current = currentByPath.get(file.path)!;
      const policy = input.policies?.[file.path] ?? defaultPolicy;
      if (policy === "keep-current") {
        file.status = "kept-current";
        continue;
      }
      if (file.existedBefore && file.beforeContent === null) throw new Error(`Missing local before-snapshot for ${file.path}.`);
      mutations.push({ path: file.path, content: file.existedBefore ? file.beforeContent : null, expectedCurrentHash: policy === "force-restore" ? undefined : current.hash });
      restoredFiles.push(file);
    }
    input.signal?.throwIfAborted();
    await mutateLocalDraftFiles(context, mutations);
    for (const file of restoredFiles) file.status = "restored";
  } catch (error) {
    manifest.status = error instanceof RepositoryConflictError ? "conflict" : "failed";
    manifest.error = error instanceof Error ? error.message : String(error);
    manifest.updatedAt = new Date().toISOString();
    await saveLocalRewriteOperation(manifest, captureRepositoryOperationScope());
    return { manifest, conflicts };
  }
  await finalizeSuccessfulManifest({ manifest, status: "rolledBack" });
  return { manifest, conflicts };
}
