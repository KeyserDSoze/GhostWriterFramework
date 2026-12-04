import { memo, useId, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Loader2, X } from "lucide-react";
import "@/i18n/progressDots";
import { DOT_GROUP, DOT_MARKS, DOTS_OBJECTS, OBJECT_STATES, isQuiet, markOfState, sceneMarks, type DotItem, type DotMark, type DotScene, type DotState, type DotsObject, type DotsView, type ProgressDots } from "@/autopilot/progressDots";
import { designHref, scriptingChapterHref, writingHref } from "@/environment/routes";
import { ACCENT, BADGE, bodyClass, tinyClass } from "@/components/autopilot/progress/dotVisuals";
import { cn } from "@/lib/utils";

type Translate = TFunction;

const stateKey = (object: DotsObject, state: DotState) => `progressDots.states.${object}.${state}`;
const stateWord = (t: Translate, object: DotsObject, state: DotState) => t(stateKey(object, state));

/** «12 done · 1 working · 24 to do · 25 untouched»: what the dots in the shown set are in, each in the words of the object, and how many stay still. */
export function countsText(t: Translate, object: DotsObject, view: Pick<DotsView, "counts" | "focus">): string {
  const parts: string[] = [];
  if (view.focus) parts.push(t("progressDots.askedCount", { count: view.counts.requested }));
  for (const mark of DOT_MARKS) {
    const count = view.counts.byMark[mark];
    if (!count) continue;
    const state = OBJECT_STATES[object].find((entry) => markOfState(object, entry) === mark)!;
    parts.push(t(`progressDots.counts.${object}.${state}`, { count }));
  }
  if (view.counts.untouched) parts.push(t("progressDots.counts.untouched", { count: view.counts.untouched }));
  return parts.join(" · ");
}

/** What a screen reader hears of one object as a whole. */
export function summaryText(t: Translate, view: DotsView): string {
  return t("progressDots.summary", { count: view.counts.total, object: t(`progressDots.objects.${view.object}`), counts: countsText(t, view.object, view) });
}

/** The label of a dot: the chapter and its state, whether this run asks for it, and for a chapter with scenes how its scenes are. */
export function itemLabel(t: Translate, object: DotsObject, item: DotItem, focus: boolean): string {
  const chapter = item.title ? t("progressDots.chapterTitled", { number: item.number, title: item.title }) : t("progressDots.chapter", { number: item.number });
  const parts = [t("progressDots.item", { chapter, state: stateWord(t, object, item.state) })];
  if (focus) parts.push(item.requested ? t("progressDots.asked") : t("progressDots.still"));
  if (item.scenes?.length) {
    const marks = sceneMarks(item);
    const details = DOT_MARKS.filter((mark) => marks[mark] > 0).map((mark) => t(`progressDots.counts.${object}.${OBJECT_STATES[object].find((state) => markOfState(object, state) === mark)}`, { count: marks[mark] }));
    parts.push(t("progressDots.scenesLine", { count: item.scenes.length, details: details.join(", ") }));
  }
  return parts.join(", ");
}

/** The small dot of a scene (or of a chapter in the strip): its shape and fill are its state; a cross in the error. Decorative: the capsule says what it holds. */
export function TinyDot({ object, mark, quiet = false, size = "h-3 w-3", className }: { object: DotsObject; mark: DotMark; quiet?: boolean; size?: string; className?: string }) {
  return (
    <span data-dot-tiny={mark} aria-hidden="true" className={cn("relative inline-flex shrink-0 items-center justify-center", size, tinyClass(object, mark, quiet), className)}>
      {mark === "error" && <X className="h-2 w-2" strokeWidth={4} />}
    </span>
  );
}

function SceneDots({ object, scenes, quiet }: { object: DotsObject; scenes: readonly DotScene[]; quiet: boolean }) {
  if (!scenes.length) return null;
  return (
    <span aria-hidden="true" className="flex max-w-full flex-wrap justify-center gap-[3px]">
      {scenes.map((scene) => <TinyDot key={scene.number} object={object} mark={scene.mark} quiet={quiet && scene.mark !== "working"} />)}
    </span>
  );
}

function Badge({ mark }: { mark: DotMark }) {
  const badge = BADGE[mark];
  if (!badge) return null;
  const Icon = badge.icon;
  return (
    <span aria-hidden="true" className={cn("absolute -right-1.5 -top-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full", badge.className)}>
      <Icon className="h-2.5 w-2.5" strokeWidth={3.5} />
    </span>
  );
}

interface DotProps {
  object: DotsObject;
  item: DotItem;
  view: Pick<DotsView, "focus">;
  href: string;
  label: string;
}

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ring-offset-background";
const COARSE = "[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11";

/** A round dot with the number of the chapter: the plan. The one that works now is larger, with a ring that turns and a gentle pulse (still, with less motion); the asked ones have an outline. */
const PlanDot = memo(function PlanDot({ object, item, view, href, label }: DotProps) {
  const quiet = isQuiet(view, item);
  const working = item.mark === "working";
  return (
    <li className={cn("flex h-10 min-w-10 items-center justify-center", COARSE)}>
      <Link
        to={href}
        aria-label={label}
        title={label}
        data-dot-object={object}
        data-dot-number={item.number}
        data-dot-state={item.state}
        data-dot-mark={item.mark}
        data-dot-requested={item.requested ? "" : undefined}
        data-dot-quiet={quiet ? "" : undefined}
        data-dot-current={item.current ? "" : undefined}
        className={cn("relative inline-flex items-center justify-center rounded-full text-xs font-semibold tabular-nums transition-transform", FOCUS, quiet ? "h-[1.625rem] min-w-[1.625rem] px-0.5" : "h-[1.875rem] min-w-[1.875rem] px-1", bodyClass(object, item.mark, quiet), view.focus && item.requested && !working && cn("outline outline-2 outline-offset-2", ACCENT[object].outline), working && "z-10 scale-[1.2] shadow-md motion-safe:animate-pulse")}
      >
        {working && <span aria-hidden="true" className={cn("pointer-events-none absolute -inset-[5px] rounded-full border-[3px] border-transparent border-t-current motion-safe:animate-spin", ACCENT[object].text)} />}
        <span aria-hidden="true">{item.number}</span>
        {!quiet && <Badge mark={item.mark} />}
      </Link>
    </li>
  );
});

/**
 * A capsule with the number of the chapter and a row of tiny dots for its scenes: the Scripting is a box in monospace with squares (the lines of a script) and the Writing a pill
 * in serif with round dots (the pages), each with its accent.
 */
const Capsule = memo(function Capsule({ object, item, view, href, label }: DotProps) {
  const quiet = isQuiet(view, item);
  const working = item.mark === "working";
  const scripting = object === "scripting";
  return (
    <li className={cn("flex min-w-[3.75rem] items-start justify-center py-1", COARSE)}>
      <Link
        to={href}
        aria-label={label}
        title={label}
        data-dot-object={object}
        data-dot-number={item.number}
        data-dot-state={item.state}
        data-dot-mark={item.mark}
        data-dot-requested={item.requested ? "" : undefined}
        data-dot-quiet={quiet ? "" : undefined}
        data-dot-current={item.current ? "" : undefined}
        className={cn("relative flex min-w-[3.75rem] max-w-[4.75rem] flex-col items-center gap-1 px-2 py-1 transition-transform", scripting ? "rounded-md font-mono" : "rounded-[1.25rem] font-serif", FOCUS, bodyClass(object, item.mark, quiet), view.focus && item.requested && !working && cn("outline outline-2 outline-offset-2", ACCENT[object].outline), working && "z-10 scale-[1.08] shadow-md motion-safe:animate-pulse")}
      >
        <span aria-hidden="true" className="inline-flex items-center gap-1 text-xs font-semibold tabular-nums">
          {working && <Loader2 className="h-3 w-3 motion-safe:animate-spin" strokeWidth={3} />}
          {scripting ? `{${item.number}}` : item.number}
        </span>
        <SceneDots object={object} scenes={item.scenes ?? []} quiet={quiet} />
        {!quiet && <Badge mark={item.mark} />}
      </Link>
    </li>
  );
});

/** The first and last chapter of a group, for the words that name it. */
function groupsOf<T extends { number: number }>(items: readonly T[]): T[][] {
  const groups: T[][] = [];
  for (let index = 0; index < items.length; index += DOT_GROUP) groups.push(items.slice(index, index + DOT_GROUP));
  return groups;
}

/** The dots of one object, in rows of five with a thin gap, each a way to its chapter. */
/** The most dots drawn at once: a book of thousands of chapters shows the ones that matter (asked, working, waiting, failed) and the ones around where the work is; the counters count them all. */
export const GRID_LIMIT = 240;

export function dotsToDraw(view: DotsView, limit = GRID_LIMIT): DotItem[] {
  if (view.items.length <= limit) return [...view.items];
  const chosen = new Set<number>();
  for (const item of view.items) if (chosen.size < limit && !isQuiet(view, item)) chosen.add(item.number);
  const focus = view.items.findIndex((item) => item.mark === "working") >= 0 ? view.items.findIndex((item) => item.mark === "working") : Math.max(0, view.items.findIndex((item) => item.mark !== "done"));
  for (let step = 0; chosen.size < limit && step < view.items.length; step += 1) {
    for (const at of [focus + step, focus - step]) if (chosen.size < limit && view.items[at]) chosen.add(view.items[at].number);
  }
  return view.items.filter((item) => chosen.has(item.number));
}

export const DotsGrid = memo(function DotsGrid({ bookId, view, slugOf, describedBy }: { bookId: string; view: DotsView; slugOf: (number: number) => string | undefined; describedBy?: string }) {
  const { t } = useTranslation();
  const object = view.object;
  const drawn = dotsToDraw(view);
  const hidden = view.items.length - drawn.length;
  const hrefOf = (item: DotItem) => {
    const chapter = { number: item.number, ...(slugOf(item.number) ? { slug: slugOf(item.number) } : {}) };
    return object === "plan" ? designHref(bookId, chapter) : object === "scripting" ? scriptingChapterHref(bookId, chapter) : writingHref(bookId, chapter);
  };
  const capsule = object !== "plan";
  const Cell = capsule ? Capsule : PlanDot;
  return (
    <ul data-dots-grid={object} aria-label={t("progressDots.list", { object: t(`progressDots.objects.${object}`) })} aria-describedby={describedBy} className="flex flex-wrap gap-x-3 gap-y-0.5">
      {groupsOf(drawn).map((group) => (
        <li key={group[0].number} className="list-none">
          <ul aria-label={t("progressDots.group", { from: group[0].number, to: group[group.length - 1].number })} className={cn("flex", capsule ? "gap-1.5" : "gap-1")}>
            {group.map((item) => <Cell key={item.number} object={object} item={item} view={view} href={hrefOf(item)} label={itemLabel(t, object, item, view.focus)} />)}
          </ul>
        </li>
      ))}
      {hidden > 0 && <li data-dots-hidden="" className="list-none self-center text-xs text-muted-foreground">{t("progressDots.hidden", { count: hidden })}</li>}
    </ul>
  );
});

/** What each symbol means, for the object on show: every state with its own dot, and the two ways a dot is asked or left as it is. */
export function DotsLegend({ object }: { object: DotsObject }) {
  const { t } = useTranslation();
  const capsule = object !== "plan";
  const sample = (mark: DotMark, quiet = false, requested = false) => (
    <span aria-hidden="true" className="inline-flex h-6 w-6 items-center justify-center">
      {capsule ? (
        <span className={cn("relative inline-flex h-5 w-5 items-center justify-center", object === "scripting" ? "rounded-md" : "rounded-full", bodyClass(object, mark, quiet), requested && cn("outline outline-2 outline-offset-1", ACCENT[object].outline))}><Badge mark={mark} /></span>
      ) : (
        <span className={cn("relative inline-flex items-center justify-center rounded-full", quiet ? "h-4 w-4" : "h-5 w-5", bodyClass(object, mark, quiet), requested && cn("outline outline-2 outline-offset-1", ACCENT[object].outline))}><Badge mark={mark} /></span>
      )}
    </span>
  );
  return (
    <ul data-dots-legend={object} aria-label={t("progressDots.legend")} className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {OBJECT_STATES[object].map((state) => (
        <li key={state} className="inline-flex items-center gap-1">
          {sample(markOfState(object, state))}
          {capsule && <TinyDot object={object} mark={markOfState(object, state)} className="mx-1" />}
          <span>{stateWord(t, object, state)}</span>
        </li>
      ))}
      <li className="inline-flex items-center gap-1">{sample("todo", false, true)}<span>{t("progressDots.legendAsked")}</span></li>
      <li className="inline-flex items-center gap-1">{sample("done", true)}<span>{t("progressDots.legendStill")}</span></li>
    </ul>
  );
}

const OBJECT_ICON_SHAPE: Record<DotsObject, string> = { plan: "rounded-full", scripting: "rounded-[3px]", writing: "rounded-[0.4rem]" };

/** The words and the dots of one object: what it is, what is wrong with reading it, the counters, the dots and the legend. */
function ObjectPanel({ bookId, view, slugOf, reading, summaryId }: { bookId: string; view: DotsView; slugOf: (number: number) => string | undefined; reading: boolean; summaryId: string }) {
  const { t } = useTranslation();
  const object = view.object;
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">{t(`progressDots.objectHelp.${object}`)}</p>
      {!view.known && object === "scripting" && <p data-dots-unknown className="rounded-md bg-muted p-2 text-xs text-muted-foreground">{t("progressDots.unknown")}</p>}
      {reading && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 motion-safe:animate-spin" aria-hidden="true" />{t("progressDots.reading")}</p>}
      {view.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("progressDots.empty")}</p>
      ) : (
        <>
          <p id={`${summaryId}-${object}`} data-dots-counts className="text-sm font-medium tabular-nums">{countsText(t, object, view)}<span className="sr-only">. {summaryText(t, view)}</span></p>
          <DotsGrid bookId={bookId} view={view} slugOf={slugOf} describedBy={`${summaryId}-${object}`} />
          <DotsLegend object={object} />
        </>
      )}
    </div>
  );
}


/**
 * The three objects the autopilot works on, as dots: the plan (a round dot for each chapter), the scripting and the writing (a capsule for each chapter, with a dot for each of its
 * scenes). Three tabs, the one the autopilot is on open (the author may open another, and it stays); under it the words of the dots, the counters and the legend.
 */
export const DotsBoard = memo(function DotsBoard({ bookId, dots, slugOf, reading = false }: { bookId: string; dots: ProgressDots; slugOf: (number: number) => string | undefined; reading?: boolean }) {
  const { t } = useTranslation();
  const [chosen, setChosen] = useState<DotsObject | null>(null);
  const base = useId();
  const object = chosen ?? dots.active;
  const summaryId = `${base}-summary`;
  const panelId = `${base}-panel`;
  return (
    <div data-progress-dots={object} className="space-y-3">
      <div role="group" aria-label={t("progressDots.tabsLabel")} className="grid grid-cols-3 gap-1 rounded-md bg-muted p-1">
        {DOTS_OBJECTS.map((entry) => {
          const entryView = dots.objects[entry];
          const asked = entryView.focus ? entryView.counts.requested : entryView.counts.total;
          const done = entryView.focus ? entryView.items.filter((item) => item.requested && item.mark === "done").length : entryView.counts.byMark.done;
          const on = entry === object;
          return (
            <button
              key={entry}
              type="button"
              aria-pressed={on}
              aria-controls={panelId}
              data-dots-tab={entry}
              onClick={() => setChosen(entry)}
              className={cn("flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-sm px-1.5 py-1 text-xs font-medium ring-offset-background transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:flex-row sm:gap-2 sm:text-sm", on ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
            >
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden="true" className={cn("inline-block h-3 w-3 border-2", OBJECT_ICON_SHAPE[entry], ACCENT[entry].edge)} />
                {t(`progressDots.objects.${entry}`)}
              </span>
              <span className="inline-flex items-center gap-1 text-xs font-normal tabular-nums text-muted-foreground">
                {entryView.items.length ? `${done}/${asked}` : "–"}
                {dots.active === entry && <span data-dots-now className="rounded-full bg-primary/15 px-1.5 font-medium text-foreground">{t("progressDots.here")}<span className="sr-only">. {t("progressDots.nowHere")}</span></span>}
              </span>
            </button>
          );
        })}
      </div>
      <div id={panelId} data-dots-panel={object}>
        <ObjectPanel bookId={bookId} view={dots.objects[object]} slugOf={slugOf} reading={reading} summaryId={summaryId} />
      </div>
    </div>
  );
});

/** The most chapters the small strip draws. */
const STRIP_LIMIT = 240;

/**
 * The small strip of the dock and of the card of a book: the dots of the object the autopilot is on, tiny, in groups of five, with the counters. Not a control (the page is
 * a link away): it is one picture with the summary for a screen reader.
 */
export const DotsStrip = memo(function DotsStrip({ dots, className }: { dots: ProgressDots; className?: string }) {
  const { t } = useTranslation();
  const object = dots.active;
  const view = dots.objects[object];
  if (!view.items.length) return null;
  const shown = view.items.slice(0, STRIP_LIMIT);
  return (
    <div data-dots-strip={object} className={cn("min-w-0 space-y-1", className)}>
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <span className={cn("inline-flex items-center gap-1 font-semibold", ACCENT[object].text)}>
          <span aria-hidden="true" className={cn("inline-block h-2.5 w-2.5 border-2", OBJECT_ICON_SHAPE[object], ACCENT[object].edge)} />
          {t(`progressDots.objects.${object}`)}
        </span>
        <span className="tabular-nums">{countsText(t, object, view)}</span>
      </p>
      <div role="img" aria-label={summaryText(t, view)} className="flex flex-wrap gap-x-2 gap-y-1.5 py-1">
        {groupsOf(shown).map((group) => (
          <span key={group[0].number} className="inline-flex gap-[3px]">
            {group.map((item) => <TinyDot key={item.number} object={object} mark={item.mark} quiet={isQuiet(view, item)} size="h-3 w-3" />)}
          </span>
        ))}
      </div>
    </div>
  );
});
