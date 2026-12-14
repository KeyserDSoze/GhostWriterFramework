import { activeCompaction, canUndoCompaction } from "@/assistant/contextCompaction";
import { archiveForStorage, mergeAssistantSessionCompaction, storageArchiveCount } from "@/assistant/sessionCompaction";
import { chatContextOf, wantsCompaction } from "@/assistant/chatContext";
import { createEmptyAssistantSession, useAssistantStore } from "@/assistant/store";
import { loadLocalChatSession } from "@/assistant/chatLocal";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { refreshAssistantSessionIndex } from "@/assistant/sessionIndex";
import { useEffect } from "react";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";

export function useChatMaintenance(c: PanelCtx) {
  const { attachmentAbortRef, autoCompactedRef, brainstorming, busy, compacting, compactionAbortRef, compactionRunRef, currentSession, mountedRef, setActiveTab, settings, t, toast } = c;


  // Brainstorming opens the latest chat of its book, or a new one, once the list of the chats is read.
  const brainstormingBookId = brainstorming?.bookId;
  const needsBrainstormChat = Boolean(brainstorming) && !currentSession;
  useEffect(() => {
    if (!brainstormingBookId || !needsBrainstormChat) return;
    let active = true;
    void refreshAssistantSessionIndex(localWorkspaceScope()).catch(() => undefined).then(async () => {
      const state = useAssistantStore.getState();
      if (!active || state.brainstorming?.bookId !== brainstormingBookId || state.currentSession) return;
      const latest = state.sessions.find((session) => session.mode === "brainstorming" && session.bookId === brainstormingBookId);
      const loaded = latest ? await loadLocalChatSession(latest.fileId ?? latest.id).catch(() => null) : null;
      const now = useAssistantStore.getState();
      if (!active || now.brainstorming?.bookId !== brainstormingBookId || now.currentSession) return;
      now.setCurrentSession(loaded ?? createEmptyAssistantSession(now.brainstorming.title, undefined, { bookId: brainstormingBookId }));
      setActiveTab("chat");
    });
    return () => { active = false; };
  }, [brainstormingBookId, needsBrainstormChat]);

  // A chat keeps every message (#122): only one too large to keep moves to its lossless archive what its compaction in force already summarised (`storageArchiveCount`).
  useEffect(() => {
    if (!currentSession || busy || compacting) return;
    const count = storageArchiveCount(currentSession);
    if (!count) return;
    const sourceSession = currentSession;
    const runId = ++compactionRunRef.current;
    let cancelled = false;
    void archiveForStorage(sourceSession, count)
      .then((archived) => {
        if (cancelled || compactionRunRef.current !== runId) return;
        const state = useAssistantStore.getState();
        const merged = mergeAssistantSessionCompaction(state.currentSession, sourceSession.id, archived);
        if (merged && merged !== state.currentSession) state.setCurrentSession(merged);
      })
      .catch((err) => {
        if (!cancelled && compactionRunRef.current === runId) toast({ title: t("assistant.toastCompactionFailed"), description: String(err), variant: "destructive" });
      });
    return () => { cancelled = true; };
  }, [currentSession?.id, currentSession?.messages.length, currentSession?.contextCompactions?.length, busy, compacting, toast]);

  // After a turn, the chat compacts by itself when its next request would reach the threshold of the window (once for each new message: a chat that stays full after a
  // compaction is not compacted again until it has a new message).
  useEffect(() => {
    if (!currentSession || busy || compacting) return;
    // The author undid the last compaction for the next message: that message goes as they asked.
    if (activeCompaction(currentSession)?.skipNext && canUndoCompaction(currentSession)) return;
    if (!wantsCompaction(chatContextOf({ session: currentSession, settings, draft: "" }))) return;
    const last = autoCompactedRef.current;
    if (last && last.sessionId === currentSession.id && last.messages === currentSession.messages.length) return;
    autoCompactedRef.current = { sessionId: currentSession.id, messages: currentSession.messages.length };
    void c.compactContext("auto");
    // The panel's render of the moment compacts, with its settings: `compactContext` reads the chat from the store.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSession?.id, currentSession?.messages.length, currentSession?.contextLast?.at, settings, busy, compacting]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      compactionAbortRef.current?.abort();
      attachmentAbortRef.current?.abort(new DOMException("Attachment extraction cancelled.", "AbortError"));
      c.cancelMediaOperations({ disableVoice: true, updateUi: false });
    };
  }, []);}
