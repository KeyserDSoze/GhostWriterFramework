import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ClipboardList, Loader2, Plus, RefreshCw, RotateCcw } from "lucide-react";
import {
  MEMORY_SECTIONS,
  MEMORY_SECTION_BUDGETS,
  changeBookMemory,
  estimateBookMemoryRebuild,
  rebuildBookMemory,
  setBookMemoryLimits,
  updateBookMemory,
  type AuthorMemoryChange,
  type MemoryLimits,
  type MemoryRebuildEstimate,
  type MemorySection,
  type MemoryUpdateResult,
} from "narrarium-engine";
import "@/i18n/bookMemory";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { BudgetPanel } from "@/components/bookMemory/BudgetPanel";
import { EntryRow } from "@/components/bookMemory/EntryRow";
import { LogPanel } from "@/components/bookMemory/LogPanel";
import { RebuildDialog } from "@/components/bookMemory/RebuildDialog";
import { LocalWorkingCopyMissingError } from "@/autopilot/browserStore";
import { bookMemoryErrorOf, bookMemoryPorts, loadBookMemorySnapshot, memoryCurrency, type BookMemorySnapshot, type BookMemoryWriteError } from "@/memory/bookMemoryData";
import type { BookEntry } from "@/types/settings";

const TARGET = "[@media(pointer:coarse)]:min-h-11";

type Outcome =
  | { kind: "saved" }
  | { kind: "update"; result: MemoryUpdateResult }
  | { kind: "rebuilt" }
  | { kind: "problem"; problem: string }
  | { kind: "error"; error: BookMemoryWriteError };

export interface BookMemoryViewProps {
  book: BookEntry;
  branch: string;
  language?: string;
  /** Changes when the book changed elsewhere (a run, a sync): the memory is read again. */
  refreshKey?: string;
  registerHref: string;
}

/**
 * The book memory: the state of the facts of the book, section by section, each entry with its sources. The author edits an entry (it becomes the author's and no update touches it
 * again), pins, excludes or adds one; sees what the updates cost this month and how far behind a limit left the memory; reads the log; and may rebuild it from scratch after being told
 * what that costs. Every write is the engine's (`changeBookMemory`, `setBookMemoryLimits`, `updateBookMemory`, `rebuildBookMemory`), one commit of the working copy.
 */
export function BookMemoryView({ book, branch, language, refreshKey = "", registerHref }: BookMemoryViewProps) {
  const { t } = useTranslation();
  const id = useId();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const bookRef = useRef(book);
  bookRef.current = book;

  const [snapshot, setSnapshot] = useState<BookMemorySnapshot | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<"write" | "update" | "rebuild" | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [adding, setAdding] = useState<MemorySection | null>(null);
  const [newText, setNewText] = useState("");
  const [newCompact, setNewCompact] = useState(true);
  const [rebuilding, setRebuilding] = useState(false);
  const outcomeRef = useRef<HTMLDivElement | null>(null);

  const sequence = useRef(0);
  const load = useCallback(async () => {
    const reading = ++sequence.current;
    setLoading(true);
    try {
      const next = await loadBookMemorySnapshot(bookRef.current, branch);
      if (!alive.current || reading !== sequence.current) return;
      setSnapshot(next);
      setLoadError(null);
    } catch (error) {
      if (!alive.current || reading !== sequence.current) return;
      setLoadError(error instanceof LocalWorkingCopyMissingError ? t("bookMemory.workingCopy") : t("bookMemory.loadFailed", { detail: error instanceof Error ? error.message : String(error) }));
    } finally {
      if (alive.current && reading === sequence.current) setLoading(false);
    }
  }, [book.id, branch, t]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load, refreshKey]);

  const ports = () => bookMemoryPorts(bookRef.current, branch, language ? { language } : {});
  const announce = (next: Outcome) => {
    setOutcome(next);
    window.setTimeout(() => outcomeRef.current?.focus(), 0);
  };

  /** Runs a write of the engine: its refusal in words, a conflict or a failure said, then the memory read again. */
  const write = async (kind: "write" | "update" | "rebuild", work: () => Promise<Outcome>) => {
    setBusy(kind);
    setOutcome(null);
    try {
      const next = await work();
      if (!alive.current) return;
      announce(next);
    } catch (error) {
      if (!alive.current) return;
      announce({ kind: "error", error: bookMemoryErrorOf(error) });
    } finally {
      if (alive.current) setBusy(null);
    }
    if (alive.current) await load();
  };

  const change = (change: AuthorMemoryChange) => write("write", async () => {
    const result = await changeBookMemory(ports(), change);
    return result.ok ? { kind: "saved" } : { kind: "problem", problem: result.problem ?? "invalid" };
  });

  const add = async () => {
    if (!adding) return;
    await change({ kind: "add", section: adding, text: newText, tier: newCompact ? "compact" : "extended" });
    setAdding(null);
    setNewText("");
    setNewCompact(true);
  };

  const saveLimits = (limits: MemoryLimits) => write("write", async () => {
    const result = await setBookMemoryLimits(ports(), limits);
    return result ? { kind: "update", result } : { kind: "saved" };
  });

  const updateNow = () => write("update", async () => ({ kind: "update", result: await updateBookMemory(ports(), { kind: "author-request" }) }));

  const rebuild = async () => {
    setBusy("rebuild");
    setOutcome(null);
    try {
      const result = await rebuildBookMemory(ports());
      if (!alive.current) return;
      setRebuilding(false);
      announce(result.status === "updated" ? { kind: "rebuilt" } : { kind: "update", result });
    } catch (error) {
      if (!alive.current) return;
      setRebuilding(false);
      announce({ kind: "error", error: bookMemoryErrorOf(error) });
    } finally {
      if (alive.current) setBusy(null);
    }
    if (alive.current) await load();
  };

  const estimate = async (): Promise<MemoryRebuildEstimate | null> => {
    const result = await estimateBookMemoryRebuild(ports());
    return "unreadable" in result ? null : result;
  };

  const bySection = useMemo(() => {
    const entries = snapshot?.memory.entries.filter((entry) => entry.until === undefined) ?? [];
    return new Map(MEMORY_SECTIONS.map((section) => [section, entries.filter((entry) => entry.section === section)]));
  }, [snapshot]);
  const total = snapshot ? [...bySection.values()].reduce((sum, entries) => sum + entries.length, 0) : 0;

  const outcomeText = (value: Outcome): string => {
    switch (value.kind) {
      case "saved":
        return t("bookMemory.outcome.saved");
      case "rebuilt":
        return t("bookMemory.outcome.rebuilt");
      case "problem":
        return t(`bookMemory.outcome.problem.${value.problem}`, { defaultValue: t("bookMemory.outcome.problem.invalid") });
      case "update":
        switch (value.result.status) {
          case "updated":
            return t("bookMemory.outcome.updated");
          case "current":
            return t("bookMemory.outcome.current");
          case "blocked":
            return t("bookMemory.outcome.blocked");
          case "unreadable":
            return t("bookMemory.outcome.unreadable");
          case "failed":
            return t("bookMemory.outcome.failed", { detail: value.result.message ?? "" });
        }
        return "";
      case "error":
        return value.error.kind === "conflict" ? t("bookMemory.errors.conflict") : value.error.kind === "working-copy" ? t("bookMemory.errors.workingCopy") : t("bookMemory.errors.failed", { detail: value.error.detail });
    }
  };
  const failed = outcome?.kind === "error" || (outcome?.kind === "update" && (outcome.result.status === "failed" || outcome.result.status === "unreadable"));
  const currency = memoryCurrency();
  const held = Boolean(snapshot?.problem);

  return (
    <section aria-label={t("bookMemory.title")} data-book-memory="" className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-2">
          <p className="max-w-3xl text-sm text-muted-foreground">{t("bookMemory.notDescription")}</p>
          <Link to={registerHref} className="inline-flex min-h-9 items-center gap-2 text-sm font-medium text-primary underline-offset-4 hover:underline [@media(pointer:coarse)]:min-h-11"><ClipboardList className="h-4 w-4" aria-hidden="true" />{t("bookMemory.registerLink")}</Link>
        </div>
        <Button type="button" size="sm" variant="outline" className={`sm:shrink-0 ${TARGET}`} disabled={loading} onClick={() => { setOutcome(null); void load(); }}>
          {loading && snapshot ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}{t("bookMemory.refresh")}
        </Button>
      </div>

      <div ref={outcomeRef} tabIndex={-1} className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {outcome && failed ? (
          <Alert variant="destructive" data-book-memory-error=""><AlertDescription>{outcomeText(outcome)}</AlertDescription></Alert>
        ) : (
          <p role="status" data-book-memory-outcome="" className={outcome ? "text-sm font-medium" : "sr-only"}>{outcome ? outcomeText(outcome) : ""}</p>
        )}
      </div>

      {loadError && (
        <Alert variant="destructive">
          <AlertDescription className="space-y-2">
            <p>{loadError}</p>
            <Button type="button" size="sm" variant="outline" className={TARGET} disabled={loading} onClick={() => void load()}>{t("bookMemory.retry")}</Button>
          </AlertDescription>
        </Alert>
      )}

      {!snapshot ? (
        !loadError && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("bookMemory.loading")}</p>
      ) : (
        <>
          {snapshot.problem && <Alert variant="destructive"><AlertDescription>{t("bookMemory.unreadable", { detail: snapshot.problem })}</AlertDescription></Alert>}

          <section aria-label={t("bookMemory.alwaysOn.title")} data-book-memory-always-on="" className="space-y-1 rounded-xl border border-layer bg-muted/30 p-3 text-sm">
            <h2 className="font-medium">{t("bookMemory.alwaysOn.title")}</h2>
            <p className="max-w-3xl text-muted-foreground">{t("bookMemory.alwaysOn.text")}</p>
          </section>

          <BudgetPanel report={snapshot.report} currency={currency} busy={busy !== null || held} updating={busy === "update"} stale={snapshot.stale.chapters.length} onSave={saveLimits} onUpdate={updateNow} />

          <div className="space-y-1 text-sm" data-book-memory-sizes="">
            <h2 className="font-medium">{t("bookMemory.sizes.title")}</h2>
            <p className="text-muted-foreground">{t("bookMemory.sizes.compact", { tokens: snapshot.tokens.compact.toLocaleString() })} · {t("bookMemory.sizes.extended", { tokens: snapshot.tokens.extended.toLocaleString() })}</p>
            <p className="text-muted-foreground">{t("bookMemory.sizes.hint")}</p>
          </div>

          {total === 0 && (
            <div className="space-y-2 rounded-xl border border-dashed border-layer p-4 text-sm" data-book-memory-empty="">
              <p className="text-muted-foreground">{t("bookMemory.empty")}</p>
              <Button type="button" size="sm" className={TARGET} disabled={busy !== null || held} onClick={() => void updateNow()}>{t("bookMemory.buildNow")}</Button>
            </div>
          )}

          <div className="space-y-4">
            {MEMORY_SECTIONS.map((section) => {
              const entries = bySection.get(section) ?? [];
              const used = entries.filter((entry) => !entry.excluded && entry.tier === "compact").reduce((sum, entry) => sum + entry.text.length, 0);
              const managed = section === "decisions";
              const sectionId = `${id}-${section}`;
              return (
                <section key={section} aria-labelledby={sectionId} data-book-memory-section={section} className="space-y-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <h2 id={sectionId} className="font-medium">{t(`bookMemory.sections.${section}`)}</h2>
                    <p className="text-xs text-muted-foreground">{t("bookMemory.sectionUsed", { used, budget: MEMORY_SECTION_BUDGETS[section].compact })}</p>
                  </div>
                  {managed && <p className="text-sm text-muted-foreground">{t("bookMemory.sectionHint.decisions")}</p>}
                  {entries.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t("bookMemory.sectionEmpty")}</p>
                  ) : (
                    <ul className="space-y-2">
                      {entries.map((entry) => (
                        <EntryRow key={`${entry.id}|${entry.at}`} entry={entry} managed={managed} busy={busy !== null || held} onChange={change} />
                      ))}
                    </ul>
                  )}
                  {!managed && adding !== section && (
                    <Button type="button" size="sm" variant="outline" className={TARGET} disabled={busy !== null || held} onClick={() => { setAdding(section); setNewText(""); }}><Plus className="h-4 w-4" aria-hidden="true" />{t("bookMemory.add.open")}<span className="sr-only"> — {t(`bookMemory.sections.${section}`)}</span></Button>
                  )}
                  {!managed && adding === section && (
                    <div className="space-y-2 rounded-lg border border-layer p-3">
                      <label htmlFor={`${sectionId}-new`} className="block text-sm font-medium">{t("bookMemory.add.label", { section: t(`bookMemory.sections.${section}`) })}</label>
                      <Textarea id={`${sectionId}-new`} value={newText} maxLength={420} onChange={(event) => setNewText(event.target.value)} />
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" className="h-4 w-4" checked={newCompact} onChange={(event) => setNewCompact(event.target.checked)} />
                        {t("bookMemory.add.compactLabel")}
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" size="sm" className={TARGET} disabled={busy !== null || !newText.trim()} onClick={() => void add()}>{t("bookMemory.add.submit")}</Button>
                        <Button type="button" size="sm" variant="outline" className={TARGET} onClick={() => setAdding(null)}>{t("bookMemory.entry.cancel")}</Button>
                      </div>
                    </div>
                  )}
                </section>
              );
            })}
          </div>

          <LogPanel log={snapshot.log} />

          <div>
            <Button type="button" variant="outline" className={`${TARGET} text-destructive`} disabled={busy !== null || held} onClick={() => setRebuilding(true)}><RotateCcw className="h-4 w-4" aria-hidden="true" />{t("bookMemory.rebuild.button")}</Button>
          </div>
          <RebuildDialog open={rebuilding} running={busy === "rebuild"} estimate={estimate} onConfirm={() => void rebuild()} onCancel={() => setRebuilding(false)} />
        </>
      )}
    </section>
  );
}
