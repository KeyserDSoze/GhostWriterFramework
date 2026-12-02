import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { BadgeCheck, Loader2, Repeat, Wand2 } from "lucide-react";
import { checkNarrativeGraph, graphCheckText, type BookStore, type GraphCheckFinding } from "narrarium-engine";
import "@/i18n/network";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SelectField, SeverityTag } from "@/components/network/networkParts";
import { refLabel, type NetworkData } from "@/network/networkModel";
import { canMarkIntentional, loopTarget, markIntentional, type NetworkLoopTarget } from "@/network/networkWrites";

/** How many issues are listed at once; «Show more» adds as many again. */
export const ISSUES_PAGE = 50;

export interface NetworkIssuesProps {
  data: NetworkData;
  store: BookStore | null;
  /** The language of the engine's texts. */
  language: string;
  /** Whether «Mark intentional» is offered: the author, on a file of version 2 the engine reads whole. */
  canEdit: boolean;
  onStartLoop?: (target: NetworkLoopTarget) => void;
  onWritten: (notice: string) => void;
  onReload: () => void;
}

/**
 * The issues of the network: the findings of the engine's deterministic checks (`checkNarrativeGraph`), errors first, in the engine's own words
 * (`graphCheckText`), filtered by severity. An issue can be recorded as intentional with its reason (the author's), or handed to the editorial runs to work
 * on («Start a loop») or to propose a solution.
 */
export function NetworkIssues({ data, store, language, canEdit, onStartLoop, onWritten, onReload }: NetworkIssuesProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const result = useMemo(() => checkNarrativeGraph(data.sources, data.graph, { order: data.order }), [data]);
  const [severity, setSeverity] = useState("");
  const [limit, setLimit] = useState(ISSUES_PAGE);
  const findings = result.findings.filter((finding) => !severity || finding.severity === severity);
  const shown = findings.slice(0, limit);
  // The objective handed to a run is written in the language of the book's texts, not of the interface.
  const tIn = useMemo(() => {
    const fixed = i18n.getFixedT(language);
    return (key: string, options?: Record<string, unknown>) => String(fixed(key, options));
  }, [i18n, language]);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p className="max-w-3xl text-sm text-muted-foreground">{t("network.issues.intro")}</p>
      <div className="flex flex-wrap items-end gap-3">
        <SelectField id={`${id}-severity`} label={t("network.issues.severity")} value={severity} onChange={(value) => { setSeverity(value); setLimit(ISSUES_PAGE); }} className="w-full sm:w-48">
          <option value="">{t("network.issues.all")}</option>
          {(["error", "warning", "info"] as const).map((value) => <option key={value} value={value}>{t(`network.severities.${value}`)}</option>)}
        </SelectField>
        <p role="status" className="text-sm text-muted-foreground">{t("network.issues.count", { shown: findings.length, total: result.total })}</p>
      </div>
      {result.total > result.findings.length && <p className="text-xs text-muted-foreground">{t("network.issues.capped", { number: result.findings.length })}</p>}
      {result.findings.length === 0 && <p className="text-sm">{t("network.issues.none")}</p>}
      {result.findings.length > 0 && findings.length === 0 && <p className="text-sm">{t("network.issues.noneFiltered")}</p>}
      <ul data-network-issues className="flex min-w-0 flex-col gap-2">
        {shown.map((finding, index) => (
          <IssueItem
            key={`${finding.code}|${finding.refs.join(",")}|${index}`}
            finding={finding}
            data={data}
            store={store}
            language={language}
            canEdit={canEdit}
            onStartLoop={onStartLoop ? (intent, message) => onStartLoop(loopTarget(data, finding, intent, message, tIn)) : undefined}
            onWritten={onWritten}
            onReload={onReload}
          />
        ))}
      </ul>
      {findings.length > shown.length && <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setLimit(limit + ISSUES_PAGE)}>{t("network.issues.showMore")}</Button>}
    </div>
  );
}

function IssueItem({ finding, data, store, language, canEdit, onStartLoop, onWritten, onReload }: { finding: GraphCheckFinding; data: NetworkData; store: BookStore | null; language: string; canEdit: boolean; onStartLoop?: (intent: "loop" | "solution", message: string) => void; onWritten: (notice: string) => void; onReload: () => void }) {
  const { t } = useTranslation();
  const id = useId();
  const [marking, setMarking] = useState(false);
  const [reason, setReason] = useState("");
  const [phase, setPhase] = useState<{ kind: "idle" | "saving" | "conflict" } | { kind: "failed"; text: string }>({ kind: "idle" });
  const message = graphCheckText(finding, language);
  const markable = canEdit && Boolean(store) && Boolean(data.threadsFile) && canMarkIntentional(finding);

  const confirm = async () => {
    if (!store || !data.threadsFile) return;
    setPhase({ kind: "saving" });
    const outcome = await markIntentional(store, data.threadsFile, finding, reason);
    if (outcome.kind === "done" || outcome.kind === "unchanged") {
      setMarking(false);
      setPhase({ kind: "idle" });
      onWritten(t("network.issues.marked"));
    } else if (outcome.kind === "conflict") setPhase({ kind: "conflict" });
    else setPhase({ kind: "failed", text: outcome.kind === "refused" ? outcome.problems.join("; ") : outcome.message });
  };

  return (
    <li data-network-issue data-code={finding.code} className="flex min-w-0 flex-col gap-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <SeverityTag severity={finding.severity} />
        {finding.intentional && <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs"><BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />{t("network.issues.intentional")}</span>}
      </div>
      <p className="break-words text-sm" lang={language}>{message}</p>
      {finding.refs.length > 0 && (
        <p className="break-words text-xs text-muted-foreground">
          {t("network.issues.about")}: {finding.refs.slice(0, 4).map((ref) => refLabel(t, data, ref)).join(" · ")}
        </p>
      )}
      {finding.path && <p className="break-all text-xs text-muted-foreground">{t("network.issues.file", { path: finding.path })}</p>}
      <div className="flex flex-wrap gap-2">
        {markable && !marking && <Button type="button" size="sm" variant="outline" onClick={() => setMarking(true)}><BadgeCheck className="h-4 w-4" aria-hidden="true" />{t("network.issues.markIntentional")}</Button>}
        {onStartLoop && (
          <>
            <Button type="button" size="sm" variant="outline" onClick={() => onStartLoop("loop", message)}><Repeat className="h-4 w-4" aria-hidden="true" />{t("network.issues.startLoop")}</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => onStartLoop("solution", message)}><Wand2 className="h-4 w-4" aria-hidden="true" />{t("network.issues.proposeSolution")}</Button>
          </>
        )}
      </div>
      {markable && marking && (
        <form className="flex min-w-0 flex-col gap-2 rounded-md bg-muted p-2" onSubmit={(event) => { event.preventDefault(); void confirm(); }}>
          <Label htmlFor={`${id}-reason`} className="text-xs font-medium">{t("network.issues.reason")}</Label>
          <Textarea id={`${id}-reason`} aria-describedby={`${id}-reason-hint`} value={reason} rows={2} onChange={(event) => setReason(event.target.value)} />
          <p id={`${id}-reason-hint`} className="text-xs text-muted-foreground">{t("network.issues.reasonHint")}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={!reason.trim() || phase.kind === "saving"}>
              {phase.kind === "saving" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {t("network.issues.confirmIntentional")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => { setMarking(false); setPhase({ kind: "idle" }); }}>{t("network.issues.cancel")}</Button>
          </div>
        </form>
      )}
      {phase.kind === "conflict" && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center gap-3">
            {t("network.conflict")}
            <Button type="button" size="sm" variant="outline" onClick={onReload}>{t("network.reload")}</Button>
          </AlertDescription>
        </Alert>
      )}
      {phase.kind === "failed" && <Alert variant="destructive"><AlertDescription>{t("network.writeFailed", { error: phase.text })}</AlertDescription></Alert>}
    </li>
  );
}
