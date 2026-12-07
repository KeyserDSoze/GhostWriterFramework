import { useTranslation } from "react-i18next";
import { ArrowRight, CircleCheck } from "lucide-react";
import "@/i18n/design";
import "@/i18n/bibleStudio";
import { Button } from "@/components/ui/button";
import { bibleNext, type BibleAccordionKey, type BibleSummary } from "@/outline/bibleModel";

export interface ConstitutionGlance {
  /** The first binding items, in the order of the Constitution: a part and its text. */
  lines: Array<{ id: string; label: string; text: string }>;
  binding: number;
}

/**
 * What the book has agreed, at a glance: the figures of the decisions, the questions and the warnings (each one the way to its part), the Constitution in a few lines, and the one thing the Bible suggests next. It is the same
 * count the Studio shows; here each figure opens the part that holds it.
 */
export function BibleOverview({ summary, glance, onOpen }: { summary: BibleSummary; glance: ConstitutionGlance; onOpen: (key: BibleAccordionKey) => void }) {
  const { t } = useTranslation();
  const next = bibleNext(summary);
  const findings = summary.checks.warnings + summary.checks.info;
  const figure = "inline-flex min-h-8 items-center rounded-full border px-3 py-1 text-sm hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11";
  return (
    <section data-bible-overview="" aria-labelledby="bible-overview-title" className="space-y-4 rounded-2xl border border-layer bg-card p-4 shadow-sm">
      <div className="space-y-1">
        <h3 id="bible-overview-title" className="text-lg font-semibold">{t("bibleStudio.studio.title")}</h3>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("design.bible.overview.lead")}</p>
      </div>
      <ul className="flex flex-wrap gap-2" aria-label={t("design.bible.overview.figures")}>
        <li><button type="button" data-figure="binding" className={figure} onClick={() => onOpen("constitution")}>{t("design.bible.overview.binding", { count: glance.binding })}</button></li>
        <li><button type="button" data-figure="locked" className={figure} onClick={() => onOpen("decisions")}>{t("bibleStudio.studio.locked", { count: summary.decisions.locked })}</button></li>
        <li><button type="button" data-figure="questions" className={figure} onClick={() => onOpen("decisions")}>{t("bibleStudio.studio.questions", { count: summary.decisions.questions })}</button></li>
        <li>
          <button type="button" data-figure="findings" className={figure} onClick={() => onOpen("checks")}>
            {t("bibleStudio.studio.findings", { count: findings })}{summary.checks.warnings > 0 && <> ({t("bibleStudio.studio.warnings", { count: summary.checks.warnings })})</>}
          </button>
        </li>
      </ul>
      <div data-bible-glance="" className="space-y-1.5">
        <h4 className="text-sm font-semibold">{t("design.bible.overview.constitution")}</h4>
        {glance.lines.length === 0
          ? <p className="text-sm text-muted-foreground">{t("design.bible.overview.constitutionEmpty")}</p>
          : (
            <>
              <ul className="space-y-1 text-sm">
                {glance.lines.map((line) => <li key={line.id} className="line-clamp-2"><span className="font-medium">{line.label}:</span> <span className="text-muted-foreground">{line.text}</span></li>)}
              </ul>
              {glance.binding > glance.lines.length && <p className="text-xs text-muted-foreground">{t("design.bible.overview.more", { count: glance.binding - glance.lines.length })}</p>}
            </>
          )}
      </div>
      <div data-bible-next={next.kind} className="flex flex-wrap items-center gap-3 border-t border-layer pt-3">
        {next.kind === "none"
          ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><CircleCheck className="h-4 w-4 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />{t("design.bible.next.none")}</p>
          : (
            <>
              <p className="text-sm font-medium">{t(`design.bible.next.${next.kind}`, { count: next.count })}</p>
              <Button type="button" size="sm" className="[@media(pointer:coarse)]:min-h-11" onClick={() => onOpen(next.target)}>{t(`design.bible.next.${next.kind}Action`)}<ArrowRight className="h-4 w-4" aria-hidden="true" /></Button>
            </>
          )}
      </div>
    </section>
  );
}
