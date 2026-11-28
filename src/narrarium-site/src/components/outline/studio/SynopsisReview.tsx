import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { GitCompareArrows, Loader2, Trash2, CheckCheck, Undo2 } from "lucide-react";
import { BookConflictError, type OutlineComparison } from "narrarium-engine";
import "@/i18n/synopsisReview";
import { Button } from "@/components/ui/button";
import { FileDiff } from "@/components/diff/DiffView";
import { formatDateTime } from "@/autopilot/format";
import { commitWithJournal } from "@/outline/outlineJournal";
import type { OutlineSource } from "@/outline/outlineSource";
import {
  applyChoicesChanges,
  choiceChange,
  defaultVersion,
  keepAllChanges,
  loadReview,
  readVersions,
  throwAllChanges,
  type ChoiceFile,
  type ReviewRow,
  type ReviewView,
  type VersionView,
} from "@/outline/synopsisReviewModel";
import { SynopsisReviewChapter } from "@/components/outline/studio/SynopsisReviewChapter";

/** The personal server from which a run of the design keeps the Synopsis it began from (#131). */
export const RUN_VERSION_SERVER_VERSION = "0.1.31";

export interface SynopsisReviewProps {
  source: OutlineSource | null;
  refresh: () => Promise<void>;
  refreshKey: string;
  /** The language of the book: the journal of the Synopsis says what was written in it. */
  language?: string;
  /** A run goes on: the Synopsis is not written while it does. */
  running: boolean;
  /** The book had a run of the design: the panel says why there is no version of when it began. */
  designRan: boolean;
  /** Something was written (a choice, the Synopsis, a version): the other parts of the Studio that read them read them again. */
  onChanged?: () => void;
}

type Asking = "keepAll" | "throwAll" | "apply";
type Outcome = { kind: "kept" | "thrown"; count: number } | { kind: "applied"; list: number[] } | { kind: "conflict" | "failed" };

interface Loaded {
  version: VersionView;
  comparison: OutlineComparison;
  files: Array<{ path: string; content: string; hash: string }>;
  choices: Map<number, ChoiceFile>;
  view: ReviewView;
}

const list = (numbers: readonly number[]) => numbers.join(", ");

/**
 * The Synopsis before and after a run of the design (#131): the version kept when the last run began (or another the author picks) next to the Synopsis now, every chapter
 * that differs with the choice between the two (saved at once in the book, in `outline-review/`), and the actions on all of them: keep everything new, throw it all away,
 * apply the choices. Nothing is written without the author's confirmation, and every action that changes the Synopsis keeps the files as they were in a version first.
 */
export default function SynopsisReview({ source, refresh, refreshKey, language, running, designRan, onChanged }: SynopsisReviewProps) {
  const { t } = useTranslation();
  const id = useId();
  const [versions, setVersions] = useState<VersionView[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  // The choice being saved shows at once, before the book has it.
  const [saving, setSaving] = useState<{ chapter: number; choice: "old" | "new" } | null>(null);
  const [choiceError, setChoiceError] = useState<{ chapter: number; kind: "failed" | "conflict" } | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [working, setWorking] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const askRef = useRef<HTMLParagraphElement | null>(null);
  const outcomeRef = useRef<HTMLParagraphElement | null>(null);
  const returnRef = useRef<HTMLButtonElement | null>(null);
  const [focus, setFocus] = useState<"ask" | "outcome" | "return" | null>(null);
  useEffect(() => {
    if (!focus) return;
    ({ ask: askRef, outcome: outcomeRef, return: returnRef })[focus].current?.focus();
    setFocus(null);
  }, [focus]);

  useEffect(() => {
    if (!source?.readFolder) return;
    let live = true;
    readVersions(source).then((read) => { if (live) setVersions(read); }, () => { if (live) setVersions([]); });
    return () => { live = false; };
  }, [source, refreshKey]);

  const version = useMemo(() => {
    if (!versions) return null;
    if (picked) return versions.find((entry) => entry.path === picked) ?? null;
    return defaultVersion(versions);
  }, [versions, picked]);

  const compare = useCallback(async (target: VersionView) => {
    if (!source) return;
    setState("loading");
    try {
      const read = await loadReview(source, target);
      setLoaded({ version: target, ...read });
      setState("idle");
    } catch {
      setState("failed");
    }
  }, [source]);

  useEffect(() => {
    if (version) void compare(version);
    else setLoaded(null);
  }, [version, compare, refreshKey]);

  // What the page shows is read again after a change (the Synopsis), and so is the comparison: a new list of versions compares again.
  const reload = async () => {
    if (!source) return;
    setVersions(await readVersions(source).catch(() => []));
  };

  const done = async (next: Outcome) => {
    setOutcome(next);
    setAsking(null);
    setFocus("outcome");
    await refresh();
    await reload();
    onChanged?.();
  };

  const fail = async (error: unknown) => {
    setOutcome({ kind: error instanceof BookConflictError ? "conflict" : "failed" });
    setFocus("outcome");
    await reload();
  };

  const choose = async (row: ReviewRow, choice: "old" | "new") => {
    if (!source || !loaded) return;
    setSaving({ chapter: row.difference.number, choice });
    setChoiceError(null);
    try {
      await source.commit([choiceChange(loaded.version, row, choice, new Date())], `Synopsis: for chapter ${row.difference.number}, keep ${choice === "old" ? "what was there before the run" : "what the run made"}`);
      await compare(loaded.version);
    } catch (error) {
      setChoiceError({ chapter: row.difference.number, kind: error instanceof BookConflictError ? "conflict" : "failed" });
      await compare(loaded.version);
    } finally {
      setSaving(null);
    }
  };

  const undecided = loaded ? loaded.view.rows.filter((row) => row.state === "undecided" || row.state === "stale").length : 0;
  const toApply = loaded ? loaded.view.rows.filter((row) => row.state === "old").map((row) => row.difference.number) : [];
  const throwPreview = useMemo(() => (loaded ? throwAllChanges(loaded.version, loaded.files, new Date()) : null), [loaded]);

  const confirm = async () => {
    if (!source || !loaded || !asking) return;
    setWorking(true);
    const now = new Date();
    try {
      if (asking === "keepAll") {
        const changes = keepAllChanges(loaded.version, loaded.view.rows, now);
        if (changes.length) await source.commit(changes, `Synopsis: keep everything the run made (${changes.length} chapters)`);
        await done({ kind: "kept", count: changes.length });
      } else if (asking === "throwAll") {
        const thrown = throwAllChanges(loaded.version, loaded.files, now);
        if (thrown) await commitWithJournal(source, thrown.changes, `Synopsis: throw away everything since the version of ${loaded.version.snapshot.at}`, { by: "author", ...(language ? { language } : {}), note: `Back to the version of ${loaded.version.snapshot.at}` });
        await done({ kind: "thrown", count: thrown?.count ?? 0 });
      } else {
        const applied = applyChoicesChanges(loaded.version, loaded.comparison, loaded.choices, loaded.files, now);
        if (applied) await commitWithJournal(source, applied.changes, `Synopsis: chapters ${list(applied.restored)} back to the version of ${loaded.version.snapshot.at}`, { by: "author", ...(language ? { language } : {}), note: `Chapters ${list(applied.restored)} back as they were` });
        await done({ kind: "applied", list: applied?.restored ?? [] });
      }
    } catch (error) {
      setAsking(null);
      await fail(error);
    } finally {
      setWorking(false);
    }
  };

  const ask = (what: Asking, button: HTMLButtonElement) => {
    returnRef.current = button;
    setOutcome(null);
    setAsking(what);
    setFocus("ask");
  };

  if (!source?.readFolder || versions === null || !versions.length) return null;
  const view = loaded?.version.path === version?.path ? loaded?.view : undefined;
  const total = view ? view.rows.length : 0;
  const busy = working || saving !== null;
  return (
    <section aria-labelledby={`${id}-title`} data-synopsis-review="" className="space-y-3 rounded-2xl border border-layer bg-card p-4 shadow-sm sm:p-5">
      <h2 id={`${id}-title`} className="flex items-center gap-2 text-lg font-semibold"><GitCompareArrows className="h-5 w-5 text-primary" aria-hidden="true" />{t("synopsisReview.title")}</h2>
      <p className="max-w-3xl text-sm text-muted-foreground">{t("synopsisReview.intro")}</p>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-version`} className="text-xs font-medium">{t("synopsisReview.versionLabel")}</label>
        <select
          id={`${id}-version`}
          data-review-version=""
          value={version?.path ?? ""}
          disabled={busy}
          className="h-11 w-full max-w-xl rounded-md border border-field bg-background px-2 text-sm sm:h-9"
          onChange={(event) => { setPicked(event.target.value || null); setOutcome(null); setAsking(null); }}
        >
          {!version && <option value="">{t("synopsisReview.chooseVersion")}</option>}
          {versions.map((entry) => <option key={entry.path} value={entry.path}>{`${formatDateTime(entry.snapshot.at)} · ${t(`design.history.reason.${entry.snapshot.reason}`)}`}</option>)}
        </select>
      </div>
      {!version && <p data-review-no-run="" className="max-w-3xl text-sm text-muted-foreground">{designRan ? t("synopsisReview.noRun", { version: RUN_VERSION_SERVER_VERSION }) : t("synopsisReview.chooseVersion")}</p>}
      {version && state === "loading" && !view && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("synopsisReview.loading")}</p>}
      {version && state === "failed" && <p className="text-sm font-medium text-destructive">{t("synopsisReview.failed")}</p>}
      {view && (
        total === 0 && !view.files.length ? (
          <p data-review-same="" className="text-sm">{t("synopsisReview.same")}</p>
        ) : (
          <>
            <p data-review-counts="" className="text-sm font-medium">
              {[
                view.counts.changed ? t("synopsisReview.counts.changed", { count: view.counts.changed }) : null,
                view.counts.added ? t("synopsisReview.counts.added", { count: view.counts.added }) : null,
                view.counts.removed ? t("synopsisReview.counts.removed", { count: view.counts.removed }) : null,
                view.files.length ? t("synopsisReview.counts.files", { count: view.files.length }) : null,
              ].filter(Boolean).join(" · ")}
              {total > 0 && <span className="font-normal text-muted-foreground"> — {t("synopsisReview.counts.decided", { decided: view.counts.decided, total })}</span>}
            </p>
            {view.restored.length > 0 && <p data-review-restored="" className="text-sm text-muted-foreground">{t("synopsisReview.restored", { count: view.restored.length, list: list(view.restored) })}</p>}
            {running && <p className="text-sm text-muted-foreground">{t("synopsisReview.running")}</p>}
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" data-review-keep-all="" disabled={busy || undecided === 0} onClick={(event) => ask("keepAll", event.currentTarget)}><CheckCheck className="h-4 w-4" aria-hidden="true" />{t("synopsisReview.actions.keepAll")}</Button>
              <Button type="button" size="sm" variant="outline" data-review-throw-all="" disabled={busy || running || !throwPreview} onClick={(event) => ask("throwAll", event.currentTarget)}><Trash2 className="h-4 w-4" aria-hidden="true" />{t("synopsisReview.actions.throwAll")}</Button>
              <Button type="button" size="sm" data-review-apply="" disabled={busy || running || toApply.length === 0} aria-describedby={toApply.length === 0 && view.counts.decided > 0 ? `${id}-nothing` : undefined} onClick={(event) => ask("apply", event.currentTarget)}>
                <Undo2 className="h-4 w-4" aria-hidden="true" />{toApply.length ? t("synopsisReview.actions.apply", { count: toApply.length }) : t("synopsisReview.actions.applyNone")}
              </Button>
            </div>
            {toApply.length === 0 && view.counts.decided > 0 && <p id={`${id}-nothing`} className="text-xs text-muted-foreground">{t("synopsisReview.actions.nothingToApply")}</p>}
            {asking && (
              <div role="group" aria-labelledby={`${id}-ask`} data-review-confirm={asking} className="space-y-2 rounded-lg border border-layer p-3">
                <p id={`${id}-ask`} ref={askRef} tabIndex={-1} className="rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {asking === "keepAll" ? t("synopsisReview.confirm.keepAll", { count: undecided })
                    : asking === "throwAll" ? t("synopsisReview.confirm.throwAll", { count: throwPreview?.count ?? 0 })
                      : t("synopsisReview.confirm.apply", { count: toApply.length, list: list(toApply) })}
                </p>
                {asking === "throwAll" && (
                  <>
                    <ul className="max-h-48 space-y-0.5 overflow-y-auto text-xs" data-review-throw-list="">
                      {(throwPreview?.changes ?? []).filter((change) => !change.path.startsWith("history/")).map((change) => <li key={change.path}><code className="break-all">{change.path}</code></li>)}
                    </ul>
                    <p className="text-xs text-muted-foreground">{t("synopsisReview.confirm.throwAllCanon")}</p>
                  </>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" data-review-confirm-button="" variant={asking === "throwAll" ? "destructive" : "default"} disabled={working} onClick={() => void confirm()}>
                    {working && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                    {t(asking === "keepAll" ? "synopsisReview.confirm.keepAllButton" : asking === "throwAll" ? "synopsisReview.confirm.throwAllButton" : "synopsisReview.confirm.applyButton")}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" disabled={working} onClick={() => { setAsking(null); setFocus("return"); }}>{t("synopsisReview.confirm.cancel")}</Button>
                </div>
              </div>
            )}
            {total > 0 && (
              <ol className="space-y-2" aria-label={t("synopsisReview.title")}>
                {view.rows.map((row) => (
                  <SynopsisReviewChapter key={row.difference.number} row={row} disabled={busy} saving={saving?.chapter === row.difference.number ? saving.choice : null} onChoose={(chosen, choice) => void choose(chosen, choice)} />
                ))}
              </ol>
            )}
            {choiceError && <p role="alert" className="text-sm font-medium text-destructive">{t(`synopsisReview.choice.${choiceError.kind}`)}</p>}
            {view.files.length > 0 && (
              <div className="space-y-2" data-review-files="">
                <h3 className="text-sm font-semibold">{t("synopsisReview.files.title")}</h3>
                <p className="text-xs text-muted-foreground">{t("synopsisReview.files.intro")}</p>
                <ul className="space-y-1.5">
                  {view.files.map((file) => (
                    <li key={file.path} data-review-file={file.kind}>
                      <details className="rounded-lg border border-layer">
                        <summary className="flex min-h-9 cursor-pointer flex-wrap items-center gap-2 rounded-lg px-3 py-1.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                          <span className="font-semibold">{t(`synopsisReview.files.kind.${file.kind}`)}</span><code className="break-all">{file.path}</code>
                        </summary>
                        <FileDiff previous={file.before ?? ""} next={file.after ?? ""} className="m-2 max-h-80" />
                      </details>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )
      )}
      {outcome && (
        <p ref={outcomeRef} tabIndex={-1} role="status" data-review-outcome={outcome.kind} className={`rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${outcome.kind === "conflict" || outcome.kind === "failed" ? "text-destructive" : ""}`}>
          {outcome.kind === "applied" ? t("synopsisReview.outcome.applied", { count: outcome.list.length, list: list(outcome.list) })
            : outcome.kind === "kept" || outcome.kind === "thrown" ? t(`synopsisReview.outcome.${outcome.kind}`, { count: outcome.count })
              : t(`synopsisReview.outcome.${outcome.kind}`)}
        </p>
      )}
    </section>
  );
}
