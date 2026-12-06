import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Gavel, Lightbulb, Loader2, RefreshCw } from "lucide-react";
import type { EditorialRunState, PendingVersionOperation, VersionComparisonRecord, VersionMergeResult, VersionMergeStep, VersionRef } from "narrarium-engine";
import "@/i18n/versionActions";
import { Button } from "@/components/ui/button";
import { VersionActionBar, type VersionActionId, type VersionMergeAsk } from "@/components/compare/VersionActionBar";
import { VersionPendingOperations, VersionProvenancePanel, VersionReadersPanel } from "@/components/compare/VersionInsights";
import { SideBySide } from "@/components/compare/VersionColumns";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { formatDateTime } from "@/autopilot/format";
import { defaultPair, latestComparison, loadBrainstormCompare, type BrainstormAlternative, type BrainstormCompareView } from "@/compare/brainstormCompareModel";
import { adoptBrainstormAlternative, askDirectorAboutVersions, continueOperation, runVersionMerge, runVersionReaders, runVersionRegeneration, setAsideBrainstormAlternative, type VersionActionsHost } from "@/compare/versionActions";
import { useSettingsStore } from "@/store/settingsStore";
import { triggerOfficialRepositoryCheckpoint } from "@/store/repositorySyncStore";
import type { BookEntry } from "@/types/settings";

export interface BrainstormVersionsCompareProps {
  book: BookEntry;
  branch: string;
  /** The Brainstorming run whose alternatives are compared. */
  state: EditorialRunState;
}

type Outcome = { kind: string; text: string; failed: boolean };
type DirectorState =
  | { status: "asking" }
  | { status: "ready"; choice: "a" | "b" | "needs_author"; rationale: string }
  | { status: "failed"; message: string };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function AlternativeBody({ alternative }: { alternative: BrainstormAlternative }) {
  const { t } = useTranslation();
  return (
    <div data-brainstorm-alternative={alternative.key} className="min-w-0 space-y-2">
      {alternative.title && <p className="break-words text-sm font-semibold">{alternative.title}</p>}
      {alternative.summary && (
        <div>
          <p className="text-xs font-semibold text-muted-foreground">{t("versionActions.brainstorm.summary")}</p>
          <p className="whitespace-pre-wrap break-words text-sm">{alternative.summary}</p>
        </div>
      )}
      {alternative.proposals.length > 0 ? (
        <div>
          <p className="text-xs font-semibold text-muted-foreground">{t("versionActions.brainstorm.proposals")}</p>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {alternative.proposals.map((proposal, index) => (
              <li key={`${index}-${proposal.change}`} className="break-words">
                {proposal.target && <span className="font-medium">{proposal.target}: </span>}
                {proposal.change}
                {proposal.why && <span className="block text-xs text-muted-foreground">{t("versionActions.brainstorm.why", { why: proposal.why })}</span>}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-sm italic text-muted-foreground">{t("versionActions.brainstorm.empty")}</p>
      )}
      {alternative.adopted && <p data-brainstorm-adopted="" className="break-words text-xs font-medium">{t("versionActions.brainstorm.adoptedOn", { date: formatDateTime(alternative.adopted.at), count: alternative.adopted.ideas.length })}</p>}
    </div>
  );
}

/**
 * The alternatives of a Brainstorming run in the universal comparison (B28), where the run is shown: two of them side by side (the run's versions and the
 * proposals made from them here), and the shared bar — the readers (blind), the Director (a real call with the author's instructions; its choice kept, and
 * adopted only with the author's click), «Regenerate with a prompt» and «Merge with a prompt» (each a proposal of its own, with its parents), «Adopt B»
 * (its proposals become accepted ideas of the book's memory: a run never writes the Synopsis or the prose) and «Set B aside» (a proposal made here; it
 * stays, readable). The operations that stopped half-way are listed with «Continue». Every value shown is what the engine wrote.
 */
export default function BrainstormVersionsCompare({ book, branch, state }: BrainstormVersionsCompareProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const pickId = useId();
  const settings = useSettingsStore((current) => current.settings);
  const store = useMemo(() => createBrowserBookStore(book, branch), [book, branch]);
  const [view, setView] = useState<BrainstormCompareView | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [loadError, setLoadError] = useState("");
  const [aKey, setAKey] = useState<string | null>(null);
  const [bKey, setBKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<VersionActionId | "continue" | "adopt" | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [director, setDirector] = useState<DirectorState | null>(null);
  const sequence = useRef(0);
  const outcomeRef = useRef<HTMLParagraphElement | null>(null);
  const run = state.config.runId;

  const load = useCallback(async () => {
    const mine = ++sequence.current;
    try {
      const next = await loadBrainstormCompare(store, state, new Date());
      if (mine !== sequence.current) return;
      const keys = new Set(next.alternatives.map((alternative) => alternative.key));
      const pair = defaultPair(next);
      setAKey((previous) => (previous && keys.has(previous) ? previous : pair.a));
      setBKey((previous) => (previous && keys.has(previous) ? previous : pair.b));
      setView(next);
      setStatus("ready");
    } catch (error) {
      if (mine !== sequence.current) return;
      setLoadError(messageOf(error));
      setStatus("failed");
    }
  }, [store, state]);

  useEffect(() => {
    void load();
  }, [load]);

  // A reading that ends after the panel is gone changes nothing (it would only set the state of a panel that is not there).
  useEffect(() => () => { sequence.current += 1; }, []);
  useEffect(() => {
    if (outcome) outcomeRef.current?.focus();
  }, [outcome]);

  const host = useMemo<VersionActionsHost>(() => ({ book, branch, store, language: view?.language ?? "" }), [book, branch, store, view?.language]);
  const alternatives = view?.alternatives ?? [];
  const a = alternatives.find((alternative) => alternative.key === aKey) ?? null;
  const b = alternatives.find((alternative) => alternative.key === bKey) ?? null;
  const unit = view?.unit ?? { level: "brainstorming" as const, run };
  const readers = view && a && b ? latestComparison(view, a.ref, b.ref, "readers") : null;

  const optionLabel = (alternative: BrainstormAlternative) => {
    const base = alternative.kind === "run" && alternative.ref.kind === "run"
      ? t("versionActions.brainstorm.option.run", { round: alternative.round ?? 0, id: alternative.ref.candidate })
      : t(alternative.origin === "regenerate" ? "versionActions.brainstorm.option.regenerate" : "versionActions.brainstorm.option.merge", { date: formatDateTime(alternative.createdAt) });
    const label = alternative.proposed ? t("versionActions.brainstorm.option.proposed", { label: base }) : base;
    if (alternative.adopted || alternative.status === "adopted") return t("versionActions.brainstorm.option.adopted", { label });
    if (alternative.status === "discarded") return t("versionActions.brainstorm.option.aside", { label });
    if (alternative.status === "superseded") return t("versionActions.brainstorm.option.replaced", { label });
    return label;
  };

  const choose = (side: "a" | "b", key: string) => {
    if (side === "a") setAKey(key);
    else setBKey(key);
    setDirector(null);
    setOutcome(null);
  };

  /** One action at a time; what the panel says after it is what the book says after it (read again first). */
  const act = async (action: VersionActionId | "continue" | "adopt", work: () => Promise<Outcome | null>) => {
    if (busy) return;
    setBusy(action);
    setOutcome(null);
    let next: Outcome | null;
    try {
      next = await work();
    } catch (error) {
      next = { kind: "failed", text: t("versionActions.brainstorm.outcome.failed", { message: messageOf(error) }), failed: true };
    }
    await load();
    setBusy(null);
    setWorking(null);
    setProgress(null);
    if (next) {
      setOutcome(next);
      if ((action === "adopt" || action === "keep") && !next.failed) await triggerOfficialRepositoryCheckpoint();
    }
  };
  const stepText = (event: { step: VersionMergeStep["step"]; part?: string }) => (event.step === "materialize" && event.part ? t("versionActions.progress.materializePart", { part: event.part }) : t(`versionActions.progress.${event.step}`));
  const onStep = (event: { step: VersionMergeStep["step"]; part?: string; status: string }) => {
    if (event.status === "started") setProgress(stepText(event));
  };
  const onReader = (event: { index: number; total: number; status: string }) => {
    if (event.status === "started") setProgress(t("versionActions.progress.readers", { index: event.index + 1, total: event.total }));
  };
  const mergeOutcome = (result: VersionMergeResult): Outcome => {
    if (result.candidate) setBKey(`candidate:${result.candidate.id}`);
    switch (result.status) {
      case "completed":
        return { kind: "merged", text: t("versionActions.outcome.merged"), failed: false };
      case "incomplete":
        return { kind: "mergedIncomplete", text: t("versionActions.outcome.mergedIncomplete", { problems: result.problems.join(" ") }), failed: true };
      case "needs_author":
        return { kind: "needsAuthor", text: t("versionActions.outcome.needsAuthor", { reasons: result.problems.join(" ") }), failed: true };
      case "stale":
        return { kind: "mergeStale", text: t("versionActions.outcome.mergeStale"), failed: true };
      default:
        return { kind: "mergeFailed", text: t("versionActions.outcome.mergeFailed", { message: result.error ?? "" }), failed: true };
    }
  };
  const readersOutcome = (record: VersionComparisonRecord): Outcome => {
    if (record.status === "stale") return { kind: "readersStale", text: t("versionActions.outcome.readersStale"), failed: true };
    if (record.status === "failed") return { kind: "readersFailed", text: t("versionActions.outcome.readersFailed", { message: record.judgements.map((judgement) => judgement.error).filter(Boolean).join(" ") }), failed: true };
    return { kind: "readers", text: t("versionActions.outcome.readers"), failed: false };
  };
  const adoptOutcome = (adopted: { changed: boolean; ideas: unknown[] }): Outcome => (adopted.changed ? { kind: "adopted", text: t("versionActions.brainstorm.outcome.adopted", { count: adopted.ideas.length }), failed: false } : { kind: "adoptedAgain", text: t("versionActions.brainstorm.outcome.adoptedAgain"), failed: false });

  const merge = (ask: VersionMergeAsk) => void act("merge", async () => {
    if (!a || !b) return null;
    return mergeOutcome(await runVersionMerge(host, { unit, a: a.ref, b: b.ref, prompt: ask.prompt, mode: ask.mode, brainstormer: ask.brainstormer, by: "author" }, onStep));
  });
  const regenerate = (prompt: string) => void act("regenerate", async () => {
    if (!b) return null;
    setProgress(t("versionActions.progress.regenerate"));
    const result = await runVersionRegeneration(host, { unit, candidate: b.ref, prompt, by: "author" });
    if (result.candidate) setBKey(`candidate:${result.candidate.id}`);
    return result.status === "completed" || result.status === "stale" ? { kind: "regenerated", text: t("versionActions.outcome.regenerated"), failed: false } : { kind: "regenerateFailed", text: t("versionActions.outcome.regenerateFailed", { message: result.error ?? result.problems.join(" ") }), failed: true };
  });
  const askReaders = () => void act("readers", async () => {
    if (!a || !b) return null;
    return readersOutcome(await runVersionReaders(host, { unit, a: a.ref, b: b.ref, by: "author" }, onReader));
  });
  const askDirector = () => void act("director", async () => {
    if (!a || !b) return null;
    setDirector({ status: "asking" });
    try {
      const { answer, record } = await askDirectorAboutVersions(host, { settings, unit, a: a.ref, b: b.ref, label: "compare:director-choice:brainstorming" });
      if (answer.status !== "ready") setDirector({ status: "failed", message: answer.message });
      else setDirector({ status: "ready", choice: record?.director?.choice ?? (answer.choice.choice === "current" ? "a" : answer.choice.choice === "draft" ? "b" : "needs_author"), rationale: answer.choice.rationale });
    } catch (error) {
      setDirector({ status: "failed", message: messageOf(error) });
    }
    return null;
  });
  const adopt = (ref: VersionRef, reason?: string) => void act("adopt", async () => adoptOutcome(await adoptBrainstormAlternative(host, { unit, ref, ...(reason ? { reason } : {}) })));
  const setAside = () => void act("keep", async () => {
    if (!b || b.ref.kind !== "candidate") return null;
    await setAsideBrainstormAlternative(host, { unit, id: b.ref.id });
    return { kind: "setAside", text: t("versionActions.brainstorm.outcome.setAside"), failed: false };
  });
  const continueOne = (operation: PendingVersionOperation) => {
    setWorking(operation.id);
    void act("continue", async () => {
      const continued = await continueOperation(host, operation, { onStep, onReader, onPart: () => setProgress(t("versionActions.progress.regenerate")) });
      if (continued.kind === "merge") return mergeOutcome(continued.result);
      if (continued.kind === "comparison") return readersOutcome(continued.record);
      const result = continued.result;
      if (result.candidate) setBKey(`candidate:${result.candidate.id}`);
      return result.status === "completed" || result.status === "stale" ? { kind: "regenerated", text: t("versionActions.outcome.regenerated"), failed: false } : { kind: "regenerateFailed", text: t("versionActions.outcome.regenerateFailed", { message: result.error ?? result.problems.join(" ") }), failed: true };
    });
  };

  const pairReason = !a || !b || a.key === b.key ? t("versionActions.brainstorm.reason.pair") : null;
  const actions = {
    keep: { disabled: !b ? pairReason : b.kind === "run" ? t("versionActions.brainstorm.reason.runStays") : b.status === "discarded" ? t("versionActions.brainstorm.reason.aside") : null },
    use: { disabled: !b ? pairReason : b.adopted || b.status === "adopted" ? t("versionActions.brainstorm.reason.adopted") : null },
    director: { disabled: pairReason },
    readers: { disabled: pairReason },
    regenerate: { disabled: b ? null : pairReason },
    merge: { disabled: pairReason },
  };
  const chosen = director?.status === "ready" && director.choice !== "needs_author" ? (director.choice === "a" ? a : b) : null;

  return (
    <section data-brainstorm-compare={run} aria-labelledby={headingId} className="min-w-0 space-y-3 rounded-lg border border-layer bg-background/60 p-3">
      <h4 id={headingId} className="flex items-center gap-2 text-sm font-semibold"><Lightbulb className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />{t("versionActions.brainstorm.title")}</h4>
      <p className="text-xs text-muted-foreground">{t("versionActions.brainstorm.intro")}</p>
      {status === "loading" && !view && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("versionActions.brainstorm.loading")}</p>}
      {status === "failed" && (
        <div role="alert" className="space-y-2">
          <p className="break-words text-sm font-medium text-destructive">{t("versionActions.brainstorm.failed", { message: loadError })}</p>
          <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal text-left" onClick={() => void load()}><RefreshCw aria-hidden="true" />{t("compare.reload")}</Button>
        </div>
      )}
      {view && view.problems.length > 0 && (
        <ul className="space-y-0.5 text-xs text-muted-foreground" data-brainstorm-problems="">
          {view.problems.map((problem) => <li key={problem} className="break-words">{problem}</li>)}
        </ul>
      )}
      {view && alternatives.length === 0 && <p className="text-sm text-muted-foreground">{t("versionActions.brainstorm.none")}</p>}
      {view && alternatives.length === 1 && <p className="text-sm text-muted-foreground">{t("versionActions.brainstorm.one")}</p>}
      {view && alternatives.length > 0 && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            {(["a", "b"] as const).map((side) => (
              <div key={side} className="min-w-0 space-y-1">
                <label htmlFor={`${pickId}-${side}`} className="text-xs font-semibold">{t(side === "a" ? "versionActions.brainstorm.pickA" : "versionActions.brainstorm.pickB")}</label>
                <select
                  id={`${pickId}-${side}`}
                  data-brainstorm-pick={side}
                  value={(side === "a" ? aKey : bKey) ?? ""}
                  disabled={busy !== null}
                  onChange={(event) => choose(side, event.target.value)}
                  className="flex min-h-10 w-full rounded-md border border-field bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {alternatives.map((alternative) => <option key={alternative.key} value={alternative.key}>{optionLabel(alternative)}</option>)}
                </select>
              </div>
            ))}
          </div>

          {a && b && (
            <SideBySide
              kind="draft"
              left={{ version: "a", label: `A · ${optionLabel(a)}`, children: <AlternativeBody alternative={a} /> }}
              right={{ version: "b", label: `B · ${optionLabel(b)}`, children: <AlternativeBody alternative={b} /> }}
            />
          )}
          {b?.provenance && <VersionProvenancePanel provenance={b.provenance} />}

          <VersionActionBar
            label={t("versionActions.brainstorm.bar")}
            level="brainstorming"
            labels={{ keep: t("versionActions.brainstorm.setAside"), use: t("versionActions.brainstorm.adopt") }}
            actions={actions}
            busy={busy === "adopt" ? "use" : busy === "continue" ? null : busy}
            disabled={busy !== null}
            mergeWith={a ? [{ ref: a.ref, label: `A · ${optionLabel(a)}` }] : []}
            brainstormer
            onKeep={setAside}
            onUse={() => b && adopt(b.ref)}
            onDirector={askDirector}
            onReaders={askReaders}
            onRegenerate={regenerate}
            onMerge={merge}
          />
          {progress && <p role="status" data-version-progress="" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />{progress}</p>}

          {director && (
            <div data-brainstorm-director={director.status} role={director.status === "asking" ? "status" : "group"} aria-label={t("versionActions.brainstorm.director.title")} className="min-w-0 space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
              <p className="flex items-center gap-2 text-sm font-semibold"><Gavel className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />{t("versionActions.brainstorm.director.title")}</p>
              {director.status === "asking" && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("versionActions.progress.instruct")}</p>}
              {director.status === "failed" && <p className="break-words text-sm text-destructive">{t("versionActions.brainstorm.director.failed", { message: director.message })}</p>}
              {director.status === "ready" && (
                <>
                  <p data-director-choice={director.choice} className="break-words text-sm">
                    {director.choice === "needs_author" ? t("versionActions.brainstorm.director.needsAuthor", { rationale: director.rationale }) : t("versionActions.brainstorm.director.chose", { version: director.choice.toUpperCase(), rationale: director.rationale })}
                  </p>
                  {chosen && (
                    <Button type="button" size="sm" className="h-auto min-h-10 w-full justify-start whitespace-normal text-left sm:min-h-9 sm:w-auto" disabled={busy !== null || Boolean(chosen.adopted) || chosen.status === "adopted"} onClick={() => adopt(chosen.ref, director.rationale)}>
                      {t("versionActions.brainstorm.director.adopt")}
                    </Button>
                  )}
                </>
              )}
            </div>
          )}

          {outcome && <p ref={outcomeRef} tabIndex={-1} role="status" data-brainstorm-outcome={outcome.kind} className={`break-words rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${outcome.failed ? "text-destructive" : ""}`}>{outcome.text}</p>}
          {readers && <VersionReadersPanel record={readers} />}
        </>
      )}
      {view && <VersionPendingOperations operations={view.pending} busy={busy !== null} working={working} onContinue={continueOne} />}
    </section>
  );
}

export { BrainstormVersionsCompare };
