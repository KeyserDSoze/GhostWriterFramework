import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { GitCompareArrows, Loader2, Trash2, CheckCheck, ListChecks, Sparkles, IterationCw } from "lucide-react";
import { BookConflictError, designSnapshotChange, outlineChoiceFolder, parseOutline, serverSupportsDesignFinalDecision, serverSupportsDesignReviewRewrite, serverSupportsSynopsisMerge, type BookFileChange, type OutlineChapterEntry, type OutlineComparison } from "narrarium-engine";
import "@/i18n/synopsisReview";
import { Button } from "@/components/ui/button";
import { FileDiff } from "@/components/diff/DiffView";
import { formatDateTime } from "@/autopilot/format";
import { useAutopilotActions } from "@/autopilot/useAutopilotActions";
import { useAutopilotStore } from "@/autopilot/store";
import { useMoney } from "@/costs/useMoney";
import { useSettingsStore } from "@/store/settingsStore";
import { commitWithJournal } from "@/outline/outlineJournal";
import type { OutlineSource } from "@/outline/outlineSource";
import { synopsisMergeEstimate } from "@/outline/synopsisMergeEstimate";
import {
  applyChoicesChanges,
  applyResultChanges,
  choiceChange,
  defaultVersion,
  discardResultChange,
  keepAllChanges,
  loadReview,
  promptChange,
  readVersions,
  throwAllChanges,
  type ChoiceFile,
  type ReviewRow,
  type ReviewView,
  type VersionView,
} from "@/outline/synopsisReviewModel";
import { SynopsisReviewChapter, type ChoiceOption } from "@/components/outline/studio/SynopsisReviewChapter";
import { SynopsisReviewVersions } from "@/components/outline/studio/SynopsisReviewVersions";
import { ReviewRewriteFields } from "@/components/outline/studio/ReviewRewriteFields";
import { REVIEW_REWRITE_SERVER_VERSION, REWRITE_DEFAULTS, discardReviewVersionChange, reviewEstimate, reviewRequestOf, reviewVersionRows, reviewVersionChangesToUse, type ReviewVersionRow, type RewriteSettings } from "@/outline/reviewRewriteModel";
import type { BookEntry } from "@/types/settings";

/** The personal server from which a run of the design keeps the Synopsis it began from (#131). */
export const RUN_VERSION_SERVER_VERSION = "0.1.31";
/** The personal server from which the prompts of «Before and after» are carried out (#131, Phase 2). */
export const MERGE_SERVER_VERSION = "0.1.32";

export interface SynopsisReviewProps {
  book: BookEntry;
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
  /** The chapters whose prompt the run of the prompts has still to carry out (`AutopilotState.merge`). */
  mergeQueue?: readonly number[];
  /** A design run goes on (also paused): it reviews the design itself, and «One more pass» waits for it to end. */
  designing?: boolean;
}

type Asking = "keepAll" | "throwAll" | "execute" | "useAll" | "pass" | "useReview";
type Outcome =
  | { kind: "kept" | "thrown"; count: number }
  | { kind: "applied" | "prompts" | "used" | "reviewUsed"; list: number[] }
  | { kind: "discarded" | "reviewDiscarded"; number: number }
  | { kind: "notStarted" | "passNotStarted"; message: string }
  | { kind: "passStarted" }
  | { kind: "conflict" | "failed" };

interface Loaded {
  version: VersionView;
  comparison: OutlineComparison;
  files: Array<{ path: string; content: string; hash: string }>;
  choices: Map<number, ChoiceFile>;
  view: ReviewView;
  /** The chapters whose prompt waits for the AI. */
  prompts: number[];
  /** The versions a review that rewrites made of the author's chapters, kept against this version (Phase 3). */
  reviewVersions: ReviewVersionRow[];
  /** The entries of the Synopsis now: what a pass judges. */
  entries: OutlineChapterEntry[];
}

const list = (numbers: readonly number[]) => numbers.join(", ");

/**
 * The Synopsis before and after a run of the design (#131): the version kept when the last run began (or another the author picks) next to the Synopsis now, every chapter
 * that differs with the choice between the two (saved at once in the book, in `outline-review/`), and the actions on all of them: keep everything new, throw it all away,
 * apply the choices. Nothing is written without the author's confirmation, and every action that changes the Synopsis keeps the files as they were in a version first.
 */
export default function SynopsisReview({ book, source, refresh, refreshKey, language, running, designRan, onChanged, mergeQueue = [], designing = false }: SynopsisReviewProps) {
  const { t } = useTranslation();
  const id = useId();
  const money = useMoney();
  const settings = useSettingsStore((current) => current.settings);
  const serverInfo = useAutopilotStore((store) => store.server.info);
  const { run, busy: starting } = useAutopilotActions(book.id);
  const runBlocked = book.autopilotHost === "server" && serverInfo !== null && !serverSupportsSynopsisMerge(serverInfo) ? t("synopsisReview.prompt.serverWithout", { version: MERGE_SERVER_VERSION }) : null;
  const passServerWithout = book.autopilotHost === "server" && serverInfo !== null && !serverSupportsDesignReviewRewrite(serverInfo);
  const passFinalDecisionUnsupported = book.autopilotHost === "server" && serverInfo !== null && !serverSupportsDesignFinalDecision(serverInfo);
  const [passSettings, setPassSettings] = useState<RewriteSettings>({ ...REWRITE_DEFAULTS, rewrite: true });
  const [toUse, setToUse] = useState<readonly ReviewVersionRow[]>([]);
  const [versions, setVersions] = useState<VersionView[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  // The choice being saved shows at once, before the book has it.
  const [saving, setSaving] = useState<{ chapter: number; choice: ChoiceOption } | null>(null);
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
      const [folder, outline] = await Promise.all([source.readFolder ? source.readFolder(outlineChoiceFolder(target.path)) : Promise.resolve([]), parseOutline(read.files)]);
      const reviewVersions = await reviewVersionRows(target.path, folder, target.snapshot.files, read.files);
      setLoaded({ version: target, ...read, reviewVersions, entries: outline.chapters });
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

  const choose = async (row: ReviewRow, choice: ChoiceOption) => {
    if (!source || !loaded) return;
    setSaving({ chapter: row.difference.number, choice });
    setChoiceError(null);
    try {
      const what = choice === "old" ? "keep what was there before the run" : choice === "new" ? "keep what the run made" : "ask the AI with a prompt";
      await source.commit([choiceChange(loaded.version, row, choice, new Date())], `Synopsis: for chapter ${row.difference.number}, ${what}`);
      await compare(loaded.version);
    } catch (error) {
      setChoiceError({ chapter: row.difference.number, kind: error instanceof BookConflictError ? "conflict" : "failed" });
      await compare(loaded.version);
    } finally {
      setSaving(null);
    }
  };

  // The prompt is saved as the author types (`SynopsisReviewPrompt`); the comparison is read again, quietly, so that the choice says it.
  const savePrompt = async (row: ReviewRow, prompt: string) => {
    if (!source || !loaded) return;
    await source.commit([promptChange(loaded.version, row, prompt, new Date())], `Synopsis: the prompt for chapter ${row.difference.number}`);
    await compare(loaded.version);
  };

  const startPrompts = async (chapters: number[]) => {
    if (!loaded || !chapters.length) return true;
    let failure = "";
    const started = await run("start", (runtime, bookId) => runtime.start(bookId, { merge: { version: loaded.version.path, chapters } }), undefined, (error) => {
      failure = error instanceof Error ? error.message : String(error);
      return true;
    });
    if (!started) {
      setOutcome({ kind: "notStarted", message: failure });
      setFocus("outcome");
    }
    return started;
  };

  const runPrompt = async (row: ReviewRow) => {
    setOutcome(null);
    if (await startPrompts([row.difference.number])) {
      setOutcome({ kind: "prompts", list: [row.difference.number] });
      setFocus("outcome");
    }
  };

  /** The files as they are now, kept as a version, ahead of changes that write the Synopsis. */
  const keptFirst = (changes: BookFileChange[], at: string): BookFileChange[] => {
    const kept = loaded ? designSnapshotChange(loaded.files, { at, reason: "restore" }) : null;
    return [...(kept ? [kept] : []), ...changes];
  };

  const useResults = async (rows: readonly ReviewRow[]) => {
    if (!source || !loaded) return;
    setWorking(true);
    const now = new Date();
    try {
      const changes: BookFileChange[] = [];
      const used: number[] = [];
      for (const row of rows) {
        const written = await applyResultChanges(row, now);
        if (!written) continue;
        changes.push(...written);
        used.push(row.difference.number);
      }
      if (used.length) await commitWithJournal(source, keptFirst(changes, now.toISOString()), `Synopsis: chapters ${list(used)} take the AI's version`, { by: "author", ...(language ? { language } : {}), note: `The AI's version of chapters ${list(used)}, chosen by the author` });
      await done({ kind: "used", list: used });
    } catch (error) {
      setAsking(null);
      await fail(error);
    } finally {
      setWorking(false);
    }
  };

  const discardResult = async (row: ReviewRow) => {
    if (!source || !loaded) return;
    const change = discardResultChange(row, new Date());
    if (!change) return;
    try {
      await source.commit([change], `Synopsis: let the AI's version of chapter ${row.difference.number} go`);
      setOutcome({ kind: "discarded", number: row.difference.number });
      await compare(loaded.version);
    } catch (error) {
      await fail(error);
    }
  };

  // «One more pass» (Phase 3): a review of the whole design that writes again what falls short, from this version and the Synopsis now, with the structure checked at the end.
  const effectivePassSettings = passFinalDecisionUnsupported ? { ...passSettings, forceFinalDecision: false } : passSettings;
  const passRequest = loaded ? reviewRequestOf(effectivePassSettings, undefined, loaded.version.path) : null;
  const startPass = async () => {
    if (!passRequest) return;
    let failure = "";
    const started = await run("start", (runtime, bookId) => runtime.start(bookId, { design: { reviewOnly: passRequest } }), undefined, (error) => {
      failure = error instanceof Error ? error.message : String(error);
      return true;
    });
    setAsking(null);
    setOutcome(started ? { kind: "passStarted" } : { kind: "passNotStarted", message: failure });
    setFocus("outcome");
  };

  const takeReviewVersions = async (rows: readonly ReviewVersionRow[]) => {
    if (!source || !loaded) return;
    setWorking(true);
    const now = new Date();
    try {
      const changes: BookFileChange[] = [];
      const used: number[] = [];
      for (const row of rows) {
        const written = reviewVersionChangesToUse(row, now);
        if (!written) continue;
        changes.push(...written);
        used.push(row.number);
      }
      if (used.length) await commitWithJournal(source, keptFirst(changes, now.toISOString()), `Synopsis: chapters ${list(used)} take the review's version`, { by: "author", ...(language ? { language } : {}), note: `The review's version of chapters ${list(used)}, chosen by the author` });
      await done({ kind: "reviewUsed", list: used });
    } catch (error) {
      setAsking(null);
      await fail(error);
    } finally {
      setWorking(false);
    }
  };

  const discardReviewVersion = async (row: ReviewVersionRow) => {
    if (!source || !loaded) return;
    try {
      await source.commit([discardReviewVersionChange(row, new Date())], `Synopsis: let the review's version of chapter ${row.number} go`);
      setOutcome({ kind: "reviewDiscarded", number: row.number });
      await compare(loaded.version);
    } catch (error) {
      await fail(error);
    }
  };

  const askUseReview = (rows: readonly ReviewVersionRow[], button: HTMLButtonElement) => {
    if (rows.length === 1) {
      void takeReviewVersions(rows);
      return;
    }
    setToUse(rows);
    ask("useReview", button);
  };

  const undecided = loaded ? loaded.view.rows.filter((row) => row.state === "undecided" || row.state === "stale").length : 0;
  const toApply = loaded ? loaded.view.rows.filter((row) => row.state === "old").map((row) => row.difference.number) : [];
  const toRun = loaded ? loaded.prompts : [];
  const proposed = loaded ? loaded.view.rows.filter((row) => row.state === "prompt" && row.result === "proposed") : [];
  const throwPreview = useMemo(() => (loaded ? throwAllChanges(loaded.version, loaded.files, new Date()) : null), [loaded]);
  const estimate = useMemo(() => (loaded && toRun.length ? synopsisMergeEstimate(settings, loaded.view.rows.filter((row) => toRun.includes(row.difference.number))) : null), [loaded, toRun, settings]);
  const passEstimate = useMemo(() => {
    if (!loaded || !passRequest || !loaded.entries.length) return null;
    const figures = reviewEstimate(settings, loaded.entries, passRequest);
    return {
      calls: figures.calls.min === figures.calls.max ? String(figures.calls.min) : `${figures.calls.min}–${figures.calls.max}`,
      cost: figures.cost ? `${money.amount(figures.cost.min, figures.cost.currency, { zero: "amount" })}–${money.amount(figures.cost.max, figures.cost.currency, { zero: "amount" })}` : t("synopsisReview.confirm.noPrice"),
    };
  }, [loaded, passRequest?.review?.targetScore, passRequest?.review?.maxRounds, passRequest?.review?.forceFinalDecision, settings, money, t]); // eslint-disable-line react-hooks/exhaustive-deps
  const passBlocked = designing ? "designing" : running ? "running" : passServerWithout ? "server" : null;
  const estimateText = estimate
    ? {
      calls: estimate.calls.min === estimate.calls.max ? String(estimate.calls.min) : `${estimate.calls.min}–${estimate.calls.max}`,
      cost: estimate.cost ? `${money.amount(estimate.cost.min, estimate.cost.currency, { zero: "amount" })}–${money.amount(estimate.cost.max, estimate.cost.currency, { zero: "amount" })}` : t("synopsisReview.confirm.noPrice"),
    }
    : null;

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
      } else if (asking === "useAll") {
        setWorking(false);
        await useResults(proposed);
        return;
      } else if (asking === "useReview") {
        setWorking(false);
        await takeReviewVersions(toUse);
        return;
      } else if (asking === "pass") {
        setWorking(false);
        await startPass();
        return;
      } else {
        // «Execute all the actions»: the chapters to keep as they were come back now, then the prompts that wait are carried out by the AI, in a run of their own.
        const applied = applyChoicesChanges(loaded.version, loaded.comparison, loaded.choices, loaded.files, now);
        if (applied) await commitWithJournal(source, applied.changes, `Synopsis: chapters ${list(applied.restored)} back to the version of ${loaded.version.snapshot.at}`, { by: "author", ...(language ? { language } : {}), note: `Chapters ${list(applied.restored)} back as they were` });
        const prompts = [...toRun];
        const started = prompts.length ? await startPrompts(prompts) : true;
        if (!started) {
          setAsking(null);
          await reload();
          return;
        }
        await done(prompts.length ? { kind: "prompts", list: prompts } : { kind: "applied", list: applied?.restored ?? [] });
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
  const passButton = (
    <Button type="button" size="sm" variant="outline" data-review-pass="" disabled={busy || passBlocked !== null || starting !== null} aria-describedby={passBlocked ? `${id}-pass-blocked` : `${id}-pass-hint`} onClick={(event) => ask("pass", event.currentTarget)}>
      <IterationCw className="h-4 w-4" aria-hidden="true" />{t("synopsisReview.pass.button")}
    </Button>
  );
  const passBlockedText = passBlocked
    ? <p id={`${id}-pass-blocked`} data-review-pass-blocked={passBlocked} className="text-xs text-muted-foreground">{t(`synopsisReview.pass.blocked.${passBlocked}`, { version: REVIEW_REWRITE_SERVER_VERSION })}</p>
    : <p id={`${id}-pass-hint`} className="text-xs text-muted-foreground">{t("synopsisReview.pass.hint")}</p>;
  const confirmPanel = asking && (
    <div role="group" aria-labelledby={`${id}-ask`} data-review-confirm={asking} className="space-y-2 rounded-lg border border-layer p-3">
      <p id={`${id}-ask`} ref={askRef} tabIndex={-1} className="rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {asking === "keepAll" ? t("synopsisReview.confirm.keepAll", { count: undecided })
          : asking === "throwAll" ? t("synopsisReview.confirm.throwAll", { count: throwPreview?.count ?? 0 })
            : asking === "useAll" ? t("synopsisReview.confirm.useAll", { count: proposed.length, list: list(proposed.map((row) => row.difference.number)) })
              : asking === "useReview" ? t("synopsisReview.confirm.useReview", { count: toUse.length, list: list(toUse.map((row) => row.number)) })
                : asking === "pass" ? t("synopsisReview.pass.confirm", { calls: passEstimate?.calls ?? "0", cost: passEstimate?.cost ?? "" })
                  : toApply.length ? t("synopsisReview.confirm.restore", { count: toApply.length, list: list(toApply) }) : t("synopsisReview.confirm.prompts", { count: toRun.length, list: list(toRun), calls: estimateText?.calls ?? "0", cost: estimateText?.cost ?? "" })}
      </p>
      {asking === "pass" && <ReviewRewriteFields value={passSettings} onChange={setPassSettings} toggle={false} disabled={working} serverWithoutFinalDecision={passFinalDecisionUnsupported} />}
      {asking === "pass" && <p className="text-xs text-muted-foreground">{t("synopsisReview.confirm.cap")}</p>}
      {asking === "execute" && toApply.length > 0 && toRun.length > 0 && <p className="text-sm" data-review-confirm-prompts="">{t("synopsisReview.confirm.prompts", { count: toRun.length, list: list(toRun), calls: estimateText?.calls ?? "0", cost: estimateText?.cost ?? "" })}</p>}
      {asking === "execute" && toRun.length > 0 && <p className="text-xs text-muted-foreground">{t("synopsisReview.confirm.cap")}</p>}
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
          {t(asking === "keepAll" ? "synopsisReview.confirm.keepAllButton" : asking === "throwAll" ? "synopsisReview.confirm.throwAllButton" : asking === "useAll" || asking === "useReview" ? "synopsisReview.confirm.useAllButton" : asking === "pass" ? "synopsisReview.pass.confirmButton" : "synopsisReview.confirm.executeButton")}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={working} onClick={() => { setAsking(null); setFocus("return"); }}>{t("synopsisReview.confirm.cancel")}</Button>
      </div>
    </div>
  );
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
        <>
          {total === 0 && !view.files.length ? (
            <>
              <p data-review-same="" className="text-sm">{t("synopsisReview.same")}</p>
              <div className="flex flex-wrap gap-2">{passButton}</div>
              {passBlockedText}
              {confirmPanel}
            </>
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
                <Button type="button" size="sm" data-review-execute="" disabled={busy || running || (toApply.length === 0 && (toRun.length === 0 || runBlocked !== null))} aria-describedby={toApply.length === 0 && toRun.length === 0 && view.counts.decided > 0 ? `${id}-nothing` : undefined} onClick={(event) => ask("execute", event.currentTarget)}>
                  <ListChecks className="h-4 w-4" aria-hidden="true" />{t("synopsisReview.actions.execute")}
                </Button>
                {proposed.length > 0 && (
                  <Button type="button" size="sm" variant="outline" data-review-use-all="" disabled={busy || running} onClick={(event) => ask("useAll", event.currentTarget)}>
                    <Sparkles className="h-4 w-4" aria-hidden="true" />{t("synopsisReview.actions.useAll", { count: proposed.length })}
                  </Button>
                )}
                {passButton}
              </div>
              {toApply.length === 0 && toRun.length === 0 && view.counts.decided > 0 && <p id={`${id}-nothing`} className="text-xs text-muted-foreground">{t("synopsisReview.actions.nothingToExecute")}</p>}
              {passBlockedText}
              {confirmPanel}
              {total > 0 && (
                <ol className="space-y-2" aria-label={t("synopsisReview.title")}>
                  {view.rows.map((row) => (
                    <SynopsisReviewChapter
                      key={row.difference.number}
                      row={row}
                      disabled={busy || running || starting !== null}
                      saving={saving?.chapter === row.difference.number ? saving.choice : null}
                      runBlocked={runBlocked}
                      working={running && mergeQueue.includes(row.difference.number)}
                      onChoose={(chosen, choice) => void choose(chosen, choice)}
                      onSavePrompt={savePrompt}
                      onRunPrompt={(chosen) => void runPrompt(chosen)}
                      onUseResult={(chosen) => void useResults([chosen])}
                      onDiscardResult={(chosen) => void discardResult(chosen)}
                    />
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
          )}
          {loaded && <SynopsisReviewVersions rows={loaded.reviewVersions} disabled={busy || running} onUse={askUseReview} onDiscard={(row) => void discardReviewVersion(row)} />}
        </>
      )}
      {outcome && (
        <p ref={outcomeRef} tabIndex={-1} role="status" data-review-outcome={outcome.kind} className={`rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${outcome.kind === "conflict" || outcome.kind === "failed" || outcome.kind === "notStarted" || outcome.kind === "passNotStarted" ? "text-destructive" : ""}`}>
          {outcome.kind === "applied" || outcome.kind === "prompts" || outcome.kind === "used" || outcome.kind === "reviewUsed" ? t(`synopsisReview.outcome.${outcome.kind}`, { count: outcome.list.length, list: list(outcome.list) })
            : outcome.kind === "kept" || outcome.kind === "thrown" ? t(`synopsisReview.outcome.${outcome.kind}`, { count: outcome.count })
              : outcome.kind === "discarded" || outcome.kind === "reviewDiscarded" ? t(`synopsisReview.outcome.${outcome.kind}`, { number: outcome.number })
                : outcome.kind === "notStarted" || outcome.kind === "passNotStarted" ? t(`synopsisReview.outcome.${outcome.kind}`, { message: outcome.message })
                  : t(`synopsisReview.outcome.${outcome.kind}`)}
        </p>
      )}
    </section>
  );
}
