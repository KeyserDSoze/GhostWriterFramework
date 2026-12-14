import { type AssistantMessage, useAssistantStore } from "@/assistant/store";
import { type AssistantRequestOwner, isAssistantRequestOwned } from "@/assistant/sessionOwnership";
import { type AttachmentImportTarget } from "@/assistant/attachmentImport";
import { type ChatCapability, resolveWorkingCopyToken } from "@/types/settings";
import { type PromptCut, listenToPromptCuts, promptCutNote } from "@/assistant/promptCut";
import { type ReadAloudAction } from "@/assistant/planner";
import { type SlashCommandName, slashCommandOf } from "@/components/assistant/context/ContextRing";
import { attachmentTextCut } from "@/assistant/attachmentText";
import { beginUsageTask } from "@/costs/usageTasks";
import { chatCapability, conversationToSend } from "@/assistant/contextCompaction";
import { chatContextOf } from "@/assistant/chatContext";
import { describeAiFailure } from "@/assistant/aiFailure";
import { directSecretPath } from "@/assistant/secretPolicy";
import { formatMoney } from "@/costs/money";
import { formatWhole } from "@/autopilot/format";
import { listenToRetries, retryNoticeText } from "@/assistant/retryNotice";
import { listenToTurn } from "@/assistant/turnContext";
import { loadWriterContext, parseAppRoute } from "@/assistant/context";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { refreshBookAfterMutation, runPromptWithMutationRefresh } from "@/assistant/mutationRefresh";
import { runAssistantPrompt } from "@/assistant/service";
import { saveRoutingLimitRaise, saveRoutingLimitRestore } from "@/assistant/routingLimitSave";
import { sourceRevisionFromFiles } from "@/assistant/actionValidation";
import { useBooksStore } from "@/store/booksStore";
import { useEffect } from "react";
import { useSettingsStore } from "@/store/settingsStore";
import { SentKeys, TurnRecord, conversationBefore } from "./shared";
import { contextParts } from "./lazyParts";
import type { PanelCtx } from "./ctx";
import type { SpokenTurnEvents } from "@/assistant/spokenTurn";
import "@/i18n/assistant";

export interface SendPromptOptions {
  spokenMode?: boolean;
  signal?: AbortSignal;
  attachmentTarget?: AttachmentImportTarget;
  again?: string;
  capability?: ChatCapability;
  /** A voice turn: what the Copilot says (`onSpoken`), the tools it calls, and that the request failed (the written failure is in the chat). */
  voiceEvents?: SpokenTurnEvents & { onFailure?: () => void; /** Something else speaks now (a reading, a stanza read again, a proposal read back): the turn says nothing more. */ onHandOver?: () => void };
  /** What an answer cut short by the author gets besides `interrupted`: evaluated when the turn was aborted after text had arrived. */
  interruptedPatch?: () => Partial<AssistantMessage>;
}

export function useTurnRunner(c: PanelCtx) {
  const { activeBookIdRef, activeBranchRef, activePathnameRef, activePromptRef, activeSecretPath, bookId, branch, compactContext, compactingRef, composerCapabilityRef, composerRef, contextAccessGenerationRef, ensureSession, liveStrofeRef, localAudioHandledRef, location, mediaGenerationRef, ownRefreshRef, pendingRewriteRef, prepareContext, recordTurn, requestCapabilitiesRef, sendAgain, sentKeysOf, setBusy, setDraft, setOpen, setRequestStatus, setRetryNotice, setSendAgain, setTooLarge, settings, t, toast } = c;


  /** The slash commands of the chat (#122): `/compact` compacts now, `/context` prints in the chat what the next message carries (a note of the chat, never sent). */
  async function runSlashCommand(command: SlashCommandName) {
    setDraft("");
    if (command === "/compact") {
      if (useAssistantStore.getState().busy || compactingRef.current) return;
      if (!(await compactContext("manual"))) {
        setRequestStatus(t("pageCopilot.context.status.nothing"));
        toast({ title: t("pageCopilot.context.status.nothing") });
      }
      composerRef.current?.focus();
      return;
    }
    const session = ensureSession();
    const latest = useAssistantStore.getState().currentSession ?? session;
    const context = chatContextOf({ session: latest, settings, draft: "" });
    const { contextReport } = await contextParts();
    const note: AssistantMessage = { id: crypto.randomUUID(), role: "system", text: contextReport(t, context, settings.costCurrency || "USD") };
    useAssistantStore.getState().updateSession(latest.id, (current) => ({ ...current, messages: [...current.messages, note] }));
    composerRef.current?.focus();
  }

  /**
   * Sends a request. `again` sends once more the author's message `again` (a request a routing limit refused, after the limit was raised): it is not added to the chat a second
   * time, and the model reads the conversation as it was before it.
   */
  async function sendPrompt(prompt: string, options?: SendPromptOptions): Promise<AssistantMessage | null> {
    const accountScope = localWorkspaceScope();
    const requestCapability = options?.capability ?? composerCapabilityRef.current ?? undefined;
    composerCapabilityRef.current = null;
    const trimmed = prompt.trim();
    const command = options?.spokenMode || options?.again ? null : slashCommandOf(trimmed);
    if (command) {
      await runSlashCommand(command);
      return null;
    }
    if (!trimmed || useAssistantStore.getState().busy) return null;
    const session = ensureSession();
    const requestId = crypto.randomUUID();
    const controller = new AbortController();
    const requestOwner: AssistantRequestOwner = {
      requestId,
      sessionId: session.id,
      contextGeneration: contextAccessGenerationRef.current,
      pathname: location.pathname,
      bookId: bookId ?? null,
      branch,
      secretPath: activeSecretPath,
    };
    const abortFromCaller = () => controller.abort();
    if (options?.signal?.aborted) controller.abort();
    else options?.signal?.addEventListener("abort", abortFromCaller, { once: true });
    if (controller.signal.aborted) return null;
    activePromptRef.current = { ...requestOwner, controller };
    // The whole turn, its tools included, is one task of the Copilot in the costs: every call it makes carries this signal.
    const endUsageTask = beginUsageTask(controller.signal, { task: `copilot-${requestId}`, origin: "copilot" });
    const ownsRequest = () => isAssistantRequestOwned(
      activePromptRef.current,
      requestOwner,
      useAssistantStore.getState().currentSession?.id,
      {
        contextGeneration: contextAccessGenerationRef.current,
        pathname: activePathnameRef.current,
        bookId: activeBookIdRef.current ?? null,
        branch: activeBranchRef.current,
        secretPath: directSecretPath(parseAppRoute(activePathnameRef.current)),
      },
      controller.signal.aborted,
    );
    const mediaOperation = options?.spokenMode && options.signal
      ? { generation: mediaGenerationRef.current, signal: options.signal }
      : undefined;
    setBusy(true);
    setRequestStatus(t("assistant.thinking"));
    // Once for each retry, and only for this request: the status line says it quietly, and the region for the screen readers (polite) is told once.
    const stopListeningToRetries = listenToRetries(controller.signal, (notice) => {
      if (!ownsRequest()) return;
      const text = retryNoticeText(notice, t);
      setRetryNotice(text);
      setRequestStatus(text);
    });
    // What the router cut from this request to fit a model's window: the reply says it, with how much (`promptCut.ts`).
    const cuts: PromptCut[] = [];
    const stopListeningToCuts = listenToPromptCuts(controller.signal, (cut) => cuts.push(cut));
    // What the requests of this turn carried and what the provider counted (#122): the first request of the chat's own task is what its ring measures the next message against.
    const capability = chatCapability(session.mode);
    const turn: TurnRecord = { total: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 } };
    let sentKeys: SentKeys | null = null;
    const stopListeningToTurn = listenToTurn(controller.signal, {
      request: (request) => {
        if (request.capability === capability && !turn.request) turn.request = request;
      },
      usage: (usage) => {
        if (usage.capability !== capability) return;
        turn.usage ??= usage;
        turn.total.inputTokens += usage.inputTokens;
        turn.total.cachedInputTokens += usage.cachedInputTokens;
        turn.total.outputTokens += usage.outputTokens;
      },
    });
    // The text of the attached files that the limits of the attachments left out, said the same way (the Copilot's turn only: Brainstorming reads no files).
    let filesCut: { sent: number; total: number } | null = null;
    const withCuts = (text: string) => {
      const notes = [promptCutNote(cuts, t, formatWhole), filesCut ? t("pageCopilot.material.filesCut", { sent: formatWhole(filesCut.sent), total: formatWhole(filesCut.total) }) : ""].filter(Boolean);
      return notes.length ? `${text}\n\n${notes.join("\n\n")}` : text;
    };
    localAudioHandledRef.current = false;
    let streamedMessageId: string | null = null;
    // Whether this request loaded its book again (`ownRefreshRef`): until it ends, that is not a change of its context.
    let refreshedOwnBook = false;
    const updateStreamedReply = (text: string) => {
      if (!ownsRequest()) return;
      if (text) setRetryNotice(null);
      if (!text && !streamedMessageId) return;
      if (!streamedMessageId) {
        streamedMessageId = crypto.randomUUID();
        const streamedMessage: AssistantMessage = { id: streamedMessageId, role: "assistant", text, branch };
        useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, updatedAt: new Date().toISOString(), messages: [...current.messages, streamedMessage] }));
      } else {
        useAssistantStore.getState().updateSessionMessage(session.id, streamedMessageId, { text });
      }
    };
    try {
      if (session.mode === "brainstorming") return await c.askBrainstorming(trimmed, session, controller.signal, ownsRequest, accountScope, { onText: updateStreamedReply, streamedId: () => streamedMessageId, finish: withCuts, sent: (keys) => { sentKeys = keys; }, ...(options?.spokenMode ? { voice: { ...(options.voiceEvents?.onSpoken ? { onSpoken: options.voiceEvents.onSpoken } : {}), ...(options.voiceEvents?.onToolCall ? { onToolCall: options.voiceEvents.onToolCall } : {}) } } : {}) }, options?.again);
      const booksState = useBooksStore.getState();
      const routeContext = await loadWriterContext(location.pathname, settings, settings.books, booksState.structures, booksState.workingBranches, branch);
      if (!ownsRequest()) return null;
      const book = routeContext.book;
      const token = book ? resolveWorkingCopyToken(book, settings) : "";
      const userMessage = { id: options?.again ?? crypto.randomUUID(), role: "user" as const, text: trimmed };
      if (requestCapability) requestCapabilitiesRef.current.set(userMessage.id, requestCapability);
      const secretPath = routeContext.route ? directSecretPath(routeContext.route) : null;
      useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, contextTitle: routeContext.title, updatedAt: new Date().toISOString(), messages: options?.again ? current.messages : [...current.messages, userMessage], sensitiveSecretPaths: secretPath ? [...new Set([...(current.sensitiveSecretPaths ?? []), secretPath])] : current.sensitiveSecretPaths }));
      setDraft("");
      // The chat compacts first when the request would reach the threshold of the window, and a request that would not fit even then is not sent (#122).
      if (!(await prepareContext(userMessage.id, trimmed, controller.signal))) {
        if (!ownsRequest()) return null;
        if (!options?.again) useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, messages: current.messages.filter((message) => message.id !== userMessage.id) }));
        setDraft(trimmed);
        setRequestStatus(t("pageCopilot.context.tooLarge.title"));
        return null;
      }
      if (!ownsRequest()) return null;
      setTooLarge(null);
      const latestSession = useAssistantStore.getState().currentSession;
      if (!latestSession || latestSession.id !== session.id) return null;
      filesCut = attachmentTextCut(settings, latestSession.attachments);
      // What the request carries of the conversation: the summary in force and every message after it (#122).
      const toSend = conversationToSend(latestSession);
      sentKeys = sentKeysOf(latestSession, trimmed);
      const reply = await runPromptWithMutationRefresh(() => runAssistantPrompt({
        prompt: trimmed,
        context: routeContext,
        settings,
        book,
        branch,
        token,
        history: conversationBefore(toSend.messages, userMessage.id, Boolean(options?.again)),
        compactSummary: toSend.summary,
        compactedMessageCount: latestSession.compactedMessageCount,
        attachments: latestSession.attachments,
        attachmentTarget: options?.attachmentTarget,
        spokenMode: options?.spokenMode,
        liveReading: { strofe: liveStrofeRef.current.length, pendingRewrite: Boolean(pendingRewriteRef.current) },
        ...(options?.voiceEvents?.onSpoken ? { onSpoken: options.voiceEvents.onSpoken } : {}),
        ...(options?.voiceEvents?.onToolCall ? { onToolCall: options.voiceEvents.onToolCall } : {}),
        signal: controller.signal,
        onText: updateStreamedReply,
        requestOwner: { requestId, sessionId: session.id },
        accountScope,
        ...(requestCapability ? { capability: requestCapability } : {}),
      }), async () => {
        if (!book) return;
        if (!refreshedOwnBook) ownRefreshRef.current += 1;
        refreshedOwnBook = true;
        await refreshBookAfterMutation({ book, token, branch: routeContext.branch ?? branch });
      });
      if (!ownsRequest()) return null;
      const actionBranch = reply.action?.kind === "read-aloud" ? routeContext.structure?.loadedBranch ?? branch : routeContext.branch;
      // The command of a tool of the live reading is the panel's to run, once, now: it is never part of the message that is kept.
      const liveCommand = reply.action?.kind === "live-voice" ? reply.action : null;
      const ownedReply = { ...reply, ...(liveCommand ? { spoken: undefined } : {}), text: withCuts(reply.text), branch: routeContext.branch, action: reply.action && !liveCommand ? { ...reply.action, branch: reply.action.branch ?? actionBranch } : undefined };
      const finalReply = streamedMessageId ? { ...ownedReply, id: streamedMessageId } : ownedReply;
      if (streamedMessageId) {
        useAssistantStore.getState().updateSessionMessage(session.id, streamedMessageId, { text: ownedReply.text, action: ownedReply.action, branch: ownedReply.branch, mutation: ownedReply.mutation, ...(ownedReply.via ? { via: ownedReply.via } : {}), ...(ownedReply.spoken ? { spoken: ownedReply.spoken } : {}), ...(ownedReply.awaiting ? { awaiting: ownedReply.awaiting } : {}) });
      } else {
        useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, contextTitle: routeContext.title, updatedAt: new Date().toISOString(), messages: [...current.messages, ownedReply] }));
      }
      setOpen(true);
      if (reply.action?.kind === "navigate" && c.isAssistantActionEnabled(reply.action)) {
        await c.executeNavigationAction(reply.action);
      } else if (liveCommand) {
        options?.voiceEvents?.onHandOver?.();
        const result = await c.runLiveVoiceCommand(liveCommand, trimmed, mediaOperation);
        if (!ownsRequest()) return null;
        if (result?.text) {
          useAssistantStore.getState().updateSessionMessage(session.id, finalReply.id, { text: result.text });
          setRequestStatus("");
          return { ...finalReply, text: result.text };
        }
      } else if (reply.action?.kind === "read-aloud" && book && token && c.isAssistantActionEnabled(reply.action)) {
        options?.voiceEvents?.onHandOver?.();
        const readBranch = routeContext.structure?.loadedBranch ?? branch;
        const spokenAction = await c.speakReadAloud(ownedReply.action as ReadAloudAction, book, token, readBranch, mediaOperation);
        if (spokenAction) useAssistantStore.getState().updateSessionMessage(session.id, finalReply.id, { action: spokenAction });
      }
      setRequestStatus("");
      return finalReply;
    } catch (err) {
      if (!ownsRequest()) return null;
      options?.voiceEvents?.onFailure?.();
      const failure = describeAiFailure(err, t, useSettingsStore.getState().settings);
      const errorMessage = { id: streamedMessageId ?? crypto.randomUUID(), role: "assistant" as const, text: failure?.text ?? (err instanceof Error ? err.message : t("assistant.requestFailed")), ...(failure?.action ? { action: failure.action } : {}), branch };
      if (streamedMessageId) useAssistantStore.getState().updateSessionMessage(session.id, streamedMessageId, { text: errorMessage.text, branch, ...(failure?.action ? { action: failure.action } : {}) });
      else useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, updatedAt: new Date().toISOString(), messages: [...current.messages, errorMessage] }));
      setRequestStatus(errorMessage.text);
      return errorMessage;
    } finally {
      options?.signal?.removeEventListener("abort", abortFromCaller);
      // An answer the author cut short keeps what had arrived, and says so (a quiet chip in the chat; the next request tells the model where it was cut). With «Stop the request»
      // pressed before any text arrived there is nothing to keep: an empty message of the assistant is made and marked, so that the marker has a message to be on.
      const stoppedByAuthor = c.stoppedRequestsRef.current.delete(requestId);
      if (controller.signal.aborted && (stoppedByAuthor || (streamedMessageId && options?.interruptedPatch))) {
        const patch: Partial<AssistantMessage> = { interrupted: true, interruptedBy: "author", ...(options?.interruptedPatch?.() ?? {}) };
        if (streamedMessageId) useAssistantStore.getState().updateSessionMessage(session.id, streamedMessageId, patch);
        else useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, updatedAt: new Date().toISOString(), messages: [...current.messages, { id: crypto.randomUUID(), role: "assistant", text: "", branch, ...patch }] }));
      }
      stopListeningToRetries();
      stopListeningToCuts();
      stopListeningToTurn();
      recordTurn(session.id, turn, sentKeys);
      if (refreshedOwnBook) ownRefreshRef.current -= 1;
      endUsageTask();
      setRetryNotice(null);
      if (controller.signal.aborted) setRequestStatus("");
      if (activePromptRef.current?.requestId === requestId) {
        activePromptRef.current = null;
        setBusy(false);
      }
    }
  }

  /**
   * «Stop the request»: the one act that aborts the model call (and its tools) in progress, a voice turn's or a typed one's. What had arrived stays in the chat, marked
   * interrupted by the author; the message queued behind it (if any) is sent next, and the next request tells the model where this one was cut.
   */
  function stopRequest() {
    const active = activePromptRef.current;
    if (!active) return;
    c.stoppedRequestsRef.current.add(active.requestId);
    c.voice.session.interrupt();
    active.controller.abort(new DOMException("The author stopped the request.", "AbortError"));
  }

  // A request a routing limit refused, sent again once the raised limit is in the settings (the render after the click has them).
  useEffect(() => {
    if (!sendAgain) return;
    setSendAgain(null);
    void sendPrompt(sendAgain.prompt, { again: sendAgain.messageId, capability: sendAgain.capability });
    // The request is sent by the render that has the new settings, once: `sendPrompt` is that render's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendAgain]);

  /** The limit of a refusal, as the chat says it: tokens with the separators of the app's language, a cost in the currency of the settings. */
  function routingLimitValue(key: "maxTokenAttempts" | "maxEstimatedCost", value: number): string {
    return key === "maxTokenAttempts" ? formatWhole(value) : formatMoney(value, settings.costCurrency || "USD");
  }

  /** «Raise the limit and send»: the limit is raised in the settings (the one it replaces remembered), the message says so, and the author's request is sent again. */
  function raiseRoutingLimitAndSend(message: AssistantMessage) {
    const action = message.action;
    if (action?.kind !== "raise-routing-limit" || action.raised) return;
    const session = useAssistantStore.getState().currentSession;
    const at = session?.messages.findIndex((entry) => entry.id === message.id) ?? -1;
    const request = at > 0 ? [...session!.messages.slice(0, at)].reverse().find((entry) => entry.role === "user") : undefined;
    void saveRoutingLimitRaise(action);
    useAssistantStore.getState().updateMessage(message.id, { action: { ...action, raised: true }, text: `${message.text}\n\n${t("autopilot.failure.routingLimit.raised", { from: routingLimitValue(action.key, action.from), to: routingLimitValue(action.key, action.to) })}` });
    // Sent once the settings are the new ones (the next render has them).
    const capability = requestCapabilitiesRef.current.get(request?.id ?? "");
    if (request) setSendAgain({ prompt: request.text, messageId: request.id, ...(capability ? { capability } : {}) });
  }

  /** «Put back»: the limit a refusal raised is back to the value the author had. */
  function restoreRoutingLimit(message: AssistantMessage) {
    const action = message.action;
    if (action?.kind !== "raise-routing-limit" || !action.raised) return;
    void saveRoutingLimitRestore(action.key, action.from);
    useAssistantStore.getState().updateMessage(message.id, { action: undefined, text: `${message.text}\n\n${t("autopilot.failure.routingLimit.restored", { value: routingLimitValue(action.key, action.from) })}` });
  }

  /** Adds what a proposal kept aside (the author's own entries of the Synopsis, `review.optional`) to what Apply writes: nothing is written by this, only the proposal changes. */
  function includeOptionalUpdates(message: AssistantMessage) {
    const action = message.action;
    if (action?.kind !== "apply-file-updates" || !action.review?.optional) return;
    const { optional, ...review } = action.review;
    const sourceRevisions = { ...action.sourceRevisions, ...optional.sourceRevisions };
    const added = new Set(optional.rows);
    useAssistantStore.getState().updateMessage(message.id, {
      action: {
        ...action,
        updates: [...action.updates, ...optional.updates],
        sourceRevisions,
        sourceRevision: sourceRevisionFromFiles(sourceRevisions),
        review: { ...review, rows: review.rows.map((row) => (added.has(row.id) ? { ...row, change: "edited" as const, kind: undefined } : row)) },
      },
    });
  }
  Object.assign(c, { runSlashCommand, sendPrompt, stopRequest, routingLimitValue, raiseRoutingLimitAndSend, restoreRoutingLimit, includeOptionalUpdates });
}
