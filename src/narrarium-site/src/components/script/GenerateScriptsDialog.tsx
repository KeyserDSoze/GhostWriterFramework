import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import "@/i18n/scripting";

/** What the author asks of «Generate scene scripts»: which chapters and scenes, and her prompt. */
export interface GenerateScriptsAsk {
  mode: "missing" | "all";
  /** One scene only (its slot), when the dialog was opened from a scene. */
  scene?: string;
  /** The chapters chosen, when the dialog offers several (the hub of Scripting). */
  chapters?: number[];
  prompt: string;
}

export interface GenerateScriptsDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  /** The scene the dialog is about, when it was opened from one. */
  scene?: { slot: string; title: string };
  /** The chapters to choose among (all chosen at first), when the dialog generates for several chapters. */
  chapters?: ReadonlyArray<{ number: number; title: string }>;
  /** The chapter's Synopsis entry is not consolidated: said before generating. */
  notConsolidated: boolean;
  busy: boolean;
  /** What is being done now (the chapter being written), while `busy`. */
  progress?: string | null;
  onGenerate(ask: GenerateScriptsAsk): void;
}

/**
 * «Generate scene scripts» (B11): which chapters (in the hub: the consolidated ones, all chosen at first) and which scenes (those without a Script, or all of
 * them — the current Scripts stay until the proposal is used), the author's prompt, and what will happen (a proposal to compare per chapter; no Script
 * overwritten, no prose written).
 */
export function GenerateScriptsDialog({ open, onOpenChange, scene, chapters, notConsolidated, busy, progress, onGenerate }: GenerateScriptsDialogProps) {
  const { t } = useTranslation();
  const id = useId();
  const [mode, setMode] = useState<"missing" | "all">("missing");
  const [prompt, setPrompt] = useState("");
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  useEffect(() => {
    if (!open) return;
    setMode(scene ? "all" : "missing");
    setPrompt("");
    setChosen(new Set(chapters?.map((chapter) => chapter.number) ?? []));
  }, [open, scene, chapters]);
  const toggle = (number: number) => setChosen((previous) => {
    const next = new Set(previous);
    if (next.has(number)) next.delete(number);
    else next.add(number);
    return next;
  });
  const nothingChosen = Boolean(chapters) && chosen.size === 0;
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto" data-generate-scripts-dialog="">
        <DialogHeader>
          <DialogTitle>{t("scripting.generate.title")}</DialogTitle>
          <DialogDescription>{t("scripting.generate.description")}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (nothingChosen) return;
            onGenerate({ mode, ...(scene ? { scene: scene.slot } : {}), ...(chapters ? { chapters: chapters.map((chapter) => chapter.number).filter((number) => chosen.has(number)) } : {}), prompt: prompt.trim() });
          }}
        >
          {chapters && (
            <fieldset className="space-y-2" data-generate-chapters="">
              <legend className="text-sm font-medium">{t("scripting.generate.chapters")}</legend>
              <ul className="max-h-48 space-y-1.5 overflow-y-auto">
                {chapters.map((chapter) => (
                  <li key={chapter.number}>
                    <label className="flex items-start gap-2 text-sm">
                      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={chosen.has(chapter.number)} disabled={busy} onChange={() => toggle(chapter.number)} data-generate-chapter={chapter.number} />
                      <span className="min-w-0 break-words">{t("scripting.generate.chapter", { number: chapter.number, title: chapter.title.trim() || t("scripting.page.untitled") })}</span>
                    </label>
                  </li>
                ))}
              </ul>
              {nothingChosen && <p className="text-xs text-amber-800 dark:text-amber-200">{t("scripting.generate.noneChosen")}</p>}
            </fieldset>
          )}
          {scene ? (
            <p className="text-sm">{t("scripting.generate.scene", { title: scene.title })}</p>
          ) : (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t("scripting.generate.scope")}</legend>
              {(["missing", "all"] as const).map((value) => (
                <label key={value} className="flex items-start gap-2 text-sm">
                  <input type="radio" name={`${id}-mode`} className="mt-0.5 h-4 w-4 accent-primary" value={value} checked={mode === value} disabled={busy} onChange={() => setMode(value)} />
                  <span>{t(`scripting.generate.${value}`)}</span>
                </label>
              ))}
            </fieldset>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-prompt`}>{t("scripting.generate.prompt")}</Label>
            <Textarea id={`${id}-prompt`} value={prompt} disabled={busy} rows={3} aria-describedby={`${id}-hint`} onChange={(event) => setPrompt(event.target.value)} />
            <p id={`${id}-hint`} className="text-xs text-muted-foreground">{t("scripting.generate.promptHint")}</p>
          </div>
          {notConsolidated && <p className="text-xs text-amber-800 dark:text-amber-200">{t("scripting.generate.notConsolidated")}</p>}
          {busy && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{progress || t("scripting.generate.working")}</p>}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>{t("scripting.generate.cancel")}</Button>
            <Button type="submit" disabled={busy || nothingChosen} data-generate-scripts-start=""><Wand2 className="h-4 w-4" aria-hidden="true" />{t("scripting.generate.start")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
