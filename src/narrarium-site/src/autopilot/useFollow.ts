import { useMemo } from "react";
import type { TFunction } from "i18next";
import type { AutopilotActivity } from "narrarium-engine";
import { followTargetOf, type FollowChapter, type FollowTarget } from "@/autopilot/followTarget";
import { useAutopilotStore } from "@/autopilot/store";
import { useLastDone } from "@/autopilot/useLiveText";
import { useBooksStore } from "@/store/booksStore";

const NO_CHAPTERS: never[] = [];

/** The chapters the book has now (their folder names and the numbers of their paragraphs), as the pages can open them. */
export function useFollowChapters(bookId: string): readonly FollowChapter[] {
  const chapters = useBooksStore((state) => state.structures[bookId]?.chapters);
  return useMemo(() => (chapters ? chapters.map((chapter) => ({ slug: chapter.slug, paragraphs: chapter.paragraphs.map((paragraph) => paragraph.number) })) : NO_CHAPTERS), [chapters]);
}

/** The step the autopilot of the book does now, or, between two steps, the last that ended: what the page that follows it is about. */
export function useCurrentStep(bookId: string): AutopilotActivity | null {
  const running = useAutopilotStore((state) => state.live[bookId]?.activity ?? null);
  const [last] = useLastDone(bookId, 1);
  return running ?? last ?? null;
}

/** Where a step leads, as the book is now. */
export function useFollowTarget(bookId: string, activity: AutopilotActivity | null): FollowTarget | null {
  const chapters = useFollowChapters(bookId);
  return useMemo(() => (activity ? followTargetOf(activity, { bookId, chapters }) : null), [activity, bookId, chapters]);
}

/** The page of a target in words, in the language of the app: «chapter 3», «scene 2 of chapter 3», «the Synopsis». */
export function describeTarget(t: TFunction, target: FollowTarget): string {
  const chapter = target.chapter ?? 0;
  switch (target.kind) {
    case "scene": return t("autopilot.follow.target.scene", { scene: target.scene, chapter });
    case "chapter": return t("autopilot.follow.target.chapter", { chapter });
    case "readers": return t("autopilot.follow.target.readers", { chapter });
    case "synopsis": return target.chapter ? t("autopilot.follow.target.synopsisEntry", { chapter }) : t("autopilot.follow.target.synopsis");
    case "studio": return t("autopilot.follow.target.studio");
    default: return t("autopilot.follow.target.autopilot");
  }
}
