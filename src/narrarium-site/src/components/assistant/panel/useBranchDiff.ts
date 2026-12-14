import { type AssistantFileUpdate } from "@/assistant/store";
import { scopeDiffToBook } from "@/repository/bookLocator";
import { inBook } from "@/repository/bookLocator";
import { type BranchDiffFile, compareBranches, readFileWithSha } from "@/github/githubClient";
import { type MutationDelivery, RepositoryConflictError, commitAndPushTextFileMutation, resolveRepositoryHeadForMutation, sha256Text } from "@/repository/safeRepositoryMutation";
import { OUTLINE_FILE } from "@/assistant/actionValidation";
import { applyFailureText } from "@/assistant/applyDelivery";
import { commitCanonicalScriptMutation } from "@/narrarium/scriptLedger";
import { githubRemoteAvailability } from "@/github/remoteAvailability";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { optionalRepositoryRead, repositoryErrorDescription } from "@/repository/repositoryError";
import { refreshBookAfterMutation } from "@/assistant/mutationRefresh";
import { resolveWorkingCopyToken } from "@/types/settings";
import { diffRevertRevisionsMatch } from "./shared";
import { outlineWorkingCopy } from "./workingCopies";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";

export function useBranchDiff(c: PanelCtx) {
  const { beginConfirmedMutation, bookId, branch, diffMode, finishConfirmedMutation, ownsConfirmedMutation, pendingDiffRevert, previousContents, setBusy, setDiffFiles, setDiffMode, setLoadingDiff, setLoadingDiffPath, setPendingDiffRevert, setPreviousContents, setSyncOpen, settings, structures, t, toast, toastDelivery } = c;


  async function loadBranchDiff() {
    if (!c.requireCopilotToolEnabled("show-branch-diff")) return;
    if (!bookId) return;
    const book = settings.books.find((entry) => entry.id === bookId);
    const structure = structures[bookId];
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !structure || !token) return;
    // The branches are compared on GitHub: say why when it cannot be reached, instead of sending a request that fails.
    const remote = githubRemoteAvailability(book, token);
    if (remote !== "ready") {
      toast({ title: t("assistant.toastBranchDiffFailed"), description: t(remote === "local" ? "localFirst.githubNeeded" : remote === "offline" ? "localFirst.githubNeededOffline" : "localFirst.githubNeededNoCredential") });
      return;
    }
    setLoadingDiff(true);
    try {
      const files = await compareBranches(token, book.owner, book.repo, structure.defaultBranch, branch);
      setDiffFiles(scopeDiffToBook(files, book));
      setSyncOpen(true);
    } catch (err) {
      toast({ title: t("assistant.toastBranchDiffFailed"), description: repositoryErrorDescription(err, t), variant: "destructive" });
    } finally {
      setLoadingDiff(false);
    }
  }

  async function requestDiffFileRevert(file: BranchDiffFile) {
    if (!c.requireCopilotToolEnabled("show-branch-diff")) return;
    if (!bookId) return;
    const book = settings.books.find((entry) => entry.id === bookId);
    const structure = structures[bookId];
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !structure || !token) return;
    setBusy(true);
    try {
      const [destination, source] = await Promise.all([
        optionalRepositoryRead(() => readFileWithSha(token, book.owner, book.repo, branch, inBook(book, file.filename))),
        optionalRepositoryRead(() => readFileWithSha(token, book.owner, book.repo, structure.defaultBranch, inBook(book, file.filename))),
      ]);
      if (!destination && !source) throw new Error(t("assistant.revertFileMissing"));
      setPendingDiffRevert({
        file,
        sourceBranch: structure.defaultBranch,
        destinationBranch: branch,
        sourceHash: source ? await sha256Text(source.content) : null,
        destinationHash: destination ? await sha256Text(destination.content) : null,
      });
    } catch (err) {
      toast({ title: t("assistant.toastRevertFailed"), description: String(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  async function confirmDiffFileRevert() {
    const pending = pendingDiffRevert;
    if (!pending || !bookId) return;
    const book = settings.books.find((entry) => entry.id === bookId);
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !token) return;
    const operation = beginConfirmedMutation(book.id, localWorkspaceScope());
    if (!operation) return;
    const signal = operation.controller.signal;
    setBusy(true);
    try {
      const [destination, source] = await Promise.all([
        optionalRepositoryRead(() => readFileWithSha(token, book.owner, book.repo, pending.destinationBranch, inBook(book, pending.file.filename), signal)),
        optionalRepositoryRead(() => readFileWithSha(token, book.owner, book.repo, pending.sourceBranch, inBook(book, pending.file.filename), signal)),
      ]);
      if (!ownsConfirmedMutation(operation)) return;
      const [destinationHash, sourceHash] = await Promise.all([
        destination ? sha256Text(destination.content) : Promise.resolve(null),
        source ? sha256Text(source.content) : Promise.resolve(null),
      ]);
      if (!diffRevertRevisionsMatch(pending, sourceHash, destinationHash)) {
        throw new RepositoryConflictError(t("assistant.revertRevisionChanged"), pending.file.filename);
      }
      if (!destination && !source) throw new Error(t("assistant.revertFileMissing"));
      const mutation = { path: pending.file.filename, content: source?.content ?? null, expectedCurrentHash: destinationHash };
      const expectedRemoteHeadSha = await resolveRepositoryHeadForMutation({ token, book, branch: pending.destinationBranch, signal });
      let revertDelivery: MutationDelivery | undefined;
      const mutationInput = { token, book, branch: pending.destinationBranch, expectedRemoteHeadSha, message: `Revert ${pending.file.filename} to ${pending.sourceBranch}`, mutations: [mutation], signal };
      if (/^scripts\/.*\.md$/.test(pending.file.filename)) {
        const result = await commitCanonicalScriptMutation(mutationInput);
        if (result.warningCount) toast({ title: t("assistant.toastReverted", { file: pending.file.filename }), description: result.checks.filter((check) => check.severity === "warning").map((check) => check.message).join("\n") });
      } else {
        revertDelivery = (await commitAndPushTextFileMutation(mutationInput)).delivery;
      }
      if (!ownsConfirmedMutation(operation)) return;
      setPendingDiffRevert(null);
      await refreshBookAfterMutation({ book, token, branch: pending.destinationBranch });
      if (!ownsConfirmedMutation(operation)) return;
      toastDelivery("apply", t("assistant.toastReverted", { file: pending.file.filename }), revertDelivery);
      await loadBranchDiff();
    } catch (err) {
      if (ownsConfirmedMutation(operation)) toast({ title: t("assistant.toastRevertFailed"), description: applyFailureText(err, t), variant: "destructive" });
    } finally {
      finishConfirmedMutation(operation);
    }
  }

  async function toggleDiff(messageId: string, update: AssistantFileUpdate) {
    const key = `${messageId}::${update.path}`;
    if (diffMode[key]) {
      setDiffMode((current) => ({ ...current, [key]: false }));
      return;
    }
    if (previousContents[key] === undefined) {
      const book = bookId ? settings.books.find((entry) => entry.id === bookId) : undefined;
      const token = book ? resolveWorkingCopyToken(book, settings) : "";
      if (book && token) {
        setLoadingDiffPath(key);
        try {
          // An entry of the outline is read where the Outline page keeps it, so a new one needs no request to the remote.
          const existing = OUTLINE_FILE.test(update.path)
            ? (await (await outlineWorkingCopy(book, branch, { by: "author" })).read([update.path]))[0]
            : await optionalRepositoryRead(() => readFileWithSha(token, book.owner, book.repo, branch, inBook(book, update.path)));
          setPreviousContents((current) => ({ ...current, [key]: existing?.content ?? update.previousContent ?? "" }));
        } finally {
          setLoadingDiffPath(null);
        }
      } else {
        setPreviousContents((current) => ({ ...current, [key]: update.previousContent ?? "" }));
      }
    }
    setDiffMode((current) => ({ ...current, [key]: true }));
  }
  Object.assign(c, { loadBranchDiff, requestDiffFileRevert, confirmDiffFileRevert, toggleDiff });
}
