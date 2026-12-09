import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowRightLeft, Loader2, TriangleAlert } from "lucide-react";
import type { VersionComparisonRecord, VersionUnit } from "narrarium-engine";
import type { ScriptBlockPair, ScriptCandidate, ScriptComparison, ScriptCompareBlock, ScriptSceneView } from "narrarium-engine/script";
import { Button } from "@/components/ui/button";
import { VersionActionBar, type VersionActionId, type VersionMergeAsk } from "@/components/compare/VersionActionBar";
import { VersionReadersPanel } from "@/components/compare/VersionInsights";
import { askDirectorVersionChoice } from "@/compare/directorChoice";
import { keepDirectorChoice, runVersionMerge, runVersionReaders } from "@/compare/versionActions";
import { compareProposal, generateSceneScriptsHere, keepCurrentScripts, useScriptProposal, type ScriptingHost } from "@/narrarium/scripting";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { versionUnitInstructions } from "@/narrarium/unitInstructions";
import { useSettingsStore } from "@/store/settingsStore";
import { ScriptScoreBadge, type VoteSummary } from "@/components/script/ScriptScoreBadge";
import { cn } from "@/lib/utils";
import "@/i18n/scripting";

/**
 * A proposal of the chapter's Scripts beside the current ones (B18): every scene of the chapter in its own section, paired by the scene's uid (then its
 * name, its number) — the scenes the proposal adds or leaves out, and those it moves, said in words —; inside each scene the blocks paired by their id
 * (then word for word), each pair on one row: the current block on the left, the proposed one on the right on a wide screen, one under the other on a phone
 * (no horizontal scroll of the page). The actions are the universal comparison's (`VersionActionBar`): «Keep current» and «Use the proposal» without AI,
 * «Let the Director choose», «Ask the readers», «Regenerate with a prompt», «Merge with a prompt».
 */

const BLOCK_TONE: Record<ScriptBlockPair["status"], string> = {
  same: "text-muted-foreground",
  changed: "border-amber-500/50 text-amber-900 dark:text-amber-200",
  moved: "border-sky-500/50 text-sky-900 dark:text-sky-200",
  added: "border-emerald-600/50 text-emerald-800 dark:text-emerald-300",
  removed: "border-red-500/50 text-red-800 dark:text-red-300",
};

function BlockText({ block, empty }: { block?: ScriptCompareBlock; empty: string }) {
  if (!block) return <p className="text-xs italic text-muted-foreground">{empty}</p>;
  return <pre className="min-w-0 whitespace-pre-wrap break-words rounded-md bg-muted/40 p-2 font-mono text-xs">{block.text}</pre>;
}

function ScenePairSection({ pair, current, proposed, status, side = [] }: { pair?: ScriptComparison["pairs"][number]; current?: ScriptSceneView; proposed?: ScriptSceneView; status: "pair" | "added" | "removed"; side?: readonly ScriptCompareBlock[] }) {
  const { t } = useTranslation();
  const scene = proposed ?? current!;
  const headingId = `script-compare-${scene.slot}-${status}`;
  // A Script the proposal does not have stays as it is when the proposal is used (a proposal only writes its own scenes): shown as it is, not as removed.
  if (status === "removed") {
    return (
      <section aria-labelledby={headingId} data-compare-scene={scene.slot} data-compare-status="removed" className="min-w-0 space-y-2 rounded-xl border p-3">
        <h4 id={headingId} className="flex flex-wrap items-center gap-2 text-sm font-semibold">
          <span>{t("scripting.scene.heading", { number: scene.number, title: scene.title || t("scripting.scene.untitled") })}</span>
          <span className="rounded-full border px-2 py-0.5 text-xs font-medium text-muted-foreground">{t("scripting.compare.removed")}</span>
        </h4>
        <p className="text-xs text-muted-foreground">{t("scripting.compare.untouched")}</p>
        <ol className="space-y-2">
          {side.map((block, index) => <li key={`${index}-${block.line}`} data-compare-block="untouched" className="min-w-0"><BlockText block={block} empty={t("scripting.compare.none")} /></li>)}
        </ol>
      </section>
    );
  }
  const blocks: ScriptBlockPair[] = pair ? pair.blocks : side.map((block) => ({ proposed: block, status: "added" as const }));
  return (
    <section aria-labelledby={headingId} data-compare-scene={scene.slot} data-compare-status={status === "pair" ? (pair!.moved ? "moved" : pair!.identical ? "identical" : "changed") : status} className="min-w-0 space-y-2 rounded-xl border p-3">
      <h4 id={headingId} className="flex flex-wrap items-center gap-2 text-sm font-semibold">
        <span>{t("scripting.scene.heading", { number: scene.number, title: scene.title || t("scripting.scene.untitled") })}</span>
        {status === "added" && <span className={cn("rounded-full border px-2 py-0.5 text-xs font-medium", BLOCK_TONE.added)}>{t("scripting.compare.added")}</span>}
        {pair?.moved && <span className={cn("rounded-full border px-2 py-0.5 text-xs font-medium", BLOCK_TONE.moved)}>{t("scripting.compare.moved")}</span>}
        {pair && <span className="rounded-full border px-2 py-0.5 text-xs font-medium">{pair.identical ? t("scripting.compare.identical") : t("scripting.compare.changed")}</span>}
      </h4>
      <div className="hidden gap-3 text-xs font-semibold text-muted-foreground md:grid md:grid-cols-2" aria-hidden="true">
        <span>{t("scripting.compare.current")}</span>
        <span>{t("scripting.compare.proposal")}</span>
      </div>
      <ol className="space-y-2">
        {blocks.map((block, index) => (
          <li key={`${index}-${block.current?.line ?? ""}-${block.proposed?.line ?? ""}`} data-compare-block={block.status} className="grid min-w-0 gap-2 md:grid-cols-2">
            <div className="min-w-0">
              <p className="mb-1 text-xs font-semibold text-muted-foreground md:sr-only">{t("scripting.compare.current")}</p>
              <BlockText block={block.current} empty={t("scripting.compare.none")} />
            </div>
            <div className="min-w-0">
              <p className="mb-1 flex items-center gap-2 text-xs font-semibold text-muted-foreground">
                <span className="md:sr-only">{t("scripting.compare.proposal")}</span>
                <span className={cn("rounded-full border px-2 py-0.5 text-xs font-medium", BLOCK_TONE[block.status])}>{t(`scripting.compare.block.${block.status}`)}</span>
              </p>
              <BlockText block={block.proposed} empty={t("scripting.compare.none")} />
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

export interface ScriptCompareProps {
  host: ScriptingHost;
  candidateId: string;
  /** Something changed in the book (a proposal used, kept, a new one made): the page reads the chapter again; `next` is a new proposal to compare. */
  onChanged(next?: string): void;
  /** What the readers and the Director voted on this proposal (read from the run that made it); `undefined`: the page does not say. */
  score?: VoteSummary | null;
}

export function ScriptCompare({ host, candidateId, onChanged, score }: ScriptCompareProps) {
  const { t, i18n } = useTranslation();
  const settings = useSettingsStore((state) => state.settings);
  const [data, setData] = useState<{ candidate: ScriptCandidate; comparison: ScriptComparison; sideBlocks: Record<string, ScriptCompareBlock[]> } | null | undefined>(undefined);
  const [busy, setBusy] = useState<VersionActionId | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [readers, setReaders] = useState<VersionComparisonRecord | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await compareProposal(host, candidateId));
    } catch {
      setData(null);
    }
  }, [host, candidateId]);
  useEffect(() => {
    setData(undefined);
    setMessage(null);
    setReaders(null);
    void load();
  }, [load]);

  const unit: VersionUnit | null = useMemo(() => (data ? { level: "scripting", chapter: data.candidate.chapter.slug, scenes: data.candidate.slots } : null), [data]);
  const fail = (error: unknown) => setMessage({ tone: "error", text: t("scripting.compare.failed", { reason: error instanceof Error ? error.message : String(error) }) });
  const act = async (action: VersionActionId, work: () => Promise<void>) => {
    setBusy(action);
    setMessage(null);
    try {
      await work();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(null);
    }
  };

  if (data === undefined) return <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("scripting.page.loading")}</p>;
  if (!data || !unit) return <p className="text-sm text-muted-foreground">{t("scripting.proposals.none")}</p>;
  const { candidate, comparison } = data;
  const usable = candidate.status === "proposed" || candidate.status === "kept_current" || candidate.status === "partially_applied";
  const renderSide = (side: "current" | "proposed") => [...comparison.pairs.map((pair) => pair[side]), ...(side === "current" ? comparison.removed : comparison.added)].map((scene) => `=== ${scene.title} (${scene.slot})\n${scene.body.trim()}`).join("\n\n");

  const use = (authorized: boolean) => act("use", async () => {
    try {
      await useScriptProposal(host, candidate.id, { authorized });
      setConfirm(false);
      setMessage({ tone: "ok", text: t("scripting.compare.used") });
      onChanged();
    } catch (error) {
      const code = (error as { code?: unknown })?.code;
      if (code === "needs_approval") {
        setConfirm(true);
        return;
      }
      if (code === "stale") {
        setMessage({ tone: "error", text: t("scripting.compare.stale") });
        return;
      }
      throw error;
    }
  });

  return (
    <div className="min-w-0 space-y-3" data-script-compare={candidate.id}>
      <h3 className="flex items-center gap-2 text-base font-semibold"><ArrowRightLeft className="h-4 w-4 text-primary" aria-hidden="true" />{t("scripting.compare.title")}</h3>
      {score !== undefined && <ScriptScoreBadge score={score} alone={!candidate.run} />}
      {candidate.prompt && <p className="break-words text-xs text-muted-foreground">{t("scripting.proposals.prompt", { prompt: candidate.prompt })}</p>}
      <VersionActionBar
        label={t("scripting.compare.label", { date: new Date(candidate.created_at).toLocaleString(i18n.language) })}
        level="scripting"
        busy={busy}
        actions={{ keep: usable ? {} : { disabled: t(`scripting.proposals.state.${candidate.status === "superseded" ? "discarded" : candidate.status === "partially_applied" ? "applied" : candidate.status}`) }, use: usable ? {} : { disabled: t(`scripting.proposals.state.${candidate.status === "superseded" ? "discarded" : candidate.status === "partially_applied" ? "applied" : candidate.status}`) } }}
        onKeep={() => void act("keep", async () => {
          await keepCurrentScripts(host, candidate.id);
          setMessage({ tone: "ok", text: t("scripting.compare.kept") });
          onChanged();
        })}
        onUse={() => void use(false)}
        onDirector={() => void act("director", async () => {
          // The Director reads the author's persistent instructions of the chapter's Scripts and of these scenes (B32), as every agent does.
          const store = host.store ?? createBrowserBookStore(host.book, host.branch);
          const instructions = unit ? await versionUnitInstructions(async (path) => (await store.read(path))?.content ?? null, unit).catch(() => "") : "";
          const asked = await askDirectorVersionChoice({ settings, current: renderSide("current"), draft: renderSide("proposed"), language: host.language ?? i18n.language, seed: candidate.id, ...(instructions ? { instructions } : {}), label: "scripting:director:choice" });
          if (asked.status !== "ready") throw new Error(asked.message);
          await keepDirectorChoice({ book: host.book, branch: host.branch, language: host.language ?? i18n.language }, { unit, a: { kind: "current" }, b: { kind: "candidate", id: candidate.id }, choice: asked.choice, pairing: { seed: candidate.id, blind: true } });
          setMessage({ tone: "ok", text: t("scripting.compare.director", { choice: t(`scripting.compare.directorChoice.${asked.choice.choice}`), rationale: asked.choice.rationale }) });
        })}
        onReaders={() => void act("readers", async () => {
          setReaders(await runVersionReaders({ book: host.book, branch: host.branch, language: host.language ?? i18n.language }, { unit, a: { kind: "current" }, b: { kind: "candidate", id: candidate.id } }));
          setMessage({ tone: "ok", text: t("scripting.compare.readers") });
        })}
        onRegenerate={(prompt) => void act("regenerate", async () => {
          const result = await generateSceneScriptsHere(host, { chapters: [candidate.chapter.number ?? 0], scenes: candidate.slots, mode: "all", prompt, replaces: candidate.id });
          const made = result.chapters.find((entry) => entry.status === "proposed");
          if (!made?.candidateId) throw new Error(result.chapters[0]?.reason ?? "no proposal");
          setMessage({ tone: "ok", text: t("scripting.compare.regenerated") });
          onChanged(made.candidateId);
        })}
        onMerge={(ask: VersionMergeAsk) => void act("merge", async () => {
          const result = await runVersionMerge({ book: host.book, branch: host.branch, language: host.language ?? i18n.language }, { unit, a: ask.a, b: { kind: "candidate", id: candidate.id }, ...(ask.prompt ? { prompt: ask.prompt } : {}), mode: ask.mode });
          if (!result.candidate) throw new Error(result.error ?? result.problems.join("; ") ?? result.status);
          setMessage({ tone: "ok", text: t("scripting.compare.merged") });
          onChanged(result.candidate.id);
        })}
      />
      {message && <p role={message.tone === "error" ? "alert" : "status"} className={cn("text-sm", message.tone === "error" ? "text-destructive" : "text-emerald-800 dark:text-emerald-300")}>{message.text}</p>}
      {confirm && (
        <div role="alertdialog" aria-labelledby={`script-confirm-${candidate.id}`} className="space-y-2 rounded-lg border border-amber-500/50 p-3">
          <p id={`script-confirm-${candidate.id}`} className="flex items-start gap-2 text-sm"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />{t("scripting.compare.consolidated")}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void use(true)} disabled={busy !== null}>{t("scripting.compare.confirmUse")}</Button>
            <Button size="sm" variant="outline" onClick={() => setConfirm(false)}>{t("scripting.compare.cancel")}</Button>
          </div>
        </div>
      )}
      {readers && <VersionReadersPanel record={readers} />}
      {comparison.reordered && <p className="text-sm text-sky-900 dark:text-sky-200" data-compare-reordered="">{t("scripting.compare.reordered")}</p>}
      <div className="space-y-3">
        {comparison.pairs.map((pair) => <ScenePairSection key={`pair-${pair.proposed.slot}`} pair={pair} current={pair.current} proposed={pair.proposed} status="pair" />)}
        {comparison.added.map((scene) => <ScenePairSection key={`added-${scene.slot}`} proposed={scene} status="added" side={data.sideBlocks[`added:${scene.slot}`]} />)}
        {comparison.removed.map((scene) => <ScenePairSection key={`removed-${scene.slot}`} current={scene} status="removed" side={data.sideBlocks[`removed:${scene.slot}`]} />)}
      </div>
    </div>
  );
}
