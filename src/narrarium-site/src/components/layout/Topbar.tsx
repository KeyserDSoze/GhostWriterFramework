import { Activity, ArrowLeftRight, RefreshCw, BookOpen, CircleAlert, Cloud, Coins, Eye, EyeOff, GitCommit, GitPullRequest, Github, HelpCircle, History, Keyboard, Languages, LifeBuoy, Menu, Moon, NotebookPen, PanelRight, RefreshCcw, Search, Settings, Sun, Volume2, Wand2, Ellipsis } from "lucide-react";
import { workingCopyOwnerId } from "@/repository/bookLocator";
import { isMacPlatform } from "@/annotations/shortcutLabel";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { useAuthStore } from "@/store/authStore";
import { useLocation, useNavigate } from "react-router-dom";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSettingsStore } from "@/store/settingsStore";
import { useBooksStore } from "@/store/booksStore";
import { useUiStore } from "@/store/uiStore";
import { useLlmDebugStore } from "@/debug/llmDebugStore";
import { markRepositoryInSync, runRepositoryOperation, sameRepositorySyncTarget, startRecoveryRun, triggerCurrentRepositorySync, useRegisterRepositorySync, useRepositorySyncStore, type RepositorySyncConflictRequest, type RepositorySyncReason } from "@/store/repositorySyncStore";
import { useRepositorySyncState } from "@/store/repositorySyncState";
import { speakText, type SpeechController } from "@/assistant/speech";
import { useToast } from "@/components/ui/use-toast";
import { useSettings } from "@/drive/useSettings";
import { parseAppRoute } from "@/assistant/context";
import { getLocalRepositoryStatusSnapshot, listUnpushedLocalCommits } from "@/repository/localRepository";
import { pillOfCopy, pillOfSyncState, pillText, shownPill, type RepositoryPill } from "@/components/layout/repositoryPill";
import { RecoveryCancelledError, RecoveryStepError } from "@/repository/recoveryRun";
import { recoveryFetch, reportSyncProgress } from "@/repository/recoveryTransfer";
import type { ConflictApplyControl, ConflictApplyOutcome, ConflictPreflightOutcome, ConflictRecoveryOutcome } from "@/components/repository/RepositorySyncConflictDialog";
import { isRepositoryError, repositoryErrorDescription } from "@/repository/repositoryError";
import { BranchNameTakenError, commitLocalChanges, estimateRecloneFromGitHub, fetchRemoteStatus, overwriteRemoteWithLocal, pullRemoteChanges, recloneLocalWorkingCopy, RepositorySyncChoiceStaleError, RepositorySyncConflictError, syncFullRepository, type ExactRepositoryTarget, type RepositorySyncConflictChoice, type RepositorySyncConflict, type RepositorySyncConflictResolution, type RepositorySyncStep } from "@/repository/repositoryService";
import { bookStorageMode, resolveBookToken } from "@/types/settings";
import { resolveAuthoritativeBranch } from "@/github/branchRules";
import { useTheme } from "./ThemeProvider";
import { SUPPORTED_LANGUAGES } from "@/i18n";
import { useNavigationHistoryStore } from "@/store/navigationHistoryStore";
import { resolveContextualNavigation } from "@/lib/contextualNavigation";
import { useCurrentObjectPendingCommit } from "@/hooks/useCurrentObjectPendingCommit";
import { useAutopilotStore } from "@/autopilot/store";
import { useAppUpdateStore } from "@/store/appUpdateStore";
import { activateAvailableUpdate } from "@/pwa";
import { UpdateChip } from "@/components/layout/UpdateChip";
import { KeyboardShortcutsDialog } from "@/components/layout/KeyboardShortcutsDialog";
import { SyncStatusIndicator } from "@/components/layout/SyncStatusIndicator";
import { triggerCurrentSave } from "@/store/saveStore";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { useGitHubRemoteAvailability } from "@/github/remoteAvailability";
import "@/i18n/localFirst";
import "@/i18n/shell";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { adoptRememberedBranches, bookAutoSyncMode, bookPublishesOnOfficialCheckpoints, bookRepositorySyncCadence, recordOpenedBranch } from "@/branches/memory";
import { useBranchAutoSync } from "@/branches/useBranchAutoSync";
import { BranchButton } from "@/components/branches/BranchButton";
import { setOpenBook } from "@/branches/openBook";
import { requestCopilot } from "@/assistant/composerRequest";
import { useAssistantStore } from "@/assistant/store";

// The repository status is opened from its menu or from a page: its code and its texts load then, not with the shell of every page.
const RepositoryStatusDialog = lazy(() => import("@/components/repository/RepositoryStatusDialog").then((module) => ({ default: module.RepositoryStatusDialog })));
// The switcher of branches loads when it is opened, and what the automatic sync did when the menu of the pill opens: the top bar carries only the button.
const BranchSwitcherDialog = lazy(() => import("@/components/branches/BranchSwitcherDialog").then((module) => ({ default: module.BranchSwitcherDialog })));
const AutoSyncStatus = lazy(() => import("@/components/branches/AutoSyncStatus").then((module) => ({ default: module.AutoSyncStatus })));
// What a phone keeps out of the top bar (the costs, the branch, the repository, the panels, the update) is one tap away in this sheet: its chrome loads when it is opened.
const MoreSheet = lazy(() => import("@/components/layout/MoreSheet"));
const CostsIndicator = lazy(() => import("@/components/costs/CostsIndicator").then((module) => ({ default: module.CostsIndicator })));
// The resolver of the conflicts of a sync, its texts and its comparison of the two versions load when a sync finds files changed on both sides.
const RecoveryDetailsDialog = lazy(() => import("@/components/repository/RecoveryDetailsDialog").then((module) => ({ default: module.RecoveryDetailsDialog })));
const RepositorySyncConflictDialog = lazy(() => import("@/components/repository/RepositorySyncConflictDialog").then((module) => ({ default: module.RepositorySyncConflictDialog })));

/** The list a dialog of recovery holds while no file is known to conflict: one array for ever, so the dialog does not see a new list at every draw. */
const NO_CONFLICTS: RepositorySyncConflict[] = [];

function initials(name: string | undefined): string {
  if (!name) return "?";
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");
}

export function ownsCompletedSpeechController(current: SpeechController | null, completed: SpeechController, currentGeneration: number, completedGeneration: number): boolean {
  return current === completed && currentGeneration === completedGeneration;
}

export function Topbar({ onOpenMobileNav }: { onOpenMobileNav: () => void }) {
  const { t, i18n } = useTranslation();
  const { user } = useAuthStore();
  const { settings, patchSettings } = useSettingsStore();
  const { save } = useSettings();
  const { theme, toggle: toggleTheme } = useTheme();
  const cloneProgress = useBooksStore((s) => s.cloneProgress);
  const workingBranches = useBooksStore((s) => s.workingBranches);
  const structures = useBooksStore((s) => s.structures);
  const setStructure = useBooksStore((s) => s.setStructure);
  const setCloneProgress = useBooksStore((s) => s.setCloneProgress);
  const { floatingHidden, toggleFloating } = useUiStore();
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const setSidebarCollapsed = useUiStore((s) => s.setSidebarCollapsed);
  const dossierColumnHidden = useUiStore((s) => s.dossierColumnHidden);
  const setDossierColumnHidden = useUiStore((s) => s.setDossierColumnHidden);
  const setDossierSearchOpen = useUiStore((s) => s.setDossierSearchOpen);
  const setQuickJumpOpen = useUiStore((s) => s.setQuickJumpOpen);
  const setNotesOpen = useUiStore((s) => s.setNotesOpen);
  const setDebugOpen = useUiStore((s) => s.setDebugOpen);
  const debugCount = useLlmDebugStore((s) => s.entries.length);
  const debugStorageError = useLlmDebugStore((s) => s.storageError);
  const updateWorker = useAppUpdateStore((s) => s.worker);
  const updateVersion = useAppUpdateStore((s) => s.version);
  const { toast } = useToast();
  // The check by hand: it runs now and answers in words (a chunk that loads when it is asked for).
  const checkForUpdatesNow = () => import("@/components/pwa/checkNow").then((module) => module.checkForUpdatesAndSay(t));
  const navigate = useNavigate();
  const location = useLocation();
  const speechRef = useRef<SpeechController | null>(null);
  const speechGenerationRef = useRef(0);
  const [repoStatus, setRepoStatus] = useState<RepositoryPill>({ key: "", label: "", tone: "none", copy: false });
  const [localRepositoryChanges, setLocalRepositoryChanges] = useState(0);
  const [repositoryStatusError, setRepositoryStatusError] = useState(false);
  // Read again at once after a sync or a Git action, without waiting for the next look.
  const [statusTick, setStatusTick] = useState(0);
  const refreshRepositoryStatus = useCallback(() => setStatusTick((tick) => tick + 1), []);
  // The branch on the screen was made on this device and is not on GitHub yet.
  const [branchPending, setBranchPending] = useState(false);
  // What was spent today and this month: its code loads once the page is drawn and the browser is idle, never with the bar.
  const [costsShown, setCostsShown] = useState(false);
  useEffect(() => {
    const show = () => setCostsShown(true);
    if (typeof window.requestIdleCallback === "function") {
      const handle = window.requestIdleCallback(show, { timeout: 3000 });
      return () => window.cancelIdleCallback(handle);
    }
    const timer = window.setTimeout(show, 200);
    return () => window.clearTimeout(timer);
  }, []);
  const [branchDialogOpen, setBranchDialogOpen] = useState(false);
  const [branchDialogLoaded, setBranchDialogLoaded] = useState(false);
  if (branchDialogOpen && !branchDialogLoaded) setBranchDialogLoaded(true);
  const [repoDialogOpen, setRepoDialogOpen] = useState(false);
  const [repoDialogLoaded, setRepoDialogLoaded] = useState(false);
  if (repoDialogOpen && !repoDialogLoaded) setRepoDialogLoaded(true);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // Below sm the bar holds the essentials only: the menu, the title, the one status indicator and «More», which opens the rest (glance, more, detail).
  const phone = useMediaQuery("(max-width: 639px)");
  const [moreOpen, setMoreOpen] = useState(false);
  const [moreLoaded, setMoreLoaded] = useState(false);
  if (moreOpen && !moreLoaded) setMoreLoaded(true);
  useEffect(() => { if (!phone) setMoreOpen(false); }, [phone]);
  const syncConflict = useRepositorySyncStore((state) => state.conflict);
  const setSyncConflict = useRepositorySyncStore((state) => state.setConflict);
  const syncState = useRepositorySyncState();
  const lastRecovery = useRepositorySyncStore((store) => store.recovery);
  const [recoveryDetailsOpen, setRecoveryDetailsOpen] = useState(false);
  const [conflictDialogOpen, setConflictDialogOpen] = useState(Boolean(syncConflict));
  const [recoveryTarget, setRecoveryTarget] = useState<ExactRepositoryTarget | null>(null);
  // The conflict the open window shows stays in it until it is closed: a sync that ends well clears the conflict from the store at once (the banner and the pill
  // must not wait), and the window keeps what it was settling to tell what came of it.
  const [heldConflict, setHeldConflict] = useState<RepositorySyncConflictRequest | null>(null);
  const closeConflictDialog = () => { setConflictDialogOpen(false); setRecoveryTarget(null); setHeldConflict(null); };
  // A conflict an automatic sync found is not thrown at the author in the middle of their writing: the banner tells them, and opens it on a click.
  const quietConflict = useRef<RepositorySyncConflictError | null>(null);
  useEffect(() => { if (syncConflict && syncConflict.error !== quietConflict.current) setConflictDialogOpen(true); }, [syncConflict]);
  useEffect(() => {
    const openRepositoryStatus = () => setRepoDialogOpen(true);
    const openRepositoryConflicts = (event: Event) => {
      const state = useRepositorySyncStore.getState();
      const target = event instanceof CustomEvent && event.detail?.target ? event.detail.target as ExactRepositoryTarget : state.conflict?.target ?? state.current?.target ?? null;
      if (!target) return;
      setRecoveryTarget(target);
      setConflictDialogOpen(true);
    };
    window.addEventListener("narrarium:open-repository-status", openRepositoryStatus);
    window.addEventListener("narrarium:open-repository-conflicts", openRepositoryConflicts);
    return () => {
      window.removeEventListener("narrarium:open-repository-status", openRepositoryStatus);
      window.removeEventListener("narrarium:open-repository-conflicts", openRepositoryConflicts);
    };
  }, []);
  const [repoActionBusy, setRepoActionBusy] = useState<string | null>(null);
  const previousDocument = useNavigationHistoryStore((s) => s.previous);
  const route = parseAppRoute(location.pathname);
  const currentBookId = "bookId" in route ? route.bookId : undefined;
  const currentBook = currentBookId ? settings.books.find((entry) => entry.id === currentBookId) : undefined;
  const currentStructure = currentBookId ? structures[currentBookId] : undefined;
  // The same rule as the pages of the book (`useWorkingBranch`): without an account, the branch of the copy it opened, never none.
  const currentBranch = currentBook ? resolveAuthoritativeBranch({
    activeBranch: currentBook.activeBranch,
    workingBranch: workingBranches[currentBook.id],
    loadedBranch: currentStructure?.loadedBranch,
    defaultBranch: currentStructure?.defaultBranch,
    userEmail: user?.email,
  }).branch : undefined;
  const currentToken = currentBook ? resolveBookToken(currentBook, settings) : "";
  const currentBookIsLocal = Boolean(currentBook && bookStorageMode(currentBook) === "local-only");
  const remote = useGitHubRemoteAvailability(currentBook, currentToken);
  const currentAccountIdentity = localWorkspaceScope();
  const repositoryTarget = currentBook && currentBranch && currentAccountIdentity ? { bookId: workingCopyOwnerId(currentBook), owner: currentBook.owner, repo: currentBook.repo, branch: currentBranch, accountIdentity: currentAccountIdentity } : null;
  const matchingConflict = syncConflict && repositoryTarget && sameRepositorySyncTarget(syncConflict.target, repositoryTarget) ? syncConflict : null;
  const shownConflict = matchingConflict ?? (conflictDialogOpen ? heldConflict : null);
  const recoveryDialogTarget = shownConflict?.target ?? recoveryTarget;
  useEffect(() => { if (matchingConflict && conflictDialogOpen) setHeldConflict(matchingConflict); }, [matchingConflict, conflictDialogOpen]);
  const currentObjectNavigation = resolveContextualNavigation(currentStructure, location.pathname, currentBookId);
  const pendingCurrentObject = useCurrentObjectPendingCommit({
    book: currentBook,
    branch: currentBranch ?? "",
    paths: currentObjectNavigation.currentFilePaths,
  });
  const readerSettingsState = route.kind === "reader" ? { returnTo: location.pathname } : undefined;
  const currentStructureLoaded = Boolean(currentStructure);
  const syncCadence = currentBook ? bookRepositorySyncCadence(settings, currentBook) : "off";
  const autoSyncMode = currentBook ? bookAutoSyncMode(settings, currentBook) : "off";
  const publishOnOfficialCheckpoints = currentBook ? bookPublishesOnOfficialCheckpoints(settings, currentBook) : false;

  // Entering a book takes the branch chosen last on another device since it was open here; while it is on the screen, nothing moves it.
  useEffect(() => {
    if (!currentBookId) return;
    const loaded = useSettingsStore.getState().settings;
    const adopted = adoptRememberedBranches(loaded, { only: currentBookId });
    if (adopted !== loaded) patchSettings({ books: adopted.books });
  }, [currentBookId, patchSettings]);
  useEffect(() => {
    setOpenBook(currentBookId && currentStructureLoaded ? currentBookId : null);
  }, [currentBookId, currentStructureLoaded]);
  // A branch opened here for the first time joins the branches of the book that every device knows.
  const loadedBranch = currentStructure?.loadedBranch;
  useEffect(() => {
    const loaded = useSettingsStore.getState().settings;
    const book = loaded.books.find((entry) => entry.id === currentBookId);
    const patch = book && loadedBranch ? recordOpenedBranch(loaded, book, loadedBranch, new Date().toISOString()) : null;
    if (!patch) return;
    patchSettings(patch);
    void save().catch(() => undefined);
  }, [currentBookId, loadedBranch, patchSettings, save]);

  // The status reads the working copy of the book, branch and account on the screen, and only those values restart it: a change of the settings or the
  // progress of another book does not throw away a read under way (on a big book a read takes a while, and restarting it kept the pill from ever updating).
  const statusOwner = currentBook?.owner ?? "";
  const statusRepo = currentBook?.repo ?? "";
  const statusKey = currentBookId ? [currentBookId, statusOwner, statusRepo, currentBranch ?? "", currentAccountIdentity].join("\n") : "";
  const bookProgress = currentBookId ? cloneProgress[currentBookId] : undefined;
  const bookOpenFailed = useBooksStore((s) => Boolean(currentBookId && s.errors[currentBookId]));
  // «No local copy» is said once the book has finished opening: until then its copy may simply not be read yet.
  const bookSettled = currentStructureLoaded || bookOpenFailed;
  useEffect(() => {
    const bookId = currentBookId;
    if (!bookId) return;
    const key = statusKey;
    let cancelled = false;
    let reading = false;
    const show = (pill: Omit<RepositoryPill, "key">) => { if (!cancelled) setRepoStatus({ key, ...pill }); };
    async function refresh() {
      if (bookProgress) {
        const percent = bookProgress.total ? Math.round((bookProgress.done / bookProgress.total) * 100) : 0;
        const label = bookProgress.phase === "migrating" ? t("repoStatus.migrating") : bookProgress.phase === "finalizing" ? t("repoStatus.finalizing") : t("repoStatus.cloning", { percent });
        show({ label, tone: "offline", copy: false });
        return;
      }
      // One read at a time: a slow working copy is never read twice at once.
      if (reading || !currentBranch) return;
      reading = true;
      try {
        const snapshot = await getLocalRepositoryStatusSnapshot(statusOwner, statusRepo, currentBranch, currentAccountIdentity);
        if (cancelled) return;
        if (!snapshot) {
          if (bookSettled) show({ label: t("repoStatus.notCloned"), tone: "offline", copy: false });
          if (!cancelled) { setLocalRepositoryChanges(0); setRepositoryStatusError(false); }
          return;
        }
        const { meta: repo, status } = snapshot;
        if (!cancelled) { setLocalRepositoryChanges(status.dirty + status.ahead); setRepositoryStatusError(false); }
        setBranchPending(Boolean(repo.pendingBranch));
        if (!currentBookIsLocal && status.ahead > 0) {
          const commits = await listUnpushedLocalCommits(repo.id).catch(() => []);
          const oldest = commits[0];
          const oldMs = oldest ? Date.now() - new Date(oldest.createdAt).getTime() : 0;
          const shouldNotify = status.ahead >= 3 || oldMs > 24 * 60 * 60 * 1000;
          if (shouldNotify && !cancelled) {
            const noticeKey = `narrarium-unpushed-warning-${bookId}-${status.ahead}-${oldest?.id ?? "none"}`;
            if (!sessionStorage.getItem(noticeKey)) {
              sessionStorage.setItem(noticeKey, "1");
              toast({ title: t("repoStatus.unpushedNotice", { count: status.ahead }) });
            }
          }
        }
        show({ ...pillOfCopy(repo, status, currentBookIsLocal, t), copy: true });
      } catch {
        // Never leave a stale clean-looking pill as the only truth. The banner uses this same snapshot source to make the failure visible.
        if (!cancelled) {
          setRepositoryStatusError(true);
          show({ label: t("repoStatus.unverified"), tone: "offline", copy: false });
        }
      } finally {
        reading = false;
      }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2500);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [bookProgress, bookSettled, currentAccountIdentity, currentBookId, currentBookIsLocal, currentBranch, settings.ui.language, statusKey, statusOwner, statusRepo, statusTick, t, toast]);

  // Branch status (the remote list and safe pulls) still follows its own open/focus policy. The new repository cadence only batches publication of local work.
  useBranchAutoSync({
    bookId: currentBook && !currentBookIsLocal ? currentBook.id : undefined,
    loadedBranch,
    ready: remote === "ready",
    mode: autoSyncMode,
  });

  async function changeLanguage(code: "en" | "it") {
    await i18n.changeLanguage(code);
    patchSettings({ ui: { ...settings.ui, language: code } });
    try { await save(); } catch { return; }
  }

  async function handleReadPage() {
    try {
      if (speechRef.current) {
        speechGenerationRef.current += 1;
        speechRef.current.stop();
        speechRef.current = null;
        return;
      }
      const main = document.querySelector("main");
      const text = main?.textContent?.trim() ?? document.body.textContent?.trim() ?? "";
      const generation = ++speechGenerationRef.current;
      const controller = await speakText(text, settings, { accountScope: localWorkspaceScope() });
      if (generation !== speechGenerationRef.current) {
        controller.stop();
        return;
      }
      speechRef.current = controller;
      const clearCompleted = () => {
        if (ownsCompletedSpeechController(speechRef.current, controller, speechGenerationRef.current, generation)) speechRef.current = null;
      };
      void controller.done.then(clearCompleted, clearCompleted);
    } catch (err) {
      toast({ title: t("shell.ttsFailed"), description: String(err), variant: "destructive" });
    }
  }

  async function runRepoAction(label: string, action: () => Promise<string>) {
    if (!currentBook) return;
    setRepoActionBusy(label);
    try {
      const result = await action();
      toast({ title: result });
    } catch (err) {
      toast({ title: t("repoStatus.actionFailed"), description: repositoryErrorDescription(err, t), variant: "destructive" });
    } finally {
      setRepoActionBusy(null);
      refreshRepositoryStatus();
    }
  }

  /** What went wrong, in a sentence for the person (never a raw message): the branch's own words load with the branches' texts. */
  async function describeSyncError(error: unknown): Promise<string> {
    if (error instanceof BranchNameTakenError) {
      await import("@/i18n/branches");
      return t("branches.nameTaken", { branch: error.branch });
    }
    return repositoryErrorDescription(error, t);
  }

  async function runFullSync(reason: RepositorySyncReason): Promise<boolean> {
    if (!repositoryTarget) return false;
    const target = repositoryTarget;
    const visible = reason === "manual";
    if (visible) setRepoActionBusy("sync");
    try {
      // Without GitHub at hand (a book kept on this device, no credential, offline) the changes are committed here, and publishing them waits.
      if (remote !== "ready") {
        const snapshot = await getLocalRepositoryStatusSnapshot(target.owner, target.repo, target.branch, target.accountIdentity);
        if (snapshot?.status.dirty) await commitLocalChanges(target, "Save local book changes");
        if (visible) toast({ title: t("localFirst.savedLocally"), description: remote === "offline" ? t("localFirst.savedOffline") : remote === "no-credential" ? t("localFirst.savedNoCredential") : undefined });
        return true;
      }
      // While the server's autopilot writes this book, the server is the one that publishes it: a batch of this browser would push over its work. The person's own Sync still goes.
      if (!visible && useAutopilotStore.getState().views[target.bookId]?.server?.running === true) return false;
      const result = await runRepositoryOperation({ kind: "sync", reason, target }, (report) => syncFullRepository({ ...target, token: currentToken, onProgress: report }));
      markRepositoryInSync(target, currentBook ? [currentBook.id] : []);
      if (visible) toast({
        title: t("repoStatus.syncDone", { pulled: result.pulled, kept: result.keptLocal, pushed: result.pushed }),
        description: result.unpublished > 0 ? t("repoStatus.syncUnpublished", { count: result.unpublished }) : undefined,
      });
      return true;
    } catch (error) {
      if (error instanceof RepositorySyncConflictError) {
        if (!visible) quietConflict.current = error;
        setSyncConflict({ error, target });
        useRepositorySyncStore.getState().setFailure(null);
        return false;
      }
      const message = await describeSyncError(error);
      useRepositorySyncStore.getState().setFailure({ message, at: Date.now(), target });
      if (visible) toast({ title: t("repoStatus.actionFailed"), description: message, variant: "destructive" });
      return false;
    } finally {
      if (visible) setRepoActionBusy(null);
      refreshRepositoryStatus();
    }
  }

  /**
   * Brings the two copies together for the window of recovery, which shows its steps and what came of it: with the choices the person made for the files
   * changed on both sides, or with none (no file conflicts: the sync merges what changed on one side only). A new list of files replaces the one in it.
   */
  async function applyConflictChoices(resolutions: Record<string, RepositorySyncConflictResolution>, control: ConflictApplyControl): Promise<ConflictApplyOutcome> {
    const target = recoveryDialogTarget;
    if (!repositoryTarget || !target || !sameRepositorySyncTarget(target, repositoryTarget)) {
      setSyncConflict(null);
      toast({ title: t("repoStatus.conflictContextChanged"), variant: "destructive" });
      return { kind: "nothing" };
    }
    const known = shownConflict?.error.conflicts ?? [];
    const boundResolutions = Object.fromEntries(known.map((conflict) => [conflict.path, {
      choice: resolutions[conflict.path],
      expectedLocalHash: conflict.localHash,
      expectedRemoteSha: conflict.remoteSha,
      expectedLocalDeleted: conflict.localDeleted,
      expectedRemoteDeleted: conflict.remoteDeleted,
      expectedLocalBaseSha: conflict.localBaseSha,
      expectedLocalChanged: conflict.localChanged,
    }])) as Record<string, RepositorySyncConflictChoice>;
    setRepoActionBusy("sync");
    try {
      const run = startRecoveryRun("combine", target);
      const stop = () => { run.cancel(); };
      control.signal.addEventListener("abort", stop, { once: true });
      const answer = (error: unknown) => error instanceof RepositorySyncConflictError || error instanceof RepositorySyncChoiceStaleError;
      const result = await runRepositoryOperation({ kind: "apply", target }, (report) => run.execute((context) => syncFullRepository({ ...target, token: currentToken, conflictResolutions: boundResolutions, fetchImpl: recoveryFetch(context), onProgress: (progress) => { report(progress); control.onProgress(progress); reportSyncProgress(context, progress); }, signal: context.signal }), answer)).finally(() => control.signal.removeEventListener("abort", stop));
      markRepositoryInSync(target, currentBook ? [currentBook.id] : []);
      // A version taken from GitHub replaces what the open pages hold: the page reloads (from the resolver, once the author has read what happened).
      const reload = Object.values(resolutions).includes("remote");
      if (!reload) await triggerCurrentSave();
      return { kind: "done", result, reload };
    } catch (error) {
      if (error instanceof RecoveryCancelledError || (error instanceof DOMException && error.name === "AbortError") || isRepositoryError(error, "abort")) return { kind: "stopped" };
      if (error instanceof RepositorySyncConflictError) {
        setSyncConflict({ error, target });
        return { kind: "replaced", reason: "changed" };
      }
      if (error instanceof RepositorySyncChoiceStaleError) {
        if (!error.conflicts.length) return { kind: "nothing" };
        setSyncConflict({ error: new RepositorySyncConflictError(error.conflicts), target });
        return { kind: "replaced", reason: "stale" };
      }
      const message = await describeRecoveryError(error);
      useRepositorySyncStore.getState().setFailure({ message, at: Date.now(), target });
      return { kind: "failed", message };
    } finally {
      setRepoActionBusy(null);
      refreshRepositoryStatus();
    }
  }

  /** The sentence for a failure of a recovery: the run's own words (a deadline, a safety copy that does not fit, a limit) or the repository error's. */
  async function describeRecoveryError(error: unknown): Promise<string> {
    if (error instanceof RecoveryStepError) {
      await import("@/i18n/repositoryConflicts");
      return t(`repositoryConflicts.recoveryFailed.what.${error.code}`, { reset: "—", status: "" });
    }
    return describeSyncError(error);
  }

  async function recoverConflictWithGitHub(): Promise<ConflictRecoveryOutcome> {
    if (remote !== "ready" || !recoveryDialogTarget || !repositoryTarget || !currentBook || !currentBranch || !sameRepositorySyncTarget(recoveryDialogTarget, repositoryTarget)) {
      return { kind: "failed", message: remote !== "ready" ? t("repositoryConflicts.recovery.connectFirst") : t("repoStatus.conflictContextChanged") };
    }
    const target = repositoryTarget;
    const run = startRecoveryRun("github", target);
    setRepoActionBusy("recover-github");
    try {
      const result = await runRepositoryOperation({ kind: "recover-github", target }, () => run.execute((context) => recloneLocalWorkingCopy({
        bookId: workingCopyOwnerId(currentBook),
        book: currentBook,
        token: currentToken,
        accountIdentity: currentAccountIdentity,
        branch: currentBranch,
        signal: context.signal,
        recovery: context,
        onProgress: (progress) => {
          setCloneProgress(currentBook.id, progress);
        },
      })));
      setStructure(currentBook.id, result.structure);
      markRepositoryInSync(target, currentBook ? [currentBook.id] : []);
      return { kind: "done", reload: true };
    } catch (error) {
      if (error instanceof RecoveryCancelledError) return { kind: "cancelled" };
      const message = await describeRecoveryError(error);
      useRepositorySyncStore.getState().setFailure({ message, at: Date.now(), target });
      return { kind: "failed", message };
    } finally {
      setCloneProgress(currentBook.id, undefined);
      setRepoActionBusy(null);
      refreshRepositoryStatus();
    }
  }

  async function recoverConflictWithLocal(): Promise<ConflictRecoveryOutcome> {
    if (remote !== "ready" || !recoveryDialogTarget || !repositoryTarget || !sameRepositorySyncTarget(recoveryDialogTarget, repositoryTarget)) {
      return { kind: "failed", message: remote !== "ready" ? t("repositoryConflicts.recovery.connectFirst") : t("repoStatus.conflictContextChanged") };
    }
    const target = repositoryTarget;
    const run = startRecoveryRun("local", target);
    setRepoActionBusy("recover-local");
    try {
      await runRepositoryOperation({ kind: "recover-local", target }, () => run.execute((context) => overwriteRemoteWithLocal({ ...target, token: currentToken, confirmed: true, recovery: context })));
      markRepositoryInSync(target, currentBook ? [currentBook.id] : []);
      await triggerCurrentSave();
      return { kind: "done", reload: false };
    } catch (error) {
      if (error instanceof RecoveryCancelledError) return { kind: "cancelled" };
      const message = await describeRecoveryError(error);
      useRepositorySyncStore.getState().setFailure({ message, at: Date.now(), target });
      return { kind: "failed", message };
    } finally {
      setRepoActionBusy(null);
      refreshRepositoryStatus();
    }
  }

  /** How big GitHub's version is (files and bytes to download), for the window to say before the person confirms; `null` when it cannot be read in time. */
  async function estimateGitHubVersion(signal: AbortSignal) {
    if (remote !== "ready" || !recoveryDialogTarget || !repositoryTarget || !sameRepositorySyncTarget(recoveryDialogTarget, repositoryTarget)) return null;
    return estimateRecloneFromGitHub({ ...repositoryTarget, token: currentToken, signal }).catch(() => null);
  }

  /** The read-only look at GitHub that the window of recovery starts: which files changed on both sides, or none (the two versions can be combined). */
  async function preflightRepositoryRecovery(control: { signal: AbortSignal; onStep: (step: RepositorySyncStep) => void }): Promise<ConflictPreflightOutcome> {
    if (remote !== "ready" || !recoveryDialogTarget || !repositoryTarget || !sameRepositorySyncTarget(recoveryDialogTarget, repositoryTarget)) {
      return { kind: "failed", message: t("repositoryConflicts.recovery.connectFirst") };
    }
    const target = recoveryDialogTarget;
    setRepoActionBusy("check");
    try {
      await runRepositoryOperation({ kind: "check", target }, (report) => syncFullRepository({ ...target, token: currentToken, preflightOnly: true, signal: control.signal, onProgress: (progress) => { report(progress); control.onStep(progress.step); } }));
      useRepositorySyncStore.getState().setDivergenceCheck({ outcome: "mergeable", at: Date.now(), target });
      return { kind: "none" };
    } catch (error) {
      if (error instanceof RepositorySyncConflictError) {
        setSyncConflict({ error, target });
        useRepositorySyncStore.getState().setDivergenceCheck({ outcome: "conflicts", at: Date.now(), target });
        return { kind: "conflicts" };
      }
      return { kind: "failed", message: await describeSyncError(error) };
    } finally {
      setRepoActionBusy(null);
    }
  }

  function askAiToMergeConflicts() {
    if (!recoveryDialogTarget) return;
    const conflicts = shownConflict?.error.conflicts ?? [];
    const files = conflicts.length ? conflicts.map((conflict) => {
      const local = conflict.localDeleted ? "[deleted]" : conflict.localContent ?? "[binary/unavailable]";
      const remote = conflict.remoteDeleted ? "[deleted]" : conflict.remoteContent ?? "[binary/unavailable]";
      return `${conflict.path}\n\nLOCAL:\n${local}\n\nGITHUB:\n${remote}`;
    }).join("\n\n-----\n\n") : t("repositoryConflicts.aiNoList", { target: `${recoveryDialogTarget.owner}/${recoveryDialogTarget.repo}#${recoveryDialogTarget.branch}` });
    requestCopilot(t("repositoryConflicts.aiPrompt", { files }), { capability: "repository-merge" });
    useAssistantStore.getState().setOpen(true);
    closeConflictDialog();
  }

  useRegisterRepositorySync({
    enabled: Boolean(repositoryTarget),
    busy: repoActionBusy !== null,
    onSync: (reason) => runFullSync(reason),
    target: repositoryTarget ?? undefined,
    availability: remote,
    localChanges: localRepositoryChanges,
    statusError: repositoryStatusError,
    cadence: syncCadence,
    publishOnOfficialCheckpoints,
  });

  const copyPill = currentBook ? shownPill(repoStatus, statusKey, t) : repoStatus;
  // What the repository is doing, or needs, comes from the one derived state the banner reads too: the pill never says «Clean» then. A clone under way says its percent.
  const statePill = bookProgress ? null : pillOfSyncState(syncState, t);
  const visibleRepoStatus: RepositoryPill = statePill ? { ...copyPill, ...statePill, copy: false } : copyPill;
  const pillLabel = pillText(visibleRepoStatus, { bookOnDevice: currentBookIsLocal, remote, token: currentToken }, t);

  const menuStateWords = (state: NonNullable<typeof syncState>): string => {
    switch (state.kind) {
      case "syncing": return state.operation.step ? t("localFirst.syncingBanner", { step: t(`repoStatus.step.${state.operation.step}`) }) : t(state.operation.kind === "check" ? "localFirst.checkingBanner" : "localFirst.syncingBannerPlain");
      case "waiting": return t("repoStatus.menuState.waiting", { count: state.changes });
      case "diverged": return t("repoStatus.menuState.diverged");
      case "failed": return `${state.message} ${t("repoStatus.menuState.failed")}`;
      case "needs-recovery": return t("repoStatus.menuState.needsRecovery");
      case "in-sync": return t("repoStatus.menuState.inSync");
      // A book without GitHub at hand says why in the note below (`localFirst.repositoryMenu…`), once.
      default: return "";
    }
  };

  const closeMoreThen = (action: () => void) => () => { setMoreOpen(false); action(); };
  const costsNode = costsShown ? <Suspense fallback={null}><CostsIndicator wide={phone} /></Suspense> : null;
  const branchNode = currentBook && !currentBookIsLocal && currentBranch
    ? <BranchButton bookId={currentBook.id} branch={currentBranch} pending={branchPending} mode={autoSyncMode} expanded={phone} onOpen={phone ? closeMoreThen(() => setBranchDialogOpen(true)) : () => setBranchDialogOpen(true)} />
    : null;
  const pillNode = currentBook && visibleRepoStatus.tone !== "none" ? (
        <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            data-testid="repository-pill"
            className={cn(
              visibleRepoStatus.tone === "dirty"
              ? `inline-flex min-w-0 items-center gap-1 rounded-full border border-amber-500/50 bg-amber-500/10 px-2 py-1 text-xs text-amber-800 dark:text-amber-300${pendingCurrentObject.pending ? " motion-safe:animate-pulse" : ""}`
              : visibleRepoStatus.tone === "ahead"
                ? "inline-flex min-w-0 items-center gap-1 rounded-full border border-sky-500/50 bg-sky-500/10 px-2 py-1 text-xs text-sky-800 dark:text-sky-300"
                : visibleRepoStatus.tone === "behind"
                  ? "inline-flex min-w-0 items-center gap-1 rounded-full border border-violet-500/50 bg-violet-500/10 px-2 py-1 text-xs text-violet-700 dark:text-violet-300"
              : visibleRepoStatus.tone === "attention"
                ? "inline-flex min-w-0 items-center gap-1 rounded-full border border-red-500/50 bg-red-500/10 px-2 py-1 text-xs text-red-800 dark:text-red-300"
                : visibleRepoStatus.tone === "syncing"
                  ? "inline-flex min-w-0 items-center gap-1 rounded-full border border-sky-500/50 bg-sky-500/10 px-2 py-1 text-xs text-sky-800 dark:text-sky-300"
              : visibleRepoStatus.tone === "clean"
                ? "inline-flex min-w-0 items-center gap-1 rounded-full border border-emerald-500/50 bg-emerald-500/10 px-2 py-1 text-xs text-emerald-800 dark:text-emerald-300"
                : "inline-flex min-w-0 items-center gap-1 rounded-full border px-2 py-1 text-xs text-muted-foreground",
              phone && "min-h-11 px-3 text-sm",
            )}
            title={pillLabel}
          >
            <span className={cn("h-2 w-2 shrink-0 rounded-full bg-current", visibleRepoStatus.tone === "syncing" && "motion-safe:animate-pulse")} />
            <span className={phone ? "min-w-0" : "min-w-0 max-w-[34vw] truncate sm:max-w-none"}>{pillLabel}</span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64" aria-describedby={remote !== "ready" ? "repository-menu-github-hint" : undefined}>
          <DropdownMenuLabel>{t("repoStatus.quickActions")}</DropdownMenuLabel>
          {syncState && menuStateWords(syncState) && <p role="status" data-repository-menu-state className="max-w-64 px-2 pb-1 text-xs text-muted-foreground">{menuStateWords(syncState)}</p>}
          <div className="p-2">
            <Button className="min-h-11 w-full" size="sm" disabled={!repositoryTarget || !!repoActionBusy} aria-describedby={repoActionBusy ? "repository-menu-sync-busy" : undefined} onClick={() => void triggerCurrentRepositorySync()}>{repoActionBusy ? <RefreshCcw className="mr-1 h-4 w-4 animate-spin motion-reduce:animate-none" /> : <RefreshCcw className="mr-1 h-4 w-4" />}{t("repoStatus.sync")}</Button>
            {repoActionBusy && <p id="repository-menu-sync-busy" className="mt-1 text-xs text-muted-foreground">{t("repoStatus.syncBusy")}</p>}
            {!repoActionBusy && remote !== "ready" && remote !== "local" && <p className="mt-1 text-xs text-muted-foreground">{t("repoStatus.syncLocalOnly")}</p>}
          </div>
          {lastRecovery && repositoryTarget && sameRepositorySyncTarget(lastRecovery.target, repositoryTarget) && (
            <DropdownMenuItem className="min-h-11" onSelect={() => setRecoveryDetailsOpen(true)}>{t("repoStatus.lastSyncDetails")}</DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          {currentBook && !currentBookIsLocal && (
            <>
              <div className="max-w-64 space-y-1 px-2 py-1.5 text-xs text-muted-foreground">
                <Suspense fallback={null}><AutoSyncStatus bookId={currentBook.id} mode={autoSyncMode} pending={branchPending} className="space-y-1" /></Suspense>
              </div>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem onSelect={() => setRepoDialogOpen(true)}><Activity className="mr-2 h-4 w-4" />{t("repoStatus.viewStatus")}</DropdownMenuItem>
          {(syncState?.kind === "diverged" || syncState?.kind === "failed") && repositoryTarget && <DropdownMenuItem onSelect={() => window.dispatchEvent(new CustomEvent("narrarium:open-repository-conflicts", { detail: { target: repositoryTarget } }))}><LifeBuoy className="mr-2 h-4 w-4" />{t("repoStatus.recoveryOptions")}</DropdownMenuItem>}
          <DropdownMenuSeparator />
          {remote !== "ready" && <DropdownMenuLabel id="repository-menu-github-hint" className="max-w-64 text-xs font-normal text-muted-foreground">{t(remote === "local" ? "localFirst.repositoryMenuLocal" : remote === "offline" ? "localFirst.repositoryMenuOffline" : "localFirst.repositoryMenuNoCredential")}</DropdownMenuLabel>}
          {remote === "no-credential" && <DropdownMenuItem onSelect={() => navigate("/app/settings/github")}><Github className="mr-2 h-4 w-4" />{t("localFirst.connectGitHub")}</DropdownMenuItem>}
          <DropdownMenuItem disabled={remote !== "ready" || branchPending || !!repoActionBusy} onSelect={() => void triggerCurrentRepositorySync().then((synced) => {
            if (!synced) return;
            return runRepoAction("fetch", async () => {
              const result = await fetchRemoteStatus({ ...repositoryTarget!, token: currentToken });
              return result.changed ? t("repoStatus.remoteChanged") : t("repoStatus.remoteUpToDate");
            });
          })}><RefreshCcw className="mr-2 h-4 w-4" />{t("repoStatus.fetch")}</DropdownMenuItem>
          <DropdownMenuItem disabled={remote !== "ready" || branchPending || !!repoActionBusy} onSelect={() => void triggerCurrentRepositorySync().then((synced) => {
            if (!synced) return;
            return runRepoAction("pull", async () => {
              const result = await pullRemoteChanges({ ...repositoryTarget!, token: currentToken });
              return t("repoStatus.pullDone", { count: result.updated });
            });
          })}><GitPullRequest className="mr-2 h-4 w-4" />{t("repoStatus.pull")}</DropdownMenuItem>
          <DropdownMenuItem disabled={!repositoryTarget || !!repoActionBusy} onSelect={() => void runRepoAction("commit", async () => { await commitLocalChanges(repositoryTarget!, ""); return t("repoStatus.commitDone"); })}><GitCommit className="mr-2 h-4 w-4" />{t("repoStatus.commit")}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
  ) : null;
  const dossierButton = (
        <Button
      variant="ghost"
      size="icon"
      className="shrink-0"
      aria-label={t("dossier.title")}
      title={t("dossier.title")}
      onClick={() => {
        const isMobile = window.matchMedia("(max-width: 1279px)").matches;
        if (isMobile) setDossierSearchOpen(true);
        else setDossierColumnHidden(!dossierColumnHidden);
      }}
    >
      <PanelRight className="h-4 w-4" />
    </Button>
  );
  const moreSections = [
    { id: "costs", label: t("shell.moreCosts"), node: costsNode },
    { id: "branch", label: t("shell.moreBranch"), node: branchNode },
    { id: "repository", label: t("shell.moreRepository"), node: pillNode },
    {
      id: "panels",
      label: t("shell.morePanels"),
      node: (
        <div className="flex flex-wrap gap-2">
          {currentBook && <Button variant="outline" onClick={closeMoreThen(() => setQuickJumpOpen(true))}><Search className="h-4 w-4" aria-hidden="true" />{t("nav.quickJump")}</Button>}
          <Button variant="outline" onClick={closeMoreThen(() => setDossierSearchOpen(true))}><PanelRight className="h-4 w-4" aria-hidden="true" />{t("dossier.title")}</Button>
          {currentBook && <Button variant="outline" onClick={closeMoreThen(() => setNotesOpen(true))}><NotebookPen className="h-4 w-4" aria-hidden="true" />{t("notes.title")}</Button>}
          <Button variant="outline" onClick={closeMoreThen(() => void handleReadPage())}><Volume2 className="h-4 w-4" aria-hidden="true" />{t("shell.readPage")}</Button>
          <Button variant="outline" onClick={toggleFloating}>{floatingHidden ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}{floatingHidden ? t("shell.showFloating") : t("shell.hideFloating")}</Button>
        </div>
      ),
    },
  ].filter((section) => section.node !== null);

  return (
    <header className="flex h-14 items-center justify-between gap-2 border-b bg-background px-3 sm:px-4">
      {sidebarCollapsed && (
        <Button
          variant="ghost"
          size="icon"
          className="hidden lg:inline-flex"
          aria-label={t("nav.expandSidebar")}
          onClick={() => setSidebarCollapsed(false)}
        >
          <Menu className="h-5 w-5" />
        </Button>
      )}
      {/* With large text (200%) the bar keeps its buttons on the screen: the name of the app and the status of the repository give up their room first. */}
      <div className="flex min-w-0 items-center gap-2 max-sm:flex-1 lg:hidden">
        <Button
          variant="ghost"
          size="icon"
          className="shrink-0"
          aria-label={t("shell.openNav")}
          onClick={onOpenMobileNav}
        >
          <Menu className="h-5 w-5" />
        </Button>
        {/* On a phone the title is the book that is open, in all the room the bar has; elsewhere, the name of the app. */}
        <span data-topbar-title className="min-w-0 truncate font-semibold">{phone && currentBook ? currentBook.name : "Narrarium"}</span>
      </div>

      <div className="ml-auto flex min-w-0 items-center gap-1 sm:gap-2">
        <UpdateChip />
        {currentBook && !phone && (
          <Button variant="ghost" size="icon" className="shrink-0" aria-label={t("nav.quickJump")} title={`${t("nav.quickJump")} (${isMacPlatform() ? "⌘K" : "Ctrl+K"})`} onClick={() => setQuickJumpOpen(true)}>
            <Search className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}
        {!phone && costsNode}
        {previousDocument && (
          <Button
            variant="outline"
            size="sm"
            className="hidden max-w-[260px] items-center gap-1 text-xs md:inline-flex"
            title={`${t("nav.backToPrevious")}: ${previousDocument.label}`}
            onClick={() => navigate(previousDocument.pathname)}
          >
            <History className="h-3.5 w-3.5" />
            <span className="truncate">{previousDocument.label}</span>
            <span className="ml-1 text-xs text-muted-foreground">Ctrl+`</span>
          </Button>
        )}
        {!phone && branchNode}
        {!phone && pillNode}
        <SyncStatusIndicator />
        {/* Below sm the room is short: these three live in the menu of the account, and the bar does not spill over the edge of the screen. */}
        <Button variant="ghost" size="icon" className="hidden sm:inline-flex" aria-label={floatingHidden ? t("shell.showFloating") : t("shell.hideFloating")} onClick={toggleFloating}>
          {floatingHidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </Button>
        <Button variant="ghost" size="icon" className="hidden sm:inline-flex" aria-label={t("shell.readPage")} onClick={() => void handleReadPage()}>
          <Volume2 className="h-4 w-4" />
        </Button>
        {currentBook && (
          <Button variant="ghost" size="icon" className="hidden sm:inline-flex" aria-label={t("notes.title")} title={`${t("notes.title")} (Ctrl+M)`} onClick={() => setNotesOpen(true)}>
            <NotebookPen className="h-4 w-4" />
          </Button>
        )}
        {!phone && dossierButton}
        {phone && (
          <Button variant="ghost" size="icon" className="shrink-0" data-topbar-more aria-haspopup="dialog" aria-expanded={moreOpen} aria-label={t("shell.moreLabel")} title={t("shell.moreLabel")} onClick={() => setMoreOpen(true)}>
            <Ellipsis className="h-5 w-5" aria-hidden="true" />
          </Button>
        )}

          <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="relative shrink-0 rounded-full">
              <Avatar className="h-8 w-8">
                <AvatarFallback className="text-xs font-medium">
                  {initials(user?.name)}
                </AvatarFallback>
              </Avatar>
              {updateWorker && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-xs font-bold leading-none text-amber-950 shadow-sm ring-2 ring-background">!</span>
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            {user && (
              <>
                <DropdownMenuLabel>
                  <div className="font-normal">
                    <p className="font-medium">{user.name}</p>
                    <p className="text-xs text-muted-foreground">{user.email}</p>
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem onSelect={(event) => { event.preventDefault(); toggleTheme(); }}>
              {theme === "dark" ? <Sun className="mr-2 h-4 w-4" /> : <Moon className="mr-2 h-4 w-4" />}
              {theme === "dark" ? t("common.switchToLight") : t("common.switchToDark")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="flex items-center gap-2 text-xs"><Languages className="h-3.5 w-3.5" />{t("common.changeLanguage")}</DropdownMenuLabel>
            {SUPPORTED_LANGUAGES.map((language) => (
              <DropdownMenuItem key={language.code} onSelect={() => void changeLanguage(language.code)} className={(i18n.resolvedLanguage?.split("-")[0] ?? settings.ui.language) === language.code ? "font-semibold" : undefined}>
                {language.label}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => navigate("/app/settings")}>
              <Settings className="mr-2 h-4 w-4" />
              {t("nav.settings")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate("/app/account-sync")}>
              <Cloud className="mr-2 h-4 w-4" />
              Account &amp; Sync
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate("/app/reader-settings", { state: readerSettingsState })}>
              <BookOpen className="mr-2 h-4 w-4" />
              {t("reader.settingsTitle")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate("/app/custom-actions")}>
              <Wand2 className="mr-2 h-4 w-4" />
              {t("customActions.title")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate("/app/migrate")}>
              <ArrowLeftRight className="mr-2 h-4 w-4" />
              {t("migration.title")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate("/app/costs")}>
              <Coins className="mr-2 h-4 w-4" />
              {t("costs.title")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setDebugOpen(true)}>
              {debugStorageError ? <CircleAlert className="mr-2 h-4 w-4 text-destructive" /> : <Activity className="mr-2 h-4 w-4" />}
              <span className="flex-1">{t("debug.title")}</span>
              {debugCount > 0 && (
                <span className="ml-2 rounded-full bg-muted px-1.5 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">{debugCount}</span>
              )}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate("/app/docs")}>
              <HelpCircle className="mr-2 h-4 w-4" />
              {t("nav.help")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setShortcutsOpen(true)}>
              <Keyboard className="mr-2 h-4 w-4" />
              {t("shortcuts.title")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => window.dispatchEvent(new Event("narrarium:open-onboarding"))}>
              <Wand2 className="mr-2 h-4 w-4" />
              {t("onboarding.open")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate("/app/patch-notes")}>
              <History className="mr-2 h-4 w-4" />
              {t("patchNotes.title")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void checkForUpdatesNow()}>
              <RefreshCw className="mr-2 h-4 w-4" />
              {t("pwaUpdate.menuCheck")}
            </DropdownMenuItem>
            {updateWorker && (
               <DropdownMenuItem className="font-semibold text-amber-800 focus:text-amber-900 dark:text-amber-300 dark:focus:text-amber-200" onSelect={() => void activateAvailableUpdate(true)}>
                <CircleAlert className="mr-2 h-4 w-4" />
                <span className="flex-1">{t("pwa.updateMenu")}</span>
                {updateVersion && <span className="ml-2 font-mono text-xs">v{updateVersion}</span>}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {repoDialogLoaded && <Suspense fallback={null}><RepositoryStatusDialog open={repoDialogOpen} onOpenChange={setRepoDialogOpen} book={currentBook} branch={currentBranch} settings={settings} /></Suspense>}
      {branchDialogLoaded && currentBook && !currentBookIsLocal && currentBranch && <Suspense fallback={null}><BranchSwitcherDialog open={branchDialogOpen} onOpenChange={setBranchDialogOpen} book={currentBook} branch={currentBranch} pending={branchPending} remote={remote} token={currentToken} onSyncNow={() => { void triggerCurrentRepositorySync(); }} /></Suspense>}
      {(shownConflict || recoveryTarget) && conflictDialogOpen && recoveryDialogTarget && (
        <Suspense fallback={null}>
          <RepositorySyncConflictDialog
            mode={shownConflict ? "conflicts" : "recoveryReady"}
            conflicts={shownConflict?.error.conflicts ?? NO_CONFLICTS}
            availability={remote}
            targetLabel={`${recoveryDialogTarget.owner}/${recoveryDialogTarget.repo}#${recoveryDialogTarget.branch}`}
            onPreflight={preflightRepositoryRecovery}
            onApply={applyConflictChoices}
            onEstimate={estimateGitHubVersion}
            onUseGitHub={recoverConflictWithGitHub}
            onUseLocal={recoverConflictWithLocal}
            onAskAi={askAiToMergeConflicts}
            onConnect={() => { closeConflictDialog(); navigate("/app/settings/github"); }}
            onContinueLocal={closeConflictDialog}
            onClose={closeConflictDialog}
            onReload={() => window.location.reload()}
          />
        </Suspense>
      )}
      {recoveryDetailsOpen && lastRecovery && <Suspense fallback={null}><RecoveryDetailsDialog snapshot={lastRecovery.snapshot} label={`${lastRecovery.target.owner}/${lastRecovery.target.repo}#${lastRecovery.target.branch}`} onClose={() => setRecoveryDetailsOpen(false)} /></Suspense>}
      {phone && moreLoaded && <Suspense fallback={null}><MoreSheet open={moreOpen} onOpenChange={setMoreOpen} sections={moreSections} /></Suspense>}
      <KeyboardShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </header>
  );
}
