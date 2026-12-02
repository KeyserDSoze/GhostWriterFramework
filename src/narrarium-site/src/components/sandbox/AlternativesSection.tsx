import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Archive, ArchiveRestore, Copy, FolderOpen, GitBranchPlus, Loader2, Plus, RefreshCw, RotateCcw, Trash2, XCircle } from "lucide-react";
import "@/i18n/sandbox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SandboxView } from "@/components/sandbox/SandboxView";
import { SandboxStatusBadge, UsageFigures, WRAP, useSandboxErrorText, useScopeText, useUiLanguage } from "@/components/sandbox/sandboxParts";
import { formatDate } from "@/autopilot/format";
import type { ChapterChoice } from "@/editorial/form";
import {
  bookChapterChoices,
  changeAlternativeStatus,
  createAlternative,
  deleteAlternative,
  duplicateAlternative,
  loadAlternatives,
  readable,
  type AlternativeStatusAct,
  type AlternativeSummary,
} from "@/sandbox/alternatives";
import { sandboxActionError, type SandboxActionError } from "@/sandbox/store";
import type { BookEntry } from "@/types/settings";

export interface AlternativesSectionProps {
  book: BookEntry;
  branch: string;
  /** Changes when the Studio reads the book again: the alternatives are read again too. */
  refreshKey?: string;
  /** The language of the book: the language of the editorial runs started in an alternative and of the Director's reasons. */
  language?: string;
  /** The book itself changed (files of an alternative promoted, ideas imported into its memory): the Studio may read it again. */
  onChanged?: () => void;
}

type Filter = "all" | "active" | "aside";
type Act = AlternativeStatusAct | "duplicate" | "delete";
type Outcome =
  | { kind: "created" | "duplicated" | "archived" | "restored" | "discarded" | "deleted"; title: string }
  | { kind: "error"; error: SandboxActionError };

const OUTCOME_OF: Record<AlternativeStatusAct, "archived" | "restored" | "discarded"> = { archive: "archived", restore: "restored", discard: "discarded" };
const FIELD_CLASS = "h-11 w-full min-w-0 rounded-md border border-field bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 sm:h-9";

/** The name an alternative is shown and confirmed by: its title, or its folder when its manifest cannot be read. */
function nameOf(summary: AlternativeSummary): string {
  return summary.manifest?.title?.trim() || summary.id;
}

/**
 * The alternatives of the book, in the Studio (the engine's Narrative Sandbox): each one with its title, what it is about, its status in words, when it
 * was made, how many files of the book it changes and how many of them the book changed meanwhile, its editorial runs and what they used (an unknown figure says
 * so). «New alternative» makes one; each can be opened, copied, archived or discarded (both keep it listed, with its files, until it is restored) and
 * deleted for good once its title is typed. An open alternative shows what it changes, its editor, its editorial runs, the comparison and its ideas.
 */
export function AlternativesSection({ book, branch, refreshKey = "", language, onChanged }: AlternativesSectionProps) {
  const { t } = useTranslation();
  const uid = useId();
  const ui = useUiLanguage();
  const errorText = useSandboxErrorText();
  const scopeText = useScopeText();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const [summaries, setSummaries] = useState<AlternativeSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ id: string; act: Act } | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [focus, setFocus] = useState<{ kind: "open" | "ask" | "delete"; id: string } | "outcome" | "new" | null>(null);
  const outcomeRef = useRef<HTMLDivElement | null>(null);
  const newRef = useRef<HTMLButtonElement | null>(null);
  const openRefs = useRef(new Map<string, HTMLButtonElement>());
  const deleteRefs = useRef(new Map<string, HTMLButtonElement>());
  const askRefs = useRef(new Map<string, HTMLParagraphElement>());

  // The form of a new alternative.
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [label, setLabel] = useState("");
  const [chapter, setChapter] = useState("");
  const [titleProblem, setTitleProblem] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [chapters, setChapters] = useState<ChapterChoice[] | null>(null);
  const titleRef = useRef<HTMLInputElement | null>(null);

  const sequence = useRef(0);
  const load = useCallback(async () => {
    const reading = ++sequence.current;
    setLoading(true);
    try {
      const next = await loadAlternatives(book, branch);
      if (!alive.current || reading !== sequence.current) return;
      setSummaries(next);
      setLoadError(null);
    } catch (error) {
      if (!alive.current || reading !== sequence.current) return;
      setLoadError(errorText(sandboxActionError(error)));
    } finally {
      if (alive.current && reading === sequence.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, branch]);

  useEffect(() => { void load(); }, [load, refreshKey]);

  useEffect(() => {
    if (!focus) return;
    if (focus === "outcome") outcomeRef.current?.focus();
    else if (focus === "new") (creating ? titleRef.current : newRef.current)?.focus();
    else if (focus.kind === "open") openRefs.current.get(focus.id)?.focus();
    else if (focus.kind === "ask") askRefs.current.get(focus.id)?.focus();
    else deleteRefs.current.get(focus.id)?.focus();
    setFocus(null);
  }, [focus, creating]);

  const openForm = async () => {
    setOutcome(null);
    setCreating(true);
    setFormError(null);
    setTitleProblem(null);
    setFocus("new");
    if (!chapters) {
      const choices = await bookChapterChoices(book, branch).catch(() => [] as ChapterChoice[]);
      if (alive.current) setChapters(choices);
    }
  };

  const closeForm = () => {
    setCreating(false);
    setTitle("");
    setDescription("");
    setLabel("");
    setChapter("");
    setTitleProblem(null);
    setFormError(null);
    setFocus("new");
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (!title.trim()) {
      setTitleProblem(t("sandbox.create.titleRequired"));
      titleRef.current?.focus();
      return;
    }
    setSaving(true);
    setTitleProblem(null);
    setFormError(null);
    try {
      const manifest = await createAlternative(book, branch, { title, description, label, chapter: chapter ? Number(chapter) : null }, ui);
      if (!alive.current) return;
      setCreating(false);
      setTitle("");
      setDescription("");
      setLabel("");
      setChapter("");
      setOutcome({ kind: "created", title: manifest.title });
      setFocus("outcome");
      await load();
    } catch (error) {
      if (alive.current) setFormError(errorText(sandboxActionError(error)));
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  const act = async (summary: AlternativeSummary, what: Act) => {
    const name = nameOf(summary);
    setBusy({ id: summary.id, act: what });
    setOutcome(null);
    try {
      if (what === "duplicate") {
        const copy = await duplicateAlternative(book, branch, summary.id, ui);
        if (alive.current) setOutcome({ kind: "duplicated", title: copy.title });
      } else if (what === "delete") {
        await deleteAlternative(book, branch, summary.id, ui);
        if (alive.current) setOutcome({ kind: "deleted", title: name });
      } else {
        await changeAlternativeStatus(book, branch, summary.id, what, ui);
        if (alive.current) setOutcome({ kind: OUTCOME_OF[what], title: name });
      }
    } catch (error) {
      if (alive.current) setOutcome({ kind: "error", error: sandboxActionError(error) });
    } finally {
      if (alive.current) {
        setBusy(null);
        setAsking(null);
        setTyped("");
        setFocus("outcome");
      }
    }
    await load();
  };

  const counts = useMemo(() => {
    const list = summaries ?? [];
    const activeCount = list.filter((entry) => entry.manifest?.status === "active" && !entry.problems.length).length;
    return { all: list.length, active: activeCount, aside: list.length - activeCount };
  }, [summaries]);
  const shown = (summaries ?? []).filter((entry) => {
    if (filter === "all") return true;
    const isActive = entry.manifest?.status === "active" && !entry.problems.length;
    return filter === "active" ? isActive : !isActive;
  });
  const titles = useMemo(() => new Map((summaries ?? []).map((entry) => [entry.id, nameOf(entry)])), [summaries]);
  const named = (action: string, summary: AlternativeSummary) => t("sandbox.item.named", { action, title: nameOf(summary) });

  const outcomeText = (current: Outcome) => (current.kind === "error" ? errorText(current.error) : t(`sandbox.outcome.${current.kind}`, { title: current.title }));

  const usageLine = (summary: AlternativeSummary) => {
    const usage = summary.usage;
    if (!usage) return <span>{t("sandbox.item.usageUnknown")}</span>;
    if (!usage.runs.length) return <span>{t("sandbox.item.noRuns")}</span>;
    const inherited = usage.runs.filter((run) => run.inherited).length;
    return (
      <span className="inline-flex flex-wrap gap-x-3 gap-y-1">
        <span>{t("sandbox.item.runs", { count: usage.total.runs })}</span>
        {inherited > 0 && <span>{t("sandbox.item.inherited", { count: inherited })}</span>}
        <UsageFigures total={usage.total} />
      </span>
    );
  };

  const item = (summary: AlternativeSummary) => {
    const manifest = summary.manifest;
    const ok = readable(summary);
    const status = ok ? summary.manifest!.status : "unreadable";
    const name = nameOf(summary);
    const working = busy?.id === summary.id ? busy.act : null;
    const disabled = busy !== null;
    const scope = manifest ? scopeText(manifest.scope) : "";
    const askId = `${uid}-ask-${summary.id}`;
    const button = (what: Act, label: string, Icon: typeof Copy, variant: "outline" | "ghost" = "ghost") => (
      <Button type="button" size="sm" variant={variant} disabled={disabled} aria-label={named(label, summary)} onClick={() => void act(summary, what)}>
        {working === what ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Icon aria-hidden="true" />}{label}
      </Button>
    );
    return (
      <li key={summary.id} data-sandbox-alternative={summary.id} data-status={status} className="space-y-2 rounded-xl border border-layer bg-background/60 p-3 text-sm">
        <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0 space-y-1.5">
            <p data-sandbox-title="" className="break-words font-medium">{name}</p>
            {manifest?.description && <p className="whitespace-pre-wrap break-words text-muted-foreground">{manifest.description}</p>}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <SandboxStatusBadge status={status} />
              {manifest && <span>{scope ? t("sandbox.item.scope", { scope }) : t("sandbox.item.noScope")}</span>}
              {manifest?.createdAt && <span>{t("sandbox.item.created", { date: formatDate(manifest.createdAt) })}</span>}
              {manifest?.parent && <span>{t("sandbox.item.copyOf", { title: titles.get(manifest.parent) ?? manifest.parent })}</span>}
            </div>
            {ok ? (
              <>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                  <span>{summary.changed === null ? t("sandbox.item.changedUnknown") : summary.changed ? t("sandbox.item.changed", { count: summary.changed }) : t("sandbox.item.unchanged")}</span>
                  {summary.conflicts ? <span className="font-medium">{t("sandbox.item.conflicts", { count: summary.conflicts })}</span> : null}
                  {summary.own ? <span className="text-muted-foreground">{t("sandbox.item.own", { count: summary.own })}</span> : null}
                </div>
                <div className="text-xs text-muted-foreground">{usageLine(summary)}</div>
              </>
            ) : (
              <p className="break-words text-xs font-medium text-destructive">{t("sandbox.item.unreadable", { detail: summary.problems.join("; ") })}</p>
            )}
          </div>
          <div className="flex flex-wrap gap-2 md:shrink-0 md:justify-end">
            {ok && (
              <Button
                ref={(element) => { if (element) openRefs.current.set(summary.id, element); else openRefs.current.delete(summary.id); }}
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled}
                aria-label={named(t("sandbox.item.open"), summary)}
                onClick={() => { setOutcome(null); setOpenId(summary.id); }}
              >
                <FolderOpen aria-hidden="true" />{t("sandbox.item.open")}
              </Button>
            )}
            {ok && button("duplicate", t("sandbox.item.duplicate"), Copy)}
            {ok && status === "active" && button("archive", t("sandbox.item.archive"), Archive)}
            {ok && status !== "active" && button("restore", t("sandbox.item.restore"), ArchiveRestore)}
            {ok && (status === "active" || status === "archived") && button("discard", t("sandbox.item.discard"), XCircle)}
            {asking !== summary.id && (
              <Button
                ref={(element) => { if (element) deleteRefs.current.set(summary.id, element); else deleteRefs.current.delete(summary.id); }}
                type="button"
                size="sm"
                variant="ghost"
                disabled={disabled}
                aria-label={named(t("sandbox.item.delete"), summary)}
                onClick={() => { setOutcome(null); setTyped(""); setAsking(summary.id); setFocus({ kind: "ask", id: summary.id }); }}
              >
                <Trash2 aria-hidden="true" />{t("sandbox.item.delete")}
              </Button>
            )}
          </div>
        </div>
        {asking === summary.id && (
          <div role="group" aria-labelledby={askId} className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
            <p id={askId} ref={(element) => { if (element) askRefs.current.set(summary.id, element); else askRefs.current.delete(summary.id); }} tabIndex={-1} className="break-words rounded font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("sandbox.delete.ask", { title: name })}</p>
            <div className="flex min-w-0 flex-col gap-1 sm:max-w-md">
              <Label htmlFor={`${askId}-typed`} className="text-sm">{t("sandbox.delete.typeTitle", { title: name })}</Label>
              <Input id={`${askId}-typed`} type="text" autoComplete="off" value={typed} className="h-11 sm:h-9" onChange={(event) => setTyped(event.target.value)} />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="destructive" className={WRAP} disabled={disabled || typed.trim() !== name} onClick={() => void act(summary, "delete")}>
                {working === "delete" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}{t("sandbox.delete.confirm")}
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => { setAsking(null); setTyped(""); setFocus({ kind: "delete", id: summary.id }); }}>{t("sandbox.delete.keep")}</Button>
            </div>
          </div>
        )}
      </li>
    );
  };

  return (
    <section aria-labelledby={`${uid}-title`} data-sandbox-alternatives="" className="space-y-4 rounded-2xl border border-layer bg-card p-4 shadow-sm sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h2 id={`${uid}-title`} className="flex items-center gap-2 text-lg font-semibold"><GitBranchPlus className="h-5 w-5 text-primary" aria-hidden="true" />{t("sandbox.section.title")}</h2>
          <p className="max-w-3xl text-sm text-muted-foreground">{t("sandbox.section.intro")}</p>
        </div>
        {!openId && (
          <div className="flex flex-wrap gap-2 sm:shrink-0">
            <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => { setOutcome(null); void load(); }}>
              {loading && summaries ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}{t("sandbox.section.refresh")}
            </Button>
            <Button ref={newRef} type="button" size="sm" aria-expanded={creating} disabled={creating} onClick={() => void openForm()}>
              <Plus aria-hidden="true" />{t("sandbox.section.new")}
            </Button>
          </div>
        )}
      </div>

      {openId ? (
        <SandboxView
          key={openId}
          book={book}
          branch={branch}
          sandboxId={openId}
          {...(language ? { language } : {})}
          alternatives={summaries ?? []}
          refreshKey={refreshKey}
          onBack={() => { const id = openId ?? ""; setOpenId(null); setFocus({ kind: "open", id }); void load(); }}
          onBookChanged={() => onChanged?.()}
        />
      ) : (
        <>
          {creating && (
            <form aria-labelledby={`${uid}-new`} data-sandbox-new="" noValidate className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-3 sm:p-4" onSubmit={(event) => void submit(event)}>
              <h3 id={`${uid}-new`} className="text-base font-semibold">{t("sandbox.create.title")}</h3>
              <div className="flex min-w-0 flex-col gap-1">
                <Label htmlFor={`${uid}-new-title`} className="text-sm font-medium">{t("sandbox.create.titleLabel")}</Label>
                <Input
                  ref={titleRef}
                  id={`${uid}-new-title`}
                  type="text"
                  autoComplete="off"
                  value={title}
                  placeholder={t("sandbox.create.titlePlaceholder")}
                  aria-invalid={titleProblem ? true : undefined}
                  aria-describedby={titleProblem ? `${uid}-new-title-problem` : undefined}
                  className="h-11 sm:h-9"
                  onChange={(event) => setTitle(event.target.value)}
                />
                {titleProblem && <p id={`${uid}-new-title-problem`} className="text-xs font-medium text-destructive">{titleProblem}</p>}
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <Label htmlFor={`${uid}-new-description`} className="text-sm font-medium">{t("sandbox.create.description")}</Label>
                <Textarea id={`${uid}-new-description`} rows={3} value={description} onChange={(event) => setDescription(event.target.value)} />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1">
                  <Label htmlFor={`${uid}-new-scope`} className="text-sm font-medium">{t("sandbox.create.scopeLabel")}</Label>
                  <Input id={`${uid}-new-scope`} type="text" autoComplete="off" value={label} aria-describedby={`${uid}-new-scope-hint`} className="h-11 sm:h-9" onChange={(event) => setLabel(event.target.value)} />
                  <p id={`${uid}-new-scope-hint`} className="text-xs text-muted-foreground">{t("sandbox.create.scopeHint")}</p>
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <Label htmlFor={`${uid}-new-chapter`} className="text-sm font-medium">{t("sandbox.create.chapter")}</Label>
                  <select id={`${uid}-new-chapter`} value={chapter} className={FIELD_CLASS} onChange={(event) => setChapter(event.target.value)}>
                    <option value="">{t("sandbox.create.noChapter")}</option>
                    {(chapters ?? []).map((choice) => (
                      <option key={choice.number} value={String(choice.number)}>{choice.title.trim() ? t("sandbox.create.chapterOption", { number: choice.number, title: choice.title }) : t("sandbox.create.chapterUntitled", { number: choice.number })}</option>
                    ))}
                  </select>
                </div>
              </div>
              {formError && <Alert variant="destructive"><AlertDescription className="break-words">{formError}</AlertDescription></Alert>}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" className={WRAP} disabled={saving}>
                  {saving ? <Loader2 className="animate-spin" aria-hidden="true" /> : <GitBranchPlus aria-hidden="true" />}{saving ? t("sandbox.create.creating") : t("sandbox.create.submit")}
                </Button>
                <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={closeForm}>{t("sandbox.create.cancel")}</Button>
              </div>
            </form>
          )}

          <div ref={outcomeRef} tabIndex={-1} className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {outcome?.kind === "error" ? (
              <Alert variant="destructive" data-sandbox-outcome="error">
                <AlertDescription className="space-y-2">
                  <p className="break-words">{outcomeText(outcome)}</p>
                  {outcome.error.kind === "conflict" && <Button type="button" size="sm" variant="outline" className="text-foreground" onClick={() => { setOutcome(null); void load(); }}><RotateCcw aria-hidden="true" />{t("sandbox.outcome.reload")}</Button>}
                </AlertDescription>
              </Alert>
            ) : (
              <p role="status" data-sandbox-outcome={outcome?.kind ?? ""} className={outcome ? "break-words text-sm font-medium" : "sr-only"}>{outcome ? outcomeText(outcome) : ""}</p>
            )}
          </div>

          {loadError && (
            <Alert variant="destructive">
              <AlertDescription className="space-y-2">
                <p className="break-words">{t("sandbox.section.loadFailed", { detail: loadError })}</p>
                <Button type="button" size="sm" variant="outline" className="text-foreground" disabled={loading} onClick={() => void load()}>{t("sandbox.section.retry")}</Button>
              </AlertDescription>
            </Alert>
          )}

          {summaries === null ? (
            loadError ? null : <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("sandbox.section.loading")}</p>
          ) : !summaries.length ? (
            <p className="max-w-3xl text-sm text-muted-foreground">{t("sandbox.section.empty")}</p>
          ) : (
            <>
              <fieldset className="flex min-w-0 flex-wrap items-center gap-2">
                <legend className="sr-only">{t("sandbox.filter.legend")}</legend>
                <span aria-hidden="true" className="text-sm font-medium">{t("sandbox.filter.legend")}</span>
                {(["all", "active", "aside"] as const).map((value) => (
                  <label key={value} className={filter === value ? "flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-primary bg-primary/5 px-3 text-sm sm:min-h-9" : "flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-layer px-3 text-sm sm:min-h-9"}>
                    <input type="radio" name={`${uid}-filter`} className="h-4 w-4 accent-primary" checked={filter === value} onChange={() => setFilter(value)} />
                    {t(`sandbox.filter.${value}`, { number: counts[value] })}
                  </label>
                ))}
              </fieldset>
              {!shown.length ? (
                <p className="text-sm text-muted-foreground">{t("sandbox.section.emptyFilter")}</p>
              ) : (
                <ol aria-label={t("sandbox.section.list")} className="space-y-2">{shown.map(item)}</ol>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

export default AlternativesSection;
