import { useId, useMemo, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronRight, Loader2, Pencil, Plus, Share2, Waypoints } from "lucide-react";
import { NARRATIVE_THREAD_KINDS, NARRATIVE_THREAD_PRIORITIES, compareGraphPositions, type BookStore, type GraphPosition } from "narrarium-engine";
import "@/i18n/network";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RoleTag, SelectField, StatusPair, useCapped } from "@/components/network/networkParts";
import { ThreadPointsEditor } from "@/components/network/ThreadPointsEditor";
import { ThreadsUpgrade } from "@/components/network/ThreadsUpgrade";
import { useNarrativeNetwork } from "@/network/useNarrativeNetwork";
import { matrixModel, placeLabel, type MatrixModel, type NetworkColumn, type NetworkData, type NetworkFile, type NetworkPoint } from "@/network/networkModel";
import { addThread, editableThreads, threadsNeedUpgrade, type NetworkWriteFailure, type ThreadFields } from "@/network/networkWrites";
import type { BookEntry } from "@/types/settings";

/** How many threads are listed before «Show all». */
const THREADS_SHOWN = 20;

export interface ThreadsNetworkSectionProps {
  book: BookEntry;
  branch: string;
  refreshKey: string;
  /** Accepted as `NetworkView` accepts it; the texts follow the interface. */
  language?: string;
  /** Whether the viewer may change the book (the author): a new thread, the editor of a thread and its points, and the conversion of the old threads. Default true. */
  canEdit?: boolean;
  /** Opens the planning view «Network» (the matrix, the graph, the checks). */
  onOpenNetwork?: () => void;
  /** Called after a write (a new thread, a thread and its points, the conversion): the Bible may read its files again. */
  onWritten?: () => void;
}

/** The points of a thread in reading order: the ones of this book by their place, then the ones of other books, then the ones placed nowhere. */
function pointsInOrder(data: NetworkData, model: MatrixModel, column: NetworkColumn): NetworkPoint[] {
  const rank = (point: NetworkPoint) => (point.placement === "external" ? 1 : point.placement === "unplaced" ? 2 : 0);
  const at = new Map<string, GraphPosition | undefined>();
  const positionOf = (point: NetworkPoint) => {
    if (!at.has(point.edgeId)) at.set(point.edgeId, rank(point) === 0 ? data.order.position(point.target) : undefined);
    return at.get(point.edgeId);
  };
  return model.points
    .filter((point) => point.column === column.ref)
    .sort((left, right) => {
      const byRank = rank(left) - rank(right);
      if (byRank) return byRank;
      const a = positionOf(left);
      const b = positionOf(right);
      return (a && b ? compareGraphPositions(a, b) : 0) || (left.edgeId < right.edgeId ? -1 : left.edgeId > right.edgeId ? 1 : 0);
    });
}

/**
 * The threads of the book point by point, for the Bible: every thread of `bible/threads.md` with all its points in reading order, the design of each apart
 * from its prose, the points it shares with other threads, the editor of a thread and its points, and a new thread. A file the engine cannot read is said
 * with its problems, and nothing writes over it; one in the old format is offered its conversion to the multi-point format, which the author confirms. The
 * matrix, the graph and the checks are in the planning view «Network».
 */
export function ThreadsNetworkSection({ book, branch, refreshKey, canEdit = true, onOpenNetwork, onWritten }: ThreadsNetworkSectionProps) {
  const { t } = useTranslation();
  const network = useNarrativeNetwork(book, branch, refreshKey);
  const { data, store } = network;
  const model = useMemo(() => (data ? matrixModel(data) : null), [data]);
  const threads = useMemo(() => (data ? editableThreads(data.threadsFile) : null), [data]);
  const editable = threads?.kind === "ok";
  const threadColumns = useMemo(() => model?.columns.filter((column) => column.type === "thread") ?? [], [model]);
  const { shown, more } = useCapped(threadColumns, THREADS_SHOWN);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const written = (text: string) => {
    setNotice(text);
    network.reload();
    onWritten?.();
  };

  if (!data || !model) {
    if (network.state === "loading") return <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("network.loading")}</p>;
    return <p role="alert" className="text-sm text-destructive">{t(network.error === "missing" ? "network.missingCopy" : "network.failed")}</p>;
  }

  const toggle = (ref: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(ref)) next.delete(ref);
      else next.add(ref);
      return next;
    });
  // A new thread is listed open, with the way to give it its points.
  const added = (id: string, title: string) => {
    setOpen((current) => new Set(current).add(`thread:${id}`));
    written(t("network.threads.add.added", { thread: title }));
  };

  return (
    <div data-network-threads className="flex min-w-0 flex-col gap-3">
      <p className="max-w-3xl text-sm text-muted-foreground">{t("network.threads.intro")}</p>
      {threads?.kind === "problems" && (
        <Alert variant="destructive">
          <AlertDescription className="space-y-1">
            <p className="font-medium">{t("network.threads.unreadable")}</p>
            <ul className="list-disc space-y-0.5 pl-5 text-sm" lang="en">{threads.problems.slice(0, 5).map((problem) => <li key={problem} className="break-words">{problem}</li>)}</ul>
          </AlertDescription>
        </Alert>
      )}
      {canEdit && store && data.threadsFile && threadsNeedUpgrade(data) && (
        <ThreadsUpgrade key={data.threadsFile.hash} store={store} file={data.threadsFile} sources={data.sources} onDone={written} onReload={() => { setNotice(""); network.reload(); }} />
      )}
      {editable && threadColumns.length === 0 && <p className="text-sm text-muted-foreground">{t("network.threads.empty")}</p>}
      <ul className="flex min-w-0 flex-col gap-2">
        {shown.map((column) => (
          <ThreadItem
            key={column.ref}
            data={data}
            model={model}
            column={column}
            open={open.has(column.ref)}
            onToggle={() => toggle(column.ref)}
            onEdit={canEdit && store && editable ? () => setEditing(column.id) : undefined}
          />
        ))}
      </ul>
      {more}
      {canEdit && store && editable && <NewThreadForm store={store} file={data.threadsFile} onAdded={added} onReload={() => { setNotice(""); network.reload(); }} />}
      {onOpenNetwork && <Button type="button" size="sm" variant="outline" className="self-start" onClick={onOpenNetwork}><Waypoints className="h-4 w-4" aria-hidden="true" />{t("network.threads.openNetwork")}</Button>}
      <p role="status" className={notice ? "text-sm font-medium" : "sr-only"}>{notice}</p>
      {editing && store && data.threadsFile && (
        <ThreadPointsEditor
          key={editing}
          data={data}
          store={store}
          threadId={editing}
          onClose={() => setEditing(null)}
          onSaved={(text) => { setEditing(null); written(text); }}
          onReload={() => { setEditing(null); setNotice(""); network.reload(); }}
        />
      )}
    </div>
  );
}

type NewThread = Pick<ThreadFields, "title" | "kind" | "priority">;
const NEW_THREAD: NewThread = { title: "", kind: "setup", priority: "important" };

/** A new thread of the book, written at once: its title, its kind and its priority. It is open and has no point yet: its editor gives them. */
function NewThreadForm({ store, file, onAdded, onReload }: { store: BookStore; file: NetworkFile | null; onAdded: (id: string, title: string) => void; onReload: () => void }) {
  const { t } = useTranslation();
  const id = useId();
  const [fields, setFields] = useState<NewThread>(NEW_THREAD);
  const [phase, setPhase] = useState<{ kind: "idle" | "saving" | "missing" } | NetworkWriteFailure>({ kind: "idle" });
  const saving = phase.kind === "saving";
  const title = fields.title.trim();
  const titleRef = useRef<HTMLInputElement | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    // A thread without a title is not written: the form says so, and the title takes the focus.
    if (!title) {
      setPhase({ kind: "missing" });
      titleRef.current?.focus();
      return;
    }
    setPhase({ kind: "saving" });
    const outcome = await addThread(store, file, { ...fields, title });
    if (outcome.kind !== "added") {
      setPhase(outcome);
      return;
    }
    setFields(NEW_THREAD);
    setPhase({ kind: "idle" });
    onAdded(outcome.id, title);
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="flex min-w-0 flex-col gap-2">
      <fieldset className="min-w-0 rounded-lg border border-dashed p-3">
        <legend className="px-1 text-sm font-medium">{t("network.threads.add.legend")}</legend>
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-end">
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor={`${id}-title`} className="text-xs font-medium">{t("network.threads.add.title")}</Label>
            <Input ref={titleRef} id={`${id}-title`} value={fields.title} autoComplete="off" disabled={saving} aria-invalid={phase.kind === "missing" || undefined} aria-describedby={phase.kind === "missing" ? `${id}-missing` : undefined} className="h-11 sm:h-9" onChange={(event) => { setFields({ ...fields, title: event.target.value }); if (phase.kind === "missing") setPhase({ kind: "idle" }); }} />
          </div>
          <SelectField id={`${id}-kind`} label={t("network.threads.add.kind")} value={fields.kind} onChange={(value) => setFields({ ...fields, kind: value as NewThread["kind"] })}>
            {NARRATIVE_THREAD_KINDS.map((kind) => <option key={kind} value={kind}>{t(`network.threadKinds.${kind}`)}</option>)}
          </SelectField>
          <SelectField id={`${id}-priority`} label={t("network.threads.add.priority")} value={fields.priority} onChange={(value) => setFields({ ...fields, priority: value as NewThread["priority"] })}>
            {NARRATIVE_THREAD_PRIORITIES.map((priority) => <option key={priority} value={priority}>{t(`network.priorities.${priority}`)}</option>)}
          </SelectField>
        </div>
        <Button type="submit" size="sm" variant="outline" className="mt-3 [@media(pointer:coarse)]:min-h-11" disabled={saving}>
          {saving ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
          {t("network.threads.add.submit")}
        </Button>
        {phase.kind === "missing" && <p id={`${id}-missing`} role="alert" className="mt-2 text-xs font-medium text-destructive">{t("network.threads.add.missing")}</p>}
      </fieldset>
      {phase.kind === "conflict" && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center gap-3">
            {t("network.conflict")}
            <Button type="button" size="sm" variant="outline" onClick={() => { setPhase({ kind: "idle" }); onReload(); }}>{t("network.reload")}</Button>
          </AlertDescription>
        </Alert>
      )}
      {phase.kind === "refused" && (
        <Alert variant="destructive">
          <AlertDescription>
            <p className="font-medium">{t("network.threads.add.invalid")}</p>
            <ul className="mt-1 list-disc pl-5 text-sm" lang="en">{phase.problems.slice(0, 8).map((problem) => <li key={problem} className="break-words">{problem}</li>)}</ul>
          </AlertDescription>
        </Alert>
      )}
      {phase.kind === "failed" && <Alert variant="destructive"><AlertDescription>{t("network.writeFailed", { error: phase.message })}</AlertDescription></Alert>}
    </form>
  );
}

function ThreadItem({ data, model, column, open, onToggle, onEdit }: { data: NetworkData; model: MatrixModel; column: NetworkColumn; open: boolean; onToggle: () => void; onEdit?: () => void }) {
  const { t } = useTranslation();
  const listId = useId();
  const points = useMemo(() => pointsInOrder(data, model, column), [data, model, column]);
  const threadTitle = (id: string) => data.sources.threads.value.threads.find((thread) => thread.id === id)?.title ?? id;
  const details = [t(`network.threadKinds.${column.kind}`), column.priority ? t(`network.priorities.${column.priority}`) : "", column.status ? t(`network.threadStatuses.${column.status}`) : ""].filter(Boolean).join(" · ");
  return (
    <li className="min-w-0 rounded-lg border p-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open && points.length ? listId : undefined}
        onClick={onToggle}
        className="flex w-full min-w-0 items-start gap-2 rounded-md p-1 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11"
      >
        {open ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
        <span className="flex min-w-0 flex-col">
          <span className="break-words text-sm font-medium">{column.label}</span>{" "}
          <span className="text-xs text-muted-foreground">{details} · {t("network.threads.points", { count: points.length })}</span>
        </span>
      </button>
      {open && (
        <div className="mt-2 flex min-w-0 flex-col gap-2 pl-6">
          {points.length === 0 ? <p className="text-sm text-muted-foreground">{t("network.threads.noPoints")}</p> : (
            <ol id={listId} aria-label={t("network.threads.pointsOf", { thread: column.label })} className="flex min-w-0 flex-col gap-1.5">
              {points.map((point) => (
                <li key={point.edgeId} data-network-role={point.role} className="flex min-w-0 flex-col gap-0.5 border-l-2 pl-2 text-sm">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <RoleTag role={point.role} className="font-medium" />
                    <span className="text-xs text-muted-foreground">{placeLabel(t, data, point.target)}</span>
                    {point.sharedFrom && <span className="inline-flex items-center gap-0.5 text-xs text-muted-foreground"><Share2 className="h-3 w-3" aria-hidden="true" />{t("network.panel.shared", { thread: threadTitle(point.sharedFrom) })}</span>}
                  </span>
                  {point.label && <span className="whitespace-pre-line break-words">{point.label}</span>}
                  <StatusPair design={point.designStatus} prose={point.proseStatus} />
                </li>
              ))}
            </ol>
          )}
          {onEdit && <Button type="button" size="sm" variant="outline" className="self-start" onClick={onEdit}><Pencil className="h-4 w-4" aria-hidden="true" />{t("network.panel.edit", { thread: column.label })}</Button>}
        </div>
      )}
    </li>
  );
}
