import { Check, CircleAlert, RotateCcw, X, type LucideIcon } from "lucide-react";
import type { DotMark, DotsObject } from "@/autopilot/progressDots";

/**
 * How the dots are drawn. An object has its shape (the plan is round, the scripting a box in monospace with squares for its scenes, the writing a pill in serif with round
 * dots for its scenes) and its accent colour; a state has its own fill, edge and symbol on top of it. The colour only helps: every state differs from the others by its
 * fill (empty, half, full), its edge (dotted, dashed, solid, double) or its symbol (a check, an exclamation, a cross, an arrow back), and has its words in the legend and in the label.
 */

export interface Accent {
  /** The edge, the text and the symbols of the accent (light, dark). */
  text: string;
  edge: string;
  solid: string;
  tint: string;
  outline: string;
}

export const ACCENT: Record<DotsObject, Accent> = {
  plan: {
    text: "text-sky-800 dark:text-sky-300",
    edge: "border-sky-700 dark:border-sky-400",
    solid: "border-sky-700 bg-sky-700 text-white dark:border-sky-400 dark:bg-sky-400 dark:text-sky-950",
    tint: "border-sky-700 bg-sky-100 text-sky-950 dark:border-sky-400 dark:bg-sky-950 dark:text-sky-100",
    outline: "outline-sky-700 dark:outline-sky-300",
  },
  scripting: {
    text: "text-violet-800 dark:text-violet-300",
    edge: "border-violet-700 dark:border-violet-400",
    solid: "border-violet-700 bg-violet-700 text-white dark:border-violet-400 dark:bg-violet-400 dark:text-violet-950",
    tint: "border-violet-700 bg-violet-100 text-violet-950 dark:border-violet-400 dark:bg-violet-950 dark:text-violet-100",
    outline: "outline-violet-700 dark:outline-violet-300",
  },
  writing: {
    text: "text-teal-800 dark:text-teal-300",
    edge: "border-teal-700 dark:border-teal-400",
    solid: "border-teal-700 bg-teal-700 text-white dark:border-teal-400 dark:bg-teal-400 dark:text-teal-950",
    tint: "border-teal-700 bg-teal-100 text-teal-950 dark:border-teal-400 dark:bg-teal-950 dark:text-teal-100",
    outline: "outline-teal-700 dark:outline-teal-300",
  },
};

const WAITING = "border-2 border-amber-600 bg-amber-100 text-amber-950 dark:border-amber-400 dark:bg-amber-950 dark:text-amber-100";
const ERROR = "border-2 border-red-700 bg-red-100 text-red-950 dark:border-red-400 dark:bg-red-950 dark:text-red-100";
const TODO = "border border-dotted border-slate-600 bg-background text-slate-800 dark:border-slate-400 dark:text-slate-200";
const QUIET = "border border-slate-400 bg-muted text-muted-foreground dark:border-slate-600";

/** The body of a big dot or a capsule in a state: fill, edge and text. A quiet one (not asked, when something else is) loses its accent and keeps its edge and its symbol. */
export function bodyClass(object: DotsObject, mark: DotMark, quiet: boolean): string {
  const accent = ACCENT[object];
  if (quiet) return mark === "review" ? `${QUIET} border-dashed` : mark === "done" ? `${QUIET} border-solid` : mark === "ready" ? `${QUIET} border-2` : `${QUIET} border-dotted`;
  switch (mark) {
    case "done":
      return `border-2 ${accent.solid}`;
    case "ready":
      return `border-2 ${accent.tint}`;
    case "working":
      return `border-2 ${accent.edge} bg-background text-foreground`;
    case "review":
      return `border-2 border-dashed ${accent.edge} bg-background text-foreground`;
    case "waiting":
      return WAITING;
    case "error":
      return ERROR;
    default:
      return TODO;
  }
}

/** The small symbol on the corner of a big dot, for the states that have one. */
export const BADGE: Partial<Record<DotMark, { icon: LucideIcon; className: string }>> = {
  done: { icon: Check, className: "bg-emerald-700 text-white dark:bg-emerald-300 dark:text-emerald-950" },
  waiting: { icon: CircleAlert, className: "bg-amber-800 text-white dark:bg-amber-300 dark:text-amber-950" },
  error: { icon: X, className: "bg-red-700 text-white dark:bg-red-300 dark:text-red-950" },
  review: { icon: RotateCcw, className: "bg-background text-foreground ring-1 ring-current" },
};

/**
 * The look of a small dot (a scene, or a chapter in the strip): the shape says the object (round, or a square for the scripting), the fill says the state (full, half, empty),
 * the edge says the rest (dashed to look at again, double and big for the one that works now), a diamond for a wait for the author and a square with a cross for an error.
 */
export function tinyClass(object: DotsObject, mark: DotMark, quiet: boolean): string {
  const shape = object === "scripting" ? "rounded-[3px]" : "rounded-full";
  const colour = quiet ? "text-slate-600 dark:text-slate-400" : ACCENT[object].text;
  switch (mark) {
    case "done":
      return `${shape} ${colour} border border-current bg-current`;
    case "ready":
      return `${shape} ${colour} border border-current bg-[linear-gradient(90deg,currentColor_50%,transparent_50%)]`;
    case "working":
      return `${shape} ${colour} border border-current bg-current ring-2 ring-current ring-offset-1 ring-offset-background motion-safe:animate-pulse scale-125`;
    case "review":
      return `${shape} ${colour} border-2 border-dashed border-current bg-background`;
    case "waiting":
      return "rotate-45 rounded-[2px] border border-amber-800 bg-amber-400 dark:border-amber-200 dark:bg-amber-400";
    case "error":
      return "rounded-[3px] border border-red-900 bg-red-700 text-white dark:border-red-200 dark:bg-red-400 dark:text-red-950";
    default:
      return `${shape} border border-slate-500 bg-transparent dark:border-slate-400`;
  }
}
