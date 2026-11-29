import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Loader2, Play, X } from "lucide-react";
import { OUTLINE_DESIGN_FIELDS, type OutlineChoiceResult } from "narrarium-engine";
import { Button } from "@/components/ui/button";
import type { ReviewRow } from "@/outline/synopsisReviewModel";

export interface SynopsisReviewPromptProps {
  row: ReviewRow;
  /** Another action is under way: nothing can be started or written. */
  disabled: boolean;
  /** Why the prompt cannot be carried out here (a personal server without the feature), or `null`. */
  runBlocked: string | null;
  /** The AI is carrying out this chapter's prompt now. */
  working: boolean;
  onSave: (row: ReviewRow, prompt: string) => Promise<void>;
  onRun: (row: ReviewRow) => void;
  onUse: (row: ReviewRow) => void;
  onDiscard: (row: ReviewRow) => void;
}

/** Milliseconds after the last keystroke before the prompt is saved (in the book, on this device: the sync publishes it later, never a keystroke at a time). */
export const PROMPT_SAVE_DELAY_MS = 1500;

/** The fields of a version the AI made of an entry (from a prompt, or a review that rewrites): the title, what happens, and the fields of the design it says. */
export function ResultFields({ result }: { result: Pick<OutlineChoiceResult, "title" | "body" | "design"> }) {
  const { t } = useTranslation();
  const design = result.design ?? {};
  const value = (item: unknown) => (Array.isArray(item) ? item.join("; ") : typeof item === "boolean" ? t(item ? "synopsisReview.fields.cliffhangerYes" : "synopsisReview.fields.cliffhangerNo") : String(item));
  return (
    <dl className="space-y-2 border-t px-3 pb-3 pt-2 text-sm">
      <div><dt className="text-xs font-semibold text-muted-foreground">{t("outline.entry.titleLabel")}</dt><dd className="break-words">{result.title || t("synopsisReview.fields.empty")}</dd></div>
      <div><dt className="text-xs font-semibold text-muted-foreground">{t("outline.entry.bodyLabel")}</dt><dd className="whitespace-pre-wrap break-words">{result.body}</dd></div>
      {OUTLINE_DESIGN_FIELDS.filter(({ key }) => design[key] !== undefined && design[key] !== null).map(({ key }) => (
        <div key={key}><dt className="text-xs font-semibold text-muted-foreground">{t(`outline.design.fields.${key}`)}</dt><dd className="whitespace-pre-wrap break-words">{value(design[key])}</dd></div>
      ))}
    </dl>
  );
}

/**
 * The prompt of a chapter (#131, Phase 2): what the author asks the AI to make of the two versions, saved as she types (after a pause, and when she leaves the field) in
 * the choice of the chapter; carried out at once, or with every other action; and the AI's version once it is there, to use or to let go. Nothing here writes an entry
 * without the author's click.
 */
export function SynopsisReviewPrompt({ row, disabled, runBlocked, working, onSave, onRun, onUse, onDiscard }: SynopsisReviewPromptProps) {
  const { t } = useTranslation();
  const id = useId();
  const saved = row.file?.choice.prompt ?? "";
  const [draft, setDraft] = useState(saved);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "failed">(saved ? "saved" : "idle");
  const lastSaved = useRef(saved);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef(draft);
  const queue = useRef<Promise<void>>(Promise.resolve());

  const save = (text: string) => {
    queue.current = queue.current.then(async () => {
      if (text === lastSaved.current) return;
      setStatus("saving");
      try {
        await onSave(row, text);
        lastSaved.current = text;
        setStatus(pending.current === text ? "saved" : "idle");
      } catch {
        setStatus("failed");
      }
    });
    return queue.current;
  };
  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    void save(pending.current);
  };
  // What was typed and not saved yet is saved when the field goes away (another choice, another version).
  useEffect(() => () => {
    if (timer.current) {
      clearTimeout(timer.current);
      void save(pending.current);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const result = row.file?.choice.result;
  const statusText = status === "saving" ? t("synopsisReview.prompt.saving") : status === "saved" ? t("synopsisReview.prompt.saved") : status === "failed" ? t("synopsisReview.prompt.failed") : "";
  const unsaved = draft !== lastSaved.current;
  return (
    <div className="space-y-2" data-review-prompt="">
      <label htmlFor={`${id}-prompt`} className="text-xs font-medium">{t("synopsisReview.prompt.label", { number: row.difference.number })}</label>
      <textarea
        id={`${id}-prompt`}
        data-review-prompt-text=""
        value={draft}
        rows={3}
        maxLength={4000}
        placeholder={t("synopsisReview.prompt.placeholder")}
        aria-describedby={`${id}-hint ${id}-status`}
        className="block w-full rounded-md border border-field bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onChange={(event) => {
          const text = event.target.value;
          setDraft(text);
          pending.current = text;
          if (status !== "saving") setStatus("idle");
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => {
            timer.current = null;
            void save(text);
          }, PROMPT_SAVE_DELAY_MS);
        }}
        onBlur={flush}
      />
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">{t("synopsisReview.prompt.hint")}</p>
      <p id={`${id}-status`} role="status" data-review-prompt-status={status} className={`min-h-4 text-xs ${status === "failed" ? "font-medium text-destructive" : "text-muted-foreground"}`}>{statusText}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" data-review-prompt-run="" disabled={disabled || working || runBlocked !== null || !draft.trim() || unsaved} aria-describedby={runBlocked ? `${id}-blocked` : !draft.trim() ? `${id}-empty` : undefined} onClick={() => onRun(row)}>
          {working ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}{t("synopsisReview.prompt.run")}
        </Button>
        {!draft.trim() && <span id={`${id}-empty`} className="text-xs text-muted-foreground">{t("synopsisReview.prompt.empty")}</span>}
      </div>
      {runBlocked && <p id={`${id}-blocked`} className="text-xs text-muted-foreground">{runBlocked}</p>}
      {result && row.result !== "none" && (
        <div data-review-result={row.result} className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3">
          <p className="text-sm font-semibold">{t("synopsisReview.result.title")}</p>
          {result.note && <p className="text-sm">{t("synopsisReview.result.note", { note: result.note })}</p>}
          {row.result === "stale" && <p className="text-sm text-muted-foreground">{t("synopsisReview.result.stale")}</p>}
          {row.result === "applied" && <p className="text-sm font-medium">{t("synopsisReview.result.applied")}</p>}
          {row.result === "discarded" && <p className="text-sm text-muted-foreground">{t("synopsisReview.result.discarded")}</p>}
          {(row.result === "proposed" || row.result === "stale") && (
            <>
              <details className="rounded-lg border border-layer bg-background/60">
                <summary className="flex min-h-9 cursor-pointer items-center rounded-lg px-3 py-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("synopsisReview.result.show")}</summary>
                <ResultFields result={result} />
              </details>
              <div className="flex flex-wrap gap-2">
                {row.result === "proposed" && <Button type="button" size="sm" data-review-result-use="" disabled={disabled} onClick={() => onUse(row)}><Check className="h-4 w-4" aria-hidden="true" />{t("synopsisReview.result.use")}</Button>}
                <Button type="button" size="sm" variant="ghost" data-review-result-discard="" disabled={disabled} onClick={() => onDiscard(row)}><X className="h-4 w-4" aria-hidden="true" />{t("synopsisReview.result.discard")}</Button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
