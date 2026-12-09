import { planningHref } from "@/autopilot/pageRoute";

/** The id of the section of the Studio where the drafts of the Synopsis are compared with the active versions (`SynopsisDraftsCompare`). */
export const STUDIO_DRAFTS_ANCHOR = "synopsis-drafts";

/** The Studio of the book on one chapter, in its one-chapter view (`SynopsisDraftsCompare` reads `studioChapter`): where the drafts of that chapter are decided. */
export function studioChapterHref(bookId: string, number: number): string {
  return `${planningHref(bookId, "studio")}?studioChapter=${number}#${STUDIO_DRAFTS_ANCHOR}`;
}
