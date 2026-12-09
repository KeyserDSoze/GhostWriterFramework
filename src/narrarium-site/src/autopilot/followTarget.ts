import type { AutopilotActivity, AutopilotTaskKind } from "narrarium-engine";
import { taskHref } from "@/autopilot/liveText";
import { autopilotLiveHref, scalettaHref } from "@/autopilot/pageRoute";

/**
 * The page a step of the autopilot concerns, for «Follow» (the action of the live panel and of every row of «Last done») and for «Follow along» (the mode that
 * keeps the page in step with the run). Pure: it reads the step and the chapters the book has now, and says where to go.
 */

/** What the page is, in the words of the label: a scene, a chapter, its readers' evaluations, the Synopsis, the Autopilot page. */
export type FollowKind = "scene" | "chapter" | "readers" | "synopsis" | "autopilot";

/** A chapter the book has, as the page can open it: its folder name, and the numbers of its paragraphs. */
export interface FollowChapter {
  slug: string;
  paragraphs: readonly string[];
}

export interface FollowTarget {
  /** The address in the app, without the base of the site. */
  href: string;
  kind: FollowKind;
  chapter?: number;
  scene?: number;
}

/** The steps that write a chapter's scenes: the page is the scene when it exists, else the chapter. */
const WRITING: ReadonlySet<AutopilotTaskKind> = new Set(["scenes", "write"]);
/** The steps of the simulated readers and the specialists: their evaluations of the chapter. */
const READING: ReadonlySet<AutopilotTaskKind> = new Set(["reader", "readers-summary", "specialists"]);
/** The steps that judge or rework a chapter that is written: the chapter. */
const REWORK: ReadonlySet<AutopilotTaskKind> = new Set(["director-review", "repair", "consolidate", "impact", "revise"]);
/** The steps of the plan: the Synopsis (the entry of the chapter when the step has one). */
const SYNOPSIS: ReadonlySet<AutopilotTaskKind> = new Set(["concept", "plan", "plan-reader", "plan-review", "replan", "summarize-imported"]);

/** The step of an editorial run (the pilot's units): what it works on is the chapter it is about, whatever the stage. */
const EDITORIAL: ReadonlySet<AutopilotTaskKind> = new Set(["editorial"]);

/** The number a chapter's folder name starts with (`003-the-gate`), or 0. */
function numberOf(slug: string): number {
  const match = /^(\d+)-/.exec(slug);
  return match ? Number(match[1]) : 0;
}

const encode = encodeURIComponent;
const chapterPath = (bookId: string, slug: string) => `/app/books/${encode(bookId)}/chapters/${encode(slug)}`;
const padded = (value: number) => String(value).padStart(3, "0");

/**
 * Where a step leads. A step of a chapter leads to the chapter's page (to the scene's when it is one and the book has it, to the chapter's evaluations
 * for the readers), and to the chapter's entry in the Synopsis while the chapter is not in the book yet; a step of the plan leads to the Synopsis; the last judgement
 * and the rest lead to the step on the Autopilot page.
 */
export function followTargetOf(activity: Pick<AutopilotActivity, "id" | "task" | "chapterNumber" | "sceneNumber">, context: { bookId: string; chapters: readonly FollowChapter[] }): FollowTarget {
  const { bookId, chapters } = context;
  const number = activity.chapterNumber && activity.chapterNumber > 0 ? activity.chapterNumber : undefined;
  const chapter = number ? chapters.find((candidate) => numberOf(candidate.slug) === number) : undefined;
  const entry = number ? { href: `${scalettaHref(bookId)}#outline-chapter-${number}`, kind: "synopsis" as const, chapter: number } : null;

  if (WRITING.has(activity.task) || READING.has(activity.task) || REWORK.has(activity.task)) {
    if (!number) return { href: taskHref(bookId, activity.id), kind: "autopilot" };
    if (!chapter) return entry ?? { href: taskHref(bookId, activity.id), kind: "autopilot" };
    if (WRITING.has(activity.task) && activity.sceneNumber && chapter.paragraphs.includes(padded(activity.sceneNumber))) {
      return { href: `${chapterPath(bookId, chapter.slug)}/paragraphs/${padded(activity.sceneNumber)}`, kind: "scene", chapter: number, scene: activity.sceneNumber };
    }
    if (READING.has(activity.task)) return { href: `${chapterPath(bookId, chapter.slug)}/reader-evaluations`, kind: "readers", chapter: number };
    return { href: chapterPath(bookId, chapter.slug), kind: "chapter", chapter: number };
  }
  if (EDITORIAL.has(activity.task)) {
    // A unit with no chapter is the description of the book; a chapter that is not in the book yet is its entry of the Synopsis; else the chapter (its scene when it is one).
    if (!number) return { href: scalettaHref(bookId), kind: "synopsis" };
    if (!chapter) return entry!;
    if (activity.sceneNumber && chapter.paragraphs.includes(padded(activity.sceneNumber))) {
      return { href: `${chapterPath(bookId, chapter.slug)}/paragraphs/${padded(activity.sceneNumber)}`, kind: "scene", chapter: number, scene: activity.sceneNumber };
    }
    return { href: chapterPath(bookId, chapter.slug), kind: "chapter", chapter: number };
  }
  if (SYNOPSIS.has(activity.task)) return entry ?? { href: scalettaHref(bookId), kind: "synopsis" };
  return { href: taskHref(bookId, activity.id), kind: "autopilot" };
}

/** The address of the Autopilot page of the book: where a step that has no page of its own, and a book with nothing to follow, lead. */
export function followFallbackHref(bookId: string): string {
  return autopilotLiveHref(bookId);
}

/** Whether two addresses are the same page (the part after `#` is a place in the page, not another page). */
export function samePage(left: string, right: string): boolean {
  const strip = (href: string) => href.replace(/#.*$/, "");
  return strip(left) === strip(right);
}
