import { readRef } from "../refs/refs.js";
import { isItalian, truncate } from "../util/text.js";
import { compareDiegeticDates } from "./causality.js";
import { contractEvidenceStatus, type NarrativeContract } from "./contracts.js";
import { READER_HOLDER } from "./knowledge.js";
import { GRAPH_FINDINGS_MAX, type GraphEdge, type GraphSources, type NarrativeGraph, type NarrativeTexts } from "./model.js";
import { activeThreadPoints, allNarrativePropositions, knowledgeHolderStateAt, threadResolution } from "./queries.js";
import { graphRegistry } from "./registry.js";
import { canonicalGraphRef, compareGraphPositions, contractGraphRef, graphReadingOrder, isGraphPositionBefore, resolveGraphRef, secretRevealRef, type GraphPosition, type GraphReadingOrder } from "./resolve.js";
import { quoteInText, textFor } from "./shared.js";
import { PAYOFF_POINT_ROLES, SETUP_POINT_ROLES, type NarrativeThread, type NarrativeThreadPoint } from "./threads.js";

/**
 * The deterministic checks of the graph: what references nothing or names a chapter by a number a renumbering breaks, points recorded twice, payoffs before
 * their setups, threads planted and never paid (but not the promises meant for a later book, nor what is left open on purpose), statuses that contradict
 * each other, contracts of written chapters without evidence, references into books the caller may not open, cycles of causes, knowledge used before it is
 * acquired, reveals before the secret's threshold, evidence no longer in the text. Each finding says what and where (`refs`), in English (`message`) and in
 * Italian (`graphCheckText`). The checks read the files' own relations: they never invent one.
 */

export type GraphCheckCode =
  | "missing_ref"
  | "legacy_ref"
  | "duplicate_point"
  | "payoff_before_setup"
  | "missing_payoff"
  | "inconsistent_status"
  | "contract_unimplemented"
  | "cross_book_unauthorized"
  | "causal_cycle"
  | "effect_before_cause"
  | "knowledge_before_acquisition"
  | "reveal_before_threshold"
  | "stale_evidence";

/** How much a finding matters: an error breaks the graph, a warning needs a look, an info is said for the record. */
export type GraphCheckSeverity = "error" | "warning" | "info";

/** A finding of the checks. */
export interface GraphCheckFinding {
  code: GraphCheckCode;
  severity: GraphCheckSeverity;
  /** What the finding says, in English (`graphCheckText` says it in Italian). */
  message: string;
  /** What it is about: the record first, then what it names. A requirement of a contract is `<contract>#<requirement>`. */
  refs: string[];
  /** The exception is the author's (a non-linear thread, an intentional point, a rule of the world). */
  intentional?: true;
  /** The file the record is in. */
  path?: string;
  /** The values the message is made of. */
  data?: Record<string, string | number>;
}

/** What the checks may be given besides the sources and the graph. */
export interface GraphCheckOptions {
  order?: GraphReadingOrder;
  /** The books (and sagas) the caller may open, by uid: a reference into another one is a finding. Absent: not checked. */
  allowedBooks?: readonly string[];
  /** The texts of the chapters and scenes, to check the evidence against (`loadEvidenceTexts`). */
  texts?: NarrativeTexts;
  /** The last chapter of the book: a payoff after it is no payoff. */
  lastChapter?: number;
}

/** The findings of the checks, capped, with how many there are. */
export interface GraphCheckResult {
  /** The findings, `GRAPH_FINDINGS_MAX` at most: the errors first, then the warnings, then the rest, each in the order of the checks. */
  findings: GraphCheckFinding[];
  /** How many there are in all. */
  total: number;
}

type FindingDraft = Omit<GraphCheckFinding, "message">;

const quote = (text: string) => truncate(text.replace(/\s+/g, " ").trim(), 120);

/** The deterministic checks of the graph and of its sources, in a stable order. */
export function checkNarrativeGraph(sources: GraphSources, graph: NarrativeGraph, options: GraphCheckOptions = {}): GraphCheckResult {
  const order = options.order ?? graphReadingOrder(sources);
  const registry = graphRegistry(sources);
  const threads = sources.threads.value.threads;
  const findings: FindingDraft[] = [];
  const seen = new Set<string>();
  let total = 0;
  const add = (draft: FindingDraft) => {
    const key = `${draft.code}|${draft.refs.join(",")}|${draft.data?.variant ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    total += 1;
    // Kept beyond the cap for a while, so that the errors found late are not lost to the warnings found first.
    if (findings.length < GRAPH_FINDINGS_MAX * 20) findings.push(draft);
  };
  const positionOf = (ref: string): GraphPosition | undefined => order.position(canonicalGraphRef(sources, ref));
  const pointRef = (thread: Pick<NarrativeThread, "id">, point: Pick<NarrativeThreadPoint, "id">) => `thread:${thread.id}/point:${point.id}`;

  // ─── References ───────────────────────────────────────────────────────────
  type Owner = { ref: string; kind: string; id: string; title?: string; path: string };
  const checkRef = (ref: string, owner: Owner) => {
    const resolution = resolveGraphRef(sources, ref);
    const ownerData = { ownerKind: owner.kind, ownerId: owner.id, ...(owner.title ? { ownerTitle: owner.title } : {}) };
    if (resolution.status === "missing" || resolution.status === "invalid") {
      add({ code: "missing_ref", severity: "error", refs: [owner.ref, ref], path: owner.path, data: { ...ownerData, ref, status: resolution.status } });
    } else if (resolution.status === "legacy") {
      add({ code: "legacy_ref", severity: "warning", refs: [owner.ref, ref], path: owner.path, data: { ...ownerData, ref } });
    } else if (resolution.status === "external" && options.allowedBooks) {
      const scope = readRef(ref).ref?.scope;
      if (scope && !options.allowedBooks.includes(scope.id)) add({ code: "cross_book_unauthorized", severity: "error", refs: [owner.ref, ref], path: owner.path, data: { ...ownerData, ref, book: `${scope.kind}:${scope.id}` } });
    }
  };
  for (const thread of threads) {
    const owner: Owner = { ref: `thread:${thread.id}`, kind: "thread", id: thread.id, title: thread.title, path: sources.threads.path };
    if (thread.secretRef) checkRef(thread.secretRef, owner);
    for (const ref of thread.characterRefs) checkRef(ref, owner);
    for (const id of thread.relatedThreads) checkRef(`thread:${id}`, owner);
    for (const ref of thread.decisionRefs) checkRef(ref, owner);
    if (thread.expectedResolution?.book) checkRef(thread.expectedResolution.book, owner);
    if (thread.expectedResolution?.chapter) checkRef(thread.expectedResolution.chapter, owner);
    for (const point of thread.points) {
      const pointOwner: Owner = { ref: pointRef(thread, point), kind: "point", id: point.id, title: thread.title, path: sources.threads.path };
      checkRef(point.target, pointOwner);
      for (const id of point.threads) checkRef(`thread:${id}`, pointOwner);
      if (point.evidence) checkRef(point.evidence.ref, pointOwner);
    }
  }
  for (const arc of sources.arcs.value.arcs) {
    const owner: Owner = { ref: `arc:${arc.id}`, kind: "arc", id: arc.id, title: arc.title, path: sources.arcs.path };
    for (const ref of arc.subjectRefs) checkRef(ref, owner);
    for (const id of arc.relatedThreads) checkRef(`thread:${id}`, owner);
    for (const item of arc.perBook) checkRef(item.book, owner);
    for (const stage of arc.stages) {
      const stageOwner: Owner = { ref: `arc:${arc.id}/point:${stage.id}`, kind: "stage", id: stage.id, title: arc.title, path: sources.arcs.path };
      checkRef(stage.target, stageOwner);
      if (stage.evidence) checkRef(stage.evidence.ref, stageOwner);
    }
  }
  for (const proposition of sources.knowledge.value.propositions) {
    const owner: Owner = { ref: `knowledge:${proposition.id}`, kind: "proposition", id: proposition.id, title: proposition.statement, path: sources.knowledge.path };
    if (proposition.secretRef) checkRef(proposition.secretRef, owner);
    for (const holder of proposition.holders) {
      if (holder.who !== READER_HOLDER) checkRef(holder.who, owner);
      if (holder.from) checkRef(holder.from, owner);
      if (holder.until) checkRef(holder.until, owner);
    }
  }
  for (const { link, provenance } of registry.links) {
    const owner: Owner = link.derived ? { ref: link.cause, kind: "event", id: link.cause, path: provenance.path } : { ref: `causal:${link.id}`, kind: "link", id: link.id, path: provenance.path };
    if (!link.derived) checkRef(link.cause, owner);
    checkRef(link.effect, owner);
  }
  const contracts: Array<{ ref: string; place: string; contract: NarrativeContract; chapter: number; scene?: string; written: boolean; path: string }> = [];
  for (const entry of sources.outline) {
    if (entry.contract) contracts.push({ ref: contractGraphRef(entry.ref), place: entry.ref, contract: entry.contract, chapter: entry.number, written: entry.written, path: entry.path });
    for (const item of entry.scenePlan) {
      const resolution = resolveGraphRef(sources, `${entry.ref}/scene:${item.id}`);
      const scene = resolution.canonical && resolution.canonical.startsWith("scene:") ? resolution.canonical : `scene:${item.id}`;
      if (item.contract) contracts.push({ ref: contractGraphRef(entry.ref, scene.slice("scene:".length)), place: scene, contract: item.contract, chapter: entry.number, scene: item.id, written: Boolean(resolution.scene), path: entry.path });
      for (const name of [...(item.pov ? [item.pov] : []), ...item.dialogueIntents.flatMap((intent) => intent.speakers)]) {
        if (readRef(name).ref) checkRef(name, { ref: contractGraphRef(entry.ref, scene.slice("scene:".length)), kind: "plan", id: item.id, title: `${entry.number}`, path: entry.path });
      }
    }
  }
  for (const contract of contracts) {
    const owner: Owner = { ref: contract.ref, kind: "contract", id: contract.scene ?? `${contract.chapter}`, title: `${contract.chapter}`, path: contract.path };
    for (const item of [...contract.contract.must, ...contract.contract.mustNot]) for (const ref of item.refs) checkRef(ref, owner);
    for (const ref of contract.contract.refs) checkRef(ref, owner);
    for (const evidence of contract.contract.evidence) if (evidence.target) checkRef(evidence.target, owner);
  }
  for (const term of sources.glossary.value.terms) if (term.refersTo) checkRef(term.refersTo, { ref: `glossary:${term.id}`, kind: "term", id: term.id, title: term.term, path: sources.glossary.path });
  for (const voice of sources.voices) for (const step of voice.voice?.evolution ?? []) checkRef(step.from, { ref: `voice:${voice.slug}`, kind: "voice", id: voice.slug, title: voice.name, path: voice.path });

  // ─── Points recorded twice ────────────────────────────────────────────────
  for (const [id, records] of registry.points) {
    if (records.length > 1) add({ code: "duplicate_point", severity: "error", refs: records.map((record) => pointRef(record.thread, record.point)), path: sources.threads.path, data: { variant: "id", point: id, count: records.length } });
  }
  for (const thread of threads) {
    const kept = new Map<string, NarrativeThreadPoint>();
    for (const point of thread.points) {
      const key = `${point.role}|${canonicalGraphRef(sources, point.target)}|${point.instruction.replace(/\s+/g, " ").trim().toLowerCase()}`;
      const first = kept.get(key);
      if (first && first.id !== point.id) add({ code: "duplicate_point", severity: "warning", refs: [`thread:${thread.id}`, pointRef(thread, first), pointRef(thread, point)], path: sources.threads.path, data: { variant: "same", thread: thread.title, point: point.id, other: first.id } });
      else kept.set(key, point);
    }
  }

  // ─── Setups, payoffs, statuses ────────────────────────────────────────────
  for (const thread of threads) {
    const threadRef = `thread:${thread.id}`;
    const points = activeThreadPoints(sources, thread);
    if (thread.status !== "dropped") {
      const placed = points
        .map((point) => ({ point, at: positionOf(point.target) }))
        .filter((entry): entry is { point: NarrativeThreadPoint; at: GraphPosition } => entry.at !== undefined && !entry.at.external);
      const first = (roles: readonly string[]) => placed.filter((entry) => roles.includes(entry.point.role)).sort((left, right) => compareGraphPositions(left.at, right.at))[0];
      const setup = first(SETUP_POINT_ROLES);
      const payoff = first(PAYOFF_POINT_ROLES);
      if (setup && payoff && isGraphPositionBefore(payoff.at, setup.at)) {
        const reason = payoff.point.intentional?.reason ?? (thread.nonLinear ? "the thread is told out of order" : undefined);
        const intentional = Boolean(thread.nonLinear || payoff.point.intentional);
        add({
          code: "payoff_before_setup",
          severity: intentional ? "info" : "warning",
          refs: [threadRef, pointRef(thread, payoff.point), pointRef(thread, setup.point)],
          ...(intentional ? { intentional: true as const } : {}),
          path: sources.threads.path,
          data: { thread: thread.title, payoffChapter: payoff.at.chapter, setupChapter: setup.at.chapter, ...(reason ? { reason } : {}) },
        });
      }
    }
    const resolution = threadResolution(sources, thread, { order, ...(options.lastChapter !== undefined ? { lastChapter: options.lastChapter } : {}) });
    const planted = points.some((point) => SETUP_POINT_ROLES.includes(point.role));
    if (resolution.state === "unresolved" && planted) {
      const variant = resolution.reason.startsWith("its payoff is beyond") ? "beyond" : resolution.reason.startsWith("it is deferred") ? "deferred" : "none";
      add({ code: "missing_payoff", severity: thread.priority === "minor" ? "info" : "warning", refs: [threadRef], path: sources.threads.path, data: { variant, thread: thread.title } });
    }
    if (thread.status === "resolved" && !points.some((point) => PAYOFF_POINT_ROLES.includes(point.role))) {
      add({ code: "inconsistent_status", severity: "warning", refs: [threadRef], path: sources.threads.path, data: { variant: "resolved_without_payoff", thread: thread.title } });
    }
    for (const point of thread.points) {
      if (point.proseStatus === "verified" && !point.evidence) add({ code: "inconsistent_status", severity: "warning", refs: [threadRef, pointRef(thread, point)], path: sources.threads.path, data: { variant: "verified_without_evidence", thread: thread.title, point: point.id } });
    }
  }
  for (const arc of sources.arcs.value.arcs) {
    for (const stage of arc.stages) {
      if (stage.proseStatus === "verified" && !stage.evidence) add({ code: "inconsistent_status", severity: "warning", refs: [`arc:${arc.id}`, `arc:${arc.id}/point:${stage.id}`], path: sources.arcs.path, data: { variant: "stage_verified_without_evidence", arc: arc.title, point: stage.id } });
    }
  }

  // ─── Contracts and evidence ───────────────────────────────────────────────
  const texts: NarrativeTexts = options.texts ?? new Map();
  for (const contract of contracts) {
    const status = contractEvidenceStatus(contract.contract, texts);
    const place: Record<string, string | number> = contract.scene ? { chapter: contract.chapter, scene: contract.scene } : { chapter: contract.chapter };
    if (contract.written) {
      for (const requirement of status.requirements) {
        if (requirement.status !== "missing") continue;
        const text = contract.contract.must.find((item) => item.id === requirement.id)?.text ?? "";
        add({ code: "contract_unimplemented", severity: "warning", refs: [contract.ref, `${contract.ref}#${requirement.id}`, contract.place], path: contract.path, data: { ...place, requirement: requirement.id, text: quote(text) } });
      }
    }
    for (const evidence of status.evidence) {
      if (evidence.status !== "stale") continue;
      add({ code: "stale_evidence", severity: "warning", refs: [contract.ref, `${contract.ref}#${evidence.requirement}`, evidence.target], path: contract.path, data: { variant: "contract", ...place, requirement: evidence.requirement, quote: quote(evidence.quote) } });
    }
  }
  for (const thread of threads) {
    for (const point of thread.points) {
      if (!point.evidence) continue;
      const text = textFor(texts, point.evidence.ref);
      const gone = text ? !quoteInText(text.text, point.evidence.quote) : point.proseStatus === "stale";
      if (gone) add({ code: "stale_evidence", severity: "warning", refs: [`thread:${thread.id}`, pointRef(thread, point), point.evidence.ref], path: sources.threads.path, data: { variant: "point", thread: thread.title, point: point.id, quote: quote(point.evidence.quote) } });
    }
  }

  // ─── Causes ───────────────────────────────────────────────────────────────
  const causal = graph.edges.filter((edge) => edge.id.startsWith("causal:") && edge.kind !== "prevents");
  for (const component of cyclesOf(causal)) {
    const allowed = component.find((edge) => edge.attributes?.worldRule !== undefined || edge.attributes?.intentional === true);
    const rule = typeof allowed?.attributes?.worldRule === "string" ? allowed.attributes.worldRule : undefined;
    add({
      code: "causal_cycle",
      severity: allowed ? "info" : "error",
      refs: component.map((edge) => edge.id),
      ...(allowed ? { intentional: true as const } : {}),
      data: { chain: [...component.map((edge) => edge.source), component[0].source].join(" → "), ...(rule ? { rule } : {}) },
    });
  }
  for (const edge of causal) {
    const cause = registry.timeline.get(readRef(edge.source).ref?.segments[0]?.kind === "timeline-event" ? readRef(edge.source).ref?.segments[0]?.id ?? "" : "");
    const effect = registry.timeline.get(readRef(edge.target).ref?.segments[0]?.kind === "timeline-event" ? readRef(edge.target).ref?.segments[0]?.id ?? "" : "");
    if (!cause?.date || !effect?.date || compareDiegeticDates(effect.date, cause.date) !== -1) continue;
    const rule = typeof edge.attributes?.worldRule === "string" ? edge.attributes.worldRule : undefined;
    const allowed = Boolean(rule) || edge.attributes?.intentional === true;
    add({ code: "effect_before_cause", severity: allowed ? "info" : "warning", refs: [edge.id, edge.source, edge.target], ...(allowed ? { intentional: true as const } : {}), path: edge.provenance.path, data: { cause: cause.title, effect: effect.title, ...(rule ? { rule } : {}) } });
  }

  // ─── Knowledge ────────────────────────────────────────────────────────────
  const chapterOf = (ref: string | undefined) => (ref ? positionOf(ref)?.chapter : undefined);
  for (const proposition of allNarrativePropositions(sources)) {
    const knowledgeRef = `knowledge:${proposition.id}`;
    for (const holder of proposition.holders) {
      const from = holder.from ? positionOf(holder.from) : undefined;
      const until = holder.until ? positionOf(holder.until) : undefined;
      if (from && until && compareGraphPositions(until, from) < 0) add({ code: "knowledge_before_acquisition", severity: "warning", refs: [knowledgeRef, holder.who], data: { variant: "until_before_from", who: holder.who, statement: quote(proposition.statement), from: from.chapter, until: until.chapter } });
      if (holder.state !== "lies_about") continue;
      const knows = proposition.holders.filter((other) => other.who === holder.who && other.state === "knows");
      if (!knows.length) continue;
      const knownBefore = knows.some((other) => {
        if (!other.from) return true;
        const start = positionOf(other.from);
        return start !== undefined && (!from || compareGraphPositions(start, from) <= 0);
      });
      if (!knownBefore) {
        const learned = knows.map((other) => chapterOf(other.from)).filter((chapter): chapter is number => chapter !== undefined).sort((left, right) => left - right)[0];
        add({ code: "knowledge_before_acquisition", severity: "warning", refs: [knowledgeRef, holder.who], data: { variant: "lie_before_knowing", who: holder.who, statement: quote(proposition.statement), from: from?.chapter ?? 0, ...(learned !== undefined ? { learned } : {}) } });
      }
    }
  }
  for (const contract of contracts) {
    const at = positionOf(contract.place);
    for (const item of contract.contract.must) {
      const characters = item.refs.filter((ref) => readRef(ref).ref?.segments[0]?.kind === "character");
      const known = item.refs.filter((ref) => readRef(ref).ref?.segments[0]?.kind === "knowledge");
      for (const ref of known) {
        const proposition = registry.propositionById.get(readRef(ref).ref?.segments[0]?.id ?? "");
        if (!proposition) continue;
        for (const character of characters) {
          const { current, next } = knowledgeHolderStateAt(sources, proposition, character, at, order);
          if (current && (current.state === "knows" || current.state === "lies_about" || current.state === "suspects")) continue;
          add({ code: "knowledge_before_acquisition", severity: "warning", refs: [`${contract.ref}#${item.id}`, character, ref], path: contract.path, data: { variant: "contract", who: character, statement: quote(proposition.statement), chapter: contract.chapter, ...(next?.from && chapterOf(next.from) !== undefined ? { learned: chapterOf(next.from) as number } : {}) } });
        }
      }
    }
  }

  // ─── Reveals of secrets ───────────────────────────────────────────────────
  for (const thread of threads) {
    if (!thread.secretRef) continue;
    const slug = readRef(thread.secretRef).ref?.segments[0]?.id;
    const reveal = slug ? secretRevealRef(sources, slug) : undefined;
    const threshold = reveal ? order.position(reveal) : undefined;
    if (!slug || !threshold) continue;
    const secret = registry.secrets.get(slug)?.title ?? slug;
    for (const point of activeThreadPoints(sources, thread)) {
      if (!PAYOFF_POINT_ROLES.includes(point.role)) continue;
      const at = positionOf(point.target);
      if (!at || at.external || !isGraphPositionBefore(at, threshold)) continue;
      add({
        code: "reveal_before_threshold",
        severity: point.intentional ? "info" : "warning",
        refs: [`thread:${thread.id}`, pointRef(thread, point), thread.secretRef],
        ...(point.intentional ? { intentional: true as const } : {}),
        path: sources.threads.path,
        data: { thread: thread.title, chapter: at.chapter, secret, reveal: threshold.chapter },
      });
    }
  }
  const rank: Record<GraphCheckSeverity, number> = { error: 0, warning: 1, info: 2 };
  const kept = findings
    .map((draft, index) => ({ draft, index }))
    .sort((left, right) => rank[left.draft.severity] - rank[right.draft.severity] || left.index - right.index)
    .slice(0, GRAPH_FINDINGS_MAX)
    .map(({ draft }) => ({ ...draft, message: graphCheckText({ ...draft, message: "" }, "en") }));
  return { findings: kept, total };
}

/** The cycles of the causal edges (their strongly connected components, and the edges inside each), in a stable order. */
function cyclesOf(edges: readonly GraphEdge[]): GraphEdge[][] {
  const nodes = [...new Set(edges.flatMap((edge) => [edge.source, edge.target]))];
  const out = new Map<string, GraphEdge[]>();
  for (const edge of edges) {
    const list = out.get(edge.source);
    if (list) list.push(edge);
    else out.set(edge.source, [edge]);
  }
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];
  let counter = 0;
  for (const root of nodes) {
    if (index.has(root)) continue;
    const work: Array<{ node: string; next: number }> = [{ node: root, next: 0 }];
    index.set(root, counter);
    low.set(root, counter);
    counter += 1;
    stack.push(root);
    onStack.add(root);
    while (work.length) {
      const frame = work[work.length - 1];
      const outgoing = out.get(frame.node) ?? [];
      if (frame.next < outgoing.length) {
        const target = outgoing[frame.next].target;
        frame.next += 1;
        if (!index.has(target)) {
          index.set(target, counter);
          low.set(target, counter);
          counter += 1;
          stack.push(target);
          onStack.add(target);
          work.push({ node: target, next: 0 });
        } else if (onStack.has(target)) low.set(frame.node, Math.min(low.get(frame.node)!, index.get(target)!));
        continue;
      }
      work.pop();
      if (work.length) {
        const parent = work[work.length - 1].node;
        low.set(parent, Math.min(low.get(parent)!, low.get(frame.node)!));
      }
      if (low.get(frame.node) === index.get(frame.node)) {
        const component: string[] = [];
        let member: string | undefined;
        do {
          member = stack.pop();
          if (member === undefined) break;
          onStack.delete(member);
          component.push(member);
        } while (member !== frame.node);
        components.push(component);
      }
    }
  }
  const cycles: GraphEdge[][] = [];
  for (const component of components) {
    const members = new Set(component);
    const inside = edges.filter((edge) => members.has(edge.source) && members.has(edge.target));
    if (component.length > 1 || inside.some((edge) => edge.source === edge.target)) cycles.push(inside.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)));
  }
  return cycles.sort((left, right) => (left[0].id < right[0].id ? -1 : 1));
}

// ─── What the findings say ──────────────────────────────────────────────────

function owner(data: Record<string, string | number>, it: boolean): string {
  const id = String(data.ownerId ?? "");
  const title = String(data.ownerTitle ?? id);
  switch (data.ownerKind) {
    case "thread":
      return it ? `Il filo «${title}»` : `The thread «${title}»`;
    case "point":
      return it ? `Il punto ${id} del filo «${title}»` : `The point ${id} of the thread «${title}»`;
    case "arc":
      return it ? `L'arco «${title}»` : `The arc «${title}»`;
    case "stage":
      return it ? `La tappa ${id} dell'arco «${title}»` : `The stage ${id} of the arc «${title}»`;
    case "proposition":
      return it ? `La proposizione «${truncate(title, 80)}»` : `The proposition «${truncate(title, 80)}»`;
    case "link":
      return it ? `Il legame causale ${id}` : `The causal link ${id}`;
    case "event":
      return it ? `L'evento ${id}` : `The event ${id}`;
    case "contract":
      return it ? `Il contratto del capitolo ${title}` : `The contract of chapter ${title}`;
    case "plan":
      return it ? `Il piano della scena ${id} del capitolo ${title}` : `The plan of the scene ${id} of chapter ${title}`;
    case "term":
      return it ? `Il termine «${title}» del glossario` : `The glossary term «${title}»`;
    case "voice":
      return it ? `La voce di ${title}` : `The voice of ${title}`;
    default:
      return it ? `L'elemento ${id}` : `The item ${id}`;
  }
}

function placeOf(data: Record<string, string | number>, it: boolean): string {
  return data.scene !== undefined ? (it ? `la scena ${data.scene} del capitolo ${data.chapter}` : `the scene ${data.scene} of chapter ${data.chapter}`) : it ? `il capitolo ${data.chapter}` : `chapter ${data.chapter}`;
}

/** A finding in words, in English or in Italian (the language of the book, or of the interface). */
export function graphCheckText(finding: GraphCheckFinding, language: string): string {
  const it = isItalian(language);
  const data = finding.data ?? {};
  const intentional = finding.intentional === true;
  switch (finding.code) {
    case "missing_ref": {
      const who = owner(data, it);
      if (data.status === "invalid") return it ? `${who} rimanda a ${data.ref}, che non è un riferimento valido.` : `${who} points to ${data.ref}, which is not a valid reference.`;
      return it ? `${who} rimanda a ${data.ref}, che questo libro non ha.` : `${who} points to ${data.ref}, which this book does not have.`;
    }
    case "legacy_ref":
      return it
        ? `${owner(data, it)} indica ${data.ref} con il numero o con la cartella: una rinumerazione o un cambio di nome lo rompe; indicalo con il suo uid.`
        : `${owner(data, it)} names ${data.ref} by its number or its folder: a renumbering or a rename breaks it; name it by its uid.`;
    case "cross_book_unauthorized":
      return it ? `${owner(data, it)} rimanda dentro ${data.book} (${data.ref}), che non puoi aprire.` : `${owner(data, it)} points into ${data.book} (${data.ref}), which you may not open.`;
    case "duplicate_point":
      if (data.variant === "id") return it ? `Il punto ${data.point} è registrato ${data.count} volte: un punto è un solo record (con «threads» lo condividono più fili).` : `The point ${data.point} is recorded ${data.count} times: a point is one record (several threads share it with «threads»).`;
      return it ? `Il filo «${data.thread}» ha due volte lo stesso punto (${data.other} e ${data.point}).` : `The thread «${data.thread}» has the same point twice (${data.other} and ${data.point}).`;
    case "payoff_before_setup": {
      const why = intentional ? (it ? `: voluto${data.reason ? ` (${data.reason})` : ""}` : `: intentional${data.reason ? ` (${data.reason})` : ""}`) : "";
      return it
        ? `Il filo «${data.thread}» si chiude nel capitolo ${data.payoffChapter} prima di essere preparato (capitolo ${data.setupChapter})${why}.`
        : `The thread «${data.thread}» pays off in chapter ${data.payoffChapter} before it is set up (chapter ${data.setupChapter})${why}.`;
    }
    case "missing_payoff":
      if (data.variant === "beyond") return it ? `Il filo «${data.thread}» è aperto: la sua chiusura è dopo l'ultimo capitolo del libro.` : `The thread «${data.thread}» is open: its payoff is after the last chapter of the book.`;
      if (data.variant === "deferred") return it ? `Il filo «${data.thread}» è rimandato senza un motivo e non ha una chiusura in questo libro.` : `The thread «${data.thread}» is deferred without a reason and has no payoff in this book.`;
      return it ? `Il filo «${data.thread}» è preparato ma non ha una chiusura in questo libro.` : `The thread «${data.thread}» is set up but has no payoff in this book.`;
    case "inconsistent_status":
      if (data.variant === "resolved_without_payoff") return it ? `Il filo «${data.thread}» è segnato come risolto ma non ha una chiusura.` : `The thread «${data.thread}» is marked resolved but has no payoff.`;
      if (data.variant === "stage_verified_without_evidence") return it ? `La tappa ${data.point} dell'arco «${data.arc}» è verificata nel testo ma non ha prove: la verifica solo una citazione del testo.` : `The stage ${data.point} of the arc «${data.arc}» is verified in the prose but has no evidence: only a quote of the text verifies it.`;
      return it ? `Il punto ${data.point} del filo «${data.thread}» è verificato nel testo ma non ha prove: lo verifica solo una citazione del testo.` : `The point ${data.point} of the thread «${data.thread}» is verified in the prose but has no evidence: only a quote of the text verifies it.`;
    case "contract_unimplemented": {
      const place = placeOf(data, it);
      return it
        ? `${place.charAt(0).toUpperCase()}${place.slice(1)} è già ${data.scene !== undefined ? "scritta" : "scritto"}, ma l'obbligo «${data.text}» (${data.requirement}) del suo contratto non ha prove nel testo.`
        : `${place.charAt(0).toUpperCase()}${place.slice(1)} is written, but the requirement «${data.text}» (${data.requirement}) of its contract has no evidence in the text.`;
    }
    case "causal_cycle":
      if (intentional) return it ? `Un ciclo di cause: ${data.chain}, che il mondo permette${data.rule ? ` (${data.rule})` : ""}.` : `A cycle of causes: ${data.chain}, which the world allows${data.rule ? ` (${data.rule})` : ""}.`;
      return it ? `Un ciclo di cause: ${data.chain}. Un effetto non può causare la sua causa, a meno che una regola del mondo lo permetta.` : `A cycle of causes: ${data.chain}. An effect cannot cause its cause unless a rule of the world allows it.`;
    case "effect_before_cause":
      return it
        ? `«${data.cause}» causa «${data.effect}», che nel tempo della storia avviene prima${intentional ? `: il mondo lo permette${data.rule ? ` (${data.rule})` : ""}` : ""}.`
        : `«${data.cause}» causes «${data.effect}», which happens before it in the story's time${intentional ? `: the world allows it${data.rule ? ` (${data.rule})` : ""}` : ""}.`;
    case "knowledge_before_acquisition":
      if (data.variant === "until_before_from") return it ? `Quello che ${data.who} sa di «${data.statement}» finisce (capitolo ${data.until}) prima di cominciare (capitolo ${data.from}).` : `What ${data.who} knows of «${data.statement}» ends (chapter ${data.until}) before it begins (chapter ${data.from}).`;
      if (data.variant === "lie_before_knowing") return it ? `${data.who} mente su «${data.statement}» dal capitolo ${data.from}, prima di saperlo${data.learned !== undefined ? ` (lo sa dal capitolo ${data.learned})` : ""}.` : `${data.who} lies about «${data.statement}» from chapter ${data.from}, before knowing it${data.learned !== undefined ? ` (known from chapter ${data.learned})` : ""}.`;
      return it
        ? `Il contratto del capitolo ${data.chapter} fa agire ${data.who} su «${data.statement}», che ${data.who} ${data.learned !== undefined ? `scopre solo nel capitolo ${data.learned}` : "non sa"}.`
        : `The contract of chapter ${data.chapter} has ${data.who} act on «${data.statement}», which ${data.who} ${data.learned !== undefined ? `only learns in chapter ${data.learned}` : "does not know"}.`;
    case "reveal_before_threshold":
      return it
        ? `Il filo «${data.thread}» scioglie il segreto «${data.secret}» nel capitolo ${data.chapter}, prima che il segreto sia rivelato (capitolo ${data.reveal})${intentional ? ": voluto" : ""}.`
        : `The thread «${data.thread}» pays off the secret «${data.secret}» in chapter ${data.chapter}, before the secret is revealed (chapter ${data.reveal})${intentional ? ": intentional" : ""}.`;
    case "stale_evidence":
      if (data.variant === "contract") return it ? `La prova dell'obbligo ${data.requirement} del contratto del${data.scene !== undefined ? "la" : ""} ${placeOf(data, it).replace(/^(il|la) /, "")} non è più nel testo: «${data.quote}».` : `The evidence of the requirement ${data.requirement} of the contract of ${placeOf(data, it)} is no longer in the text: «${data.quote}».`;
      return it ? `La prova del punto ${data.point} del filo «${data.thread}» non è più nel testo: «${data.quote}».` : `The evidence of the point ${data.point} of the thread «${data.thread}» is no longer in the text: «${data.quote}».`;
  }
}
