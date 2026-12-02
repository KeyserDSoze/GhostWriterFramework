import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Archive, CheckCheck, CheckCircle2, ChevronRight, CircleAlert, FileDiff, Hourglass, Inbox, Loader2, OctagonX, RefreshCw, RotateCcw, ShieldCheck, Undo2, type LucideIcon } from "lucide-react";
import type { ChangeSetItem, ChangeSetStatus, EditorialChangeSet } from "narrarium-engine";
import "@/i18n/memory";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { LocalWorkingCopyMissingError } from "@/autopilot/browserStore";
import { cn } from "@/lib/utils";
import { formatLocalDateTime } from "@/lib/formatDateTime";
import { changesOnlyThisBook, checkChangeSetUndo, loadChangeSetHistory, undoBookChangeSet, type ChangeSetEntry } from "@/memory/changeSets";
import type { MemoryWriteError } from "@/memory/memoryData";
import type { BookEntry } from "@/types/settings";

export interface ChangeSetsPanelProps {
  book: BookEntry;
  branch: string;
  /** Changes when the book is read again: the ChangeSets are read again too. */
  refreshKey?: string;
  /** The language of the book; the engine explains a refusal in the language of the interface. */
  language?: string;
  /** Opens the editorial run a ChangeSet came from. */
  onOpenRun?: (runId: string) => void;
}

const ICONS: Record<ChangeSetStatus, LucideIcon> = {
  proposed: Inbox,
  validated: ShieldCheck,
  approved: CheckCircle2,
  applying: Hourglass,
  applied: CheckCheck,
  partially_applied: CircleAlert,
  failed: OctagonX,
  undone: Undo2,
  superseded: Archive,
};

const TONES: Partial<Record<ChangeSetStatus, string>> = {
  applied: "border-emerald-600/40 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200",
  partially_applied: "border-amber-600/50 bg-amber-500/10 text-amber-900 dark:text-amber-200",
  applying: "border-amber-600/50 bg-amber-500/10 text-amber-900 dark:text-amber-200",
  failed: "border-destructive/50 bg-destructive/10 text-destructive",
};

/** Files a ChangeSet lists open; a longer list starts closed. */
const OPEN_FILES = 12;

type Note =
  | { kind: "conflict"; paths: string[] }
  | { kind: "archive-missing" }
  | { kind: "refused"; detail: string }
  | { kind: "failed"; detail: string }
  | { kind: "error"; error: MemoryWriteError };

type Step = { id: string; kind: "checking" | "ask" | "undoing" } | null;

function operation(item: ChangeSetItem): "create" | "update" | "delete" {
  if (item.after === null) return "delete";
  return item.before_hash === null ? "create" : "update";
}

/**
 * The ChangeSets applied to the book, newest first: what each changed (its files, of what kind, created, changed or deleted), where it came from (the
 * run and round), why, when and by whom. «Undo» asks first whether every file is still what it wrote (a file changed since is never overwritten, and
 * the panel says which), then asks the author to confirm, then lets the engine restore the files in one commit.
 */
export function ChangeSetsPanel({ book, branch, refreshKey = "", language, onOpenRun }: ChangeSetsPanelProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const uiLanguage = i18n.resolvedLanguage ?? i18n.language ?? language ?? "en";
  const date = (iso: string | undefined) => (iso ? formatLocalDateTime(iso, uiLanguage) : "");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const bookRef = useRef(book);
  bookRef.current = book;

  const [entries, setEntries] = useState<ChangeSetEntry[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState<Step>(null);
  const [notes, setNotes] = useState<Record<string, Note>>({});
  const [undone, setUndone] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ id: string; target: "ask" | "undo" | "note" } | "outcome" | null>(null);
  const outcomeRef = useRef<HTMLParagraphElement | null>(null);
  const refs = useRef(new Map<string, HTMLElement>());

  const sequence = useRef(0);
  const load = useCallback(async () => {
    const reading = ++sequence.current;
    setLoading(true);
    try {
      const next = await loadChangeSetHistory(bookRef.current, branch);
      if (!alive.current || reading !== sequence.current) return;
      setEntries(next);
      setLoadError(null);
    } catch (error) {
      if (!alive.current || reading !== sequence.current) return;
      setLoadError(error instanceof LocalWorkingCopyMissingError ? t("editorialMemory.changeSets.workingCopy") : t("editorialMemory.changeSets.loadFailed", { detail: error instanceof Error ? error.message : String(error) }));
    } finally {
      if (alive.current && reading === sequence.current) setLoading(false);
    }
  }, [book.id, branch, t]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void load(); }, [load, refreshKey]);

  useEffect(() => {
    if (!focus) return;
    if (focus === "outcome") outcomeRef.current?.focus();
    else refs.current.get(`${focus.id}:${focus.target}`)?.focus();
    setFocus(null);
  }, [focus, entries, notes, step]);

  const remember = (key: string) => (element: HTMLElement | null) => {
    if (element) refs.current.set(key, element);
    else refs.current.delete(key);
  };

  const titleOf = (cs: EditorialChangeSet) => cs.title.trim() || t("editorialMemory.changeSets.untitled", { id: cs.id });

  const note = (csId: string, value: Note | null) => setNotes((now) => {
    const next = { ...now };
    if (value) next[csId] = value;
    else delete next[csId];
    return next;
  });

  const startUndo = async (cs: EditorialChangeSet) => {
    setUndone(null);
    note(cs.id, null);
    setStep({ id: cs.id, kind: "checking" });
    const check = await checkChangeSetUndo(book, branch, cs);
    if (!alive.current) return;
    if (check.kind === "ready") {
      setStep({ id: cs.id, kind: "ask" });
      setFocus({ id: cs.id, target: "ask" });
      return;
    }
    setStep(null);
    note(cs.id, check.kind === "conflict" ? { kind: "conflict", paths: check.paths } : check.kind === "archive-missing" ? { kind: "archive-missing" } : { kind: "error", error: check.error });
    setFocus({ id: cs.id, target: "note" });
  };

  const confirmUndo = async (cs: EditorialChangeSet) => {
    setStep({ id: cs.id, kind: "undoing" });
    const result = await undoBookChangeSet(book, branch, cs, uiLanguage);
    if (!alive.current) return;
    setStep(null);
    if (result.kind === "undone") {
      setUndone(titleOf(cs));
      setFocus("outcome");
      await load();
      return;
    }
    note(cs.id, result.kind === "conflict" ? { kind: "conflict", paths: result.paths } : result.kind === "refused" ? { kind: "refused", detail: result.detail } : result.kind === "failed" ? { kind: "failed", detail: result.detail } : { kind: "error", error: result.error });
    setFocus({ id: cs.id, target: "note" });
  };

  const noteText = (value: Note): string => {
    switch (value.kind) {
      case "conflict":
        return value.paths.length ? t("editorialMemory.changeSets.conflict", { paths: value.paths.join(", ") }) : t("editorialMemory.changeSets.changedMeanwhile");
      case "archive-missing":
        return t("editorialMemory.changeSets.archiveMissing");
      case "refused":
        return t("editorialMemory.changeSets.refused", { detail: value.detail });
      case "failed":
        return t("editorialMemory.changeSets.failed", { detail: value.detail });
      case "error":
        return value.error.kind === "conflict"
          ? t("editorialMemory.changeSets.changedMeanwhile")
          : value.error.kind === "working-copy"
            ? t("editorialMemory.changeSets.workingCopy")
            : t("editorialMemory.changeSets.failed", { detail: value.error.detail });
    }
  };

  const busy = step !== null && step.kind !== "ask";

  return (
    <section aria-labelledby={`${id}-title`} data-changesets="" className="space-y-3 rounded-2xl border border-layer bg-card p-4 shadow-sm sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h2 id={`${id}-title`} className="flex items-center gap-2 text-lg font-semibold"><FileDiff className="h-5 w-5 text-primary" aria-hidden="true" />{t("editorialMemory.changeSets.title")}</h2>
          <p className="max-w-3xl text-sm text-muted-foreground">{t("editorialMemory.changeSets.intro")}</p>
        </div>
        <Button type="button" size="sm" variant="outline" className="sm:shrink-0" disabled={loading} onClick={() => { setUndone(null); void load(); }}>
          {loading && entries ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}{t("editorialMemory.changeSets.refresh")}
        </Button>
      </div>

      <p ref={outcomeRef} tabIndex={-1} role="status" data-changesets-outcome="" className={cn("rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", undone ? "text-sm font-medium" : "sr-only")}>
        {undone ? t("editorialMemory.changeSets.undone", { title: undone }) : ""}
      </p>

      {loadError && (
        <Alert variant="destructive">
          <AlertDescription className="space-y-2">
            <p>{loadError}</p>
            <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => void load()}>{t("editorialMemory.changeSets.retry")}</Button>
          </AlertDescription>
        </Alert>
      )}

      {entries === null ? (
        loadError ? null : <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("editorialMemory.changeSets.loading")}</p>
      ) : !entries.length ? (
        <p className="max-w-3xl text-sm text-muted-foreground">{t("editorialMemory.changeSets.empty")}</p>
      ) : (
        <ol aria-label={t("editorialMemory.changeSets.list")} className="space-y-2">
          {entries.map((entry) => {
            const cs = entry.changeset;
            if (!cs) {
              return (
                <li key={entry.path} data-changeset-problem="" className="space-y-1 rounded-xl border border-destructive/40 bg-background/60 p-3 text-sm">
                  <p className="font-medium"><code className="break-all">{entry.path}</code></p>
                  <p className="break-words text-destructive">{t("editorialMemory.changeSets.unreadable", { path: entry.path, detail: entry.problems.join("; ") })}</p>
                </li>
              );
            }
            const title = titleOf(cs);
            const titleId = `${id}-${cs.id}`;
            const Icon = ICONS[cs.status] ?? Inbox;
            const applier = [...cs.approvals].reverse().find((approval) => approval.scope === "apply")?.by;
            const local = changesOnlyThisBook(cs);
            const current = step?.id === cs.id ? step.kind : null;
            const problem = notes[cs.id];
            return (
              <li key={cs.id} data-changeset={cs.id} data-changeset-status={cs.status} aria-labelledby={titleId} className="space-y-2 rounded-xl border border-layer bg-background/60 p-3 text-sm">
                <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between">
                  <h3 id={titleId} className="min-w-0 break-words font-medium">{title}</h3>
                  <span className={cn("inline-flex w-fit items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold", TONES[cs.status] ?? "border-layer bg-muted text-foreground")}>
                    <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{t(`editorialMemory.changeSets.status.${cs.status}`)}</span>
                  </span>
                </div>
                {cs.reason && <p className="break-words">{t("editorialMemory.changeSets.reason", { reason: cs.reason })}</p>}
                <div className="space-y-1 text-xs text-muted-foreground">
                  {cs.source?.runId && (
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 break-words">
                      <span>
                        {cs.source.round ? t("editorialMemory.changeSets.source.runRound", { run: cs.source.runId, round: cs.source.round }) : t("editorialMemory.changeSets.source.run", { run: cs.source.runId })}
                        {cs.source.candidate ? ` · ${t("editorialMemory.changeSets.source.candidate", { candidate: cs.source.candidate })}` : ""}
                      </span>
                      {onOpenRun && (
                        <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" aria-label={t("editorialMemory.changeSets.openRunNamed", { title })} onClick={() => onOpenRun(cs.source!.runId!)}>
                          {t("editorialMemory.changeSets.openRun")}<ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      )}
                    </p>
                  )}
                  <p>
                    {[
                      cs.applied ? (applier ? t("editorialMemory.changeSets.appliedBy", { date: date(cs.applied.at), who: t(`editorialMemory.changeSets.by.${applier}`) }) : t("editorialMemory.changeSets.applied", { date: date(cs.applied.at) })) : "",
                      cs.undone ? t("editorialMemory.changeSets.undoneAt", { date: date(cs.undone.at) }) : "",
                    ].filter(Boolean).join(" · ")}
                  </p>
                  {entry.problems.length > 0 && <p className="text-amber-800 dark:text-amber-300">{t("editorialMemory.changeSets.problems", { detail: entry.problems.join("; ") })}</p>}
                  {!local && <p>{t("editorialMemory.changeSets.otherRepos")}</p>}
                </div>
                <details open={cs.items.length <= OPEN_FILES} className="rounded-lg border border-layer px-3 py-2">
                  <summary className="cursor-pointer text-xs font-medium">{t("editorialMemory.changeSets.files", { count: cs.items.length })}</summary>
                  <ul className="mt-2 space-y-1">
                    {cs.items.map((item, index) => (
                      <li key={`${item.repo}:${item.path}:${index}`} data-changeset-item={item.path} className="flex flex-col gap-0.5 text-xs sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-2">
                        <code className="break-all">{item.path}</code>
                        <span className="text-muted-foreground">
                          {[t(`editorialMemory.changeSets.op.${operation(item)}`), t(`editorialMemory.changeSets.kind.${item.kind}`), item.repo !== "self" ? t("editorialMemory.changeSets.repo", { repo: item.repo }) : ""].filter(Boolean).join(" · ")}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>

                {problem && (
                  <div ref={remember(`${cs.id}:note`)} tabIndex={-1} className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <Alert variant="destructive">
                      <AlertDescription className="space-y-2">
                        <p className="break-words">{noteText(problem)}</p>
                        {((problem.kind === "conflict" && !problem.paths.length) || (problem.kind === "error" && problem.error.kind === "conflict")) && (
                          <Button type="button" size="sm" variant="outline" onClick={() => { note(cs.id, null); void load(); }}><RotateCcw className="h-4 w-4" aria-hidden="true" />{t("editorialMemory.changeSets.refresh")}</Button>
                        )}
                      </AlertDescription>
                    </Alert>
                  </div>
                )}

                {cs.status === "applied" && local && current !== "ask" && current !== "undoing" && (
                  <Button
                    ref={remember(`${cs.id}:undo`)}
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    aria-label={t("editorialMemory.changeSets.undoNamed", { title })}
                    onClick={() => void startUndo(cs)}
                  >
                    {current === "checking" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Undo2 className="h-4 w-4" aria-hidden="true" />}
                    {current === "checking" ? t("editorialMemory.changeSets.checking") : t("editorialMemory.changeSets.undo")}
                  </Button>
                )}
                {(current === "ask" || current === "undoing") && (
                  <div role="group" aria-labelledby={`${titleId}-ask`} className="space-y-2 rounded-lg border border-layer p-3">
                    <p id={`${titleId}-ask`} ref={remember(`${cs.id}:ask`)} tabIndex={-1} className="rounded font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("editorialMemory.changeSets.ask", { title })}</p>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" size="sm" variant="destructive" disabled={current === "undoing"} onClick={() => void confirmUndo(cs)}>
                        {current === "undoing" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Undo2 className="h-4 w-4" aria-hidden="true" />}
                        {current === "undoing" ? t("editorialMemory.changeSets.undoing") : t("editorialMemory.changeSets.confirm")}
                      </Button>
                      <Button type="button" size="sm" variant="ghost" disabled={current === "undoing"} onClick={() => { setStep(null); setFocus({ id: cs.id, target: "undo" }); }}>{t("editorialMemory.changeSets.keep")}</Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

export default ChangeSetsPanel;
