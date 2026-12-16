import { bookRoot } from "@/repository/bookLocator";
import { GoogleFolderAccessError, uploadDriveFile } from "@/drive/exportDriveClient";
import { appendAssistantNote } from "@/assistant/service";
import { buildAssistantSessionMarkdown, buildAssistantSessionPdfBlob } from "@/assistant/chatArtifacts";
import { createAssistantChatArchive, serializeAssistantChatArchive } from "@/assistant/chatArchive";
import { deleteLocalChatSession, saveLocalChatSession } from "@/assistant/chatLocal";
import { hydrateAssistantSessionArchive } from "@/assistant/chatCloud";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { refreshBookAfterMutation } from "@/assistant/mutationRefresh";
import { resolveBookExportSettings, resolveWorkingCopyToken } from "@/types/settings";
import { resolveChatNoteDestination, reusableChatNoteOperation } from "@/assistant/chatNoteSave";
import { useAssistantStore } from "@/assistant/store";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";

export function useChatExport(c: PanelCtx) {
  const { accessToken, activeBookIdRef, beginConfirmedMutation, bookId, cloudAccountAbortRef, currentSession, downloadBlob, finishConfirmedMutation, ownsConfirmedMutation, sessionContext, sessionFileBaseName, sessionSaveQueueRef, setBusy, settings, summarizeLatestAssistantReplyText, t, toast, user } = c;


  async function saveCurrentChatAsNote(options: { mode: "full" | "reply-summary"; deleteAfter?: boolean }) {
    if (!currentSession?.messages.length) return;
    const sourceSessionId = currentSession.id;
    const resolved = resolveChatNoteDestination(currentSession, sessionContext);
    if (!resolved) {
      toast({ title: t("assistant.toastNoNoteTarget"), variant: "destructive" });
      return;
    }
    const destination = resolved.destination;
    const book = settings.books.find((entry) => entry.id === destination.bookId && entry.owner === destination.owner && entry.repo === destination.repo);
    if (!book) {
      toast({ title: t("assistant.toastNoNoteTarget"), variant: "destructive" });
      return;
    }
    const token = resolveWorkingCopyToken(book, settings);
    const language = settings.ui.language;
    const warning = resolved.legacyOrCrossBook
      ? language === "it" ? "La chat non appartiene al libro attualmente aperto o non ha una provenienza salvata. Conferma esplicitamente la destinazione." : "This chat does not belong to the currently open book or has no saved provenance. Explicitly confirm the destination."
      : language === "it" ? "Conferma la destinazione esatta della nota." : "Confirm the exact note destination.";
    const destinationLabel = `${book.name} (${destination.owner}/${destination.repo})\n${language === "it" ? "Ramo" : "Branch"}: ${destination.branch}\n${language === "it" ? "Percorso" : "Path"}: ${destination.noteTargetPath}`;
    if (!window.confirm(`${warning}\n\n${destinationLabel}`)) return;
    if (options.deleteAfter) {
      const lossyWarning = language === "it"
        ? "La nota non è un backup completo: omette contenuti degli allegati, payload completi di azioni/proposte, contenuti file proposti, snapshot di annullamento e identità cloud. Eliminare comunque la chat?"
        : "The note is not a complete backup: it omits attachment contents, full action/proposal payloads, proposed file contents, undo snapshots, and cloud identity. Delete the chat anyway?";
      if (!window.confirm(lossyWarning)) return;
    }
    const mutationOperation = beginConfirmedMutation(activeBookIdRef.current ?? destination.bookId, localWorkspaceScope());
    if (!mutationOperation) return;
    const latestReply = [...currentSession.messages].reverse().find((message) => message.role === "assistant" && message.text.trim());
    let noteBody = "";
    if (options.mode === "full") {
      noteBody = [`**Chat:** ${currentSession.title}`, "", buildAssistantSessionMarkdown(currentSession)].join("\n");
    } else {
      if (!latestReply?.text.trim()) {
        toast({ title: t("assistant.noLastReply"), variant: "destructive" });
        return;
      }
      const summary = await summarizeLatestAssistantReplyText(latestReply.text);
      if (!summary) return;
      noteBody = [`**Chat:** ${currentSession.title}`, "", summary.trim()].join("\n");
    }
    setBusy(true);
    let retired = false;
    try {
      await sessionSaveQueueRef.current.retire(sourceSessionId);
      retired = true;
      const latest = useAssistantStore.getState().currentSession;
      if (!latest || latest.id !== sourceSessionId) throw new Error("The selected chat changed before it could be archived.");
      const reusable = reusableChatNoteOperation(latest, options.mode, destination, Boolean(options.deleteAfter));
      const operation = reusable ?? { id: crypto.randomUUID(), mode: options.mode, destination, status: "pending" as const, deleteAfter: Boolean(options.deleteAfter), updatedAt: new Date().toISOString() };

      // A prior ambiguous delete may already have removed the cloud file. Never save it again before retrying deletion.
      if (!(options.deleteAfter && (operation.status === "note-saved" || operation.status === "delete-failed"))) {
        const pending = { ...latest, noteSaveOperation: { ...operation, status: "pending" as const, updatedAt: new Date().toISOString() } };
        await saveLocalChatSession(pending);
        if (!ownsConfirmedMutation(mutationOperation)) return;
        useAssistantStore.getState().setCurrentSession(pending);
        await appendAssistantNote({
          token,
          owner: book.owner,
          repo: book.repo,
          root: bookRoot(book),
          branch: destination.branch,
          path: destination.noteTargetPath,
          noteBody,
          idempotencyKey: operation.id,
          signal: mutationOperation.controller.signal,
        });
        if (!ownsConfirmedMutation(mutationOperation)) return;
        const noteSaved = { ...useAssistantStore.getState().currentSession!, noteSaveOperation: { ...operation, status: options.deleteAfter ? "note-saved" as const : "complete" as const, updatedAt: new Date().toISOString() } };
        await saveLocalChatSession(noteSaved);
        if (!ownsConfirmedMutation(mutationOperation)) return;
        useAssistantStore.getState().setCurrentSession(noteSaved);
      }
      await refreshBookAfterMutation({ book, token, branch: destination.branch });
      if (!ownsConfirmedMutation(mutationOperation)) return;
      if (options.deleteAfter) {
        const saved = useAssistantStore.getState().currentSession;
        await deleteLocalChatSession(sourceSessionId);
        const state = useAssistantStore.getState();
        state.setSessions(state.sessions.filter((entry) => entry.id !== sourceSessionId && entry.fileId !== saved?.fileId));
        state.setCurrentSession(null);
      } else {
        sessionSaveQueueRef.current.resume(sourceSessionId);
        retired = false;
      }
      toast({ title: t("assistant.toastChatNoteSaved") });
    } catch (err) {
      const state = useAssistantStore.getState();
      if (options.deleteAfter && state.currentSession?.id === sourceSessionId && state.currentSession.noteSaveOperation?.status === "note-saved") {
        state.setCurrentSession({ ...state.currentSession, noteSaveOperation: { ...state.currentSession.noteSaveOperation, status: "delete-failed", updatedAt: new Date().toISOString() } });
        // Keep the queue retired: the delete response may be ambiguous, so autosave must not recreate the file.
      } else if (retired) {
        sessionSaveQueueRef.current.resume(sourceSessionId);
      }
      if (ownsConfirmedMutation(mutationOperation)) toast({ title: t("assistant.toastChatNoteSaveFailed"), description: String(err), variant: "destructive" });
    } finally {
      finishConfirmedMutation(mutationOperation);
    }
  }

  async function exportCurrentChat(options: { format: "json" | "markdown" | "pdf"; destination: "download" | "drive" }) {
    if (!currentSession) return;
    const baseName = sessionFileBaseName(currentSession);
    setBusy(true);
    try {
      const exportSession = currentSession.losslessArchive?.head && !currentSession.losslessSegments?.length && user && accessToken
        ? await hydrateAssistantSessionArchive(user.provider, accessToken, currentSession, cloudAccountAbortRef.current.signal)
        : currentSession;
      const markdown = options.format === "markdown" ? buildAssistantSessionMarkdown(exportSession) : "";
      const artifact = options.format === "json"
        ? (() => {
            return { fileName: `${baseName}.narrarium-chat.json`, mimeType: "application/json", archive: createAssistantChatArchive(exportSession, user?.provider ?? "local", user?.providerAccountId ?? localWorkspaceScope()) };
          })()
        : options.format === "markdown"
        ? { fileName: `${baseName}.md`, mimeType: "text/markdown", blob: new Blob([markdown], { type: "text/markdown;charset=utf-8" }) }
        : { fileName: `${baseName}.pdf`, mimeType: "application/pdf", blob: await buildAssistantSessionPdfBlob(exportSession) };
      const blob = "archive" in artifact
        ? new Blob([await serializeAssistantChatArchive(artifact.archive)], { type: "application/json;charset=utf-8" })
        : artifact.blob;

      if (options.destination === "download") {
        downloadBlob(artifact.fileName, blob);
      } else {
        if (!bookId) throw new Error(t("assistant.toastChatDriveBookRequired"));
        const book = settings.books.find((entry) => entry.id === bookId);
        if (!book || !user || !accessToken) throw new Error(t("assistant.toastChatDriveUnavailable"));
        const exportSettings = resolveBookExportSettings(book);
        if (user.provider === "google" && !exportSettings.googleDriveFolderId) throw new Error(t("assistant.toastChatDriveTargetMissing"));
        if (user.provider === "microsoft" && !exportSettings.microsoftDriveFolderPath) throw new Error(t("assistant.toastChatDriveTargetMissing"));
        await uploadDriveFile(user.provider, accessToken, {
          googleFolderId: exportSettings.googleDriveFolderId,
          microsoftFolderPath: exportSettings.microsoftDriveFolderPath,
          fileName: artifact.fileName,
          mimeType: artifact.mimeType,
          blob,
        });
      }
      toast({ title: options.destination === "download" ? t("assistant.toastChatExported") : t("assistant.toastChatSavedToDrive") });
    } catch (err) {
      toast({ title: t("assistant.toastChatExportFailed"), description: err instanceof GoogleFolderAccessError ? t("googleAccess.folderAccess.body") : String(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }
  Object.assign(c, { saveCurrentChatAsNote, exportCurrentChat });
}
