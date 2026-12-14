import { type AppliedFileUpdateResult, applyCanonicalRevisionResults, currentRevisionToken, fileRevisionMatches, fileUpdateCounts, markFileUpdatesApplied, markFileUpdatesFailed, pendingFileUpdates } from "@/assistant/multiFileOperation";
import { inBook } from "@/repository/bookLocator";
import { type AssistantMessage, useAssistantStore } from "@/assistant/store";
import { type MutationDelivery, RepositoryConflictError, commitAndPushTextFileMutation, resolveRepositoryHeadForMutation, sha256Text } from "@/repository/safeRepositoryMutation";
import { ToastAction } from "@/components/ui/toast";
import { applyFailureText, conflictKindOf, deliveryNotice, withoutUpdate } from "@/assistant/applyDelivery";
import { applyParagraphRewrite } from "@/assistant/service";
import { assistantActionToolId } from "@/assistant/toolPolicy";
import { branchRevision } from "@/assistant/branchRevision";
import { commitCanonicalScriptMutation } from "@/narrarium/scriptLedger";
import { conflictsOfChanges } from "@/assistant/decisionHold";
import { copilotToolRegistry, isCopilotToolIdEnabled } from "@/assistant/tools/registry";
import { hasAssistantActionProvenance, isBibleProposal, isOutlineProposal, isWholeProposal, sourceRevisionFromFiles, validateAssistantAction } from "@/assistant/actionValidation";
import { isGitHubFileNotFoundError, readFileWithSha } from "@/github/githubClient";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { optionalRepositoryRead } from "@/repository/repositoryError";
import { refreshBookAfterMutation } from "@/assistant/mutationRefresh";
import { resolveWorkingCopyToken } from "@/types/settings";
import { useRepositorySyncStore } from "@/store/repositorySyncStore";
import { useSettingsStore } from "@/store/settingsStore";
import { bibleWorkingCopy, outlineWorkingCopy } from "./workingCopies";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";

export function useApplyFlow(c: PanelCtx) {
  const { beginConfirmedMutation, branch, currentSession, finishConfirmedMutation, navigate, ownsConfirmedMutation, setBusy, settings, structures, t, toast } = c;


  async function validatePersistedMutation(
    action: NonNullable<AssistantMessage["action"]>,
    book: (typeof settings.books)[number],
    token: string,
  ): Promise<boolean> {
    const toolId = assistantActionToolId(action);
    const toolEnabled = Boolean(toolId && isCopilotToolIdEnabled(useSettingsStore.getState().settings, toolId));
    const fail = (reason: string) => {
      const language = useSettingsStore.getState().settings.ui.language;
      const staleMessage = useAssistantStore.getState().currentSession?.messages.find((message) => message.action === action);
      if (staleMessage) {
        useAssistantStore.getState().updateMessage(staleMessage.id, {
          action: undefined,
          text: `${staleMessage.text}\n\n${language === "it" ? "Questa azione non è più valida. Rivedi il contesto e genera una nuova proposta." : "This action is no longer valid. Review the context and generate a new proposal."}`,
        });
      }
      toast({
        title: language === "it" ? "Azione del Copilota non più valida" : "Copilot action is no longer valid",
        description: language === "it"
          ? `La provenienza dell'azione non corrisponde più allo stato corrente (${reason}). Rivedi il contesto e genera una nuova proposta.`
          : `The action provenance no longer matches the current state (${reason}). Review the context and generate a new proposal.`,
        variant: "destructive",
      });
      return false;
    };
    if (!hasAssistantActionProvenance(action)) return fail("missing-provenance");

    const scopeFailure = validateAssistantAction({
      action,
      owner: book.owner,
      repo: book.repo,
      branch,
      expectedToolId: toolId,
      toolEnabled,
      sourceRevision: action.sourceRevision,
    });
    if (scopeFailure) return fail(scopeFailure);
    if (action.kind === "apply-file-updates" || action.kind === "undo-file-updates" || action.kind === "confirm-create-pull-request") return true;

    let currentRevision: string;
    const paths = Object.keys(action.sourceRevisions);
    if (paths.length) {
      const revisions: Record<string, string | null> = {};
      try {
        await Promise.all(paths.map(async (path) => {
          const current = await readFileWithSha(token, book.owner, book.repo, branch, inBook(book, path)).catch((error) => {
            if (isGitHubFileNotFoundError(error)) return null;
            throw error;
          });
          const contentHash = current ? await sha256Text(current.content) : null;
          revisions[path] = currentRevisionToken(action.sourceRevisions[path], current?.sha ?? null, contentHash);
        }));
      } catch {
        return fail("source-unavailable");
      }
      currentRevision = sourceRevisionFromFiles(revisions);
    } else {
      const revisionBranch = action.kind === "switch-book-branch" && action.createIfMissing ? action.baseBranch ?? "main" : branch;
      const revision = await branchRevision(book, token, revisionBranch).catch(() => null);
      if (!revision) return fail("source-unavailable");
      currentRevision = revision;
    }
    const revisionFailure = validateAssistantAction({
      action,
      owner: book.owner,
      repo: book.repo,
      branch,
      expectedToolId: toolId,
      toolEnabled,
      sourceRevision: currentRevision,
    });
    return revisionFailure ? fail(revisionFailure) : true;
  }

  async function executeNavigationAction(action: NonNullable<AssistantMessage["action"]>) {
    if (action.kind !== "navigate") return;
    const toolId = assistantActionToolId(action);
    const tool = toolId ? copilotToolRegistry.get(toolId) : undefined;
    if (tool?.mutatesData) {
      const book = hasAssistantActionProvenance(action)
        ? settings.books.find((entry) => entry.owner.toLowerCase() === action.owner.toLowerCase() && entry.repo.toLowerCase() === action.repo.toLowerCase())
        : undefined;
      const token = book ? resolveWorkingCopyToken(book, settings) : "";
      if (!book || !token || !await validatePersistedMutation(action, book, token)) return;
    }
    navigate(action.to);
  }

  async function applyRewrite(messageIndex: number) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "apply-paragraph-rewrite") return;
    const action = message.action;
    if (!c.requireAssistantActionEnabled(action)) return;
    const book = settings.books.find((entry) => entry.id === action.bookId);
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !token) return;
    if (!await validatePersistedMutation(action, book, token)) return;
    const operation = beginConfirmedMutation(book.id, localWorkspaceScope());
    if (!operation) return;
    setBusy(true);
    try {
      await applyParagraphRewrite({ action, book, branch, token, signal: operation.controller.signal });
      if (!ownsConfirmedMutation(operation)) return;
      await refreshBookAfterMutation({ book, token, branch });
      if (!ownsConfirmedMutation(operation)) return;
      useAssistantStore.getState().updateMessage(message.id, { mutation: { changedPaths: [action.paragraphPath], refresh: "book-structure-and-context" } });
      toast({ title: t("assistant.toastParagraphUpdated") });
    } catch (err) {
      if (ownsConfirmedMutation(operation)) toast({ title: t("assistant.toastRewriteFailed"), description: String(err), variant: "destructive" });
    } finally {
      finishConfirmedMutation(operation);
    }
  }

  /** The toast of a change that was applied (or undone): what became of it at GitHub, when the usual title is not all there is to say. */
  function toastDelivery(kind: "apply" | "undo", baseTitle: string, delivery: MutationDelivery | undefined, extra?: string, onlyWithNotice = false) {
    const notice = deliveryNotice(delivery, kind, baseTitle, t);
    if (onlyWithNotice && !notice) return;
    const conflict = notice?.conflict ? useRepositorySyncStore.getState().conflict : null;
    toast({
      title: notice?.title ?? baseTitle,
      description: [notice?.description, extra].filter(Boolean).join("\n") || undefined,
      ...(conflict ? { action: <ToastAction altText={t("copilotApply.openConflictLabel")} onClick={() => useRepositorySyncStore.getState().setConflict(conflict)}>{t("copilotApply.openConflict")}</ToastAction> } : {}),
    });
  }

  /** The author keeps their version of a file the proposal would have replaced: the file leaves the proposal (a proposal applied whole is set aside). */
  function keepMineOf(messageIndex: number, path: string) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "apply-file-updates") return;
    const action = message.action;
    const whole = isWholeProposal(action);
    const remaining = whole ? [] : withoutUpdate(action.updates, path);
    const note = t(whole ? "copilotApply.conflictChoice.keptWhole" : "copilotApply.conflictChoice.keptOne", { file: path });
    const text = `${message.text}\n\n${note}`;
    // The proposal's revisions are those of the files it still holds: an action whose revisions name a file that left it is not valid (`isValidAssistantActionShape`), and the
    // files that stayed could then never be applied.
    const kept = new Set(remaining.map((update) => update.path));
    const sourceRevisions = Object.fromEntries(Object.entries(action.sourceRevisions ?? {}).filter(([revisionPath]) => kept.has(revisionPath)));
    const rest = { ...action, updates: remaining, sourceRevisions, sourceRevision: sourceRevisionFromFiles(sourceRevisions) };
    if (!remaining.some((update) => update.status !== "applied")) {
      useAssistantStore.getState().updateMessage(message.id, { action: remaining.some((update) => update.status === "applied") ? rest : undefined, text });
    } else useAssistantStore.getState().updateMessage(message.id, { action: rest, text });
    toast({ title: note });
  }

  async function applySelectedFileUpdates(messageIndex: number, selectedPaths?: string[], options: { useProposal?: readonly string[]; confirmLocked?: boolean } = {}) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "apply-file-updates") return;
    const action = message.action;
    if (!c.requireAssistantActionEnabled(action)) return;
    // A proposal for the outline is applied whole: moving an entry rewrites the ones it passes.
    // A proposal for the outline, or a page's batch, is applied whole.
    const updates = pendingFileUpdates(action.updates, isWholeProposal(action) ? undefined : selectedPaths);
    const book = settings.books.find((entry) => entry.id === action.bookId);
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !token || updates.length === 0) return;
    if (!await validatePersistedMutation(action, book, token)) return;
    const operation = beginConfirmedMutation(book.id, localWorkspaceScope());
    if (!operation) return;
    const signal = operation.controller.signal;
    setBusy(true);
    try {
      // The outline is saved where the Outline page saves it: one local commit in the book's working copy, published with the book (the usual
      // path saves a local commit too, and sends it at once with the sync when GitHub can be reached).
      const workingCopy = isOutlineProposal(action)
        ? await outlineWorkingCopy(book, branch, { by: currentSession?.mode === "brainstorming" ? "brainstorming" : "author", language: structures[book.id]?.language })
        : isBibleProposal(action) ? await bibleWorkingCopy(book, branch) : null;
      const currentFiles = workingCopy
        ? await workingCopy.read(updates.map((update) => update.path))
        : await Promise.all(updates.map((update) => optionalRepositoryRead(() => readFileWithSha(token, book.owner, book.repo, branch, inBook(book, update.path), signal))));
      if (!ownsConfirmedMutation(operation)) return;
      let results: Record<string, AppliedFileUpdateResult> = {};
      const mutations = await Promise.all(updates.map(async (update, index) => {
        const current = currentFiles[index];
        const currentHash = current ? await sha256Text(current.content) : null;
        if (!options.useProposal?.includes(update.path) && !fileRevisionMatches(action.sourceRevisions?.[update.path], current?.sha ?? null, currentHash)) throw new RepositoryConflictError(`Source changed before applying ${update.path}.`, update.path);
        results[update.path] = { previousContent: current?.content ?? null, appliedHash: update.content === null ? null : await sha256Text(update.content) };
        return { path: update.path, content: update.content, expectedCurrentHash: currentHash };
      }));
      // A locked decision of the book holds back a change that goes against it: nothing is applied, and the author decides (apply it anyway, or leave it).
      if (!options.confirmLocked) {
        const held = await conflictsOfChanges({ token, book, branch, signal, ...(workingCopy ? { read: workingCopy.readOther } : {}), changes: updates.map((update, index) => ({ path: update.path, before: currentFiles[index]?.content ?? null, after: update.content })) });
        if (!ownsConfirmedMutation(operation)) return;
        if (held.length) {
          useAssistantStore.getState().updateMessage(message.id, { action: { ...action, held, heldPaths: updates.map((update) => update.path) } });
          toast({ title: t("bibleStudio.hold.title"), description: t("bibleStudio.hold.intro"), variant: "destructive" });
          return;
        }
      }
      const messageText = `Apply ${updates.length} Copilot file update${updates.length === 1 ? "" : "s"}`;
      let scriptResult: Awaited<ReturnType<typeof commitCanonicalScriptMutation>> | null = null;
      let delivery: MutationDelivery | undefined;
      if (workingCopy) await workingCopy.commit(mutations.map(({ path, content, expectedCurrentHash }) => ({ path, content, expectedHash: expectedCurrentHash })), messageText);
      else {
        const expectedRemoteHeadSha = await resolveRepositoryHeadForMutation({ token, book, branch, signal });
        if (!ownsConfirmedMutation(operation)) return;
        scriptResult = mutations.some((mutation) => /^scripts\/.*\.md$/.test(mutation.path))
          ? await commitCanonicalScriptMutation({ token, book, branch, expectedRemoteHeadSha, mutations, message: messageText, signal })
          : null;
        if (!scriptResult) delivery = (await commitAndPushTextFileMutation({ token, book, branch, expectedRemoteHeadSha, mutations, message: messageText, signal })).delivery;
      }
      if (!ownsConfirmedMutation(operation)) return;
      if (scriptResult) results = applyCanonicalRevisionResults(updates, results, scriptResult);
      const nextUpdates = markFileUpdatesApplied(action.updates, results);
      const nextRevisions = { ...action.sourceRevisions };
      for (const update of updates) nextRevisions[update.path] = results[update.path].appliedHash;
      const allApplied = nextUpdates.every((update) => update.status === "applied");
      const persistedChangeCount = scriptResult ? scriptResult.changedPaths.length : updates.length;
      useAssistantStore.getState().updateMessage(message.id, {
        text: `${message.text}\n\n${t("assistant.appliedFileChanges", { count: persistedChangeCount })}`,
        mutation: { changedPaths: (scriptResult?.changedPaths ?? updates.map((update) => update.path)).sort(), refresh: "book-structure-and-context" },
        action: {
          kind: allApplied ? "undo-file-updates" : "apply-file-updates",
          bookId: action.bookId,
          updates: nextUpdates,
          ...(action.review ? { review: action.review } : {}),
          toolId: action.toolId,
          owner: action.owner,
          repo: action.repo,
          branch: action.branch,
          sourceRevision: sourceRevisionFromFiles(nextRevisions),
          sourceRevisions: nextRevisions,
          generatedAt: new Date().toISOString(),
        },
      });
      toastDelivery("apply", t("assistant.toastFileUpdatesApplied"), delivery, scriptResult?.warningCount ? scriptResult.checks.filter((check) => check.severity === "warning").map((check) => check.message).join("\n") : undefined);
      // Reloading the book changes its structure, which ends this operation: the message is updated first, as after a deletion. The write is
      // done by then, so a failed reload is no failure of it (the book's pages load the structure again by themselves).
      await refreshBookAfterMutation({ book, token, branch }).catch(() => undefined);
    } catch (err) {
      if (!ownsConfirmedMutation(operation)) return;
      const error = applyFailureText(err, t);
      const conflictPath = err instanceof RepositoryConflictError ? err.path : undefined;
      const failedPaths = conflictPath ? [conflictPath] : updates.map((update) => update.path);
      // A file that changed after the proposal was made is not a refusal: the author chooses between their version and the proposal.
      const conflicts = conflictPath ? { [conflictPath]: await conflictKindOf(book, branch, conflictPath) } : {};
      if (!ownsConfirmedMutation(operation)) return;
      const nextUpdates = markFileUpdatesFailed(action.updates, failedPaths, error, conflicts);
      const counts = fileUpdateCounts(nextUpdates);
      useAssistantStore.getState().updateMessage(message.id, { action: { ...action, updates: nextUpdates }, text: `${message.text}\n\n${t("copilotApply.completedCounts", counts)}` });
      toast({ title: t("assistant.toastFileUpdatesFailed"), description: error, variant: "destructive" });
    } finally {
      finishConfirmedMutation(operation);
    }
  }
  Object.assign(c, { validatePersistedMutation, executeNavigationAction, applyRewrite, toastDelivery, keepMineOf, applySelectedFileUpdates });
}
