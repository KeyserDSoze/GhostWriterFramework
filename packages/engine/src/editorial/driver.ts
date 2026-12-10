import { isBookConflictError, type BookFileChange, type BookStore } from "../book/store.js";
import { loadBookSnapshot } from "../book/snapshot.js";
import { isAiChainExhausted } from "../ai/retry.js";
import { AiProviderError, AiReplyRejectedError, AiUnavailableError } from "../ai/types.js";
import {
  AI_REPLY_CHECKPOINT_TYPE,
  AI_REPLY_CHECKPOINT_VERSION,
  CheckpointJournal,
  CheckpointSaveError,
  checkpointFolder,
  checkpointResponseOf,
  checkpointScopeOf,
  editorialCheckpointsRoot,
  listReplyCheckpoints,
  removalOf,
  replyOfCheckpoint,
  type AiReplyCheckpoint,
} from "../checkpoints/journal.js";
import { newUid } from "../refs/refs.js";
import { isAbortError, throwIfAborted } from "../util/abort.js";
import { sha256Hex } from "../util/hash.js";
import { resolveEditorialConfig, type EditorialRunRequest, type EditorialSettingsLayer } from "./config.js";
import { loadEditorialMaterial, scopeChapter, brainstormerProfileProblem, type EditorialMaterial } from "./material.js";
import type { EditorialPayload } from "./payloads.js";
import { planEditorialSteps, type EditorialPlannerContext } from "./planner.js";
import { awaitingResearch } from "./research.js";
import { editorialPreset } from "./presets.js";
import { candidatePayloadPath, editorialRunIdOf, readCandidateFile, readEditorialRun, runFolderOf, runStatePath, serializeCandidateFile, serializeEditorialRun } from "./run-store.js";
import { chargeUsage, newEditorialRunState, recordStep, stopRun, type EditorialStepOutcome } from "./state.js";
import { executeEditorialStep, stepSummary, type EditorialAi, type EditorialStepPorts, type EditorialStepResult } from "./steps.js";
import { finalizeEditorialRun } from "./finalize.js";
import { editorialDefaults } from "./defaults.js";
import { graphContextProvider } from "./providers.js";
import { EDITORIAL_FINAL_STATUSES, type EditorialRunState, type EditorialStep } from "./types.js";
import { teamProfileSnapshots } from "../team/run.js";
import type { TeamProfile } from "../team/profiles.js";

/**
 * The standalone driver of an editorial run: the web app, the MCP tools and the personal server use it when no autopilot session runs the
 * work (the autopilot drives the same steps itself, one autopilot step a phase). It reads the run from the book, asks the planner, executes the
 * steps of a phase (independent ones at the same time, within `limits.concurrency`), saves every reply as it completes (`checkpoints/` of the run),
 * and commits the outcomes with the state in one commit that expects the state as it was read: a run that is resumed after a crash continues
 * where it stopped, a step recorded as done is never executed again, a reply saved for a step that was not recorded is given back instead of a
 * new call, and a run cancelled while a call was on its way writes nothing of that call.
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
  /**
   * Who drives (a tab, a personal server, an MCP host): the driver takes the run's lease (`EditorialRunState.lease`), renews it with every phase it
   * commits and gives it back when the run stops or waits. Without it no lease is taken (one driver at a time is then the host's to ensure).
   */
  owner?: string;
  /** The first wait before a reply that could not be saved is saved again, in ms (doubled at the next try; default 500). */
  checkpointRetryDelayMs?: number;
}

export interface CreatedEditorialRun {
  state?: EditorialRunState;
  problems: string[];
  /** Names of an older contract the request used, read as their new names (`participants.sentinels` → `participants.guardians`). */
  deprecations?: string[];
  /** The run was already in the book: a request with the same idempotency key created it before (nothing was written now). */
  existing?: true;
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
    case "script": {
      // The chapter's entry of the Synopsis and the Scripts the run starts from: a change of one makes the run's proposal stale (B19).
      const base = material.base?.kind === "script" ? material.base : undefined;
      const scripts = base ? base.scenes.filter((scene) => scene.body.trim()).map((scene) => `scripts/${base.chapter.slug}/${scene.key}.md`) : [];
      return [...(material.entry ? [material.entry.path] : []), ...scripts].filter((path) => material.snapshot.files.has(path));
    }
    default:
      return number !== undefined && material.entry ? [material.entry.path] : [];
  }
}

/**
 * Prepares a run without writing it: the configuration resolved and checked (a configuration with problems is refused), the base version kept
 * with the run (so that it can always be compared, even after the active files change), the hashes of what the run depends on, and the changes
 * that create it — for a caller that commits them with its own (the autopilot's start). `createEditorialRun` commits them alone.
 */
export async function prepareEditorialRun(store: BookStore, now: Date, request: EditorialRunRequest, options: { layers?: readonly EditorialSettingsLayer[]; createdBy: EditorialRunState["config"]["createdBy"]; runId?: string; teamAccount?: readonly TeamProfile[] } = { createdBy: "author" }): Promise<CreatedEditorialRun & { changes: BookFileChange[] }> {
  const snapshot = await loadBookSnapshot(store);
  const runId = options.runId ?? newUid("run");
  const at = now.toISOString();
  const resolved = resolveEditorialConfig({ request, layers: options.layers, runId, now: at, createdBy: options.createdBy, defaultLanguage: snapshot.book.language });
  if (resolved.problems.length) return { problems: resolved.problems, changes: [] };
  // The profiles of the voices the run uses, recorded with it (§3): their version and hash, and the text of the author's account ones (B36).
  const profiles = await teamProfileSnapshots(store, resolved.config, { paths: snapshot.files.keys(), ...(options.teamAccount ? { account: options.teamAccount } : {}) });
  let state = newEditorialRunState(profiles.length ? { ...resolved.config, profiles } : resolved.config, at);
  const material = await loadEditorialMaterial(store, state, { snapshot });
  // A run that calls the Brainstormer never goes ahead with the default one in place of a profile it cannot read as it is written (as unreadable instructions refuse it).
  const brainstormer = brainstormerProfileProblem(state.config, material);
  if (brainstormer) return { problems: [brainstormer], changes: [] };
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
  return { state, problems: [], changes, ...(resolved.deprecations?.length ? { deprecations: resolved.deprecations } : {}) };
}

/** Creates a run in the book, in one commit (see `prepareEditorialRun`). A configuration with problems is refused and nothing is written. */
export async function createEditorialRun(ports: Pick<EditorialDriverPorts, "store" | "now" | "onEvent">, request: EditorialRunRequest, options: { layers?: readonly EditorialSettingsLayer[]; createdBy: EditorialRunState["config"]["createdBy"]; runId?: string; idempotencyKey?: string; teamAccount?: readonly TeamProfile[] } = { createdBy: "author" }): Promise<CreatedEditorialRun> {
  // A request that says what makes it the same request (an MCP client that sends it again after a lost answer) gets the same run, created once.
  const runId = options.runId ?? (options.idempotencyKey ? await editorialRunIdOf(options.idempotencyKey) : undefined);
  if (runId && options.idempotencyKey) {
    const existing = await readEditorialRunFromStore(ports.store, runId);
    if (existing) return { state: existing.state, problems: [], existing: true };
  }
  const prepared = await prepareEditorialRun(ports.store, ports.now(), request, { ...options, ...(runId ? { runId } : {}) });
  if (!prepared.state) return { problems: prepared.problems };
  try {
    await ports.store.commit(prepared.changes, `Editorial: ${prepared.state.config.preset} started (${prepared.state.config.scope.label})`);
  } catch (error) {
    // The same request created the run meanwhile: that run is the answer.
    const existing = runId && options.idempotencyKey && isBookConflictError(error) ? await readEditorialRunFromStore(ports.store, runId) : null;
    if (existing) return { state: existing.state, problems: [], existing: true };
    throw error;
  }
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

/** Minutes after which the lease of a standalone driver that said nothing is taken for dead, as an autopilot runner's (`RUNNER_STALE_MINUTES`). */
export const EDITORIAL_LEASE_STALE_MINUTES = 20;

/** Another driver drives the run now (its lease is fresh): this one does not, and nothing was written. */
export class EditorialRunBusyError extends Error {
  readonly code = "editorial_run_busy";

  constructor(readonly runId: string, readonly owner: string) {
    super(`The editorial run ${runId} is being driven elsewhere (${owner}).`);
    this.name = "EditorialRunBusyError";
  }
}

/** Whether another driver than `owner` holds the run: its lease said something less than `EDITORIAL_LEASE_STALE_MINUTES` ago. */
export function editorialLeaseHeldByAnother(state: Pick<EditorialRunState, "lease">, owner: string, now: Date): boolean {
  const lease = state.lease;
  if (!lease || lease.owner === owner) return false;
  const beat = Date.parse(lease.heartbeatAt);
  return Number.isFinite(beat) && now.getTime() - beat < EDITORIAL_LEASE_STALE_MINUTES * 60_000;
}

/**
 * Whether a failure means that the agent could not be called or reached, now: a failure of the provider or of the transport (after the client's own retries and
 * fallbacks), an exhausted chain, no model or route for its task. The run waits for it (`awaiting_agent`) and is never failed for it. A reply the client
 * refused is not one (the step repairs it), nor is a stop of the host.
 */
export function isAgentUnavailable(error: unknown): boolean {
  if (!error || typeof error !== "object" || isAbortError(error)) return false;
  if (isAiChainExhausted(error)) return true;
  const name = (error as { name?: unknown }).name;
  if (error instanceof AiReplyRejectedError || name === "AiReplyRejectedError") return false;
  return error instanceof AiProviderError || error instanceof AiUnavailableError || (typeof name === "string" && AI_FAILURE_NAMES.has(name));
}

const AI_FAILURE_NAMES = new Set(["AiProviderError", "AiStreamInterruptedError", "AiUnavailableError", "AiFallbackBlockedError", "AiRoutingBudgetError", "AiToolsRequiredError", "AiPromptTooLargeError", "AiChainExhaustedError"]);

/** One step of a phase as it settled: its result, or what stopped it. A step that never started (no step starts after the first failure) has neither. */
export interface SettledEditorialStep {
  step: EditorialStep;
  result?: EditorialStepResult;
  error?: unknown;
}

/**
 * Executes the steps of a phase, independent ones at the same time within `concurrency`, and waits until every call on its way has settled: each reply is
 * saved as it completes (when the host keeps checkpoints), so a failure of one never loses another. After the first failure no new step starts. In plan order.
 */
export async function executeEditorialPhase(steps: readonly EditorialStep[], concurrency: number, run: (step: EditorialStep) => Promise<EditorialStepResult>): Promise<SettledEditorialStep[]> {
  const settled: SettledEditorialStep[] = steps.map((step) => ({ step }));
  let next = 0;
  let failed = false;
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, steps.length)) }, async () => {
    while (next < steps.length && !failed) {
      const index = next;
      next += 1;
      try {
        settled[index].result = await run(steps[index]);
      } catch (error) {
        settled[index].error = error ?? new Error("The step failed.");
        failed = true;
      }
    }
  });
  await Promise.all(workers);
  return settled;
}

/** What stopped a phase, when something did: a stop of the host first (a pause, a cancellation), then the first other failure. */
export function phaseFailure(settled: readonly SettledEditorialStep[]): unknown {
  return settled.find((entry) => entry.error !== undefined && isAbortError(entry.error))?.error ?? settled.find((entry) => entry.error !== undefined)?.error;
}

/**
 * The calls of a step through its journal (`CheckpointJournal`): a reply saved by an earlier execution of the same step for the same prompt is given back
 * without a call; otherwise the replies saved before are made durable first, the call is made with its logical request, and its reply is saved as it
 * completes. A reply that arrives when `stopped()` says the host stopped is a late reply: it is never saved, and the step is stopped with it.
 */
function journaledAi(ai: EditorialAi, journal: CheckpointJournal, context: { runId: string; writer?: string; now: () => Date; signal?: AbortSignal; step: { key: string; round: number; participant: string } }): EditorialAi {
  return async (request) => {
    const id = await journal.identify(request);
    const saved = journal.saved(id);
    if (saved) return replyOfCheckpoint(saved);
    await journal.settle();
    const started = Date.now();
    const response = await ai({ ...request, trace: { requestId: id.requestId, requestKey: id.requestKey, runId: context.runId, round: context.step.round, step: context.step.key, agent: context.step.participant, origin: "editorial" } });
    throwIfAborted(context.signal);
    journal.record({ type: AI_REPLY_CHECKPOINT_TYPE, version: AI_REPLY_CHECKPOINT_VERSION, requestId: id.requestId, label: request.label, occurrence: id.occurrence, promptHash: id.promptHash, capability: request.capability, ...(context.writer ? { writer: context.writer } : {}), at: context.now().toISOString(), ms: Date.now() - started, response: checkpointResponseOf(response) });
    return response;
  };
}

/** The usage of saved replies that are counted now (paid by an execution whose outcome was never recorded), added to the run's. */
function chargeReplies(state: EditorialRunState, replies: readonly AiReplyCheckpoint[]): EditorialRunState {
  let next = state;
  for (const entry of replies) next = chargeUsage(next, entry.response, entry.ms ?? 0);
  return next;
}

/**
 * Drives a run until it stops (or `maxPhases` phases are done): plan, execute, commit, again. Returns the state as committed. A conflict on the
 * state (another driver advanced the run) re-reads it and goes on from there: the work already recorded is not done again.
 *
 * Every reply of a step is saved as it completes under the run (`checkpoints/`, one folder per step): a drive after a crash, a cancelled page or a
 * failed save gives back the replies of the steps that were not recorded instead of calling the AI again. A participant the AI cannot reach leaves the
 * run waiting for it (`awaiting_agent`, stop code `agent_unavailable`) with what the others did: driving it again (or `resumeEditorialRun`) asks only
 * that participant. With `owner` the driver takes the run's lease: another driver does not drive it while the lease is fresh (`EditorialRunBusyError`),
 * and a driver that lost it writes nothing more.
 */
export async function driveEditorialRun(ports: EditorialDriverPorts, runId: string, options: { maxPhases?: number } = {}): Promise<EditorialRunState> {
  let phases = 0;
  const owner = ports.owner;
  const root = editorialCheckpointsRoot(runFolderOf(runId));
  const stopRequest = () => ports.stopRequested?.() ?? (ports.signal?.aborted ? "cancel" : undefined);
  /** Whether this driver may still write: the run was not cancelled, and nobody else took it. */
  const mayWrite = async () => {
    if (stopRequest() === "cancel") return false;
    if (!owner) return true;
    const lease = (await readEditorialRunFromStore(ports.store, runId))?.state.lease;
    return !lease || lease.owner === owner;
  };
  for (;;) {
    const read = await readEditorialRunFromStore(ports.store, runId);
    if (!read) throw new Error(`There is no editorial run ${runId}.`);
    let { state } = read;
    let expectedHash = read.hash;
    // A run that ended, or that waits for the author to resume it, is not driven.
    // (A run that waits for the author's answer — the authorisation of a researcher — is not driven either: her answer queues it again.)
    if (EDITORIAL_FINAL_STATUSES.includes(state.status) || state.status === "paused" || state.status === "awaiting_human") return state;
    if (owner && editorialLeaseHeldByAnother(state, owner, ports.now())) throw new EditorialRunBusyError(runId, state.lease!.owner);
    if (options.maxPhases !== undefined && phases >= options.maxPhases) return state;
    if (owner && state.lease?.owner !== owner) {
      // The lease is taken before anything is spent: of two drivers that start together, one writes it and the other finds it.
      const leased: EditorialRunState = { ...state, lease: { owner, heartbeatAt: ports.now().toISOString() }, version: state.version + 1 };
      try {
        await commitState(ports.store, expectedHash, leased, [], "Editorial: run driven here");
      } catch (error) {
        if (isBookConflictError(error)) continue;
        throw error;
      }
      continue;
    }
    phases += 1;
    const material = await loadEditorialMaterial(ports.store, state);
    const payloads = await loadEditorialPayloads(ports.store, state);
    const defaults = await editorialDefaults(ports.store, state, material, { auditors: !ports.auditors, plannerContext: !ports.plannerContext });
    const context: EditorialPlannerContext = { ...(ports.plannerContext?.(state, material) ?? defaults.plannerContext ?? {}), elapsedMinutes: state.usage.ms / 60_000 };
    const stop = stopRequest();
    if (stop) context.stopRequested = stop;
    const plan = planEditorialSteps({ ...state, status: "running" }, context);
    const now = () => ports.now().toISOString();
    for (const skip of plan.skips ?? []) {
      state = recordStep(state, skip.step, { status: "skipped", reason: skip.reason }, now());
      ports.onEvent?.({ type: "step-skipped", runId, step: skip.step, reason: skip.reason });
    }
    const listing = await listReplyCheckpoints(ports.store, root, { deep: true });
    const journalOf = async (key: string) => CheckpointJournal.open({ store: ports.store, folder: checkpointFolder(root, await checkpointScopeOf(key)), namespace: runId, ...(owner ? { writer: owner } : {}), mayWrite, ...(ports.checkpointRetryDelayMs !== undefined ? { retryDelayMs: ports.checkpointRetryDelayMs } : {}), message: (replies) => `Editorial: ${replies.map((reply) => reply.label).join(", ")} saved` }, listing);
    if (plan.kind === "stop") {
      state = stopRun(state, plan.status, plan.code, plan.message, now());
      // The end of a run: its drafts, its memory and, when the policy allows it, its application — in the commit that ends it.
      let finalized: Awaited<ReturnType<typeof finalizeEditorialRun>> | null = null;
      const changes: BookFileChange[] = [];
      // A run that only waits (a pause, the author's answer) is not over: nothing of it is finalized.
      if (plan.status !== "paused" && plan.status !== "awaiting_human") {
        const step = { key: `stop:${plan.code}`, round: state.round, participant: state.config.participants.director };
        const journal = await journalOf(step.key);
        finalized = await finalizeEditorialRun({ store: ports.store, ai: journaledAi(ports.ai, journal, { runId, writer: owner, now: ports.now, signal: ports.signal, step }), now: ports.now, language: state.config.language }, { state });
        state = finalized.state;
        changes.push(...finalized.changes);
        // The run is over: the replies it saved are not needed any more, and what was paid and never counted is counted now.
        await journal.close();
        const removed = await listReplyCheckpoints(ports.store, root, { deep: true });
        state = chargeReplies(state, removed.filter((entry) => !journal.counts(entry.entry.requestId)).map((entry) => entry.entry));
        changes.push(...removalOf(removed));
        // The progress of a step that was making its version in several calls is not needed once the run is over.
        const left = (await ports.store.list()).filter((entry) => entry.path.startsWith(`${runFolderOf(runId)}/segments/`));
        changes.push(...left.map((entry) => ({ path: entry.path, content: null })));
      }
      delete state.lease;
      await commitState(ports.store, expectedHash, state, changes, `Editorial: ${state.config.preset} ${state.status}`);
      ports.onEvent?.({ type: "run-stopped", runId, state });
      return state;
    }
    if (plan.steps.length && plan.steps.every((step) => step.phase === "research")) {
      // The run waits for its research (§12): written before anything is asked, so that a stop meanwhile leaves `awaiting_research` with the
      // requests `running`, and the next drive adopts the report each research saved instead of asking it again.
      const waiting = awaitingResearch({ ...state, ...(owner ? { lease: { owner, heartbeatAt: now() } } : {}) }, plan.steps, now());
      try {
        await commitState(ports.store, expectedHash, waiting, [], `Editorial: ${state.config.preset} waits for its research (${plan.steps.map((step) => step.research).join(", ")})`);
      } catch (error) {
        if (isBookConflictError(error)) continue;
        throw error;
      }
      const written = await readEditorialRunFromStore(ports.store, runId);
      if (!written) throw new Error(`There is no editorial run ${runId}.`);
      expectedHash = written.hash;
      state = waiting;
    }
    state = { ...state, status: "running", ...(owner ? { lease: { owner, heartbeatAt: now() } } : {}) };
    for (const step of plan.steps) ports.onEvent?.({ type: "step-started", runId, step });
    const stepPorts: EditorialStepPorts = { ...ports, ...(defaults.auditors ? { auditors: defaults.auditors } : {}), providers: { graph: graphContextProvider(ports.store), ...ports.providers } };
    const journals = new Map<string, CheckpointJournal>();
    for (const step of plan.steps) journals.set(step.key, await journalOf(step.key));
    const phaseState = state;
    const settled = await executeEditorialPhase(plan.steps, state.config.limits.concurrency, (step) => executeEditorialStep({ ...stepPorts, ai: journaledAi(ports.ai, journals.get(step.key)!, { runId, writer: owner, now: ports.now, signal: ports.signal, step }) }, phaseState, step, material, payloads));
    for (const journal of journals.values()) await journal.close();
    const saved = await listReplyCheckpoints(ports.store, root, { deep: true });
    // A run cancelled while its calls were on their way writes nothing of them: the cancellation is all that is committed, with what its saved replies cost.
    if (stopRequest() === "cancel") {
      const cancelled = chargeReplies(stopRun(state, "cancelled", "cancelled", "The run was cancelled; the replies that arrived after it were not kept.", now()), saved.map((entry) => entry.entry));
      delete cancelled.lease;
      await commitState(ports.store, expectedHash, cancelled, removalOf(saved), `Editorial: ${state.config.preset} cancelled`);
      ports.onEvent?.({ type: "run-stopped", runId, state: cancelled });
      return cancelled;
    }
    const failure = phaseFailure(settled);
    // Another stop of the host (the AI port was aborted without a cancellation), or a reply that could not be saved: nothing of the phase is recorded (the
    // store may not even take it), and the replies that were saved stay for the next drive.
    if (failure !== undefined && (isAbortError(failure) || failure instanceof CheckpointSaveError)) throw failure;
    const unavailable = settled.filter((entry) => entry.error !== undefined && isAgentUnavailable(entry.error));
    const files: BookFileChange[] = [];
    const recorded = new Set<string>();
    for (const entry of settled) {
      // A step that never started, or whose agent could not be reached, is not an attempt: it is planned again with its saved replies.
      if (!entry.result && (entry.error === undefined || isAgentUnavailable(entry.error))) continue;
      const outcome: EditorialStepOutcome = entry.result?.outcome ?? { status: "failed", reason: entry.error instanceof Error ? entry.error.message : String(entry.error) };
      state = recordStep(state, entry.step, outcome, now());
      files.push(...(entry.result?.files ?? []));
      recorded.add(entry.step.key);
      ports.onEvent?.({ type: "step-finished", runId, step: entry.step, outcome, summary: stepSummary(outcome) });
    }
    // The replies of the steps that are recorded are not needed any more: removed with the commit, and what an earlier drive paid for them and nobody counted is counted
    // (all of them for a step that failed without an outcome of its own, whose usage nothing else counts).
    for (const entry of settled) {
      if (!recorded.has(entry.step.key)) continue;
      const journal = journals.get(entry.step.key)!;
      const removed = saved.filter((stored) => stored.path.startsWith(`${journal.folder}/`));
      state = chargeReplies(state, removed.filter((stored) => !entry.result || !journal.counts(stored.entry.requestId)).map((stored) => stored.entry));
      files.push(...removalOf(removed));
    }
    if (unavailable.length) {
      const names = unavailable.map((entry) => entry.step.participant).join(", ");
      const reason = unavailable[0].error instanceof Error ? (unavailable[0].error as Error).message : String(unavailable[0].error);
      state = { ...state, status: "awaiting_agent", stop: { code: "agent_unavailable", message: `The run waits for ${names}: ${reason}`.slice(0, 600), at: now() }, updatedAt: now(), version: state.version + 1 };
      delete state.lease;
    }
    try {
      await commitState(ports.store, expectedHash, state, files, unavailable.length ? `Editorial: ${state.config.preset} waits for ${unavailable.map((entry) => entry.step.participant).join(", ")}` : `Editorial: ${state.config.preset} round ${Math.max(...plan.steps.map((step) => step.round))} ${plan.steps[0]?.phase ?? ""}`.trim());
    } catch (error) {
      // Another driver advanced the run meanwhile: read it again and go on from what it recorded.
      if (!isBookConflictError(error)) throw error;
      continue;
    }
    if (unavailable.length) {
      ports.onEvent?.({ type: "run-stopped", runId, state });
      return state;
    }
  }
}

async function commitState(store: BookStore, expectedHash: string, state: EditorialRunState, files: BookFileChange[], message: string): Promise<void> {
  await store.commit([...files, { path: runStatePath(state.config.runId), content: serializeEditorialRun(state), expectedHash }], message);
}

/** Cancels a run that has not ended: its status, in one commit, with the replies its driver saved removed (and what they cost counted). A run that ended is left as it is. */
export async function cancelEditorialRun(store: BookStore, runId: string, now: Date): Promise<EditorialRunState | null> {
  const read = await readEditorialRunFromStore(store, runId);
  if (!read) return null;
  if (EDITORIAL_FINAL_STATUSES.includes(read.state.status)) return read.state;
  const removed = await listReplyCheckpoints(store, editorialCheckpointsRoot(runFolderOf(runId)), { deep: true });
  const state = chargeReplies(stopRun(read.state, "cancelled", "cancelled", "The author cancelled the run.", now.toISOString()), removed.map((entry) => entry.entry));
  delete state.lease;
  await commitState(store, read.hash, state, removalOf(removed), "Editorial: run cancelled");
  return state;
}

/** Resumes a paused run, or one that waits for an agent: its status back to queued, so that the next drive continues where it stopped. */
export async function resumeEditorialRun(store: BookStore, runId: string, now: Date): Promise<EditorialRunState | null> {
  const read = await readEditorialRunFromStore(store, runId);
  if (!read) return null;
  if (read.state.status !== "paused" && read.state.status !== "awaiting_agent") return read.state;
  const state: EditorialRunState = { ...read.state, status: "queued", updatedAt: now.toISOString(), version: read.state.version + 1 };
  delete state.stop;
  await commitState(store, read.hash, state, [], "Editorial: run resumed");
  return state;
}
