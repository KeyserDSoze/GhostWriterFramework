import type { BookFileChange } from "../book/store.js";
import { readRef } from "../refs/refs.js";
import { NARRATIVE_ARCS_FILE, narrativeArcProblems, requireNarrativeArcs, serializeNarrativeArcs, type NarrativeArc } from "./arcs.js";
import { NARRATIVE_CAUSALITY_FILE, causalLinkProblems, requireNarrativeCausality, serializeNarrativeCausality, type CausalLink } from "./causality.js";
import { NARRATIVE_KNOWLEDGE_FILE, narrativePropositionProblems, requireNarrativeKnowledge, serializeNarrativeKnowledge, type NarrativeProposition } from "./knowledge.js";
import type { GraphSources, NarrativeDesignStatus, NarrativeEvidence, NarrativeProseStatus } from "./model.js";
import { resolveGraphRef } from "./resolve.js";
import { dayOf } from "./shared.js";
import {
  NARRATIVE_THREADS_FILE,
  narrativeThreadProblems,
  requireNarrativeThreads,
  serializeNarrativeThreads,
  threadPointProblems,
  type NarrativeExpectedResolution,
  type NarrativeIntentional,
  type NarrativeThread,
  type NarrativeThreadKind,
  type NarrativeThreadOutcome,
  type NarrativeThreadPoint,
  type NarrativeThreadPriority,
  type NarrativeThreadStatus,
  type ThreadPointRole,
} from "./threads.js";

/**
 * A change of the graph as a PROPOSAL (of an agent, of the Copilot, of an editor): threads and points added, changed or removed, arcs, causal links and
 * propositions added. Nothing applies it by itself: `validateGraphDelta` says what is wrong with it against the book (ids that do not exist or already exist,
 * references that are not ones or name nothing), and `applyGraphDelta` turns it into the changes of the files, each expecting the file as it was read, for
 * the caller to commit (or not) in one commit.
 */

/** A change of a thread: a value sets a field, `null` takes it away, a field not given stays. `intentionalOpen` gets who and when if it lacks them. */
export interface NarrativeThreadPatch {
  title?: string;
  kind?: NarrativeThreadKind;
  priority?: NarrativeThreadPriority;
  status?: NarrativeThreadStatus;
  description?: string | null;
  secretRef?: string | null;
  characterRefs?: string[];
  relatedThreads?: string[];
  decisionRefs?: string[];
  expectedResolution?: NarrativeExpectedResolution | null;
  outcome?: NarrativeThreadOutcome | null;
  outcomeReason?: string | null;
  intentionalOpen?: { reason: string; by?: string; at?: string } | null;
  nonLinear?: boolean | null;
}

/** A change of a point: a value sets a field, `null` takes it away, a field not given stays. */
export interface ThreadPointPatch {
  role?: ThreadPointRole;
  target?: string;
  threads?: string[];
  order?: number | null;
  designStatus?: NarrativeDesignStatus;
  proseStatus?: NarrativeProseStatus;
  instruction?: string;
  evidence?: NarrativeEvidence | null;
  intentional?: NarrativeIntentional | null;
  note?: string | null;
}

/** A proposal of changes to the graph's files: nothing is applied until the caller commits the changes of `applyGraphDelta`. */
export interface GraphDelta {
  addThreads?: NarrativeThread[];
  updateThreads?: Array<{ id: string; patch: NarrativeThreadPatch }>;
  addPoints?: Array<{ thread: string; point: NarrativeThreadPoint }>;
  updatePoints?: Array<{ id: string; patch: ThreadPointPatch }>;
  removePoints?: string[];
  addArcs?: NarrativeArc[];
  addLinks?: CausalLink[];
  addPropositions?: NarrativeProposition[];
}

/** What `validateGraphDelta` says: valid when there is no problem. */
export interface GraphDeltaValidation {
  valid: boolean;
  problems: string[];
}

/** A delta that cannot be applied, with every reason (in English). */
export class GraphDeltaError extends Error {
  readonly code = "graph_delta_invalid";

  constructor(readonly problems: string[]) {
    super(`The proposed change of the narrative graph cannot be applied: ${problems.join("; ")}.`);
    this.name = "GraphDeltaError";
  }
}

/** A file as it was read: its content and its hash (`null`: the file does not exist). */
export interface GraphDeltaFile {
  content: string;
  hash: string;
}

/** The files a delta changes, as they were read (absent: not given; `null`: the file does not exist). */
export interface GraphDeltaFiles {
  threads?: GraphDeltaFile | null;
  arcs?: GraphDeltaFile | null;
  causality?: GraphDeltaFile | null;
  knowledge?: GraphDeltaFile | null;
}

interface DeltaState {
  threads: readonly NarrativeThread[];
  arcs: readonly NarrativeArc[];
  links: readonly CausalLink[];
  propositions: readonly NarrativeProposition[];
}

function patchThread(thread: NarrativeThread, patch: NarrativeThreadPatch, now?: Date): NarrativeThread {
  const next: NarrativeThread = { ...thread };
  const set = <Key extends keyof NarrativeThread>(key: Key, value: NarrativeThread[Key] | null | undefined) => {
    if (value === undefined) return;
    if (value === null) delete next[key];
    else next[key] = value;
  };
  if (patch.title !== undefined) next.title = patch.title.trim();
  if (patch.kind !== undefined) next.kind = patch.kind;
  if (patch.priority !== undefined) next.priority = patch.priority;
  if (patch.status !== undefined) next.status = patch.status;
  set("description", patch.description);
  set("secretRef", patch.secretRef);
  if (patch.characterRefs !== undefined) next.characterRefs = [...patch.characterRefs];
  if (patch.relatedThreads !== undefined) next.relatedThreads = [...patch.relatedThreads];
  if (patch.decisionRefs !== undefined) next.decisionRefs = [...patch.decisionRefs];
  set("expectedResolution", patch.expectedResolution);
  set("outcome", patch.outcome);
  set("outcomeReason", patch.outcomeReason);
  if (patch.intentionalOpen === null) delete next.intentionalOpen;
  else if (patch.intentionalOpen !== undefined) next.intentionalOpen = { reason: patch.intentionalOpen.reason, by: patch.intentionalOpen.by || "author", at: patch.intentionalOpen.at || (now ? dayOf(now) : "") };
  if (patch.nonLinear === null || patch.nonLinear === false) delete next.nonLinear;
  else if (patch.nonLinear === true) next.nonLinear = true;
  return next;
}

function patchPoint(point: NarrativeThreadPoint, patch: ThreadPointPatch): NarrativeThreadPoint {
  const next: NarrativeThreadPoint = { ...point };
  if (patch.role !== undefined) next.role = patch.role;
  if (patch.target !== undefined) next.target = patch.target;
  if (patch.threads !== undefined) next.threads = [...patch.threads];
  if (patch.designStatus !== undefined) next.designStatus = patch.designStatus;
  if (patch.proseStatus !== undefined) next.proseStatus = patch.proseStatus;
  if (patch.instruction !== undefined) next.instruction = patch.instruction.trim();
  for (const key of ["order", "evidence", "intentional", "note"] as const) {
    const value = patch[key];
    if (value === undefined) continue;
    if (value === null) delete next[key];
    else (next as unknown as Record<string, unknown>)[key] = value;
  }
  return next;
}

/** What is wrong with a delta against a state of the files; `refProblem` checks the references against the book when the caller has it. */
function deltaProblems(state: DeltaState, delta: GraphDelta, refProblem?: (ref: string, threads: ReadonlySet<string>) => string | undefined): string[] {
  const problems: string[] = [];
  const threads = new Set(state.threads.map((thread) => thread.id));
  const points = new Map<string, string>();
  for (const thread of state.threads) for (const point of thread.points) if (!points.has(point.id)) points.set(point.id, thread.id);
  const added = new Set<string>();
  for (const thread of delta.addThreads ?? []) {
    const id = String(thread?.id ?? "");
    if (!id) {
      problems.push("a new thread has no id");
      continue;
    }
    if (threads.has(id) || added.has(id)) problems.push(`the thread ${id} already exists`);
    added.add(id);
  }
  const allThreads = new Set([...threads, ...added]);
  const refs = (list: readonly (string | undefined)[], where: string) => {
    if (!refProblem) return;
    for (const ref of list) {
      if (!ref) continue;
      const problem = refProblem(ref, allThreads);
      if (problem) problems.push(`${where}: ${problem}`);
    }
  };
  const newPoint = (point: NarrativeThreadPoint, thread: string) => {
    const id = String(point?.id ?? "");
    if (!id) return problems.push(`a new point of the thread ${thread} has no id`);
    if (points.has(id)) problems.push(`the point ${id} already exists (in the thread ${points.get(id)})`);
    else points.set(id, thread);
    problems.push(...threadPointProblems(point, thread));
    refs([point.target, ...(point.threads ?? []).map((other) => `thread:${other}`), point.evidence?.ref], `the point ${id}`);
    return undefined;
  };
  for (const thread of delta.addThreads ?? []) {
    if (!thread?.id) continue;
    problems.push(...narrativeThreadProblems(thread));
    refs([thread.secretRef, ...(thread.characterRefs ?? []), ...(thread.relatedThreads ?? []).map((other) => `thread:${other}`), ...(thread.decisionRefs ?? []), thread.expectedResolution?.book, thread.expectedResolution?.chapter], `the thread ${thread.id}`);
    for (const point of thread.points ?? []) newPoint(point, thread.id);
  }
  for (const { id, patch } of delta.updateThreads ?? []) {
    const thread = state.threads.find((entry) => entry.id === id) ?? (delta.addThreads ?? []).find((entry) => entry?.id === id);
    if (!thread) {
      problems.push(`there is no thread ${id} to change`);
      continue;
    }
    const next = patchThread(thread, patch ?? {});
    problems.push(...narrativeThreadProblems({ ...next, points: [] }));
    refs([patch?.secretRef ?? undefined, ...(patch?.characterRefs ?? []), ...(patch?.relatedThreads ?? []).map((other) => `thread:${other}`), ...(patch?.decisionRefs ?? []), patch?.expectedResolution?.book, patch?.expectedResolution?.chapter], `the thread ${id}`);
  }
  for (const { thread, point } of delta.addPoints ?? []) {
    if (!allThreads.has(thread)) {
      problems.push(`there is no thread ${thread} to add the point ${String(point?.id ?? "")} to`);
      continue;
    }
    newPoint(point, thread);
  }
  for (const { id, patch } of delta.updatePoints ?? []) {
    const owner = state.threads.find((thread) => thread.points.some((point) => point.id === id));
    const point = owner?.points.find((entry) => entry.id === id);
    if (!owner || !point) {
      problems.push(`there is no point ${id} to change`);
      continue;
    }
    problems.push(...threadPointProblems(patchPoint(point, patch ?? {}), owner.id));
    refs([patch?.target, ...(patch?.threads ?? []).map((other) => `thread:${other}`), patch?.evidence?.ref ?? undefined], `the point ${id}`);
  }
  for (const id of delta.removePoints ?? []) {
    if (!state.threads.some((thread) => thread.points.some((point) => point.id === id))) problems.push(`there is no point ${id} to remove`);
  }
  const unique = <T extends { id: string }>(list: readonly T[] | undefined, existing: readonly T[], what: string, check: (item: T) => string[], refsOf: (item: T) => Array<string | undefined>) => {
    const ids = new Set(existing.map((item) => item.id));
    for (const item of list ?? []) {
      const id = String(item?.id ?? "");
      if (!id) {
        problems.push(`a new ${what} has no id`);
        continue;
      }
      if (ids.has(id)) problems.push(`the ${what} ${id} already exists`);
      ids.add(id);
      problems.push(...check(item));
      refs(refsOf(item), `the ${what} ${id}`);
    }
  };
  unique(delta.addArcs, state.arcs, "arc", narrativeArcProblems, (arc) => [...(arc.subjectRefs ?? []), ...(arc.stages ?? []).map((stage) => stage.target), ...(arc.relatedThreads ?? []).map((other) => `thread:${other}`)]);
  unique(delta.addLinks, state.links, "causal link", causalLinkProblems, (link) => [link.cause, link.effect]);
  unique(delta.addPropositions, state.propositions, "proposition", narrativePropositionProblems, (proposition) => [proposition.secretRef, ...(proposition.holders ?? []).flatMap((holder) => [holder.who === "reader" ? undefined : holder.who, holder.from, holder.until])]);
  return [...new Set(problems)];
}

/**
 * What is wrong with a delta against the book: ids that do not exist (or exist already), references that are not references or name nothing of the book
 * (a reference into another book is not checked here), items that would not be read back. Valid when there is nothing to say.
 */
export function validateGraphDelta(sources: GraphSources, delta: GraphDelta): GraphDeltaValidation {
  const state: DeltaState = { threads: sources.threads.value.threads, arcs: sources.arcs.value.arcs, links: sources.causality.value.links, propositions: sources.knowledge.value.propositions };
  const problems = deltaProblems(state, delta, (ref, threads) => {
    const parsed = readRef(ref).ref;
    if (!parsed) return undefined;
    if (!parsed.scope && parsed.segments[0]?.kind === "thread" && parsed.segments.length === 1) return threads.has(parsed.segments[0].id) ? undefined : `${ref} does not exist`;
    const resolution = resolveGraphRef(sources, ref);
    return resolution.status === "missing" ? `${ref} names nothing of the book` : undefined;
  });
  return { valid: problems.length === 0, problems };
}

function touches(delta: GraphDelta): { threads: boolean; arcs: boolean; causality: boolean; knowledge: boolean } {
  return {
    threads: Boolean(delta.addThreads?.length || delta.updateThreads?.length || delta.addPoints?.length || delta.updatePoints?.length || delta.removePoints?.length),
    arcs: Boolean(delta.addArcs?.length),
    causality: Boolean(delta.addLinks?.length),
    knowledge: Boolean(delta.addPropositions?.length),
  };
}

/**
 * The changes that apply a delta to the files as they were read (`files`: each with its content and hash, `null` for a file that does not exist yet): one
 * change for each file the delta touches, expecting that file (a file changed since is a conflict at commit, never overwritten). Every key the engine does
 * not know is kept. Refused (`GraphDeltaError`) when the delta does not fit the files; a file the delta needs must be given.
 */
export function applyGraphDelta(files: GraphDeltaFiles, delta: GraphDelta, now: Date): BookFileChange[] {
  const touched = touches(delta);
  const need = (key: keyof GraphDeltaFiles, path: string) => {
    if (files[key] === undefined) throw new Error(`The change of the narrative graph changes ${path}: give the file as it was read (or null when it does not exist).`);
  };
  if (touched.threads) need("threads", NARRATIVE_THREADS_FILE);
  if (touched.arcs) need("arcs", NARRATIVE_ARCS_FILE);
  if (touched.causality) need("causality", NARRATIVE_CAUSALITY_FILE);
  if (touched.knowledge) need("knowledge", NARRATIVE_KNOWLEDGE_FILE);
  const content = (key: keyof GraphDeltaFiles) => files[key]?.content ?? null;
  const threads = touched.threads ? requireNarrativeThreads(content("threads")) : { schemaVersion: 2, threads: [], notes: "" };
  const arcs = touched.arcs ? requireNarrativeArcs(content("arcs")) : { arcs: [], notes: "" };
  const causality = touched.causality ? requireNarrativeCausality(content("causality")) : { links: [], notes: "" };
  const knowledge = touched.knowledge ? requireNarrativeKnowledge(content("knowledge")) : { propositions: [], notes: "" };
  const problems = deltaProblems({ threads: threads.threads, arcs: arcs.arcs, links: causality.links, propositions: knowledge.propositions }, delta);
  if (problems.length) throw new GraphDeltaError(problems);

  const changes: BookFileChange[] = [];
  const write = (key: keyof GraphDeltaFiles, path: string, next: string) => {
    const file = files[key];
    if (file && file.content === next) return;
    changes.push({ path, content: next, expectedHash: file ? file.hash : null });
  };
  if (touched.threads) {
    const stamp = (thread: NarrativeThread): NarrativeThread => (thread.intentionalOpen && (!thread.intentionalOpen.at || !thread.intentionalOpen.by) ? { ...thread, intentionalOpen: { ...thread.intentionalOpen, by: thread.intentionalOpen.by || "author", at: thread.intentionalOpen.at || dayOf(now) } } : thread);
    const updates = new Map((delta.updateThreads ?? []).map((entry) => [entry.id, entry.patch]));
    const pointUpdates = new Map((delta.updatePoints ?? []).map((entry) => [entry.id, entry.patch]));
    const removed = new Set(delta.removePoints ?? []);
    const next = [...threads.threads, ...(delta.addThreads ?? []).map(stamp)].map((thread) => {
      const patch = updates.get(thread.id);
      const patched = patch ? patchThread(thread, patch, now) : thread;
      const points = patched.points
        .filter((point) => !removed.has(point.id))
        .map((point) => {
          const pointPatch = pointUpdates.get(point.id);
          return pointPatch ? patchPoint(point, pointPatch) : point;
        });
      for (const { thread: owner, point } of delta.addPoints ?? []) if (owner === thread.id) points.push(point);
      return { ...patched, points };
    });
    write("threads", NARRATIVE_THREADS_FILE, serializeNarrativeThreads({ threads: next, notes: threads.notes }, content("threads")));
  }
  if (touched.arcs) write("arcs", NARRATIVE_ARCS_FILE, serializeNarrativeArcs({ arcs: [...arcs.arcs, ...(delta.addArcs ?? [])], notes: arcs.notes }, content("arcs")));
  if (touched.causality) write("causality", NARRATIVE_CAUSALITY_FILE, serializeNarrativeCausality({ links: [...causality.links, ...(delta.addLinks ?? [])], notes: causality.notes }, content("causality")));
  if (touched.knowledge) write("knowledge", NARRATIVE_KNOWLEDGE_FILE, serializeNarrativeKnowledge({ propositions: [...knowledge.propositions, ...(delta.addPropositions ?? [])], notes: knowledge.notes }, content("knowledge")));
  return changes;
}
