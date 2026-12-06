import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BookMarked, FileDiff, GitBranchPlus, History, Scale } from "lucide-react";
import { lockedDecisions, openQuestions, type AutopilotState, type OutlineChapterEntry } from "narrarium-engine";
import "@/i18n/design";
import "@/i18n/bibleStudio";
import { Button } from "@/components/ui/button";
import { StudioDisclosure } from "@/components/outline/studio/StudioDisclosure";
import { StudioOverview } from "@/components/outline/studio/StudioOverview";
import { useBibleFiles } from "@/components/outline/bible/useBibleFiles";
import { useAutopilotRefresh, useBookAutopilotView } from "@/autopilot/hooks";
import { composeBible } from "@/outline/bibleModel";
import type { OutlineSource } from "@/outline/outlineSource";
import type { BrainstormingTarget } from "@/assistant/store";
import type { BookStructure } from "@/types/book";
import type { BookEntry } from "@/types/settings";
import { writtenChaptersOf } from "@/editorial/chapters";
import { editorialRunDetailHref } from "@/editorial/links";
import { STUDIO_DRAFTS_ANCHOR } from "@/autopilot/editorialRound";
import { scrollBehavior } from "@/lib/motion";

const DesignHistory = lazy(() => import("@/components/outline/studio/DesignHistory"));
const EditorialRunsSection = lazy(() => import("@/components/editorial/EditorialRunsSection"));
const SynopsisDraftsCompare = lazy(() => import("@/components/compare/SynopsisDraftsCompare"));
const ChangeSetsPanel = lazy(() => import("@/components/memory/ChangeSetsPanel").then((module) => ({ default: module.ChangeSetsPanel })));
const AlternativesSection = lazy(() => import("@/components/sandbox/AlternativesSection"));
const ConsolidateDesignCard = lazy(() => import("@/components/environment/ConsolidateDesignCard").then((module) => ({ default: module.ConsolidateDesignCard })));

/** The two ways a link names the drafts of the editorial runs: the section of the comparison, and the block that holds it (older links). */
const DRAFTS_HASHES: ReadonlySet<string> = new Set([STUDIO_DRAFTS_ANCHOR, "studio-drafts"]);

function hashId(hash: string): string {
  try {
    return decodeURIComponent(hash.replace(/^#/, ""));
  } catch {
    return "";
  }
}

/**
 * A link that ends in `#synopsis-drafts` (the result of a round, from the pages of the autopilot) or `#studio-drafts` brings the drafts into view and gives them the focus once when the Studio
 * opens: the router does not scroll to a hash by itself, and the block that holds the drafts is there at once while the section of the comparison loads. The other hashes of the Studio are
 * followed by their own parts.
 */
function useFollowDraftsLink() {
  const location = useLocation();
  const target = useRef<HTMLDivElement>(null);
  const wanted = DRAFTS_HASHES.has(hashId(location.hash));
  useEffect(() => {
    if (!wanted) return;
    const element = target.current;
    if (!element) return;
    element.scrollIntoView?.({ block: "start", behavior: scrollBehavior() });
    element.focus({ preventScroll: true });
    // The parts above the drafts (the overview, the runs) load after the first paint and push the block down: it is brought back into view while the page settles, and left alone
    // the moment the author scrolls, taps, clicks or types.
    let stopped = false;
    let lastTop = element.getBoundingClientRect().top;
    let lastChange = Date.now();
    const started = lastChange;
    const stop = () => { stopped = true; };
    const events = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    for (const name of events) window.addEventListener(name, stop, { passive: true, once: true });
    let frame = 0;
    const follow = () => {
      if (stopped) return;
      const now = Date.now();
      const top = element.getBoundingClientRect().top;
      if (Math.abs(top - lastTop) > 1) {
        lastChange = now;
        element.scrollIntoView?.({ block: "start", behavior: "auto" });
        lastTop = element.getBoundingClientRect().top;
      }
      if (now - lastChange < 1_000 && now - started < 6_000) frame = window.requestAnimationFrame(follow);
    };
    frame = window.requestAnimationFrame(follow);
    return () => {
      stopped = true;
      window.cancelAnimationFrame(frame);
      for (const name of events) window.removeEventListener(name, stop);
    };
  }, [wanted, location.key]);
  return target;
}

export interface StudioTabProps {
  book: BookEntry;
  branch: string;
  structure: BookStructure | undefined;
  source: OutlineSource | null;
  /** The autopilot's state as the working copy has it (the live one of the session wins when there is one): the reveals its plan gives the secrets. */
  state: AutopilotState | null;
  entries: readonly OutlineChapterEntry[];
  refresh: () => Promise<void>;
  refreshKey: string;
  /** Not read: Brainstorming is opened by the button of the page's header. The Synopsis page still passes it; it goes when the page stops doing so. */
  brainstormTarget?: BrainstormingTarget | null;
  onShowTab: (tab: string) => void;
}

/**
 * The Studio of the plan, in the order the author works in it: at the top what waits and the one button that starts a new editorial run (with where the work runs, and the Director's
 * resolution while there is one); the editorial runs, the ones that ask for attention in sight and the ended ones kept closed; the drafts the runs made beside the active versions,
 * where the author decides; the approval of the entries that are ready, which comes next; and, closed until opened, the tools — the alternatives explored beside the book, the related
 * changes applied together, the versions of the Synopsis and the Bible, and what the book agreed.
 */
export function StudioTab({ book, branch, structure, source, state: fileState, entries, refresh, refreshKey, onShowTab }: StudioTabProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // The autopilot moves the editorial runs on one phase at a time: the Studio reads its snapshot, the live one of the session winning over the file's.
  useAutopilotRefresh(book.id);
  const view = useBookAutopilotView(book.id);
  const state = view.snapshot?.state ?? fileState;
  // The parts of the Studio that read the drafts and the versions read them again when another one wrote.
  const [studioWrites, setStudioWrites] = useState(0);
  const studioChanged = () => setStudioWrites((count) => count + 1);
  const drafts = useFollowDraftsLink();
  // «New editorial run» is the overview's; the launcher it opens is the runs section's, which may still be loading when the author asks.
  const [launchRequest, setLaunchRequest] = useState(0);
  const [launcherBusy, setLauncherBusy] = useState(false);

  // What the book agreed: the decisions and the findings of the checks, read from the book (the Bible's reading).
  const bible = useBibleFiles(source, refreshKey);
  const editorialChapters = useMemo(() => writtenChaptersOf(structure), [structure]);
  const data = useMemo(() => (bible.files ? composeBible({ files: bible.files, entries, state }) : null), [bible.files, entries, state]);
  const agreed = useMemo(() => (data ? {
    locked: lockedDecisions(data.decisions).length,
    questions: openQuestions(data.decisions).length,
    findings: data.findings.length,
    warnings: data.findings.filter((finding) => finding.severity === "warning").length,
  } : null), [data]);
  const key = `${refreshKey}|${studioWrites}`;

  return (
    <div data-studio className="flex flex-col gap-4">
      <StudioOverview book={book} opening={launcherBusy} onNewRun={() => setLaunchRequest((count) => count + 1)} />

      <Suspense fallback={null}>
        <EditorialRunsSection book={book} branch={branch} entries={entries} chapters={editorialChapters} language={structure?.language} refreshKey={key} launchRequest={launchRequest} onLauncherBusy={setLauncherBusy} />
      </Suspense>

      {/* The drafts the editorial runs made, beside the active versions: the author keeps, uses, asks the Director or combines (§11). */}
      <div ref={drafts} id="studio-drafts" role="group" aria-label={t("design.studio.drafts")} tabIndex={-1} className="scroll-mt-20 focus:outline-none">
        <Suspense fallback={null}>
          <SynopsisDraftsCompare book={book} branch={branch} source={source} refreshKey={key} language={structure?.language} written={editorialChapters} onChanged={studioChanged} />
        </Suspense>
      </div>

      {/* What comes after the drafts are decided: approving the entries of the Synopsis (their consolidation in Design), with what still holds some of them back. */}
      <Suspense fallback={null}>
        <ConsolidateDesignCard book={book} branch={branch} source={source} language={structure?.language} context="studio" onDone={() => { studioChanged(); void refresh(); }} />
      </Suspense>

      <div role="group" aria-label={t("design.studio.tools.label")} data-studio-tools="" className="flex flex-col gap-2">
        {/* Alternatives explored beside the book (sandboxes): edited, worked on in rounds, compared, promoted only by choice. */}
        <StudioDisclosure id="studio-alternatives" icon={GitBranchPlus} title={t("design.studio.tools.alternatives.title")} summary={t("design.studio.tools.alternatives.summary")}>
          <Suspense fallback={null}>
            <AlternativesSection book={book} branch={branch} language={structure?.language} refreshKey={key} onChanged={() => { studioChanged(); void refresh(); }} />
          </Suspense>
        </StudioDisclosure>

        {/* The related changes applied together (ChangeSets), each undoable while nothing changed since; the run one came from opens among the runs above. */}
        <StudioDisclosure id="studio-changes" icon={FileDiff} title={t("design.studio.tools.changes.title")} summary={t("design.studio.tools.changes.summary")}>
          <Suspense fallback={null}>
            <ChangeSetsPanel book={book} branch={branch} refreshKey={key} language={structure?.language} onOpenRun={(runId) => navigate(editorialRunDetailHref(book.id, runId))} />
          </Suspense>
        </StudioDisclosure>

        <StudioDisclosure id="studio-versions" icon={History} title={t("design.studio.tools.versions.title")} summary={t("design.studio.tools.versions.summary")}>
          <Suspense fallback={null}><DesignHistory source={source} refresh={refresh} refreshKey={key} language={structure?.language} onChanged={studioChanged} /></Suspense>
        </StudioDisclosure>

        {agreed && (
          <StudioDisclosure
            id="studio-agreed"
            icon={Scale}
            title={t("bibleStudio.studio.title")}
            data={{ "data-studio-agreed": "" }}
            summary={agreed.locked + agreed.questions + agreed.findings === 0 ? t("bibleStudio.studio.none") : (
              <span className="flex flex-wrap gap-x-3">
                <span data-agreed="locked">{t("bibleStudio.studio.locked", { count: agreed.locked })}</span>
                <span data-agreed="questions">{t("bibleStudio.studio.questions", { count: agreed.questions })}</span>
                <span data-agreed="findings">{t("bibleStudio.studio.findings", { count: agreed.findings })}{agreed.warnings > 0 && <> ({t("bibleStudio.studio.warnings", { count: agreed.warnings })})</>}</span>
              </span>
            )}
          >
            <div className="rounded-2xl border border-layer bg-card p-4 shadow-sm">
              <Button type="button" size="sm" variant="outline" className="h-auto min-h-11 whitespace-normal [@media(pointer:fine)]:min-h-9" onClick={() => onShowTab("bible")}><BookMarked className="h-4 w-4" aria-hidden="true" />{t("bibleStudio.studio.open")}</Button>
            </div>
          </StudioDisclosure>
        )}
      </div>
    </div>
  );
}
