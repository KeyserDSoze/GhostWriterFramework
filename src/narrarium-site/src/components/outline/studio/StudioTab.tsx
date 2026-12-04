import { Suspense, lazy, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { BookMarked, Sparkles } from "lucide-react";
import { lockedDecisions, openQuestions, type AutopilotState, type OutlineChapterEntry } from "narrarium-engine";
import "@/i18n/design";
import "@/i18n/bibleStudio";
import { Button } from "@/components/ui/button";
import { BrainstormPageButton } from "@/components/assistant/brainstorm/BrainstormLauncher";
import { useBibleFiles } from "@/components/outline/bible/useBibleFiles";
import { useAutopilotRefresh, useBookAutopilotView } from "@/autopilot/hooks";
import { composeBible } from "@/outline/bibleModel";
import type { OutlineSource } from "@/outline/outlineSource";
import type { BrainstormingTarget } from "@/assistant/store";
import type { BookStructure } from "@/types/book";
import type { BookEntry } from "@/types/settings";
import { writtenChaptersOf } from "@/editorial/chapters";

const DesignHistory = lazy(() => import("@/components/outline/studio/DesignHistory"));
const EditorialRunsSection = lazy(() => import("@/components/editorial/EditorialRunsSection"));
const SynopsisDraftsCompare = lazy(() => import("@/components/compare/SynopsisDraftsCompare"));
const PendingDraftsSummary = lazy(() => import("@/components/compare/PendingDraftsSummary"));
const ChangeSetsPanel = lazy(() => import("@/components/memory/ChangeSetsPanel").then((module) => ({ default: module.ChangeSetsPanel })));
const AlternativesSection = lazy(() => import("@/components/sandbox/AlternativesSection"));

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
  brainstormTarget: BrainstormingTarget | null;
  onShowTab: (tab: string) => void;
}

/**
 * The Studio of the plan: the editorial runs (the launcher, with its presets and modes, opened also by the links of the other pages), the drafts they made beside the
 * active versions, the alternatives explored beside the book, the related changes applied together, the versions of the Synopsis and the Bible, what the book agreed,
 * and the Brainstorming to talk it through.
 */
export function StudioTab({ book, branch, structure, source, state: fileState, entries, refresh, refreshKey, brainstormTarget, onShowTab }: StudioTabProps) {
  const { t } = useTranslation();
  // The autopilot moves the editorial runs on one phase at a time: the Studio reads its snapshot, the live one of the session winning over the file's.
  useAutopilotRefresh(book.id);
  const view = useBookAutopilotView(book.id);
  const state = view.snapshot?.state ?? fileState;
  // The parts of the Studio that read the drafts and the versions read them again when another one wrote.
  const [studioWrites, setStudioWrites] = useState(0);
  const studioChanged = () => setStudioWrites((count) => count + 1);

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

  return (
    <div data-studio className="flex flex-col gap-5">
      <Suspense fallback={null}>
        <EditorialRunsSection book={book} branch={branch} entries={entries} chapters={editorialChapters} language={structure?.language} refreshKey={`${refreshKey}|${studioWrites}`} />
      </Suspense>

      {/* The drafts the editorial runs made, beside the active versions: the author keeps, uses, asks the Director or combines (§11). */}
      <div id="studio-drafts" className="space-y-3 scroll-mt-20">
        <Suspense fallback={null}>
          <PendingDraftsSummary book={book} branch={branch} refreshKey={`${refreshKey}|${studioWrites}`} language={structure?.language} />
        </Suspense>
        <Suspense fallback={null}>
          <SynopsisDraftsCompare book={book} branch={branch} source={source} refreshKey={`${refreshKey}|${studioWrites}`} language={structure?.language} written={editorialChapters} onChanged={studioChanged} />
        </Suspense>
      </div>

      {/* Alternatives explored beside the book (sandboxes): edited, worked on in rounds, compared, promoted only by choice. */}
      <Suspense fallback={null}>
        <AlternativesSection book={book} branch={branch} language={structure?.language} refreshKey={`${refreshKey}|${studioWrites}`} onChanged={() => { studioChanged(); void refresh(); }} />
      </Suspense>

      {/* The related changes applied together (ChangeSets), each undoable while nothing changed since. */}
      <Suspense fallback={null}>
        <ChangeSetsPanel book={book} branch={branch} refreshKey={`${refreshKey}|${studioWrites}`} language={structure?.language} />
      </Suspense>

      <Suspense fallback={null}><DesignHistory source={source} refresh={refresh} refreshKey={`${refreshKey}|${studioWrites}`} language={structure?.language} onChanged={studioChanged} /></Suspense>

      {agreed && (
        <section aria-labelledby="studio-agreed-title" data-studio-agreed className="space-y-2 rounded-2xl border border-layer bg-card p-4 shadow-sm">
          <h2 id="studio-agreed-title" className="text-base font-semibold">{t("bibleStudio.studio.title")}</h2>
          {agreed.locked + agreed.questions + agreed.findings === 0
            ? <p className="text-sm text-muted-foreground">{t("bibleStudio.studio.none")}</p>
            : (
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                <li data-agreed="locked">{t("bibleStudio.studio.locked", { count: agreed.locked })}</li>
                <li data-agreed="questions">{t("bibleStudio.studio.questions", { count: agreed.questions })}</li>
                <li data-agreed="findings">{t("bibleStudio.studio.findings", { count: agreed.findings })}{agreed.warnings > 0 && <> ({t("bibleStudio.studio.warnings", { count: agreed.warnings })})</>}</li>
              </ul>
            )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => onShowTab("bible")}><BookMarked className="h-4 w-4" aria-hidden="true" />{t("bibleStudio.studio.open")}</Button>
          </div>
        </section>
      )}

      <section aria-labelledby="studio-brainstorm-title" className="flex flex-col gap-3 rounded-2xl border border-layer bg-card p-4 shadow-sm sm:flex-row sm:items-center">
        <Sparkles className="hidden h-5 w-5 shrink-0 text-primary sm:block" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-1">
          <h2 id="studio-brainstorm-title" className="text-base font-semibold">{t("design.studio.brainstorm.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("design.studio.brainstorm.body")}</p>
        </div>
        <BrainstormPageButton target={brainstormTarget} />
      </section>
    </div>
  );
}
