import { AssistantArchiveProvenance } from "@/components/assistant/AssistantArchiveProvenance";
import { AutopilotAssistantTab } from "@/components/autopilot/AutopilotAssistantTab";
import { Badge } from "@/components/ui/badge";
import { Bot, ChevronDown, Download, FileText, Ghost, History, Loader2, LocateFixed, MessageSquarePlus, Mic, Paperclip, Plane, Send, Sparkles, Square, Volume2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ContextRing, SlashMenu } from "@/components/assistant/context/ContextRing";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { HEADER_BUTTON, ScopeHeader } from "@/components/assistant/scope/ScopeHeader";
import { MATERIAL_CHARS } from "@/assistant/promptMaterial";
import { ModeToggle } from "@/components/assistant/scope/ModeToggle";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Suspense } from "react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { formatWhole } from "@/autopilot/format";
import { hasAssistantSessionArchiveContent } from "@/assistant/chatArtifacts";
import { isCopilotToolIdEnabled } from "@/assistant/tools/registry";
import { quickActionToolId } from "@/assistant/toolPolicy";
import { useAssistantStore } from "@/assistant/store";
import { withNextUncompacted } from "@/assistant/contextCompaction";
import { ATTACHMENT_TARGETS } from "./shared";
import { ArchivedMessages, BrainstormIdentity, TooLargeNotice } from "./lazyParts";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";

export function PanelView({ c }: { c: PanelCtx }) {
  const { activeTab, archivedMessages, attachFiles, attachmentTarget, autoSend, autosaveStatus, availableCount, bookEntryOf, bookId, brainstorming, busy, canCompactNow, chatContext, closeAssistant, compactContext, composerRef, contextActions, contextFiles, contextLabel, contextSummary, currentSession, draft, exportCurrentChat, fileInputRef, fullScreen, handleImportAttachments, historyView, listening, messagesView, newChat, planningMode, readLastAssistantReply, removeAttachment, requireCopilotToolEnabled, retryStoppedAutosave, runSlashCommand, saveCurrentChatAsNote, scope, sendPrompt, setActiveTab, setAttachmentTarget, setAutoSend, setDraft, setFullScreen, setTooLarge, settings, slashMenu, speechController, startSpeechToText, stopReading, structures, switchMode, t, takeDraftAsMaterial, toggleVoiceMode, tooLarge, voiceMode, workingOn, workingOnId } = c;
  return (
    <div className={brainstorming ? "brainstorm-accent flex h-full min-h-0 flex-col bg-card" : "flex h-full min-h-0 flex-col bg-card"} data-assistant-mode={brainstorming ? "brainstorming" : "copilot"}>
      <ScopeHeader
        scope={scope}
        contextLabel={contextLabel}
        hasBook={Boolean(bookId)}
        identity={brainstorming ? <Suspense fallback={<span className="h-8 w-8" />}><BrainstormIdentity book={structures[brainstorming.bookId]?.title ?? bookEntryOf(brainstorming.bookId)?.name ?? ""} /></Suspense> : undefined}
        actions={brainstorming
          ? null
          : <Button variant={voiceMode ? "default" : "ghost"} size="icon" className={HEADER_BUTTON} title={t("assistant.liveVoice")} aria-label={t("assistant.liveVoice")} onClick={toggleVoiceMode}><Ghost className="h-4 w-4" /></Button>}
        fullScreen={fullScreen}
        onToggleFullScreen={() => setFullScreen((value) => !value)}
        onClose={closeAssistant}
        onTry={(prompt) => { setDraft(prompt); composerRef.current?.focus(); }}
        onShowAll={() => void sendPrompt(t("copilotScopes.info.showAllPrompt"))}
      />
      {scope.mode === "brainstorm" && bookEntryOf(bookId ?? "") ? <ModeToggle mode={planningMode} onChange={(next) => void switchMode(next)} /> : null}

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as "chat" | "history" | "autopilot")} className="flex min-h-0 flex-1 flex-col">
        <div className="border-b px-3 py-2">
          <TabsList className={brainstorming ? "grid w-full grid-cols-2" : "grid w-full grid-cols-3"}>
            <TabsTrigger value="chat"><Bot className="mr-1.5 h-3.5 w-3.5" />{t("assistant.tabChat")}</TabsTrigger>
            <TabsTrigger value="history"><History className="mr-1.5 h-3.5 w-3.5" />{t("assistant.tabHistory")}</TabsTrigger>
            {!brainstorming && <TabsTrigger value="autopilot"><Plane className="mr-1.5 h-3.5 w-3.5" />{t("autopilot.title")}</TabsTrigger>}
          </TabsList>
        </div>

        {activeTab === "history" ? (
          <ScrollArea className="min-h-0 flex-1 px-3 py-3">{historyView}</ScrollArea>
        ) : activeTab === "autopilot" && !brainstorming ? (
          <ScrollArea className="min-h-0 flex-1 px-3 py-3"><AutopilotAssistantTab onNavigate={closeAssistant} /></ScrollArea>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
              {!brainstorming && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="h-8 gap-1">
                    <Sparkles className="h-4 w-4" />{t("assistant.quickActions")}<ChevronDown className="h-3.5 w-3.5 opacity-70" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-64">
                  <DropdownMenuLabel className="text-xs">{contextLabel}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {contextActions.map((action) => {
                    const Icon = action.icon;
                    const enabled = isCopilotToolIdEnabled(settings, quickActionToolId(action.id) ?? "");
                    return (
                      <DropdownMenuItem key={action.id} disabled={action.disabled || !enabled} onSelect={() => {
                        if (requireCopilotToolEnabled(quickActionToolId(action.id))) action.run();
                      }}>
                        <Icon className="mr-2 h-4 w-4" />{t(action.labelKey)}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
              )}
              <Button type="button" variant="outline" size="sm" className="h-8 gap-1" title={t("assistant.newChat")} onClick={() => void newChat()}>
                <MessageSquarePlus className="h-4 w-4" /><span className="hidden sm:inline">{t("assistant.newChat")}</span>
              </Button>
              <Button type="button" variant="outline" size="sm" className="h-8 gap-1" aria-label={speechController ? t("assistant.stopReading") : t("assistant.read")} onClick={speechController ? stopReading : () => void readLastAssistantReply()}>
                {speechController ? <Square className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                <span className="hidden sm:inline">{speechController ? t("assistant.stopReading") : t("assistant.read")}</span>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="h-8 gap-1" disabled={!currentSession?.messages.length || busy}>
                    <FileText className="h-4 w-4" />{t("assistant.chatActions")}<ChevronDown className="h-3.5 w-3.5 opacity-70" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  <DropdownMenuLabel className="text-xs">{currentSession?.title ?? t("assistant.title")}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {!brainstorming && (
                    <>
                      <DropdownMenuItem onSelect={() => void saveCurrentChatAsNote({ mode: "full" })}>{t("assistant.saveFullChatToNote")}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void saveCurrentChatAsNote({ mode: "full", deleteAfter: true })}>{t("assistant.saveFullChatToNoteAndDelete")}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void saveCurrentChatAsNote({ mode: "reply-summary" })}>{t("assistant.saveReplySummaryToNote")}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void saveCurrentChatAsNote({ mode: "reply-summary", deleteAfter: true })}>{t("assistant.saveReplySummaryToNoteAndDelete")}</DropdownMenuItem>
                      <DropdownMenuSeparator />
                    </>
                  )}
                  <DropdownMenuItem onSelect={() => void exportCurrentChat({ format: "markdown", destination: "download" })}><Download className="mr-2 h-4 w-4" />{t("assistant.downloadChatMarkdown")}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void exportCurrentChat({ format: "pdf", destination: "download" })}><Download className="mr-2 h-4 w-4" />{t("assistant.downloadChatPdf")}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void exportCurrentChat({ format: "json", destination: "download" })}><Download className="mr-2 h-4 w-4" />{t("assistant.downloadChatJson")}</DropdownMenuItem>
                  {!brainstorming && (
                    <>
                      <DropdownMenuItem onSelect={() => void exportCurrentChat({ format: "markdown", destination: "drive" })}><FileText className="mr-2 h-4 w-4" />{t("assistant.saveChatMarkdownToDrive")}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void exportCurrentChat({ format: "pdf", destination: "drive" })}><FileText className="mr-2 h-4 w-4" />{t("assistant.saveChatPdfToDrive")}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void exportCurrentChat({ format: "json", destination: "drive" })}><FileText className="mr-2 h-4 w-4" />{t("assistant.saveChatJsonToDrive")}</DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
              {!brainstorming && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="ml-auto h-8 max-w-full shrink-0 text-xs text-muted-foreground">{t("assistant.contextInspector")}</Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-72">
                  <DropdownMenuLabel className="text-xs">{contextSummary || t("assistant.contextFollows")}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <div className="max-h-60 space-y-1 overflow-auto px-2 py-1 text-xs text-muted-foreground">
                    <p>{t("assistant.filesInManifestCount", { count: availableCount })}</p>
                    <p className="font-medium text-foreground">{t("assistant.loadedNow")}</p>
                    {contextFiles.length ? contextFiles.map((path) => <div key={path} className="truncate font-mono">{path}</div>) : <div>{t("assistant.none")}</div>}
                  </div>
                </DropdownMenuContent>
              </DropdownMenu>
              )}
            </div>

            {currentSession?.attachments.length ? (
              <div className="flex flex-wrap gap-2 border-b px-3 py-2">
                {currentSession.attachments.map((attachment) => (
                  <Badge key={attachment.id} variant="secondary" className="gap-1 pr-1" data-attachment-material={attachment.material ? "" : undefined}>
                    {attachment.material && <FileText className="h-3 w-3 shrink-0" aria-label={t("pageCopilot.material.chip")} />}
                    {attachment.name}{attachment.truncated ? " (truncated)" : ""}
                    <button type="button" onClick={() => removeAttachment(attachment.id)} aria-label={t("assistant.removeAttachment", { name: attachment.name })} className="rounded p-0.5 hover:bg-black/10"><X className="h-3 w-3" /></button>
                  </Badge>
                ))}
              </div>
            ) : null}

            <ScrollArea className="min-h-0 flex-1 px-3 py-4">
              {autosaveStatus && autosaveStatus.sessionId === currentSession?.id && <div role="status" className="mb-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-100"><p className="font-medium">{autosaveStatus.kind === "retrying" ? t("assistant.autosaveRetrying", { attempt: autosaveStatus.attempt }) : t("assistant.autosaveStopped")}</p><p className="mt-1 break-words opacity-80">{autosaveStatus.message}</p>{autosaveStatus.kind === "stopped" && autosaveStatus.retryable && <Button type="button" variant="outline" size="sm" className="mt-2" onClick={retryStoppedAutosave}>{t("assistant.autosaveRetry")}</Button>}</div>}
              {currentSession && (hasAssistantSessionArchiveContent(currentSession) || archivedMessages.length > 0) && <div className="mb-3 rounded-xl border bg-muted/30 p-3 text-xs text-muted-foreground whitespace-pre-wrap"><p className="mb-1 font-medium text-foreground">{t("assistant.compactionSummary", { count: currentSession.archive?.messageCount ?? currentSession.compactedMessageCount })}</p>{currentSession.compactSummary}<AssistantArchiveProvenance session={currentSession} />{currentSession.archive?.attachments.map((attachment) => <div key={attachment.id} className="mt-1 font-mono">{attachment.name}</div>)}{archivedMessages.length > 0 && <Suspense fallback={null}><ArchivedMessages messages={archivedMessages} /></Suspense>}</div>}
              {messagesView}
            </ScrollArea>

            <input ref={fileInputRef} type="file" multiple className="hidden" onChange={(event) => void attachFiles(event.target.files)} accept=".pdf,.docx,.md,.markdown,.txt,image/png,image/jpeg,.jpg,.jpeg" />
            <div className="border-t p-3">
              <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void sendPrompt(draft); }}>
                {workingOn && !brainstorming && (
                  <p data-copilot-scope={workingOn.id} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <LocateFixed className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                    <span className="min-w-0 truncate font-medium text-foreground">{t("pageCopilot.workingOn", { page: workingOn.label })}</span>
                    {/* What the composer is described by: the page, and what it means, in one sentence (a hidden element a description may still name). */}
                    <span id={workingOnId} hidden>{`${t("pageCopilot.workingOn", { page: workingOn.label })}. ${t("pageCopilot.workingOnHint")}`}</span>
                  </p>
                )}
                {tooLarge && (
                  <Suspense fallback={null}>
                    <TooLargeNotice
                      notice={tooLarge}
                      onCompact={() => { setTooLarge(null); void compactContext("manual"); }}
                      onKeepCompacted={() => { setTooLarge(null); if (currentSession) useAssistantStore.getState().updateSession(currentSession.id, (current) => withNextUncompacted(current, false)); composerRef.current?.focus(); }}
                      onMaterial={() => { setTooLarge(null); takeDraftAsMaterial(); }}
                      onShorten={() => { setTooLarge(null); const field = composerRef.current; field?.focus(); field?.setSelectionRange(field.value.length, field.value.length); }}
                      onDismiss={() => { setTooLarge(null); composerRef.current?.focus(); }}
                    />
                  </Suspense>
                )}
                <div className="relative">
                <SlashMenu menu={slashMenu} onRun={(command) => void runSlashCommand(command)} />
                <Textarea
                  ref={composerRef}
                  aria-describedby={!brainstorming && workingOn ? workingOnId : undefined}
                  {...slashMenu.fieldProps}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (slashMenu.onKeyDown(event)) return;
                    if (event.key === "Enter" && event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      void sendPrompt(draft);
                    }
                  }}
                  placeholder={brainstorming ? t("brainstorm.placeholder") : t("assistant.placeholder")}
                  className="min-h-[76px] resize-none"
                />
                </div>
                {draft.trim().length > MATERIAL_CHARS && (
                  <div data-material-offer className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <Button type="button" size="sm" variant="outline" className="h-8" onClick={takeDraftAsMaterial} disabled={busy}>
                      <FileText className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />{t("pageCopilot.material.use")}
                    </Button>
                    <span className="min-w-0">{t("pageCopilot.material.hint", { characters: formatWhole(draft.trim().length) })}</span>
                  </div>
                )}
                <div className="relative flex items-center gap-1.5">
                  {!brainstorming && <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" title={t("assistant.attachFiles")} onClick={() => fileInputRef.current?.click()}><Paperclip className="h-4 w-4" /></Button>}
                  <Button type="button" variant={listening ? "default" : "ghost"} size="icon" className="h-9 w-9 shrink-0" title={listening ? t("assistant.stopMic") : t("assistant.microphone")} onClick={() => void startSpeechToText()} disabled={busy || voiceMode}>
                    {listening ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  </Button>
                  {!brainstorming && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" title={t("assistant.more")}><ChevronDown className="h-4 w-4" /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-64">
                      <DropdownMenuLabel className="text-xs">{t("assistant.importAttachments")}</DropdownMenuLabel>
                      {ATTACHMENT_TARGETS.map((target) => (
                        <DropdownMenuItem key={target.value} onSelect={() => setAttachmentTarget(target.value)}>
                          <span className={attachmentTarget === target.value ? "font-medium text-foreground" : ""}>{t(target.labelKey)}</span>
                        </DropdownMenuItem>
                      ))}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem disabled={busy || !(currentSession?.attachments.length)} onSelect={() => void handleImportAttachments()}>
                        <Paperclip className="mr-2 h-4 w-4" />{t("assistant.importSelected", { target: t(ATTACHMENT_TARGETS.find((entry) => entry.value === attachmentTarget)?.labelKey ?? "assistant.importParagraph") })}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setAutoSend((value) => !value)}>
                        <Mic className="mr-2 h-4 w-4" />{autoSend ? t("assistant.autoSendOn") : t("assistant.autoSendOff")}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  )}
                  <div className="ml-auto flex min-w-0 items-center gap-1.5">
                    <ContextRing context={chatContext} canCompact={canCompactNow} onCompact={() => void compactContext("manual")} currency={settings.costCurrency || "USD"} />
                    {draft.trim() && <Button type="button" variant="ghost" size="sm" className="h-9" onClick={() => setDraft("")}>{t("assistant.clear")}</Button>}
                    <Button type="submit" size="sm" className="h-9" aria-label={t("assistant.send")} disabled={!draft.trim() || busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}<span className="ml-1.5 hidden sm:inline">{t("assistant.send")}</span></Button>
                  </div>
                </div>
              </form>
            </div>
          </>
        )}
      </Tabs>
    </div>
  );
}
