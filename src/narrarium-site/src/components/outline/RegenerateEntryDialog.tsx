import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Loader2, Sparkles, TriangleAlert } from "lucide-react";
import { instructionConflictText, saveInstruction, type AiRequest, type AiResponse, type BookStore, type InstructionConflict, type SaveInstructionInput, type SynopsisRequestTarget } from "narrarium-engine";
import "@/i18n/environments";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { planningHref } from "@/autopilot/pageRoute";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { regenerateSynopsisEntry } from "@/outline/regenerateEntry";
import type { BookEntry } from "@/types/settings";

export interface RegenerateEntryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  book: BookEntry;
  branch: string;
  /** The entry of a chapter, or the description of the book. */
  target: SynopsisRequestTarget;
  /** How a person names it («Chapter 3 — The storm»). */
  label: string;
  /** The entry is consolidated: its proposal is adopted only after it is reopened (said, never refused). */
  consolidated?: boolean;
  language?: string;
  /** Told once a proposal is saved (the page reads the book again). */
  onDone?: () => void;
  /** The tests give a store and an AI client; absent: the working copy and the shared client. */
  store?: BookStore;
  ai?: (request: AiRequest) => Promise<AiResponse>;
}

type Phase =
  | { kind: "idle" }
  | { kind: "working" }
  | { kind: "done"; instruction: "saved" | "none" | { conflicts: InstructionConflict[]; input: Omit<SaveInstructionInput, "now" | "confirmLocks"> } }
  | { kind: "error"; message: string };

/**
 * «Regenerate with a prompt» of one entry of the Synopsis, or of the description (B05): the author says what should change, the Brainstormer writes ONE
 * proposal beside the active entry (compared and adopted in the Studio, like any other), and the prompt becomes an instruction of the unit only when she
 * ticks it — an instruction that meets a lock is put to her before it is saved.
 */
export function RegenerateEntryDialog({ open, onOpenChange, book, branch, target, label, consolidated, language, onDone, store, ai }: RegenerateEntryDialogProps) {
  const { t, i18n } = useTranslation();
  const promptId = useId();
  const promptHintId = useId();
  const keepId = useId();
  const [prompt, setPrompt] = useState("");
  const [keep, setKeep] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (open) return;
    controller.current?.abort();
    setPhase({ kind: "idle" });
  }, [open]);

  const generate = async () => {
    if (!prompt.trim() || phase.kind === "working") return;
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setPhase({ kind: "working" });
    try {
      const result = await regenerateSynopsisEntry({ book, branch, ...(store ? { store } : {}), ...(ai ? { ai } : {}), ...(language ? { language } : {}), signal: current.signal }, { target, prompt, keepAsInstruction: keep });
      if (current.signal.aborted) return;
      const instruction = result.instruction;
      setPhase({
        kind: "done",
        instruction: !instruction
          ? "none"
          : instruction.status === "conflict" && result.instructionInput
            ? { conflicts: instruction.conflicts, input: result.instructionInput }
            : "saved",
      });
      onDone?.();
    } catch (error) {
      if (current.signal.aborted) return;
      const detail = error instanceof Error ? error.message : String(error);
      setPhase({ kind: "error", message: /no (?:ai|model|completion)|not configured|NoCompletionCandidates/i.test(`${(error as { name?: string })?.name ?? ""} ${detail}`) ? t("environments.regenerate.noAi") : t("environments.regenerate.failed", { detail }) });
    }
  };

  // The author confirms the instruction against the locks it meets: saved through the engine, which says again that the lock wins.
  const keepAnyway = async (pending: Extract<Extract<Phase, { kind: "done" }>["instruction"], { conflicts: InstructionConflict[] }>) => {
    try {
      const saved = await saveInstruction(store ?? createBrowserBookStore(book, branch), { ...pending.input, confirmLocks: [...new Set(pending.conflicts.map((conflict) => conflict.decision.id))], now: new Date() });
      setPhase({ kind: "done", instruction: saved.status === "conflict" ? { ...pending, conflicts: saved.conflicts } : "saved" });
    } catch (error) {
      setPhase({ kind: "error", message: t("environments.regenerate.failed", { detail: error instanceof Error ? error.message : String(error) }) });
    }
  };

  const working = phase.kind === "working";
  const conflict = phase.kind === "done" && typeof phase.instruction === "object" ? phase.instruction : null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl" data-regenerate-entry>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />{t("environments.regenerate.title", { label })}</DialogTitle>
          <DialogDescription>{t("environments.regenerate.description")}</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void generate(); }}>
          {consolidated && <p className="text-sm text-amber-800 dark:text-amber-300">{t("environments.regenerate.consolidated")}</p>}
          <div className="space-y-1.5">
            <Label htmlFor={promptId}>{t("environments.regenerate.prompt")}</Label>
            <Textarea id={promptId} value={prompt} rows={4} maxLength={4000} disabled={working} placeholder={t("environments.regenerate.placeholder")} aria-describedby={promptHintId} onChange={(event) => setPrompt(event.target.value)} />
            <p id={promptHintId} className="text-xs text-muted-foreground">{t("environments.regenerate.promptHint")}</p>
          </div>
          <div className="space-y-1">
            <label htmlFor={keepId} className="flex items-start gap-2 text-sm">
              <input id={keepId} type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={keep} disabled={working} onChange={(event) => setKeep(event.target.checked)} />
              <span>{t(target.kind === "book" ? "environments.regenerate.keepBook" : "environments.regenerate.keep")}</span>
            </label>
            <p className="text-xs text-muted-foreground">{t("environments.regenerate.keepHelp")}</p>
          </div>
          <div aria-live="polite" className="space-y-2 text-sm">
            {working && (
              <div className="space-y-1 text-muted-foreground">
                <p className="flex items-center gap-2"><Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{t("environments.regenerate.generating")}</p>
                <p className="pl-6 text-xs" data-regenerate-working="">{t("outline.long.regenerateHint")}</p>
              </div>
            )}
            {phase.kind === "done" && (
              <div className="space-y-2 rounded-lg border border-layer bg-muted/40 p-2.5">
                <p className="font-medium">{t("environments.regenerate.done", { label })}</p>
                {phase.instruction === "saved" && <p className="text-xs text-muted-foreground">{t("environments.regenerate.instructionSaved")}</p>}
                <Button asChild size="sm" variant="outline"><Link to={`${planningHref(book.id, "studio")}#synopsis-drafts`} onClick={() => onOpenChange(false)}>{t("environments.regenerate.compare")}</Link></Button>
              </div>
            )}
            {conflict && (
              <div className="space-y-2 rounded-lg border border-amber-500/40 p-2.5" role="group" aria-label={t("environments.regenerate.conflictTitle")}>
                <p className="flex items-center gap-1.5 font-medium"><TriangleAlert className="h-4 w-4 text-amber-700 dark:text-amber-300" aria-hidden="true" />{t("environments.regenerate.conflictTitle")}</p>
                <ul className="list-disc space-y-0.5 pl-5 text-xs">{conflict.conflicts.map((item, index) => <li key={`${item.decision.id}-${item.kind}-${index}`}>{instructionConflictText(item, language ?? i18n.language)}</li>)}</ul>
                <Button type="button" size="sm" variant="outline" onClick={() => void keepAnyway(conflict)}>{t("environments.regenerate.conflictConfirm")}</Button>
              </div>
            )}
            {phase.kind === "error" && <p className="text-destructive">{phase.message}</p>}
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="ghost" className="[@media(pointer:coarse)]:min-h-11" onClick={() => onOpenChange(false)}>{working ? t("outline.long.stop") : t("environments.regenerate.cancel")}</Button>
            <Button type="submit" className="[@media(pointer:coarse)]:min-h-11" disabled={working || !prompt.trim()} aria-describedby={!working && !prompt.trim() ? promptHintId : undefined}>{working ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}{t("environments.regenerate.generate")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default RegenerateEntryDialog;
