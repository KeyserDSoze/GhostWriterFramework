import { type AssistantMessage } from "@/assistant/store";
import { type BookEntry } from "@/types/settings";
import { type LoadedWriterContext } from "@/assistant/context";
import { type ReaderEvaluationRecord, type ReaderEvaluationTarget, hashReaderSource, parseReaderEvaluation } from "@/narrarium/readerEvaluations";
import { loadFileContent, readFileWithSha } from "@/github/githubClient";
import { matchKey } from "@/lib/matchText";
import { optionalRepositoryRead } from "@/repository/repositoryError";
import { useFeedbackRewriteWorkflowStore } from "@/store/feedbackRewriteWorkflowStore";
import { type PromptInput } from "./promptInput";
import { chapterTargetResolution, paragraphTargetResolution, slugFromPath, unresolvedTargetMessage } from "./targets";
import { makeAssistantMessage } from "./messages";
import { parseMarkdown } from "./markdown";
import { readerEvaluationPrefixes } from "./readers";

export function routeChapterTarget(context: LoadedWriterContext): { chapterId: string; paragraphNum?: string } | null {
  const route = context.route;
  if (!route || !("chapterId" in route)) return null;
  return { chapterId: route.chapterId, ...("paragraphNum" in route ? { paragraphNum: route.paragraphNum } : {}) };
}

export async function feedbackRewriteNavigation(input: PromptInput & { book: BookEntry; branch?: string; token?: string }, workflow: "generate" | "restore" | "status"): Promise<AssistantMessage> {
  const lower = input.prompt.toLowerCase();
  const unresolved = unresolvedTargetMessage(input);
  if (unresolved) return unresolved;
  const routeTarget = routeChapterTarget(input.context);
  if (routeTarget && !/\b(chapter|capitolo|paragraph|paragrafo|scene|scena)\b/.test(lower)) {
    const base = routeTarget.paragraphNum
      ? `/app/books/${input.book.id}/chapters/${routeTarget.chapterId}/paragraphs/${routeTarget.paragraphNum}/reader-evaluations`
      : `/app/books/${input.book.id}/chapters/${routeTarget.chapterId}/reader-evaluations`;
    const label = workflow === "generate" ? "Generate draft from feedback" : workflow === "restore" ? "Restore previous drafts" : "Feedback rewrite status";
    const params = new URLSearchParams({ workflow, ...(input.requestOwner ? { ownerSessionId: input.requestOwner.sessionId, ownerRequestId: input.requestOwner.requestId } : {}) });
    return { id: crypto.randomUUID(), role: "assistant", text: `${label} requires confirmation in Reader Evaluations.`, action: { kind: "navigate", to: `${base}?${params.toString()}`, label } };
  }
  const chapterResolution = chapterTargetResolution(input);
  const chapter = chapterResolution.value;
  if (!chapter) return makeAssistantMessage("assistant", "Open or name a chapter first.");
  const paragraphResolution = paragraphTargetResolution(input);
  const paragraph = paragraphResolution.value?.paragraph ?? null;
  const base = paragraph
    ? `/app/books/${input.book.id}/chapters/${chapter.slug}/paragraphs/${paragraph.number}/reader-evaluations`
    : `/app/books/${input.book.id}/chapters/${chapter.slug}/reader-evaluations`;
  const label = workflow === "generate" ? "Generate draft from feedback" : workflow === "restore" ? "Restore previous drafts" : "Feedback rewrite status";
  const ownershipParams: Record<string, string> = input.requestOwner ? { ownerSessionId: input.requestOwner.sessionId, ownerRequestId: input.requestOwner.requestId } : {};
  if (workflow === "generate" && input.branch && input.token && /\b(?:using|use)\s+only\b|\busando\s+solo\b|\bsolo\s+(?:il\s+)?feedback\b/.test(lower)) {
    const target = await feedbackTargetForResolvedContext(input, chapter, paragraph);
    const sourceHash = await hashReaderSource(target.text);
    const prefixes = readerEvaluationPrefixes(target);
    const records = await Promise.all(input.context.structure!.readerEvaluationFiles
      .filter((file) => prefixes.some((prefix) => file.path.startsWith(prefix)))
      .map(async (file) => {
        const raw = file.content ?? await optionalRepositoryRead(() => loadFileContent(input.token!, input.book.owner, input.book.repo, file.path, input.branch!)) ?? "";
        return raw ? parseReaderEvaluation(file.path, raw, sourceHash) : null;
      }));
    const matching = records.filter((record): record is ReaderEvaluationRecord => {
      if (!record || record.readerId === "summary" || record.status !== "completed" || record.sourceContentHash !== sourceHash) return false;
      const expectedTargetId = target.type === "chapter" ? `chapter:${target.chapterId}` : `paragraph:${target.chapterId}:${target.paragraphId}`;
      if (record.targetType !== target.type || record.targetId !== expectedTargetId) return false;
      const slug = record.path.split("/").pop()?.replace(/\.md$/i, "").replace(/-/g, " ") ?? "";
      return [record.readerName, record.readerId, slug].some((name) => name.length >= 3 && lower.includes(name.toLowerCase()));
    });
    const unique = [...new Map(matching.map((record) => [record.readerId, record])).values()];
    if (unique.length === 1) {
      const record = unique[0];
      const params = new URLSearchParams({ workflow, feedbackMode: "reader-opinion", feedbackPath: record.path, readerId: record.readerId, readerName: record.readerName, ...ownershipParams });
      return { id: crypto.randomUUID(), role: "assistant", text: `${label} will use only ${record.readerName}'s current opinion and requires visual confirmation.`, action: { kind: "navigate", to: `${base}?${params.toString()}`, label } };
    }
    return { id: crypto.randomUUID(), role: "assistant", text: "I could not resolve one unambiguous current reader opinion. Choose the opinion in Reader Evaluations.", action: { kind: "navigate", to: base, label: "Reader evaluations" } };
  }
  const params = new URLSearchParams({ workflow, ...ownershipParams });
  return { id: crypto.randomUUID(), role: "assistant", text: `${label} requires confirmation in Reader Evaluations.`, action: { kind: "navigate", to: `${base}?${params.toString()}`, label } };
}

export async function feedbackTargetForResolvedContext(
  input: PromptInput & { book: BookEntry; branch?: string; token?: string },
  chapter: NonNullable<LoadedWriterContext["chapter"]>,
  paragraph: NonNullable<LoadedWriterContext["paragraph"]> | null | undefined,
): Promise<ReaderEvaluationTarget> {
  if (paragraph) {
    const file = await readFileWithSha(input.token!, input.book.owner, input.book.repo, input.branch!, paragraph.path);
    return { type: "paragraph", bookId: input.book.id, chapterId: chapter.slug, paragraphId: slugFromPath(paragraph.path), title: paragraph.title, text: parseMarkdown(file.content).body.trim(), sourcePath: paragraph.path, sourceVersion: file.sha, sourceRevisions: { [paragraph.path]: file.sha } };
  }
  const files = await Promise.all(chapter.paragraphs.map((entry) => readFileWithSha(input.token!, input.book.owner, input.book.repo, input.branch!, entry.path)));
  return { type: "chapter", bookId: input.book.id, chapterId: chapter.slug, title: chapter.title, text: files.map((file, index) => `## ${chapter.paragraphs[index].title}\n\n${parseMarkdown(file.content).body.trim()}`).join("\n\n"), sourcePath: `${chapter.path}/chapter.md`, sourceVersion: files.map((file) => file.sha).join(":"), sourceRevisions: Object.fromEntries(chapter.paragraphs.map((paragraph, index) => [paragraph.path, files[index].sha])) };
}

export async function cancelFeedbackRewrite(input: PromptInput & { book: BookEntry }): Promise<AssistantMessage> {
  const state = useFeedbackRewriteWorkflowStore.getState();
  const identity = state.operationIdentity;
  if (state.abortController && (!identity || !input.requestOwner)) {
    return makeAssistantMessage("assistant", "I cannot identify an active feedback rewrite owned by this Copilot request, so I did not cancel anything.");
  }
  if (state.abortController && identity) {
    const target = feedbackRewriteCancellationTarget(input, identity);
    const scopeMatches = identity.bookId === input.book.id
      && identity.chapterSlug === target?.chapterSlug
      && identity.scope === target?.scope
      && identity.paragraphSlug === target?.paragraphSlug
      && identity.ownerSessionId === input.requestOwner?.sessionId;
    if (!scopeMatches) return makeAssistantMessage("assistant", "The active feedback rewrite does not exactly match this book, target scope, and Copilot session, so I did not propose cancellation.");
    const targetLabel = identity.scope === "paragraph" ? `${identity.chapterSlug}/${identity.paragraphSlug}` : identity.chapterSlug;
    return {
      id: crypto.randomUUID(),
      role: "assistant",
      text: `I found feedback rewrite \`${identity.operationId}\` for ${identity.scope} \`${targetLabel}\`. Confirm to request cancellation. Completed writes will be kept; they are not restored unless a separate restore completes successfully.`,
      action: {
        kind: "confirm-cancel-feedback-rewrite",
        bookId: identity.bookId,
        operationId: identity.operationId,
        scope: identity.scope,
        chapterSlug: identity.chapterSlug,
        paragraphSlug: identity.paragraphSlug,
        workflowRequestId: identity.requestId,
        ownerSessionId: identity.ownerSessionId,
        ownerRequestId: identity.ownerRequestId,
        toolId: "cancel-feedback-rewrite",
        owner: input.book.owner,
        repo: input.book.repo,
        branch: input.branch,
        sourceRevision: identity.operationId,
        sourceRevisions: {},
        generatedAt: new Date().toISOString(),
      },
    };
  }
  return feedbackRewriteNavigation(input, "status");
}

export function feedbackRewriteCancellationTarget(input: PromptInput & { book: BookEntry }, identity: NonNullable<ReturnType<typeof useFeedbackRewriteWorkflowStore.getState>["operationIdentity"]>): { scope: "chapter" | "paragraph"; chapterSlug: string; paragraphSlug?: string } | null {
  const lower = input.prompt.toLowerCase();
  const wantsParagraph = /\b(paragraph|paragrafo|scene|scena)\b/.test(lower);
  const wantsChapter = !wantsParagraph && /\b(chapter|capitolo)\b/.test(lower);
  const chapterResolution = chapterTargetResolution(input);
  const paragraphResolution = paragraphTargetResolution(input);
  if (wantsParagraph) {
    const resolved = paragraphResolution.value;
    if (resolved) return { scope: "paragraph", chapterSlug: resolved.chapter.slug, paragraphSlug: slugFromPath(resolved.paragraph.path) };
  } else if (wantsChapter) {
    if (chapterResolution.value) return { scope: "chapter", chapterSlug: chapterResolution.value.slug };
  } else if (input.context.chapter) {
    return input.context.paragraph
      ? { scope: "paragraph", chapterSlug: input.context.chapter.slug, paragraphSlug: slugFromPath(input.context.paragraph.path) }
      : { scope: "chapter", chapterSlug: input.context.chapter.slug };
  }

  const route = input.context.route;
  if (!route || !("chapterId" in route) || !("bookId" in route) || route.bookId !== input.book.id) return null;
  const routeScope = wantsParagraph ? "paragraph" : wantsChapter ? "chapter" : "paragraphNum" in route ? "paragraph" : "chapter";
  if (!routeMatchesExplicitCancellationTarget(input.prompt, route, identity, chapterResolution, paragraphResolution)) return null;
  if (routeScope === "chapter") return { scope: "chapter", chapterSlug: route.chapterId };
  if (!("paragraphNum" in route)) return null;
  if (identity.scope !== "paragraph" || !identity.paragraphSlug || !paragraphSlugMatchesRouteNumber(identity.paragraphSlug, route.paragraphNum)) return null;
  return { scope: "paragraph", chapterSlug: route.chapterId, paragraphSlug: identity.paragraphSlug };
}

export function paragraphSlugMatchesRouteNumber(paragraphSlug: string, paragraphNum: string): boolean {
  const slugNumber = paragraphSlug.match(/^(\d+)(?:-|$)/)?.[1];
  return Boolean(slugNumber && /^\d+$/.test(paragraphNum) && Number(slugNumber) === Number(paragraphNum));
}

export function routeMatchesExplicitCancellationTarget(
  prompt: string,
  route: { chapterId: string; paragraphNum?: string },
  identity: NonNullable<ReturnType<typeof useFeedbackRewriteWorkflowStore.getState>["operationIdentity"]>,
  chapterResolution: ReturnType<typeof chapterTargetResolution>,
  paragraphResolution: ReturnType<typeof paragraphTargetResolution>,
): boolean {
  const chapterNumber = prompt.match(/(?:chapter|capitolo)\s+(\d+)\b/i)?.[1];
  if (chapterResolution.explicit && (chapterNumber
    ? Number(route.chapterId.match(/^\d+/)?.[0]) !== Number(chapterNumber)
    : !targetReferenceMatchesSlug(chapterResolution.reference, route.chapterId))) return false;
  const paragraphNumber = prompt.match(/(?:paragraph|paragrafo|scene|scena)\s+(\d+)\b/i)?.[1];
  if (paragraphResolution.explicit && (paragraphNumber
    ? route.paragraphNum === undefined || Number(route.paragraphNum) !== Number(paragraphNumber)
    : !targetReferenceMatchesSlug(paragraphResolution.reference, identity.paragraphSlug))) return false;
  return true;
}

export function targetReferenceMatchesSlug(reference: string | undefined, slug: string | undefined): boolean {
  if (!reference || !slug) return false;
  const normalizedReference = matchKey(reference);
  const normalizedSlug = matchKey(slug).replace(/^\d+\s+/, "");
  return Boolean(normalizedReference && normalizedSlug && (normalizedReference === normalizedSlug || matchKey(slug) === normalizedReference));
}
