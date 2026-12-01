import { useEffect, useId, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CheckCircle2, ListChecks, Loader2, Play, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useBookStructure } from "@/hooks/useBookStructure";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { usePlanningReadiness } from "@/autopilot/usePlanningReadiness";
import { usePlanningContinuationStore } from "@/autopilot/planningContinuationStore";
import { ReviewParticipationList } from "@/components/autopilot/ReviewParticipationList";
import "@/i18n/autopilot";

export function PlanningContinuationDialog() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const intent = usePlanningContinuationStore((store) => store.intent);
  const close = usePlanningContinuationStore((store) => store.close);
  const bookId = intent?.bookId;
  const { book } = useBookStructure(bookId);
  const { branch } = useWorkingBranch(bookId);
  const readiness = usePlanningReadiness(book, branch, 0, intent ? intent.state : undefined);
  const id = useId();
  const [directorMinimum, setDirectorMinimum] = useState(9);
  const [readerMinimum, setReaderMinimum] = useState(8);
  const [wildcardMinimum, setWildcardMinimum] = useState(8);
  const [perChapter, setPerChapter] = useState(true);
  const [wholeBook, setWholeBook] = useState(true);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    if (!intent) return;
    const quality = intent.state?.options.review?.quality;
    const chapter = quality?.chapter;
    const book = quality?.book;
    const target = chapter && Object.keys(chapter).length ? chapter : book;
    setDirectorMinimum(target?.directorMinimum ?? 9);
    setReaderMinimum(target?.readers?.participantMinimum ?? target?.readers?.averageMinimum ?? 8);
    setWildcardMinimum(target?.wildcards?.participantMinimum ?? target?.wildcards?.averageMinimum ?? 8);
    setPerChapter(!quality || Boolean(chapter && Object.keys(chapter).length));
    setWholeBook(!quality || Boolean(book && Object.keys(book).length));
    setPrompt("");
    setFailed(null);
  }, [intent]);

  const plan = intent?.state?.plan;
  const chapterCount = plan?.chapters.length ?? readiness.expectedEntries;
  const checklist = useMemo(() => [
    { ok: readiness.synopsisComplete, text: t("autopilot.planningContinue.synopsisReady", { count: readiness.populatedEntries, expected: readiness.expectedEntries }) },
    { ok: Boolean(plan?.approved), text: t("autopilot.planningContinue.designReady") },
    { ok: perChapter || wholeBook, text: t("autopilot.planningContinue.scopeReady") },
  ], [plan?.approved, perChapter, readiness.expectedEntries, readiness.populatedEntries, readiness.synopsisComplete, t, wholeBook]);
  const canContinue = readiness.loaded && readiness.synopsisComplete && Boolean(plan?.approved) && (perChapter || wholeBook);

  const reviewInPlanning = () => {
    if (!bookId) return;
    close();
    navigate(`/app/books/${encodeURIComponent(bookId)}/planning?tab=studio`);
  };
  const confirm = async () => {
    if (!intent || !canContinue) return;
    setBusy(true);
    setFailed(null);
    try {
      const ok = await intent.onContinue({
        directorMinimum,
        readerMinimum,
        wildcardMinimum,
        perChapter,
        wholeBook,
        prompt: prompt.trim(),
      });
      if (!ok) setFailed(t("autopilot.planningContinue.notStarted"));
      else if (usePlanningContinuationStore.getState().intent === intent) close();
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={Boolean(intent)} onOpenChange={(open) => { if (!open && !busy) close(); }}>
      <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto">
        <DialogTitle className="flex items-center gap-2 text-xl"><ListChecks className="h-5 w-5 text-primary" />{t("autopilot.planningContinue.title")}</DialogTitle>
        <DialogDescription>{t("autopilot.planningContinue.description", { chapters: chapterCount })}</DialogDescription>

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="space-y-4">
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">{t("autopilot.planningContinue.checklist")}</h3>
              <ul className="space-y-2">
                {checklist.map((item) => (
                  <li key={item.text} className="flex items-start gap-2 rounded-lg border p-3 text-sm">
                    {item.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-300" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />}
                    <span>{item.text}</span>
                  </li>
                ))}
              </ul>
              {!readiness.synopsisComplete && <Alert variant="destructive"><AlertDescription>{t("autopilot.planningContinue.completeFirst")}</AlertDescription></Alert>}
            </section>
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">{t("autopilot.qualityContinue.participation")}</h3>
              <ReviewParticipationList state={intent?.state ?? null} target="planning" />
            </section>

            <section className="space-y-2">
              <h3 className="text-sm font-semibold">{t("autopilot.planningContinue.promptTitle")}</h3>
              <AutoTextarea
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                minRows={4}
                maxHeight={220}
                placeholder={t("autopilot.planningContinue.promptPlaceholder")}
                aria-describedby={`${id}-prompt-hint`}
                className="text-sm"
              />
              <p id={`${id}-prompt-hint`} className="text-xs text-muted-foreground">{t("autopilot.planningContinue.promptHint")}</p>
            </section>
          </div>

          <aside className="space-y-4 rounded-xl border bg-muted/20 p-4">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">{t("autopilot.planningContinue.qualityTitle")}</h3>
              <p className="text-xs text-muted-foreground">{t("autopilot.planningContinue.qualityHint")}</p>
            </div>
            <ScoreField id={`${id}-director`} label={t("autopilot.planningContinue.director")} value={directorMinimum} onChange={setDirectorMinimum} />
            <ScoreField id={`${id}-readers`} label={t("autopilot.planningContinue.readers")} value={readerMinimum} disabled={!intent?.state?.options.readers} onChange={setReaderMinimum} />
            <ScoreField id={`${id}-wildcards`} label={t("autopilot.planningContinue.wildcards")} value={wildcardMinimum} onChange={setWildcardMinimum} />
            <div className="space-y-2 border-t pt-3">
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={perChapter} onChange={(event) => setPerChapter(event.target.checked)} />{t("autopilot.planningContinue.perChapter")}</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={wholeBook} onChange={(event) => setWholeBook(event.target.checked)} />{t("autopilot.planningContinue.wholeBook")}</label>
            </div>
          </aside>
        </div>

        {failed && <Alert variant="destructive"><AlertDescription>{failed}</AlertDescription></Alert>}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <Button type="button" variant="outline" onClick={reviewInPlanning} disabled={busy}><X className="h-4 w-4" />{t("autopilot.planningContinue.review")}</Button>
          <Button type="button" onClick={() => void confirm()} disabled={busy || !canContinue}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}{t("autopilot.planningContinue.continue")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ScoreField({ id, label, value, onChange, disabled = false }: { id: string; label: string; value: number; onChange: (value: number) => void; disabled?: boolean }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">{label}</Label>
      <Input id={id} type="number" min={1} max={10} step={0.5} value={value} disabled={disabled} onChange={(event) => onChange(Math.min(10, Math.max(1, Number(event.target.value) || 1)))} className="h-9" />
    </div>
  );
}

export default PlanningContinuationDialog;
