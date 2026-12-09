import { scriptDiagnostics, splitScriptFile } from "narrarium/script";
import { loadBookSnapshot, type BookSnapshot } from "../book/snapshot.js";
import type { BookStore } from "../book/store.js";
import { loadConsolidationLedger, consolidationRecord } from "../editorial/consolidation/ledger.js";
import { unitConsolidationState } from "../editorial/consolidation/state.js";
import { designEntryUnit } from "../editorial/consolidation/units.js";
import type { UnitConsolidationState } from "../editorial/consolidation/types.js";
import { loadOutline } from "../editorial/material.js";
import { editorialRunIds, readEditorialRun, runStatePath } from "../editorial/run-store.js";
import type { EditorialRunState } from "../editorial/types.js";
import { listScriptCandidates, loadScriptCandidate, scriptCandidateState, type ScriptCandidate, type ScriptCandidateState } from "./candidates.js";
import { loadScriptingChapter, readSceneScripts, type ScriptingChapter, type ScriptingScene } from "./chapter.js";
import { scriptingChapterUnits } from "./states.js";
import { scriptRunScore, scriptSceneTable, type ScriptSceneTable, type ScriptScore } from "./votes.js";
import { scriptFingerprint, scriptUpstreamChanges, scriptingSceneRef } from "./units.js";
import type { ConsolidationDependency } from "../editorial/consolidation/types.js";

/**
 * Everything the Scripting area shows of ONE chapter (B08), read from the book in one pass: its entry of the Synopsis and the state of that entry in Design,
 * every scene in order with its Script (its problems by line), its consolidation in Scripting and what it depends on, what became of its prose (possibly
 * stale when its Script was reopened or changed after the prose was consolidated), the proposals of the chapter's Scripts and the evaluations the readers
 * and the Director made of them. Plain data: the web app, the personal server and the Copilot read the same view.
 */

export interface ScriptingSceneView extends ScriptingScene {
  /** The ref of its unit in Scripting. */
  ref: string;
  state: UnitConsolidationState;
  /** The problems of its Script (errors and warnings), by line. */
  problems: { errors: number; warnings: number };
  /** The readers' average of this scene in the run that made the active Scripts (`null`: no vote). */
  score: { average: number; votes: number } | null;
  /** What the Script was made from that changed since (an entry of the Synopsis edited after): possibly stale even if never consolidated (B19). */
  madeFromChanged: ConsolidationDependency[];
  /** What became of its prose: none written, written, or possibly stale (its Script reopened or changed since the prose was consolidated). */
  prose: "none" | "written" | "stale";
}

export interface ScriptingCandidateView {
  candidate: ScriptCandidate;
  state: ScriptCandidateState;
  /** What the readers and the Director voted on this proposal, read from the run that made it (`null`: no run, or no vote: the Ghostwriter alone has none). */
  score: ScriptScore | null;
}

/** An evaluation (or a run) of the chapter's Scripts: what the readers and the Director said. */
export interface ScriptingEvaluationView {
  runId: string;
  preset: string;
  mode: string;
  status: string;
  createdAt: string;
  /** The scene it is about (its slot), when it is about one. */
  scene?: string;
  objective?: string;
  readers: Array<{ name: string; score: number | null; reaction: string; criteria: Array<{ criterion: string; score: number | null }>; scenes?: Array<{ key: string; score: number; weakness?: string; wish?: string }> }>;
  director?: { verdict: string; score: number | null; summary: string };
  /** The vote of the run, as of its last scored round. */
  score?: ScriptScore;
  /** The score of each scene in each round (the run page's small table); absent when no reader voted a scene. */
  sceneTable?: ScriptSceneTable;
  /** Why it stopped, in words. */
  stop?: string;
}

export interface ScriptingChapterView {
  chapter: Omit<ScriptingChapter, "scenes">;
  /** The state of its entry in Design (`null`: it has no entry). */
  design: UnitConsolidationState | null;
  /** The ref and the state of the chapter's Scripts as a unit. */
  ref: string;
  state: UnitConsolidationState;
  madeFromChanged: ConsolidationDependency[];
  scenes: ScriptingSceneView[];
  candidates: ScriptingCandidateView[];
  evaluations: ScriptingEvaluationView[];
  /** The vote on the active Scripts: the readers' average (with the votes, the target and the round) and the Director's score of the run that made them (the newest proposal of a run that was used); `null` when none was (a Script written by hand or by the Ghostwriter alone has no vote). */
  score: ScriptScore | null;
}

const SCRIPTING_PRESETS = new Set(["scene-scripting", "chapter-scripting"]);

function evaluationOf(state: EditorialRunState): ScriptingEvaluationView {
  const round = [...state.rounds].reverse().find((entry) => entry.judgements.length || entry.decision);
  const decision = round?.final ?? round?.decision;
  const scene = /scene:[^/]*#([^/]+)$/.exec(state.config.scope.ref)?.[1];
  const score = scriptRunScore(state);
  const table = scriptSceneTable(state);
  return {
    runId: state.config.runId,
    preset: state.config.preset,
    mode: state.config.mode,
    status: state.status,
    createdAt: state.config.createdAt,
    ...(scene ? { scene } : {}),
    ...(state.config.objective ? { objective: state.config.objective } : {}),
    readers: (round?.judgements ?? []).filter((entry) => entry.kind === "reading").map((entry) => ({ name: entry.name, score: entry.score, reaction: entry.reaction, criteria: (entry.criteria ?? []).map((criterion) => ({ criterion: criterion.criterion, score: criterion.score })), ...(entry.scenes?.length ? { scenes: entry.scenes } : {}) })),
    ...(score ? { score } : {}),
    ...(table.keys.length ? { sceneTable: table } : {}),
    ...(decision ? { director: { verdict: decision.verdict, score: decision.score, summary: decision.summary } } : {}),
    ...(state.stop ? { stop: state.stop.message } : {}),
  };
}

/** The view of one chapter (see the module); `null` when the book has neither an entry nor a chapter of it. */
export async function loadScriptingChapterView(store: BookStore, target: { number?: number; slug?: string }, options: { snapshot?: BookSnapshot } = {}): Promise<ScriptingChapterView | null> {
  const snapshot = options.snapshot ?? (await loadBookSnapshot(store));
  const outline = await loadOutline(store, snapshot);
  const scripts = await readSceneScripts(store, snapshot);
  const chapter = await loadScriptingChapter(store, target, { snapshot, outline, scripts });
  if (!chapter) return null;
  const [design, scripting, writing] = await Promise.all([loadConsolidationLedger(store, "design"), loadConsolidationLedger(store, "scripting"), loadConsolidationLedger(store, "writing")]);
  // The proposals of the chapter, and where each stands against the Scripts as they are now.
  const manifestPaths = [...snapshot.files.keys()].filter((path) => /^editorial\/candidates\/script\/[^/]+\/candidate\.md$/.test(path));
  const manifests = store.readMany ? await store.readMany(manifestPaths) : (await Promise.all(manifestPaths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
  const candidates = listScriptCandidates(manifests.map((file) => ({ path: file.path, content: file.content, hash: file.hash })), { slug: chapter.slug, ...(chapter.uid ? { uid: chapter.uid } : {}) }).candidates;
  const candidateViews: ScriptingCandidateView[] = candidates.map((candidate) => ({ candidate, state: scriptCandidateState({ ...candidate, scenes: candidate.slots.map((slot) => ({ slot, path: "", number: 0, title: "", base_hash: null, body: "" })) }, new Map()), score: null }));
  // Where a waiting proposal stands needs the hashes its scenes were made on: their files are read (only for the proposals that wait).
  for (const view of candidateViews) {
    if (view.candidate.status !== "proposed" && view.candidate.status !== "kept_current") continue;
    const loaded = await loadScriptCandidate((path) => store.read(path), view.candidate.id);
    if (loaded) view.state = scriptCandidateState(loaded.candidate, snapshot.files);
  }
  /** What the proposals say of the work on some scenes (all of them when none is named): one waits for the author, one is being written. */
  const activity = (slots?: readonly string[]) => {
    const about = (view: ScriptingCandidateView) => !slots || view.candidate.slots.some((slot) => slots.includes(slot));
    const waiting = candidateViews.some((view) => (view.state === "pending" || view.state === "stale") && about(view));
    const writing = candidateViews.some((view) => view.state === "generating" && about(view));
    return { ...(waiting ? { decision: true } : {}), ...(writing ? { review: true } : {}) };
  };
  const units = scriptingChapterUnits(chapter);
  const upstream = { design: design.ledger };
  const scenes: ScriptingSceneView[] = chapter.scenes.map((scene, index) => {
    const unit = units.scenes[index];
    const ref = scriptingSceneRef({ ...(scene.sceneUid ? { sceneUid: scene.sceneUid } : {}), chapter: chapter.slug, slot: scene.slot });
    const diagnostics = scene.script ? scriptDiagnostics(splitScriptFile(scene.script.content).body) : [];
    const scriptRecord = consolidationRecord(scripting.ledger, ref);
    const proseRecord = consolidationRecord(writing.ledger, ref);
    const fingerprint = scene.script ? scriptFingerprint(scene.script.content) : null;
    const dependency = proseRecord?.dependencies.find((entry) => entry.level === "scripting" && entry.ref === ref);
    const changedUnder = Boolean(proseRecord?.status === "consolidated" && dependency && dependency.fingerprint !== fingerprint);
    const prose: ScriptingSceneView["prose"] = !scene.prosePath ? "none" : changedUnder || scriptRecord?.status === "reopened" ? "stale" : "written";
    return {
      ...scene,
      ref,
      state: unitConsolidationState(unit, scripting.ledger, { activity: activity([scene.slot]), upstream }),
      problems: { errors: diagnostics.filter((item) => item.severity === "error").length, warnings: diagnostics.filter((item) => item.severity === "warning").length },
      madeFromChanged: scene.script ? scriptUpstreamChanges(scene.script.content, chapter.entry) : [],
      prose,
      score: null,
    };
  });
  // The evaluations and the runs of the chapter's Scripts, newest first.
  const runIds = editorialRunIds(snapshot.files.keys());
  const runFiles = store.readMany ? await store.readMany(runIds.map(runStatePath)) : (await Promise.all(runIds.map((id) => store.read(runStatePath(id))))).filter((file): file is NonNullable<typeof file> => Boolean(file));
  const evaluations: ScriptingEvaluationView[] = [];
  const runStates = new Map<string, EditorialRunState>();
  for (const file of runFiles) {
    let state: EditorialRunState;
    try {
      state = readEditorialRun(file.content, file.path);
    } catch {
      continue;
    }
    runStates.set(state.config.runId, state);
    if (!SCRIPTING_PRESETS.has(state.config.preset) || state.config.scope.chapter !== chapter.number) continue;
    evaluations.push(evaluationOf(state));
  }
  evaluations.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  // The votes: each proposal by the run that made it, the active Scripts by the newest proposal of a run that was used.
  const scoreOf = (candidate: ScriptCandidate) => {
    const run = candidate.run ? runStates.get(candidate.run) : undefined;
    return run ? scriptRunScore(run, candidate.round) : null;
  };
  for (const view of candidateViews) view.score = scoreOf(view.candidate);
  const used = candidateViews.filter((view) => (view.candidate.status === "applied" || view.candidate.status === "partially_applied") && view.score).sort((left, right) => (right.candidate.updated_at ?? right.candidate.created_at).localeCompare(left.candidate.updated_at ?? left.candidate.created_at))[0];
  const activeScore = used?.score ?? null;
  for (const scene of scenes) {
    const partial = used?.candidate.status === "partially_applied" && !used.candidate.applied.includes(scene.slot);
    const vote = partial ? undefined : activeScore?.scenes.find((entry) => entry.key === scene.slot);
    scene.score = vote ? { average: vote.average, votes: vote.votes } : null;
  }
  const { scenes: _scenes, ...rest } = chapter;
  const madeFromChanged = [...new Map(scenes.flatMap((scene) => scene.madeFromChanged).map((dependency) => [`${dependency.level}:${dependency.ref}`, dependency])).values()];
  return {
    chapter: rest,
    design: chapter.entry ? unitConsolidationState(designEntryUnit(chapter.entry), design.ledger) : null,
    ref: units.chapter.ref,
    state: unitConsolidationState(units.chapter, scripting.ledger, { activity: activity(), upstream }),
    madeFromChanged,
    scenes,
    candidates: candidateViews.sort((left, right) => right.candidate.created_at.localeCompare(left.candidate.created_at)),
    evaluations,
    score: activeScore,
  };
}

/** The Scripts of a chapter as files (`scripts/<chapter>/…`), for the comparison of a proposal. */
export async function chapterScriptFiles(store: BookStore, chapter: string): Promise<Array<{ path: string; content: string; hash: string }>> {
  const paths = (await store.list()).map((entry) => entry.path).filter((path) => path.startsWith(`scripts/${chapter}/`) && /\/\d{3}(?:-[^/]*)?\.md$/.test(path));
  const files = store.readMany ? await store.readMany(paths) : (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
  return files.map((file) => ({ path: file.path, content: file.content, hash: file.hash }));
}

