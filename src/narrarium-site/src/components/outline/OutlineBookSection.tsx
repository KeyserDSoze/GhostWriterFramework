import { useId, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { BookText, ChevronDown, ChevronRight, Repeat, Save } from "lucide-react";
import type { OutlineBriefFields } from "narrarium-engine";
import { WORDS_PER_SCENE } from "@/autopilot/outlineBrief";
import { NumberField } from "@/components/autopilot/config/NumberField";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { excerptOf } from "@/outline/entryState";

export interface OutlineBookSectionProps {
  workingTitle: string;
  idea: string;
  brief: OutlineBriefFields;
  dirty: boolean;
  busy: boolean;
  ideaRef: RefObject<HTMLTextAreaElement>;
  onTitle: (title: string) => void;
  onIdea: (idea: string) => void;
  onBrief: (patch: Partial<OutlineBriefFields>) => void;
  onOpenBible: () => void;
  onSave: () => void;
  /** «Regenerate the idea with a prompt»: a proposal of the Brainstormer beside the idea, compared in the Studio. */
  onRegenerate: () => void;
  /** Whether the card is opened (the page decides: it opens by itself while the book has no idea, and the assistant of the idea registers only while it is). */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The persistent instructions of the whole book, at the end of the card. */
  children?: ReactNode;
}

/**
 * The book, one disclosure under the overview: closed it is a line (the idea in a few words, the genre, the words per scene) with what is unsaved; opened it is its working
 * title, its idea (the description of the book: idea, promise or pitch), the brief the autopilot writes from (genre, words per scene, synopsis) and the persistent
 * instructions of the whole book. It opens by itself while the book has no idea yet (the page decides). The audience belongs to the Bible; this card only links there.
 */
export function OutlineBookSection({ workingTitle, idea, brief, dirty, busy, ideaRef, onTitle, onIdea, onBrief, onOpenBible, onSave, onRegenerate, open, onOpenChange, children }: OutlineBookSectionProps) {
  const { t } = useTranslation();
  const id = useId();
  const panelId = `${id}-book`;
  const summary = [excerptOf(idea, 110) || t("outline.book.noIdea"), brief.genre.trim(), brief.wordsPerScene ? t("outline.book.wordsSummary", { count: brief.wordsPerScene }) : ""].filter(Boolean).join(" · ");
  return (
    <section aria-labelledby="outline-book-title" data-outline-book="" className="rounded-2xl border border-layer bg-card shadow-sm">
      <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 sm:px-4">
        <h2 id="outline-book-title" className="min-w-0 flex-1 basis-56 text-base font-semibold">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => onOpenChange(!open)}
            className="flex min-h-11 w-full items-start gap-2 rounded-md py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {open ? <ChevronDown className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" /> : <ChevronRight className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />}
            <BookText className="mt-1 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="min-w-0">
              {t("outline.book.title")}
              {!open && <span className="mt-0.5 block text-sm font-normal text-muted-foreground" data-outline-book-summary="">{summary}</span>}
            </span>
          </button>
        </h2>
        {dirty && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium">{t("outline.book.unsaved")}</span>
            <Button size="sm" className="[@media(pointer:coarse)]:min-h-11" onClick={onSave} disabled={busy}><Save className="h-4 w-4" aria-hidden="true" />{t("outline.book.save")}</Button>
          </div>
        )}
      </div>
      {open && (
        <div id={panelId} className="space-y-4 border-t border-layer/70 p-4 sm:p-5">
          <div className="space-y-1.5">
            <Label htmlFor="outline-working-title">{t("outline.book.workingTitle")}</Label>
            <Input id="outline-working-title" value={workingTitle} onChange={(event) => onTitle(event.target.value)} aria-describedby="outline-working-title-hint" className="h-9 [@media(pointer:coarse)]:h-11" />
            <p id="outline-working-title-hint" className="text-xs text-muted-foreground">{t("outline.book.workingTitleHint")}</p>
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor="outline-idea">{t("outline.book.idea")}</Label>
              <Button type="button" size="sm" variant="outline" className="[@media(pointer:coarse)]:min-h-11" disabled={busy} onClick={onRegenerate} data-outline-action="regenerate-book">
                <Repeat className="h-4 w-4" aria-hidden="true" />{t("outline.book.regenerate")}
              </Button>
            </div>
            <AutoTextarea ref={ideaRef} id="outline-idea" value={idea} onChange={(event) => onIdea(event.target.value)} minRows={3} maxHeight={640} placeholder={t("outline.book.ideaPlaceholder")} aria-describedby="outline-idea-help" className="text-sm leading-6" />
            <p id="outline-idea-help" className="text-xs text-muted-foreground">{t("outline.book.ideaHelp")}</p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor="outline-brief-genre" className="text-xs">{t("outline.brief.genre")}</Label><Input id="outline-brief-genre" className="h-9 [@media(pointer:coarse)]:h-11" value={brief.genre} onChange={(event) => onBrief({ genre: event.target.value })} /></div>
            <div className="space-y-1">
              <NumberField id="outline-brief-words" label={t("outline.brief.words")} value={brief.wordsPerScene} min={WORDS_PER_SCENE.min} max={WORDS_PER_SCENE.max} step={WORDS_PER_SCENE.step} describedBy="outline-brief-words-hint" fill={false} onChange={(value) => onBrief({ wordsPerScene: value })} />
              <p id="outline-brief-words-hint" className="text-xs text-muted-foreground">{t("outline.brief.wordsHint")}</p>
            </div>
            <p className="text-xs text-muted-foreground sm:col-span-2">{t("outline.book.audienceInBible")} <button type="button" className="inline-flex min-h-6 items-center font-medium underline underline-offset-4 [@media(pointer:coarse)]:min-h-11" onClick={onOpenBible}>{t("outline.book.openBible")}</button></p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="outline-brief-synopsis">{t("outline.brief.synopsis")}</Label>
            <AutoTextarea id="outline-brief-synopsis" value={brief.synopsis} onChange={(event) => onBrief({ synopsis: event.target.value })} minRows={3} maxHeight={640} placeholder={t("outline.brief.synopsisPlaceholder")} className="text-sm leading-6" aria-describedby="outline-brief-synopsis-hint" />
            <p id="outline-brief-synopsis-hint" className="text-xs text-muted-foreground">{t("outline.brief.synopsisHint")}</p>
          </div>
          <p className="text-xs text-muted-foreground">{t("outline.brief.appliesNext")}</p>
          {children}
        </div>
      )}
    </section>
  );
}
