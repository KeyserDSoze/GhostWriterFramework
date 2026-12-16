import { type MutationDelivery, RepositoryConflictError, commitAndPushTextFileMutation, resolveRepositoryHeadForMutation, sha256Text } from "@/repository/safeRepositoryMutation";
import { inBook , bookRoot } from "@/repository/bookLocator";
import { applyFailureText } from "@/assistant/applyDelivery";
import { buildCanonEntityDocument } from "@/narrarium/canon";
import { chooseBranch } from "@/branches/memoryEdits";
import { commitCanonicalScriptMutation } from "@/narrarium/scriptLedger";
import { compareBranches, createBranchFromBase, createPullRequest, deleteFile, getDefaultBranch, listBranchCommits, listBranches, listOpenPullRequests, readFileWithSha, reorderParagraphsInChapter } from "@/github/githubClient";
import { confirmPullRequestProposal } from "@/assistant/pullRequestProposal";
import { githubNeededMessage } from "@/assistant/tools/runtimeContract";
import { githubRemoteAvailability } from "@/github/remoteAvailability";
import { isBibleProposal, isOutlineProposal, recreatesFile, sourceRevisionFromFiles } from "@/assistant/actionValidation";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { markFileUpdatesUndone } from "@/assistant/multiFileOperation";
import { optionalRepositoryRead } from "@/repository/repositoryError";
import { refreshBookAfterMutation } from "@/assistant/mutationRefresh";
import { resolveWorkingCopyToken } from "@/types/settings";
import { useAssistantStore } from "@/assistant/store";
import { useFeedbackRewriteWorkflowStore } from "@/store/feedbackRewriteWorkflowStore";
import { bibleWorkingCopy, outlineWorkingCopy } from "./workingCopies";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";

export function useApplyActions(c: PanelCtx) {
  const { beginConfirmedMutation, branch, clearBook, currentSession, finishConfirmedMutation, ownsConfirmedMutation, patchSettings, save, setBusy, setRunningEnvironmentAction, settings, structures, t, toast, toastDelivery, validatePersistedMutation } = c;


  async function applyBranchSwitch(messageIndex: number) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "switch-book-branch") return;
    const action = message.action;
    if (!c.requireAssistantActionEnabled(action)) return;
    const book = settings.books.find((entry) => entry.id === action.bookId);
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !token) return;
    // Making a branch is GitHub's: without it, only a branch already on this device is switched to.
    const remote = githubRemoteAvailability(book, token);
    if (action.createIfMissing && remote !== "ready") {
      toast({ title: t("assistant.toastBranchSwitchFailed"), description: githubNeededMessage(remote, settings.ui.language), variant: "destructive" });
      return;
    }
    if (!await validatePersistedMutation(action, book, token)) return;
    const operation = beginConfirmedMutation(book.id, localWorkspaceScope());
    if (!operation) return;
    const signal = operation.controller.signal;
    setBusy(true);
    try {
      if (action.createIfMissing) {
        await createBranchFromBase(token, book.owner, book.repo, action.baseBranch ?? "main", action.branchName, signal);
      }
      if (!ownsConfirmedMutation(operation)) return;
      // The branch the Copilot opens is a choice of the person like any other: this device's branch, and the last one worked on everywhere.
      patchSettings(chooseBranch(settings, book, action.branchName, new Date().toISOString()));
      await save();
      if (!ownsConfirmedMutation(operation)) return;
      clearBook(book.id);
      toast({ title: t("assistant.toastBranchSwitched", { branch: action.branchName }) });
      window.location.reload();
    } catch (err) {
      if (ownsConfirmedMutation(operation)) toast({ title: t("assistant.toastBranchSwitchFailed"), description: String(err), variant: "destructive" });
    } finally {
      finishConfirmedMutation(operation);
    }
  }

  async function confirmDeleteAction(messageIndex: number) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "confirm-delete") return;
    const action = message.action;
    if (!c.requireAssistantActionEnabled(action)) return;
    const book = settings.books.find((entry) => entry.id === action.bookId);
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !token) return;
    if (!await validatePersistedMutation(action, book, token)) return;
    const operation = beginConfirmedMutation(book.id, localWorkspaceScope());
    if (!operation) return;
    const signal = operation.controller.signal;
    setBusy(true);
    try {
      let changedPaths = [action.path];
      let deleteWasNoOp = false;
      if (action.target === "paragraph") {
        const structure = structures[action.bookId];
        const chapter = structure?.chapters.find((entry) => entry.slug === action.chapterSlug);
        if (!chapter) throw new Error("Chapter not found for paragraph deletion.");
        const paragraph = chapter.paragraphs.find((entry) => entry.path === action.path);
        if (!paragraph) throw new Error("Paragraph not found for deletion.");
        const [loaded, expectedRemoteHeadSha] = await Promise.all([
          paragraph.revision ? Promise.resolve({ sha: paragraph.revision }) : readFileWithSha(token, book.owner, book.repo, branch, inBook(book, action.path), signal),
          resolveRepositoryHeadForMutation({ token, book, branch, signal }),
        ]);
        const remaining = chapter.paragraphs.filter((paragraph) => paragraph.path !== action.path);
        const outcome = await reorderParagraphsInChapter(token, book.owner, book.repo, branch, chapter.path, chapter.paragraphs, remaining, `Delete paragraph: ${action.title}`, { expectedRemoteHeadSha, expectedParagraphHashes: { [action.path]: loaded.sha }, signal, root: bookRoot(book) });
        changedPaths = outcome.canonical?.changedPaths ?? [action.path];
        if (outcome.canonical?.warningCount) toast({ title: t("assistant.toastDeleted", { title: action.title }), description: outcome.canonical.checks.filter((check) => check.severity === "warning").map((check) => check.message).join("\n") });
      } else {
        const existing = await optionalRepositoryRead(() => readFileWithSha(token, book.owner, book.repo, branch, inBook(book, action.path), signal));
        if (existing && /^scripts\/.*\.md$/.test(action.path)) {
          const result = await commitCanonicalScriptMutation({ token, book, branch, message: `Delete ${action.target}: ${action.title}`, mutations: [{ path: action.path, content: null, expectedCurrentHash: await sha256Text(existing.content) }], signal });
          changedPaths = result.changedPaths;
          if (result.warningCount) toast({ title: t("assistant.toastDeleted", { title: action.title }), description: result.checks.filter((check) => check.severity === "warning").map((check) => check.message).join("\n") });
        } else if (existing) await deleteFile(token, book.owner, book.repo, branch, inBook(book, action.path), existing.sha, `Delete ${action.target}: ${action.title}`, signal);
        else {
          changedPaths = [];
          deleteWasNoOp = true;
        }
      }
      if (!ownsConfirmedMutation(operation)) return;
      useAssistantStore.getState().updateMessage(message.id, { action: undefined, text: `${message.text}\n\n${deleteWasNoOp ? t("assistant.deleteAlreadyAbsent") : t("assistant.deleteApplied")}`, mutation: { changedPaths, refresh: "book-structure-and-context" } });
      toast({ title: deleteWasNoOp ? t("assistant.deleteAlreadyAbsent") : t("assistant.toastDeleted", { title: action.title }) });
      await refreshBookAfterMutation({ book, token, branch });
      if (!ownsConfirmedMutation(operation)) return;
    } catch (err) {
      if (ownsConfirmedMutation(operation)) toast({ title: t("assistant.toastDeleteFailed"), description: String(err), variant: "destructive" });
    } finally {
      finishConfirmedMutation(operation);
    }
  }

  function confirmFeedbackRewriteCancellation(messageIndex: number) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "confirm-cancel-feedback-rewrite") return;
    const action = message.action;
    if (!c.requireAssistantActionEnabled(action) || currentSession?.id !== action.ownerSessionId) return;
    const cancelled = useFeedbackRewriteWorkflowStore.getState().cancelActive({
      bookId: action.bookId,
      operationId: action.operationId,
      scope: action.scope,
      chapterSlug: action.chapterSlug,
      paragraphSlug: action.paragraphSlug,
      requestId: action.workflowRequestId,
      ownerSessionId: action.ownerSessionId,
      ownerRequestId: action.ownerRequestId,
    });
    useAssistantStore.getState().updateMessage(message.id, {
      action: undefined,
      text: `${message.text}\n\n${cancelled ? "Cancellation requested. Completed writes were kept and were not restored." : "This operation no longer matches the active workflow, so nothing was cancelled."}`,
    });
  }

  /**
   * A change of the environments the author confirms (consolidate, reopen, an instruction, a run, a proposal): checked as every confirmed change (the repository,
   * the branch, the tool's switch, the versions of the files it was made on), one at a time, then run by the tool that proposed it through the engine's services.
   * The card keeps what was done, or why not.
   */
  async function confirmEnvironmentAction(messageIndex: number) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "confirm-environment-action" || message.action.outcome) return;
    const action = message.action;
    if (!c.requireAssistantActionEnabled(action)) return;
    const book = settings.books.find((entry) => entry.id === action.bookId);
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !token) return;
    if (!await validatePersistedMutation(action, book, token)) return;
    const operation = beginConfirmedMutation(book.id, localWorkspaceScope());
    if (!operation) return;
    setBusy(true);
    setRunningEnvironmentAction(message.id);
    try {
      const { executeEnvironmentAction } = await import("@/assistant/environment/execute");
      const done = await executeEnvironmentAction({ action, book, branch, settings, accountScope: localWorkspaceScope(), italian: settings.ui.language === "it", signal: operation.controller.signal, ...(currentSession?.id ? { sessionId: currentSession.id } : {}) });
      if (!ownsConfirmedMutation(operation)) return;
      useAssistantStore.getState().updateMessage(message.id, {
        action: { ...action, outcome: done.outcome },
        text: `${message.text}\n\n${done.outcome.text}`,
        ...(done.changedPaths.length ? { mutation: { changedPaths: done.changedPaths, refresh: "book-structure-and-context" as const } } : {}),
      });
      if (done.changedPaths.length) await refreshBookAfterMutation({ book, token, branch }).catch(() => undefined);
    } catch (err) {
      if (ownsConfirmedMutation(operation)) toast({ title: t("environmentCopilot.card.outcome.failed"), description: applyFailureText(err, t), variant: "destructive" });
    } finally {
      setRunningEnvironmentAction(null);
      finishConfirmedMutation(operation);
    }
  }

  function cancelEnvironmentAction(messageIndex: number) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "confirm-environment-action" || message.action.outcome) return;
    useAssistantStore.getState().updateMessage(message.id, { action: undefined, text: `${message.text}\n\n${t("environmentCopilot.card.cancelled")}` });
  }

  async function confirmCreateFromResearch(messageIndex: number) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "confirm-create-from-research") return;
    const action = message.action;
    if (!c.requireAssistantActionEnabled(action)) return;
    const book = settings.books.find((entry) => entry.id === action.bookId);
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !token || !await validatePersistedMutation(action, book, token)) return;
    const operation = beginConfirmedMutation(book.id, localWorkspaceScope());
    if (!operation) return;
    const signal = operation.controller.signal;
    setBusy(true);
    try {
      const document = buildCanonEntityDocument({ kind: action.entityKind, label: action.label, body: action.body, extraFrontmatter: action.extraFrontmatter });
      if (document.path !== action.destinationPath) throw new Error("The generated entity destination changed before confirmation.");
      const expectedRemoteHeadSha = await resolveRepositoryHeadForMutation({ token, book, branch, signal });
      if (!ownsConfirmedMutation(operation)) return;
      const created = await commitAndPushTextFileMutation({ token, book, branch, expectedRemoteHeadSha, mutations: [{ path: document.path, content: document.content, expectedCurrentHash: null }], message: `Add ${action.entityKind} ${action.label} from ${action.researchPath}`, signal });
      if (!ownsConfirmedMutation(operation)) return;
      useAssistantStore.getState().updateMessage(message.id, { action: undefined, text: `${message.text}\n\n${t("assistant.createFromResearchApplied")}`, mutation: { changedPaths: [document.path], refresh: "book-structure-and-context" } });
      await refreshBookAfterMutation({ book, token, branch });
      if (!ownsConfirmedMutation(operation)) return;
      toastDelivery("apply", t("assistant.toastCreatedFromResearch", { title: action.label }), created.delivery);
    } catch (err) {
      if (ownsConfirmedMutation(operation)) toast({ title: t("assistant.toastCreateFromResearchFailed"), description: applyFailureText(err, t), variant: "destructive" });
    } finally {
      finishConfirmedMutation(operation);
    }
  }

  async function confirmCreatePullRequest(messageIndex: number) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "confirm-create-pull-request") return;
    const action = message.action;
    if (!c.requireAssistantActionEnabled(action)) return;
    const book = settings.books.find((entry) => entry.id === action.bookId);
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !token) return;
    // A pull request is opened on GitHub: say why it cannot be now instead of sending a request that fails.
    const remote = githubRemoteAvailability(book, token);
    if (remote !== "ready") {
      toast({ title: githubNeededMessage(remote, settings.ui.language), variant: "destructive" });
      return;
    }
    if (!await validatePersistedMutation(action, book, token)) return;
    const operation = beginConfirmedMutation(book.id, localWorkspaceScope());
    if (!operation) return;
    setBusy(true);
    try {
      const pull = await confirmPullRequestProposal({ token, action, signal: operation.controller.signal }, { getDefaultBranch, listBranches, listBranchCommits, compareBranches, listOpenPullRequests, createPullRequest });
      if (!ownsConfirmedMutation(operation)) return;
      useAssistantStore.getState().updateMessage(message.id, { action: undefined, text: `${message.text}\n\nOpened pull request #${pull.number}: ${pull.htmlUrl}` });
      toast({ title: `Opened pull request #${pull.number}` });
    } catch (err) {
      if (ownsConfirmedMutation(operation)) toast({ title: "Pull request was not created", description: err instanceof Error ? err.message : String(err), variant: "destructive" });
    } finally {
      finishConfirmedMutation(operation);
    }
  }

  async function undoFileUpdates(messageIndex: number) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || (message.action.kind !== "undo-file-updates" && message.action.kind !== "apply-file-updates")) return;
    const action = message.action;
    if (!c.requireAssistantActionEnabled(action)) return;
    const book = settings.books.find((entry) => entry.id === action.bookId);
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !token) return;
    if (!await validatePersistedMutation(action, book, token)) return;
    const operation = beginConfirmedMutation(book.id, localWorkspaceScope());
    if (!operation) return;
    const signal = operation.controller.signal;
    setBusy(true);
    try {
      const applied = action.updates.filter((update) => update.status === "applied" || update.appliedHash);
      if (!applied.length) throw new Error("No applied file updates are available to undo.");
      const workingCopy = isOutlineProposal(action)
        ? await outlineWorkingCopy(book, branch, { by: currentSession?.mode === "brainstorming" ? "brainstorming" : "author", language: structures[book.id]?.language })
        : isBibleProposal(action) ? await bibleWorkingCopy(book, branch) : null;
      const currentFiles = workingCopy
        ? await workingCopy.read(applied.map((update) => update.path))
        : await Promise.all(applied.map((update) => optionalRepositoryRead(() => readFileWithSha(token, book.owner, book.repo, branch, inBook(book, update.path), signal))));
      if (!ownsConfirmedMutation(operation)) return;
      const mutations = await Promise.all(applied.map(async (update, index) => {
        const current = currentFiles[index];
        // A file the proposal deleted (an entry of the outline) comes back only if nothing was written there since.
        const deleted = update.content === null && update.appliedHash === null;
        if (deleted ? current !== null : (!update.appliedHash || !current || await sha256Text(current.content) !== update.appliedHash)) throw new RepositoryConflictError(`Source changed before undoing ${update.path}.`, update.path);
        return { path: update.path, content: update.previousContent ?? null, expectedCurrentHash: deleted ? null : update.appliedHash! };
      }));
      const messageText = `Undo ${applied.length} Copilot file update${applied.length === 1 ? "" : "s"}`;
      let scriptResult: Awaited<ReturnType<typeof commitCanonicalScriptMutation>> | null = null;
      let delivery: MutationDelivery | undefined;
      if (workingCopy) await workingCopy.commit(mutations.map(({ path, content, expectedCurrentHash }) => ({ path, content, expectedHash: expectedCurrentHash })), messageText);
      else {
        const expectedRemoteHeadSha = await resolveRepositoryHeadForMutation({ token, book, branch, signal });
        const priorLedger = applied.find((update) => update.path === "state/script-ledger.md")?.previousContent;
        const ledgerGeneratedAt = priorLedger ? /^generated_at:\s*["']?([^"'\r\n]+)["']?\s*$/m.exec(priorLedger)?.[1].trim() : undefined;
        scriptResult = mutations.some((mutation) => /^scripts\/.*\.md$/.test(mutation.path))
          ? await commitCanonicalScriptMutation({ token, book, branch, expectedRemoteHeadSha, mutations, message: messageText, ledgerGeneratedAt, signal })
          : null;
        if (!scriptResult) delivery = (await commitAndPushTextFileMutation({ token, book, branch, expectedRemoteHeadSha, mutations, message: messageText, signal })).delivery;
      }
      if (!ownsConfirmedMutation(operation)) return;
      // A file the Undo put back has no update to apply again (the write that deleted it is not offered back as a proposal): it leaves the action with its revision.
      const putBack = new Set(applied.filter((update) => recreatesFile(update)).map((update) => update.path));
      const nextUpdates = markFileUpdatesUndone(action.updates, applied.map((update) => update.path)).filter((update) => !putBack.has(update.path));
      const nextRevisions = Object.fromEntries(Object.entries(action.sourceRevisions ?? {}).filter(([path]) => !putBack.has(path)));
      await Promise.all(applied.filter((update) => !putBack.has(update.path)).map(async (update) => { nextRevisions[update.path] = scriptResult?.revisions[update.path]?.hash ?? (update.previousContent == null ? null : await sha256Text(update.previousContent)); }));
      useAssistantStore.getState().updateMessage(message.id, { action: !nextUpdates.length ? undefined : { ...action, kind: "apply-file-updates", updates: nextUpdates, sourceRevision: sourceRevisionFromFiles(nextRevisions), sourceRevisions: nextRevisions, generatedAt: new Date().toISOString() }, text: `${message.text}\n\n${t("assistant.undoApplied")}`, mutation: { changedPaths: (scriptResult?.changedPaths ?? applied.map((update) => update.path)).sort(), refresh: "book-structure-and-context" } });
      toastDelivery("undo", t("assistant.toastUndoApplied"), delivery, scriptResult?.warningCount ? scriptResult.checks.filter((check) => check.severity === "warning").map((check) => check.message).join("\n") : undefined);
      // As after applying: the message first, then the reload of the book, which ends this operation.
      await refreshBookAfterMutation({ book, token, branch }).catch(() => undefined);
    } catch (err) {
      if (ownsConfirmedMutation(operation)) toast({ title: t("assistant.toastUndoFailed"), description: err instanceof RepositoryConflictError ? t("copilotApply.failed.undoChanged", { file: err.path ?? "" }) : applyFailureText(err, t), variant: "destructive" });
    } finally {
      finishConfirmedMutation(operation);
    }
  }
  Object.assign(c, { applyBranchSwitch, confirmDeleteAction, confirmFeedbackRewriteCancellation, confirmEnvironmentAction, cancelEnvironmentAction, confirmCreateFromResearch, confirmCreatePullRequest, undoFileUpdates });
}
