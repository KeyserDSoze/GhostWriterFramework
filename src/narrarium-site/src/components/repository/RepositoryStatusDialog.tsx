import { useEffect, useMemo, useState } from "react";
import { isInBookFolder, workingCopyOwnerId } from "@/repository/bookLocator";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { GitCommit, GitPullRequest, Loader2, RefreshCcw, RotateCcw, Trash2, UploadCloud, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/use-toast";
import type { BookEntry, AppSettings } from "@/types/settings";
import { isRepositoryLayoutError } from "@/repository/repositoryLayoutError";
import { useSettingsStore } from "@/store/settingsStore";
import { sharedProjectEntries } from "@/project/projectCatalog";
import { bookStorageMode, resolveBookToken } from "@/types/settings";
import { buildLocalBookStructure, deleteLocalRecoverySnapshot, effectiveRemoteStatus, type LocalRepoLogEntry, type LocalRepoLogKind, type LocalRepositoryDiagnostic, type LocalRepositoryFile, type LocalRepositoryMeta, type LocalRepositoryRecovery, type LocalRepoStatus } from "@/repository/localRepository";
import { commitLocalChanges, ensureLocalBookStructure, fetchRemoteStatus, forceRecloneLocalWorkingCopy, overwriteRemoteWithLocal, pullRemoteChanges, recloneLocalWorkingCopy, removeLocalWorkingCopy, restoreLocalFilesToBase, restoreRepositoryRecovery, checkRepositoryTokenHealth } from "@/repository/repositoryService";
import { useBooksStore } from "@/store/booksStore";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import { createMaintenanceBackupBundle, lookupRepositoryMaintenanceTarget, RepositoryMaintenanceError, type BackupReceipt, type RepositoryMaintenanceSnapshot } from "@/repository/repositoryMaintenance";
import { repositoryErrorDescription } from "@/repository/repositoryError";
import { readTokenHealth, tokenExpirationWarning, type TokenHealth } from "@/repository/tokenHealth";
import { triggerCurrentRepositorySync } from "@/store/repositorySyncStore";
import { FileDiff } from "@/components/diff/DiffView";
import { fetchBlobBytesForRepository } from "@/repository/repositoryService";
import { RepositoryByteMeter } from "@/repository/repositoryLimits";
import { useGitHubRemoteAvailability, type GitHubRemoteAvailability } from "@/github/remoteAvailability";
import "@/i18n/localFirst";
import "@/i18n/localFirstStatus";
import "@/i18n/repoStatus";

function PendingFileDiff({ file, token, owner, repo, expanded, remote }: { file: LocalRepositoryFile; token: string; owner: string; repo: string; expanded: boolean; remote: GitHubRemoteAvailability }) {
  const { t } = useTranslation();
  const [base, setBase] = useState<string | null>(null);
  // The working copy keeps the hash of a file's previous version, not its text: only GitHub can give it back, and only when it can be reached.
  const baseOnGitHub = Boolean(file.baseSha) && remote === "ready";
  useEffect(() => {
    let cancelled = false;
    if (!expanded || file.kind !== "text") return;
    if (file.status === "new") { setBase(""); return; }
    if (!baseOnGitHub || !file.baseSha) { setBase(null); return; }
    void fetchBlobBytesForRepository(token, owner, repo, file.path, file.baseSha, new RepositoryByteMeter("mutation"))
      .then((bytes) => { if (!cancelled) setBase(new TextDecoder().decode(bytes)); })
      .catch(() => { if (!cancelled) setBase(null); });
    return () => { cancelled = true; };
  }, [expanded, baseOnGitHub, file.baseSha, file.kind, file.path, file.status, owner, repo, token]);
  if (!expanded) return null;
  if (file.kind !== "text") return <p className="text-xs text-muted-foreground">{t("localFirst.diffBinary")}</p>;
  if (base === null) return <p className="text-xs text-muted-foreground">{t(file.status === "new" || baseOnGitHub ? "localFirst.diffUnavailable" : !file.baseSha || remote === "local" ? "localFirst.diffNoBase" : remote === "offline" ? "localFirst.diffOffline" : "localFirst.githubNeededNoCredential")}</p>;
  return <FileDiff previous={base} next={file.status === "deleted" ? "" : file.text ?? ""} className="max-h-64" />;
}

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toFixed(size >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

const LOG_FILTERS: Array<"all" | LocalRepoLogKind> = ["all", "clone", "fetch", "pull", "commit", "push", "backup", "reset", "error"];

function logKindLabel(t: ReturnType<typeof useTranslation>["t"], kind: LocalRepoLogKind): string {
  return t(`repoStatus.logKinds.${kind}`, { defaultValue: kind });
}

function logTone(kind: LocalRepoLogKind): string {
  if (kind === "error") return "border-destructive/40 bg-destructive/10 text-destructive";
  if (kind === "push" || kind === "commit") return "border-sky-500/40 bg-sky-500/10 text-sky-800 dark:text-sky-300";
  if (kind === "pull" || kind === "fetch" || kind === "clone") return "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300";
  return "border-muted bg-muted/40 text-muted-foreground";
}

export function RepositoryStatusDialog({ open, onOpenChange, book, branch, settings }: { open: boolean; onOpenChange: (open: boolean) => void; book?: BookEntry; branch?: string; settings: AppSettings }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const setStructure = useBooksStore((s) => s.setStructure);
  const clearBook = useBooksStore((s) => s.clearBook);
  const setCloneProgress = useBooksStore((s) => s.setCloneProgress);
  const cloneProgress = useBooksStore((s) => (book ? s.cloneProgress[book.id] : undefined));
  const currentAccountIdentity = localWorkspaceScope();
  const sharedEntries = book ? sharedProjectEntries(settings.books, book) : [];
  const [status, setStatus] = useState<LocalRepoStatus | null>(null);
  const [repoMeta, setRepoMeta] = useState<LocalRepositoryMeta | null>(null);
  const [dirtyFiles, setDirtyFiles] = useState<LocalRepositoryFile[]>([]);
  const [ahead, setAhead] = useState(0);
  const [storage, setStorage] = useState<{ usage?: number; quota?: number }>({});
  const [logs, setLogs] = useState<LocalRepoLogEntry[]>([]);
  const [diagnostics, setDiagnostics] = useState<LocalRepositoryDiagnostic[]>([]);
  const [recoveries, setRecoveries] = useState<LocalRepositoryRecovery[]>([]);
  const [maintenance, setMaintenance] = useState<RepositoryMaintenanceSnapshot | null>(null);
  const [maintenanceError, setMaintenanceError] = useState<string | null>(null);
  const [backupReceipt, setBackupReceipt] = useState<BackupReceipt | null>(null);
  const [removeConfirmation, setRemoveConfirmation] = useState("");
  const [forceConfirmation, setForceConfirmation] = useState("");
  const [logFilter, setLogFilter] = useState<"all" | LocalRepoLogKind>("all");
  const [message, setMessage] = useState("");
  const [selectedDraftPaths, setSelectedDraftPaths] = useState<string[]>([]);
  const [selectedRestorePaths, setSelectedRestorePaths] = useState<string[]>([]);
  const [expandedDiffPaths, setExpandedDiffPaths] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [tokenHealth, setTokenHealth] = useState<TokenHealth | null>(null);
  const token = book ? resolveBookToken(book, settings) : "";
  const remote = useGitHubRemoteAvailability(book, token);
  const disabled = !book || !!busy;
  const operationalReady = maintenance?.lifecycle === "complete";
  const localOnly = Boolean(book && bookStorageMode(book) === "local-only");
  const networkDisabled = remote !== "ready" || !!busy || !operationalReady;
  const maintenanceNetworkDisabled = remote !== "ready" || !!busy;
  // The previous version of a changed file is not kept on this device: only GitHub gives it back, so without it only the new files can be undone.
  const restoreNeedsGitHub = (files: LocalRepositoryFile[], paths: string[]): boolean => {
    if (remote === "ready" || !files.some((file) => paths.includes(file.path) && file.status !== "new")) return false;
    toast({ title: t("repoStatus.actionFailed"), description: t(remote === "local" ? "localFirst.restoreNoBase" : remote === "offline" ? "localFirst.restoreOffline" : "localFirst.restoreNoCredential"), variant: "destructive" });
    return true;
  };
  const storageHigh = Boolean(storage.usage && storage.quota && storage.usage / storage.quota > 0.8);
  const draftDirtyFiles = useMemo(() => dirtyFiles.filter((file) => isInBookFolder(book, file.path, "drafts/")), [book, dirtyFiles]);
  const remoteStatus = repoMeta ? effectiveRemoteStatus(repoMeta) : null;

  const defaultMessage = useMemo(() => {
    if (dirtyFiles.length === 1) return t("repoStatus.defaultCommitSingle", { path: dirtyFiles[0].path });
    return dirtyFiles.length ? t("repoStatus.defaultCommitMany", { count: dirtyFiles.length }) : "";
  }, [dirtyFiles, t]);

  const visibleLogs = useMemo(() => logFilter === "all" ? logs : logs.filter((log) => log.kind === logFilter), [logFilter, logs]);

  useEffect(() => {
    const available = new Set(draftDirtyFiles.map((file) => file.path));
    setSelectedDraftPaths((current) => current.filter((path) => available.has(path)));
  }, [draftDirtyFiles]);
  useEffect(() => {
    const available = new Set(dirtyFiles.map((file) => file.path));
    setSelectedRestorePaths((current) => current.filter((path) => available.has(path)));
  }, [dirtyFiles]);

  async function currentRepo() {
    if (!book || !branch || !currentAccountIdentity) return null;
    return (await lookupRepositoryMaintenanceTarget({ bookId: workingCopyOwnerId(book), owner: book.owner, repo: book.repo, branch, accountIdentity: currentAccountIdentity })).repository;
  }

  async function exactTarget() {
    const repo = await currentRepo();
    if (!book || !repo) throw new Error(t("repoStatus.notCloned"));
    if (!currentAccountIdentity) throw new Error(t("repoStatus.notCloned"));
    return { bookId: workingCopyOwnerId(book), owner: repo.owner, repo: repo.repo, branch: repo.branch, repoId: repo.id, accountIdentity: currentAccountIdentity };
  }

  async function refresh() {
    setDiagnostics([]);
    setLogs([]);
    if (!book || !branch || !currentAccountIdentity) { setMaintenance(null); setRepoMeta(null); setStatus(null); setDirtyFiles([]); setAhead(0); setRecoveries([]); return; }
    try {
      const snapshot = await lookupRepositoryMaintenanceTarget({ bookId: workingCopyOwnerId(book), owner: book.owner, repo: book.repo, branch, accountIdentity: currentAccountIdentity });
       setMaintenance(snapshot);
      setMaintenanceError(null);
       setStatus(snapshot.repository ? snapshot.status : null);
       setRepoMeta(snapshot.repository);
      setDirtyFiles(snapshot.dirtyFiles);
      setAhead(snapshot.unpushedCommits.length);
       setLogs(snapshot.logs);
       setDiagnostics(snapshot.diagnostics);
      setRecoveries(snapshot.recoveries);
      const dirty = snapshot.dirtyFiles;
      if (!message && dirty.length) setMessage(dirty.length === 1 ? t("repoStatus.defaultCommitSingle", { path: dirty[0].path }) : t("repoStatus.defaultCommitMany", { count: dirty.length }));
    } catch (error) {
      setMaintenance(null);
      setRepoMeta(null);
      setDiagnostics([]);
      setLogs([]);
      setMaintenanceError(maintenanceErrorText(error));
    }
    setStorage(await navigator.storage?.estimate?.().catch(() => ({})) ?? {});
  }

  function maintenanceErrorText(error: unknown): string {
    if (isRepositoryLayoutError(error)) return error.message;
    return error instanceof RepositoryMaintenanceError
      ? t(`repoStatus.maintenanceErrors.${error.code}`)
      : t("repoStatus.maintenanceErrors.UNKNOWN");
  }

  /** An entry from before its repository became a project has no folder: the project.md names it, the entry is corrected and the operation runs again once. */
  async function withHealedEntry<T>(run: (entry: BookEntry) => Promise<T>): Promise<T> {
    if (!book) throw new Error("No book");
    try { return await run(book); } catch (error) {
      if (!isRepositoryLayoutError(error) || !error.healed) throw error;
      const { healed } = error;
      const entry: BookEntry = { ...book, root: healed.root, ...(healed.bookUid ? { bookUid: healed.bookUid } : {}) };
      const current = useSettingsStore.getState();
      current.patchSettings({ books: current.settings.books.map((candidate) => candidate.id === book.id ? entry : candidate) });
      return run(entry);
    }
  }

  async function refreshBookStructure() {
    if (!book) return;
    const repo = await currentRepo().catch(() => null);
    if (!repo || repo.cloneComplete !== true) return;
    setStructure(book.id, await buildLocalBookStructure(repo, book));
  }

  useEffect(() => { if (open) void refresh(); }, [open, book?.id, book?.owner, book?.repo, branch, currentAccountIdentity]);
  useEffect(() => {
    let cancelled = false;
    setTokenHealth(null);
    if (open && token && currentAccountIdentity && book && branch) {
      void readTokenHealth({ accountIdentity: currentAccountIdentity, token, owner: book.owner, repo: book.repo, branch }).then((health) => { if (!cancelled) setTokenHealth(health); });
    }
    return () => { cancelled = true; };
  }, [open, token, currentAccountIdentity, book?.owner, book?.repo, branch]);

  async function run(label: string, fn: () => Promise<string>) {
    setBusy(label);
    try {
      const result = await fn();
      toast({ title: result });
      await refreshBookStructure();
      await refresh();
    } catch (err) {
      toast({ title: t("repoStatus.actionFailed"), description: repositoryErrorDescription(err, t), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  }

  async function exportBackup() {
    if (!book) return;
    setBusy("backup");
    try {
      const snapshot = maintenance ?? (book && branch && currentAccountIdentity ? await lookupRepositoryMaintenanceTarget({ bookId: workingCopyOwnerId(book), owner: book.owner, repo: book.repo, branch, accountIdentity: currentAccountIdentity }) : null);
      if (!snapshot) throw new RepositoryMaintenanceError("NOT_FOUND");
      const { blob, receipt } = await createMaintenanceBackupBundle(snapshot.target);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${book.owner}-${book.repo}-working-copy.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setBackupReceipt(receipt);
      toast({ title: t("repoStatus.backupDone") });
    } catch (err) {
      toast({ title: t("repoStatus.actionFailed"), description: maintenanceErrorText(err), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  }

  async function removeLocal() {
    if (!book || !branch || !maintenance || !currentAccountIdentity) return;
    setBusy("remove-local");
    try {
      const result = await removeLocalWorkingCopy({ bookId: workingCopyOwnerId(book), owner: book.owner, repo: book.repo, branch, repoId: maintenance.target.repoId, accountIdentity: currentAccountIdentity, backupReceiptId: backupReceipt?.receiptId ?? "", confirmation: removeConfirmation });
      clearBook(book.id);
      toast({ title: t("repoStatus.removeLocalDone"), description: t("repoStatus.removeLocalResult", result) });
      setRemoveConfirmation("");
      await refresh();
    } catch (err) {
      toast({ title: t("repoStatus.actionFailed"), description: maintenanceErrorText(err), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  }

  async function recloneLocal() {
    if (!book || !token) return;
    setBusy("reclone");
    try {
      const current = await currentRepo().catch(() => null);
      if (!currentAccountIdentity) throw new Error(t("repoStatus.notCloned"));
      const result = await withHealedEntry((entry) => recloneLocalWorkingCopy({ bookId: workingCopyOwnerId(entry), book: entry, token, accountIdentity: currentAccountIdentity, branch: current?.branch, onProgress: (p) => setCloneProgress(book.id, p) }));
      setStructure(book.id, result.structure);
      toast({ title: t("repoStatus.recloneDone") });
      await refresh();
    } catch (err) {
      toast({ title: t("repoStatus.actionFailed"), description: maintenanceErrorText(err), variant: "destructive" });
    } finally {
      setCloneProgress(book.id, undefined);
      setBusy(null);
    }
  }

  async function forceReclone() {
    if (!book || !token || !branch || !currentAccountIdentity) return;
    setBusy("force-reclone");
    try {
      const result = await withHealedEntry((entry) => forceRecloneLocalWorkingCopy({ bookId: workingCopyOwnerId(entry), book: entry, token, accountIdentity: currentAccountIdentity, branch, confirmation: forceConfirmation, onProgress: (p) => setCloneProgress(book.id, p) }));
      setStructure(book.id, result.structure);
      setForceConfirmation("");
      toast({ title: t("repoStatus.recloneDone") });
      await refresh();
    } catch (err) {
      toast({ title: t("repoStatus.actionFailed"), description: maintenanceErrorText(err), variant: "destructive" });
    } finally { setBusy(null); }
  }

  async function restoreRecovery(recovery: LocalRepositoryRecovery) {
    if (!book || !branch) return;
    if (!window.confirm(t("repoStatus.restoreRecoveryConfirm", { date: new Date(recovery.createdAt).toLocaleString() }))) return;
    setBusy(`recovery-${recovery.id}`);
    try {
      if (!currentAccountIdentity) throw new Error(t("repoStatus.notCloned"));
      const result = await restoreRepositoryRecovery({ bookId: workingCopyOwnerId(book), owner: book.owner, repo: book.repo, branch, accountIdentity: currentAccountIdentity, recoveryId: recovery.id, entry: book });
      setStructure(book.id, result.structure);
      toast({ title: t("repoStatus.restoreRecoveryDone") });
      await refresh();
    } catch (err) {
      toast({ title: t("repoStatus.actionFailed"), description: maintenanceErrorText(err), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  }

  async function deleteRecovery(recovery: LocalRepositoryRecovery) {
    if (!currentAccountIdentity || !window.confirm(t("localFirst.deleteRecoveryConfirm", { date: new Date(recovery.createdAt).toLocaleString() }))) return;
    await run(`delete-recovery-${recovery.id}`, async () => {
      await deleteLocalRecoverySnapshot(recovery.id, captureRepositoryOperationScope());
      return t("localFirst.recoveryDeleted");
    });
  }

  function exportRecovery(recovery: LocalRepositoryRecovery) {
    const blob = new Blob([JSON.stringify(recovery, (_key, value) => value instanceof Blob ? { type: value.type, size: value.size } : value, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `narrarium-recovery-${new Date(recovery.createdAt).toISOString().replace(/[:.]/g, "-")}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] !w-[calc(100vw-1rem)] !max-w-2xl overflow-x-hidden overflow-y-auto p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>{t("repoStatus.title")}</DialogTitle>
        </DialogHeader>
        {!book ? <p className="text-sm text-muted-foreground">{t("repoStatus.noBook")}</p> : (
          <div className="min-w-0 space-y-4">
            <div className="rounded-xl border bg-muted/20 p-3 text-sm">
              <p className="break-all font-medium">{localOnly ? t("localFirst.deviceOnly") : `${book.owner}/${book.repo}`}</p>
               <p className="text-xs text-muted-foreground">{!status ? t("repoStatus.notCloned") : localOnly ? t("repoStatus.dirty", { count: status.dirty }) : t("repoStatus.summary", { dirty: status.dirty, ahead })}</p>
               {repoMeta && !localOnly && <p className="mt-1 text-xs text-muted-foreground">{t(remoteStatus === "changed" ? "repoStatus.behind" : remoteStatus === "checking" ? "repoStatus.checking" : remoteStatus === "unavailable" || remoteStatus === "unverified" ? (repoMeta.lastKnownChanged ? "repoStatus.staleChanged" : "repoStatus.unverified") : "repoStatus.clean")}</p>}
              {maintenance?.lifecycle && <p className="mt-1 text-xs font-medium">{t("repoStatus.lifecycle", { status: t(`repoStatus.lifecycleStates.${maintenance.lifecycle}`) })}</p>}
              {maintenance && <p className="mt-1 text-xs text-muted-foreground">{t("repoStatus.maintenanceCounts", { modified: maintenance.status.modified, new: maintenance.status.new, deleted: maintenance.status.deleted, commits: maintenance.unpushedCommits.length, recoveries: maintenance.recoveries.length, rewrites: maintenance.rewriteOperationCount })}</p>}
              {maintenance?.legacyCopies.length ? <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">{t("repoStatus.legacyCopies", { count: maintenance.legacyCopies.length })}</p> : null}
              {maintenanceError && <p className="mt-2 rounded border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive" role="alert">{maintenanceError}</p>}
              {cloneProgress && (
                <div className="mt-3 space-y-1">
                  <div className="h-2 overflow-hidden rounded-full bg-muted">
                    <div className="h-full bg-primary transition-all" style={{ width: `${cloneProgress.total ? Math.round((cloneProgress.done / cloneProgress.total) * 100) : 0}%` }} />
                  </div>
                  <p className="truncate text-xs text-muted-foreground">{t("repoStatus.cloneProgress", { done: cloneProgress.done, total: cloneProgress.total })} {cloneProgress.path ?? ""}</p>
                </div>
              )}
              {storage.usage && (
                <p className={storageHigh ? "mt-2 text-xs font-medium text-amber-800 dark:text-amber-300" : "mt-2 text-xs text-muted-foreground"}>{t("repoStatus.storage", { usage: formatBytes(storage.usage), quota: storage.quota ? formatBytes(storage.quota) : "n/d" })}{storageHigh ? ` · ${t("repoStatus.storageHigh")}` : ""}</p>
              )}
            </div>
            {remote !== "ready" && <p className="rounded-xl border border-dashed p-3 text-xs text-muted-foreground">{t(remote === "local" ? "localFirst.statusLocal" : remote === "offline" ? "localFirst.statusOffline" : "localFirst.statusNoCredential")}{remote === "no-credential" && <> <Link to="/app/settings/github" onClick={() => onOpenChange(false)} className="underline underline-offset-2">{t("localFirst.connectGitHub")}</Link></>}</p>}
            {!localOnly && <div className="rounded-xl border p-3 text-sm">
              <p className="font-medium">{t("repoStatus.tokenHealth")}</p>
              {tokenHealth && <p className="text-xs text-muted-foreground">{t(`repoStatus.tokenPermission.${tokenHealth.permissionStatus}`)}</p>}
              <p className="text-xs text-muted-foreground">{tokenHealth?.expiresAt ? t(`repoStatus.expiration.${tokenExpirationWarning(tokenHealth.expiresAt)}`, { date: new Date(tokenHealth.expiresAt).toLocaleDateString() }) : t("repoStatus.expiration.unknown")}</p>
              <Button className="mt-2" size="sm" variant="outline" disabled={maintenanceNetworkDisabled || !token || !branch} onClick={() => void run("token-health", async () => {
                if (!book || !branch || !currentAccountIdentity) throw new Error(t("repoStatus.notCloned"));
                const health = await checkRepositoryTokenHealth({ owner: book.owner, repo: book.repo, branch, accountIdentity: currentAccountIdentity, token });
                setTokenHealth(health);
                return t("repoStatus.tokenHealthy");
              })}>{busy === "token-health" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <ShieldCheck className="mr-1 h-4 w-4" />}{t("repoStatus.checkToken")}</Button>
            </div>}
            {!localOnly && <div className="grid gap-2 sm:grid-cols-3">
              <Button variant="outline" className="sm:col-span-3" disabled={maintenanceNetworkDisabled} onClick={() => void run("recover-lifecycle", async () => {
                if (!book || !branch || !currentAccountIdentity) throw new Error(t("repoStatus.notCloned"));
                 const result = await ensureLocalBookStructure({ bookId: workingCopyOwnerId(book), book, token, accountIdentity: currentAccountIdentity, branch, onProgress: (p) => setCloneProgress(book.id, p) });
                 if (result.meta.cloneComplete !== true) throw new Error(t("repoStatus.incomplete"));
                 setStructure(book.id, result.structure);
                return result.meta.cloneComplete ? t("repoStatus.remoteUpToDate") : t("repoStatus.incomplete");
              })}>{busy === "recover-lifecycle" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-1 h-4 w-4" />}{t("repoStatus.retryRecovery")}</Button>
              <Button className="sm:col-span-3" disabled={networkDisabled} onClick={() => { onOpenChange(false); void triggerCurrentRepositorySync(); }}><RefreshCcw className="mr-1 h-4 w-4" />{t("repoStatus.sync")}</Button>
              <Button variant="outline" disabled={networkDisabled} onClick={() => void run("fetch", async () => {
                 const result = await fetchRemoteStatus({ ...await exactTarget(), token });
                return result.changed ? t("repoStatus.remoteChanged") : t("repoStatus.remoteUpToDate");
              })}>{busy === "fetch" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <RefreshCcw className="mr-1 h-4 w-4" />}{t("repoStatus.fetch")}</Button>
              <Button variant="outline" disabled={networkDisabled} onClick={() => void run("pull", async () => {
                if ((dirtyFiles.length || ahead) && !window.confirm(t("repoStatus.pullRemoteWinsConfirm"))) return t("repoStatus.cancelled");
                 const target = await exactTarget();
                 const destructive = dirtyFiles.length > 0 || ahead > 0;
                 const result = await pullRemoteChanges({ ...target, token, ...(destructive ? { mode: "remote-wins" as const, confirmed: true } : {}) });
                return t("repoStatus.pullDone", { count: result.updated });
              })}>{busy === "pull" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <GitPullRequest className="mr-1 h-4 w-4" />}{t("repoStatus.pull")}</Button>
              <Button variant="outline" disabled={networkDisabled || ahead === 0} onClick={() => { onOpenChange(false); void triggerCurrentRepositorySync(); }}><UploadCloud className="mr-1 h-4 w-4" />{t("repoStatus.push")}</Button>
            </div>}
            <Button variant="outline" className="w-full" disabled={disabled} onClick={() => void exportBackup()}>{busy === "backup" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}{t("repoStatus.exportBackup")}</Button>
            {recoveries.length > 0 && (
              <div className="space-y-2 rounded-xl border p-3">
                <p className="text-sm font-medium">{t("repoStatus.recoverySnapshots")}</p>
                {recoveries.map((recovery) => (
                  <div key={recovery.id} className="flex flex-col gap-2 rounded border p-2 text-xs sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0"><p>{new Date(recovery.createdAt).toLocaleString()}</p><p className="break-words text-muted-foreground">{recovery.reason}</p></div>
                    <div className="flex flex-wrap gap-1"><Button size="sm" variant="outline" disabled={!!busy || !operationalReady} onClick={() => void restoreRecovery(recovery)}>{busy === `recovery-${recovery.id}` ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-1 h-4 w-4" />}{t("repoStatus.restoreRecovery")}</Button><Button size="sm" variant="outline" disabled={!!busy} onClick={() => exportRecovery(recovery)}>{t("localFirst.exportRecovery")}</Button><Button size="sm" variant="outline" disabled={!!busy} onClick={() => void deleteRecovery(recovery)}>{t("localFirst.deleteRecovery")}</Button></div>
                  </div>
                ))}
              </div>
            )}
             {remoteStatus === "changed" && <div className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3">
              <p className="text-sm font-medium">{t("repoStatus.repairTitle")}</p>
              <p className="text-xs text-muted-foreground">{t("repoStatus.repairDescription")}</p>
              <Button variant="outline" className="w-full" disabled={networkDisabled} onClick={() => void run("resync-local", async () => {
                if (!window.confirm(t("repoStatus.resyncLocalConfirm"))) return t("repoStatus.cancelled");
                 const result = await overwriteRemoteWithLocal({ ...await exactTarget(), token, confirmed: true });
                return t("repoStatus.resyncLocalDone", { count: result.files });
              })}>{busy === "resync-local" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <ShieldCheck className="mr-1 h-4 w-4" />}{t("repoStatus.resyncLocal")}</Button>
             </div>}
            <div className="grid gap-2 sm:grid-cols-2">
              {!localOnly && <Button variant="outline" disabled={maintenanceNetworkDisabled} onClick={() => void recloneLocal()}>{busy === "reclone" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-1 h-4 w-4" />}{t("repoStatus.reclone")}</Button>}
              <Button variant="destructive" disabled={disabled || !maintenance || (!maintenance.removalPending && !backupReceipt) || removeConfirmation !== `REMOVE ${book.owner}/${book.repo}`} onClick={() => void removeLocal()}>{busy === "remove-local" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Trash2 className="mr-1 h-4 w-4" />}{maintenance?.removalPending ? t("repoStatus.resumeRemoval") : t("repoStatus.removePermanently")}</Button>
            </div>
            {branch && !localOnly && <div className="space-y-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-xs">
              <p className="font-medium text-destructive">{t("repoStatus.forceRecloneTitle")}</p>
              <p className="text-muted-foreground">{t("repoStatus.forceRecloneDescription")}</p>
              <p className="break-all font-mono">FORCE RECLONE {book.owner}/{book.repo}#{branch}</p>
              <Input value={forceConfirmation} onChange={(event) => setForceConfirmation(event.target.value)} aria-label={t("repoStatus.forceRecloneConfirmation")} placeholder={t("repoStatus.forceRecloneConfirmation")} disabled={!!busy} />
              <Button className="w-full" variant="destructive" disabled={maintenanceNetworkDisabled || forceConfirmation !== `FORCE RECLONE ${book.owner}/${book.repo}#${branch}`} onClick={() => void forceReclone()}>{busy === "force-reclone" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-1 h-4 w-4" />}{t("repoStatus.forceReclone")}</Button>
            </div>}
            {maintenance && (maintenance.repository || maintenance.removalPending) && <div className="space-y-2 rounded-xl border border-destructive/30 p-3 text-xs">
              <p className="font-medium">{t("repoStatus.removeSummary", { modified: maintenance.status.modified, new: maintenance.status.new, deleted: maintenance.status.deleted, commits: maintenance.unpushedCommits.length, recoveries: maintenance.recoveries.length, rewrites: maintenance.rewriteOperationCount, lifecycle: t(`repoStatus.lifecycleStates.${maintenance.lifecycle}`) })}</p>
              {sharedEntries.length > 0 && <p role="note" className="font-medium text-destructive">{t("repoStatus.removeShared", { names: sharedEntries.map((entry) => entry.name).join(", ") })}</p>}
              <p className="text-muted-foreground">{t("repoStatus.recoveryPreserved")}</p>
              {!backupReceipt && !maintenance.removalPending && <p className="font-medium text-amber-800 dark:text-amber-300">{t("repoStatus.backupRequired")}</p>}
              {maintenance.removalPending && <p className="font-medium text-amber-800 dark:text-amber-300">{t("repoStatus.removalPending")}</p>}
              <Input value={removeConfirmation} onChange={(event) => setRemoveConfirmation(event.target.value)} placeholder={t("repoStatus.removeConfirmation", { value: `REMOVE ${book.owner}/${book.repo}` })} disabled={disabled} />
            </div>}
            <div className="space-y-2 rounded-xl border p-3">
              <p className="text-sm font-medium">{t("repoStatus.diagnostics")}</p>
              {diagnostics.length ? (
                <div className="max-h-56 space-y-1 overflow-auto text-xs">
                  {diagnostics.map((entry) => (
                    <div key={entry.id} className="rounded border px-2 py-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={entry.outcome === "failure" ? "rounded-full border border-destructive/40 bg-destructive/10 px-2 py-0.5 font-medium uppercase text-destructive" : "rounded-full border bg-muted px-2 py-0.5 font-medium uppercase text-muted-foreground"}>{entry.outcome}</span>
                        <span className="font-medium">{entry.operation}</span>
                        <span>{entry.stage}</span>
                        <span className="text-muted-foreground">{new Date(entry.createdAt).toLocaleString()}</span>
                      </div>
                      <p className="mt-1 text-muted-foreground">{entry.errorKind ?? t("repoStatus.diagnosticNoError")} · {entry.durationMs ?? 0} ms{entry.fileCount !== undefined ? ` · ${entry.fileCount} files` : ""}{entry.byteCount !== undefined ? ` · ${formatBytes(entry.byteCount)}` : ""}{entry.httpStatus !== undefined ? ` · HTTP ${entry.httpStatus}` : ""}{entry.retryable !== undefined ? ` · ${entry.retryable ? t("repoStatus.diagnosticRetryable") : t("repoStatus.diagnosticNotRetryable")}` : ""}{entry.commitShaPrefix ? ` · ${entry.commitShaPrefix}` : ""}</p>
                    </div>
                  ))}
                </div>
              ) : <p className="text-sm text-muted-foreground">{t("repoStatus.noDiagnostics")}</p>}
            </div>
            <div className="space-y-2 rounded-xl border p-3">
              <p className="text-sm font-medium">{t("repoStatus.localChanges")}</p>
              {dirtyFiles.length ? (
                <div className="space-y-2">
                  {draftDirtyFiles.length > 0 && (
                    <div className="space-y-2 rounded-lg border bg-muted/20 p-2 text-xs">
                      <p className="text-muted-foreground">{t("repoStatus.draftRestoreHelp")}</p>
                      <p className="text-muted-foreground">{t("repoStatus.draftRestoreSummary", { selected: selectedDraftPaths.length, kept: Math.max(draftDirtyFiles.length - selectedDraftPaths.length, 0) })}</p>
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" size="sm" variant="outline" disabled={disabled || draftDirtyFiles.length === 0} onClick={() => setSelectedDraftPaths(draftDirtyFiles.map((file) => file.path))}>{t("repoStatus.selectAllDrafts")}</Button>
                        <Button type="button" size="sm" variant="outline" disabled={disabled || selectedDraftPaths.length === 0} onClick={() => setSelectedDraftPaths([])}>{t("repoStatus.clearDraftSelection")}</Button>
                        <Button type="button" size="sm" variant="outline" disabled={disabled || selectedDraftPaths.length === 0} onClick={() => restoreNeedsGitHub(draftDirtyFiles, selectedDraftPaths) || void run("restore-drafts", async () => {
                          const repo = await currentRepo();
                          if (!repo) throw new Error(t("repoStatus.notCloned"));
                          if (!currentAccountIdentity || !book) throw new Error(t("repoStatus.notCloned"));
                          const result = await restoreLocalFilesToBase({ repoId: repo.id, bookId: workingCopyOwnerId(book), owner: repo.owner, repo: repo.repo, branch: repo.branch, accountIdentity: currentAccountIdentity, paths: selectedDraftPaths, token: token || undefined });
                          setSelectedDraftPaths([]);
                          return t("repoStatus.restoreSelectedDraftsDone", { count: result.restored });
                        })}><RotateCcw className="mr-1 h-4 w-4" />{t("repoStatus.restoreSelectedDrafts")}</Button>
                      </div>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" disabled={disabled || dirtyFiles.length === 0} onClick={() => setSelectedRestorePaths(dirtyFiles.map((file) => file.path))}>{t("localFirst.selectAll")}</Button>
                    <Button type="button" size="sm" variant="outline" disabled={disabled || selectedRestorePaths.length === 0} onClick={() => setSelectedRestorePaths([])}>{t("localFirst.clearSelection")}</Button>
                    <Button type="button" size="sm" variant="outline" disabled={disabled || selectedRestorePaths.length === 0} onClick={() => {
                      if (restoreNeedsGitHub(dirtyFiles, selectedRestorePaths)) return;
                      void run("restore-files", async () => {
                        const repo = await currentRepo();
                        if (!repo || !book || !currentAccountIdentity) throw new Error(t("repoStatus.notCloned"));
                        const result = await restoreLocalFilesToBase({ repoId: repo.id, bookId: workingCopyOwnerId(book), owner: repo.owner, repo: repo.repo, branch: repo.branch, accountIdentity: currentAccountIdentity, paths: selectedRestorePaths, token: token || undefined });
                        // Undoing only new files leaves nothing to commit.
                        await commitLocalChanges({ ...await exactTarget() }, "Restore selected files").catch((error: unknown) => {
                          if (!(error instanceof Error && error.message === "No local changes to commit.")) throw error;
                        });
                        setSelectedRestorePaths([]);
                        return t("localFirst.restoredFiles", { count: result.restored });
                      });
                    }}>{t("localFirst.restoreSelected")}</Button>
                  </div>
                  <div className="max-h-[32rem] min-w-0 space-y-2 overflow-y-auto text-xs">
                    {dirtyFiles.map((file) => {
                      return (
                        <div key={file.path} className="min-w-0 rounded border px-2 py-2">
                          <label className="flex min-w-0 items-start gap-2">
                            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={selectedRestorePaths.includes(file.path)} onChange={(event) => setSelectedRestorePaths((current) => event.target.checked ? [...current, file.path] : current.filter((path) => path !== file.path))} aria-label={t("localFirst.selectForRestore", { path: file.path })} />
                          <span className="w-16 shrink-0 uppercase text-muted-foreground">{file.status}</span>
                          <span className="min-w-0 flex-1 break-all font-mono">{file.path}</span>
                          </label>
                          <Button type="button" size="sm" variant="ghost" className="mt-1 h-7 px-2 text-xs" onClick={() => setExpandedDiffPaths((current) => current.includes(file.path) ? current.filter((path) => path !== file.path) : [...current, file.path])}>{expandedDiffPaths.includes(file.path) ? t("localFirst.hideDiff") : t("localFirst.showDiff")}</Button>
                          <div className="mt-2"><PendingFileDiff file={file} token={token} owner={book?.owner ?? ""} repo={book?.repo ?? ""} expanded={expandedDiffPaths.includes(file.path)} remote={remote} /></div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : <p className="text-sm text-muted-foreground">{t("repoStatus.noLocalChanges")}</p>}
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input value={message || defaultMessage} onChange={(event) => setMessage(event.target.value)} placeholder={t("repoStatus.commitMessage")} disabled={disabled || dirtyFiles.length === 0} />
                <Button disabled={disabled || dirtyFiles.length === 0} onClick={() => void run("commit", async () => {
                   await commitLocalChanges(await exactTarget(), message || defaultMessage);
                  setMessage("");
                  return t("repoStatus.commitDone");
                })}>{busy === "commit" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <GitCommit className="mr-1 h-4 w-4" />}{t("repoStatus.commit")}</Button>
              </div>
            </div>
            <div className="space-y-2 rounded-xl border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">{t("repoStatus.history")}</p>
                <div className="flex flex-wrap gap-1">
                  {LOG_FILTERS.map((filter) => (
                    <button
                      key={filter}
                      type="button"
                      onClick={() => setLogFilter(filter)}
                      className={logFilter === filter ? "rounded-full bg-primary px-2 py-0.5 text-xs font-medium uppercase text-primary-foreground" : "rounded-full border px-2 py-0.5 text-xs uppercase text-muted-foreground hover:bg-muted"}
                    >
                      {filter === "all" ? t("repoStatus.logAll") : logKindLabel(t, filter)}
                    </button>
                  ))}
                </div>
              </div>
              {visibleLogs.length ? (
                <div className="max-h-48 space-y-1 overflow-auto text-xs">
                  {visibleLogs.map((log) => (
                    <div key={log.id} className="rounded border px-2 py-1">
                      <div className="mb-1 flex flex-wrap items-center gap-2">
                        <span className={`rounded-full border px-2 py-0.5 text-xs font-medium uppercase ${logTone(log.kind)}`}>{logKindLabel(t, log.kind)}</span>
                        <span className="text-xs text-muted-foreground">{new Date(log.createdAt).toLocaleString()}</span>
                      </div>
                      <p className="break-words text-xs">{log.message}</p>
                    </div>
                  ))}
                </div>
              ) : <p className="text-sm text-muted-foreground">{t("repoStatus.noHistory")}</p>}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
