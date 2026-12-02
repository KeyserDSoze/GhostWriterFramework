import { useCallback, useId, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ExternalLink, Locate } from "lucide-react";
import { GRAPH_DEPTH_MAX, GRAPH_PAGE_MAX, type GraphEdge } from "narrarium-engine";
import "@/i18n/network";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SelectField } from "@/components/network/networkParts";
import { canonHrefOf, chapterHref, nodeLabels, placeOf, refLabel, type NetworkData } from "@/network/networkModel";
import { EXPLORER_NODES_MAX, edgeGroup, explorerView, searchNodes, type ExplorerView } from "@/network/networkInsights";
import { cn } from "@/lib/utils";

const WIDTH = 640;
const HEIGHT = 440;
const GROUPS = ["thread", "arc", "causal", "knowledge", "structure"] as const;
const DASH: Record<(typeof GROUPS)[number], string | undefined> = { thread: undefined, arc: "8 4", causal: "2 4", knowledge: "10 4 2 4", structure: "1 6" };

/**
 * The explorer of the graph: a node in focus and what is linked to it, one to four levels away (`incomingOutgoing`), drawn as a small diagram of plain
 * SVG and said as a list of links (the same, for whoever does not see the drawing). Never more than a bounded number of nodes at once: how many are left
 * out is said. The arrows go from the source to the target; the kinds of links differ by their dash, and the list names each kind in words.
 */
export function NetworkGraph({ data, bookId }: { data: NetworkData; bookId: string }) {
  const { t } = useTranslation();
  const id = useId();
  const [query, setQuery] = useState("");
  const [focus, setFocus] = useState<string | null>(null);
  const [depth, setDepth] = useState(1);
  const labels = useMemo(() => nodeLabels(t, data), [t, data]);
  const label = useCallback((ref: string) => labels.get(ref) ?? refLabel(t, data, ref), [labels, t, data]);
  const found = useMemo(() => searchNodes(data, query, label), [data, query, label]);
  const view = useMemo(() => (focus ? explorerView(data, focus, depth, label) : null), [data, focus, depth, label]);

  const pageOf = (ref: string): string | undefined => {
    const node = data.nodes.get(ref);
    if (node?.kind === "chapter" || node?.kind === "scene") return chapterHref(bookId, placeOf(data, ref)?.chapter);
    return canonHrefOf(bookId, node);
  };
  const kindText = (edge: GraphEdge) => (edge.kind === "knowledge" && typeof edge.attributes?.state === "string" ? t(`network.knowledgeStates.${edge.attributes.state}`) : t(`network.edgeKinds.${edge.kind}`, { defaultValue: edge.kind }));

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <p className="max-w-3xl text-sm text-muted-foreground">{t("network.graph.intro", { max: EXPLORER_NODES_MAX })}</p>
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-[minmax(0,24rem)_10rem]">
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor={`${id}-search`} className="text-xs font-medium">{t("network.graph.search")}</Label>
          <Input id={`${id}-search`} type="search" autoComplete="off" value={query} aria-describedby={`${id}-search-hint`} className="h-11 sm:h-9" onChange={(event) => setQuery(event.target.value)} />
          <p id={`${id}-search-hint`} className="text-xs text-muted-foreground">{t("network.graph.searchHint")}</p>
        </div>
        <SelectField id={`${id}-depth`} label={t("network.graph.depth")} value={String(depth)} onChange={(value) => setDepth(Number(value))}>
          {Array.from({ length: GRAPH_DEPTH_MAX }, (_, index) => index + 1).map((level) => <option key={level} value={level}>{level}</option>)}
        </SelectField>
      </div>
      {found.items.length > 0 && (
        <ul aria-label={t("network.graph.results")} className="flex flex-wrap gap-2">
          {found.items.map((node) => (
            <li key={node.id}>
              <button type="button" aria-label={t("network.graph.focusOn", { label: node.label })} aria-pressed={focus === node.id} onClick={() => setFocus(node.id)} className={cn("inline-flex min-h-9 items-center gap-1 rounded-md border px-2 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11", focus === node.id && "border-primary bg-muted")}>
                <Locate className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{node.label}</span>
                <span className="text-xs text-muted-foreground">· {t(`network.nodeKinds.${node.kind}`, { defaultValue: node.kind })}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {query.trim() && found.items.length === 0 && <p className="text-sm text-muted-foreground">{t("network.graph.noResults")}</p>}
      {found.more > 0 && <p className="text-xs text-muted-foreground">{t("network.graph.moreResults", { number: found.more })}</p>}

      {!view ? <p className="text-sm text-muted-foreground">{t("network.graph.pickFirst")}</p> : (
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm font-medium">{t("network.graph.focus", { label: label(view.focus) })}</p>
            {pageOf(view.focus) && <Link to={pageOf(view.focus)!} className="inline-flex min-h-9 items-center gap-1 text-sm underline underline-offset-4 [@media(pointer:coarse)]:min-h-11"><ExternalLink className="h-4 w-4" aria-hidden="true" />{t("network.graph.openPage", { label: label(view.focus) })}</Link>}
          </div>
          <p role="status" data-testid="network-graph-shown" data-shown={view.nodes.length} data-total={view.total} className="text-sm text-muted-foreground">
            {t("network.graph.shown", { shown: view.nodes.length, total: view.total })}
            {view.hidden > 0 && <span className="block">{t("network.graph.hidden", { number: view.hidden })}</span>}
            {view.truncated && <span className="block">{t("network.graph.truncated", { number: GRAPH_PAGE_MAX })}</span>}
          </p>
          <Legend />
          <Diagram view={view} label={label} />
          <EdgeList title={t("network.graph.incoming")} edges={view.incoming} label={label} kindText={kindText} onFocus={setFocus} />
          <EdgeList title={t("network.graph.outgoing")} edges={view.outgoing} label={label} kindText={kindText} onFocus={setFocus} />
        </div>
      )}
    </div>
  );
}

function Legend() {
  const { t } = useTranslation();
  return (
    <div className="text-xs">
      <p className="font-medium">{t("network.graph.legend")}</p>
      <p className="text-muted-foreground">{t("network.graph.direction")}</p>
      <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
        {GROUPS.map((group) => (
          <li key={group} className="inline-flex items-center gap-1.5">
            <svg width="28" height="8" aria-hidden="true" className="text-foreground"><line x1="0" x2="28" y1="4" y2="4" stroke="currentColor" strokeWidth="2" strokeDasharray={DASH[group]} /></svg>
            {t(`network.graph.groups.${group}`)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A radial drawing: the focus in the middle, each level on a ring around it. Drawn at its own size (the text is never scaled down): it scrolls sideways when the screen is narrower. */
function Diagram({ view, label }: { view: ExplorerView; label: (ref: string) => string }) {
  const { t } = useTranslation();
  const markerId = `${useId().replace(/:/g, "")}-arrow`;
  const positions = new Map<string, { x: number; y: number }>();
  const levels = Math.max(1, ...view.nodes.map((node) => node.level));
  const radius = Math.min(WIDTH, HEIGHT) / 2 - 40;
  const byLevel = new Map<number, string[]>();
  for (const node of view.nodes) byLevel.set(node.level, [...(byLevel.get(node.level) ?? []), node.id]);
  for (const [level, ids] of byLevel) {
    ids.forEach((nodeId, index) => {
      if (level === 0) {
        positions.set(nodeId, { x: WIDTH / 2, y: HEIGHT / 2 });
        return;
      }
      const angle = (index / ids.length) * Math.PI * 2 + level * 0.35 - Math.PI / 2;
      const ring = (radius * level) / levels;
      positions.set(nodeId, { x: WIDTH / 2 + Math.cos(angle) * ring * 1.35, y: HEIGHT / 2 + Math.sin(angle) * ring });
    });
  }
  const edges = [...view.incoming, ...view.outgoing];
  const short = (text: string) => (text.length > 18 ? `${text.slice(0, 17)}…` : text);
  return (
    <div className="max-w-full overflow-x-auto rounded-md border">
      <svg role="img" aria-label={t("network.graph.diagram", { nodes: view.nodes.length, edges: edges.length, label: label(view.focus) })} width={WIDTH} height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="block">
        <defs>
          <marker id={markerId} viewBox="0 0 10 10" refX="16" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" className="fill-muted-foreground" />
          </marker>
        </defs>
        {edges.map((edge) => {
          const from = positions.get(edge.source);
          const to = positions.get(edge.target);
          if (!from || !to) return null;
          return <line key={edge.id} x1={from.x} y1={from.y} x2={to.x} y2={to.y} className="stroke-muted-foreground" strokeWidth={1.5} strokeDasharray={DASH[edgeGroup(edge)]} markerEnd={`url(#${markerId})`} />;
        })}
        {view.nodes.map((node) => {
          const at = positions.get(node.id);
          if (!at) return null;
          const name = label(node.id);
          return (
            <g key={node.id} data-network-graph-node={node.id}>
              <title>{`${name} · ${t("network.graph.level", { level: node.level })}`}</title>
              <circle cx={at.x} cy={at.y} r={node.level === 0 ? 9 : 6} className={node.level === 0 ? "fill-primary" : "fill-background stroke-foreground"} strokeWidth={1.5} />
              <text x={at.x} y={at.y + (node.level === 0 ? 24 : 20)} textAnchor="middle" className="fill-foreground text-xs">{short(name)}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function EdgeList({ title, edges, label, kindText, onFocus }: { title: string; edges: GraphEdge[]; label: (ref: string) => string; kindText: (edge: GraphEdge) => string; onFocus: (ref: string) => void }) {
  const { t } = useTranslation();
  const node = (ref: string) => (
    <button type="button" onClick={() => onFocus(ref)} className="font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{label(ref)}</button>
  );
  return (
    <section className="min-w-0 space-y-1">
      <h4 className="text-sm font-semibold">{title}</h4>
      {edges.length === 0 ? <p className="text-sm text-muted-foreground">{t("network.graph.noLinks")}</p> : (
        <ul aria-label={title} className="flex min-w-0 flex-col gap-1 text-sm">
          {edges.map((edge) => (
            <li key={edge.id} className="break-words">
              {node(edge.source)} <span className="text-muted-foreground">{kindText(edge)}</span> {node(edge.target)}
              {edge.label && <span className="text-muted-foreground"> — {edge.label}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
