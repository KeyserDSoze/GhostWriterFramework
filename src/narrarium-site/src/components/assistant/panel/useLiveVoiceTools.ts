import { type AssistantMessage, useAssistantStore } from "@/assistant/store";
import { type LiveVoiceRewriteContext, captureLiveVoiceRewriteSnapshot, generateLiveVoiceRewrite, liveVoiceRewriteMatches, persistLiveVoiceRewrite, resolveLiveVoiceRewrite } from "@/assistant/liveVoiceRewrite";
import { type MutationDelivery, RepositoryConflictError, commitAndPushTextFileMutation, resolveRepositoryHeadForMutation, sha256Text } from "@/repository/safeRepositoryMutation";
import { type ReadAloudAction, bindReadAloudActionProvenance, readAloudReplaySource, resolveNavigateAction, resolveReadAloudAction } from "@/assistant/planner";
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

export function useLiveVoiceTools(c: PanelCtx) {
  const { activeBookIdRef, activeBranchRef, activePathnameRef, beginMediaOperation, currentMediaOperation, currentSession, liveStrofeIndexRef, liveStrofeRef, liveStrofeSourcesRef, localAudioDoneRef, localAudioHandledRef, navigate, ownsMediaOperation, pendingRewriteRef, readText, route, setLiveStrofeCount, settings, settingsRef, startWaitingTone, stopWaitingTone, structures, t, toast, voice, voiceModeRef } = c;


  async function tryHandleLocalVoiceTool(
    prompt: string,
    input: {
      context: Awaited<ReturnType<typeof loadWriterContext>>;
      book: Awaited<ReturnType<typeof loadWriterContext>>["book"];
      token: string;
      spokenMode?: boolean;
      operation?: MediaOperation;
    },
  ): Promise<AssistantMessage | null> {
    // No-LLM navigation: "apri il reader", "vai al capitolo 3", "open research".
    const navAction = resolveNavigateAction(prompt, input.context, input.book?.id ?? null);
    if (navAction && c.isAssistantActionEnabled(navAction)) {
      navigate(navAction.to);
      const reply = makeAssistantReply(t("assistant.navigatingTo", { target: navAction.label ?? navAction.to }));
      reply.action = navAction;
      return reply;
    }

    // No-LLM read-aloud: "leggi questo paragrafo", "read chapter 3".
    if (!input.book || !input.token || !input.context.structure) return null;
    const readAction = resolveReadAloudAction(prompt, input.context, input.book.id);
    if (readAction && c.isAssistantActionEnabled(readAction)) {
      const sourceAction = { ...readAction, branch: input.context.structure.loadedBranch };
      const spokenAction = await speakReadAloud(sourceAction, input.book, input.token, sourceAction.branch, input.operation);
      if (!spokenAction) return makeAssistantReply(t("assistant.readTargetEmpty"));
      const reply = makeAssistantReply(t("assistant.readingTarget", { title: readAction.title }));
      reply.action = spokenAction;
      return reply;
    }

    return null;
  }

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
    const raws = await Promise.all(action.paths.map((path) => loadFileContent(token, book.owner, book.repo, path, readBranch)));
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

  /** Parse "ultime N", "ultima", "N strofe fa" → inclusive [from, to] window of indices. */
  function parseStrofaWindow(lower: string): { from: number; to: number } | null {
    const live = liveStrofaIndex();
    if (live < 0) return null;
    const numberWords: Record<string, number> = {
      una: 1, uno: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6,
      one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
    };
    const readWord = (raw?: string): number | null => {
      if (!raw) return null;
      const digits = raw.match(/\d+/);
      if (digits) return Math.max(1, parseInt(digits[0], 10));
      const word = raw.trim().toLowerCase();
      return numberWords[word] ?? null;
    };
    // "N strofe/strofa fa" / "N stanzas ago" → a single past strofa.
    const agoMatch = lower.match(/(\d+|una|uno|due|tre|quattro|cinque|sei|one|two|three|four|five|six)\s+(?:strofe?|stanzas?|frasi?|periodi?|righe?)\s+(?:fa|prima|indietro|ago|back|earlier)/);
    if (agoMatch) {
      const n = readWord(agoMatch[1]) ?? 1;
      const idx = Math.max(0, live - n);
      return { from: idx, to: idx };
    }
    // "ultime N strofe" / "last N strofe".
    const lastNMatch = lower.match(/(?:ultime?|last)\s+(\d+|una|uno|due|tre|quattro|cinque|sei|one|two|three|four|five|six)\s+(?:strofe?|stanzas?|frasi?|periodi?|righe?)?/);
    if (lastNMatch) {
      const n = readWord(lastNMatch[1]) ?? 1;
      return { from: Math.max(0, live - n + 1), to: live };
    }
    // "ultima strofa" / "last strofa" (singular, default 1).
    if (/(?:ultim[ao]|last|precedente|previous)\s+(?:strofa|stanza|frase|periodo|riga)/.test(lower)) {
      return { from: live, to: live };
    }
    return null;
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

  /** Handle in-memory strofe commands (repeat / quote / rewrite / synonym / confirm). */
  async function tryHandleStrofaCommand(prompt: string, operation?: MediaOperation): Promise<AssistantMessage | null> {
    if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
    const lower = prompt.toLowerCase().trim();

    // 1) Confirmation of a pending rewrite proposal.
    if (pendingRewriteRef.current) {
      const yes = /\b(s[iì]|sì|ok|va bene|conferma|sostituisci|yes|sure|replace|confirm)\b/.test(lower);
      const no = /\b(no|annulla|lascia|cancel|keep|stop)\b/.test(lower);
      if (yes) return applyPendingRewrite(operation);
      if (no) {
        pendingRewriteRef.current = resolveLiveVoiceRewrite(pendingRewriteRef.current, "reject").pending;
        return makeAssistantReply(t("assistant.rewriteCancelled"));
      }
      // Ambiguous → ask the cheap "simple-tasks" model with a forced tool to decide.
      const decision = await classifyConfirmationRouted(settings, prompt, operation?.signal, localWorkspaceScope());
      if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
      if (decision === "yes") return applyPendingRewrite(operation);
      if (decision === "no") {
        pendingRewriteRef.current = resolveLiveVoiceRewrite(pendingRewriteRef.current, "reject").pending;
        return makeAssistantReply(t("assistant.rewriteCancelled"));
      }
      // Still unclear → fall through to other handlers/LLM.
    }

    if (!liveStrofeRef.current.length) return null;

    const isStrofaTopic = /\b(strofe?|stanzas?|frasi?|periodi?|righe?)\b/.test(lower) ||
      /\b(ultim[ao]|last|precedente|previous)\b/.test(lower);
    if (!isStrofaTopic) return null;

    const window = parseStrofaWindow(lower);

    // 2) Rewrite / synonym request.
    const wantsRewrite = /\b(riscriv|rescriv|cambia|modific|sostitu|migliora|rewrite|rephrase|change|replace|improve)\b/.test(lower);
    const synonymMatch = lower.match(/\b(?:sinonimo|synonym)\b[^a-zàèéìòù]*(?:di|of|for|per)?\s*["“']?([\p{L}][\p{L}\s'-]*?)["”']?(?:\s|$|\.|,)/u);
    if ((wantsRewrite || synonymMatch) && window) {
      return proposeRewrite(window, { synonymWord: synonymMatch?.[1]?.trim(), instruction: prompt }, operation);
    }

    // 3) Repeat / read back recent strofe.
    const wantsRepeat = /\b(ripeti|rileggi|rip[eé]tere|ridimmi|dimmi|cosa hai detto|che hai detto|repeat|read again|say again|what did you say)\b/.test(lower);
    if (wantsRepeat && window) {
      const text = strofeSlice(window);
      if (!text) return makeAssistantReply(t("assistant.strofaEmpty"));
      localAudioHandledRef.current = true;
      voice.session.setExternal("speaking");
      const controller = await readText(text, { operation });
      if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
      localAudioDoneRef.current = controller?.done ?? Promise.resolve();
      return makeAssistantReply(text);
    }

    return null;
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
        readSource: async (signal) => (await readFileWithSha(token, book.owner, book.repo, pending.branch, pending.path, signal)).content,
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
  Object.assign(c, { tryHandleLocalVoiceTool, speakReadAloud, replayReadAloud, tryHandleStrofaCommand });
}
