import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Repeat, Save } from "lucide-react";
import type { OutlineBriefFields } from "narrarium-engine";
import { WORDS_PER_SCENE } from "@/autopilot/outlineBrief";
import { NumberField } from "@/components/autopilot/config/NumberField";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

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
}

/**
 * The book, at the top of the Scaletta, in one card: its working title, its idea (the description of the book, which is the idea, promise or pitch of
 * it), and the brief the autopilot writes from (genre, words per scene, synopsis). The audience belongs to the Bible; this card only links there.
 */
export function OutlineBookSection({ workingTitle, idea, brief, dirty, busy, ideaRef, onTitle, onIdea, onBrief, onOpenBible, onSave, onRegenerate }: OutlineBookSectionProps) {
  const { t } = useTranslation();
  return (
    <section aria-labelledby="outline-book-title" className="space-y-4 rounded-2xl border border-layer bg-card p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="outline-book-title" className="text-lg font-semibold">{t("outline.book.title")}</h2>
        {dirty && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium">{t("outline.book.unsaved")}</span>
            <Button size="sm" className="[@media(pointer:coarse)]:min-h-11" onClick={onSave} disabled={busy}><Save className="h-4 w-4" aria-hidden="true" />{t("outline.book.save")}</Button>
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="outline-working-title">{t("outline.book.workingTitle")}</Label>
        <Input id="outline-working-title" value={workingTitle} onChange={(event) => onTitle(event.target.value)} aria-describedby="outline-working-title-hint" className="h-9" />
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
        <div className="space-y-1"><Label htmlFor="outline-brief-genre" className="text-xs">{t("outline.brief.genre")}</Label><Input id="outline-brief-genre" className="h-9" value={brief.genre} onChange={(event) => onBrief({ genre: event.target.value })} /></div>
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
      <p className="text-xs text-muted-foreground">{t("outline.savingHint")}</p>
    </section>
  );
}
