import "@/i18n/shell";
import "@/i18n/environmentSwitcher";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Search } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { parseAppRoute } from "@/assistant/context";
import { bookMenuGroups, bookMenuPages } from "@/components/layout/bookMenu";
import { chapterNumberQuery, searchQuickJump, type QuickJumpItem, type QuickJumpKind } from "@/components/layout/quickJumpModel";
import { chapterNumberOfSlug, designHref, scriptingChapterHref, writingHref } from "@/environment/routes";
import { isSagaEntry, sagaPageHref } from "@/saga/sagaCatalog";
import { useBooksStore } from "@/store/booksStore";
import { useNavigationHistoryStore } from "@/store/navigationHistoryStore";
import { useSettingsStore } from "@/store/settingsStore";
import { useUiStore } from "@/store/uiStore";

const SECTIONS = ["characters", "locations", "factions", "items", "timelines", "secrets"] as const;

const KIND_LABEL: Record<QuickJumpKind, string> = {
  page: "quickJump.kind.page",
  chapter: "bookPage.chapters",
  chapterEnvironment: "bookPage.chapters",
  paragraph: "bookPage.paragraphLabel",
  canon: "quickJump.kind.canon",
  research: "research.title",
  recent: "quickJump.kind.recent",
};

/**
 * «Go to…», on Ctrl/Cmd+K, in the top bar and in the menu of a book: the pages of the book, its chapters (by number or by title), their scenes, the canon and the researches, found by name; with nothing typed, the
 * places the author worked at last and then the pages. A typed number opens that chapter, with its Design, Scripting and Writing one tap away. A list box under a combobox: arrows move, Enter opens, Escape closes.
 */
export function QuickJumpDialog() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const open = useUiStore((state) => state.quickJumpOpen);
  const setOpen = useUiStore((state) => state.setQuickJumpOpen);
  const structures = useBooksStore((state) => state.structures);
  const books = useSettingsStore((state) => state.settings.books);
  const recent = useNavigationHistoryStore((state) => state.recent);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const route = parseAppRoute(location.pathname);
  const bookId = "bookId" in route ? route.bookId : undefined;
  const structure = bookId ? structures[bookId] : undefined;
  const book = bookId ? books.find((entry) => entry.id === bookId) : undefined;

  const items = useMemo<QuickJumpItem[]>(() => {
    if (!bookId) return [];
    const sagaHref = book ? (isSagaEntry(book) ? sagaPageHref(book.id) : book.sagaId ? sagaPageHref(book.sagaId) : undefined) : undefined;
    const out: QuickJumpItem[] = [];
    for (const entry of recent) {
      if (entry.bookId === bookId) out.push({ id: `recent:${entry.pathname}`, label: entry.label, subtitle: t("quickJump.kind.recent"), path: entry.pathname, kind: "recent" });
    }
    for (const page of bookMenuPages(bookMenuGroups(bookId, { ...(sagaHref ? { sagaHref } : {}) }))) {
      out.push({ id: `page:${page.href}`, label: t(page.labelKey), subtitle: t(page.parentLabelKey ?? page.groupTitleKey), path: page.href, kind: "page" });
    }
    for (const chapter of structure?.chapters ?? []) {
      const number = chapterNumberOfSlug(chapter.slug);
      const named = number ? `${number} · ${chapter.title}` : chapter.title;
      out.push({ id: `chapter:${chapter.slug}`, label: named, subtitle: t("nav.chapterOverview"), path: `/app/books/${bookId}/chapters/${chapter.slug}`, kind: "chapter", ...(number ? { chapter: number } : {}) });
      if (number) {
        const environments = [
          ["design", designHref(bookId, { slug: chapter.slug, number })],
          ["scripting", scriptingChapterHref(bookId, { slug: chapter.slug, number })],
          ["writing", writingHref(bookId, { slug: chapter.slug, number })],
        ] as const;
        for (const [environment, path] of environments) {
          out.push({ id: `chapter:${chapter.slug}:${environment}`, label: t("quickJump.chapterIn", { number, environment: t(`environmentSwitcher.${environment}`) }), subtitle: chapter.title, path, kind: "chapterEnvironment", chapter: number });
        }
      }
      for (const paragraph of chapter.paragraphs) {
        out.push({ id: `paragraph:${chapter.slug}:${paragraph.number}`, label: paragraph.title, subtitle: chapter.title, path: `/app/books/${bookId}/chapters/${chapter.slug}/paragraphs/${paragraph.number}`, kind: "paragraph" });
      }
    }
    if (structure) {
      for (const section of SECTIONS) {
        for (const file of structure[section]) {
          const slug = file.path.split("/").pop()?.replace(/\.md$/i, "") ?? file.path;
          out.push({ id: `canon:${section}:${slug}`, label: file.name ?? slug, subtitle: t(`bookPage.${section}`), path: `/app/books/${bookId}/canon/${section}/${slug}`, kind: "canon" });
        }
      }
      for (const file of structure.researchFiles) {
        out.push({ id: `research:${file.slug}`, label: file.title || file.slug, subtitle: t("research.title"), path: `/app/books/${bookId}/research/${file.slug}`, kind: "research" });
      }
    }
    return out;
  }, [bookId, book, structure, recent, t]);

  // Nothing typed: the last places, then the pages. A typed number or name: everything that matches, the chapter and its three environments first.
  const found = useMemo(() => {
    if (query.trim()) return searchQuickJump(items, query);
    return items.filter((item) => item.kind === "recent" || item.kind === "page").slice(0, 30);
  }, [items, query]);
  const numbered = chapterNumberQuery(query);

  useEffect(() => {
    if (open) { setQuery(""); setActive(0); }
  }, [open]);

  useEffect(() => {
    const list = listRef.current;
    const option = list?.querySelector<HTMLElement>("[aria-selected='true']");
    if (!list || !option) return;
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
  }, [active, found]);

  function go(item: QuickJumpItem | undefined) {
    if (!item) return;
    setOpen(false);
    navigate(item.path);
  }

  const optionId = (index: number) => `${listId}-option-${index}`;
  return (
    <Dialog open={open && Boolean(bookId)} onOpenChange={setOpen}>
      <DialogContent aria-describedby={`${listId}-hint`} className="top-[12vh] max-w-2xl translate-y-0 gap-3 p-4 sm:p-6">
        <DialogHeader><DialogTitle>{t("quickJump.title")}</DialogTitle></DialogHeader>
        <DialogDescription id={`${listId}-hint`} className="sr-only">{t("quickJump.hint")}</DialogDescription>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <Input
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-label={t("quickJump.title")}
            {...(found.length > 0 ? { "aria-activedescendant": optionId(active) } : {})}
            value={query}
            onChange={(event) => { setQuery(event.target.value); setActive(0); }}
            placeholder={t("quickJump.placeholder")}
            className="h-11 pl-9 text-base sm:text-sm"
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") { event.preventDefault(); setActive((value) => Math.min(found.length - 1, value + 1)); }
              if (event.key === "ArrowUp") { event.preventDefault(); setActive((value) => Math.max(0, value - 1)); }
              if (event.key === "Home") { event.preventDefault(); setActive(0); }
              if (event.key === "End") { event.preventDefault(); setActive(Math.max(0, found.length - 1)); }
              if (event.key === "Enter") { event.preventDefault(); go(found[active]); }
            }}
          />
        </div>
        <div ref={listRef} id={listId} role="listbox" aria-label={t("quickJump.title")} className="relative max-h-[55dvh] overflow-auto rounded-lg border border-layer p-1">
          {found.length === 0 ? <p role="status" className="p-3 text-sm text-muted-foreground">{numbered !== null ? t("quickJump.noChapter", { number: numbered }) : t("quickJump.empty")}</p> : found.map((item, index) => (
            <div
              key={item.id}
              id={optionId(index)}
              role="option"
              aria-selected={index === active}
              tabIndex={-1}
              onMouseMove={() => setActive(index)}
              onClick={() => go(item)}
              className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-2 text-left ${index === active ? "bg-accent text-accent-foreground" : ""}`}
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{item.label}</span>
                <span className="block truncate text-xs text-muted-foreground">{item.subtitle}</span>
              </span>
              <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs uppercase tracking-wide text-muted-foreground">{t(KIND_LABEL[item.kind])}</span>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
