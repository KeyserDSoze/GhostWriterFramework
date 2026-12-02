import { useId } from "react";
import { useTranslation } from "react-i18next";
import { CheckCheck, ExternalLink, Loader2, Save, ShieldCheck, Wrench, X } from "lucide-react";
import { isClosedFindingStatus, type QualityFinding } from "narrarium-engine";
import "@/i18n/auditors";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { actionsFor, canVerify, type LifecycleAction } from "@/auditors/lifecycle";
import "@/i18n/audit";

/** The words of a status of a finding: the engine's lifecycle, and the site's «needs review». */
export function useFindingStatusLabel() {
  const { t } = useTranslation();
  return (status: string, needsReview?: boolean) => t(`auditors.audit.status.${status === "open" && needsReview ? "needs-review" : status}`, { defaultValue: status });
}

function Section({ title, value, mono = false }: { title: string; value?: string; mono?: boolean }) {
  if (!value) return null;
  return (
    <div>
      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h4>
      <p className={mono ? "mt-1.5 break-all font-mono text-xs" : "mt-1.5 whitespace-pre-wrap break-words"}>{value}</p>
    </div>
  );
}

/**
 * A finding of the Audit: what is wrong and where (the passage it quotes, or the text as a whole), who found it (the auditor and its version, the auditors
 * it was merged with), its kind, its status and whether it is stale (and why), its history, the author's note, and what can be done with it.
 */
export function AuditFindingCard({ finding, auditorName, showVersion = true, note, busy, sourceBlocked, selected, onSelect, onNoteChange, onSaveNote, onAction, onVerify, onOpenSource }: {
  finding: QualityFinding;
  /** The name of the auditor that made it; absent for the complete-coverage audit of an older report. */
  auditorName?: string;
  /** Whether the version of its auditor means something to the author (the «version» of an evaluation style is a fingerprint of its text). */
  showVersion?: boolean;
  note: string;
  busy: boolean;
  sourceBlocked: boolean;
  selected: boolean;
  onSelect: (selected: boolean) => void;
  onNoteChange: (value: string) => void;
  onSaveNote: () => void;
  onAction: (action: LifecycleAction) => void;
  onVerify: () => void;
  onOpenSource: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const statusLabel = useFindingStatusLabel();
  const quote = finding.anchor?.quote ?? finding.position.excerpt;
  const reason = (value: string) => t(`auditors.audit.staleReasons.${value}`, { defaultValue: value });
  const closed = isClosedFindingStatus(finding.status);
  const cluster = finding.cluster?.length ?? 0;
  const history = finding.history ?? [];
  return (
    <article aria-labelledby={`${id}-title`} className="overflow-hidden rounded-2xl border border-layer bg-card shadow-sm">
      <div className="border-b bg-muted/25 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <input
              type="checkbox"
              className="h-4 w-4 shrink-0 accent-primary [@media(pointer:coarse)]:h-5 [@media(pointer:coarse)]:w-5"
              checked={selected}
              onChange={(event) => onSelect(event.target.checked)}
              aria-label={t("auditors.audit.finding.select", { description: finding.description })}
            />
            <Badge variant={finding.severity === "critical" || finding.severity === "high" ? "destructive" : "secondary"}>{t(`audit.severities.${finding.severity}`)}</Badge>
            <Badge variant="outline">{t(`audit.certainties.${finding.certainty}`)}</Badge>
            <Badge variant="outline">{t(`audit.categories.${finding.category}`, { defaultValue: finding.category })}</Badge>
            <Badge variant={closed ? "secondary" : "outline"}>{statusLabel(finding.status, finding.needsReview)}</Badge>
            <Badge variant="outline" className="gap-1"><ShieldCheck className="h-3 w-3" aria-hidden />{finding.auditor ? (showVersion ? t("auditors.audit.finding.auditor", { name: auditorName ?? finding.auditor.id, version: finding.auditor.version }) : auditorName ?? finding.auditor.id) : t("auditors.audit.finding.completeCoverage")}</Badge>
            {finding.kind && finding.kind !== "semantic" ? <Badge variant="outline">{t(`auditors.audit.kinds.${finding.kind}`)}</Badge> : null}
          </div>
          <Button size="sm" variant="outline" onClick={onOpenSource} disabled={sourceBlocked}><ExternalLink className="mr-1.5 h-4 w-4" aria-hidden />{t("audit.findings.source")}</Button>
        </div>
        <h3 id={`${id}-title`} className="mt-4 break-words text-base font-semibold leading-6 sm:text-lg">{finding.description}</h3>
        {finding.status === "stale" && finding.staleReason ? <p className="mt-2 text-sm font-medium text-amber-800 dark:text-amber-300">{t("auditors.audit.finding.stale", { reason: reason(finding.staleReason) })}</p> : null}
        {finding.status !== "stale" && finding.staleReason ? <p className="mt-2 text-sm text-amber-800 dark:text-amber-300">{t("auditors.audit.finding.flagged", { reason: reason(finding.staleReason) })}</p> : null}
      </div>
      <div className="grid gap-5 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div className="min-w-0 space-y-4 text-sm leading-6">
          {quote ? (
            <figure aria-label={t("auditors.audit.finding.passage")} className="rounded-xl border-l-4 border-primary/40 bg-muted/30 px-4 py-2">
              <blockquote className="whitespace-pre-wrap break-words font-serif">«{quote}»</blockquote>
            </figure>
          ) : finding.auditor ? <p className="text-xs text-muted-foreground">{t("auditors.audit.finding.general")}</p> : null}
          <Section title={t("audit.findings.evidence")} value={finding.evidence} />
          <Section title={t("audit.findings.source")} value={[finding.structuredSourceRef?.path || finding.position.sourcePath, finding.structuredSourceRef?.heading].filter(Boolean).join(" / ")} mono />
          <Section title={t("audit.findings.conflict")} value={finding.conflictExplanation} />
          <Section title={t("audit.findings.fix")} value={finding.correctionSuggestion} />
          {finding.criteria?.length ? <p className="text-xs text-muted-foreground">{t("auditors.audit.finding.criteria", { list: finding.criteria.join(", ") })}</p> : null}
          {cluster > 1 ? <p className="text-xs text-muted-foreground">{t("auditors.audit.finding.cluster", { count: new Set(finding.cluster!.map((member) => member.auditor)).size })}</p> : null}
          {finding.verification ? <p className="text-xs text-muted-foreground">{t(finding.verification.result === "verified" ? "auditors.audit.finding.verified" : "auditors.audit.finding.failed")}</p> : null}
          {history.length ? (
            <details className="text-xs">
              <summary className="cursor-pointer font-medium">{t("auditors.audit.finding.history")} ({history.length})</summary>
              <ol className="mt-2 space-y-1.5">
                {history.map((entry, index) => (
                  <li key={`${entry.at}-${index}`} className="break-words text-muted-foreground">
                    <span className="text-foreground">{t("auditors.audit.finding.historyEntry", { from: statusLabel(entry.from), to: statusLabel(entry.to), by: t(`auditors.audit.finding.by.${entry.by}`) })}</span>
                    {entry.reason ? <span> — {entry.reason}</span> : null}
                    <time dateTime={entry.at} className="block">{new Date(entry.at).toLocaleString()}</time>
                  </li>
                ))}
              </ol>
            </details>
          ) : null}
        </div>
        <div className="min-w-0 space-y-4 rounded-xl border bg-muted/20 p-4">
          <div role="group" aria-label={t("auditors.audit.finding.lifecycle")} className="flex flex-wrap gap-2">
            {actionsFor(finding).map((action) => (
              <Button key={action} size="sm" variant={action === "markFixed" ? "default" : "outline"} disabled={busy} onClick={() => onAction(action)}>
                {action === "markFixed" ? <Wrench className="mr-1.5 h-4 w-4" aria-hidden /> : action === "accept" ? <CheckCheck className="mr-1.5 h-4 w-4" aria-hidden /> : action === "dismiss" ? <X className="mr-1.5 h-4 w-4" aria-hidden /> : null}
                {t(`auditors.audit.actions.${action}`)}
              </Button>
            ))}
            {canVerify(finding) ? <Button size="sm" variant="outline" disabled={busy} onClick={onVerify}><ShieldCheck className="mr-1.5 h-4 w-4" aria-hidden />{t("auditors.audit.actions.verify")}</Button> : null}
          </div>
          <div>
            <Label htmlFor={`note-${finding.id}`}>{t("audit.findings.authorNote")}</Label>
            <Textarea id={`note-${finding.id}`} className="mt-1.5 min-h-28 bg-background" value={note} onChange={(event) => onNoteChange(event.target.value)} placeholder={t("audit.findings.authorNotePlaceholder")} disabled={busy} />
          </div>
          <Button className="w-full" variant="outline" onClick={onSaveNote} disabled={busy || note === (finding.authorNote ?? "")}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : <Save className="mr-2 h-4 w-4" aria-hidden />}{t("audit.actions.saveNote")}</Button>
        </div>
      </div>
    </article>
  );
}

/** What can be done with the findings the author selected: resolve them in an editorial run, verify them, decide them, or clear the selection. */
export function AuditFindingsBulkBar({ count, busy, onResolve, onVerify, onAction, onClear }: {
  count: number;
  busy: boolean;
  onResolve: () => void;
  onVerify: () => void;
  onAction: (action: LifecycleAction) => void;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  if (!count) return null;
  return (
    <div role="group" aria-label={t("auditors.audit.bulk.label")} className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-2xl border border-layer bg-card p-3 shadow-sm">
      <span className="text-sm font-medium" aria-live="polite">{t("auditors.audit.bulk.selected", { count })}</span>
      <Button size="sm" disabled={busy} onClick={onResolve}><Wrench className="mr-1.5 h-4 w-4" aria-hidden />{t("auditors.audit.actions.resolve")}</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={onVerify}><ShieldCheck className="mr-1.5 h-4 w-4" aria-hidden />{t("auditors.audit.actions.verifySelected")}</Button>
      {(["accept", "dismiss", "defer"] as const).map((action) => <Button key={action} size="sm" variant="outline" disabled={busy} onClick={() => onAction(action)}>{t(`auditors.audit.actions.${action}`)}</Button>)}
      <Button size="sm" variant="ghost" disabled={busy} onClick={onClear}>{t("auditors.audit.actions.clearSelection")}</Button>
    </div>
  );
}
