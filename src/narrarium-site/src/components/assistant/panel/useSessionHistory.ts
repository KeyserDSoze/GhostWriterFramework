import { type AssistantSessionMeta, invalidateAssistantSecretContext, useAssistantStore } from "@/assistant/store";
import { deleteLocalChatSession, loadLocalChatSession } from "@/assistant/chatLocal";
import { directSecretPath } from "@/assistant/secretPolicy";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";

export function useSessionHistory(c: PanelCtx) {
  const { activeOpenSessionRunRef, attachmentTarget, cancelSessionOperations, cloudAccountAbortRef, currentSession, flushCurrentSessionBeforeSwitch, openSessionAbortRef, openSessionRunRef, route, sendPrompt, sessionSaveQueueRef, setBusy, setCurrentSession, setOpen, t, toast } = c;


  function stripFrontmatterForSpeech(raw: string): string {
    return raw.replace(/^---[\s\S]*?---\s*/, "").trim();
  }

  function buildAttachmentImportPrompt(): string {
    return "Import the attached files into the selected target in the current book context.";
  }

  async function handleImportAttachments() {
    if (!(currentSession?.attachments.length ?? 0)) {
      toast({ title: t("assistant.toastNoAttachments"), description: t("assistant.attachFirst") });
      return;
    }
    await sendPrompt(buildAttachmentImportPrompt(), { attachmentTarget });
  }

  async function openSession(fileId: string) {
    cancelSessionOperations();
    if (!await flushCurrentSessionBeforeSwitch()) return;
    const runId = ++openSessionRunRef.current;
    const controller = new AbortController();
    openSessionAbortRef.current = controller;
    activeOpenSessionRunRef.current = runId;
    setBusy(true);
    try {
      const loaded = await loadLocalChatSession(fileId);
      if (controller.signal.aborted || activeOpenSessionRunRef.current !== runId) return;
      const session = invalidateAssistantSecretContext(loaded, directSecretPath(route));
      setCurrentSession(session);
      setOpen(true);
    } catch (err) {
      if (activeOpenSessionRunRef.current === runId) {
        toast({ title: t("assistant.toastOpenChatFailed"), description: String(err), variant: "destructive" });
      }
    } finally {
      if (activeOpenSessionRunRef.current === runId) {
        activeOpenSessionRunRef.current = null;
        openSessionAbortRef.current = null;
        setBusy(false);
      }
    }
  }

  async function deleteSavedSession(session: AssistantSessionMeta) {
    const fileId = session.id;
    if (!window.confirm(t("assistant.deleteChatConfirm", { title: session.title || t("assistant.untitledChat") }))) return;
    const signal = cloudAccountAbortRef.current.signal;
    try {
      if (useAssistantStore.getState().currentSession?.id === session.id) await sessionSaveQueueRef.current.retire(session.id);
      await deleteLocalChatSession(session.id);
      if (signal.aborted) return;
      const state = useAssistantStore.getState();
      state.setSessions(state.sessions.filter((entry) => entry.fileId !== fileId));
      if (useAssistantStore.getState().currentSession?.id === session.id || useAssistantStore.getState().currentSession?.fileId === fileId) {
        cancelSessionOperations();
        setCurrentSession(null);
      }
      toast({ title: t("assistant.toastChatDeleted") });
    } catch (err) {
      sessionSaveQueueRef.current.resume(session.id);
      if (!signal.aborted) {
        toast({ title: t("assistant.toastDeleteChatFailed"), description: String(err), variant: "destructive" });
      }
    }
  }
  Object.assign(c, { stripFrontmatterForSpeech, handleImportAttachments, openSession, deleteSavedSession });
}
