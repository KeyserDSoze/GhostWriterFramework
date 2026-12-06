import { useState } from "react";
import { ChevronLeft, ChevronRight, List, Route, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { tinyClass } from "@/components/autopilot/progress/dotVisuals";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { parseAppRoute } from "@/assistant/context";
import { useStudioChapterNavigation, type StudioChapterState } from "@/outline/studioChapterNavigation";
import type { DotMark } from "@/autopilot/progressDots";
import { cn } from "@/lib/utils";

const MARK: Record<StudioChapterState, DotMark> = {
  active: "working",
  pending: "review",
  waiting: "waiting",
  decided: "done",
  untouched: "todo",
};

/** Compact chapter queue inside the Copilot floating tools, present only while the Planning Studio is on screen. */
export function StudioChapterNavigator() {
  const location = useLocation();
  const route = parseAppRoute(location.pathname);
  const bookId = route.kind === "book-outline" && route.view === "studio" ? route.bookId : undefined;
  const nav = useStudioChapterNavigation(bookId);
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [jump, setJump] = useState("");
  if (!bookId || nav.chapters.length === 0) return null;

  const selected = nav.chapters.find((chapter) => chapter.key === nav.selectedKey) ?? nav.chapters.find((chapter) => chapter.state === "active") ?? null;
  const submitJump = (event: React.FormEvent) => {
    event.preventDefault();
    const number = Number(jump);
    if (Number.isInteger(number) && nav.selectChapterNumber(number)) setOpen(false);
  };
  const choose = (key: string) => { nav.selectChapter(key); setOpen(false); };

  return (
    <div data-studio-chapter-navigator="" className="relative flex items-center">
      <button
        type="button"
        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-layer bg-card px-3 text-primary shadow-lg transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        aria-label={t("studioNavigator.open")}
        aria-expanded={open}
        aria-controls="studio-chapter-navigator-panel"
        onClick={() => setOpen((value) => !value)}
      >
        <List className="h-5 w-5" aria-hidden="true" />
        <span className="sr-only">{t("studioNavigator.open")}</span>
      </button>
      {open && (
        <section
          id="studio-chapter-navigator-panel"
          aria-label={t("studioNavigator.label")}
          data-narrarium-floating-layer=""
          className="fixed inset-x-3 bottom-[calc(5rem+var(--bottom-reserve,0px)+env(safe-area-inset-bottom,0px))] z-50 max-h-[min(70dvh,32rem)] overflow-y-auto rounded-2xl border border-layer bg-card p-3 shadow-2xl motion-safe:animate-in motion-safe:fade-in sm:left-auto sm:right-4 sm:w-80 lg:absolute lg:bottom-14 lg:left-auto lg:right-0 lg:w-80"
        >
          <header className="mb-3 flex min-h-11 items-center gap-2">
            <Route className="h-4 w-4 text-primary" aria-hidden="true" />
            <h2 className="flex-1 text-sm font-semibold">{t("studioNavigator.title")}</h2>
            <button type="button" onClick={() => setOpen(false)} className="inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={t("studioNavigator.close")}><X className="h-4 w-4" aria-hidden="true" /></button>
          </header>

          <div role="group" aria-label={t("studioNavigator.view")} className="mb-3 grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
            <button type="button" aria-pressed={nav.view === "all"} onClick={nav.showAll} className="min-h-11 rounded-lg px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-background aria-pressed:shadow-sm">{t("studioNavigator.all")}</button>
            <button type="button" aria-pressed={nav.view === "one"} disabled={!selected} onClick={() => selected && choose(selected.key)} className="min-h-11 rounded-lg px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 aria-pressed:bg-background aria-pressed:shadow-sm">{t("studioNavigator.one")}</button>
          </div>

          <ol aria-label={t("studioNavigator.chapters")} className="flex flex-wrap gap-1">
            {nav.chapters.map((chapter) => {
              const label = t("studioNavigator.chapterState", { chapter: chapter.number ?? t("studioNavigator.book"), title: chapter.title, state: t(`studioNavigator.states.${chapter.state}`) });
              return (
                <li key={chapter.key} className="flex min-h-11 min-w-11 items-center justify-center">
                  <button
                    type="button"
                    data-studio-chapter-dot={chapter.key}
                    data-state={chapter.state}
                    aria-label={label}
                    aria-current={chapter.key === nav.selectedKey ? "true" : undefined}
                    title={label}
                    onClick={() => choose(chapter.key)}
                    className={cn("relative inline-flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2", chapter.key === nav.selectedKey && "bg-accent")}
                  >
                    <span className={cn("relative inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold text-slate-950 dark:text-slate-50", tinyClass("plan", MARK[chapter.state], chapter.state === "untouched"))} aria-hidden="true">{chapter.number ?? "B"}{chapter.state === "waiting" ? "!" : ""}</span>
                  </button>
                </li>
              );
            })}
          </ol>

          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" disabled={nav.chapters.length < 2} onClick={nav.previous} className="inline-flex min-h-11 items-center justify-center gap-1 rounded-lg border px-3 text-sm font-medium hover:bg-accent disabled:opacity-50"><ChevronLeft className="h-4 w-4" aria-hidden="true" />{t("studioNavigator.previous")}</button>
            <button type="button" disabled={nav.chapters.length < 2} onClick={nav.next} className="inline-flex min-h-11 items-center justify-center gap-1 rounded-lg border px-3 text-sm font-medium hover:bg-accent disabled:opacity-50">{t("studioNavigator.next")}<ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
          </div>

          <form onSubmit={submitJump} className="mt-2 flex gap-2">
            <label className="min-w-0 flex-1 text-xs font-medium">{t("studioNavigator.jump")}
              <Input value={jump} onChange={(event) => setJump(event.target.value)} inputMode="numeric" pattern="[0-9]*" className="mt-1 h-11" />
            </label>
            <button type="submit" className="mt-5 min-h-11 rounded-lg border px-3 text-sm font-medium hover:bg-accent">{t("studioNavigator.go")}</button>
          </form>

          <button type="button" disabled={!nav.chapters.some((chapter) => chapter.unresolved)} onClick={nav.nextChoice} className="mt-2 inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">{t("studioNavigator.nextChoice")}</button>
          <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" checked={nav.followLive} onChange={(event) => nav.setFollowLive(event.target.checked)} className="h-4 w-4" />
            {t("studioNavigator.followLive")}
          </label>
        </section>
      )}
    </div>
  );
}
