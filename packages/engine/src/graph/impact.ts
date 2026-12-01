import { readRef } from "../refs/refs.js";
import type { NarrativeContract, ScenePlanItem } from "./contracts.js";
import { READER_HOLDER } from "./knowledge.js";
import { GRAPH_IMPACT_MAX, type GraphSources, type NarrativeGraph } from "./model.js";
import { activeThreadPoints, allNarrativePropositions, graphCharacterRef } from "./queries.js";
import { graphRegistry } from "./registry.js";
import { canonicalGraphRef, canonicalChapterRef, contractGraphRef, graphReadingOrder, isGraphPositionBefore, resolveGraphRef, sortByGraphReadingOrder, type GraphPosition, type GraphReadingOrder } from "./resolve.js";
import { PAYOFF_POINT_ROLES, SETUP_POINT_ROLES, type NarrativeThread, type NarrativeThreadPoint } from "./threads.js";

/**
 * What a change of the book touches in the graph, before it is made: removing a character (or any entity), removing a chapter, rewriting the text of some
 * chapters or scenes, removing points. Each item says what is touched, why (in English), how much it matters (`blocking`: the change breaks it; `warning`:
 * it needs a look; `info`), and whether the relation is in the files (`deterministic`) or only likely (a point of a thread about the character may not be
 * about the character itself). The chapters to look at come in reading order.
 */

export type NarrativeImpactKind = "thread" | "point" | "arc" | "contract" | "knowledge" | "causal" | "glossary" | "voice";
/** How much an item matters: blocking (the change breaks it), warning (it needs a look), info. */
export type NarrativeImpactSeverity = "blocking" | "warning" | "info";

/** Something a change touches. */
export interface NarrativeImpactItem {
  ref: string;
  kind: NarrativeImpactKind;
  reason: string;
  severity: NarrativeImpactSeverity;
  deterministic: boolean;
  suggestion?: string;
}

/** The change to weigh (its parts together). */
export interface NarrativeChange {
  /** A character, a place, a secret, an event, a thread… removed from the book. */
  removeEntity?: string;
  /** A chapter removed. */
  removeChapter?: string;
  /** Chapters or scenes whose text changes. */
  changedTargets?: readonly string[];
  /** Points of threads removed, by id. */
  removedPoints?: readonly string[];
}

/** What a change touches, and the chapters to look at. */
export interface NarrativeImpact {
  /** The items, `GRAPH_IMPACT_MAX` at most. */
  items: NarrativeImpactItem[];
  /** How many there are in all. */
  total: number;
  /** The chapters to look at, in reading order. */
  affectedChapters: string[];
}

function normalizeName(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

function contractTexts(contract: NarrativeContract): string[] {
  return [contract.objective, contract.freedom, ...contract.preconditions, ...contract.results, ...contract.must.map((item) => item.text), ...contract.mustNot.map((item) => item.text), ...contract.may.map((item) => item.text)];
}

function contractRefs(contract: NarrativeContract): { must: string[]; other: string[] } {
  return { must: contract.must.flatMap((item) => item.refs), other: [...contract.mustNot.flatMap((item) => item.refs), ...contract.refs] };
}

/** What a change touches in the graph and in its sources, with the chapters to look at in reading order. */
export function analyzeNarrativeImpact(graph: NarrativeGraph, sources: GraphSources, change: NarrativeChange, order?: GraphReadingOrder): NarrativeImpact {
  const readingOrder = order ?? graphReadingOrder(sources);
  const registry = graphRegistry(sources);
  const threads = sources.threads.value.threads;
  const items: NarrativeImpactItem[] = [];
  const keys = new Set<string>();
  const chapters = new Set<string>();
  const add = (item: NarrativeImpactItem) => {
    const key = `${item.kind}|${item.ref}`;
    if (keys.has(key)) return;
    keys.add(key);
    items.push(item);
  };
  const canon = (ref: string) => canonicalGraphRef(sources, ref);
  const positionOf = (ref: string): GraphPosition | undefined => readingOrder.position(canon(ref));
  const touch = (ref: string | undefined) => {
    if (!ref) return;
    const resolution = resolveGraphRef(sources, ref);
    if ((resolution.status === "resolved" || resolution.status === "legacy") && resolution.chapter) chapters.add(canonicalChapterRef(resolution.chapter));
  };
  const pointRef = (thread: Pick<NarrativeThread, "id">, point: Pick<NarrativeThreadPoint, "id">) => `thread:${thread.id}/point:${point.id}`;
  const plans = sources.outline.flatMap((entry) => entry.scenePlan.map((item) => ({ entry, item })));
  const planRef = (entryRef: string, item: ScenePlanItem) => {
    const resolution = resolveGraphRef(sources, `${entryRef}/scene:${item.id}`);
    const scene = resolution.canonical?.startsWith("scene:") ? resolution.canonical.slice("scene:".length) : item.id;
    return item.contract ? contractGraphRef(entryRef, scene) : `scene:${scene}`;
  };

  // ─── An entity removed ────────────────────────────────────────────────────
  if (change.removeEntity) {
    const entity = canon(change.removeEntity);
    const same = (ref: string) => canon(ref) === entity;
    const segment = readRef(entity).ref?.segments[0];
    const name = segment ? registry.canon.get(`${segment.kind}:${segment.id}`)?.name : undefined;
    const mentions = (text: string) => Boolean(name) && normalizeName(text).includes(normalizeName(name ?? ""));
    for (const thread of threads) {
      const bySecret = thread.secretRef !== undefined && same(thread.secretRef);
      const involved = bySecret || thread.characterRefs.some(same) || thread.decisionRefs.some(same) || thread.relatedThreads.some((id) => `thread:${id}` === entity) || `thread:${thread.id}` === entity;
      if (!involved) continue;
      add({ ref: `thread:${thread.id}`, kind: "thread", reason: `the thread «${thread.title}» names ${entity}`, severity: bySecret ? "blocking" : "warning", deterministic: true, suggestion: "Rewrite the thread without it, or drop the thread." });
      for (const point of thread.points) {
        if (point.designStatus === "abandoned" || point.designStatus === "obsolete") continue;
        add({ ref: pointRef(thread, point), kind: "point", reason: `a ${point.role.replace(/_/g, " ")} of the thread «${thread.title}», which names ${entity}`, severity: PAYOFF_POINT_ROLES.includes(point.role) ? "warning" : "info", deterministic: false, suggestion: "Check whether the point still holds without it." });
        touch(point.target);
      }
    }
    for (const arc of sources.arcs.value.arcs) {
      if (arc.subjectRefs.some(same)) {
        add({ ref: `arc:${arc.id}`, kind: "arc", reason: `the arc «${arc.title}» is the arc of ${entity}`, severity: "blocking", deterministic: true, suggestion: "Remove the arc, or give it another subject." });
        for (const stage of arc.stages) touch(stage.target);
      } else if (arc.relatedThreads.some((id) => `thread:${id}` === entity)) add({ ref: `arc:${arc.id}`, kind: "arc", reason: `the arc «${arc.title}» is related to ${entity}`, severity: "warning", deterministic: true });
    }
    const checkContract = (contract: NarrativeContract, ref: string, entryRef: string) => {
      const refs = contractRefs(contract);
      if (refs.must.some(same)) add({ ref, kind: "contract", reason: `a requirement of the contract names ${entity}`, severity: "blocking", deterministic: true, suggestion: "Rewrite the requirement." });
      else if (refs.other.some(same)) add({ ref, kind: "contract", reason: `the contract names ${entity}`, severity: "warning", deterministic: true });
      else if (contractTexts(contract).some(mentions)) add({ ref, kind: "contract", reason: `the contract mentions ${name}`, severity: "warning", deterministic: false });
      else return;
      touch(entryRef);
    };
    for (const entry of sources.outline) if (entry.contract) checkContract(entry.contract, contractGraphRef(entry.ref), entry.ref);
    for (const { entry, item } of plans) {
      const ref = planRef(entry.ref, item);
      const speaks = [...(item.pov ? [item.pov] : []), ...item.dialogueIntents.flatMap((intent) => intent.speakers)].some((value) => graphCharacterRef(sources, value) === entity);
      if (speaks) {
        add({ ref, kind: "contract", reason: `the plan of the scene ${item.id} gives ${entity} the point of view or lines`, severity: "warning", deterministic: true, suggestion: "Give the scene another point of view, or rewrite its exchanges." });
        touch(entry.ref);
      }
      if (item.contract) checkContract(item.contract, ref, entry.ref);
    }
    for (const proposition of allNarrativePropositions(sources)) {
      const ref = `knowledge:${proposition.id}`;
      if (proposition.secretRef && same(proposition.secretRef)) {
        add({ ref, kind: "knowledge", reason: `the proposition is about ${entity}`, severity: "blocking", deterministic: true });
        continue;
      }
      const held = proposition.holders.filter((holder) => holder.who !== READER_HOLDER && same(holder.who));
      if (!held.length) continue;
      add({ ref, kind: "knowledge", reason: `${entity} ${held.map((holder) => holder.state.replace(/_/g, " ")).join(", ")} «${proposition.statement}»`, severity: "warning", deterministic: true });
      for (const holder of held) touch(holder.from);
    }
    for (const { link } of registry.links) {
      if (!same(link.cause) && !same(link.effect)) continue;
      add({ ref: `causal:${link.id}`, kind: "causal", reason: `the causal link ${link.id} ${same(link.cause) ? "starts from" : "leads to"} ${entity}`, severity: link.necessary ? "blocking" : "warning", deterministic: true });
      touch(same(link.cause) ? link.effect : link.cause);
    }
    for (const term of sources.glossary.value.terms) if (term.refersTo && same(term.refersTo)) add({ ref: `glossary:${term.id}`, kind: "glossary", reason: `the term «${term.term}» names ${entity}`, severity: "warning", deterministic: true });
    if (segment?.kind === "character" && registry.voices.get(segment.id)?.voice) add({ ref: `voice:${segment.id}`, kind: "voice", reason: `the voice of ${entity} goes with it`, severity: "info", deterministic: true });
    // Anything else of the graph linked to it.
    for (const edge of graph.edges) {
      if (edge.source !== entity && edge.target !== entity) continue;
      const owner = edge.via ?? (edge.source === entity ? edge.target : edge.source);
      const kind = impactKindOf(owner);
      if (!kind || items.some((item) => item.ref === owner)) continue;
      add({ ref: owner, kind, reason: `it is linked to ${entity} (${edge.kind.replace(/_/g, " ")})`, severity: "info", deterministic: true });
    }
  }

  // ─── A chapter removed ────────────────────────────────────────────────────
  if (change.removeChapter) {
    const chapter = canon(change.removeChapter);
    const at = readingOrder.position(chapter);
    const inChapter = (ref: string | undefined) => {
      if (!ref || !at) return false;
      const where = positionOf(ref);
      return where !== undefined && !where.external && where.book === at.book && where.chapter === at.chapter;
    };
    for (const thread of threads) {
      const lost = thread.points.filter((point) => inChapter(point.target) && point.designStatus !== "abandoned" && point.designStatus !== "obsolete");
      for (const point of lost) add({ ref: pointRef(thread, point), kind: "point", reason: `the ${point.role.replace(/_/g, " ")} of «${thread.title}» is in the chapter`, severity: PAYOFF_POINT_ROLES.includes(point.role) ? "blocking" : "warning", deterministic: true, suggestion: "Move the point to another chapter, or remove it." });
      for (const point of thread.points) if (point.evidence && inChapter(point.evidence.ref) && !lost.includes(point)) add({ ref: pointRef(thread, point), kind: "point", reason: `the evidence of the point is in the chapter`, severity: "warning", deterministic: true });
      if (lost.length) for (const point of activeThreadPoints(sources, thread)) if (!lost.includes(point)) touch(point.target);
    }
    for (const arc of sources.arcs.value.arcs) for (const stage of arc.stages) if (inChapter(stage.target)) add({ ref: `arc:${arc.id}/point:${stage.id}`, kind: "arc", reason: `a stage of the arc «${arc.title}» is in the chapter`, severity: "warning", deterministic: true });
    for (const entry of sources.outline) if (entry.contract && inChapter(entry.ref)) add({ ref: contractGraphRef(entry.ref), kind: "contract", reason: "the contract of the chapter goes with it", severity: "info", deterministic: true });
    for (const proposition of allNarrativePropositions(sources)) if (proposition.holders.some((holder) => inChapter(holder.from) || inChapter(holder.until))) add({ ref: `knowledge:${proposition.id}`, kind: "knowledge", reason: `someone learns or forgets «${proposition.statement}» in the chapter`, severity: "warning", deterministic: true });
    for (const { link } of registry.links) if (inChapter(link.cause) || inChapter(link.effect)) add({ ref: `causal:${link.id}`, kind: "causal", reason: `the causal link ${link.id} starts from or leads to the chapter`, severity: link.necessary ? "blocking" : "warning", deterministic: true });
    for (const voice of sources.voices) if (voice.voice?.evolution.some((step) => inChapter(step.from))) add({ ref: `voice:${voice.slug}`, kind: "voice", reason: `the voice of ${voice.name} changes in the chapter`, severity: "warning", deterministic: true });
  }

  // ─── Texts rewritten ──────────────────────────────────────────────────────
  for (const target of change.changedTargets ?? []) {
    const changed = canon(target);
    const where = readingOrder.position(changed);
    const covers = (ref: string | undefined) => {
      if (!ref) return false;
      const other = canon(ref);
      if (other === changed) return true;
      if (!where || where.scene !== undefined) return false;
      const at = positionOf(other);
      return at !== undefined && !at.external && at.book === where.book && at.chapter === where.chapter;
    };
    for (const thread of threads) {
      const hit = thread.points.filter((point) => covers(point.target) || covers(point.evidence?.ref));
      for (const point of hit) {
        const written = point.proseStatus === "implemented" || point.proseStatus === "verified";
        add({ ref: pointRef(thread, point), kind: "point", reason: written ? "its text changes: the evidence must be checked again" : "its text changes", severity: written ? "warning" : "info", deterministic: true, ...(written ? { suggestion: "Check the evidence against the new text." } : {}) });
        touch(point.target);
      }
      if (!hit.length) continue;
      const first = hit.map((point) => positionOf(point.target)).filter((at): at is GraphPosition => at !== undefined).sort((left, right) => (isGraphPositionBefore(left, right) ? -1 : 1))[0];
      for (const point of activeThreadPoints(sources, thread)) {
        const at = positionOf(point.target);
        if (hit.includes(point) || !at || !first || !isGraphPositionBefore(first, at)) continue;
        add({ ref: pointRef(thread, point), kind: "point", reason: `it comes after a changed point of «${thread.title}»`, severity: "info", deterministic: false });
      }
    }
    for (const entry of sources.outline) {
      const contract = entry.contract;
      if (contract?.evidence.some((evidence) => covers(evidence.target))) add({ ref: contractGraphRef(entry.ref), kind: "contract", reason: "the evidence of its contract is in the changed text", severity: "warning", deterministic: true, suggestion: "Check the contract against the new text." });
    }
    touch(changed);
  }

  // ─── Points removed ───────────────────────────────────────────────────────
  for (const id of change.removedPoints ?? []) {
    for (const { thread, point } of registry.points.get(id) ?? []) {
      touch(point.target);
      const owners = [thread, ...point.threads.map((other) => registry.threads.get(other)).filter((other): other is NarrativeThread => other !== undefined)];
      for (const owner of owners) {
        const remaining = activeThreadPoints(sources, owner).filter((entry) => entry.id !== id);
        const lastPayoff = PAYOFF_POINT_ROLES.includes(point.role) && !remaining.some((entry) => PAYOFF_POINT_ROLES.includes(entry.role));
        const lastSetup = SETUP_POINT_ROLES.includes(point.role) && !remaining.some((entry) => SETUP_POINT_ROLES.includes(entry.role));
        add({
          ref: `thread:${owner.id}`,
          kind: "thread",
          reason: lastPayoff ? `«${owner.title}» loses its only payoff` : lastSetup ? `«${owner.title}» loses its only setup` : `«${owner.title}» loses the point ${id}`,
          severity: lastPayoff ? (owner.priority === "essential" ? "blocking" : "warning") : lastSetup ? "warning" : "info",
          deterministic: true,
        });
        const removedAt = positionOf(point.target);
        for (const later of remaining) {
          const at = positionOf(later.target);
          if (removedAt && at && isGraphPositionBefore(removedAt, at)) {
            add({ ref: pointRef(owner, later), kind: "point", reason: `it may depend on the removed point ${id}`, severity: "info", deterministic: false });
            touch(later.target);
          }
        }
      }
      for (const entry of sources.outline) {
        if (entry.contract && contractRefs(entry.contract).must.concat(contractRefs(entry.contract).other).some((ref) => ref === pointRef(thread, point) || ref === `point:${id}`)) add({ ref: contractGraphRef(entry.ref), kind: "contract", reason: `the contract names the removed point ${id}`, severity: "warning", deterministic: true });
      }
    }
  }

  return { items: items.slice(0, GRAPH_IMPACT_MAX), total: items.length, affectedChapters: sortByGraphReadingOrder([...chapters], readingOrder, (ref) => ref) };
}

/** The kind of impact item a node of the graph is, by its reference. */
function impactKindOf(ref: string): NarrativeImpactKind | undefined {
  const segments = readRef(ref).ref?.segments ?? [];
  if (segments.some((segment) => segment.kind === "contract")) return "contract";
  switch (segments[0]?.kind) {
    case "thread":
      return segments[1]?.kind === "point" ? "point" : "thread";
    case "arc":
      return "arc";
    case "knowledge":
      return "knowledge";
    case "causal":
      return "causal";
    case "glossary":
      return "glossary";
    case "voice":
      return "voice";
    default:
      return undefined;
  }
}
