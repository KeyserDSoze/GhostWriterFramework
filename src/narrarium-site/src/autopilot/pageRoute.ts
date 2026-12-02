import { parseAppRoute } from "@/assistant/context";

export const PLANNING_VIEWS = ["synopsis", "bible", "studio", "network", "memory"] as const;
export type PlanningView = (typeof PLANNING_VIEWS)[number];

export function isPlanningView(value: string | null | undefined): value is PlanningView {
  return value === "synopsis" || value === "bible" || value === "studio" || value === "network" || value === "memory";
}

/** The live page of a book's autopilot: what it is doing, its history, its plan. */
export function autopilotLiveHref(bookId: string): string {
  return `/app/books/${encodeURIComponent(bookId)}/autopilot`;
}

/** The configuration of a book's autopilot: the brief, the review, publishing, the permanent rules, the profiles it uses. */
export function autopilotSettingsHref(bookId: string): string {
  return `${autopilotLiveHref(bookId)}/settings`;
}

/** The Scaletta of the book: where its chapters are added, edited and given their brief. */
export function scalettaHref(bookId: string): string {
  return planningHref(bookId, "synopsis");
}

/** The canonical page of one Planning view. The Synopsis keeps the original `/planning` address. */
export function planningHref(bookId: string, view: PlanningView): string {
  const synopsis = `/app/books/${encodeURIComponent(bookId)}/planning`;
  return view === "synopsis" ? synopsis : `${synopsis}/${view}`;
}

/** Resolve direct Planning routes and accept the former query-tab addresses as bookmarks. */
export function planningViewOf(pathname: string, search = ""): PlanningView {
  const path = pathname.replace(/\/+$/, "");
  if (path.endsWith("/planning/bible")) return "bible";
  if (path.endsWith("/planning/studio")) return "studio";
  if (path.endsWith("/planning/network")) return "network";
  if (path.endsWith("/planning/memory")) return "memory";
  const requested = new URLSearchParams(search).get("tab");
  return isPlanningView(requested) ? requested : "synopsis";
}

/**
 * Whether the path is a page of the autopilot (the live page and the configuration of a book, or the page of every book): the live panel
 * keeps out of their way.
 */
export function isAutopilotPage(pathname: string): boolean {
  const route = parseAppRoute(pathname);
  return route.kind === "book-autopilot" || route.kind === "book-autopilot-settings" || (route.kind === "app-page" && route.page === "autopilot");
}

/** Whether the page shows the run live itself (the live page of a book, the page of every book): the configuration does not. */
export function isAutopilotLivePage(pathname: string): boolean {
  const route = parseAppRoute(pathname);
  return route.kind === "book-autopilot" || (route.kind === "app-page" && route.page === "autopilot");
}
