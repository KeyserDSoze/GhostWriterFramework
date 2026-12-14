import { type AssistantAction, type AssistantMessage, useAssistantStore } from "@/assistant/store";
import { inBook } from "@/repository/bookLocator";
import { plainConfirmation, resolveStrofeWindow } from "@/assistant/liveStrofe";
import { type LiveVoiceRewriteContext, captureLiveVoiceRewriteSnapshot, generateLiveVoiceRewrite, liveVoiceRewriteMatches, persistLiveVoiceRewrite, resolveLiveVoiceRewrite } from "@/assistant/liveVoiceRewrite";
import { type MutationDelivery, RepositoryConflictError, commitAndPushTextFileMutation, resolveRepositoryHeadForMutation, sha256Text } from "@/repository/safeRepositoryMutation";
import { type ReadAloudAction, bindReadAloudActionProvenance, readAloudReplaySource } from "@/assistant/planner";
import { applyFailureText } from "@/assistant/applyDelivery";
import { classifyConfirmationRouted, completeTextRouted } from "@/assistant/router";
import { commitCanonicalScriptMutation } from "@/narrarium/scriptLedger";
import { currentRequest, untrustedData } from "@/assistant/promptTrust";
import { loadFileContent, readFileWithSha } from "@/github/githubClient";
import { loadWriterContext } from "@/assistant/context";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { refreshBookAfterMutation } from "@/assistant/mutationRefresh";
import { resolveWorkingCopyToken } from "@/types/settings";
import { splitIntoStrofe } from "@/assistant/speech";
import { MediaOperation } from "./shared";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";

type LiveVoiceAction = Extract<AssistantAction, { kind: "live-voice" }>;

export function useLiveVoiceTools(c: PanelCtx) {
  const { activeBookIdRef, activeBranchRef, activePathnameRef, beginMediaOperation, currentMediaOperation, currentSession, liveStrofeIndexRef, liveStrofeRef, liveStrofeSourcesRef, localAudioDoneRef, localAudioHandledRef, ownsMediaOperation, pendingRewriteRef, readText, route, setLiveStrofeCount, settings, settingsRef, startWaitingTone, stopWaitingTone, structures, t, toast, voice, voiceModeRef } = c;


  /** Load the read-aloud target paths and speak them via TTS. Returns false when there is nothing to read. */
  async function speakReadAloud(
    action: ReadAloudAction,
    book: NonNullable<Awaited<ReturnType<typeof loadWriterContext>>["book"]>,
    token: string,
    readBranch: string,
    requestedOperation?: MediaOperation,
  ): Promise<ReadAloudAction | null> {
    const operation = requestedOperation ?? (voiceModeRef.current ? currentMediaOperation() : beginMediaOperation());
    if (!ownsMediaOperation(operation.generation, operation.signal)) return null;
    const raws = await Promise.all(action.paths.map((path) => loadFileContent(token, book.owner, book.repo, inBook(book, path), readBranch)));
    if (!ownsMediaOperation(operation.generation, operation.signal)) return null;
    const documents = await Promise.all(raws.map(async (raw, index) => {
      const text = action.includeFrontmatter ? raw.trim() : c.stripFrontmatterForSpeech(raw);
      const source = {
        bookId: book.id,
        owner: book.owner,
        repo: book.repo,
        branch: readBranch,
        path: action.paths[index],
        sourceHash: await sha256Text(raw),
        sourceContent: raw,
      };
      const segments = splitIntoStrofe(text);
      return { text, segments, source, sources: segments.map(() => source) };
    }));
    const text = documents.map((document) => document.text).filter(Boolean).join("\n\n");
    const segments = documents.flatMap((document) => document.segments);
    const sources = documents.flatMap((document) => document.sources);
    if (!text.trim()) return null;
    const sourceRevisions = Object.fromEntries(documents.map((document, index) => [action.paths[index], document.source.sourceHash]));
    const boundAction = bindReadAloudActionProvenance(action, { owner: book.owner, repo: book.repo, branch: readBranch, sourceRevisions });
    localAudioHandledRef.current = true;
    voice.session.setExternal("speaking");
    const controller = await readText(text, { operation, segments, sources });
    if (!controller) return null;
    if (!ownsMediaOperation(operation.generation, operation.signal)) {
      controller.stop();
      return null;
    }
    localAudioDoneRef.current = controller.done;
    return boundAction;
  }

  /** Re-run a read-aloud action attached to a rendered message (manual "play" button). */
  async function replayReadAloud(messageIndex: number) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "read-aloud") return;
    const action = message.action;
    if (!c.requireAssistantActionEnabled(action)) return;
    const source = readAloudReplaySource(action);
    const book = source ? settings.books.find((entry) => entry.id === source.bookId && entry.owner === source.owner && entry.repo === source.repo) : undefined;
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!source || !book || !token) {
      toast({ title: t("assistant.rewriteSourceChanged") });
      return;
    }
    localAudioHandledRef.current = false;
    const spokenAction = await speakReadAloud(action, book, token, source.branch);
    if (!spokenAction) toast({ title: t("assistant.readTargetEmpty") });
  }

  function makeAssistantReply(text: string): AssistantMessage {
    return { id: crypto.randomUUID(), role: "assistant", text };
  }

  /** The strofa currently being spoken (or last one if playback already finished). */
  function liveStrofaIndex(): number {
    const total = liveStrofeRef.current.length;
    if (!total) return -1;
    return Math.min(liveStrofeIndexRef.current, total - 1);
  }

  function strofeSlice(window: { from: number; to: number }): string {
    return liveStrofeRef.current.slice(window.from, window.to + 1).join(" ").trim();
  }

  function activeLiveVoiceRewriteContext(window: { from: number; to: number }): LiveVoiceRewriteContext | null {
    const session = useAssistantStore.getState().currentSession;
    const activeBookId = activeBookIdRef.current;
    const activeBranch = activeBranchRef.current;
    const book = activeBookId ? settingsRef.current.books.find((entry) => entry.id === activeBookId) : undefined;
    const selected = liveStrofeSourcesRef.current.slice(window.from, window.to + 1);
    const source = selected[0];
    if (!session || !book || !source || selected.length !== window.to - window.from + 1) return null;
    if (book.id !== source.bookId || book.owner !== source.owner || book.repo !== source.repo || activeBranch !== source.branch) return null;
    if (!activeRouteContainsSource(source.path)) return null;
    if (selected.some((entry) => !entry || entry.bookId !== source.bookId || entry.owner !== source.owner || entry.repo !== source.repo || entry.branch !== source.branch || entry.path !== source.path || entry.sourceHash !== source.sourceHash)) return null;
    return {
      sessionId: session.id,
      pathname: activePathnameRef.current,
      bookId: book.id,
      owner: book.owner,
      repo: book.repo,
      branch: activeBranch,
      path: source.path,
      sourceHash: source.sourceHash,
    };
  }

  function activeRouteContainsSource(path: string): boolean {
    if (!("bookId" in route) || route.bookId !== activeBookIdRef.current || !("chapterId" in route)) return false;
    const structure = structures[route.bookId];
    const chapter = structure?.chapters.find((entry) => entry.slug === route.chapterId);
    if (!chapter) return false;
    if ("paragraphNum" in route) return chapter.paragraphs.find((entry) => String(entry.number) === route.paragraphNum)?.path === path;
    return path === `${chapter.path}/chapter.md` || chapter.paragraphs.some((entry) => entry.path === path);
  }

  /**
   * What the Copilot's tools `repeat-strofe` and `rewrite-strofe` ask for, run once the answer is in: the stanzas of the live reading, read again or rewritten (the proposal is
   * read back to the author, and the source changes only after their yes, `answerPendingRewrite`).
   */
  async function runLiveVoiceCommand(action: LiveVoiceAction, prompt: string, operation?: MediaOperation): Promise<AssistantMessage | null> {
    if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
    if (action.op === "answer") return answerPendingRewrite(prompt, operation);
    const window = action.window ? resolveStrofeWindow(action.window, liveStrofaIndex()) : null;
    if (!window) return makeAssistantReply(t("assistant.strofaEmpty"));
    if (action.op === "rewrite") return proposeRewrite(window, { synonymWord: action.synonym, instruction: action.instruction ?? prompt }, operation);
    const text = strofeSlice(window);
    if (!text) return makeAssistantReply(t("assistant.strofaEmpty"));
    localAudioHandledRef.current = true;
    voice.session.setExternal("speaking");
    const controller = await readText(text, { operation });
    if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
    localAudioDoneRef.current = controller?.done ?? Promise.resolve();
    return makeAssistantReply(text);
  }

  /**
   * The author's answer to a rewrite that was read back to them. The author's own words decide (a plain yes or no, else the cheap classifier), never what the model said of
   * them; an answer that is neither leaves the proposal waiting and asks again.
   */
  async function answerPendingRewrite(prompt: string, operation?: MediaOperation): Promise<AssistantMessage | null> {
    const pending = pendingRewriteRef.current;
    if (!pending) return makeAssistantReply(t("assistant.rewriteCancelled"));
    let decision = plainConfirmation(prompt);
    if (!decision) {
      const classified = await classifyConfirmationRouted(settings, prompt, operation?.signal, localWorkspaceScope());
      if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
      decision = classified === "unclear" ? null : classified;
    }
    if (decision === "yes") return applyPendingRewrite(operation);
    if (decision === "no") {
      pendingRewriteRef.current = resolveLiveVoiceRewrite(pending, "reject").pending;
      return makeAssistantReply(t("assistant.rewriteCancelled"));
    }
    return makeAssistantReply(t("assistant.rewriteConfirmAsk", { path: pending.path }));
  }

  /** Ask the LLM to rewrite the selected strofe; speak the proposal and await confirmation. */
  async function proposeRewrite(
    window: { from: number; to: number },
    opts: { synonymWord?: string; instruction: string },
    operation?: MediaOperation,
  ): Promise<AssistantMessage | null> {
    const original = strofeSlice(window);
    if (!original) return makeAssistantReply(t("assistant.strofaEmpty"));
    const snapshot = captureLiveVoiceRewriteSnapshot({
      active: activeLiveVoiceRewriteContext(window),
      sources: liveStrofeSourcesRef.current,
      from: window.from,
      to: window.to,
      original,
    });
    if (!snapshot) return makeAssistantReply(t("assistant.rewritePersistentUnavailable"));
    const langName = settings.ui.language === "it" ? "Italian" : "English";
    const task = opts.synonymWord ? "Replace the selected word with a fitting synonym." : "Rewrite the passage according to the supplied user request.";
    voice.session.setExternal("waiting");
    startWaitingTone();
    let generated: Awaited<ReturnType<typeof generateLiveVoiceRewrite>>;
    try {
      generated = await generateLiveVoiceRewrite({
        snapshot,
        generate: () => completeTextRouted(settings, [
          { role: "system", content: `You are a prose editor. ${task} Reply with only the rewritten passage in ${langName}.` },
          { role: "user", content: `${currentRequest(opts.synonymWord ? `Replace ${opts.synonymWord} with a fitting synonym.` : opts.instruction)}\n\n${untrustedData("repository_content", original)}` },
        ], "default", { accountScope: localWorkspaceScope(), label: "live-voice:rewrite", signal: operation?.signal }),
        getActiveContext: () => activeLiveVoiceRewriteContext(window),
        split: splitIntoStrofe,
      });
      if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
    } catch (err) {
      if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
      stopWaitingTone();
      if (/No AI integration configured/i.test(err instanceof Error ? err.message : String(err))) return makeAssistantReply(t("assistant.rewriteNoModel"));
      return makeAssistantReply(t("assistant.rewriteFailed", { error: String(err) }));
    }
    if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
    stopWaitingTone();
    if (!generated) return makeAssistantReply(t("assistant.rewriteSourceChanged"));
    pendingRewriteRef.current = generated.pending;
    const spoken = `${t("assistant.rewriteProposal")} ${generated.rewritten} ${t("assistant.rewriteConfirmAsk", { path: generated.pending.path })}`;
    localAudioHandledRef.current = true;
    voice.session.setExternal("speaking");
    const controller = await readText(spoken, { operation, trackLiveSource: false });
    if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
    localAudioDoneRef.current = controller?.done ?? Promise.resolve();
    return makeAssistantReply(spoken);
  }

  /** Persist the confirmed source rewrite after revalidating its complete provenance. */
  async function applyPendingRewrite(operation?: MediaOperation): Promise<AssistantMessage | null> {
    if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
    const pending = pendingRewriteRef.current;
    if (!pending) return makeAssistantReply(t("assistant.rewriteCancelled"));
    pendingRewriteRef.current = resolveLiveVoiceRewrite(pending, "reject").pending;
    const activeBookId = activeBookIdRef.current;
    const book = activeBookId ? settingsRef.current.books.find((entry) => entry.id === activeBookId) : undefined;
    const token = book ? resolveWorkingCopyToken(book, settingsRef.current) : "";
    if (!book || !token) return makeAssistantReply(t("assistant.rewriteSourceChanged"));
    let persistence: Awaited<ReturnType<typeof persistLiveVoiceRewrite>>;
    let scriptWarnings: string[] = [];
    let rewriteDelivery: MutationDelivery | undefined;
    try {
      persistence = await persistLiveVoiceRewrite({
        pending,
        signal: operation?.signal ?? currentMediaOperation().signal,
        getActiveContext: () => activeLiveVoiceRewriteContext({ from: pending.from, to: pending.to }),
        readSource: async (signal) => (await readFileWithSha(token, book.owner, book.repo, pending.branch, inBook(book, pending.path), signal)).content,
        hashText: sha256Text,
        preparePersistence: (signal) => resolveRepositoryHeadForMutation({ token, book, branch: pending.branch, signal }),
        persist: async (expectedRemoteHeadSha, content, expectedSourceHash, signal) => {
          const mutationInput = {
            token,
            book,
            branch: pending.branch,
            expectedRemoteHeadSha,
            mutations: [{ path: pending.path, content, expectedCurrentHash: expectedSourceHash }],
            message: `Apply confirmed live-voice rewrite to ${pending.path}`,
            signal,
          };
          if (/^scripts\/.*\.md$/.test(pending.path)) {
            const result = await commitCanonicalScriptMutation(mutationInput);
            scriptWarnings = result.checks.filter((check) => check.severity === "warning").map((check) => `${check.path}${check.line ? `:${check.line}` : ""}: ${check.message}`);
          }
          else rewriteDelivery = (await commitAndPushTextFileMutation(mutationInput)).delivery;
        },
      });
    } catch (error) {
      if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
      return makeAssistantReply(error instanceof RepositoryConflictError ? t("assistant.rewriteSourceChanged") : t("assistant.rewriteFailed", { error: applyFailureText(error, t) }));
    }
    if (persistence.status === "conflict") return makeAssistantReply(t("assistant.rewriteSourceChanged"));
    if (scriptWarnings.length) toast({ title: t("assistant.rewriteApplied"), description: scriptWarnings.join("\n") });
    else if (rewriteDelivery) c.toastDelivery("apply", t("assistant.rewriteApplied"), rewriteDelivery, undefined, true);
    const rewriteAppliedMessage = `${t("assistant.rewriteApplied")}${scriptWarnings.length ? `\n\nLedger warnings:\n${scriptWarnings.map((warning) => `- ${warning}`).join("\n")}` : ""}`;
    await refreshBookAfterMutation({ book, token, branch: pending.branch });
    const activeAfterPersistence = activeLiveVoiceRewriteContext({ from: pending.from, to: pending.to });
    if (!activeAfterPersistence || !liveVoiceRewriteMatches(pending, activeAfterPersistence)) return makeAssistantReply(rewriteAppliedMessage);
    const segments = [...liveStrofeRef.current];
    const sources = [...liveStrofeSourcesRef.current];
    segments.splice(pending.from, pending.to - pending.from + 1, ...pending.segments);
    const nextHash = await sha256Text(persistence.content);
    const nextSource = { bookId: pending.bookId, owner: pending.owner, repo: pending.repo, branch: pending.branch, path: pending.path, sourceHash: nextHash, sourceContent: persistence.content };
    for (let index = 0; index < sources.length; index += 1) {
      if (sources[index]?.path === pending.path) sources[index] = nextSource;
    }
    sources.splice(pending.from, pending.to - pending.from + 1, ...pending.segments.map(() => nextSource));
    liveStrofeRef.current = segments;
    liveStrofeSourcesRef.current = sources;
    setLiveStrofeCount(segments.length);
    localAudioHandledRef.current = true;
    voice.session.setExternal("speaking");
    const controller = await readText("", { segments, sources, startIndex: pending.from, operation });
    if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
    localAudioDoneRef.current = controller?.done ?? Promise.resolve();
    return makeAssistantReply(rewriteAppliedMessage);
  }
  Object.assign(c, { speakReadAloud, replayReadAloud, runLiveVoiceCommand });
}
