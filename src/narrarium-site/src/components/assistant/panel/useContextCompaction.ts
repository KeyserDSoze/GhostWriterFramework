import { type AssistantSession, type ContextCompaction, useAssistantStore } from "@/assistant/store";
import { KEEP_RECENT, activeCompaction, canUndoCompaction, chooseKeep, compactionCover, conversationToSend, summarizeConversation, summaryInForce, withCompaction, withNextUncompacted } from "@/assistant/contextCompaction";
import { attachmentsKey, chatContextOf, doesNotFit, estimateWithKept, summaryInputChars, summaryKey, wantsCompaction } from "@/assistant/chatContext";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { onCopilotRequest, takeCopilotRequest } from "@/assistant/composerRequest";
import { splitPrompt } from "@/assistant/promptMaterial";
import { useEffect } from "react";
import { SentKeys, TurnRecord } from "./shared";
import type { PanelCtx } from "./ctx";

export function useContextCompaction(c: PanelCtx) {
  const { compactingRef, compactionAbortRef, compactionRunningRef, composerCapabilityRef, composerRef, consumeLaunchMode, launchMode, openAssistantChat, openAssistantVoice, setCompacting, setDraft, setRequestStatus, setTooLarge, settings, t } = c;


  useEffect(() => {
    if (!launchMode) return;
    if (launchMode === "voice") openAssistantVoice();
    else openAssistantChat();
    consumeLaunchMode();
  }, [consumeLaunchMode, launchMode]);

  // A request made from the menu of a selection («Explain this», «Edit with a prompt…»): it waits in the composer for the author to complete and send it.
  useEffect(() => {
    const take = () => {
      const request = takeCopilotRequest();
      if (!request) return;
      composerCapabilityRef.current = request.capability ?? null;
      setDraft(request.text);
      window.requestAnimationFrame(() => {
        const field = composerRef.current;
        field?.focus();
        field?.setSelectionRange(field.value.length, field.value.length);
      });
    };
    take();
    return onCopilotRequest(take);
  }, []);

  /**
   * Compacts the context of the chat (#122): the older part of its conversation summarised (by the `chat-resume` route, else without a model), every message kept. Automatic
   * (`auto`: as many of the last messages kept as leave the next request under the threshold) or asked for (`manual`: the last ones kept as they are). `exclude` is a request on
   * its way, never summarised; `draft` the text it adds. Whether a compaction was made.
   */
  function compactContext(trigger: ContextCompaction["trigger"], options: { draft?: string; exclude?: string; signal?: AbortSignal } = {}): Promise<boolean> {
    if (compactingRef.current) return Promise.resolve(false);
    const running = runCompaction(trigger, options);
    compactionRunningRef.current = running;
    void running.finally(() => { if (compactionRunningRef.current === running) compactionRunningRef.current = null; });
    return running;
  }

  async function runCompaction(trigger: ContextCompaction["trigger"], options: { draft?: string; exclude?: string; signal?: AbortSignal }): Promise<boolean> {
    const session = useAssistantStore.getState().currentSession;
    if (!session || compactingRef.current || options.signal?.aborted) return false;
    const view = (source: AssistantSession): AssistantSession => (options.exclude ? { ...source, messages: source.messages.filter((message) => message.id !== options.exclude) } : source);
    const base = view(session);
    const before = chatContextOf({ session: base, settings, draft: options.draft ?? "" });
    const keep = trigger === "manual"
      ? [KEEP_RECENT, 2, 1].find((value) => compactionCover(base, value)) ?? -1
      : chooseKeep(base, (kept) => estimateWithKept(before, kept) < before.estimate.compactAt);
    const cover = keep < 0 ? null : compactionCover(base, keep);
    if (!cover) return false;
    const inForce = activeCompaction(session)?.id;
    compactingRef.current = true;
    setCompacting(true);
    const controller = new AbortController();
    compactionAbortRef.current = controller;
    const abort = () => controller.abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    setRequestStatus(t("pageCopilot.context.status.compacting"));
    try {
      const result = await summarizeConversation({ settings, accountScope: localWorkspaceScope(), signal: controller.signal, previous: summaryInForce(base), covered: cover.covered, italian: settings.ui.language === "it", maxChars: summaryInputChars(settings) });
      const latest = useAssistantStore.getState().currentSession;
      const stillThere = (current: AssistantSession) => current.messages.some((message) => message.id === cover.through.id) && activeCompaction(current)?.id === inForce;
      if (controller.signal.aborted || !latest || latest.id !== session.id || !stillThere(latest)) return false;
      const record: ContextCompaction = { id: crypto.randomUUID(), throughMessageId: cover.through.id, messageCount: cover.messageCount, coveredCount: cover.covered.length, summary: result.summary, source: result.source, trigger, at: new Date().toISOString(), beforeTokens: before.estimate.total, afterTokens: 0 };
      const after = chatContextOf({ session: view(withCompaction(latest, record)), settings, draft: options.draft ?? "" });
      const compaction = { ...record, afterTokens: after.estimate.total };
      useAssistantStore.getState().updateSession(session.id, (current) => (stillThere(current) ? withCompaction(current, compaction) : current));
      setRequestStatus(t("pageCopilot.context.status.compacted", { count: cover.covered.length }));
      return true;
    } catch {
      // Only a stop ends a compaction without a summary (`summarizeConversation` makes one without a model otherwise).
      return false;
    } finally {
      options.signal?.removeEventListener("abort", abort);
      if (compactionAbortRef.current === controller) compactionAbortRef.current = null;
      compactingRef.current = false;
      setCompacting(false);
    }
  }

  /**
   * Before a request goes (#122): the chat compacts when the request would reach the threshold, and a request that would not fit the window even then is not sent: the chat says
   * so with the numbers, and what the author can do. Whether the request may go.
   */
  async function prepareContext(requestId: string, text: string, signal: AbortSignal): Promise<boolean> {
    const view = (source: AssistantSession): AssistantSession => ({ ...source, messages: source.messages.filter((message) => message.id !== requestId) });
    // A compaction on its way (the one after the last turn) is waited for: the request goes with what it leaves.
    if (compactionRunningRef.current) await compactionRunningRef.current.catch(() => false);
    if (signal.aborted) return true;
    let session = useAssistantStore.getState().currentSession;
    if (!session) return true;
    let context = chatContextOf({ session: view(session), settings, draft: text });
    // «Undo for the next message»: this request carries what the last compaction summarised, as it is; it is not compacted again on the way.
    const undone = Boolean(activeCompaction(session)?.skipNext && canUndoCompaction(session));
    if (!undone && wantsCompaction(context)) {
      await compactContext("auto", { draft: text, exclude: requestId, signal });
      session = useAssistantStore.getState().currentSession;
      if (!session || signal.aborted) return true;
      context = chatContextOf({ session: view(session), settings, draft: text });
    }
    if (!doesNotFit(context.estimate)) return true;
    setTooLarge({
      total: context.estimate.total,
      budget: context.estimate.inputBudget,
      window: context.estimate.window.tokens,
      source: context.estimate.window.source,
      model: context.model?.model ?? t("pageCopilot.context.tooLarge.anyModel"),
      message: context.estimate.parts.request,
      compacted: Boolean(context.conversation.compaction),
      undone,
      canCompact: Boolean(compactionCover(view(session), 1)),
    });
    return false;
  }

  /** What a turn's first request carried and what its provider counted, kept with the chat: what the ring measures the next message against. The last compaction is back in force after a message that set it aside. */
  function recordTurn(sessionId: string, turn: TurnRecord, sent: SentKeys | null) {
    const request = turn.request;
    if (!sent) return;
    useAssistantStore.getState().updateSession(sessionId, (current) => {
      if (!request) return sent.undone ? withNextUncompacted(current, false) : current;
      const next: AssistantSession = {
        ...current,
        contextLast: {
          integrationId: request.integrationId,
          model: request.model,
          shape: request.shape,
          ...(turn.usage ? { usage: { inputTokens: turn.usage.inputTokens, cachedInputTokens: turn.usage.cachedInputTokens, outputTokens: turn.usage.outputTokens } } : {}),
          ...(turn.total.inputTokens > 0 ? { turn: { ...turn.total } } : {}),
          attachmentsKey: sent.attachmentsKey,
          summaryKey: sent.summaryKey,
          ...(sent.pasted ? { pasted: true } : {}),
          at: new Date().toISOString(),
        },
      };
      return sent.undone ? withNextUncompacted(next, false) : next;
    });
  }

  /** The keys of what a request carries (see `SentKeys`), taken when it goes. */
  function sentKeysOf(session: AssistantSession, prompt: string): SentKeys {
    const conversation = conversationToSend(session);
    const last = activeCompaction(session);
    return { attachmentsKey: attachmentsKey(session.attachments), summaryKey: summaryKey(conversation), pasted: Boolean(splitPrompt(prompt).material), undone: Boolean(last?.skipNext && conversation.compaction?.id !== last.id) };
  }
  Object.assign(c, { compactContext, prepareContext, recordTurn, sentKeysOf });
}
