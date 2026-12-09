import "@/i18n/shell";
import { Suspense, createContext, lazy, useContext, useId, useState, type ComponentType, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  BookOpen,
  Bot,
  ChevronDown,
  ChevronRight,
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
import { isMacPlatform } from "@/annotations/shortcutLabel";
import { parseAppRoute } from "@/assistant/context";
import { APP_VERSION } from "@/config/version";
import { useNavigationHistoryStore } from "@/store/navigationHistoryStore";
import { getDocGroups, localizedDoc, normalizeDocLang } from "@/lib/docs";
import { bookMenuEntryOf, bookMenuGroups, type BookMenuGroup, type BookMenuGroupId, type BookMenuItem } from "@/components/layout/bookMenu";
import { withAutopilotTranslations } from "@/i18n/autopilot";
import { LazyPartBoundary } from "@/components/layout/LazyPartBoundary";
import { isSagaEntry, sagaPageHref } from "@/saga/sagaCatalog";
import { HighlighterIcon } from "@/components/layout/HighlighterIcon";

// What needs the author in this book (drafts to choose, entries to approve, the autopilot's question): it reads the book, so it loads apart from the menu.
const NeedsYou = lazy(withAutopilotTranslations(() => import("@/components/layout/NeedsYou").then((module) => ({ default: module.NeedsYou }))));

function ItemIcon({ item }: { item: { icon: ComponentType<{ className?: string }> } }) {
  const Icon = item.icon;
  return <Icon className="h-4 w-4" aria-hidden="true" />;
}

/** Whether the links of the menu replace the current entry of the history (the step of the open drawer on a phone). */
const ReplaceHistory = createContext(false);

interface NavItem {
  label: string;
  href: string;
  icon: React.ReactNode;
}

/** `page`: the page itself is open; `within`: a page under this entry is (a member of the team, a chapter of Writing). */
type NavCurrent = "page" | "within" | false;

function NavLink({
  item,
  active,
  onNavigate,
}: {
  item: NavItem;
  active: NavCurrent | boolean;
  onNavigate?: () => void;
}) {
  const replace = useContext(ReplaceHistory);
  return (
    <Link
      to={item.href}
      replace={replace}
      onClick={onNavigate}
      aria-current={active === "within" ? "true" : active ? "page" : undefined}
      className={cn(
        "flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors [@media(pointer:coarse)]:min-h-11",
        active === "within"
          ? "bg-accent font-medium text-accent-foreground"
          : active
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

/**
 * An entry with sub-rows (the Team: its overview, then the Squads and each member): the row itself, a button that opens and closes the sub-rows, and the sub-rows indented under it. The branch is open
 * on the entry's own page and on any of its members, and otherwise as the author left it for this book on this device.
 */
function NavBranch({ bookId, item, pathname, onNavigate }: { bookId: string; item: BookMenuItem; pathname: string; onNavigate?: () => void }) {
  const { t } = useTranslation();
  const id = useId();
  const key = `${bookId}:${item.href}`;
  const choice = useNavGroupsStore((state) => state.choices[key]);
  const setOpen = useNavGroupsStore((state) => state.setOpen);
  const [closedHere, setClosedHere] = useState<string | null>(null);
  const path = pathname.replace(/\/+$/, "") || "/";
  const members = item.members ?? [];
  const here = path === item.href || members.some((member) => member.href === path);
  const open = here ? closedHere !== path : choice === "open";
  const label = t(item.labelKey);
  const toggle = () => {
    if (here) setClosedHere(open ? path : null);
    setOpen(key, !open);
  };
  return (
    <div>
      <div className="flex items-stretch gap-0.5">
        <div className="min-w-0 flex-1">
          <NavLink item={{ label, href: item.href, icon: <ItemIcon item={item} /> }} active={path === item.href ? "page" : here ? "within" : false} onNavigate={onNavigate} />
        </div>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-members`}
          aria-label={t(open ? "nav.collapseBranch" : "nav.expandBranch", { name: label })}
          data-nav-branch={item.href}
          onClick={toggle}
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center self-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
        >
          <ChevronRight aria-hidden="true" className={cn("h-4 w-4 motion-safe:transition-transform", open && "rotate-90")} />
        </button>
      </div>
      <ul id={`${id}-members`} hidden={!open} className="ml-5 mt-0.5 space-y-0.5 border-l border-layer pl-1.5">
        {members.map((member) => (
          <li key={member.href}>
            <NavLink item={{ label: t(member.labelKey), href: member.href, icon: <ItemIcon item={member} /> }} active={path === member.href} onNavigate={onNavigate} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function SidebarContent({ onNavigate, onDismiss, headerAction }: { onNavigate?: () => void; onDismiss?: () => void; headerAction?: ReactNode }) {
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
  const currentEntry = bookMenuEntryOf(groups, location.pathname);
  const currentGroup = currentEntry?.group.id ?? null;
  const choices = useNavGroupsStore((state) => state.choices);
  const setOpen = useNavGroupsStore((state) => state.setOpen);
  const [closedHere, setClosedHere] = useState<{ group: BookMenuGroupId; pathname: string } | null>(null);
  const isOpen = (group: BookMenuGroup) => group.id === currentGroup
    ? !(closedHere?.group === group.id && closedHere.pathname === location.pathname)
    : (choices[group.id] ?? (group.collapsedByDefault ? "closed" : "open")) === "open";
  const toggleGroup = (group: BookMenuGroup) => {
    const open = isOpen(group);
    if (group.id === currentGroup) setClosedHere(open ? { group: group.id, pathname: location.pathname } : null);
    setOpen(group.id, !open);
  };
  const currentOf = (group: BookMenuGroup, href: string): NavCurrent => (currentEntry?.group.id === group.id && currentEntry.item.href === href ? (location.pathname.replace(/\/+$/, "") === href ? "page" : "within") : false);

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
        <Link to="/app/patch-notes" replace={replaceHistory} onClick={onNavigate} title={t("patchNotes.title")} className="ml-auto inline-flex shrink-0 items-center rounded-full border px-2 py-1 font-mono text-xs [@media(pointer:coarse)]:min-h-11 text-muted-foreground transition hover:border-primary/40 hover:text-foreground">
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
                <NavLink item={{ label: t("nav.backToPrevious"), href: previous.pathname, icon: <Library className="h-4 w-4" /> }} active={false} onNavigate={onNavigate} />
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
            <div className="space-y-1 px-2 pb-1">
              <button
                type="button"
                onClick={() => { (onDismiss ?? onNavigate)?.(); useUiStore.getState().setQuickJumpOpen(true); }}
                className="flex w-full items-center gap-2 rounded-md border border-layer bg-background px-3 py-2 text-left text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11"
              >
                <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{t("nav.quickJump")}</span>
                <kbd className="hidden shrink-0 rounded border bg-muted px-1.5 py-0.5 font-mono text-xs lg:inline">{isMacPlatform() ? "⌘K" : "Ctrl K"}</kbd>
              </button>
              <LazyPartBoundary onError={() => undefined}><Suspense fallback={null}><NeedsYou bookId={bookId} onNavigate={onNavigate} /></Suspense></LazyPartBoundary>
            </div>
            <nav aria-label={book?.name ?? t("nav.currentBook")} className="space-y-2 px-2">
              {groups.map((group) => group.items.length === 1 && group.items[0]
                ? group.items[0].expandable && group.items[0].members?.length
                ? (
                  <div key={group.id}><NavBranch bookId={bookId} item={group.items[0]} pathname={location.pathname} onNavigate={onNavigate} /></div>
                )
                : (
                  <div key={group.id}>
                    <NavLink item={{ label: t(group.items[0].labelKey), href: group.items[0].href, icon: <ItemIcon item={group.items[0]} /> }} active={currentOf(group, group.items[0].href)} onNavigate={onNavigate} />
                  </div>
                )
                : (
                  <NavSection key={group.id} title={t(group.titleKey)} open={isOpen(group)} onToggle={() => toggleGroup(group)}>
                    {group.items.map((item) => (
                      <li key={item.href}>
                        <NavLink item={{ label: t(item.labelKey), href: item.href, icon: <ItemIcon item={item} /> }} active={currentOf(group, item.href)} onNavigate={onNavigate} />
                      </li>
                    ))}
                  </NavSection>
                ))}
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
            item={{ label: t("nav.autopilotAllBooks"), href: "/app/autopilot", icon: <Plane className="h-4 w-4" /> }}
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
 * goes to the page before the menu. `onDismiss`: what a control that opens something else than a page does to close the menu (it gives the step back). `headerAction`: what closes the drawer.
 */
export function MobileSidebar({ onNavigate, onDismiss, replaceHistory = false, headerAction }: { onNavigate?: () => void; onDismiss?: () => void; replaceHistory?: boolean; headerAction?: ReactNode }) {
  return (
    <div className="flex h-full max-h-[100dvh] w-full flex-col bg-card">
      <ReplaceHistory.Provider value={replaceHistory}>
        <SidebarContent onNavigate={onNavigate} onDismiss={onDismiss} headerAction={headerAction} />
      </ReplaceHistory.Provider>
    </div>
  );
}
