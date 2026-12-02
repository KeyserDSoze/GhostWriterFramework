import { useCallback, useId, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Loader2, ScanSearch } from "lucide-react";
import { analyzeNarrativeImpact, type NarrativeImpact, type NarrativeImpactItem } from "narrarium-engine";
import "@/i18n/network";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SelectField, useCapped } from "@/components/network/networkParts";
import { chapterHref, nodeLabels, placeOf, refLabel, type NetworkData } from "@/network/networkModel";
import { IMPACT_NODE_KINDS, impactChange, impactChoices, searchNodes, type ImpactChoice } from "@/network/networkInsights";
import { cn } from "@/lib/utils";

/**
 * «What if it changes or is removed?»: choose a character, a place, a secret, an item, a thread, a chapter or a scene, and the change, and the engine says
 * what it would touch (`analyzeNarrativeImpact`) before anything is changed — the chapters to look at in reading order, what breaks for sure (the files
 * say so) apart from what may need a look.
 */
export function NetworkImpact({ data, bookId }: { data: NetworkData; bookId: string }) {
  const { t } = useTranslation();
  const id = useId();
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<{ id: string; kind: string; label: string } | null>(null);
  const [choice, setChoice] = useState<ImpactChoice>("remove");
  const [impact, setImpact] = useState<NarrativeImpact | null>(null);
  const [running, setRunning] = useState(false);
  const labels = useMemo(() => nodeLabels(t, data), [t, data]);
  const label = useCallback((ref: string) => labels.get(ref) ?? refLabel(t, data, ref), [labels, t, data]);
  const found = useMemo(() => searchNodes(data, query, label, IMPACT_NODE_KINDS), [data, query, label]);
  const choices = chosen ? impactChoices(chosen.kind) : [];

  const choose = (node: { id: string; kind: string; label: string }) => {
    setChosen(node);
    setChoice(impactChoices(node.kind)[0]);
    setImpact(null);
  };
  const run = () => {
    if (!chosen) return;
    setRunning(true);
    try {
      setImpact(analyzeNarrativeImpact(data.graph, data.sources, impactChange(chosen, choice), data.order));
    } finally {
      setRunning(false);
    }
  };

  const certain = impact?.items.filter((item) => item.deterministic) ?? [];
  const risks = impact?.items.filter((item) => !item.deterministic) ?? [];

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <p className="max-w-3xl text-sm text-muted-foreground">{t("network.impact.intro")}</p>
      <div className="flex min-w-0 flex-col gap-1">
        <Label htmlFor={`${id}-search`} className="text-xs font-medium">{t("network.impact.search")}</Label>
        <Input id={`${id}-search`} type="search" autoComplete="off" value={query} aria-describedby={`${id}-search-hint`} className="h-11 w-full sm:h-9 sm:w-96" onChange={(event) => setQuery(event.target.value)} />
        <p id={`${id}-search-hint`} className="text-xs text-muted-foreground">{t("network.impact.searchHint")}</p>
      </div>
      {found.items.length > 0 && (
        <ul aria-label={t("network.impact.results")} className="flex flex-wrap gap-2">
          {found.items.map((node) => (
            <li key={node.id}>
              <button type="button" aria-pressed={chosen?.id === node.id} onClick={() => choose(node)} className={cn("inline-flex min-h-9 items-center gap-1 rounded-md border px-2 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11", chosen?.id === node.id && "border-primary bg-muted")}>
                <span>{node.label}</span>
                <span className="text-xs text-muted-foreground">· {t(`network.nodeKinds.${node.kind}`, { defaultValue: node.kind })}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {query.trim() && found.items.length === 0 && <p className="text-sm text-muted-foreground">{t("network.graph.noResults")}</p>}
      {found.more > 0 && <p className="text-xs text-muted-foreground">{t("network.graph.moreResults", { number: found.more })}</p>}

      {chosen && (
        <div className="flex min-w-0 flex-col gap-3 rounded-lg border p-3">
          <p className="text-sm font-medium">{t("network.impact.selected", { label: chosen.label })}</p>
          <div className="flex flex-wrap items-end gap-3">
            <SelectField id={`${id}-change`} label={t("network.impact.change")} value={choice} onChange={(value) => { setChoice(value as ImpactChoice); setImpact(null); }} className="w-full sm:w-64">
              {choices.map((entry) => <option key={entry} value={entry}>{t(entry === "remove" ? "network.impact.remove" : "network.impact.rewrite")}</option>)}
            </SelectField>
            <Button type="button" onClick={run} disabled={running}>
              {running ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ScanSearch className="h-4 w-4" aria-hidden="true" />}
              {t("network.impact.run")}
            </Button>
          </div>
        </div>
      )}

      {impact && (
        <div className="flex min-w-0 flex-col gap-4" data-network-impact>
          <p role="status" className="text-sm font-medium">{t("network.impact.total", { items: impact.total, chapters: impact.affectedChapters.length })}</p>
          <section className="min-w-0 space-y-1">
            <h4 className="text-sm font-semibold">{t("network.impact.chapters")}</h4>
            {impact.affectedChapters.length === 0 ? <p className="text-sm text-muted-foreground">{t("network.impact.noChapters")}</p> : (
              <ol aria-label={t("network.impact.chapters")} className="flex flex-wrap gap-2 text-sm">
                {impact.affectedChapters.map((ref) => {
                  const place = placeOf(data, ref);
                  const href = place ? chapterHref(bookId, place.chapter) : undefined;
                  const text = label(ref);
                  return <li key={ref} className="rounded-md border px-2 py-1">{href ? <Link to={href} className="underline underline-offset-4">{text}</Link> : text}</li>;
                })}
              </ol>
            )}
          </section>
          <ImpactList title={t("network.impact.deterministic")} empty={t("network.impact.noneDeterministic")} items={certain} data={data} />
          <ImpactList title={t("network.impact.risks")} empty={t("network.impact.noneRisks")} items={risks} data={data} />
          {impact.total > impact.items.length && <p className="text-xs text-muted-foreground">{t("network.impact.more", { number: impact.total - impact.items.length })}</p>}
        </div>
      )}
    </div>
  );
}

function ImpactList({ title, empty, items, data }: { title: string; empty: string; items: NarrativeImpactItem[]; data: NetworkData }) {
  const { t } = useTranslation();
  const capped = useCapped(items, 50);
  return (
    <section className="min-w-0 space-y-1">
      <h4 className="text-sm font-semibold">{title}</h4>
      {items.length === 0 ? <p className="text-sm text-muted-foreground">{empty}</p> : (
        <ul aria-label={title} className="flex min-w-0 flex-col gap-2">
          {capped.shown.map((item) => (
            <li key={`${item.kind}|${item.ref}`} data-network-impact-item className="flex min-w-0 flex-col gap-0.5 rounded-md border p-2 text-sm">
              <span className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border px-2 py-0.5 text-xs font-medium">{t(`network.impact.severities.${item.severity}`)}</span>
                <span className="text-xs text-muted-foreground">{t(`network.impact.kinds.${item.kind}`)}</span>
                <span className="break-words font-medium">{refLabel(t, data, item.ref)}</span>
              </span>
              <span className="break-words text-xs text-muted-foreground" lang="en">{item.reason}</span>
              {item.suggestion && <span className="break-words text-xs" lang="en">{t("network.impact.suggestion", { text: item.suggestion })}</span>}
            </li>
          ))}
        </ul>
      )}
      {capped.more}
    </section>
  );
}
