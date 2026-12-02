import { useTranslation } from "react-i18next";
import { AlertTriangle, CheckCircle2, GitMerge, Loader2, Play, Users, Wand2 } from "lucide-react";
import type { PendingVersionOperation, VersionComparisonRecord, VersionProvenance, VersionRef } from "narrarium-engine";
import "@/i18n/versionActions";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/autopilot/format";

/**
 * What the universal comparison shows beside a version: where it comes from (`VersionProvenancePanel`: the merge or the regeneration that made it, the
 * author's prompt, the Director's instructions and validation, its parents with their fingerprints, and what changed since it was made) and what the
 * readers said of two versions (`VersionReadersPanel`: blind judgements read back to A and B, the rubric's averages side by side, the preferences, a lock
 * that no score compensates, each reader's opinion), and the operations that stopped half-way (`VersionPendingOperations`, with «Continue»). Plain views:
 * every value comes from the engine's records.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim())) : [];
}

function List({ label, items }: { label: string; items: readonly string[] }) {
  if (!items.length) return null;
  return (
    <div className="min-w-0">
      <p className="text-xs font-semibold text-muted-foreground">{label}</p>
      <ul className="list-disc space-y-0.5 pl-5 text-sm">
        {items.map((item, index) => <li key={`${index}-${item}`} className="break-words">{item}</li>)}
      </ul>
    </div>
  );
}

/** How a parent is named: the current version, a proposal (its id), a version of a run. */
export function useVersionRefWords(): (ref: VersionRef) => string {
  const { t } = useTranslation();
  return (ref: VersionRef) => (ref.kind === "current" ? t("versionActions.provenance.current") : ref.kind === "candidate" ? t("versionActions.provenance.draft", { id: ref.id }) : t("versionActions.provenance.run", { candidate: ref.candidate, run: ref.run }));
}

export interface VersionProvenancePanelProps {
  provenance: VersionProvenance;
  /** The inputs that changed since the version was made (`a`, `b`, `director`, `ghostwriter`, `instructions`). */
  changed?: readonly string[];
}

/** Where a merged or regenerated version comes from (see the module). */
export function VersionProvenancePanel({ provenance, changed = [] }: VersionProvenancePanelProps) {
  const { t } = useTranslation();
  const refWords = useVersionRefWords();
  const details = provenance.details ?? {};
  const instructions = isRecord(details.instructions) ? details.instructions : null;
  const validation = isRecord(details.validation) ? details.validation : null;
  const merged = provenance.origin === "merge";
  const [a, b] = provenance.parents;
  const Icon = merged ? GitMerge : Wand2;
  return (
    <section data-version-provenance={provenance.origin} aria-label={t("versionActions.provenance.title")} className="min-w-0 space-y-2 rounded-lg border border-layer bg-background/60 p-3">
      <p className="flex items-center gap-2 text-sm font-semibold"><Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />{t("versionActions.provenance.title")}</p>
      <p data-provenance-parents="" className="break-words text-sm">
        {merged && a && b ? t("versionActions.provenance.merged", { a: `A (${refWords(a.ref)})`, b: `B (${refWords(b.ref)})` }) : a ? t("versionActions.provenance.regenerated", { parent: refWords(a.ref) }) : null}
      </p>
      {provenance.prompt ? <p data-provenance-prompt="" className="break-words text-sm">{t("versionActions.provenance.prompt", { prompt: provenance.prompt })}</p> : merged ? <p className="text-xs text-muted-foreground">{t("versionActions.provenance.creative")}</p> : null}
      {changed.length > 0 && (
        <p data-provenance-changed="" role="note" className="flex items-start gap-2 break-words text-sm font-medium text-amber-900 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
          <span>{t("versionActions.provenance.changed", { inputs: changed.map((input) => t(`versionActions.provenance.inputs.${input}`)).join(", ") })}</span>
        </p>
      )}
      {instructions && (
        <details data-provenance-instructions="" className="rounded-md border border-layer">
          <summary className="flex min-h-9 cursor-pointer items-center rounded-md px-2 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("versionActions.provenance.instructions")}</summary>
          <div className="space-y-2 border-t px-2 py-2">
            {typeof instructions.summary === "string" && instructions.summary && <p className="break-words text-sm">{instructions.summary}</p>}
            <List label={t("versionActions.provenance.keepA")} items={strings(instructions.keep_from_a)} />
            <List label={t("versionActions.provenance.keepB")} items={strings(instructions.keep_from_b)} />
            <List label={t("versionActions.provenance.instructions")} items={strings(instructions.instructions)} />
            <List label={t("versionActions.provenance.constraints")} items={strings(instructions.constraints)} />
            {typeof instructions.rationale === "string" && instructions.rationale && <p className="break-words text-xs text-muted-foreground"><span className="font-semibold">{t("versionActions.provenance.rationale")}: </span>{instructions.rationale}</p>}
          </div>
        </details>
      )}
      {validation && (
        <div data-provenance-validation={validation.valid === true ? "valid" : "invalid"} className="space-y-1">
          <p className={`flex items-center gap-2 text-sm font-medium ${validation.valid === true ? "" : "text-amber-900 dark:text-amber-200"}`}>
            {validation.valid === true ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden="true" /> : <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />}
            {t(validation.valid === true ? "versionActions.provenance.valid" : "versionActions.provenance.invalid")}
          </p>
          <List label={t("versionActions.provenance.problems")} items={[...strings(validation.deterministic), ...strings(validation.problems)]} />
          {typeof validation.rationale === "string" && validation.rationale && <p className="break-words text-xs text-muted-foreground"><span className="font-semibold">{t("versionActions.provenance.rationale")}: </span>{validation.rationale}</p>}
        </div>
      )}
      <details className="text-xs text-muted-foreground">
        <summary className="flex min-h-9 cursor-pointer items-center font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("versionActions.provenance.parents")}</summary>
        <ul className="space-y-0.5 pt-1" data-provenance-fingerprints="">
          {provenance.parents.map((parent, index) => <li key={`${index}-${parent.fingerprint}`} className="break-all">{t("versionActions.provenance.parent", { version: `${merged ? (index === 0 ? "A" : "B") : ""} ${refWords(parent.ref)}`.trim(), hash: parent.fingerprint.slice(0, 12) })}</li>)}
          <li className="break-all">{t("versionActions.provenance.operation", { id: provenance.operation })}</li>
        </ul>
      </details>
    </section>
  );
}

export interface VersionReadersPanelProps {
  record: VersionComparisonRecord;
}

/** What the readers said of two versions (see the module). */
export function VersionReadersPanel({ record }: VersionReadersPanelProps) {
  const { t, i18n } = useTranslation();
  const criterion = (key: string, fallback: string) => (i18n.exists(`versionActions.readers.criteria.${key}`) ? t(`versionActions.readers.criteria.${key}`) : fallback);
  const value = (score: number | null | undefined) => (typeof score === "number" ? String(score) : t("versionActions.readers.unknown"));
  const { summary } = record;
  const sideWord = (side: "a" | "b" | "tie" | null) => (side === "a" ? "A" : side === "b" ? "B" : t("versionActions.readers.tie"));
  return (
    <section data-version-readers={record.id} aria-label={t("versionActions.readers.title")} className="min-w-0 space-y-2 rounded-lg border border-layer bg-background/60 p-3">
      <p className="flex items-center gap-2 text-sm font-semibold"><Users className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />{t("versionActions.readers.title")}</p>
      <p className="text-xs text-muted-foreground">{t("versionActions.readers.blind")}</p>
      {record.status === "running" && <p data-readers-status="running" className="text-xs font-medium">{t("versionActions.readers.running")}</p>}
      {record.status === "stale" && <p data-readers-status="stale" role="note" className="break-words text-xs font-medium text-amber-900 dark:text-amber-200">{t("versionActions.readers.stale")}</p>}
      <div className="max-w-full overflow-x-hidden">
        <table data-readers-scores="" className="w-full table-fixed border-collapse text-sm">
          <thead>
            <tr className="border-b">
              <th scope="col" className="w-1/2 py-1 text-left text-xs font-semibold">{t("versionActions.readers.criterion")}</th>
              <th scope="col" className="py-1 text-right text-xs font-semibold">A</th>
              <th scope="col" className="py-1 text-right text-xs font-semibold">B</th>
            </tr>
          </thead>
          <tbody>
            {record.rubric.map((entry) => (
              <tr key={entry.key} data-readers-criterion={entry.key} className="border-b border-border/50">
                <th scope="row" className="break-words py-1 text-left font-normal">{criterion(entry.key, entry.label)}</th>
                <td className="py-1 text-right tabular-nums">{value(summary.averages.a[entry.key])}</td>
                <td className="py-1 text-right tabular-nums">{value(summary.averages.b[entry.key])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p data-readers-preferred="" className="text-sm">{t("versionActions.readers.preferred", { a: summary.preferred.a, b: summary.preferred.b, tie: summary.preferred.tie })}</p>
      {summary.blocked.map((side) => (
        <p key={side} data-readers-blocked={side} role="note" className="flex items-start gap-2 break-words text-sm font-medium text-amber-900 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
          <span>{t("versionActions.readers.blocked", { version: side.toUpperCase() })}</span>
        </p>
      ))}
      <p data-readers-best={summary.bestValid ?? "none"} className="text-sm font-semibold">{summary.bestValid ? t("versionActions.readers.best", { version: summary.bestValid.toUpperCase() }) : t("versionActions.readers.bestNone")}</p>
      {record.judgements.length > 0 && (
        <details className="rounded-md border border-layer">
          <summary className="flex min-h-9 cursor-pointer items-center rounded-md px-2 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("versionActions.readers.details")}</summary>
          <ul className="space-y-2 border-t px-2 py-2">
            {record.judgements.map((judgement) => (
              <li key={judgement.reader} data-readers-judgement={judgement.reader} className="min-w-0 space-y-1">
                {judgement.error ? (
                  <p className="break-words text-sm text-destructive">{t("versionActions.readers.failed", { name: judgement.name, message: judgement.error })}</p>
                ) : (
                  <>
                    <p className="break-words text-sm font-medium">{t("versionActions.readers.reader", { name: judgement.name, choice: sideWord(judgement.preferred) })}</p>
                    <p className="whitespace-pre-wrap break-words text-sm">{judgement.reasons}</p>
                    {judgement.evidence.map((entry, index) => <blockquote key={`${index}-${entry.quote}`} className="break-words border-l-2 border-primary/40 pl-2 text-sm italic">{entry.version.toUpperCase()}: «{entry.quote}»</blockquote>)}
                  </>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

export interface VersionPendingOperationsProps {
  operations: readonly PendingVersionOperation[];
  /** Something is being done: «Continue» waits. */
  busy?: boolean;
  /** The operation being continued now. */
  working?: string | null;
  onContinue: (operation: PendingVersionOperation) => void;
}

const PENDING_KIND: Record<PendingVersionOperation["kind"], string> = {
  merge: "versionActions.pending.kind.merge",
  regeneration: "versionActions.pending.kind.regeneration",
  comparison: "versionActions.pending.kind.comparison",
};

/**
 * The operations on these versions that stopped half-way (a failure, a closed tab, a pause), each with what it saved and «Continue», which goes on from its
 * next step without asking again what it saved. One saved moments ago may still be running elsewhere: its «Continue» is off, and says why.
 */
export function VersionPendingOperations({ operations, busy = false, working = null, onContinue }: VersionPendingOperationsProps) {
  const { t } = useTranslation();
  if (!operations.length) return null;
  return (
    <section data-version-pending-list="" aria-label={t("versionActions.pending.title")} className="min-w-0 space-y-2 rounded-lg border border-layer bg-background/60 p-3">
      <p className="text-sm font-semibold">{t("versionActions.pending.title")}</p>
      <p className="text-xs text-muted-foreground">{t("versionActions.pending.intro")}</p>
      <ul className="space-y-2">
        {operations.map((operation) => {
          const reason = operation.resumable ? null : t("versionActions.pending.busy");
          return (
            <li key={operation.id} data-version-pending={operation.id} data-pending-kind={operation.kind} className="min-w-0 space-y-1 border-t border-border/50 pt-2 first:border-t-0 first:pt-0">
              <p className="break-words text-sm font-medium">{t(PENDING_KIND[operation.kind])}</p>
              {operation.prompt && <p className="break-words text-sm">{t("versionActions.pending.prompt", { prompt: operation.prompt })}</p>}
              <p className="break-words text-xs text-muted-foreground">{t("versionActions.pending.saved", { count: operation.saved, date: formatDateTime(operation.updatedAt) })}</p>
              {operation.error && <p className="break-words text-xs text-destructive">{t("versionActions.pending.failed", { message: operation.error })}</p>}
              <Button type="button" size="sm" variant="outline" data-version-continue={operation.id} className="h-auto min-h-10 w-full justify-start whitespace-normal text-left sm:min-h-9 sm:w-auto" disabled={busy || !operation.resumable} aria-describedby={reason ? `${operation.id}-reason` : undefined} onClick={() => onContinue(operation)}>
                {working === operation.id ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Play aria-hidden="true" />}{t("versionActions.pending.continue")}
              </Button>
              {reason && <p id={`${operation.id}-reason`} className="break-words text-xs text-muted-foreground">{reason}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
