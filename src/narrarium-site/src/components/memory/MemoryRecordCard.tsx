import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { BookOpen, Check, ChevronRight, Hammer, Layers, Loader2, RotateCcw, ShieldCheck, Shuffle, Target, Trash2, Clock, X, XCircle } from "lucide-react";
import "@/i18n/memory";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MemoryStatusBadge } from "@/components/memory/MemoryStatusBadge";
import { formatLocalDateTime } from "@/lib/formatDateTime";
import type { MemoryRunInfo } from "@/memory/memoryData";
import { memoryActions, type MemoryAction, type MemoryItem } from "@/memory/memoryModel";
import { actorWords, chaptersWords, eventTitle, givenBy, memoryEvents, otherAuthors, runWords } from "@/memory/memoryWords";
import type { MemoryStatusInput } from "@/memory/memoryActions";

/** What the inline form of a record asks: the reason, and what the engine asks for the status (the version kept, what implemented it, the evidence). */
export interface MemoryFormValues {
  reason: string;
  adaptation: string;
  changeset: string;
  candidate: string;
  evidence: string;
}

const EMPTY_FORM: MemoryFormValues = { reason: "", adaptation: "", changeset: "", candidate: "", evidence: "" };
/** The chapters a record links to one by one; beyond them, the list says the rest. */
const CHAPTER_LINKS = 8;

const ACTION_ICONS = { accepted: Check, adapted: Shuffle, rejected: XCircle, deferred: Clock, reopen: RotateCcw, implemented: Hammer, verified: ShieldCheck } as const;

export interface MemoryRecordCardProps {
  item: MemoryItem;
  runs: Readonly<Record<string, MemoryRunInfo>>;
  /** The group of similar ideas it belongs to: how many others, and who gave them. */
  similar?: { id: string; count: number; who: string[] };
  selected: boolean;
  onSelect: (key: string, selected: boolean) => void;
  /** A write is in flight: nothing else is written meanwhile. */
  busy: boolean;
  /** The journal can be written (it can be read). */
  writable: boolean;
  /** The journal and the archive can both be written (forgetting writes both). */
  forgettable: boolean;
  /** The inline form or confirmation open on this record. */
  open: MemoryAction | "forget" | null;
  onOpen: (action: MemoryAction | "forget" | null) => void;
  /** Carries out an action: the engine's refusal in its words, or `null`. */
  onAction: (action: MemoryAction, input: MemoryStatusInput) => Promise<string | null>;
  onForget: () => void;
  onShowSimilar?: (clusterId: string) => void;
  onOpenRun?: (runId: string) => void;
  onOpenChapter?: (number: number) => void;
  onPromote?: () => void;
}

/**
 * One record of the editorial memory: its text, its status in words, where it came from (who gave it, who asked, when, which run and round, what
 * it is about), why it stands where it stands, its history, the group of similar ideas it belongs to, and what the author may do with it.
 */
export function MemoryRecordCard({ item, runs, similar, selected, onSelect, busy, writable, forgettable, open, onOpen, onAction, onForget, onShowSimilar, onOpenRun, onOpenChapter, onPromote }: MemoryRecordCardProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const date = (iso: string | undefined) => (iso ? formatLocalDateTime(iso, language) : "");
  const [form, setForm] = useState<MemoryFormValues>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const askRef = useRef<HTMLParagraphElement | null>(null);

  useEffect(() => {
    setForm(EMPTY_FORM);
    setError(null);
    if (open === "forget") askRef.current?.focus();
  }, [open]);

  const named = (action: string) => t("editorialMemory.actions.named", { action: t(`editorialMemory.actions.${action}`), title: item.title });
  const close = (action: string) => {
    onOpen(null);
    buttons.current.get(action)?.focus();
  };
  const remember = (action: string) => (element: HTMLButtonElement | null) => {
    if (element) buttons.current.set(action, element);
    else buttons.current.delete(action);
  };

  const submit = async (event: FormEvent, action: MemoryAction) => {
    event.preventDefault();
    const needsReason = action !== "implemented" && action !== "verified";
    if (action === "adapted" && !form.adaptation.trim()) return setError(t("editorialMemory.form.adaptationRequired"));
    if (needsReason && !form.reason.trim()) return setError(t("editorialMemory.form.reasonRequired"));
    if (action === "implemented" && !form.changeset.trim() && !form.candidate.trim()) return setError(t("editorialMemory.form.implementedRequired"));
    setError(null);
    setSaving(true);
    const problem = await onAction(action, { reason: form.reason, adaptation: form.adaptation, changeset: form.changeset, candidate: form.candidate, evidence: form.evidence });
    setSaving(false);
    if (problem) setError(t("editorialMemory.form.refused", { detail: problem }));
  };

  const actions = memoryActions(item);
  const events = memoryEvents(item);
  const others = otherAuthors(t, item);
  const by = givenBy(t, item);
  const chapters = item.chapters;
  const titleId = `${id}-title`;
  const field = (name: keyof MemoryFormValues, label: string, options: { multiline?: boolean; hint?: string; required?: boolean; autoFocus?: boolean } = {}) => {
    const fieldId = `${id}-${name}`;
    const common = {
      id: fieldId,
      value: form[name],
      disabled: saving,
      "aria-required": options.required ? true : undefined,
      "aria-describedby": options.hint ? `${fieldId}-hint` : undefined,
      autoFocus: options.autoFocus,
    };
    return (
      <div className="space-y-1">
        <Label htmlFor={fieldId} className="text-xs font-medium">{label}</Label>
        {options.multiline
          ? <Textarea {...common} rows={2} className="min-h-[4rem]" onChange={(event) => setForm((now) => ({ ...now, [name]: event.target.value }))} />
          : <Input {...common} className="h-9" onChange={(event) => setForm((now) => ({ ...now, [name]: event.target.value }))} />}
        {options.hint && <p id={`${fieldId}-hint`} className="text-xs text-muted-foreground">{options.hint}</p>}
      </div>
    );
  };

  return (
    <li
      data-memory-record={item.key}
      data-memory-id={item.id}
      data-memory-status={item.status}
      data-memory-source={item.source}
      aria-labelledby={titleId}
      className="rounded-xl border border-layer bg-background/60 p-3 text-sm"
    >
      <div className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={selected}
          onChange={(event) => onSelect(item.key, event.target.checked)}
          aria-label={t("editorialMemory.actions.select", { title: item.title })}
          className="mt-1 h-4 w-4 shrink-0 accent-primary"
        />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between">
            <h3 id={titleId} className="min-w-0 break-words font-medium">{item.title}</h3>
            <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
              <MemoryStatusBadge status={item.status} reopened={item.reopened} />
              <span className="rounded-full border border-layer px-2 py-0.5 text-xs text-muted-foreground">
                {item.kind === "finding"
                  ? item.severity ? t("editorialMemory.findingSeverity", { severity: t(`editorialMemory.severity.${item.severity}`) }) : t("editorialMemory.kind.finding")
                  : t("editorialMemory.kind.idea")}
              </span>
              <span className="rounded-full border border-layer px-2 py-0.5 text-xs text-muted-foreground">{t(item.source === "archive" ? "editorialMemory.source.archive" : "editorialMemory.source.journal")}</span>
            </div>
          </div>

          {item.text && item.text !== item.title && <p className="whitespace-pre-wrap break-words">{item.text}</p>}

          <div className="space-y-1 text-xs text-muted-foreground">
            {by && <p className="break-words">{t("editorialMemory.provenance.by", { who: by })}{others.length > 0 && <> · {t("editorialMemory.provenance.alsoBy", { who: others.join(", ") })}</>}</p>}
            <p className="break-words">
              {[item.askedBy ? t(`editorialMemory.askedBy.${item.askedBy}`) : "", item.source === "archive" ? t("editorialMemory.provenance.archivedAt", { date: date(item.archivedAt) }) : t("editorialMemory.provenance.recorded", { date: date(item.recordedAt) })].filter(Boolean).join(" · ")}
            </p>
            {item.run && (
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 break-words">
                <span>{t("editorialMemory.provenance.run", { run: runWords(runs, item.run) })}{item.round ? `, ${t("editorialMemory.provenance.round", { round: item.round })}` : ""}</span>
                {onOpenRun && (
                  <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" aria-label={t("editorialMemory.provenance.openRunNamed", { title: item.title })} onClick={() => onOpenRun(item.run!)}>
                    {t("editorialMemory.provenance.openRun")}<ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                )}
              </p>
            )}
            {(item.target?.label || chapters.length > 0) && (
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 break-words">
                <span>{[item.target?.label ? t("editorialMemory.provenance.about", { target: item.target.label }) : "", chaptersWords(t, chapters)].filter(Boolean).join(" · ")}</span>
                {onOpenChapter && chapters.slice(0, CHAPTER_LINKS).map((number) => (
                  <Button key={number} type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => onOpenChapter(number)}>
                    <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />{t("editorialMemory.provenance.openChapter", { number })}
                  </Button>
                ))}
              </p>
            )}
            {item.targetRefs.length > 0 && <p className="break-all">{t("editorialMemory.provenance.refs", { list: item.targetRefs.join(", ") })}</p>}
          </div>

          <div className="space-y-1 text-sm">
            {item.why && <p className="break-words">{t("editorialMemory.body.why", { text: item.why })}</p>}
            {item.evidence && <p className="break-words">{t("editorialMemory.body.evidence", { text: item.evidence })}</p>}
            {item.risk && <p className="break-words text-muted-foreground">{t("editorialMemory.body.risk", { text: item.risk })}</p>}
            {item.changes && <p className="break-words text-muted-foreground">{t("editorialMemory.body.changes", { text: item.changes })}</p>}
            {item.adaptation && <p className="break-words">{t("editorialMemory.body.adaptation", { text: item.adaptation })}</p>}
            {item.reason && <p data-memory-reason="" className="break-words rounded-md border-l-2 border-layer pl-2 font-medium">{t("editorialMemory.body.reason", { text: item.reason })}</p>}
            {item.decidedBy && <p className="text-xs text-muted-foreground">{[t("editorialMemory.body.decidedBy", { who: actorWords(t, item.decidedBy) }), date(item.decidedAt)].filter(Boolean).join(" · ")}</p>}
            {item.implementedBy?.changeset && <p className="break-words text-xs">{t("editorialMemory.implementedBy.changeset", { id: item.implementedBy.changeset })}</p>}
            {item.implementedBy?.candidate && <p className="break-words text-xs">{t("editorialMemory.implementedBy.candidate", { id: item.implementedBy.candidate })}</p>}
            {item.verifiedBy && (
              <p className="break-words text-xs">
                {t("editorialMemory.verifiedBy", { who: actorWords(t, item.verifiedBy.by), date: date(item.verifiedBy.at) })}
                {item.verifiedBy.evidence ? ` — ${t("editorialMemory.body.evidence", { text: item.verifiedBy.evidence })}` : ""}
              </p>
            )}
            {item.problems.length > 0 && <p className="text-xs text-amber-800 dark:text-amber-300">{t("editorialMemory.recordProblems", { detail: item.problems.join("; ") })}</p>}
          </div>

          {similar && similar.count > 0 && (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t("editorialMemory.cluster.similar", { count: similar.count, who: similar.who.join(", ") })}</span>
              {onShowSimilar && (
                <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" aria-label={t("editorialMemory.cluster.showNamed", { title: item.title })} onClick={() => onShowSimilar(similar.id)}>
                  {t("editorialMemory.cluster.show")}
                </Button>
              )}
            </p>
          )}

          {events.length > 0 && (
            <details data-memory-history="" className="rounded-lg border border-layer px-3 py-2">
              <summary className="cursor-pointer text-xs font-medium">{t("editorialMemory.history.title", { count: events.length })}</summary>
              <ol className="mt-2 space-y-2">
                {events.map((event, index) => (
                  <li key={`${event.kind}-${event.at}-${index}`} data-memory-event={event.kind} className="space-y-0.5 border-l-2 border-layer pl-2 text-xs">
                    <p className="font-medium">{eventTitle(t, event)} <span className="font-normal text-muted-foreground">· {t("editorialMemory.history.meta", { who: actorWords(t, event.by), date: date(event.at) })}</span></p>
                    {event.reason && <p className="break-words">{t("editorialMemory.history.reason", { text: event.reason })}</p>}
                    {event.evidence && <p className="break-words">{t("editorialMemory.history.evidence", { text: event.evidence })}</p>}
                  </li>
                ))}
              </ol>
            </details>
          )}

          <div role="group" aria-label={t("editorialMemory.actions.group", { title: item.title })} className="flex flex-wrap gap-2">
            {actions.map((action) => {
              const Icon = ACTION_ICONS[action];
              return (
                <Button
                  key={action}
                  ref={remember(action)}
                  type="button"
                  size="sm"
                  variant={open === action ? "secondary" : "outline"}
                  disabled={busy || !writable}
                  aria-expanded={open === action}
                  aria-label={named(action)}
                  onClick={() => onOpen(open === action ? null : action)}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />{t(`editorialMemory.actions.${action}`)}
                </Button>
              );
            })}
            {onPromote && (
              <Button type="button" size="sm" variant="outline" aria-label={named("promote")} onClick={onPromote}>
                <Target className="h-4 w-4" aria-hidden="true" />{t("editorialMemory.actions.promote")}
              </Button>
            )}
            <Button
              ref={remember("forget")}
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy || !forgettable}
              aria-expanded={open === "forget"}
              aria-label={named("forget")}
              onClick={() => onOpen(open === "forget" ? null : "forget")}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />{t("editorialMemory.actions.forget")}
            </Button>
          </div>

          {open === "forget" && (
            <div role="group" aria-labelledby={`${id}-ask`} className="space-y-2 rounded-lg border border-destructive/40 p-3">
              <p id={`${id}-ask`} ref={askRef} tabIndex={-1} className="rounded font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("editorialMemory.forget.ask", { title: item.title })}</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={onForget}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />}{t("editorialMemory.forget.confirm")}
                </Button>
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => close("forget")}>{t("editorialMemory.forget.keep")}</Button>
              </div>
            </div>
          )}

          {open && open !== "forget" && (
            <form aria-label={named(open)} noValidate className="space-y-3 rounded-lg border border-layer p-3" onSubmit={(event) => void submit(event, open)}>
              {open === "adapted" && field("adaptation", t("editorialMemory.form.adaptation"), { multiline: true, required: true, autoFocus: true })}
              {open === "implemented" && (
                <div className="space-y-2">
                  <div className="grid gap-2 sm:grid-cols-2">
                    {field("changeset", t("editorialMemory.form.changeset"), { autoFocus: true })}
                    {field("candidate", t("editorialMemory.form.candidate"))}
                  </div>
                  <p className="text-xs text-muted-foreground">{t("editorialMemory.form.implementedHint")}</p>
                </div>
              )}
              {open === "verified" && field("evidence", t("editorialMemory.form.evidence"), { multiline: true, autoFocus: true })}
              {open === "implemented" || open === "verified"
                ? field("reason", t("editorialMemory.form.note"), { multiline: true })
                : field("reason", t("editorialMemory.form.reason"), { multiline: true, required: true, hint: t("editorialMemory.form.reasonHint"), autoFocus: open !== "adapted" })}
              {open === "reopen" && field("evidence", t("editorialMemory.form.newEvidence"), { multiline: true })}
              {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" disabled={saving || busy}>
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Check className="h-4 w-4" aria-hidden="true" />}
                  {t(`editorialMemory.form.confirm.${open}`)}
                </Button>
                <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => close(open)}>
                  <X className="h-4 w-4" aria-hidden="true" />{t("editorialMemory.form.cancel")}
                </Button>
              </div>
            </form>
          )}
        </div>
      </div>
    </li>
  );
}
