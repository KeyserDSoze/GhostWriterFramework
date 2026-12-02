import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Activity, AlertTriangle, Clock, Loader2, Network, ShieldAlert, Table2, Waypoints, type LucideIcon } from "lucide-react";
import type { CurvePerception } from "narrarium-engine";
import "@/i18n/network";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { NetworkCurve } from "@/components/network/NetworkCurve";
import { NetworkGraph } from "@/components/network/NetworkGraph";
import { NetworkImpact } from "@/components/network/NetworkImpact";
import { NetworkIssues } from "@/components/network/NetworkIssues";
import { NetworkMatrix } from "@/components/network/NetworkMatrix";
import { NetworkTimelines } from "@/components/network/NetworkTimelines";
import { ThreadPointsEditor } from "@/components/network/ThreadPointsEditor";
import { ThreadsUpgrade } from "@/components/network/ThreadsUpgrade";
import { StableIdsAction } from "@/components/network/StableIdsAction";
import { useNarrativeNetwork } from "@/network/useNarrativeNetwork";
import { editableThreads, threadsNeedUpgrade, type NetworkLoopTarget } from "@/network/networkWrites";
import type { BookEntry } from "@/types/settings";
import { cn } from "@/lib/utils";

export type NetworkTabKey = "matrix" | "graph" | "timelines" | "issues" | "curve" | "impact";
export const NETWORK_TABS: readonly NetworkTabKey[] = Object.freeze(["matrix", "graph", "timelines", "issues", "curve", "impact"]);
const TAB_ICONS: Record<NetworkTabKey, LucideIcon> = { matrix: Table2, graph: Waypoints, timelines: Clock, issues: ShieldAlert, curve: Activity, impact: Network };
const NO_VOLUMES: ReadonlyArray<{ uid: string; title: string }> = Object.freeze([]);
const NO_PERCEPTIONS: readonly CurvePerception[] = Object.freeze([]);

export interface NetworkViewProps {
  book: BookEntry;
  branch: string;
  /** Changes when the book changes (a step of the autopilot, a sync, the page coming back into view): the network is read again. */
  refreshKey: string;
  /** The language of the texts the engine writes (the issues) and of the numbers; the interface's when absent. */
  language?: string;
  /** Shows the entry of a chapter in the Synopsis. */
  onOpenChapter?: (number: number) => void;
  /** Starts an editorial run on an issue («Start a loop», «Propose a solution»): the buttons are shown only when it is given. */
  onStartLoop?: (target: NetworkLoopTarget) => void;
  /** Whether the viewer may change the book (the author): the conversion of the old threads, the editor of a thread and its points, and «Mark intentional». Default true. */
  canEdit?: boolean;
  /** The view shown first. */
  initialTab?: NetworkTabKey;
  /** The volumes of the saga in reading order (this book included), when the book belongs to one: the reading order spans them. */
  volumes?: ReadonlyArray<{ uid: string; title: string }>;
  /** What simulated and real readers perceived of the chapters, for the curve (always indicative). */
  perceived?: readonly CurvePerception[];
  /** Called after the network wrote to the book (a thread and its points, an intentional exception): the host may read its own files again. */
  onWritten?: () => void;
}

/**
 * The planning view «Network» of a book: one structure, the engine's narrative graph, read from the files, feeds six views — the matrix of threads and
 * arcs by chapter, the explorer of the graph, the timelines of knowledge and causes, the issues of the deterministic checks, the indicative curve and the
 * preview of the impact of a change. A book without threads shows what it has; a threads file the engine cannot read is said with its problems, and
 * nothing writes over it; one in the old format is offered its conversion to the multi-point format, which the author confirms.
 */
export function NetworkView({ book, branch, refreshKey, language: languageProp, onOpenChapter, onStartLoop, canEdit = true, initialTab = "matrix", volumes = NO_VOLUMES, perceived = NO_PERCEPTIONS, onWritten }: NetworkViewProps) {
  const { t, i18n } = useTranslation();
  const language = languageProp || i18n.resolvedLanguage || i18n.language || "en";
  const network = useNarrativeNetwork(book, branch, refreshKey, volumes);
  const [tab, setTab] = useState<NetworkTabKey>(initialTab);
  const [editing, setEditing] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const titleId = useId();
  const tabsId = useId();
  const { data, store } = network;
  // The threads file as the editor and «Mark intentional» may change it: read whole by the engine.
  const editable = useMemo(() => (data ? editableThreads(data.threadsFile).kind === "ok" : false), [data]);

  const reload = () => {
    setNotice("");
    network.reload();
  };
  const written = (text: string) => {
    setNotice(text);
    network.reload();
    onWritten?.();
  };

  return (
    <section data-network aria-labelledby={titleId} className="flex min-w-0 max-w-full flex-col gap-4">
      <header className="min-w-0 space-y-1">
        <h2 id={titleId} className="flex items-center gap-2 text-xl font-semibold"><Waypoints className="h-5 w-5 text-primary" aria-hidden="true" />{t("network.title")}</h2>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("network.intro")}</p>
      </header>

      {network.state === "loading" && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("network.loading")}</p>
      )}
      {network.error && (
        <Alert variant={data ? "default" : "destructive"}>
          <AlertDescription className="flex flex-wrap items-center gap-3">
            {t(network.error === "missing" ? "network.missingCopy" : "network.failed")}
            <Button type="button" size="sm" variant="outline" onClick={reload}>{t("network.retry")}</Button>
          </AlertDescription>
        </Alert>
      )}

      {data && (
        <>
          {network.refreshing && <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />{t("network.refreshing")}</p>}
          <FileProblems problems={data.sources.problems} graphProblems={data.graph.problems} />
          {canEdit && store && data.threadsFile && threadsNeedUpgrade(data) && (
            <ThreadsUpgrade key={data.threadsFile.hash} store={store} file={data.threadsFile} sources={data.sources} onDone={written} onReload={reload} />
          )}
          {canEdit && store && <StableIdsAction store={store} refreshKey={refreshKey} onDone={() => { network.reload(); onWritten?.(); }} />}
          <NetworkTabs id={tabsId} selected={tab} onSelect={setTab} />
          <div role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-tab-${tab}`} tabIndex={0} className="min-w-0 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {tab === "matrix" && (
              <NetworkMatrix
                data={data}
                bookId={book.id}
                canEditThreads={canEdit && Boolean(store) && editable}
                onEditThread={setEditing}
                onOpenChapter={onOpenChapter}
              />
            )}
            {tab === "graph" && <NetworkGraph data={data} bookId={book.id} />}
            {tab === "timelines" && <NetworkTimelines data={data} language={language} />}
            {tab === "issues" && (
              <NetworkIssues
                data={data}
                store={store}
                language={language}
                canEdit={canEdit && editable}
                onStartLoop={onStartLoop}
                onWritten={written}
                onReload={reload}
              />
            )}
            {tab === "curve" && <NetworkCurve data={data} language={language} perceived={perceived} />}
            {tab === "impact" && <NetworkImpact data={data} bookId={book.id} />}
          </div>
          {editing && store && data.threadsFile && (
            <ThreadPointsEditor
              key={editing}
              data={data}
              store={store}
              threadId={editing}
              onClose={() => setEditing(null)}
              onSaved={(text) => { setEditing(null); written(text); }}
              onReload={() => { setEditing(null); reload(); }}
            />
          )}
        </>
      )}
      <p role="status" className={cn("text-sm", notice ? "font-medium" : "sr-only")}>{notice}</p>
    </section>
  );
}

/** The views of the network as a tablist: the arrows, Home and End move between them (and select them); only the selected tab is in the tab order. */
function NetworkTabs({ id, selected, onSelect }: { id: string; selected: NetworkTabKey; onSelect: (tab: NetworkTabKey) => void }) {
  const { t } = useTranslation();
  const buttons = useRef(new Map<NetworkTabKey, HTMLButtonElement>());
  const index = Math.max(0, NETWORK_TABS.indexOf(selected));
  const move = (to: number) => {
    const next = NETWORK_TABS[(to + NETWORK_TABS.length) % NETWORK_TABS.length];
    onSelect(next);
    buttons.current.get(next)?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const keys: Record<string, () => void> = { ArrowRight: () => move(index + 1), ArrowLeft: () => move(index - 1), Home: () => move(0), End: () => move(NETWORK_TABS.length - 1) };
    const action = keys[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };
  return (
    <div role="tablist" aria-label={t("network.tabs.label")} className="-mx-1 flex max-w-full gap-1 overflow-x-auto border-b px-1">
      {NETWORK_TABS.map((key) => {
        const active = key === selected;
        const Glyph = TAB_ICONS[key];
        return (
          <button
            key={key}
            ref={(element) => {
              if (element) buttons.current.set(key, element);
              else buttons.current.delete(key);
            }}
            id={`${id}-tab-${key}`}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={`${id}-panel`}
            tabIndex={active ? 0 : -1}
            onClick={() => onSelect(key)}
            onKeyDown={onKeyDown}
            className={cn(
              "-mb-px inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            <Glyph className="h-4 w-4" aria-hidden="true" />
            {t(`network.tabs.${key}`)}
          </button>
        );
      })}
    </div>
  );
}

/** What could not be read of the files (the engine says it in English), so that an empty cell is never mistaken for a missing point. */
function FileProblems({ problems, graphProblems }: { problems: ReadonlyArray<{ path: string; problems: string[] }>; graphProblems: readonly string[] }) {
  const { t } = useTranslation();
  if (!problems.length && !graphProblems.length) return null;
  const shown = problems.slice(0, 6);
  return (
    <Alert role="note">
      <AlertDescription className="space-y-1 text-sm">
        <p className="flex items-center gap-2 font-medium"><AlertTriangle className="h-4 w-4" aria-hidden="true" />{t(problems.length ? "network.filesProblems" : "network.graphProblems")}</p>
        <ul className="list-disc space-y-0.5 pl-5" lang="en">
          {shown.map((entry) => <li key={entry.path}><code className="break-all">{entry.path}</code>: {entry.problems.slice(0, 3).join("; ")}</li>)}
          {graphProblems.slice(0, 3).map((problem) => <li key={problem}>{problem}</li>)}
        </ul>
        {problems.length > shown.length && <p className="text-xs text-muted-foreground">{t("network.more", { number: problems.length - shown.length })}</p>}
      </AlertDescription>
    </Alert>
  );
}
