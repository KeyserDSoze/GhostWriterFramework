import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Loader2, RotateCcw, ShieldCheck } from "lucide-react";
import type { AuthorReviewQualityBlocker } from "narrarium-engine";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useQualityReviewStore } from "@/autopilot/qualityReviewStore";
import { ReviewParticipationList } from "@/components/autopilot/ReviewParticipationList";
import "@/i18n/autopilot";

export function QualityReviewDialog() {
  const { t } = useTranslation();
  const intent = useQualityReviewStore((store) => store.intent);
  const close = useQualityReviewStore((store) => store.close);
  const [prompt, setPrompt] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"retry" | "override" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const request = intent?.request;
  const participantBlocker = request?.kind === "book-quality" && request.blockers?.some((blocker) => blocker.subject !== "director");

  const act = async (action: "retry" | "override") => {
    if (!intent) return;
    setBusy(action);
    setFailure(null);
    try {
      const ok = await intent.onContinue({ action, prompt: prompt.trim(), note: note.trim() });
      if (!ok) setFailure(t("autopilot.qualityContinue.failed"));
      else if (useQualityReviewStore.getState().intent === intent) close();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  const chapterPath = request?.chapterNumber
    ? `/app/books/${encodeURIComponent(intent?.bookId ?? "")}/planning`
    : `/app/books/${encodeURIComponent(intent?.bookId ?? "")}/planning?tab=studio`;

  return (
    <Dialog open={Boolean(intent)} onOpenChange={(open) => { if (!open && !busy) close(); }}>
      <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto">
        <DialogTitle className="flex items-center gap-2"><AlertTriangle className="h-5 w-5 text-amber-700 dark:text-amber-300" />{t(request?.kind === "book-quality" ? "autopilot.qualityContinue.bookTitle" : "autopilot.qualityContinue.chapterTitle", { number: request?.chapterNumber })}</DialogTitle>
        <DialogDescription>{t("autopilot.qualityContinue.description")}</DialogDescription>

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="space-y-4">
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">{t("autopilot.qualityContinue.votes")}</h3>
              <div className="grid gap-2 sm:grid-cols-2">
                {(request?.votes ?? []).map((vote) => (
                  <article key={`${vote.role}:${vote.participant}`} className="rounded-lg border bg-background/60 p-3 text-sm">
                    <p className="flex items-center justify-between gap-2"><span className="font-medium">{vote.name ?? vote.participant}</span><span className="tabular-nums">{vote.rating}/10</span></p>
                    <p className="mt-1 text-xs text-muted-foreground">{t("autopilot.qualityContinue.voteRole", { role: t(`autopilot.qualityContinue.roles.${vote.role}`), minimum: vote.minimum ?? "—" })}</p>
                  </article>
                ))}
              </div>
              {!request?.votes?.length && <p className="text-sm text-muted-foreground">{t("autopilot.qualityContinue.noVotes")}</p>}
            </section>
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">{t("autopilot.qualityContinue.participation")}</h3>
              <ReviewParticipationList
                state={intent?.state ?? null}
                target={request?.kind === "book-quality" ? "book" : "chapter"}
                contentDigest={request?.contentDigest}
                chapterNumber={request?.chapterNumber}
              />
            </section>

            <section className="space-y-2">
              <h3 className="text-sm font-semibold">{t("autopilot.qualityContinue.blockers")}</h3>
              <ul className="space-y-2">
                {(request?.blockers ?? []).map((blocker, index) => (
                  <li key={`${blocker.subject}:${index}`} className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
                    <span>{qualityBlockerText(blocker, t)}</span>
                  </li>
                ))}
              </ul>
            </section>

            <Link to={chapterPath} onClick={close} className="inline-flex text-sm font-medium underline underline-offset-4">{t("autopilot.qualityContinue.openPlanning")}</Link>
          </div>

          <aside className="space-y-4 rounded-xl border bg-muted/20 p-4">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">{t("autopilot.qualityContinue.promptTitle")}</h3>
              <p className="text-xs text-muted-foreground">{t("autopilot.qualityContinue.promptHint")}</p>
            </div>
            <AutoTextarea value={prompt} onChange={(event) => setPrompt(event.target.value)} minRows={5} maxHeight={240} placeholder={t("autopilot.qualityContinue.promptPlaceholder")} className="text-sm" disabled={participantBlocker} />
            <AutoTextarea value={note} onChange={(event) => setNote(event.target.value)} minRows={2} maxHeight={120} placeholder={t("autopilot.qualityContinue.notePlaceholder")} className="text-sm" />
            {participantBlocker && <p className="text-xs text-muted-foreground">{t("autopilot.qualityContinue.retryParticipantsHint")}</p>}
          </aside>
        </div>

        {failure && <Alert variant="destructive"><AlertDescription>{failure}</AlertDescription></Alert>}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={() => void act("override")} disabled={Boolean(busy)}>
            {busy === "override" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}{t("autopilot.qualityContinue.override")}
          </Button>
          <Button type="button" onClick={() => void act("retry")} disabled={Boolean(busy) || !prompt.trim() || participantBlocker}>
            {busy === "retry" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}{t("autopilot.qualityContinue.retry")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function qualityBlockerText(blocker: AuthorReviewQualityBlocker, t: (key: string, options?: Record<string, unknown>) => string): string {
  if (blocker.subject === "director") return t("autopilot.qualityContinue.blockerDirector", { rating: blocker.rating, minimum: blocker.minimum });
  if (blocker.subject === "average") return t("autopilot.qualityContinue.blockerAverage", { group: blocker.participantSet, rating: blocker.rating, minimum: blocker.minimum });
  if (blocker.subject === "participant") return t("autopilot.qualityContinue.blockerParticipant", { participant: blocker.participant, rating: blocker.rating, minimum: blocker.minimum });
  return t("autopilot.qualityContinue.blockerCoverage", { group: blocker.participantSet, received: blocker.received, required: blocker.required, missing: blocker.missing.join(", ") });
}

export default QualityReviewDialog;
