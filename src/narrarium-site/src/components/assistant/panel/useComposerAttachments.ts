import { ATTACHMENT_LIMITS, parseAttachments } from "@/assistant/attachments";
import { type AssistantAttachment, useAssistantStore } from "@/assistant/store";
import { formatWhole } from "@/autopilot/format";
import { splitPrompt } from "@/assistant/promptMaterial";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";

export function useComposerAttachments(c: PanelCtx) {
  const { activeAttachmentRunRef, attachmentAbortRef, attachmentRunRef, composerRef, draft, ensureSession, fileInputRef, setBusy, setDraft, setOpen, t, toast, updateCurrentSession } = c;


  function handleDragOver(event: React.DragEvent<HTMLDivElement>) {
    if (event.dataTransfer.types.includes("Files")) event.preventDefault();
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    void attachFiles(event.dataTransfer.files);
  }

  async function attachFiles(files: FileList | null) {
    if (!files?.length) return;
    const session = ensureSession();
    attachmentAbortRef.current?.abort(new DOMException("Attachment extraction replaced.", "AbortError"));
    const controller = new AbortController();
    attachmentAbortRef.current = controller;
    const runId = ++attachmentRunRef.current;
    activeAttachmentRunRef.current = runId;
    setBusy(true);
    try {
      const parsed: AssistantAttachment[] = await parseAttachments(Array.from(files), session.attachments, controller.signal);
      if (activeAttachmentRunRef.current !== runId) return;
      useAssistantStore.getState().updateSession(session.id, (current) => ({
        ...current,
        updatedAt: new Date().toISOString(),
        attachments: [...current.attachments, ...parsed],
      }));
      if (!session.messages.length) setOpen(true);
    } catch (err) {
      if (activeAttachmentRunRef.current === runId) {
        toast({ title: t("assistant.toastAttachFailed"), description: String(err), variant: "destructive" });
      }
    } finally {
      if (activeAttachmentRunRef.current === runId) {
        attachmentAbortRef.current = null;
        activeAttachmentRunRef.current = null;
        setBusy(false);
      }
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  /**
   * «Use this text as material»: what the box holds becomes material set apart (a text attachment marked `material`, read as data and never cut by the limits of the files), and the
   * box keeps only the words that ask (the instruction `splitPrompt` finds, else nothing), so that the request is a line the author can read and change.
   */
  function takeDraftAsMaterial() {
    const { instruction, material } = splitPrompt(draft);
    const text = (material || draft).trim();
    if (!text) return;
    const session = ensureSession();
    if (session.attachments.length >= ATTACHMENT_LIMITS.count) {
      toast({ title: t("assistant.toastAttachFailed"), description: t("pageCopilot.material.full", { count: ATTACHMENT_LIMITS.count }), variant: "destructive" });
      return;
    }
    const attachment: AssistantAttachment = {
      id: crypto.randomUUID(),
      name: t("pageCopilot.material.name", { characters: formatWhole(text.length) }),
      mimeType: "text/plain",
      kind: "text",
      sizeBytes: new TextEncoder().encode(text).length,
      textContent: text,
      estimatedTokens: Math.ceil(text.length / 4),
      material: true,
    };
    useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, updatedAt: new Date().toISOString(), attachments: [...current.attachments, attachment] }));
    setDraft(material ? instruction : "");
    composerRef.current?.focus();
  }

  function removeAttachment(id: string) {
    updateCurrentSession((current) => ({
      ...current,
      updatedAt: new Date().toISOString(),
      attachments: current.attachments.filter((attachment) => attachment.id !== id),
    }));
  }

  function appendDraftText(text: string) {
    setDraft((current) => current ? current + " " + text : text);
  }
  Object.assign(c, { handleDragOver, handleDrop, attachFiles, takeDraftAsMaterial, removeAttachment, appendDraftText });
}
