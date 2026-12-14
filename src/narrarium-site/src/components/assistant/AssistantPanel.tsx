import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { ensureBuiltinCopilotToolsRegistered } from "@/assistant/tools/builtinTools";
import { hasOpenFloatingLayer } from "@/lib/floatingLayer";
import type { PanelCtx } from "./panel/ctx";
import { usePanelCore } from "./panel/usePanelCore";
import { usePanelLifecycle } from "./panel/usePanelLifecycle";
import { usePanelContext } from "./panel/usePanelContext";
import { useChatPersistence } from "./panel/useChatPersistence";
import { useChatMaintenance } from "./panel/useChatMaintenance";
import { usePanelOperations } from "./panel/usePanelOperations";
import { useComposerAttachments } from "./panel/useComposerAttachments";
import { useSpeechToText } from "./panel/useSpeechToText";
import { useReadAloud } from "./panel/useReadAloud";
import { useChatExport } from "./panel/useChatExport";
import { useVoiceMode } from "./panel/useVoiceMode";
import { usePanelVoice } from "./panel/usePanelVoice";
import { useVoiceInput } from "./panel/useVoiceInput";
import { useVoiceQueue } from "./panel/useVoiceQueue";
import { useContextCompaction } from "./panel/useContextCompaction";
import { useTurnRunner } from "./panel/useTurnRunner";
import { useBrainstormTurn } from "./panel/useBrainstormTurn";
import { useLiveVoiceTools } from "./panel/useLiveVoiceTools";
import { useSessionHistory } from "./panel/useSessionHistory";
import { useApplyFlow } from "./panel/useApplyFlow";
import { useApplyActions } from "./panel/useApplyActions";
import { useBranchDiff } from "./panel/useBranchDiff";
import { useQuickActions } from "./panel/useQuickActions";
import { SyncPanel } from "./panel/SyncPanel";
import { useContextMarkers } from "./panel/useContextMarkers";
import { MessageList } from "./panel/MessageList";
import { HistoryList } from "./panel/HistoryList";
import { PanelView } from "./panel/PanelView";
import { LiveVoicePanel } from "./panel/LiveVoicePanel";
import "@/i18n/outlineCopilot";
import "@/i18n/pageCopilot";
import "@/i18n/copilotScopes";
import "@/i18n/copilotApply";
import "@/i18n/bibleStudio";
import "@/i18n/localFirst";
import "@/i18n/googleAccess";
import "@/i18n/assistant";

ensureBuiltinCopilotToolsRegistered();

export { diffRevertRevisionsMatch, speechRecognitionResultDelta } from "./panel/shared";

export function AssistantPanel() {
  const c = {} as PanelCtx;
  usePanelCore(c);
  usePanelVoice(c);
  useVoiceQueue(c);
  useVoiceInput(c);
  usePanelLifecycle(c);
  usePanelContext(c);
  useChatPersistence(c);
  useChatMaintenance(c);
  usePanelOperations(c);
  useComposerAttachments(c);
  useSpeechToText(c);
  useReadAloud(c);
  useChatExport(c);
  useVoiceMode(c);
  useContextCompaction(c);
  useTurnRunner(c);
  useBrainstormTurn(c);
  useLiveVoiceTools(c);
  useSessionHistory(c);
  useApplyFlow(c);
  useApplyActions(c);
  useBranchDiff(c);
  useQuickActions(c);
  c.syncPanel = <SyncPanel c={c} />;
  useContextMarkers(c);
  c.messagesView = <MessageList c={c} />;
  c.historyView = <HistoryList c={c} />;
  c.panel = <PanelView c={c} />;
  c.liveVoicePanel = <LiveVoicePanel c={c} />;
  const { brainstorming, busy, closeAssistant, confirmDiffFileRevert, fullScreen, isMobile, liveVoicePanel, open, panel, pendingDiffRevert, requestStatus, setOpen, setPendingDiffRevert, setSyncOpen, syncOpen, syncPanel, t, voiceMode } = c;


  return (
    <>
      <Dialog open={syncOpen} onOpenChange={setSyncOpen}><DialogContent hideCloseButton className="left-1/2 top-1/2 h-[90dvh] max-h-[90dvh] w-[96vw] max-w-none -translate-x-1/2 -translate-y-1/2 p-0 sm:w-[920px]"><DialogTitle className="sr-only">{t("assistant.syncTitle")}</DialogTitle><DialogDescription className="sr-only">{t("assistant.syncSubtitle")}</DialogDescription>{syncPanel}</DialogContent></Dialog>
      <Dialog open={Boolean(pendingDiffRevert)} onOpenChange={(next) => { if (!next && !busy) setPendingDiffRevert(null); }}><DialogContent><DialogTitle>{t("assistant.revertConfirmTitle")}</DialogTitle><DialogDescription>{t("assistant.revertConfirmDescription")}</DialogDescription>{pendingDiffRevert && <div className="space-y-2 text-sm"><p className="break-all font-mono font-medium">{pendingDiffRevert.file.filename}</p><p>{t("assistant.revertSource", { branch: pendingDiffRevert.sourceBranch })}</p><p>{t("assistant.revertDestination", { branch: pendingDiffRevert.destinationBranch })}</p><div className="flex justify-end gap-2 pt-3"><Button variant="outline" onClick={() => setPendingDiffRevert(null)} disabled={busy}>{t("assistant.cancel")}</Button><Button variant="destructive" onClick={() => void confirmDiffFileRevert()} disabled={busy}>{t("assistant.confirmRevert")}</Button></div></div>}</DialogContent></Dialog>
      <Dialog open={open} onOpenChange={(next) => { if (!next) closeAssistant(); else setOpen(true); }}><DialogContent hideCloseButton bare onPointerDownOutside={(event) => event.preventDefault()} onInteractOutside={(event) => event.preventDefault()} onEscapeKeyDown={(event) => { event.preventDefault(); if (!hasOpenFloatingLayer()) closeAssistant(); }} className={voiceMode || fullScreen || isMobile ? "left-1/2 top-1/2 h-[96dvh] max-h-[96dvh] w-[98vw] max-w-none -translate-x-1/2 -translate-y-1/2 overflow-hidden" : "bottom-6 right-6 h-[80dvh] max-h-[calc(100dvh-3rem)] w-[420px] max-w-[calc(100vw-3rem)] overflow-hidden"}><DialogTitle className="sr-only">{voiceMode ? t("assistant.liveVoice") : brainstorming ? t("copilotScopes.mode.brainstorm") : t("assistant.title")}</DialogTitle><DialogDescription className="sr-only">{voiceMode ? t("assistant.voiceDialogDescription") : brainstorming ? t("brainstorm.dialogDescription") : t("assistant.copilotDialogDescription")}</DialogDescription><div role="status" aria-live="polite" aria-atomic="true" className="sr-only">{requestStatus}</div>{voiceMode ? liveVoicePanel : panel}</DialogContent></Dialog>
    </>
  );
}
