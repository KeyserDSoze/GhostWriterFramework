import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Search } from "lucide-react";
import i18n from "@/i18n";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { DossierDock, DossierSearchDialog } from "./DossierDock";
import { FloatingActions } from "./FloatingActions";
import { FloatingLayers } from "./FloatingLayers";
import { MobileNavDrawer, useNavDrawer } from "./MobileNavDrawer";
import { NotesDialog } from "./NotesDialog";
import { GlobalContextMenu } from "@/components/editor/GlobalContextMenu";
import { LlmDebugPanel } from "@/components/debug/LlmDebugPanel";
import { GenerateDiffDialog } from "@/components/book/GenerateDiffDialog";
import { OnboardingDialog } from "@/components/layout/OnboardingDialog";
import { invalidateSettingsLoadCoordinator, useSettings } from "@/drive/useSettings";
import { useSettingsStore } from "@/store/settingsStore";
import { useBooksStore } from "@/store/booksStore";
import { useUiStore } from "@/store/uiStore";
import { useGlobalShortcuts } from "@/hooks/useGlobalShortcuts";
import { useCostsStore } from "@/costs/costsStore";
import { useClipboardSync } from "@/clipboard/useClipboardSync";
import { parseAppRoute } from "@/assistant/context";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useNavigationHistoryStore, type NavigationHistoryEntry } from "@/store/navigationHistoryStore";
import { useFeedbackRewriteWorkflowStore } from "@/store/feedbackRewriteWorkflowStore";
import { useDirtyNavigationGuard } from "@/hooks/useDirtyNavigationGuard";
import { useRewriteDatabaseBlockedNotification } from "@/hooks/useRewriteDatabaseBlockedNotification";
import { useAssistantStore } from "@/assistant/store";
import { AssistantLauncher } from "@/components/assistant/AssistantLauncher";
import { useAutopilotStore } from "@/autopilot/store";
import { useAskDirectorStore } from "@/store/askDirectorStore";
import { useWildcardsDialogStore } from "@/store/wildcardsDialogStore";
import { withAutopilotTranslations } from "@/i18n/autopilot";
import { useAuthStore } from "@/store/authStore";
import { useConnectionStore } from "@/account/connectionStore";
import { scheduleAccountSync } from "@/account/accountSync";
import { LazyPartBoundary } from "@/components/layout/LazyPartBoundary";
import { provideUpdateBlockedView, provideUpdateRunsView } from "@/components/layout/UpdatePrompt";
import { UpdateBlockedNotice } from "@/components/pwa/UpdateBlockedNotice";
import { UpdatePromptRuns } from "@/components/layout/UpdatePromptRuns";
import { useAutoResume } from "@/autopilot/useAutoResume";
import { usePlanningContinuationStore } from "@/autopilot/planningContinuationStore";
import { useQualityReviewStore } from "@/autopilot/qualityReviewStore";
import { RepositorySyncBanner } from "@/components/layout/RepositorySyncBanner";

const AssistantPanel = lazy(() =>
  withAutopilotTranslations(() => import("@/components/assistant/AssistantPanel"))().then((module) => ({ default: module.AssistantPanel })),
);
const AutopilotDock = lazy(() =>
  withAutopilotTranslations(() => import("@/components/autopilot/AutopilotDock"))().then((module) => ({ default: module.AutopilotDock })),
);
// The switcher of the three environments (Design, Scripting, Writing) and its texts load only on the pages of an environment.
const EnvironmentSwitcher = lazy(() => import("@/components/environment/EnvironmentSwitcher").then((module) => ({ default: module.EnvironmentSwitcher })));
const ENVIRONMENT_PAGE = /^\/app\/books\/[^/]+\/(?:planning|scripting|writing|chapters)(?:\/|$)/;
// «Follow along» keeps the page where the autopilot works: its strip loads when the author turns it on.
const FollowAlong = lazy(() =>
  withAutopilotTranslations(() => import("@/components/autopilot/follow/FollowAlong"))().then((module) => ({ default: module.FollowAlong })),
);
const AskDirectorDialog = lazy(() =>
  withAutopilotTranslations(() => import("@/components/director/AskDirectorDialog"))().then((module) => ({ default: module.AskDirectorDialog })),
);
// The room of the wildcards («Out-of-the-box ideas…»): loaded the first time it is opened, never with the shell.
const WildcardsDialog = lazy(() => import("@/components/wildcards/WildcardsDialog").then((module) => ({ default: module.WildcardsDialog })));
const PlanningContinuationDialog = lazy(() =>
  withAutopilotTranslations(() => import("@/components/autopilot/PlanningContinuationDialog"))().then((module) => ({ default: module.PlanningContinuationDialog })),
);
const QualityReviewDialog = lazy(() =>
  withAutopilotTranslations(() => import("@/components/autopilot/QualityReviewDialog"))().then((module) => ({ default: module.QualityReviewDialog })),
);
// The rewrite from the readers' feedback (its dialog, its workflow and the engine's prose proposals): loaded when a rewrite is asked for, never with the shell.
const FeedbackRewriteWorkflowDialog = lazy(() => import("@/components/book/FeedbackRewriteWorkflowDialog").then((module) => ({ default: module.FeedbackRewriteWorkflowDialog })));

// What the prompt of a new version says while autopilots run in this tab comes with the shell, where every run starts: the entry does not carry it.
provideUpdateRunsView(UpdatePromptRuns);
provideUpdateBlockedView(UpdateBlockedNotice);

export function Shell() {
  const { load, resolveOfflineConflict } = useSettings();
  const { t, i18n } = useTranslation();
  const { cloudLoaded, syncStatus, settings, offlineConflict } = useSettingsStore();
  const { structures } = useBooksStore();
  const location = useLocation();
  const navigate = useNavigate();
  const navDrawer = useNavDrawer();
  const [quickOpen, setQuickOpen] = useState(false);
  const notesOpen = useUiStore((s) => s.notesOpen);
  const setNotesOpen = useUiStore((s) => s.setNotesOpen);
  const assistantOpen = useAssistantStore((s) => s.open);
  const autopilotDockOpen = useAutopilotStore((s) => s.dockOpen);
  const autopilotPageDockOpen = useAutopilotStore((s) => s.pageDockOpen);
  const follow = useAutopilotStore((s) => s.follow);
  const askDirectorOpen = useAskDirectorStore((s) => Boolean(s.request));
  const wildcardsOpen = useWildcardsDialogStore((s) => Boolean(s.request));
  const planningContinuationOpen = usePlanningContinuationStore((state) => Boolean(state.intent));
  const qualityReviewOpen = useQualityReviewStore((state) => Boolean(state.intent));
  const feedbackRewriteOpen = useFeedbackRewriteWorkflowStore((state) => Boolean(state.intent));
  // The live panel that cannot be loaded closes, and the page goes on: its launcher stays, and the runs with it.
  const closeDock = () => {
    useAutopilotStore.getState().setDockOpen(false);
    useAutopilotStore.getState().setPageDockOpen(false);
  };
  const personalServerUrl = settings.personalServer?.url ?? "";
  const personalServerToken = settings.personalServer?.token ?? "";
  const personalServerFingerprint = settings.personalServer?.fingerprint ?? "";
  const accessToken = useAuthStore((s) => s.accessToken);
  const hydrateConnections = useConnectionStore((state) => state.hydrate);

  useClipboardSync();
  useGlobalShortcuts();
  useDirtyNavigationGuard(t("common.unsavedNavigationConfirm"));
  useRewriteDatabaseBlockedNotification();
  // The autopilots this browser was running when the page ended start again by themselves, once the settings are loaded.
  useAutoResume();

  useEffect(() => { void hydrateConnections().then(() => scheduleAccountSync(250)); }, [hydrateConnections]);

  // Follow the personal server live while it is configured (debounced while the address is typed;
  // until it runs, the settings screens show the typed connection as not connected yet). A book that has a place to copy its AI call records to
  // starts the copies too, so that what a closed page left waiting goes on as the app opens.
  const copyingCalls = settings.books.some((book) => Boolean(book.aiCallsCopy));
  useEffect(() => {
    if (!cloudLoaded) return;
    const configured = Boolean(personalServerUrl.trim() && personalServerToken.trim());
    const follow = configured || useAutopilotStore.getState().server.status !== "disabled";
    if (!follow && !copyingCalls) return;
    const timer = window.setTimeout(() => {
      void import("@/autopilot/loader")
        .then(({ loadAutopilotRuntime }) => loadAutopilotRuntime())
        .then((runtime) => {
          if (follow) runtime.ensureServerStream();
          if (copyingCalls) runtime.ensureCallsHost();
        })
        .catch(() => undefined);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [cloudLoaded, personalServerUrl, personalServerToken, personalServerFingerprint, copyingCalls]);

  useEffect(() => {
    const route = parseAppRoute(location.pathname);
    const bookId = "bookId" in route ? route.bookId : undefined;
    const book = bookId ? settings.books.find((b) => b.id === bookId) : undefined;
    useCostsStore.getState().setCurrentBook(bookId, book?.name);
  }, [location.pathname, settings.books]);

  useEffect(() => {
    const route = parseAppRoute(location.pathname);
    const entry = buildHistoryEntry(route, location.pathname, structures);
    if (entry) useNavigationHistoryStore.getState().record(entry);
  }, [location.pathname, settings, structures]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const mod = event.ctrlKey || event.metaKey;
      if (!mod) return;
      const key = event.key.toLowerCase();
      const route = parseAppRoute(location.pathname);
      const bookId = "bookId" in route ? route.bookId : undefined;

      if (key === "r") {
        if (!bookId) return;
        event.preventDefault();
        navigate(`/app/books/${bookId}/research`);
        return;
      }

      if (key === "l") {
        if (!bookId) return;
        event.preventDefault();
        setQuickOpen(true);
        return;
      }

    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [location.pathname, navigate]);

  useEffect(() => {
    invalidateSettingsLoadCoordinator();
    void load();
  }, [accessToken, load]);

  useEffect(() => {
    const reconcileOnline = () => { invalidateSettingsLoadCoordinator(); useSettingsStore.getState().setCloudReconciled(false); void load(); };
    const hydrateOffline = () => { invalidateSettingsLoadCoordinator(); void load(); };
    window.addEventListener("online", reconcileOnline);
    window.addEventListener("offline", hydrateOffline);
    return () => {
      window.removeEventListener("online", reconcileOnline);
      window.removeEventListener("offline", hydrateOffline);
    };
  }, [load]);

  useEffect(() => {
    if (cloudLoaded && settings.ui.language && i18n.resolvedLanguage !== settings.ui.language) {
      void i18n.changeLanguage(settings.ui.language);
    }
  }, [cloudLoaded, i18n, settings.ui.language]);

  if (!cloudLoaded) {
    return (
      <div className="flex h-[100dvh] flex-col items-center justify-center gap-4 bg-background p-6 text-center">
        {syncStatus === "error" ? (
          <>
            <p className="font-semibold">{t("shell.loadError")}</p>
            <p className="max-w-md text-sm text-muted-foreground">{t("shell.loadErrorHint")}</p>
            <Button onClick={() => void load()}>{t("shell.retry")}</Button>
          </>
        ) : (
          <>
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
            <p className="text-sm text-muted-foreground">{t("shell.loadingSettings")}</p>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-[100dvh] overflow-hidden bg-background">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Topbar onOpenMobileNav={navDrawer.show} />
        <RepositorySyncBanner />
        {offlineConflict && <div className="border-b border-destructive/40 bg-destructive/10 px-4 py-3 text-sm"><div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2"><span className="mr-auto">{t("settings.offlineConflict", { fields: offlineConflict.changedKeys.join(", ") })}</span><Button size="sm" variant="destructive" onClick={() => void resolveOfflineConflict("local")}>{t("settings.keepOfflineChanges")}</Button><Button size="sm" variant="outline" onClick={() => void resolveOfflineConflict("cloud")}>{t("settings.useCloudSettings")}</Button></div></div>}
        {/* relative: what a page positions in it without a box of its own (its hidden texts for screen readers) is placed and clipped here, not by the
            document, which would otherwise grow taller than the window and lift the whole app when <main> is scrolled to its end or to an anchor. */}
        <main className="relative flex-1 scroll-pb-[calc(5.5rem+var(--bottom-reserve,0px)+var(--dock-reserve,0px))] scroll-pt-[var(--top-reserve,0px)] overflow-y-auto px-4 pb-[calc(5.5rem+var(--bottom-reserve,0px)+var(--dock-reserve,0px))] pt-4 sm:px-6 sm:pt-6 lg:scroll-pb-[calc(4.5rem+var(--bottom-reserve,0px))] lg:pb-[calc(6rem+var(--bottom-reserve,0px))]">
          {follow && <LazyPartBoundary onError={() => useAutopilotStore.getState().setFollow(null)}><Suspense fallback={null}><FollowAlong key={follow.bookId} bookId={follow.bookId} /></Suspense></LazyPartBoundary>}
          {/* The three environments of the book (Design, Scripting, Writing), on every page of one of them, keeping the chapter. */}
          {ENVIRONMENT_PAGE.test(location.pathname) && <LazyPartBoundary onError={() => undefined}><Suspense fallback={null}><EnvironmentSwitcher /></Suspense></LazyPartBoundary>}
          <Outlet />
        </main>
      </div>
      <DossierDock />
      <DossierSearchDialog />
      <FloatingLayers>
        <AssistantLauncher />
        <FloatingActions />
        {(autopilotDockOpen || autopilotPageDockOpen) && <LazyPartBoundary onError={closeDock}><Suspense fallback={null}><AutopilotDock /></Suspense></LazyPartBoundary>}
      </FloatingLayers>
      <GlobalContextMenu />
      <LlmDebugPanel />
      <GenerateDiffDialog />
      {feedbackRewriteOpen && <LazyPartBoundary onError={() => useFeedbackRewriteWorkflowStore.getState().closeWorkflow()}><Suspense fallback={null}><FeedbackRewriteWorkflowDialog /></Suspense></LazyPartBoundary>}
      <OnboardingDialog />
      {askDirectorOpen && <LazyPartBoundary onError={() => useAskDirectorStore.getState().close()}><Suspense fallback={null}><AskDirectorDialog /></Suspense></LazyPartBoundary>}
      {wildcardsOpen && <LazyPartBoundary onError={() => useWildcardsDialogStore.getState().close()}><Suspense fallback={null}><WildcardsDialog /></Suspense></LazyPartBoundary>}
      {planningContinuationOpen && <LazyPartBoundary onError={() => usePlanningContinuationStore.getState().close()}><Suspense fallback={null}><PlanningContinuationDialog /></Suspense></LazyPartBoundary>}
      {qualityReviewOpen && <LazyPartBoundary onError={() => useQualityReviewStore.getState().close()}><Suspense fallback={null}><QualityReviewDialog /></Suspense></LazyPartBoundary>}
      {assistantOpen && <LazyPartBoundary onError={() => useAssistantStore.getState().setOpen(false)}><Suspense fallback={<span className="sr-only" role="status">{t("common.loading")}</span>}><AssistantPanel /></Suspense></LazyPartBoundary>}

      <MobileNavDrawer />
      <QuickSwitchDialog open={quickOpen} onOpenChange={setQuickOpen} />
      <NotesDialog open={notesOpen} onOpenChange={setNotesOpen} />
    </div>
  );
}

function buildHistoryEntry(route: ReturnType<typeof parseAppRoute>, pathname: string, structures: ReturnType<typeof useBooksStore.getState>["structures"]): NavigationHistoryEntry | null {
  const bookId = "bookId" in route ? route.bookId : undefined;
  if (!bookId) return null;
  const structure = structures[bookId];
  if (!structure) return null;

  if (route.kind === "paragraph" || route.kind === "paragraph-workspace" || route.kind === "paragraph-reader-evaluations" || route.kind === "paragraph-audit") {
    const chapter = structure.chapters.find((entry) => entry.slug === route.chapterId);
    const paragraph = chapter?.paragraphs.find((entry) => entry.number === route.paragraphNum);
    return {
      pathname,
      bookId,
      kind: "paragraph",
      label: paragraph ? `${chapter?.title ?? route.chapterId} / ${paragraph.title}` : pathname,
      updatedAt: Date.now(),
    };
  }
  if (route.kind === "chapter" || route.kind === "chapter-workspace" || route.kind === "chapter-reader-evaluations" || route.kind === "chapter-audit") {
    const chapter = structure.chapters.find((entry) => entry.slug === route.chapterId);
    return { pathname, bookId, kind: "chapter", label: chapter?.title ?? route.chapterId, updatedAt: Date.now() };
  }
  if (route.kind === "canon") {
    const files = structure[route.section as keyof typeof structure] as Array<{ path: string; name?: string }> | undefined;
    const path = `${route.section}/${route.slug}.md`;
    const file = Array.isArray(files) ? files.find((entry) => entry.path === path || entry.path.endsWith(`/${route.slug}.md`)) : undefined;
    return { pathname, bookId, kind: route.section, label: file?.name ?? route.slug, updatedAt: Date.now() };
  }
  if (route.kind === "research" || route.kind === "research-detail") {
    return { pathname, bookId, kind: "research", label: route.kind === "research-detail" ? route.researchSlug : i18n.t("research.title"), updatedAt: Date.now() };
  }
  return null;
}

interface QuickItem { label: string; subtitle: string; path: string; kind: string }

function navigationKindLabel(t: ReturnType<typeof useTranslation>["t"], kind: string): string {
  if (kind === "chapter") return t("bookPage.chapters");
  if (kind === "paragraph") return t("bookPage.paragraphLabel");
  if (kind === "research") return t("research.title");
  if (kind === "characters") return t("bookPage.characters");
  if (kind === "locations") return t("bookPage.locations");
  if (kind === "factions") return t("bookPage.factions");
  if (kind === "items") return t("bookPage.items");
  if (kind === "timelines") return t("bookPage.timelines");
  if (kind === "secrets") return t("bookPage.secrets");
  return kind;
}

function QuickSwitchDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { structures } = useBooksStore();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const route = parseAppRoute(location.pathname);
  const bookId = "bookId" in route ? route.bookId : undefined;
  const structure = bookId ? structures[bookId] : undefined;

  const items = useMemo<QuickItem[]>(() => {
    if (!bookId || !structure) return [];
    const out: QuickItem[] = [];
    structure.chapters.forEach((chapter) => {
      out.push({ label: chapter.title, subtitle: t("nav.chapterOverview"), path: `/app/books/${bookId}/chapters/${chapter.slug}`, kind: "chapter" });
      chapter.paragraphs.forEach((paragraph) => out.push({ label: paragraph.title, subtitle: chapter.title, path: `/app/books/${bookId}/chapters/${chapter.slug}/paragraphs/${paragraph.number}`, kind: "paragraph" }));
    });
    (["characters", "locations", "factions", "items", "timelines", "secrets"] as const).forEach((section) => {
      structure[section].forEach((file) => {
        const slug = file.path.split("/").pop()?.replace(/\.md$/i, "") ?? file.path;
        out.push({ label: file.name ?? slug, subtitle: t(`bookPage.${section}`), path: `/app/books/${bookId}/canon/${section}/${slug}`, kind: section });
      });
    });
    structure.researchFiles.forEach((file) => out.push({ label: file.title || file.slug, subtitle: t("research.title"), path: `/app/books/${bookId}/research`, kind: "research" }));
    return out;
  }, [bookId, structure, t]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items.slice(0, 30);
    return items.filter((item) => `${item.label} ${item.subtitle} ${item.kind}`.toLowerCase().includes(needle)).slice(0, 30);
  }, [items, query]);

  useEffect(() => {
    if (open) { setQuery(""); setActive(0); }
  }, [open]);

  function go(item: QuickItem | undefined) {
    if (!item) return;
    navigate(item.path);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[18vh] max-w-2xl translate-y-0">
        <DialogHeader><DialogTitle>{t("quickSwitch.title")}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="relative">
            <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input
              autoFocus
              value={query}
              onChange={(event) => { setQuery(event.target.value); setActive(0); }}
              placeholder={t("quickSwitch.placeholder")}
              className="pl-9"
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") { event.preventDefault(); setActive((value) => Math.min(filtered.length - 1, value + 1)); }
                if (event.key === "ArrowUp") { event.preventDefault(); setActive((value) => Math.max(0, value - 1)); }
                if (event.key === "Enter") { event.preventDefault(); go(filtered[active]); }
              }}
            />
          </div>
          <div className="max-h-[55vh] overflow-auto rounded-lg border p-1">
            {filtered.length === 0 ? <p className="p-3 text-sm text-muted-foreground">{t("quickSwitch.empty")}</p> : filtered.map((item, index) => (
              <button
                key={`${item.path}-${index}`}
                type="button"
                onMouseEnter={() => setActive(index)}
                onClick={() => go(item)}
                className={index === active ? "flex w-full items-center justify-between gap-3 rounded-md bg-accent px-3 py-2 text-left" : "flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left hover:bg-accent"}
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{item.label}</span>
                  <span className="block truncate text-xs text-muted-foreground">{item.subtitle}</span>
                </span>
                <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs uppercase tracking-wide text-muted-foreground">{navigationKindLabel(t, item.kind)}</span>
              </button>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
