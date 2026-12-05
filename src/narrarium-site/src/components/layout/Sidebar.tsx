import "@/i18n/shell";
import { createContext, useContext, useId, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  BookOpen,
  Bot,
  ChevronDown,
  ClipboardCheck,
  Clock,
  Cloud,
  Coins,
  Columns2,
  EyeOff,
  FileEdit,
  FileText,
  Library,
  MapPin,
  Network,
  NotebookText,
  Package,
  Palette,
  PanelLeftClose,
  Plane,
  Plug,
  Search,
  Server,
  Settings,
  Smartphone,
  Wand2,
  Shield,
  Users,
} from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/store/settingsStore";
import { useBooksStore } from "@/store/booksStore";
import { useUiStore } from "@/store/uiStore";
import { useNavGroupsStore } from "@/store/navGroupsStore";
import { parseAppRoute } from "@/assistant/context";
import { planningHref, planningViewOf } from "@/autopilot/pageRoute";
import { APP_VERSION } from "@/config/version";
import { useNavigationHistoryStore } from "@/store/navigationHistoryStore";
import { getDocGroups, localizedDoc, normalizeDocLang } from "@/lib/docs";
import { bookMenuGroupOf, bookMenuGroups, type BookMenuGroupId } from "@/components/layout/bookMenu";
import { isSagaEntry, sagaPageHref } from "@/saga/sagaCatalog";
import { HighlighterIcon } from "@/components/layout/HighlighterIcon";

/** Whether the links of the menu replace the current entry of the history (the step of the open drawer on a phone). */
const ReplaceHistory = createContext(false);

interface NavItem {
  label: string;
  href: string;
  icon: React.ReactNode;
}

function NavLink({
  item,
  active,
  onNavigate,
}: {
  item: NavItem;
  active: boolean;
  onNavigate?: () => void;
}) {
  const replace = useContext(ReplaceHistory);
  return (
    <Link
      to={item.href}
      replace={replace}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors [@media(pointer:coarse)]:min-h-11",
        active
          ? "bg-primary text-primary-foreground"
          : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
      )}
    >
      {item.icon}
      {item.label}
    </Link>
  );
}

/**
 * A group of the menu of a book: a title that is a heading (screen readers list it and jump to it) and the button that opens and closes the
 * group, which says whether it is open and names the list it controls.
 */
function NavSection({ title, open, onToggle, children }: { title: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          onClick={onToggle}
          className="flex w-full items-center gap-1.5 rounded-md px-3 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11"
        >
          <ChevronDown aria-hidden="true" className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", !open && "-rotate-90")} />
          <span className="min-w-0 flex-1 truncate">{title}</span>
        </button>
      </h2>
      <ul id={`${id}-list`} hidden={!open} className="mt-0.5 space-y-1">
        {children}
      </ul>
    </section>
  );
}

function SidebarContent({ onNavigate, headerAction }: { onNavigate?: () => void; headerAction?: ReactNode }) {
  const { t, i18n } = useTranslation();
  const replaceHistory = useContext(ReplaceHistory);
  const location = useLocation();
  const { settings } = useSettingsStore();
  const { structures } = useBooksStore();
  const route = parseAppRoute(location.pathname);
  const previous = useNavigationHistoryStore((s) => s.previous);
  const bookId = "bookId" in route ? route.bookId : undefined;
  const chapterId = "chapterId" in route ? route.chapterId : undefined;
  const paragraphNum = "paragraphNum" in route ? route.paragraphNum : undefined;
  const structure = bookId ? structures[bookId] : undefined;
  const chapter = chapterId && structure ? structure.chapters.find((c) => c.slug === chapterId) : undefined;
  const paragraph = paragraphNum && chapter ? chapter.paragraphs.find((p) => p.number === paragraphNum) : undefined;
  const book = bookId ? settings.books.find((b) => b.id === bookId) : undefined;

  // The menu of the book, in groups. The group of the page that is open is always open; the others stay as the author left them on this
  // device. A group closed by hand on one of its own pages stays closed on that page, and opens again on the next one.
  const sagaHref = book ? (isSagaEntry(book) ? sagaPageHref(book.id) : book.sagaId ? sagaPageHref(book.sagaId) : undefined) : undefined;
  const groups = bookId ? bookMenuGroups(bookId, { ...(sagaHref ? { sagaHref } : {}) }) : [];
  const currentGroup = bookMenuGroupOf(groups, location.pathname);
  const activePlanningHref = bookId && route.kind === "book-outline"
    ? planningHref(bookId, planningViewOf(location.pathname, location.search))
    : bookId && route.kind === "book-presets" ? `/app/books/${bookId}/planning/presets` : null;
  const collapsed = useNavGroupsStore((state) => state.collapsed);
  const setCollapsed = useNavGroupsStore((state) => state.setCollapsed);
  const [closedHere, setClosedHere] = useState<{ group: BookMenuGroupId; pathname: string } | null>(null);
  const isOpen = (group: BookMenuGroupId) => group === currentGroup
    ? !(closedHere?.group === group && closedHere.pathname === location.pathname)
    : !collapsed.includes(group);
  const toggleGroup = (group: BookMenuGroupId) => {
    const open = isOpen(group);
    if (group === currentGroup) setClosedHere(open ? { group, pathname: location.pathname } : null);
    setCollapsed(group, open);
  };

  const canonNav: NavItem[] = bookId
    ? [
        { label: t("bookPage.characters"), href: `/app/books/${bookId}#characters`, icon: <Users className="h-4 w-4" /> },
        { label: t("bookPage.locations"), href: `/app/books/${bookId}#locations`, icon: <MapPin className="h-4 w-4" /> },
        { label: t("bookPage.factions"), href: `/app/books/${bookId}#factions`, icon: <Shield className="h-4 w-4" /> },
        { label: t("bookPage.items"), href: `/app/books/${bookId}#items`, icon: <Package className="h-4 w-4" /> },
        { label: t("bookPage.timelines"), href: `/app/books/${bookId}#timelines`, icon: <Clock className="h-4 w-4" /> },
        { label: t("bookPage.secrets"), href: `/app/books/${bookId}#secrets`, icon: <EyeOff className="h-4 w-4" /> },
      ]
    : [];

  const chapterNav: NavItem[] = bookId && chapterId
    ? [
        { label: t("nav.chapterOverview"), href: `/app/books/${bookId}/chapters/${chapterId}`, icon: <FileText className="h-4 w-4" /> },
        { label: t("nav.draftsIndex"), href: `/app/books/${bookId}/chapters/${chapterId}/drafts`, icon: <FileEdit className="h-4 w-4" /> },
        // The Scripts of a chapter are a page of Scripting (mandate 2 §6.1), not a tab of its prose.
        { label: t("nav.scriptsIndex"), href: `/app/books/${bookId}/scripting/${chapterId}`, icon: <Network className="h-4 w-4" /> },
        { label: t("chapter.resume"), href: `/app/books/${bookId}/chapters/${chapterId}/workspace/resume`, icon: <NotebookText className="h-4 w-4" /> },
        { label: t("chapter.evaluation"), href: `/app/books/${bookId}/chapters/${chapterId}/workspace/evaluation`, icon: <ClipboardCheck className="h-4 w-4" /> },
        { label: t("readerEvaluations.title"), href: `/app/books/${bookId}/chapters/${chapterId}/reader-evaluations`, icon: <Users className="h-4 w-4" /> },
        { label: t("nav.annotations"), href: `/app/books/${bookId}/chapters/${chapterId}/annotations`, icon: <HighlighterIcon /> },
      ]
    : [];

  const paragraphNav: NavItem[] = bookId && chapterId && paragraphNum
    ? [
        { label: t("nav.paragraphOverview"), href: `/app/books/${bookId}/chapters/${chapterId}/paragraphs/${paragraphNum}`, icon: <FileText className="h-4 w-4" /> },
        { label: t("chapter.draft"), href: `/app/books/${bookId}/chapters/${chapterId}/paragraphs/${paragraphNum}/workspace/draft`, icon: <FileEdit className="h-4 w-4" /> },
        { label: t("chapter.script"), href: `/app/books/${bookId}/chapters/${chapterId}/paragraphs/${paragraphNum}/workspace/script`, icon: <Network className="h-4 w-4" /> },
        { label: t("paragraph.splitView"), href: `/app/books/${bookId}/chapters/${chapterId}/paragraphs/${paragraphNum}/split`, icon: <Columns2 className="h-4 w-4" /> },
        { label: t("chapter.evaluation"), href: `/app/books/${bookId}/chapters/${chapterId}/paragraphs/${paragraphNum}/workspace/evaluation`, icon: <ClipboardCheck className="h-4 w-4" /> },
        { label: t("readerEvaluations.title"), href: `/app/books/${bookId}/chapters/${chapterId}/paragraphs/${paragraphNum}/reader-evaluations`, icon: <Users className="h-4 w-4" /> },
      ]
    : [];

  const inSettings = location.pathname === "/app/settings" || location.pathname.startsWith("/app/settings/") || location.pathname === "/app/account-sync";
  const inDocs = location.pathname === "/app/docs" || location.pathname.startsWith("/app/docs/");
  const docsNav = getDocGroups().flatMap((group) => group.docs).map((doc) => ({ label: localizedDoc(doc, normalizeDocLang(i18n.language)).title, href: `/app/docs/${doc.slug}`, icon: <FileText className="h-4 w-4" /> }));
  const settingsNav: NavItem[] = [
    { label: t("nav.accountSync"), href: "/app/account-sync", icon: <Cloud className="h-4 w-4" /> },
    { label: t("settings.title"), href: "/app/settings", icon: <Settings className="h-4 w-4" /> },
    { label: t("settingsSection.aiIntegrationsTitle"), href: "/app/settings/ai-integrations", icon: <Plug className="h-4 w-4" /> },
    { label: t("settingsSection.aiRouterTitle"), href: "/app/settings/ai-router", icon: <Bot className="h-4 w-4" /> },
    { label: t("settingsSection.deepSearchTitle"), href: "/app/settings/deep-search", icon: <Search className="h-4 w-4" /> },
    { label: t("settingsSection.copilotToolsTitle"), href: "/app/settings/tools", icon: <Wand2 className="h-4 w-4" /> },
    { label: t("settings.github"), href: "/app/settings/github", icon: <Library className="h-4 w-4" /> },
    { label: t("speech.title"), href: "/app/settings/speech", icon: <BookOpen className="h-4 w-4" /> },
    { label: t("repoSettings.title"), href: "/app/settings/repository", icon: <Network className="h-4 w-4" /> },
    { label: t("personalServer.title"), href: "/app/settings/server", icon: <Server className="h-4 w-4" /> },
    { label: t("settings.costSettings.title"), href: "/app/settings/costs", icon: <Coins className="h-4 w-4" /> },
    { label: t("nav.annotationTags"), href: "/app/settings/annotations", icon: <HighlighterIcon /> },
    { label: t("nav.appearance"), href: "/app/settings/appearance", icon: <Palette className="h-4 w-4" /> },
    { label: t("pwaUpdate.title"), href: "/app/settings/app", icon: <Smartphone className="h-4 w-4" /> },
  ];

  return (
    <>
      <div className={cn("flex items-center gap-2 px-4", headerAction ? "py-2 pr-2" : "py-4")}>
        <BookOpen className="h-6 w-6 shrink-0 text-primary" />
        <span className="font-semibold text-base leading-tight">Narrarium</span>
        <Link to="/app/patch-notes" replace={replaceHistory} onClick={onNavigate} title={t("patchNotes.title")} className="ml-auto shrink-0 rounded-full border px-2 py-1 font-mono text-xs text-muted-foreground transition hover:border-primary/40 hover:text-foreground">
          v{APP_VERSION}
        </Link>
        {headerAction ?? (
          <button
            type="button"
            onClick={() => useUiStore.getState().setSidebarCollapsed(true)}
            title={t("nav.collapseSidebar")}
            aria-label={t("nav.collapseSidebar")}
            className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-accent-foreground lg:inline-flex"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}
      </div>
      <Separator />

      <ScrollArea className="flex-1 py-2">
        {inSettings && (
          <>
            <NavGroup label={t("settings.title")} first />
            <nav className="px-2 space-y-1">
              {previous && previous.pathname !== location.pathname ? (
                <NavLink item={{ label: t("quickSwitch.backToPrevious"), href: previous.pathname, icon: <Library className="h-4 w-4" /> }} active={false} onNavigate={onNavigate} />
              ) : (
                <NavLink item={{ label: t("nav.allBooks"), href: "/app/books", icon: <Library className="h-4 w-4" /> }} active={false} onNavigate={onNavigate} />
              )}
              {settingsNav.map((item) => (
                <NavLink key={item.href} item={item} active={location.pathname === item.href} onNavigate={onNavigate} />
              ))}
            </nav>
          </>
        )}

        {inDocs && (
          <>
            <NavGroup label={t("docsPage.documentation")} first />
            <nav className="px-2 space-y-1">
              <NavLink item={{ label: t("nav.allBooks"), href: "/app/books", icon: <Library className="h-4 w-4" /> }} active={false} onNavigate={onNavigate} />
              <Separator className="my-2" />
              <NavLink item={{ label: t("public.docsTitle"), href: "/app/docs", icon: <Library className="h-4 w-4" /> }} active={location.pathname === "/app/docs"} onNavigate={onNavigate} />
              {docsNav.map((item) => <NavLink key={item.href} item={item} active={location.pathname === item.href} onNavigate={onNavigate} />)}
            </nav>
          </>
        )}

        {!inSettings && !inDocs && paragraphNav.length > 0 && (
          <>
            <NavGroup label={paragraph?.title ?? t("nav.currentParagraph")} first />
            <nav className="px-2 space-y-1">
              {paragraphNav.map((item) => (
                <NavLink key={item.href} item={item} active={location.pathname === item.href} onNavigate={onNavigate} />
              ))}
            </nav>
          </>
        )}

        {!inSettings && !inDocs && chapterNav.length > 0 && (
          <>
            <NavGroup label={chapter?.title ?? t("nav.currentChapter")} first={paragraphNav.length === 0} />
            <nav className="px-2 space-y-1">
              {chapterNav.map((item) => (
                <NavLink key={item.href} item={item} active={location.pathname === item.href} onNavigate={onNavigate} />
              ))}
            </nav>
          </>
        )}

        {!inSettings && !inDocs && bookId && (
          <>
            <NavGroup label={book?.name ?? t("nav.currentBook")} first={paragraphNav.length === 0 && chapterNav.length === 0} />
            <nav aria-label={book?.name ?? t("nav.currentBook")} className="space-y-2 px-2">
              {groups.map((group) => (
                <NavSection key={group.id} title={t(group.titleKey)} open={isOpen(group.id)} onToggle={() => toggleGroup(group.id)}>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = group.id === "planning"
                      ? item.href === activePlanningHref
                      : location.pathname === item.href || item.aliases?.includes(location.pathname) === true;
                    return (
                      <li key={item.href}>
                        <NavLink item={{ label: t(item.labelKey), href: item.href, icon: <Icon className="h-4 w-4" aria-hidden="true" /> }} active={active} onNavigate={onNavigate} />
                      </li>
                    );
                  })}
                </NavSection>
              ))}
              <Separator className="my-2" />
              <NavLink item={{ label: t("bookPage.bookSettings"), href: `/app/books/${bookId}/settings`, icon: <Settings className="h-4 w-4" /> }} active={location.pathname === `/app/books/${bookId}/settings`} onNavigate={onNavigate} />
            </nav>
            <NavGroup label={t("nav.canon")} />
            <nav className="px-2 space-y-1">
              {canonNav.map((item) => (
                <NavLink key={item.href} item={item} active={false} onNavigate={onNavigate} />
              ))}
            </nav>
          </>
        )}

        {!inSettings && !inDocs && <NavGroup label={t("nav.myBooks")} first={!bookId} />}
        {!inSettings && !inDocs && <nav className="px-2 space-y-1">
          <NavLink
            item={{ label: t("nav.allBooks"), href: "/app/books", icon: <Library className="h-4 w-4" /> }}
            active={location.pathname === "/app/books"}
            onNavigate={onNavigate}
          />
          <NavLink
            item={{ label: t("autopilot.title"), href: "/app/autopilot", icon: <Plane className="h-4 w-4" /> }}
            active={location.pathname === "/app/autopilot"}
            onNavigate={onNavigate}
          />
          {settings.books.map((entry) => (
            <NavLink
              key={entry.id}
              item={{
                label: entry.name,
                href: `/app/books/${entry.id}`,
                icon: <BookOpen className="h-4 w-4" />,
              }}
              active={location.pathname === `/app/books/${entry.id}`}
              onNavigate={onNavigate}
            />
          ))}
        </nav>}
      </ScrollArea>
    </>
  );
}

function NavGroup({ label, first }: { label: string; first?: boolean }) {
  return (
    <>
      {!first && <Separator className="mx-2 my-3" />}
      <p className="truncate px-4 py-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
    </>
  );
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const collapsed = useUiStore((s) => s.sidebarCollapsed);
  if (collapsed) return null;
  return (
    <aside className="hidden h-full w-64 shrink-0 flex-col border-r bg-card lg:flex">
      <SidebarContent onNavigate={onNavigate} />
    </aside>
  );
}

/**
 * The menu in the drawer of a phone. `replaceHistory`: its links take the place of the step the open menu added to the history, so that back
 * goes to the page before the menu. `headerAction`: what closes the drawer.
 */
export function MobileSidebar({ onNavigate, replaceHistory = false, headerAction }: { onNavigate?: () => void; replaceHistory?: boolean; headerAction?: ReactNode }) {
  return (
    <div className="flex h-full max-h-[100dvh] w-full flex-col bg-card">
      <ReplaceHistory.Provider value={replaceHistory}>
        <SidebarContent onNavigate={onNavigate} headerAction={headerAction} />
      </ReplaceHistory.Provider>
    </div>
  );
}
