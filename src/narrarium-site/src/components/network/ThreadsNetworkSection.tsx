import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronRight, Loader2, Pencil, Share2, Waypoints } from "lucide-react";
import { compareGraphPositions, type GraphPosition } from "narrarium-engine";
import "@/i18n/network";
import { Button } from "@/components/ui/button";
import { RoleTag, StatusPair, useCapped } from "@/components/network/networkParts";
import { ThreadPointsEditor } from "@/components/network/ThreadPointsEditor";
import { ThreadsUpgrade } from "@/components/network/ThreadsUpgrade";
import { useNarrativeNetwork } from "@/network/useNarrativeNetwork";
import { matrixModel, placeLabel, type MatrixModel, type NetworkColumn, type NetworkData, type NetworkPoint } from "@/network/networkModel";
import { editableThreads, threadsNeedUpgrade } from "@/network/networkWrites";
import type { BookEntry } from "@/types/settings";

/** How many threads are listed before «Show all». */
const THREADS_SHOWN = 20;

export interface ThreadsNetworkSectionProps {
  book: BookEntry;
  branch: string;
  refreshKey: string;
  /** Accepted as `NetworkView` accepts it; the texts follow the interface. */
  language?: string;
  /** Whether the viewer may change the book (the author): the upgrade and the editor of the points. Default true. */
  canEdit?: boolean;
  /** Opens the planning view «Network» (the matrix, the graph, the checks). */
  onOpenNetwork?: () => void;
  /** Called after a write (the upgrade, the points of a thread): the Bible may read its files again. */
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
 * The threads of the book point by point, for the Bible: every thread of `bible/threads.md` (version 1 read as the engine reads it) with all its points in
 * reading order, the design of each apart from its prose, the points it shares with other threads, and the editor of its points. The old format is offered
 * the upgrade first; the matrix, the graph and the checks are in the planning view «Network».
 */
export function ThreadsNetworkSection({ book, branch, refreshKey, canEdit = true, onOpenNetwork, onWritten }: ThreadsNetworkSectionProps) {
  const { t } = useTranslation();
  const network = useNarrativeNetwork(book, branch, refreshKey);
  const { data, store } = network;
  const model = useMemo(() => (data ? matrixModel(data) : null), [data]);
  const editable = useMemo(() => (data ? editableThreads(data.threadsFile).kind === "ok" : false), [data]);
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

  return (
    <div data-network-threads className="flex min-w-0 flex-col gap-3">
      <p className="max-w-3xl text-sm text-muted-foreground">{t("network.threads.intro")}</p>
      {canEdit && store && data.threadsFile && threadsNeedUpgrade(data) && (
        <ThreadsUpgrade key={data.threadsFile.hash} store={store} file={data.threadsFile} repair={data.sources.threads.value.schemaVersion >= 2} onDone={written} onReload={network.reload} />
      )}
      {threadColumns.length === 0 && <p className="text-sm text-muted-foreground">{t("network.threads.empty")}</p>}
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
