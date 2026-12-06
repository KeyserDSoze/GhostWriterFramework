import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { BrainCircuit, ChevronLeft, ChevronRight, Download, Loader2, RefreshCw, RotateCcw, Trash2, X } from "lucide-react";
import { IDEA_ROLES, IDEAS_ARCHIVE_FILE, IDEAS_JOURNAL_FILE } from "narrarium-engine";
import "@/i18n/memory";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { MemoryCompaction } from "@/components/memory/MemoryCompaction";
import { MemoryFilters, type MemoryFilterOptions } from "@/components/memory/MemoryFilters";
import { MemoryRecordCard } from "@/components/memory/MemoryRecordCard";
import { LocalWorkingCopyMissingError } from "@/autopilot/browserStore";
import { planCompaction, planForget, planReopen, planStatus, type MemoryPlan, type MemoryStatusInput } from "@/memory/memoryActions";
import { commitMemoryChanges, loadEditorialMemory, type EditorialMemorySnapshot, type MemoryWriteError } from "@/memory/memoryData";
import {
  EMPTY_MEMORY_FILTERS,
  buildMemoryItems,
  filterMemoryItems,
  memoryAgentsBlock,
  memoryClusters,
  memoryObjective,
  memoryPage,
  memoryProfile,
  memoryTargetOptions,
  type MemoryAction,
  type MemoryFilters as Filters,
  type MemoryItem,
} from "@/memory/memoryModel";
import { givenBy, memoryMarkdown, runWords, statusName } from "@/memory/memoryWords";
import type { BookEntry } from "@/types/settings";

export interface MemoryViewProps {
  book: BookEntry;
  branch: string;
  /** Changes when the book is read again (a step of the autopilot, a sync, the focus back on the page): the memory is read again. */
  refreshKey?: string;
  /** The language of the book: what the agents are told is said in it. */
  language?: string;
  /** Opens an editorial run a record came from. */
  onOpenRun?: (runId: string) => void;
  /** Opens a chapter a record is about. */
  onOpenChapter?: (number: number) => void;
  /** Starts a new editorial run with a record as its objective (the launcher, filled in): what the record is about comes with it. Without it, nothing is offered. */
  onStartRun?: (objective: string, targetRefs: string[], context: { chapters: number[]; id: string; title: string }) => void;
}

type Outcome =
  | { kind: "saved"; title: string; status: MemoryAction }
  | { kind: "reopened"; title: string }
  | { kind: "forgotten" | "archived" | "exported"; count: number }
  | { kind: "error"; error: MemoryWriteError }
  | { kind: "refused"; detail: string }
  | { kind: "held" };

type Open = { key: string; action: MemoryAction | "forget" } | null;

function download(text: string, name: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
}

/**
 * The editorial memory of the book, a planning view next to the Synopsis, the Bible and the Studio: the ideas and findings of every agent (and what
 * the archive keeps of the old ones), each with where it came from, its status in words, why it stands there and its history; filtered, grouped by
 * similarity and paged. The author decides, reopens, marks implemented and verified, forgets, archives and exports; every write is the engine's, in
 * one commit expecting the files as they were read, and a file that cannot be read is said and never written over.
 */
export function MemoryView({ book, branch, refreshKey = "", language, onOpenRun, onOpenChapter, onStartRun }: MemoryViewProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const bookRef = useRef(book);
  bookRef.current = book;

  const [snapshot, setSnapshot] = useState<EditorialMemorySnapshot | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [filters, setFilters] = useState<Filters>(EMPTY_MEMORY_FILTERS);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [open, setOpen] = useState<Open>(null);
  const [askBulk, setAskBulk] = useState(false);
  const [busy, setBusy] = useState<"write" | "archive" | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const outcomeRef = useRef<HTMLDivElement | null>(null);
  const [focusOutcome, setFocusOutcome] = useState(false);

  const sequence = useRef(0);
  const load = useCallback(async () => {
    // A write and a refresh may cross: only the latest reading is shown.
    const reading = ++sequence.current;
    setLoading(true);
    try {
      const next = await loadEditorialMemory(bookRef.current, branch);
      if (!alive.current || reading !== sequence.current) return;
      setSnapshot(next);
      setLoadError(null);
    } catch (error) {
      if (!alive.current || reading !== sequence.current) return;
      setLoadError(error instanceof LocalWorkingCopyMissingError ? t("editorialMemory.workingCopy") : t("editorialMemory.loadFailed", { detail: error instanceof Error ? error.message : String(error) }));
    } finally {
      if (alive.current && reading === sequence.current) setLoading(false);
    }
  }, [book.id, branch, t]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void load(); }, [load, refreshKey]);

  useEffect(() => {
    if (!focusOutcome) return;
    outcomeRef.current?.focus();
    setFocusOutcome(false);
  }, [focusOutcome]);

  const items = useMemo(() => (snapshot ? buildMemoryItems(snapshot.journal, snapshot.archive) : []), [snapshot]);
  const clusters = useMemo(() => memoryClusters(items), [items]);
  const filtered = useMemo(() => filterMemoryItems(items, filters, clusters), [items, filters, clusters]);
  const view = memoryPage(filtered, page);
  const byKey = useMemo(() => new Map(items.map((item) => [item.key, item])), [items]);

  // A record that is gone (forgotten, archived and pruned) leaves the selection.
  useEffect(() => {
    setSelected((now) => {
      const kept = [...now].filter((key) => byKey.has(key));
      return kept.length === now.size ? now : new Set(kept);
    });
  }, [byKey]);

  const options = useMemo((): MemoryFilterOptions => {
    const roles = [...new Set(items.map((item) => item.role).filter((role): role is string => Boolean(role)))];
    const order = (role: string) => {
      const index = (IDEA_ROLES as readonly string[]).indexOf(role);
      return index < 0 ? IDEA_ROLES.length : index;
    };
    const profiles = new Map<string, string>();
    for (const item of items) {
      if (filters.role && item.role !== filters.role) continue;
      const slug = memoryProfile(item);
      if (slug && !profiles.has(slug)) profiles.set(slug, item.persona?.name || slug);
    }
    const runIds = [...new Set(items.map((item) => item.run).filter((run): run is string => Boolean(run)))];
    const rounds = [...new Set(items.filter((item) => !filters.run || filters.run === "none" || item.run === filters.run).map((item) => item.round).filter((round): round is number => typeof round === "number"))].sort((left, right) => left - right);
    return {
      roles: roles.sort((left, right) => order(left) - order(right) || left.localeCompare(right)),
      profiles: [...profiles].map(([slug, name]) => ({ slug, name })).sort((left, right) => left.name.localeCompare(right.name)),
      runs: runIds.map((runId) => ({ runId, label: runWords(snapshot?.runs ?? {}, runId) })).sort((left, right) => (snapshot?.runs[right.runId]?.createdAt ?? "").localeCompare(snapshot?.runs[left.runId]?.createdAt ?? "") || left.label.localeCompare(right.label)),
      outsideRuns: items.some((item) => !item.run),
      rounds,
      targets: memoryTargetOptions(items),
    };
  }, [items, filters.role, filters.run, snapshot]);

  const changeFilters = (next: Filters) => {
    setFilters(next);
    setPage(0);
  };

  const writable = Boolean(snapshot && !snapshot.journalProblem);
  const forgettable = writable && Boolean(snapshot && !snapshot.archiveProblems.length);

  /** Commits what the engine planned: the engine's refusal in its words (for the form that asked), or `null`. */
  const carry = async (plan: MemoryPlan, done: (count: number) => Outcome, kind: "write" | "archive" = "write"): Promise<string | null> => {
    if ("held" in plan) {
      setOpen(null);
      setOutcome({ kind: "held" });
      setFocusOutcome(true);
      return null;
    }
    if ("problem" in plan) return plan.problem;
    if (!plan.changes.length) {
      setOpen(null);
      await load();
      return null;
    }
    setBusy(kind);
    setOutcome(null);
    const result = await commitMemoryChanges(book, branch, plan.changes, plan.message);
    if (!alive.current) return null;
    setBusy(null);
    setOpen(null);
    setAskBulk(false);
    setOutcome(result.error ? { kind: "error", error: result.error } : done(plan.count));
    setFocusOutcome(true);
    if (!result.error) await load();
    return null;
  };

  const act = async (item: MemoryItem, action: MemoryAction, input: MemoryStatusInput): Promise<string | null> => {
    if (!snapshot) return null;
    const now = new Date();
    const plan = action === "reopen" ? planReopen(snapshot, item.id, { reason: input.reason, ...(input.evidence ? { evidence: input.evidence } : {}) }, now) : planStatus(snapshot, item.id, action, input, now);
    return carry(plan, () => (action === "reopen" ? { kind: "reopened", title: item.title } : { kind: "saved", title: item.title, status: action }));
  };

  const forget = async (keys: readonly string[]) => {
    if (!snapshot) return;
    const ids = [...new Set(keys.map((key) => byKey.get(key)?.id).filter((value): value is string => Boolean(value)))];
    if (!ids.length) return;
    const problem = await carry(planForget(snapshot, ids, new Date()), (count) => ({ kind: "forgotten", count }));
    if (problem) {
      setOutcome({ kind: "refused", detail: problem });
      setFocusOutcome(true);
    }
  };

  const archive = async () => {
    if (!snapshot) return;
    const problem = await carry(planCompaction(snapshot, new Date()), (count) => ({ kind: "archived", count }), "archive");
    if (problem) {
      setOutcome({ kind: "refused", detail: problem });
      setFocusOutcome(true);
    }
  };

  const exportSelected = () => {
    const chosen = items.filter((item) => selected.has(item.key));
    if (!chosen.length || !snapshot) return;
    const now = new Date();
    download(memoryMarkdown(chosen, { t, book: book.name, language: i18n.resolvedLanguage ?? i18n.language, now, runs: snapshot.runs }), `editorial-memory-${now.toISOString().slice(0, 10)}.md`);
    setOutcome({ kind: "exported", count: chosen.length });
  };

  const select = (key: string, value: boolean) => setSelected((now) => {
    const next = new Set(now);
    if (value) next.add(key);
    else next.delete(key);
    return next;
  });
  const pageKeys = view.items.map((item) => item.key);
  const pageSelected = pageKeys.filter((key) => selected.has(key)).length;
  const selectPage = (value: boolean) => setSelected((now) => {
    const next = new Set(now);
    for (const key of pageKeys) {
      if (value) next.add(key);
      else next.delete(key);
    }
    return next;
  });
  const pageBox = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (pageBox.current) pageBox.current.indeterminate = pageSelected > 0 && pageSelected < pageKeys.length;
  }, [pageSelected, pageKeys.length]);

  const similarOf = (item: MemoryItem) => {
    const cluster = clusters.get(item.key);
    if (!cluster) return undefined;
    const others = cluster.members.filter((key) => key !== item.key).map((key) => byKey.get(key)).filter((value): value is MemoryItem => Boolean(value));
    return { id: cluster.id, count: others.length, who: [...new Set(others.map((other) => givenBy(t, other)).filter(Boolean))] };
  };

  const agentsBlock = useMemo(() => (agentsOpen && snapshot ? memoryAgentsBlock(snapshot, filters.target, language || i18n.resolvedLanguage || "en") : ""), [agentsOpen, snapshot, filters.target, language, i18n.resolvedLanguage]);

  const errorText = (error: MemoryWriteError): string => {
    switch (error.kind) {
      case "conflict":
        return t("editorialMemory.errors.conflict");
      case "working-copy":
        return t("editorialMemory.errors.workingCopy");
      case "failed":
        return t("editorialMemory.errors.failed", { detail: error.detail });
    }
  };

  const outcomeText = (value: Outcome): string => {
    switch (value.kind) {
      case "saved":
        return t("editorialMemory.outcome.saved", { title: value.title, status: statusName(t, value.status === "reopen" ? "proposed" : value.status) });
      case "reopened":
        return t("editorialMemory.outcome.reopened", { title: value.title });
      case "forgotten":
        return t("editorialMemory.outcome.forgotten", { count: value.count });
      case "archived":
        return t("editorialMemory.outcome.archived", { count: value.count });
      case "exported":
        return t("editorialMemory.outcome.exported", { count: value.count });
      case "error":
        return errorText(value.error);
      case "refused":
        return t("editorialMemory.errors.failed", { detail: value.detail });
      case "held":
        return t("editorialMemory.errors.held");
    }
  };

  const failed = outcome?.kind === "error" || outcome?.kind === "refused" || outcome?.kind === "held";

  return (
    <section aria-labelledby={`${id}-title`} data-editorial-memory="" className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h2 id={`${id}-title`} className="flex items-center gap-2 text-lg font-semibold"><BrainCircuit className="h-5 w-5 text-primary" aria-hidden="true" />{t("editorialMemory.title")}</h2>
          <p className="max-w-3xl text-sm text-muted-foreground">{t("editorialMemory.intro")}</p>
          <Link to={`/app/books/${encodeURIComponent(book.id)}/memory`} data-book-memory-link="" className="inline-flex min-h-9 items-center gap-2 text-sm font-medium text-primary underline-offset-4 hover:underline [@media(pointer:coarse)]:min-h-11"><BrainCircuit className="h-4 w-4" aria-hidden="true" />{t("editorialMemory.bookMemoryLink")}</Link>
        </div>
        <Button type="button" size="sm" variant="outline" className="sm:shrink-0 [@media(pointer:coarse)]:min-h-11" disabled={loading} onClick={() => { setOutcome(null); void load(); }}>
          {loading && snapshot ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}{t("editorialMemory.refresh")}
        </Button>
      </div>

      <div ref={outcomeRef} tabIndex={-1} className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {outcome && failed ? (
          <Alert variant="destructive" data-memory-error="">
            <AlertDescription className="space-y-2">
              <p>{outcomeText(outcome)}</p>
              <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => { setOutcome(null); void load(); }}>
                <RotateCcw className="h-4 w-4" aria-hidden="true" />{t("editorialMemory.errors.reload")}
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          <p role="status" data-memory-outcome="" className={outcome ? "text-sm font-medium" : "sr-only"}>{outcome ? outcomeText(outcome) : ""}</p>
        )}
      </div>

      {loadError && (
        <Alert variant="destructive">
          <AlertDescription className="space-y-2">
            <p>{loadError}</p>
            <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => void load()}>{t("editorialMemory.retry")}</Button>
          </AlertDescription>
        </Alert>
      )}

      {!snapshot ? (
        loadError ? null : <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("editorialMemory.loading")}</p>
      ) : (
        <>
          {snapshot.journalProblem && (
            <Alert variant="destructive" data-memory-journal-unreadable="">
              <AlertDescription>{t("editorialMemory.journalUnreadable", { path: IDEAS_JOURNAL_FILE, detail: snapshot.journalProblem })}</AlertDescription>
            </Alert>
          )}
          {snapshot.archiveProblems.length > 0 && (
            <Alert variant="destructive" data-memory-archive-unreadable="">
              <AlertDescription>{t("editorialMemory.archiveUnreadable", { path: IDEAS_ARCHIVE_FILE, detail: snapshot.archiveProblems.join("; ") })}</AlertDescription>
            </Alert>
          )}

          <MemoryCompaction
            waiting={snapshot.awaitingArchive}
            archived={snapshot.archive.records.length}
            held={!forgettable}
            busy={busy !== null}
            archiving={busy === "archive"}
            onArchive={() => void archive()}
          />

          {!items.length ? (
            snapshot.journalProblem ? null : <p className="max-w-3xl rounded-xl border border-dashed border-layer p-4 text-sm text-muted-foreground">{t("editorialMemory.empty")}</p>
          ) : (
            <>
              <MemoryFilters filters={filters} options={options} onChange={changeFilters} />

              {filters.cluster && (
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <span>{t("editorialMemory.cluster.showing")}</span>
                  <Button type="button" size="sm" variant="ghost" onClick={() => changeFilters({ ...filters, cluster: "" })}><X className="h-4 w-4" aria-hidden="true" />{t("editorialMemory.cluster.all")}</Button>
                </p>
              )}

              <div role="group" aria-label={t("editorialMemory.selection.label")} className="flex flex-col gap-2 rounded-xl border border-layer bg-card p-3 text-sm sm:flex-row sm:flex-wrap sm:items-center">
                <label className="flex min-h-9 items-center gap-2">
                  <input ref={pageBox} type="checkbox" className="h-4 w-4 accent-primary" checked={pageKeys.length > 0 && pageSelected === pageKeys.length} disabled={!pageKeys.length} onChange={(event) => selectPage(event.target.checked)} />
                  <span>{t("editorialMemory.selection.page")}</span>
                </label>
                <span id={`${id}-count`} className="text-muted-foreground sm:ml-auto" aria-live="polite">{t("editorialMemory.selection.count", { count: selected.size })}</span>
                {/* With nothing selected the actions are off, and the count beside them says why. */}
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" className="[@media(pointer:coarse)]:min-h-11" disabled={!selected.size} aria-describedby={!selected.size ? `${id}-count` : undefined} onClick={exportSelected}><Download className="h-4 w-4" aria-hidden="true" />{t("editorialMemory.selection.export")}</Button>
                  <Button type="button" size="sm" variant="ghost" className="[@media(pointer:coarse)]:min-h-11" disabled={!selected.size || !forgettable || busy !== null} aria-describedby={!selected.size ? `${id}-count` : undefined} aria-expanded={askBulk} onClick={() => setAskBulk((now) => !now)}><Trash2 className="h-4 w-4" aria-hidden="true" />{t("editorialMemory.selection.forget")}</Button>
                  {selected.size > 0 && <Button type="button" size="sm" variant="ghost" className="[@media(pointer:coarse)]:min-h-11" onClick={() => { setSelected(new Set()); setAskBulk(false); }}><X className="h-4 w-4" aria-hidden="true" />{t("editorialMemory.selection.clear")}</Button>}
                </div>
                {askBulk && selected.size > 0 && (
                  <div role="group" aria-labelledby={`${id}-bulk`} className="w-full space-y-2 rounded-lg border border-destructive/40 p-3">
                    <p id={`${id}-bulk`} className="font-medium">{t("editorialMemory.selection.ask", { count: selected.size })}</p>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" size="sm" variant="destructive" disabled={busy !== null || !forgettable} onClick={() => void forget([...selected])}>
                        {busy === "write" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />}{t("editorialMemory.selection.confirm")}
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setAskBulk(false)}>{t("editorialMemory.selection.keep")}</Button>
                    </div>
                  </div>
                )}
              </div>

              <p data-memory-results="" className="text-sm text-muted-foreground">{filtered.length ? t("editorialMemory.range", { from: view.from, to: view.to, total: filtered.length }) : ""}</p>
              {!filtered.length && <p className="text-sm text-muted-foreground">{t("editorialMemory.noMatch")}</p>}

              {filtered.length > 0 && (
                <ol aria-label={t("editorialMemory.list")} className="space-y-2">
                  {view.items.map((item) => (
                    <MemoryRecordCard
                      key={item.key}
                      item={item}
                      runs={snapshot.runs}
                      similar={similarOf(item)}
                      selected={selected.has(item.key)}
                      onSelect={select}
                      busy={busy !== null}
                      writable={writable}
                      forgettable={forgettable}
                      open={open?.key === item.key ? open.action : null}
                      onOpen={(action) => setOpen(action ? { key: item.key, action } : null)}
                      onAction={(action, input) => act(item, action, input)}
                      onForget={() => void forget([item.key])}
                      onShowSimilar={(cluster) => changeFilters({ ...EMPTY_MEMORY_FILTERS, where: filters.where, cluster })}
                      {...(onOpenRun ? { onOpenRun } : {})}
                      {...(onOpenChapter ? { onOpenChapter } : {})}
                      {...(onStartRun ? { onPromote: () => onStartRun(memoryObjective(item), [...item.targetRefs], { chapters: [...item.chapters], id: item.id, title: item.title }) } : {})}
                    />
                  ))}
                </ol>
              )}

              {view.pages > 1 && (
                <nav aria-label={t("editorialMemory.pages.label")} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <Button type="button" size="sm" variant="outline" disabled={view.page === 0} onClick={() => setPage(view.page - 1)}><ChevronLeft className="h-4 w-4" aria-hidden="true" />{t("editorialMemory.pages.previous")}</Button>
                  <span>{t("editorialMemory.pages.page", { page: view.page + 1, pages: view.pages })}</span>
                  <Button type="button" size="sm" variant="outline" disabled={view.page >= view.pages - 1} onClick={() => setPage(view.page + 1)}>{t("editorialMemory.pages.next")}<ChevronRight className="h-4 w-4" aria-hidden="true" /></Button>
                </nav>
              )}
            </>
          )}

          <details data-memory-agents="" className="rounded-xl border border-layer bg-card p-3 text-sm" onToggle={(event) => setAgentsOpen((event.currentTarget as HTMLDetailsElement).open)}>
            <summary className="cursor-pointer font-medium">{t("editorialMemory.agents.title")}</summary>
            <div className="mt-2 space-y-2">
              <p className="max-w-3xl text-muted-foreground">{t("editorialMemory.agents.intro")}</p>
              {snapshot.decisionsProblems.length > 0 && <p className="text-xs text-amber-800 dark:text-amber-300">{t("editorialMemory.agents.decisionsUnreadable")}</p>}
              {agentsOpen && <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-xs">{agentsBlock || t("editorialMemory.agents.empty")}</pre>}
            </div>
          </details>
        </>
      )}
    </section>
  );
}

export default MemoryView;
