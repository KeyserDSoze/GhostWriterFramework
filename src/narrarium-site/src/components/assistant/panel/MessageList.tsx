import { Badge } from "@/components/ui/badge";
import { BookOpen, Copy, GitBranch, Loader2, Play, Sparkles, Square, Trash2, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EnvironmentActionCard } from "@/components/assistant/EnvironmentActionCard";
import { FileDiff } from "@/components/diff/DiffView";
import { Fragment, Suspense } from "react";
import { FrozenProposalNotice } from "@/components/frozen/FrozenProposalNotice";
import { Link } from "react-router-dom";
import { ScopeEmpty } from "@/components/assistant/scope/ScopeEmpty";
import { isOutlineProposal, isWholeProposal } from "@/assistant/actionValidation";
import { renderAssistantMarkdownHtml } from "@/assistant/chatArtifacts";
import { useAssistantStore } from "@/assistant/store";
import { ApplyConflict, ApplyHold, BrainstormCapture, BrainstormEmpty, BrainstormProposal, PageChangesReview, SagaActionCard, SettingsActionCard } from "./lazyParts";
import { QueuedVoiceMessages, StopRequestButton } from "./VoiceRequestParts";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";
import "@/i18n/voice";

export function MessageList({ c }: { c: PanelCtx }) {
  const { applyBranchSwitch, applyRewrite, applySelectedFileUpdates, bookEntryOf, brainstorming, branch, busy, cancelEnvironmentAction, composerRef, confirmCreateFromResearch, confirmCreatePullRequest, confirmDeleteAction, confirmEnvironmentAction, confirmFeedbackRewriteCancellation, copyAssistantMessage, currentSession, diffMode, executeNavigationAction, includeOptionalUpdates, isAssistantActionEnabled, keepMineOf, loadingDiffPath, markersAfter, messagesEndRef, orphanMarkers, previousContents, raiseRoutingLimitAndSend, readText, renderMarker, replayReadAloud, restoreRoutingLimit, retryNotice, routingLimitValue, runningEnvironmentAction, scope, sendPrompt, setDraft, settings, t, toggleDiff, undoFileUpdates } = c;
  return (
    <div className="space-y-4" role="log" aria-live="polite" aria-relevant="additions" aria-busy={busy} aria-label={t("assistant.chatLog")}>
      {!busy && currentSession?.messages.length ? <span className="sr-only" key={`message-announcement-${currentSession.messages[currentSession.messages.length - 1]?.id}`}>{currentSession.messages[currentSession.messages.length - 1]?.text}</span> : null}
      {currentSession?.messages.length ? null : brainstorming ? <Suspense fallback={null}><BrainstormEmpty onPick={(prompt) => { setDraft(prompt); composerRef.current?.focus(); }} /></Suspense> : (
        <ScopeEmpty scope={scope} onPick={(prompt) => { setDraft(prompt); composerRef.current?.focus(); }} onAsk={(prompt) => void sendPrompt(prompt)} />
      )}
      {orphanMarkers.map(renderMarker)}
      {(currentSession?.messages ?? []).map((message, index) => (
        <Fragment key={message.id}>
        <div className={message.role === "user" ? "flex justify-end" : "group flex justify-start"}>
          <div className={message.role === "user" ? "max-w-[85%]" : "w-full max-w-[92%]"}>
            {message.role === "user" ? (
              <div className="rounded-2xl rounded-br-sm bg-primary px-4 py-2.5 text-sm leading-6 text-primary-foreground shadow-sm whitespace-pre-wrap">{message.text}</div>
            ) : message.role === "system" ? (
              // A note of the chat itself (what `/context` printed…): it stays in the chat and is never sent to the model.
              <div data-local-note="" className="rounded-xl border border-dashed bg-muted/30 px-3 py-2">
                <p className="mb-1 text-xs font-medium text-muted-foreground">{t("pageCopilot.context.localNote")}</p>
                <div className="doc-prose max-w-none text-xs leading-6" dangerouslySetInnerHTML={{ __html: renderAssistantMarkdownHtml(message.text) }} />
              </div>
            ) : (
              // The placeholder of a request stopped before any text arrived has no text: only its marker is shown.
              message.text.trim() || !message.interrupted ? (
                <div className={brainstorming ? "rounded-2xl rounded-bl-sm border border-primary/50 bg-background px-4 py-3 shadow-sm" : "rounded-2xl rounded-bl-sm border bg-background px-4 py-3 shadow-sm"}>
                  <div className="doc-prose max-w-none text-sm leading-7" dangerouslySetInnerHTML={{ __html: renderAssistantMarkdownHtml(message.text) }} />
                </div>
              ) : null
            )}
            {message.role === "assistant" && message.interrupted && <p data-testid="interrupted-chip" aria-label={message.text.trim() ? t("voice.interruptedLabel") : t("voice.interruptedEmptyLabel")} className="mt-1 inline-block rounded-full border border-layer px-2 py-0.5 text-xs text-muted-foreground">{t("voice.interruptedChip")}</p>}
            {message.role === "assistant" && message.audioStopped && !message.interrupted && <p data-testid="audio-stopped-chip" aria-label={t("voice.audioStoppedLabel")} className="mt-1 inline-block rounded-full border border-layer px-2 py-0.5 text-xs text-muted-foreground">{t("voice.audioStoppedChip")}</p>}
            {message.role === "assistant" && message.text.trim() && (
              <div className="mt-1 flex items-center gap-1 opacity-100 motion-safe:transition-opacity md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button type="button" variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs text-muted-foreground">
                      <Copy className="h-3.5 w-3.5" />{t("assistant.copyMessage")}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <DropdownMenuItem onSelect={() => void copyAssistantMessage(message.text, "markdown")}>{t("assistant.copyMarkdown")}</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => void copyAssistantMessage(message.text, "formatted")}>{t("assistant.copyFormatted")}</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <Button type="button" variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs text-muted-foreground" onClick={() => void readText(message.text)}>
                  <Volume2 className="h-3.5 w-3.5" />{t("assistant.listenMessage")}
                </Button>
              </div>
            )}
            {message.action?.kind === "switch-book-branch" && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{t("assistant.branchActionReady")}</Badge>
                <Button size="sm" onClick={() => void applyBranchSwitch(index)} disabled={busy || !isAssistantActionEnabled(message.action)}><GitBranch className="mr-1 h-4 w-4" />{t("assistant.applyBranch")}</Button>
              </div>
            )}
            {(message.action?.kind === "apply-file-updates" || message.action?.kind === "undo-file-updates") && brainstorming && (
              <Suspense fallback={null}>
                <BrainstormProposal action={message.action} book={bookEntryOf(message.action.bookId)} branch={branch} busy={busy} enabled={isAssistantActionEnabled(message.action)} onApply={() => void applySelectedFileUpdates(index)} onUndo={() => void undoFileUpdates(index)} onIncludeOptional={() => includeOptionalUpdates(message)} />
              </Suspense>
            )}
            {(message.action?.kind === "apply-file-updates" || message.action?.kind === "undo-file-updates") && message.action.review && !brainstorming && (
              <Suspense fallback={null}>
                <PageChangesReview
                  action={message.action as Parameters<typeof PageChangesReview>[0]["action"]}
                  busy={busy}
                  enabled={isAssistantActionEnabled(message.action)}
                  onApply={() => void applySelectedFileUpdates(index)}
                  onUndo={() => void undoFileUpdates(index)}
                  onDiscard={() => {
                    useAssistantStore.getState().updateMessage(message.id, { action: undefined, text: `${message.text}\n\n${t("pageCopilot.review.discarded")}` });
                    composerRef.current?.focus();
                  }}
                  onIncludeOptional={() => includeOptionalUpdates(message)}
                />
              </Suspense>
            )}
            {message.action?.kind === "apply-file-updates" && !message.action.review && !brainstorming && (
              <div className="mt-2 rounded-xl border bg-muted/30 p-3 text-xs">
                <p className="mb-2 font-medium">{t("assistant.proposedChanges")}</p>
                <div className="space-y-2">
                  {message.action.updates.map((update) => {
                    const diffKey = `${message.id}::${update.path}`;
                    const showDiff = diffMode[diffKey];
                    return (
                      <details key={update.path} className="rounded border bg-background p-2">
                        <summary className="cursor-pointer font-mono">{update.path} · {update.status ?? "pending"}{update.content === null ? ` · ${t("outline.copilot.deleted")}` : ""}</summary>
                        {update.reason && <p className="mt-2 text-muted-foreground">{update.reason}</p>}
                        <div className="mt-2 flex flex-wrap gap-2">
                          <Button size="sm" variant="outline" onClick={() => void toggleDiff(message.id, update)} disabled={loadingDiffPath === diffKey}>
                            {loadingDiffPath === diffKey ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                            {showDiff ? t("assistant.hideDiff") : t("assistant.showDiff")}
                          </Button>
                          {!isWholeProposal(message.action!) && <Button size="sm" variant="outline" onClick={() => void applySelectedFileUpdates(index, [update.path])} disabled={busy || update.status === "applied" || !isAssistantActionEnabled(message.action!)}>{t("assistant.applyThisFile")}</Button>}
                        </div>
                        {showDiff ? (
                          <FileDiff previous={previousContents[diffKey] ?? ""} next={update.content ?? ""} className="mt-2 max-h-64" />
                        ) : update.content === null ? (
                          <p className="mt-2 text-xs text-muted-foreground">{t("outline.copilot.deletes")}</p>
                        ) : (
                          <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap text-xs">{update.content}</pre>
                        )}
                      </details>
                    );
                  })}
                </div>
                <FrozenProposalNotice book={bookEntryOf(message.action.bookId)} branch={message.action.branch ?? branch} files={message.action.updates} />
                {isOutlineProposal(message.action) && <p className="mt-2 text-muted-foreground">{t("outline.copilot.applyTogether")}</p>}
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => void applySelectedFileUpdates(index)} disabled={busy || !message.action.updates.some((update) => update.status !== "applied") || !isAssistantActionEnabled(message.action)}>{t("assistant.applyAllFiles")}</Button>
                  {message.action.updates.some((update) => update.status === "applied") && <Button size="sm" variant="outline" onClick={() => void undoFileUpdates(index)} disabled={busy}>{t("assistant.undoChanges")}</Button>}
                </div>
              </div>
            )}
            {message.action?.kind === "apply-file-updates" && message.action.updates.some((update) => update.conflict) && (
              <Suspense fallback={null}>
                <ApplyConflict
                  updates={message.action.updates.filter((update) => update.conflict)}
                  busy={busy}
                  onKeepMine={(path) => keepMineOf(index, path)}
                  onUseProposal={(path) => void applySelectedFileUpdates(index, [path], { useProposal: [path] })}
                />
              </Suspense>
            )}
            {message.action?.kind === "apply-file-updates" && message.action.held && message.action.held.length > 0 && (
              <Suspense fallback={null}>
                <ApplyHold
                  conflicts={message.action.held}
                  busy={busy}
                  language={settings.ui.language}
                  onApply={() => void applySelectedFileUpdates(index, message.action?.kind === "apply-file-updates" ? message.action.heldPaths : undefined, { confirmLocked: true })}
                  onLeave={() => useAssistantStore.getState().updateMessage(message.id, { action: { ...message.action!, held: undefined, heldPaths: undefined } as typeof message.action, text: `${message.text}\n\n${t("bibleStudio.hold.left")}` })}
                />
              </Suspense>
            )}
            {message.action?.kind === "undo-file-updates" && !message.action.review && !brainstorming && <div className="mt-2 flex flex-wrap items-center gap-2"><Badge variant="secondary">{t("assistant.changesApplied")}</Badge><Button size="sm" variant="outline" className="min-h-11 min-w-11" aria-label={t("assistant.undoChangesFor", { files: message.action.updates.filter((update) => update.status === "applied").map((update) => update.path).join(", ") })} onClick={() => void undoFileUpdates(index)} disabled={busy || !isAssistantActionEnabled(message.action)}>{t("assistant.undoChanges")}</Button></div>}
            {message.action?.kind === "apply-paragraph-rewrite" && (
              <>
                <div className="mt-2 flex flex-wrap items-center gap-2"><Badge variant="secondary">{t("assistant.rewriteReady")}</Badge><Button size="sm" onClick={() => void applyRewrite(index)} disabled={busy || !isAssistantActionEnabled(message.action)}>{t("assistant.applyToParagraph")}</Button><Button asChild size="sm" variant="outline"><Link to={`/app/books/${message.action.bookId}/chapters/${message.action.chapterSlug}`}>{t("assistant.openChapter")}</Link></Button></div>
                <FrozenProposalNotice book={bookEntryOf(message.action.bookId)} branch={message.action.branch ?? branch} files={[{ path: message.action.paragraphPath, body: message.action.proposedBody }]} />
              </>
            )}
            {message.action?.kind === "raise-routing-limit" && (
              <div className="mt-2 flex flex-wrap items-center gap-2" data-routing-limit={message.action.key}>
                {message.action.raised ? (
                  <Button size="sm" variant="outline" onClick={() => restoreRoutingLimit(message)} disabled={busy}>{t("autopilot.failure.routingLimit.restore", { value: routingLimitValue(message.action.key, message.action.from) })}</Button>
                ) : (
                  <>
                    <Button size="sm" onClick={() => raiseRoutingLimitAndSend(message)} disabled={busy}>{t("autopilot.failure.routingLimit.raiseAndSend", { value: routingLimitValue(message.action.key, message.action.to) })}</Button>
                    <Button asChild size="sm" variant="outline"><Link to="/app/settings/ai-router#timeouts-retries-fallback">{t("autopilot.failure.routingLimit.open")}</Link></Button>
                    <p className="w-full text-xs text-muted-foreground">{t("autopilot.failure.routingLimit.raiseHint", { from: routingLimitValue(message.action.key, message.action.from) })}</p>
                  </>
                )}
              </div>
            )}
            {message.action?.kind === "navigate" && <div className="mt-2 flex items-center gap-2"><Button size="sm" variant="outline" disabled={!isAssistantActionEnabled(message.action)} onClick={() => void executeNavigationAction(message.action!)}><BookOpen className="mr-1.5 h-3.5 w-3.5" />{message.action.label ?? t("assistant.openLocation")}</Button></div>}
            {message.action?.kind === "read-aloud" && <div className="mt-2 flex items-center gap-2"><Button size="sm" variant="outline" onClick={() => void replayReadAloud(index)} disabled={!isAssistantActionEnabled(message.action)}><Play className="mr-1.5 h-3.5 w-3.5" />{t("assistant.playAloud")}</Button></div>}
            {message.action?.kind === "confirm-delete" && <div className="mt-2 flex flex-wrap items-center gap-2"><Badge variant="destructive">{t("assistant.destructive")}</Badge><Button size="sm" variant="destructive" onClick={() => void confirmDeleteAction(index)} disabled={busy || !isAssistantActionEnabled(message.action)}><Trash2 className="mr-1.5 h-3.5 w-3.5" />{t("assistant.confirmDelete")}</Button><Button size="sm" variant="outline" onClick={() => useAssistantStore.getState().updateMessage(message.id, { action: undefined })} disabled={busy}>{t("assistant.cancel")}</Button></div>}
            {message.action?.kind === "confirm-cancel-feedback-rewrite" && <div className="mt-2 flex flex-wrap items-center gap-2"><Badge variant="destructive">{message.action.operationId}</Badge><Button size="sm" variant="destructive" onClick={() => confirmFeedbackRewriteCancellation(index)} disabled={busy || !isAssistantActionEnabled(message.action)}><Square className="mr-1.5 h-3.5 w-3.5" />Confirm cancellation</Button><Button size="sm" variant="outline" onClick={() => useAssistantStore.getState().updateMessage(message.id, { action: undefined })} disabled={busy}>{t("assistant.cancel")}</Button></div>}
            {message.action?.kind === "confirm-create-from-research" && <div className="mt-2 flex flex-wrap items-center gap-2"><Button size="sm" onClick={() => void confirmCreateFromResearch(index)} disabled={busy || !isAssistantActionEnabled(message.action)}><Sparkles className="mr-1.5 h-3.5 w-3.5" />{t("assistant.confirmCreate")}</Button><Button size="sm" variant="outline" onClick={() => useAssistantStore.getState().updateMessage(message.id, { action: undefined })} disabled={busy}>{t("assistant.cancel")}</Button></div>}
            {message.action?.kind === "confirm-create-pull-request" && <div className="mt-2 flex flex-wrap items-center gap-2"><Badge variant="secondary">Pull request proposal</Badge><Button size="sm" onClick={() => void confirmCreatePullRequest(index)} disabled={busy || !isAssistantActionEnabled(message.action)}><GitBranch className="mr-1.5 h-3.5 w-3.5" />Confirm and create</Button><Button size="sm" variant="outline" onClick={() => useAssistantStore.getState().updateMessage(message.id, { action: undefined, text: `${message.text}\n\nPull request creation cancelled.` })} disabled={busy}>{t("assistant.cancel")}</Button></div>}
            {message.action?.kind === "confirm-environment-action" && <EnvironmentActionCard action={message.action} busy={busy} running={runningEnvironmentAction === message.id} enabled={isAssistantActionEnabled(message.action)} onConfirm={() => void confirmEnvironmentAction(index)} onCancel={() => cancelEnvironmentAction(index)} />}
            {(message.action?.kind === "confirm-create-saga" || message.action?.kind === "confirm-project-action") && <Suspense fallback={null}><SagaActionCard message={message as typeof message & { action: NonNullable<typeof message.action> & { kind: "confirm-create-saga" | "confirm-project-action" } }} busy={busy} enabled={isAssistantActionEnabled(message.action)} onOpen={(to) => void executeNavigationAction({ kind: "navigate", to })} /></Suspense>}
            {(message.action?.kind === "confirm-route-change" || message.action?.kind === "confirm-pilot-edit") && <Suspense fallback={null}><SettingsActionCard message={message as typeof message & { action: NonNullable<typeof message.action> & { kind: "confirm-route-change" | "confirm-pilot-edit" } }} busy={busy} enabled={isAssistantActionEnabled(message.action)} branch={branch} /></Suspense>}
          </div>
        </div>
        {(markersAfter.get(message.id) ?? []).map(renderMarker)}
        </Fragment>
      ))}
      {busy && <div role="status" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />{retryNotice ?? t("assistant.thinking")}{c.activePromptRef.current && <StopRequestButton c={c} />}</div>}
      <QueuedVoiceMessages c={c} />
      {brainstorming && !busy && currentSession?.messages.length ? <Suspense fallback={null}><BrainstormCapture onPick={(prompt) => { setDraft(prompt); composerRef.current?.focus(); }} /></Suspense> : null}
      <div ref={messagesEndRef} />
    </div>
  );
}
