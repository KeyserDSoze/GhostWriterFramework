import { Suspense, lazy, useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { findingText, spoilerCheckSummary, type AutopilotState, type DesignFinding } from "narrarium-engine";
import "@/i18n/design";
import "@/i18n/bibleStudio";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { BibleDisclosure, FindingIcon } from "@/components/outline/bible/bibleParts";
import type { BookEntry } from "@/types/settings";

const SpoilerCheck = lazy(() => import("@/components/outline/bible/SpoilerCheck"));

/** The findings shown at first: the warnings come before what is only to look at, and a long list is cut and says how many are left. */
const SHOWN = 12;

type Severity = "all" | "warning" | "info";

/**
 * The warnings and the other findings of the checks, with where each is and the way to its chapter. What is only to look at stays behind the warnings when there are any. The advanced part (the check of the
 * written text, the table of all the designs) is in disclosures of its own, opened by a link to their anchor.
 */
export function ChecksSection({ findings, language, shownChapters, onShowEntry, book, branch, state, isOpen, onToggle, table }: {
  findings: readonly DesignFinding[];
  language: string;
  shownChapters: ReadonlySet<number>;
  onShowEntry: (number: number) => void;
  book: BookEntry | undefined;
  branch: string;
  state: AutopilotState | null;
  isOpen: (id: string) => boolean;
  onToggle: (id: string) => void;
  /** The table of the designs of every chapter, drawn inside its own disclosure. */
  table: ReactNode;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [chosen, setChosen] = useState<Severity | null>(null);
  const [all, setAll] = useState(false);
  const [spoilers, setSpoilers] = useState<{ findings: DesignFinding[]; chapters: number } | null>(null);
  const every = [...findings, ...(spoilers?.findings ?? [])];
  const warnings = every.filter((finding) => finding.severity === "warning").length;
  const severity: Severity = chosen ?? (warnings > 0 ? "warning" : "all");
  const matching = every.filter((finding) => severity === "all" || finding.severity === severity);
  const shown = all ? matching : matching.slice(0, SHOWN);
  const listId = `${id}-list`;
  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-muted-foreground">{t("design.bible.checks.intro")}</p>
      {every.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <Label htmlFor={`${id}-severity`} className="text-xs font-medium">{t("bibleStudio.decisions.filterLabel")}</Label>
          <select id={`${id}-severity`} value={severity} onChange={(event) => { setChosen(event.target.value as Severity); setAll(false); }} className="h-9 rounded-md [@media(pointer:coarse)]:h-11 border border-field bg-background px-2 text-sm">
            <option value="all">{t("bibleStudio.checks.filters.all")}</option>
            <option value="warning">{t("bibleStudio.checks.filters.warning")}</option>
            <option value="info">{t("bibleStudio.checks.filters.info")}</option>
          </select>
          <p role="status" className="text-xs text-muted-foreground">{t("bibleStudio.checks.count", { shown: matching.length, total: every.length })}</p>
        </div>
      )}
      {every.length === 0
        ? <p data-bible-checks="none" className="text-sm">{t("design.bible.checks.none")}</p>
        : matching.length === 0
          ? <p data-bible-checks="none" className="text-sm">{t("design.bible.checks.noneOfKind")}</p>
          : (
            <ul id={listId} data-bible-checks className="space-y-2 text-sm">
              {shown.map((finding, index) => (
                <li key={`${finding.code}-${index}`} data-design-finding={finding.code} data-finding-severity={finding.severity} className="flex items-start gap-2">
                  <FindingIcon finding={finding} />
                  <span className="min-w-0">
                    <span className="sr-only">{t(`bibleStudio.checks.severity.${finding.severity}`)}: </span>
                    {findingText(finding, language)}
                    {finding.chapter !== undefined && shownChapters.has(finding.chapter) && (
                      <> <button type="button" className="inline-flex min-h-6 items-center text-sm underline underline-offset-4 [@media(pointer:coarse)]:min-h-11" onClick={() => onShowEntry(finding.chapter!)}>{t("design.bible.checks.show", { number: finding.chapter })}</button></>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
      {matching.length > SHOWN && (
        <Button type="button" size="sm" variant="outline" className="[@media(pointer:coarse)]:min-h-11" aria-expanded={all} aria-controls={listId} onClick={() => setAll(!all)}>
          {all ? t("design.bible.checks.fewer", { count: SHOWN }) : t("design.bible.checks.more", { count: matching.length - SHOWN })}
        </Button>
      )}
      {spoilers && <p role="status" data-spoiler-summary className="text-xs text-muted-foreground">{spoilerCheckSummary(spoilers.chapters, spoilers.findings.length, language)}</p>}
      <div className="space-y-2" role="group" aria-label={t("design.bible.advanced")}>
        {book && (
          <BibleDisclosure id="bible-spoilers" title={t("bibleStudio.checks.spoilers.title")} hint={t("bibleStudio.checks.spoilers.hint")} open={isOpen("bible-spoilers")} onToggle={() => onToggle("bible-spoilers")}>
            <Suspense fallback={null}>
              <SpoilerCheck book={book} branch={branch} state={state} onFindings={(found, chapters) => setSpoilers({ findings: found, chapters })} />
            </Suspense>
          </BibleDisclosure>
        )}
        <BibleDisclosure id="bible-table" title={t("design.bible.sections.table")} hint={t("design.bible.tableHint")} open={isOpen("bible-table")} onToggle={() => onToggle("bible-table")}>
          {table}
        </BibleDisclosure>
      </div>
    </div>
  );
}
