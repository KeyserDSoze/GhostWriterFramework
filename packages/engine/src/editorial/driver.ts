import { isBookConflictError, type BookFileChange, type BookStore } from "../book/store.js";
import { loadBookSnapshot } from "../book/snapshot.js";
import { newUid } from "../refs/refs.js";
import { sha256Hex } from "../util/hash.js";
import { resolveEditorialConfig, type EditorialRunRequest, type EditorialSettingsLayer } from "./config.js";
import { loadEditorialMaterial, scopeChapter, type EditorialMaterial } from "./material.js";
import type { EditorialPayload } from "./payloads.js";
import { planEditorialSteps, type EditorialPlannerContext } from "./planner.js";
import { editorialPreset } from "./presets.js";
import { candidatePayloadPath, readCandidateFile, readEditorialRun, runStatePath, serializeCandidateFile, serializeEditorialRun } from "./run-store.js";
import { newEditorialRunState, recordStep, stopRun, type EditorialStepOutcome } from "./state.js";
import { executeEditorialStep, stepSummary, type EditorialStepPorts } from "./steps.js";
import { finalizeEditorialRun } from "./finalize.js";
import { editorialDefaults } from "./defaults.js";
import { graphContextProvider } from "./providers.js";
import { EDITORIAL_FINAL_STATUSES, type EditorialRunState, type EditorialStep } from "./types.js";

/**
 * The standalone driver of an editorial run: the web app, the MCP tools and the personal server use it when no autopilot session runs the
 * work (the autopilot drives the same steps itself, one autopilot step each). It reads the run from the book, asks the planner, executes the
 * steps of a phase (independent ones at the same time, within `limits.concurrency`), and commits their outcome with the state in one commit
 * that expects the state as it was read: a run that is resumed after a crash continues where it stopped, a step recorded as done is never
 * executed again, and a run cancelled while a call was on its way writes nothing of that call.
 */

export type EditorialEvent =
  | { type: "run-created"; runId: string; state: EditorialRunState }
  | { type: "step-started"; runId: string; step: EditorialStep }
  | { type: "step-finished"; runId: string; step: EditorialStep; outcome: EditorialStepOutcome; summary: string }
  | { type: "step-skipped"; runId: string; step: EditorialStep; reason: string }
  | { type: "run-stopped"; runId: string; state: EditorialRunState };

export interface EditorialDriverPorts extends EditorialStepPorts {
  store: BookStore;
  onEvent?: (event: EditorialEvent) => void;
  /** The host's request to stop: checked before every phase and after every call. */
  stopRequested?: () => "cancel" | "pause" | undefined;
  /** What the planner cannot know from the state: participants that cannot be called, sentinels covered by auditors. */
  plannerContext?: (state: EditorialRunState, material: EditorialMaterial) => EditorialPlannerContext;
}

export interface CreatedEditorialRun {
  state?: EditorialRunState;
  problems: string[];
}

/** The files a run depends on: what makes its candidates stale when they change. */
function dependencyPaths(state: EditorialRunState, material: EditorialMaterial): string[] {
  const preset = editorialPreset(state.config.preset);
  const number = scopeChapter(state.config);
  const files = [...material.snapshot.files.keys()];
  switch (preset.payload) {
    case "overview":
      return ["outline/book.md", "book.md", "bible/vision.md"].filter((path) => material.snapshot.files.has(path));
    case "synopsis":
      return files.filter((path) => path.startsWith("outline/") && path.endsWith(".md"));
    case "chapter-design":
    case "scene-plan":
      return material.entry ? [material.entry.path] : [];
    case "prose":
    case "resolution":
      return material.chapter ? [material.chapter.path, ...material.chapter.paragraphs.map((paragraph) => paragraph.path)] : [];
    default:
      return number !== undefined && material.entry ? [material.entry.path] : [];
  }
}

/**
 * Prepares a run without writing it: the configuration resolved and checked (a configuration with problems is refused), the base version kept
 * with the run (so that it can always be compared, even after the active files change), the hashes of what the run depends on, and the changes
 * that create it — for a caller that commits them with its own (the autopilot's start). `createEditorialRun` commits them alone.
 */
export async function prepareEditorialRun(store: BookStore, now: Date, request: EditorialRunRequest, options: { layers?: readonly EditorialSettingsLayer[]; createdBy: EditorialRunState["config"]["createdBy"]; runId?: string } = { createdBy: "author" }): Promise<CreatedEditorialRun & { changes: BookFileChange[] }> {
  const snapshot = await loadBookSnapshot(store);
  const runId = options.runId ?? newUid("run");
  const at = now.toISOString();
  const resolved = resolveEditorialConfig({ request, layers: options.layers, runId, now: at, createdBy: options.createdBy, defaultLanguage: snapshot.book.language });
  if (resolved.problems.length) return { problems: resolved.problems, changes: [] };
  let state = newEditorialRunState(resolved.config, at);
  const material = await loadEditorialMaterial(store, state, { snapshot });
  const paths = dependencyPaths(state, material);
  const dependencies = paths.map((path) => ({ path, hash: material.snapshot.files.get(path) ?? null }));
  const changes: BookFileChange[] = [];
  if (material.base) {
    const path = candidatePayloadPath(runId, "base");
    changes.push({ path, content: serializeCandidateFile({ id: "base", run: runId, round: 0, origin: "base", payload: material.base }), expectedHash: null });
    state = { ...state, candidates: [{ id: "base", round: 0, origin: "base", path, hash: await sha256Hex(JSON.stringify(material.base)) }] };
  }
  const baseHash = paths.length ? await sha256Hex(dependencies.map((entry) => `${entry.path}:${entry.hash}`).join("\n")) : null;
  state = { ...state, config: { ...state.config, dependencies, base: { ref: state.config.scope.ref, hash: material.base ? baseHash : null, label: state.config.scope.label } } };
  changes.push({ path: runStatePath(runId), content: serializeEditorialRun(state), expectedHash: null });
  return { state, problems: [], changes };
}

/** Creates a run in the book, in one commit (see `prepareEditorialRun`). A configuration with problems is refused and nothing is written. */
export async function createEditorialRun(ports: Pick<EditorialDriverPorts, "store" | "now" | "onEvent">, request: EditorialRunRequest, options: { layers?: readonly EditorialSettingsLayer[]; createdBy: EditorialRunState["config"]["createdBy"]; runId?: string } = { createdBy: "author" }): Promise<CreatedEditorialRun> {
  const prepared = await prepareEditorialRun(ports.store, ports.now(), request, options);
  if (!prepared.state) return { problems: prepared.problems };
  await ports.store.commit(prepared.changes, `Editorial: ${prepared.state.config.preset} started (${prepared.state.config.scope.label})`);
  ports.onEvent?.({ type: "run-created", runId: prepared.state.config.runId, state: prepared.state });
  return { state: prepared.state, problems: [] };
}

export async function readEditorialRunFromStore(store: BookStore, runId: string): Promise<{ state: EditorialRunState; hash: string } | null> {
  const file = await store.read(runStatePath(runId));
  if (!file) return null;
  return { state: readEditorialRun(file.content, file.path), hash: file.hash };
}

/** The versions of a run (by candidate id), read from their files. */
export async function loadEditorialPayloads(store: BookStore, state: EditorialRunState): Promise<Map<string, EditorialPayload>> {
  const payloads = new Map<string, EditorialPayload>();
  const files = store.readMany ? await store.readMany(state.candidates.map((candidate) => candidate.path)) : (await Promise.all(state.candidates.map((candidate) => store.read(candidate.path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
  for (const file of files) {
    const candidate = state.candidates.find((entry) => entry.path === file.path);
    if (candidate) payloads.set(candidate.id, readCandidateFile(file.content, file.path).payload);
  }
  return payloads;
}

async function pool<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await run(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Drives a run until it stops (or `maxPhases` phases are done): plan, execute, commit, again. Returns the state as committed. A conflict on the
 * state (another driver advanced the run) re-reads it and goes on from there: the work already recorded is not done again.
 */
export async function driveEditorialRun(ports: EditorialDriverPorts, runId: string, options: { maxPhases?: number } = {}): Promise<EditorialRunState> {
  let phases = 0;
  for (;;) {
    const read = await readEditorialRunFromStore(ports.store, runId);
    if (!read) throw new Error(`There is no editorial run ${runId}.`);
    let { state } = read;
    // A run that ended, or that waits for the author to resume it, is not driven.
    if (EDITORIAL_FINAL_STATUSES.includes(state.status) || state.status === "paused") return state;
    if (options.maxPhases !== undefined && phases >= options.maxPhases) return state;
    phases += 1;
    const material = await loadEditorialMaterial(ports.store, state);
    const payloads = await loadEditorialPayloads(ports.store, state);
    const defaults = await editorialDefaults(ports.store, state, material, { auditors: !ports.auditors, plannerContext: !ports.plannerContext });
    const context: EditorialPlannerContext = { ...(ports.plannerContext?.(state, material) ?? defaults.plannerContext ?? {}), elapsedMinutes: state.usage.ms / 60_000 };
    const stop = ports.stopRequested?.() ?? (ports.signal?.aborted ? "cancel" : undefined);
    if (stop) context.stopRequested = stop;
    const plan = planEditorialSteps({ ...state, status: "running" }, context);
    const now = () => ports.now().toISOString();
    for (const skip of plan.skips ?? []) {
      state = recordStep(state, skip.step, { status: "skipped", reason: skip.reason }, now());
      ports.onEvent?.({ type: "step-skipped", runId, step: skip.step, reason: skip.reason });
    }
    if (plan.kind === "stop") {
      state = stopRun(state, plan.status, plan.code, plan.message, now());
      // The end of a run: its drafts, its memory and, when the policy allows it, its application — in the commit that ends it.
      const finalized = plan.status === "paused" ? null : await finalizeEditorialRun({ store: ports.store, ai: ports.ai, now: ports.now, language: state.config.language }, { state });
      if (finalized) state = finalized.state;
      await commitState(ports.store, read.hash, state, finalized?.changes ?? [], `Editorial: ${state.config.preset} ${state.status}`);
      ports.onEvent?.({ type: "run-stopped", runId, state });
      return state;
    }
    state = { ...state, status: "running" };
    for (const step of plan.steps) ports.onEvent?.({ type: "step-started", runId, step });
    const stepPorts: EditorialStepPorts = { ...ports, ...(defaults.auditors ? { auditors: defaults.auditors } : {}), providers: { graph: graphContextProvider(ports.store), ...ports.providers } };
    const results = await pool(plan.steps, state.config.limits.concurrency, (step) => executeEditorialStep(stepPorts, state, step, material, payloads).catch((error): { outcome: EditorialStepOutcome; files: BookFileChange[] } => ({ outcome: { status: "failed", reason: error instanceof Error ? error.message : String(error) }, files: [] })));
    // A run cancelled while its calls were on their way writes nothing of them: the cancellation is all that is committed.
    if ((ports.stopRequested?.() ?? (ports.signal?.aborted ? "cancel" : undefined)) === "cancel") {
      const cancelled = stopRun(state, "cancelled", "cancelled", "The run was cancelled; the replies that arrived after it were not kept.", now());
      await commitState(ports.store, read.hash, cancelled, [], `Editorial: ${state.config.preset} cancelled`);
      ports.onEvent?.({ type: "run-stopped", runId, state: cancelled });
      return cancelled;
    }
    const files: BookFileChange[] = [];
    for (const [index, step] of plan.steps.entries()) {
      const { outcome, files: written } = results[index];
      state = recordStep(state, step, outcome, now());
      files.push(...written);
      ports.onEvent?.({ type: "step-finished", runId, step, outcome, summary: stepSummary(outcome) });
    }
    try {
      await commitState(ports.store, read.hash, state, files, `Editorial: ${state.config.preset} round ${Math.max(...plan.steps.map((step) => step.round))} ${plan.steps[0]?.phase ?? ""}`.trim());
    } catch (error) {
      // Another driver advanced the run meanwhile: read it again and go on from what it recorded.
      if (!isBookConflictError(error)) throw error;
    }
  }
}

async function commitState(store: BookStore, expectedHash: string, state: EditorialRunState, files: BookFileChange[], message: string): Promise<void> {
  await store.commit([...files, { path: runStatePath(state.config.runId), content: serializeEditorialRun(state), expectedHash }], message);
}

/** Cancels a run that has not ended: its status, in one commit. A run that ended is left as it is. */
export async function cancelEditorialRun(store: BookStore, runId: string, now: Date): Promise<EditorialRunState | null> {
  const read = await readEditorialRunFromStore(store, runId);
  if (!read) return null;
  if (EDITORIAL_FINAL_STATUSES.includes(read.state.status)) return read.state;
  const state = stopRun(read.state, "cancelled", "cancelled", "The author cancelled the run.", now.toISOString());
  await commitState(store, read.hash, state, [], "Editorial: run cancelled");
  return state;
}

/** Resumes a paused run: its status back to queued, so that the next drive continues where it stopped. */
export async function resumeEditorialRun(store: BookStore, runId: string, now: Date): Promise<EditorialRunState | null> {
  const read = await readEditorialRunFromStore(store, runId);
  if (!read) return null;
  if (read.state.status !== "paused") return read.state;
  const state: EditorialRunState = { ...read.state, status: "queued", updatedAt: now.toISOString(), version: read.state.version + 1 };
  delete state.stop;
  await commitState(store, read.hash, state, [], "Editorial: run resumed");
  return state;
}
