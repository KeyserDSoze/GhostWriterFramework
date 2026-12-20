import { redactSecrets } from "../ai/redact.js";
import { isAiChainExhausted } from "../ai/retry.js";
import { AiProviderError, AiReplyRejectedError, type AiPort, type AiProgress, type AiRequest, type AiResponse, type AiUsage } from "../ai/types.js";
import {
  AI_REPLY_CHECKPOINT_TYPE,
  AI_REPLY_CHECKPOINT_VERSION,
  AUTOPILOT_CHECKPOINTS_DIRECTORY,
  CheckpointJournal,
  CheckpointSaveError,
  checkpointFolder,
  checkpointResponseOf,
  checkpointScopeOf,
  listReplyCheckpoints,
  removalOf,
  replyOfCheckpoint,
  type AiReplyCheckpoint,
  type CheckpointSaved,
  type StoredReplyCheckpoint,
} from "../checkpoints/journal.js";
import { activeReaders, isThinDocument, loadDirectorProfile, loadEvaluationStyle, loadReaderPanel, readBody } from "../book/context.js";
import { OutlineCache, OutlineReader } from "../book/outline.js";
import { AUTOPILOT_ACTIVITY_FILE, AUTOPILOT_STATE_FILE, STORY_DESIGN_FILE } from "../book/paths.js";
import { SnapshotCache, loadBookSnapshot, type BookSnapshot } from "../book/snapshot.js";
import { BookConflictError, isBookConflictError, normalizeChanges, type BookFileChange, type BookStore } from "../book/store.js";
import type { DirectorProfile } from "../profiles/director.js";
import type { EvaluationStyle } from "../profiles/evaluation-style.js";
import type { ReaderPersonaProfile } from "../profiles/readers.js";
import { abortError, isAbortError, sleep } from "../util/abort.js";
import { randomId } from "../util/hash.js";
import { StructuredReplyError } from "../util/json.js";
import type { BibleDecisions } from "../book/bible.js";
import { loadDecisions } from "../book/design-load.js";
import { guardLockedDecisions, syncDirectorQuestions } from "./decisions-guard.js";
import { BIBLE_THEMES_FILE, requireBibleThemes } from "../book/design.js";
import { currentRequest, unescapePromptDataDeep } from "../prompt/trust.js";
import { isItalian, languageCode, tail, truncate } from "../util/text.js";
import { RunCalls, schemaHashOf, statusOf, type CallEndInfo } from "./calls/run-calls.js";
import type { AiCallStore } from "./calls/port.js";
import type { AiCallStatus, AiCallTaskStatus } from "./calls/types.js";
import type { AiModelLearning, AiModelMemory, AiNoThinkingLearning } from "../ai/memory.js";
import { describeErrorBody, suggestsResponsesApi } from "../ai/provider-error.js";
import { attemptInfoOf } from "./attempt.js";
import { AutopilotNoProgressError, AutopilotStartError, autopilotErrorFields } from "./errors.js";
import { readBrief } from "./brief.js";
import { applyFrozenDecision, authorHeldChapters, campaignGoesOn, frozenAnswerAction, isFrozenQuestion, settleFrozenChanges } from "./frozen.js";
import { mergeCampaign, resumeCampaign } from "./campaign.js";
import { outlinePlanStatus } from "./outline-check.js";
import { chaptersWrittenByAutopilot } from "./chapter-state.js";
import { DEFAULT_PLAN_CHAPTERS, editorialAwaitingChange, editorialUnitOfScope, type AutopilotEditorialUnit, outlinePlaceholderChanges, overviewApplied, overviewRequest, readEditorialStart } from "./editorial-runs.js";
import { environmentSelectionPending, liftEnvironmentHold } from "./environment-runs.js";
import { isEditorialRunId, runStatePath } from "../editorial/run-store.js";
import { prepareEditorialRun, readEditorialRunFromStore } from "../editorial/driver.js";
import { SYNOPSIS_CANDIDATES_DIRECTORY, readSynopsisCandidate } from "../editorial/versions/synopsis.js";
import type { EditorialRunStatus } from "../editorial/types.js";
import { acknowledgePlanningGate, continueQualityReview, pendingPlanningGate, reconcilePlanningGates } from "./author-review.js";
import { acknowledgeConsolidatedSynopsisGate } from "../editorial/consolidation/gate.js";
import { updateBookMemory } from "../book-memory/update.js";
import type { MemoryEvent } from "../book-memory/log.js";
import { loadTeamPanel } from "../wildcards/context.js";
import { recordedTeamProfiles } from "../team/run.js";
import { teamProfileUnavailability } from "../team/profiles.js";
import { recordTaskParticipation, recordTaskParticipationProblems } from "./participation.js";
import { withDefaultReviewQuality } from "./review-policy.js";
import { advanceState, bookChapters, extensionNote, nextStep, phaseOf, type PlanNote, type PlannerContext, type TaskDescriptor } from "./planner.js";
import { profileProblems, profileProblemsMessage, profileProblemsTitle } from "./profile-check.js";
import {
  MAX_REVISION_NOTES,
  capConstraints,
  createAutopilotState,
  effectivePublish,
  hostDefaultPublish,
  inspectAutopilotState,
  keepInterventions,
  normalizeOptions,
  normalizeRuleText,
  normalizeRunLimits,
  parseActivityLog,
  pendingNotes,
  serializeActivityLog,
  serializeAutopilotState,
  summarizeAutopilotState,
  withoutStopCause,
} from "./state.js";
import { TASK_EXECUTORS, type TaskContext } from "./tasks.js";
import { choiceCheckpointKey, choiceInstruction, markChoiceHandled, readChoiceAnswer } from "./author-choices.js";
import {
  AUTHOR_CHOICE_HISTORY_MAX,
  LIVE_AUTOPILOT_OPTIONS,
  type AuthorChoiceRecord,
  type AuthorChoicesAnswer,
  type AutopilotActivity,
  type AutopilotCheckpointInfo,
  type AutopilotEventBody,
  type AutopilotLastErrorCode,
  type AutopilotLimitReached,
  type AutopilotLimitsSummary,
  type AutopilotMessageCode,
  type AutopilotOptions,
  type AutopilotPausePending,
  type AutopilotPublishMode,
  type AutopilotRetryInfo,
  type AutopilotRunLimits,
  type AutopilotState,
  type AutopilotStateSummary,
  type AuthorIntervention,
  type InterventionInput,
  type PendingFrozenReview,
  type QuestionAnswer,
  type StartOptions,
} from "./types.js";
/**
 * What a host gives the run. Which of the two `after…` hooks are called, and when, is decided by the engine from where the book is
 * published (`options.publishEvery`, else the host's `defaultPublish`, else `options.syncAfterChapter`: see `effectivePublish`),
 * so a host only says how to publish: `afterCommit` is called after every saved step when the book is published after every step,
 * `afterChapter` when a chapter is closed and the book is published after every chapter or every step, and neither when it is not
 * published. A publish that fails is reported (`sync` event) and never stops the run.
 */
export interface AutopilotHooks {
  /** Before every step, e.g. fast-forward the working copy from GitHub (server). */
  beforeStep?(signal: AbortSignal): Promise<void>;
  /** After every committed step, when the book is published after every step: e.g. push to GitHub (server). */
  afterCommit?(info: { task: TaskDescriptor; message: string; paths: string[] }): Promise<void>;
  /** After a chapter is approved, when the book is published after every chapter or every step: e.g. publish the local commits to GitHub (browser). */
  afterChapter?(info: { chapterNumber: number; title: string }): Promise<void>;
  /**
   * When a run ends (paused, done or stopped) that saved the work of an editorial run (the proposals of the Synopsis, of a design, of a rewrite) not yet published, and the book is
   * published (after every chapter or every step): an editorial run closes no chapter, so without this its proposals would stay on the device that ran it. Called once, after the
   * final state of the run is saved, with the book as the run leaves it; not called when every step was published already, nor when the book is not published.
   */
  afterRun?(info: { status: AutopilotState["status"]; code?: AutopilotMessageCode }): Promise<void>;
}

export interface AutopilotRunConfig {
  bookId: string;
  store: BookStore;
  ai: AiPort;
  /** What the session remembers of its models between calls (see `AiModelMemory`), given to every call: the models that a provider was learned to refuse a thinking level with tools. */
  memory?: AiModelMemory;
  host: "browser" | "server";
  hostLabel: string;
  /** Stable identity of the host, recorded with the runner. */
  hostId?: string;
  now?: () => Date;
  hooks?: AutopilotHooks;
  /**
   * Where the host publishes when the author has not chosen (`options.publishEvery`). Without it a server host publishes after every
   * step, as it always did, and a browser host as `options.syncAfterChapter` says.
   */
  defaultPublish?: AutopilotPublishMode;
  emit: (event: AutopilotEventBody) => void;
  /**
   * Base delay before the automatic retry of a failed step (ms, default 4000). Transient provider errors are retried up
   * to three times, after about 1×, 3× and 9× this delay (and never sooner than the provider's Retry-After); every
   * delay scales with it, so 0 makes them all instant. (A provider failure that the AI Router already retried, and looped, is not retried here: the run pauses.)
   */
  retryDelayMs?: number;
  /** Source of the retry jitter, in [0, 1) (default `Math.random`). */
  random?: () => number;
  /**
   * Longest silence (ms) of `autopilot/state.json` while the run is alive: after it the run saves a fresh `runner.heartbeatAt`,
   * so that another host does not take a long step for a dead run. 0 switches it off. Default 300 000 (5 minutes).
   */
  persistHeartbeatMs?: number;
  /** Where the AI call records are kept (see `AutopilotSessionConfig.calls`). */
  calls?: AiCallStore;
  callsSecrets?: () => string[];
  callsBudgetBytes?: number;
  callsAccountScope?: string | null;
  /**
   * The host keeps the book memory (`memory/book.md`) up to date after the events of the run: a chapter approved, an editorial run ended. The author never switches it off (it is
   * always on in the app); a host that runs the engine for tests leaves it out, so that no extra call of the AI is made.
   */
  bookMemory?: boolean;
  /** @internal Set only by `narrarium-engine/testing`; normal hosts never acknowledge gates here. */
  testingPlanning?: { enabled: boolean; neutralizeQuality: boolean };
}

/** The longest a step may go without the run writing its state: a quarter of the 20 minutes after which another host takes the run for dead. */
export const DEFAULT_PERSIST_HEARTBEAT_MS = 300_000;

/** Times a step's commit is tried again, without repeating the step, because the author saved to the state file in the meantime. */
const COMMIT_ATTEMPTS = 5;

export interface StoredAutopilot {
  state: AutopilotState | null;
  stateHash: string | null;
  activities: AutopilotActivity[];
  activityHash: string | null;
  /**
   * Set when `autopilot/state.json` exists but cannot be read (`state` is then null, `stateHash` is the file's hash).
   * An absent or blank file is not this: there is nothing in it to lose.
   */
  corrupt?: { path: string; reason: string };
}

export async function readStoredAutopilot(store: BookStore): Promise<StoredAutopilot> {
  const [stateFile, activityFile] = await Promise.all([store.read(AUTOPILOT_STATE_FILE), store.read(AUTOPILOT_ACTIVITY_FILE)]);
  const reading = inspectAutopilotState(stateFile?.content);
  return {
    state: reading.state,
    stateHash: stateFile?.hash ?? null,
    activities: parseActivityLog(activityFile?.content),
    activityHash: activityFile?.hash ?? null,
    ...(reading.unreadable ? { corrupt: { path: AUTOPILOT_STATE_FILE, reason: reading.unreadable } } : {}),
  };
}

/**
 * `autopilot/state.json` exists but cannot be read, for example because a merge left conflict markers in it. It holds
 * the author's rules, the plan, the interventions and the budget counter, so the autopilot never replaces it.
 */
export class AutopilotStateCorruptError extends Error {
  readonly code = "state_corrupt";
  readonly path: string;
  readonly reason: string;

  constructor(problem: { path: string; reason: string }) {
    super(`The autopilot state file ${problem.path} exists but cannot be read (${problem.reason}), so the autopilot leaves it untouched. Restore the file from the book's history, or reset the autopilot, which deletes the file so it can start over.`);
    this.name = "AutopilotStateCorruptError";
    this.path = problem.path;
    this.reason = problem.reason;
  }
}

/** Call before writing the state: an unreadable file is never overwritten. */
export function assertStoredStateReadable(stored: StoredAutopilot): void {
  if (stored.corrupt) throw new AutopilotStateCorruptError(stored.corrupt);
}

export function stampState(state: AutopilotState, now: Date): AutopilotState {
  return { ...state, version: state.version + 1, updatedAt: now.toISOString() };
}

export function stateChange(state: AutopilotState, expectedHash: string | null): BookFileChange {
  return { path: AUTOPILOT_STATE_FILE, content: serializeAutopilotState(state), expectedHash };
}

export function activityChange(activities: AutopilotActivity[], expectedHash: string | null): BookFileChange {
  return { path: AUTOPILOT_ACTIVITY_FILE, content: serializeActivityLog(activities), expectedHash };
}

/**
 * What a "rewrite" does to the state besides making its text a rule: the chapters already written are revised, or, when
 * nothing is written yet, the plan is reopened with the author's note.
 */
function applyRewrite(next: AutopilotState, text: string, at: string): void {
  const written = next.plan?.chapters.some((chapter) => chapter.scenes.some((scene) => scene.status !== "planned"));
  if (written) {
    const current = next.revision;
    if (current && current.targets === null) {
      // The author's instruction is about the whole book: a revision that looked only at some chapters (the impact of a change) now looks at all.
      const { afterChapter: _after, onlyChapter: _only, ...open } = current;
      next.revision = { ...open, instruction: `${current.instruction}\n${text}` };
    } else {
      // Chapters already rewritten by a revision in progress are still reviewed again at the end.
      const revised = [...(current?.revisedChapters ?? []), ...(current?.targets ?? []).slice(0, current?.cursor ?? 0).map((target) => target.chapterNumber)];
      const revisedChapters = [...new Set(revised)].sort((left, right) => left - right);
      next.revision = { id: randomId("revision"), instruction: text, createdAt: at, targets: null, cursor: 0, ...(revisedChapters.length ? { revisedChapters } : {}) };
    }
    next.finalDone = false;
    delete next.finalReview;
  } else if (next.plan) {
    // A new note concerns the whole book: the batches an earlier revision still had to regenerate are no longer the only ones.
    const { revisionBatches: _batches, ...plan } = next.plan;
    next.plan = { ...plan, approved: false, revisionNotes: [...next.plan.revisionNotes, text].slice(-MAX_REVISION_NOTES) };
  }
}

/** Pure application of an author intervention to the state. A rule (`from_now`, `rewrite`) over `MAX_RULE_CHARACTERS` is refused. */
export function applyIntervention(state: AutopilotState, input: InterventionInput, now: Date, during: string): AutopilotState {
  const text = input.text.trim();
  if (!text) throw new Error("The intervention is empty.");
  if (input.scope !== "next_step") normalizeRuleText(text);
  const next = structuredClone(state);
  const at = now.toISOString();
  const entry: AuthorIntervention = {
    id: randomId("intervention"),
    scope: input.scope,
    text,
    createdAt: at,
    during,
    status: input.scope === "next_step" ? "pending" : "applied",
    ...(input.scope === "next_step" ? {} : { appliedAt: at, appliedBy: "rules" }),
  };
  if (input.scope !== "next_step" && !next.constraints.includes(text)) next.constraints = capConstraints([...next.constraints, text]);
  if (input.scope === "rewrite") applyRewrite(next, text, at);
  next.interventions = keepInterventions([...next.interventions, entry]);
  return next;
}

/**
 * Pure application of the author's answer to the director's question. An answer to a question about a change of a frozen chapter (or of
 * the outline of a written one) records the decision it chooses (`frozenAnswerAction`) in `pendingReviews`: the session carries out at
 * once what needs no model, the next run the rest.
 */
export function applyAnswer(state: AutopilotState, answer: QuestionAnswer, now: Date): AutopilotState {
  if (!state.question || state.question.id !== answer.questionId) throw new Error("This question is no longer open.");
  const asked = state.question;
  if (isFrozenQuestion(asked)) {
    const { action, note } = frozenAnswerAction(asked, answer);
    return applyFrozenDecision(state, { kind: asked.frozen.kind, number: asked.frozen.number, action, fingerprint: asked.frozen.fingerprint, ...(note ? { note } : {}), ...(answer.asRule ? { asRule: true } : {}) }, now.toISOString(), randomId("review"));
  }
  const text = answer.answer.trim();
  const at = now.toISOString();
  // A rule is checked before anything is changed: one that is too long leaves the question open.
  const rule = !answer.accept && text && answer.asRule ? normalizeRuleText(`Answer to the director's question «${truncate(state.question.question, 160)}»: ${text}`) : null;
  const next = structuredClone(state);
  const question = next.question!;
  next.question = null;
  if (rule) {
    if (!next.constraints.includes(rule)) next.constraints = capConstraints([...next.constraints, rule]);
    next.interventions = keepInterventions([...next.interventions, { id: randomId("intervention"), scope: "from_now" as const, text: rule, createdAt: at, during: question.question, status: "applied" as const, appliedAt: at, appliedBy: "rules" }]);
  } else if (!answer.accept && text) {
    next.interventions = keepInterventions([...next.interventions, {
      id: randomId("intervention"),
      scope: "next_step" as const,
      text: `Answer to the director's question «${question.question}»: ${text}`,
      createdAt: at,
      during: question.question,
      status: "pending" as const,
    }]);
  }
  if (next.status === "waiting-author") next.status = "paused";
  next.message = null;
  return next;
}


/**
 * Pure application of the author's answers to the questions the director asked at a checkpoint (`AutopilotState.authorChoices`; see `AuthorChoiceSet`). A question left unanswered accepts
 * the recommended option; free text wins over the option. Every answered set is kept in `authorChoiceHistory`, and the checkpoint stays handled. A choice that is the recommended one needs
 * nothing more (the director planned that way already); one that is not (an option of another kind, or free text) becomes an author intervention (`next_step`, «Author's choice for «…»: ….
 * Follow it.») and shapes what comes next, by the stage:
 * - planning, `loop`: it joins the changes the plan is revised with (`plan.revisionNotes`, and the note the revising step receives), so the next round follows it;
 * - planning, `chapter`: the approved plan is reopened for one revision round with it as the change (`plan.rounds` goes up by one, so the review that follows is bounded by the rounds it has);
 * - scripting: the scenes of the chapter are made again, once, with it as the note of the step (nothing is written yet);
 * - writing: every written scene of the chapter is repaired with it as a mandatory fix and the review round is judged again (`verdict` becomes `revise`), as many times as the rounds of
 *   the review allow: at the limit the fixes are applied and the chapter is closed, as every last round is. The interventions are recorded as applied (they travel in the repairs).
 */
export function applyChoiceAnswers(state: AutopilotState, input: AuthorChoicesAnswer, now: Date): AutopilotState {
  const set = state.authorChoices;
  if (!set || set.id !== input.setId) throw new Error("These choices are no longer open.");
  const answers = new Map<string, AuthorChoicesAnswer["answers"][number]>();
  for (const answer of Array.isArray(input.answers) ? input.answers : []) {
    const question = set.questions.find((entry) => entry.id === answer?.questionId);
    if (!question) throw new Error(`The choices have no question ${String(answer?.questionId).slice(0, 40)}.`);
    if (typeof answer.optionId === "string" && answer.optionId && !question.options.some((option) => option.id === answer.optionId)) throw new Error(`The question ${question.id} has no option ${answer.optionId.slice(0, 40)}.`);
    answers.set(question.id, answer);
  }
  const at = now.toISOString();
  const next = structuredClone(state);
  delete next.authorChoices;
  markChoiceHandled(next, set.checkpoint);
  const reads = set.questions.map((question) => ({ question, read: readChoiceAnswer(question, answers.get(question.id)) }));
  const deviations = reads.filter((entry) => entry.read.deviation);
  const instructions = deviations.map((entry) => choiceInstruction(entry.question.question, entry.read.chosen));
  const record: AuthorChoiceRecord = {
    setId: set.id,
    stage: set.stage,
    trigger: set.trigger,
    ...(set.chapterNumber !== undefined ? { chapterNumber: set.chapterNumber } : {}),
    ...(set.round !== undefined ? { round: set.round } : {}),
    answeredAt: at,
    answers: reads.map(({ question, read }) => ({ questionId: question.id, question: question.question, chosen: read.chosen, ...(read.optionId ? { optionId: read.optionId } : {}), kind: read.kind, applied: read.deviation })),
  };
  next.authorChoiceHistory = [...(next.authorChoiceHistory ?? []), record].slice(-AUTHOR_CHOICE_HISTORY_MAX);
  // Writing: the choices travel in the repairs of the chapter, so the intervention is recorded as already applied and never reaches another chapter's steps.
  const delivered = set.stage === "writing";
  next.interventions = keepInterventions([...next.interventions, ...deviations.map((entry, index): AuthorIntervention => ({
    id: randomId("intervention"),
    scope: "next_step",
    text: instructions[index],
    createdAt: at,
    during: entry.question.question,
    ...(delivered ? { status: "applied" as const, appliedAt: at, appliedBy: "author-choices" } : { status: "pending" as const }),
  }))]);
  if (instructions.length) {
    const plan = next.plan;
    const chapter = set.chapterNumber !== undefined ? plan?.chapters.find((entry) => entry.number === set.chapterNumber) : undefined;
    if (set.stage === "planning" && plan) {
      if (!plan.approved) plan.revisionNotes = [...plan.revisionNotes, ...instructions].slice(-MAX_REVISION_NOTES);
      else {
        plan.approved = false;
        plan.rounds += 1;
        plan.revisionNotes = instructions.slice(-MAX_REVISION_NOTES);
        delete plan.revisionBatches;
        // The round the reopening starts is not asked again, in the mode `loop` too: the choices were just made.
        markChoiceHandled(next, choiceCheckpointKey("planning", "loop", undefined, plan.rounds));
      }
    } else if (set.stage === "scripting" && chapter && chapter.scenes.length && chapter.scenes.every((scene) => scene.status === "planned")) {
      chapter.scenes = [];
      chapter.status = "planned";
    } else if (set.stage === "writing" && chapter && next.review?.chapterNumber === chapter.number && next.review.directorDone && !next.review.authorEdit) {
      const review = next.review;
      const written = chapter.scenes.filter((scene) => scene.status !== "planned");
      if (written.length) {
        const remediation = `The author's choice is mandatory: apply it wherever this scene is concerned, and leave the scene as it is where it is not. ${instructions.join(" ")}`;
        const round = set.round ?? review.round;
        review.decisions = [
          ...review.decisions.filter((decision) => !decision.findingId.startsWith("AUTHOR-")),
          ...written.map((scene) => ({ findingId: `AUTHOR-${round}-${scene.number}`, action: "accept" as const, rationale: "The author's choice.", remediation, sceneNumber: scene.number })),
        ];
        review.repairQueue = [...new Set([...review.repairQueue, ...written.map((scene) => scene.number)])].sort((left, right) => left - right);
        review.verdict = "revise";
      }
    }
  }
  if (next.status === "waiting-author") next.status = "paused";
  next.message = null;
  return next;
}

/**
 * What the author can change in the options while a run goes on: the live options and the pilot's plan (`AutopilotSession.updatePilot`: a squad changed now reaches the
 * next unit). The run writes the lineups it resolved into the plan itself, and keeps them when the author did not touch the plan.
 */
const AUTHOR_OPTIONS = [...LIVE_AUTOPILOT_OPTIONS, "pilot"] as const;

/** The options the author can change while a run goes on, without the rest: the run does not write them, and the rest can only change when nobody runs. */
function withoutLiveOptions(options: AutopilotState["options"]): unknown {
  const kept: Record<string, unknown> = { ...options };
  for (const key of AUTHOR_OPTIONS) delete kept[key];
  return kept;
}

/** The state without what only the author changes and what every write changes: what is left must be the same before and after. */
function withoutAuthorParts(state: AutopilotState): unknown {
  const { version: _version, updatedAt: _updatedAt, interventions: _interventions, constraints: _constraints, revision: _revision, finalDone: _finalDone, finalReview: _finalReview, pendingReviews: _pendingReviews, campaign: _campaign, deferredChanges: _deferred, options, plan, runner, ...rest } = state;
  return {
    ...rest,
    options: withoutLiveOptions(options),
    plan: plan ? (({ approved: _approved, revisionNotes: _notes, revisionBatches: _batches, ...others }) => others)(plan) : plan,
    runner: runner ? (({ heartbeatAt: _heartbeatAt, ...others }) => others)(runner) : runner,
  };
}

/**
 * What the author saved in the state file while a step ran, carried into the state that step produced. `base` is the state
 * as the run last read it, `stored` the file as it is now and `working` the run's own. The author owns the interventions,
 * the rules, what a rewrite changes and the settings that can change during a run (`LIVE_AUTOPILOT_OPTIONS`: where the book is
 * published, whether to pause after every chapter, what to do with frozen chapters,), the decisions about changes, the campaign of chapters to
 * revise and the changes decided later: they are merged (interventions by id, rules by text, the effects of a new rewrite land on `working`, as they did when they
 * were handed over in memory, a setting by its value as the author left it, a campaign by its chapters: the author's new one, the ones the author cancelled), and
 * the run wins on everything else. `foreign` says that `stored` differs from `base` in something the author does not own or the run
 * does not write by itself (its own heartbeat): that is a conflict.
 */
export function reconcileAuthorChanges(working: AutopilotState, base: AutopilotState, stored: AutopilotState): { state: AutopilotState; foreign: boolean } {
  const foreign = JSON.stringify(withoutAuthorParts(base)) !== JSON.stringify(withoutAuthorParts(stored));
  const known = new Set(working.interventions.map((entry) => entry.id));
  const added = stored.interventions.filter((entry) => !known.has(entry.id));
  const rulesChanged = stored.constraints.length !== base.constraints.length || stored.constraints.some((rule, index) => rule !== base.constraints[index]);
  const optionsChanged = AUTHOR_OPTIONS.filter((key) => JSON.stringify(stored.options[key]) !== JSON.stringify(base.options[key]));
  const reviewsChanged = JSON.stringify(base.pendingReviews ?? []) !== JSON.stringify(stored.pendingReviews ?? []);
  const campaignChanged = JSON.stringify(base.campaign ?? null) !== JSON.stringify(stored.campaign ?? null);
  const deferredChanged = JSON.stringify(base.deferredChanges ?? []) !== JSON.stringify(stored.deferredChanges ?? []);
  if (!added.length && !rulesChanged && !optionsChanged.length && !reviewsChanged && !campaignChanged && !deferredChanged) return { state: working, foreign };
  const merged = structuredClone(working);
  if (campaignChanged) {
    const campaign = mergeCampaign(working.campaign, base.campaign, stored.campaign);
    if (campaign) merged.campaign = campaign;
    else delete merged.campaign;
  }
  // The changes decided later are the author's alone: as the author left them.
  if (deferredChanged) {
    if (stored.deferredChanges?.length) merged.deferredChanges = structuredClone(stored.deferredChanges);
    else delete merged.deferredChanges;
  }
  if (reviewsChanged) {
    const reviews = mergePendingReviews(working.pendingReviews ?? [], base.pendingReviews ?? [], stored.pendingReviews ?? []);
    if (reviews.length) merged.pendingReviews = reviews;
    else delete merged.pendingReviews;
  }
  if (rulesChanged) {
    // The author's list as it is now, and the rules the run itself added to its own copy.
    const before = new Set(base.constraints);
    const now = new Set(stored.constraints);
    merged.constraints = capConstraints([...stored.constraints, ...working.constraints.filter((rule) => !before.has(rule) && !now.has(rule))]);
  }
  if (optionsChanged.length) {
    const options: Record<string, unknown> = { ...merged.options };
    for (const key of optionsChanged) {
      if (stored.options[key as keyof AutopilotState["options"]] === undefined) delete options[key];
      else options[key] = stored.options[key as keyof AutopilotState["options"]];
    }
    merged.options = options as unknown as AutopilotState["options"];
  }
  merged.interventions = keepInterventions([...merged.interventions, ...added]);
  for (const entry of added) if (entry.scope === "rewrite") applyRewrite(merged, entry.text, entry.createdAt);
  return { state: merged, foreign };
}

/**
 * The decisions about changes, merged: the run's own (it starts and finishes them), the ones the author recorded meanwhile (an author's
 * decision replaces one that waited for the same change of the same chapter), without the ones the author took back (unless the run has
 * already started carrying it out).
 */
function mergePendingReviews(working: PendingFrozenReview[], base: PendingFrozenReview[], stored: PendingFrozenReview[]): PendingFrozenReview[] {
  const before = new Set(base.map((entry) => entry.id));
  const now = new Set(stored.map((entry) => entry.id));
  const own = new Set(working.map((entry) => entry.id));
  const added = stored.filter((entry) => !before.has(entry.id) && !own.has(entry.id));
  const kept = working.filter((entry) => entry.started || ((now.has(entry.id) || !before.has(entry.id)) && !added.some((other) => other.kind === entry.kind && other.number === entry.number)));
  return [...kept, ...added];
}

/**
 * When the outline has more chapters than a finished plan, extend the plan instead of stopping. `targetChapters` is the number of the book's
 * last chapter (`bookChapters`: the chapter entries of the outline). Not while a campaign goes on: the chapters the author chose come first,
 * then the book grows.
 */
export function extendPlanIfNeeded(state: AutopilotState, targetChapters = 0): AutopilotState {
  const plan = state.plan;
  if (!plan?.approved || targetChapters === 0 || campaignGoesOn(state)) return state;
  // The plan reaches the book's last chapter when its highest chapter is that one: the chapters are numbered, not counted (a book may go on from chapter 1200).
  const highest = plan.chapters.reduce((most, chapter) => Math.max(most, chapter.number), 0);
  if (highest >= targetChapters) return state;
  if (!plan.chapters.every((chapter) => chapter.status === "done")) return state;
  // The book is not complete any more: nobody has judged it as it is going to be.
  const { finalReview: _finalReview, ...reopened } = state;
  return {
    ...reopened,
    finalDone: false,
    plan: {
      ...plan,
      approved: false,
      rounds: 0,
      readersDone: true,
      revisionNotes: [extensionNote(targetChapters)],
    },
  };
}

/** An error as text for the state, the activity log and the events: never with a credential in it. */
function callsStoreFailedTitle(italian: boolean, error: unknown): string {
  const full = error instanceof Error && (error.name === "AiCallDiskFullError" || error.name === "QuotaExceededError");
  if (full) return italian ? "Non c'è spazio per le registrazioni delle chiamate AI: la registrazione si ferma per questa corsa." : "There is no room to keep the AI call records: recording stops for this run.";
  return italian ? "Non è stato possibile conservare le registrazioni delle chiamate AI: la registrazione si ferma per questa corsa." : "The AI call records could not be kept: recording stops for this run.";
}

/**
 * The notice of a model that was learned to refuse thinking when the request carries tools, in the language of the book: what was done (thinking is off for the requests with tools, for this model only), the
 * words of the provider as it wrote them, and the two ways out in plain words: the Responses API first when the provider's words tell to use it, then turning thinking off (which is what was done).
 */
function modelLearnedNotice(learning: AiNoThinkingLearning, responses: boolean, italian: boolean): { title: string; detail: string } {
  const said = describeErrorBody(learning.body);
  const none = learning.off === "none";
  const where = italian ? "Si può cambiare nelle impostazioni del modello (Integrazioni AI)." : "This can be changed in the settings of the model (AI Integrations).";
  if (italian) {
    const done = `Narrarium ha disattivato il thinking per le richieste con i tool, solo per questo modello${none ? " (chiede con reasoning_effort «none», l'unico valore che il modello accetta con i tool)" : ""}; le richieste senza tool lo mantengono.`;
    return {
      title: `${learning.model}: il thinking è disattivato quando si usano i tool; lo ha detto il provider`,
      detail: `Il provider ha risposto: ${said}. ${responses ? "Dice di usare l'API Responses per questo modello (/v1/responses) oppure di disattivare il thinking quando si usano i tool. " : ""}${done} ${where}`,
    };
  }
  const done = `Narrarium turned thinking off for the requests that carry tools, for this model only${none ? " (it asks with reasoning_effort «none», the one value the model takes with them)" : ""}; requests without tools keep their thinking.`;
  return {
    title: `${learning.model}: thinking is turned off when tools are used; the provider said so`,
    detail: `The provider answered: ${said}. ${responses ? "It says to use the Responses API for this model (/v1/responses) or to turn thinking off when tools are used. " : ""}${done} ${where}`,
  };
}

/** The task a call belongs to, from its label (`autopilot:specialists:3:1` is `autopilot:specialists`, `reader-evaluation:mara` is `reader-evaluation`): the calls of a task begin with the same instructions. */
export function promptTaskOf(label: string): string {
  const parts = label.split(":");
  return parts.slice(0, parts[0] === "autopilot" ? 2 : 1).join(":");
}

function describeError(error: unknown): string {
  return redactSecrets(error instanceof Error ? error.message : String(error));
}

/** Errors raised by the book store itself (not by the AI or by the book's content), recorded by `transientStore`. */
const storeFailures = new WeakSet<object>();
/** Replies cut while the model only reasoned that the runner gave a second try, with a larger output limit. */
const boostedRetries = new WeakSet<object>();

/**
 * Closed list: errors that declare themselves retryable (`retryable: true`, as `AiProviderError` does) and the
 * failures of the book store itself (a working copy being refreshed, a full disk: transient, like a network failure)
 * repeat the step. A reply cut by the output limit never does (the same request ends the same way and is billed
 * again), except once when the model had only reasoned and the run raised its limit; nor does an unclassified error
 * (configuration, state). Hosts can mark their own transient failures with the same flag.
 */
export function isRetryableError(error: unknown): boolean {
  if (error instanceof StructuredReplyError) return true;
  if (!error || typeof error !== "object") return false;
  if (storeFailures.has(error) || boostedRetries.has(error)) return true;
  const flags = error as { retryable?: unknown; truncated?: unknown };
  return flags.retryable === true && flags.truncated !== true;
}

/**
 * The store as a run sees it. What it throws, other than a conflict (own rule) or an abort, is a store failure and
 * counts as retryable; the error itself is passed on unchanged, and a host that flagged it `retryable: false` is obeyed.
 */
function transientStore(store: BookStore): BookStore {
  const guard = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch (error) {
      if (error && typeof error === "object" && !isBookConflictError(error) && !isAbortError(error) && (error as { retryable?: unknown }).retryable !== false) storeFailures.add(error);
      throw error;
    }
  };
  return {
    list: () => guard(() => store.list()),
    read: (path) => guard(() => store.read(path)),
    commit: (changes, message) => guard(() => store.commit(changes, message)),
  };
}

/** Retries of a transient provider failure (rate limit, overload, network): each waits three times as long as the last. */
const MAX_TRANSIENT_RETRIES = 3;
const BASE_RETRY_DELAY_MS = 4000;
/** What a reply cut while the model only reasoned gets its output limit multiplied by, for the rest of the run. */
const OUTPUT_BOOST = 3;
/** The shortest time between two `task-progress` events of a step that answers with a structured value (the client reports up to four times a second; the stream of the server is not flooded). */
const STRUCTURED_PROGRESS_INTERVAL_MS = 1000;

/**
 * How a failed step may be repeated: a provider failure up to three times with a growing wait; a rejected reply or a
 * failure from elsewhere (the book store, a host) once; a reply cut while only reasoning once, with a larger limit.
 */
function retryKindOf(error: unknown): "boost" | "transient" | "rejected" | "other" | null {
  if (!isRetryableError(error)) return null;
  if (error && typeof error === "object" && boostedRetries.has(error)) return "boost";
  if (error instanceof AiReplyRejectedError || error instanceof StructuredReplyError) return "rejected";
  return error instanceof AiProviderError ? "transient" : "other";
}

const TIME_DEPENDENT_STATUSES = new Set([408, 429, 502, 503, 504, 520, 521, 522, 523, 524]);
const TIME_DEPENDENT_WORDS = /time[ds]? ?out|network|connection|fetch failed|econn|enotfound|eai_again|socket|overload|rate[ _-]?limit|too many requests|temporar|unavailable|try again/i;

/**
 * Whether a provider failure depends on the moment (rate limit, overload, network), so that the same message again
 * means nothing yet: what the engine's client marks `transient`, and the same by status or by wording for other AI ports.
 */
function dependsOnTheMoment(error: unknown): boolean {
  if (!(error instanceof AiProviderError)) return false;
  if (error.transient === true) return true;
  if (typeof error.status === "number") return TIME_DEPENDENT_STATUSES.has(error.status);
  return TIME_DEPENDENT_WORDS.test(error.message);
}

/** What a failed step is owed: the retry it gets, if any, and how far the retries of its kind have got. */
interface RetryPlan {
  kind: "boost" | "transient" | "rejected" | "other";
  /** What the failure says (redacted), remembered to tell the same failure twice in a row. */
  message: string;
  /** Whether the retry is granted: the failure is not one that repeats, and the retries of its kind are not used up. */
  granted: boolean;
  /** The retry this failure belongs to: the one that follows it, or the last one made when none does. */
  attempt: number;
  /** How many retries this kind of failure gets. */
  retries: number;
}

/**
 * The retry a failure gets, from what the run has used so far (`transient` retries of a provider failure, `other` retries of anything else,
 * and the last failure's words). Pure: the run applies it, and the same plan is what the failed activity and `lastError` say.
 * `null` for a failure that is never retried.
 */
function planRetry(error: unknown, used: { transient: number; other: number; lastFailure: string }): RetryPlan | null {
  const kind = retryKindOf(error);
  if (!kind) return null;
  const message = describeError(error);
  if (kind === "boost") return { kind, message, granted: true, attempt: 1, retries: 1 };
  const repeated = used.lastFailure === message && !dependsOnTheMoment(error);
  const made = kind === "transient" ? used.transient : used.other;
  const retries = kind === "transient" ? MAX_TRANSIENT_RETRIES : 1;
  const granted = !repeated && made < retries;
  return { kind, message, granted, attempt: granted ? made + 1 : made, retries };
}

function formatWait(milliseconds: number): string {
  return milliseconds >= 1000 ? `${Math.round(milliseconds / 1000)} s` : `${milliseconds} ms`;
}

/** A wait as the author reads it, in the language of the book: "15 minutes", "1 hour 30 minutes", «2 ore e 5 minuti», "45 seconds"; under a second, in ms. */
function waitWords(milliseconds: number, italian: boolean): string {
  const ms = Math.max(0, Math.round(milliseconds));
  if (ms < 1000) return `${ms} ms`;
  const unit = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  if (ms < 59_500) {
    const seconds = Math.round(ms / 1000);
    return italian ? unit(seconds, "secondo", "secondi") : unit(seconds, "second", "seconds");
  }
  const total = Math.round(ms / 60_000);
  const days = Math.floor(total / 1440);
  const hours = Math.floor((total % 1440) / 60);
  const minutes = total % 60;
  const parts = [
    days ? (italian ? unit(days, "giorno", "giorni") : unit(days, "day", "days")) : "",
    hours ? (italian ? unit(hours, "ora", "ore") : unit(hours, "hour", "hours")) : "",
    minutes ? (italian ? unit(minutes, "minuto", "minuti") : unit(minutes, "minute", "minutes")) : "",
  ].filter(Boolean);
  const last = parts.pop() ?? "";
  if (!parts.length) return last;
  return italian ? `${parts.join(", ")} e ${last}` : `${parts.join(" ")} ${last}`;
}

function retrySkippedTitle(italian: boolean, waitMs: number): string {
  return italian ? `Attesa saltata: riprovo subito (${waitWords(waitMs, true)} prima del previsto).` : `Wait skipped: retrying now (${waitWords(waitMs, false)} early).`;
}

/** Whether the budget of the options (money, tokens) is used up by these statistics: what the run checks before every step. */
function budgetUsedUp(options: AutopilotOptions, stats: AutopilotState["stats"]): boolean {
  if (options.budgetLimit > 0 && stats.cost >= options.budgetLimit) return true;
  return (options.budgetTokens ?? 0) > 0 && stats.inputTokens + stats.outputTokens >= (options.budgetTokens ?? 0);
}

/** How a wait before a retry ended: its time passed, «Retry now» ended it, or a pause (or a stop, or the lease lost) ended it. */
type RetryWaitOutcome = "elapsed" | "skipped" | "stopped";
/** The reasons a wait is aborted with, other than a pause. */
const WAIT_SKIPPED = "retry-now";

const RETRY_NOTE_MAX = 500;

/** What the retried request is told about a rejected reply: the reason, never the reply. At most 500 characters. */
export function retryNoteFor(error: unknown): string | null {
  if (!(error instanceof AiReplyRejectedError) && !(error instanceof StructuredReplyError)) return null;
  const head = "The previous reply to this request was rejected because: ";
  const foot = " Repeat the task following every instruction and the requested format.";
  const reason = describeError(error).replace(/\s+/g, " ").trim().slice(0, RETRY_NOTE_MAX - head.length - foot.length);
  return `${head}${reason}${foot}`;
}

/** AI usage of one step, including attempts whose reply was rejected. */
interface StepSpend {
  calls: number;
  usage: AiUsage;
  cost: number;
  model?: string;
  provider?: string;
  currency?: string;
  /** Calls whose tokens were estimated, and calls whose cost is not a measured one. */
  usageUnknown: number;
  costUnknown: number;
}

function newSpend(): StepSpend {
  return { calls: 0, usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 }, cost: 0, usageUnknown: 0, costUnknown: 0 };
}

function recordSpend(spend: StepSpend, source: { usage?: AiUsage; usageKnown?: boolean; cost?: number; costKnown?: boolean; model?: string; provider?: string; currency?: string }): void {
  spend.calls += 1;
  if (source.usageKnown === false) spend.usageUnknown += 1;
  if (source.costKnown === false) spend.costUnknown += 1;
  spend.model = source.model ?? spend.model;
  spend.provider = source.provider ?? spend.provider;
  spend.currency = source.currency ?? spend.currency;
  if (source.usage) {
    spend.usage.inputTokens += source.usage.inputTokens;
    spend.usage.outputTokens += source.usage.outputTokens;
    spend.usage.cachedInputTokens += source.usage.cachedInputTokens;
  }
  spend.cost += source.cost ?? 0;
}

function spentSomething(spend: StepSpend): boolean {
  return spend.calls > 0 || spend.cost > 0 || spend.usage.inputTokens > 0 || spend.usage.outputTokens > 0;
}

function withSpend(stats: AutopilotState["stats"], spend: StepSpend): AutopilotState["stats"] {
  return {
    ...stats,
    aiCalls: stats.aiCalls + spend.calls,
    inputTokens: stats.inputTokens + spend.usage.inputTokens,
    outputTokens: stats.outputTokens + spend.usage.outputTokens,
    cost: stats.cost + spend.cost,
    currency: spend.currency ?? stats.currency,
    ...(spend.usageUnknown ? { usageUnknownCalls: (stats.usageUnknownCalls ?? 0) + spend.usageUnknown } : {}),
    ...(spend.costUnknown ? { costUnknownCalls: (stats.costUnknownCalls ?? 0) + spend.costUnknown } : {}),
  };
}

/** The statistics with `count` more calls that may have been billed twice (`AutopilotStats.possibleDuplicateCalls`). */
function withPossibleDuplicates(stats: AutopilotState["stats"], count: number): AutopilotState["stats"] {
  return count > 0 ? { ...stats, possibleDuplicateCalls: (stats.possibleDuplicateCalls ?? 0) + count } : stats;
}

/** What saved replies cost, as the spend of the calls that made them: what is counted when a step uses (or drops) replies that its own calls did not pay. */
function spendOfReplies(replies: readonly AiReplyCheckpoint[]): StepSpend {
  const spend = newSpend();
  for (const reply of replies) recordSpend(spend, reply.response);
  return spend;
}

/** Two spends together. */
function joinSpend(left: StepSpend, right: StepSpend): StepSpend {
  return {
    calls: left.calls + right.calls,
    usage: { inputTokens: left.usage.inputTokens + right.usage.inputTokens, outputTokens: left.usage.outputTokens + right.usage.outputTokens, cachedInputTokens: left.usage.cachedInputTokens + right.usage.cachedInputTokens },
    cost: left.cost + right.cost,
    model: right.model ?? left.model,
    provider: right.provider ?? left.provider,
    currency: right.currency ?? left.currency,
    usageUnknown: left.usageUnknown + right.usageUnknown,
    costUnknown: left.costUnknown + right.costUnknown,
  };
}

/** A spend without the part `minus` says (never below zero): what a failed step counts now when some of its replies stay saved, to be counted when they are used. */
function withoutSpend(spend: StepSpend, minus: StepSpend): StepSpend {
  const less = (value: number, by: number) => Math.max(0, value - by);
  return {
    ...spend,
    calls: less(spend.calls, minus.calls),
    usage: { inputTokens: less(spend.usage.inputTokens, minus.usage.inputTokens), outputTokens: less(spend.usage.outputTokens, minus.usage.outputTokens), cachedInputTokens: less(spend.usage.cachedInputTokens, minus.usage.cachedInputTokens) },
    cost: less(spend.cost, minus.cost),
    usageUnknown: less(spend.usageUnknown, minus.usageUnknown),
    costUnknown: less(spend.costUnknown, minus.costUnknown),
  };
}

/** Errors thrown by the AI client for one call of a step (as opposed to what a task found wrong in a reply it received). */
const clientFailures = new WeakSet<object>();

/**
 * Whether the replies a failed step saved stay for its next execution. They do when the failure says nothing against them: a stop (a pause, a server that stops,
 * an intervention, another runner), the store, a conflict with a change of the book (a prompt that changed asks again by its hash), a failure of the provider or a
 * reply the client refused for one call (the others are valid). Anything else — a reply the task found unusable after it received it, a locked decision, an error
 * nobody classified — drops them, so that a failure that comes from a reply never comes back by reusing it.
 */
function keepsReplies(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  if (isAbortError(error) || storeFailures.has(error) || error instanceof CheckpointSaveError || isBookConflictError(error) || clientFailures.has(error) || isAiChainExhausted(error)) return true;
  return error instanceof AiProviderError && !(error instanceof AiReplyRejectedError) && error.truncated !== true;
}

function taskKey(task: TaskDescriptor): string {
  return [task.kind, task.chapterNumber ?? "", task.sceneNumber ?? "", task.reader ?? "", ...(task.chapterSlug ? [task.chapterSlug] : []), ...(task.progressKey ? [task.progressKey] : [])].join(":");
}

/**
 * Steps one run may take before it is stopped as a runaway. It grows with the book, because a long book legitimately
 * takes many more steps (a run that is not making progress is caught separately, whatever this number is).
 */
export function runStepCeiling(state: Pick<AutopilotState, "plan">, chapters = 0): number {
  return 500 + 80 * Math.max(chapters, state.plan?.chapters.length ?? 0);
}

/**
 * Whether a step is part of a chapter that is in progress: the chapter has its scenes planned and is not closed. A pause at the end
 * of the chapter goes on to the end of such a chapter; the concept, the plan, the summaries of the author's chapters, the first step
 * of a chapter that has not started and the final judgement belong to none, so for them it is a pause after the step.
 */
function chapterInProgress(state: AutopilotState, task: TaskDescriptor): boolean {
  if (task.chapterNumber === undefined) return false;
  const status = state.plan?.chapters.find((chapter) => chapter.number === task.chapterNumber)?.status;
  return status === "writing" || status === "review";
}

function chapterPauseMessage(italian: boolean, chapter: number): string {
  return italian ? `Capitolo ${chapter} completato: in pausa, come hai chiesto.` : `Chapter ${chapter} completed: paused, as you asked.`;
}

function stepLimitMessage(italian: boolean, steps: number): string {
  if (italian) return steps === 1 ? "Passo eseguito come richiesto: in pausa." : `${steps} passi eseguiti come richiesto: in pausa.`;
  return steps === 1 ? "Step done as requested: paused." : `${steps} steps done as requested: paused.`;
}

function chapterLimitMessage(italian: boolean, chapters: number): string {
  if (italian) return chapters === 1 ? "1 capitolo completato in questa sessione." : `${chapters} capitoli completati in questa sessione.`;
  return chapters === 1 ? "1 chapter completed in this session." : `${chapters} chapters completed in this session.`;
}

/** Why the run is paused when the server that ran it was stopping (`stoppedBy: "server-shutdown"`). */
function serverShutdownMessage(italian: boolean): string {
  return italian ? "In pausa perché il server si è fermato." : "Paused because the server stopped.";
}

/** Why the run paused by itself, recoverable (`aiExhausted`, `persistenceFailed`): what happened, and that what it received is kept. */
function pausedMessage(italian: boolean, code: "aiExhausted" | "persistenceFailed"): string {
  if (code === "aiExhausted") {
    return italian
      ? "In pausa: nessuna integrazione AI ha risposto dopo i tentativi e i fallback. Le risposte già ricevute sono salvate: riprendi quando il servizio torna disponibile."
      : "Paused: no AI integration answered after the retries and the fallbacks. The replies already received are saved: resume when the service is back.";
  }
  return italian
    ? "In pausa: l'archivio del libro non ha funzionato (non ha potuto salvare o leggere il libro). Le risposte già ricevute sono conservate: riprendi quando l'archivio funziona di nuovo."
    : "Paused: the book's storage did not work (it could not save or read the book). The replies already received are kept: resume when the storage works again.";
}

/** What the run says first when the server resumed it by itself after it started again (`options.resumeAfterRestart`). */
function resumedAfterRestartTitle(italian: boolean): string {
  return italian ? "Ripreso da solo dopo il riavvio del server." : "Resumed by itself after the server restarted.";
}

interface StepContext {
  /** The decisions and the open questions of the book (`bible/decisions.md`). */
  decisions: BibleDecisions;
  bibleAudience: string;
  planner: PlannerContext;
  director: DirectorProfile;
  panel: ReaderPersonaProfile[];
  wildcardPanel: import("../team/profiles.js").TeamProfile[];
  evaluationStyle: EvaluationStyle | null;
  outline: OutlineReader;
}

const TAKEN_OVER = "Another runner took over this book: this run stops.";

/** One autopilot run: loops over steps until it completes, pauses, or fails. */
/**
 * The editorial run whose description for the book (a candidate of `outline/book.md`) still waits for the author's choice — neither used, kept
 * as it was nor discarded — with how that run ended; `null` when none waits. A start then asks for no second overview.
 */
async function proposedDescriptionRun(store: BookStore): Promise<{ runId: string; status: EditorialRunStatus } | null> {
  const prefix = `${SYNOPSIS_CANDIDATES_DIRECTORY}/`;
  for (const entry of await store.list()) {
    if (!entry.path.startsWith(prefix) || !entry.path.endsWith(".md")) continue;
    const file = await store.read(entry.path);
    const candidate = readSynopsisCandidate(file?.content, entry.path, file?.hash).value;
    if (candidate?.target.kind !== "book" || !isEditorialRunId(candidate.run) || ["applied", "kept_current", "discarded", "superseded"].includes(candidate.status)) continue;
    const run = await readEditorialRunFromStore(store, candidate.run).catch(() => null);
    return { runId: candidate.run, status: run?.state.status ?? "needs_human" };
  }
  return null;
}

export class AutopilotRun {
  readonly runId = randomId("run");
  private readonly controller = new AbortController();
  private stepController: AbortController | null = null;
  /** A pause now or after the step was asked for: the run stops as soon as the step in flight is saved (or abandoned, for now). */
  private stopRequested = false;
  /** A pause at the end of the chapter was asked for: the run goes on until the chapter in progress is closed and published. */
  private chapterStopRequested = false;
  /** A pause after the call was asked for: no AI call starts once the ones in flight have answered (and are saved); the step is left as a stop leaves it, with its replies kept. */
  private callBoundary = false;
  /** The stop came from the server that is stopping (`stopForShutdown`), not from the author: the paused state says so. */
  private shutdown = false;
  /** The step in flight, or waiting to be retried, is part of a chapter in progress: a pause at the end of the chapter does not cut its wait. */
  private inChapter = false;
  private interrupted = false;
  /** Another run is recorded as the owner of the book: this one saves nothing more and ends. */
  private leaseLost = false;
  private readonly queue: InterventionInput[] = [];
  private readonly cache = new SnapshotCache();
  /** The entries of the outline the run has read, by path and hash: a file is read again only when it changed. */
  private readonly outlineCache = new OutlineCache();
  private readonly store: BookStore;
  private readonly now: () => Date;
  /** The records of the AI calls of this run, when the host keeps them; stopped by the first store failure. */
  private readonly calls: RunCalls | null;
  /** Steps this run saved, and chapters it closed: what the limits of the run count. A step that failed or was abandoned is not one. */
  private stepsThisRun = 0;
  /** An editorial step saved its work and no publication has taken it since: what the end of the run publishes (`afterRun`). */
  private editorialUnpublished = false;
  /** An editorial step ran in this run: the memory of the book is brought up to date when the run ends. */
  private editorialRan = false;
  private chaptersThisRun = 0;
  /** The limits of this run, as `StartOptions.limits` gave them. They are not saved. */
  private limits: AutopilotRunLimits = {};
  /** The chapter the step saved last closed, until another step is saved: a pause at the end of the chapter asked right then says which. */
  private closedChapter: number | null = null;
  /** Why the run ended, when a client can say it in its language (`run-ended`'s `code`). */
  private endCode: AutopilotMessageCode | undefined;
  private readonly defaultPublish: AutopilotPublishMode | undefined;
  private current: AutopilotActivity | null = null;
  /** Output limit multiplier per kind of step, raised after a reply cut while the model only reasoned; kept for the run, never saved. */
  private readonly outputBoosts = new Map<string, number>();
  /** The wait between two tries of a failed step, ended early by a pause. */
  private waiting: AbortController | null = null;
  /** While the run waits to try a failed step again: when, and which retry. Told in the summary, never saved. */
  private retry: AutopilotRetryInfo | null = null;
  /** The state the wait in progress was told with: what «Retry now» tells again, without the wait. */
  private waitState: AutopilotState | null = null;
  /** The language of the book as the last step read it: the run's own words are said in it. */
  private language = "";
  /** The options of the newest state the run has seen (by `version`): what the author changed while a step ran or failed, or while the run waits. */
  private freshOptions: { version: number; options: AutopilotOptions } | null = null;
  /** The last heartbeat the run saved: the summaries it tells say it when it is newer than the one of the state they are made from. */
  private savedHeartbeatAt: string | null = null;
  /** The run already said that the money budget cannot apply to a model without a price. */
  private budgetWarned = false;
  /** What the planner reported during this run, so that each finding is said once however many steps it takes. */
  private readonly reported = new Set<string>();
  private readonly persistHeartbeatMs: number;
  private heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatInFlight: Promise<void> | null = null;
  /** The run is writing the state itself (a step, a failure): no heartbeat is started, and none is left in flight. */
  private holds = 0;
  /** A reply of the step being saved now: a heartbeat waits for it, and it waits for a heartbeat on its way (they never overlap). */
  private checkpointWrite: Promise<unknown> | null = null;
  /** The store as the journal of a step writes through it: its saves never overlap a heartbeat (`checkpointWrite`). */
  private readonly checkpointStore: BookStore;
  /** The run is closing or over: no more heartbeats. */
  private closed = false;
  /** The state as the run last read or wrote it: what the author's changes are measured against. */
  private known: AutopilotState | null = null;
  /** How many chapters had a change waiting for the author before the last step (`summary.frozenChanges`); `null` until the run looked. */
  private frozenWaitingCount: number | null = null;
  /**
   * The run started on a state that another process left running (a crash, a page that was closed, a server that stopped without pausing it): the
   * first step it executes may ask again a call whose reply was on its way and was lost. Those calls are said to have perhaps been billed twice.
   */
  private resumedFromInterruption = false;
  /** The first execution of a step in this run is over: no later call is one that the interrupted process may have made. */
  private firstExecutionDone = false;
  /**
   * The replies saved by earlier runs (`autopilot/checkpoints/<step>/`), by folder, as the run found them when it started: the first step this run saves
   * removes those of the other steps and counts what they cost (their step did not come back first, so their prompts changed or will be asked anew).
   */
  private leftovers: Map<string, StoredReplyCheckpoint[]> | null = null;
  /** What the run saved last (`summary.checkpoint`): a reply of the step in progress, or a whole step. */
  private lastSave: AutopilotCheckpointInfo | null = null;
  /** The revision the store gave the last step commit (a local commit id, a git sha), when it gives one. */
  private lastRevision: string | undefined;

  constructor(private readonly config: AutopilotRunConfig) {
    this.now = config.now ?? (() => new Date());
    this.store = transientStore(config.store);
    this.checkpointStore = {
      list: () => this.store.list(),
      read: (path) => this.store.read(path),
      ...(this.store.readMany ? { readMany: (paths: string[]) => this.store.readMany!(paths) } : {}),
      commit: async (changes, message) => {
        while (this.heartbeatInFlight) await this.heartbeatInFlight;
        const writing = this.store.commit(changes, message);
        const settled = writing.then(() => undefined, () => undefined);
        this.checkpointWrite = settled;
        try {
          return await writing;
        } finally {
          if (this.checkpointWrite === settled) this.checkpointWrite = null;
        }
      },
    };
    this.defaultPublish = hostDefaultPublish(config.host, config.defaultPublish);
    this.persistHeartbeatMs = typeof config.persistHeartbeatMs === "number" && Number.isFinite(config.persistHeartbeatMs) ? config.persistHeartbeatMs : DEFAULT_PERSIST_HEARTBEAT_MS;
    this.calls = config.calls
      ? new RunCalls({
          store: config.calls,
          bookId: config.bookId,
          accountScope: config.callsAccountScope ?? null,
          host: config.host,
          budgetBytes: config.callsBudgetBytes,
          secrets: () => config.callsSecrets?.() ?? [],
          now: this.now,
          onFailure: (error) => this.emit({ type: "insight", tone: "warning", code: "callsStoreFailed", title: callsStoreFailedTitle(isItalian(this.language), error), detail: describeError(error) }),
        })
      : null;
  }

  get activity(): AutopilotActivity | null {
    return this.current;
  }

  /** Stop now: the AI request in flight is abandoned (the provider may still bill it). */
  stop(): void {
    this.shutdown = false;
    this.stopRequested = true;
    this.controller.abort(abortError("Paused by the author."));
  }

  /**
   * Stop now because the server that runs the book is stopping (Ctrl+C, a service stop): as `stop`, and the paused state says so
   * (`stoppedBy: "server-shutdown"`), so that the server can resume it when it starts again. A pause the author asked for before (a stop, or
   * one that waits for the end of the step or of the chapter) stays the author's: the run ends as paused by the author.
   */
  stopForShutdown(): void {
    if (!this.stopRequested && !this.chapterStopRequested && !this.controller.signal.aborted) this.shutdown = true;
    this.stopRequested = true;
    this.controller.abort(abortError("Paused because the server is stopping."));
  }

  /**
   * Pause at the first safe moment: the AI calls in flight are let to answer and their replies are saved, no other call starts, and the step is left as a stop leaves it (it is done again,
   * with the saved replies given back, by the run that goes on). A wait before a retry ends at once.
   */
  stopAfterCall(): void {
    this.shutdown = false;
    this.stopRequested = true;
    this.callBoundary = true;
    this.waiting?.abort();
  }

  /** Finish and save the current step, then pause. A wait before a retry ends at once. */
  stopAfterStep(): void {
    this.shutdown = false;
    this.stopRequested = true;
    this.waiting?.abort();
  }

  /**
   * Finish and save the current step and go on to the end of the chapter in progress (its closing and its publishing included),
   * then pause. With no chapter in progress (the concept, the plan, the first step of a chapter that has not started, the final
   * judgement) it is `stopAfterStep`, and so is a wait before a retry of such a step (after the final judgement the book is complete,
   * and the run says so); the wait before the retry of a step of the chapter goes on, because the chapter still has to be finished.
   */
  stopAfterChapter(): void {
    this.shutdown = false;
    this.chapterStopRequested = true;
    if (!this.inChapter) this.waiting?.abort();
  }

  /**
   * Take back a pause that is waiting (`stopAfterStep`, `stopAfterChapter`): `true` when there was one. A `stop` that already
   * happened cannot be undone, nor can a pause of a run that is closing.
   */
  cancelPause(): boolean {
    if (this.closed || this.controller.signal.aborted) return false;
    const waiting = this.stopRequested || this.chapterStopRequested;
    this.stopRequested = false;
    this.chapterStopRequested = false;
    this.callBoundary = false;
    return waiting;
  }

  /**
   * «Retry now»: end the wait before the next attempt of a failed step, so that the attempt starts
   * at once. `true` when the run was waiting, `false` (and nothing happens) otherwise. It uses up nothing more, and gives nothing back: the retry
   * the wait belonged to stays counted. Told with a `retrySkipped` insight (with the `waitMs` that was left) and, at once, a
   * `state` event without `retry`. It is not a pause: one asked for before or after it works as always.
   */
  retryNow(): boolean {
    const { waiting, retry, waitState } = this;
    if (!waiting || !retry || !waitState || waiting.signal.aborted || this.closed) return false;
    const left = Math.max(0, Date.parse(retry.at) - this.now().getTime());
    this.retry = null;
    waiting.abort(WAIT_SKIPPED);
    this.emit({ type: "insight", tone: "info", code: "retrySkipped", title: retrySkippedTitle(isItalian(this.language), left), waitMs: left });
    this.emit({ type: "state", state: this.summarize(waitState) });
    return true;
  }

  /**
   * The author saved the options while the run goes on (`AutopilotSession.updateOptions` says it with the state it saved): what the run decides
   * from now on reads them.
   */
  optionsChanged(state: AutopilotState): void {
    this.noteOptions(state);
  }

  /** Remember the options of a state the run read or wrote, when it is the newest it has seen. */
  private noteOptions(state: AutopilotState | null | undefined): void {
    if (!state || (this.freshOptions && this.freshOptions.version > state.version)) return;
    this.freshOptions = { version: state.version, options: state.options };
  }

  /** The options as the newest state the run has seen says them: the author may have changed them while the step ran, failed, or waited. */
  private latestOptions(state: AutopilotState): AutopilotOptions {
    return this.freshOptions && this.freshOptions.version >= state.version ? this.freshOptions.options : state.options;
  }

  /** The pause that waits for the run to reach it; `null` when none does (a stop that happened is not waiting). */
  get pausePending(): AutopilotPausePending | null {
    if (this.closed || this.controller.signal.aborted) return null;
    if (this.stopRequested) return "after-step";
    return this.chapterStopRequested ? "after-chapter" : null;
  }

  /** The limit of chapters of this run: the stricter of the one the run was started with and the saved option `chaptersPerRun` (0 = none). */
  private chaptersLimit(chaptersPerRun: number): number {
    const limits = [this.limits.chapters ?? 0, chaptersPerRun].filter((limit) => limit > 0);
    return limits.length ? Math.min(...limits) : 0;
  }

  /**
   * What the run knows that the state file does not: the pause that waits, the limits of the run with how far it got, and the retry it is
   * waiting for (only while it is). A run that is over has none of them.
   */
  runtime(): { pausePending: AutopilotPausePending | null; limits: AutopilotLimitsSummary | null; retry?: AutopilotRetryInfo; frozenChanges?: number; checkpoint?: AutopilotCheckpointInfo } {
    // What the run found of the changes is a fact of the book, not of the run: it is said after the run too.
    const frozen = this.frozenWaitingCount === null ? {} : { frozenChanges: this.frozenWaitingCount };
    // What the run saved last is said after it too, until the session forgets the run: a host compares it with what it published.
    const saved = this.lastSave ? { checkpoint: this.lastSave } : {};
    if (this.closed) return { pausePending: null, limits: null, ...frozen, ...saved };
    const steps = this.limits.steps ?? 0;
    const chapters = this.chaptersLimit(this.known?.options.chaptersPerRun ?? 0);
    return {
      pausePending: this.pausePending,
      limits: steps || chapters ? { ...(steps ? { steps } : {}), ...(chapters ? { chapters } : {}), stepsDone: this.stepsThisRun, chaptersDone: this.chaptersThisRun } : null,
      ...(this.retry ? { retry: this.retry } : {}),
      ...frozen,
      ...saved,
    };
  }

  /** How many chapters had a change waiting for the author before the last step; `null` until the run looked. */
  get frozenWaiting(): number | null {
    return this.frozenWaitingCount;
  }

  /** The summary of a state as this run says it: with the pause that waits, its limits, where the book is published, and the newest heartbeat it saved. */
  private summarize(state: AutopilotState): AutopilotStateSummary {
    const summary = summarizeAutopilotState(state, { ...this.runtime(), defaultPublish: this.defaultPublish, activity: this.current });
    const beat = this.savedHeartbeatAt;
    if (!beat || summary.runner?.runId !== this.runId || !(Date.parse(beat) > Date.parse(summary.runner.heartbeatAt))) return summary;
    return { ...summary, runner: { ...summary.runner, heartbeatAt: beat } };
  }

  /** Queue an intervention in memory (a session saves it at once instead); with `interrupt` the running step is abandoned and repeated with it. */
  intervene(input: InterventionInput): void {
    if (!input.text.trim()) throw new Error("The intervention is empty.");
    if (input.scope !== "next_step") normalizeRuleText(input.text);
    this.queue.push(input);
    if (input.interrupt) this.interrupt();
  }

  /** Abandon the step in flight: it is repeated on the latest saved state, which already holds the intervention (or the cancellation) that asked for it. */
  interrupt(reason = "Interrupted by an author intervention."): void {
    if (!this.stepController) return;
    this.interrupted = true;
    this.stepController.abort(abortError(reason));
  }

  /** Whether the step in flight carries out this editorial run (the first of `state.editorial.runs`): what a cancellation of the run stops. */
  worksOnEditorialRun(runId: string): boolean {
    return this.current?.task === "editorial" && this.known?.editorial?.runs[0] === runId;
  }

  /** A call learned something about a model: said as an event for a host to persist, and as an insight for the author (the words of the provider, and the two ways out). */
  private learned(activityId: string, learning: AiModelLearning, italian: boolean): void {
    if (learning.kind === "prompt-caching") {
      this.emit({
        type: "prompt-caching-learned",
        activityId,
        integrationId: learning.integrationId,
        integrationName: learning.integrationName,
        model: learning.model,
        learned: learning.learned,
        ...(learning.inputTokens !== undefined ? { inputTokens: learning.inputTokens } : {}),
        ...(learning.cachedInputTokens !== undefined ? { cachedInputTokens: learning.cachedInputTokens } : {}),
        ...(learning.hint ? { hint: learning.hint } : {}),
        ...(learning.body ? { body: learning.body } : {}),
      });
      return;
    }
    if (learning.kind === "context-tier") {
      this.emit({ type: "context-tier-learned", activityId, integrationId: learning.integrationId, integrationName: learning.integrationName, model: learning.model, step: learning.step, tier: learning.tier, reduced: learning.reduced });
      return;
    }
    const responses = suggestsResponsesApi(learning.body);
    this.emit({ type: "model-learned", activityId, learned: learning.kind, integrationId: learning.integrationId, integrationName: learning.integrationName, model: learning.model, off: learning.off, body: learning.body, responses });
    this.emit({ type: "insight", activityId, tone: "warning", code: "modelLearned", model: learning.model, ...modelLearnedNotice(learning, responses, italian) });
  }

  private emit(event: AutopilotEventBody): void {
    try {
      this.config.emit(event);
    } catch {
      // Listeners must never break the run.
    }
  }

  private async stepContext(snapshot: BookSnapshot, state: AutopilotState): Promise<StepContext> {
    const language = languageCode(snapshot.book.language);
    this.language = language;
    const outline = OutlineReader.of(this.store, snapshot, this.outlineCache);
    const [director, panel, wildcardPanel, design, evaluationStyle, lastChapter, decisions, themesFile] = await Promise.all([
      loadDirectorProfile(this.store, language),
      loadReaderPanel(this.store, snapshot),
      loadTeamPanel(this.store, snapshot, { account: recordedTeamProfiles(state.options.teamAccount) }),
      readBody(this.store, STORY_DESIGN_FILE, 20000),
      loadEvaluationStyle(this.store),
      // The chapters of the book are the outline's: the last entry's number (read from the index, without reading an entry).
      outline.last,
      loadDecisions(this.store),
      this.store.read(BIBLE_THEMES_FILE),
    ]);
    const readers = activeReaders(panel, director, state.options.maxReaders).map((reader) => ({ slug: reader.slug, name: reader.name }));
    return {
      decisions,
      bibleAudience: requireBibleThemes(themesFile?.content, language).audience,
      planner: {
        snapshot,
        director,
        readers,
        wildcards: wildcardPanel.filter((profile) => !teamProfileUnavailability(profile, "review")).map((profile) => ({ id: profile.id, slug: profile.slug, name: profile.name })),
        language,
        storyDesignThin: isThinDocument(design),
        report: (note) => this.announce(note),
        outline: { lastChapter },
      },
      director,
      panel,
      wildcardPanel,
      evaluationStyle,
      outline,
    };
  }

  private announce(note: PlanNote): void {
    if (this.reported.has(note.key)) return;
    this.reported.add(note.key);
    this.emit({ type: "insight", tone: note.tone, title: note.title, ...(note.detail ? { detail: note.detail } : {}), ...(note.code ? { code: note.code } : {}), ...(note.chapterNumber !== undefined ? { chapterNumber: note.chapterNumber } : {}), ...(note.figures ? { figures: note.figures } : {}) });
  }

  /**
   * Waits before a retry, and says how the wait ended (`RetryWaitOutcome`): `stopped` when a pause ended it (or came before it; a pause at the end
   * of the chapter does not, for a step of the chapter), `skipped` for «Retry now».
   * While it waits the summary says when the next attempt is (`retry`, with a `state` event), and it says so no more once the wait is over.
   */
  private async waitBeforeRetry(milliseconds: number, state: AutopilotState, retry: Omit<AutopilotRetryInfo, "at">): Promise<RetryWaitOutcome> {
    if (this.stopRequested || this.controller.signal.aborted || (this.chapterStopRequested && !this.inChapter)) return "stopped";
    const waiting = new AbortController();
    const onStop = () => waiting.abort();
    this.controller.signal.addEventListener("abort", onStop, { once: true });
    this.waiting = waiting;
    this.waitState = state;
    this.retry = { at: new Date(this.now().getTime() + Math.max(0, milliseconds)).toISOString(), attempt: retry.attempt, retries: retry.retries };
    this.emit({ type: "state", state: this.summarize(state) });
    try {
      await sleep(milliseconds, waiting.signal);
    } catch {
      // Ended early: the reason says by what.
    } finally {
      this.waiting = null;
      this.retry = null;
      this.waitState = null;
      this.controller.signal.removeEventListener("abort", onStop);
    }
    // What ended the wait in the same moment as its time is what counts (a «Retry now» told already, a pause asked).
    if (!waiting.signal.aborted) return "elapsed";
    const reason: unknown = waiting.signal.reason;
    return reason === WAIT_SKIPPED ? "skipped" : "stopped";
  }

  private drainQueue(state: AutopilotState, during: string): AutopilotState {
    let next = state;
    while (this.queue.length) next = applyIntervention(next, this.queue.shift()!, this.now(), during);
    return next;
  }

  /** The next heartbeat is due after `persistHeartbeatMs` without a write of the state file: every write of the run starts the wait again. */
  private armHeartbeat(): void {
    this.disarmHeartbeat();
    if (!(this.persistHeartbeatMs > 0) || this.closed || this.leaseLost || this.holds > 0) return;
    const timer = setTimeout(() => {
      this.heartbeatTimer = null;
      const beat: Promise<void> = this.persistHeartbeat().finally(() => {
        if (this.heartbeatInFlight === beat) this.heartbeatInFlight = null;
        this.armHeartbeat();
      });
      this.heartbeatInFlight = beat;
    }, this.persistHeartbeatMs);
    (timer as { unref?: () => void }).unref?.();
    this.heartbeatTimer = timer;
  }

  private disarmHeartbeat(): void {
    if (this.heartbeatTimer) clearTimeout(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  /** The run is about to write the state itself: no heartbeat starts, and one that is being written is waited for. */
  private async holdHeartbeat(): Promise<void> {
    this.holds += 1;
    this.disarmHeartbeat();
    await this.heartbeatInFlight;
  }

  private releaseHeartbeat(): void {
    this.holds = Math.max(0, this.holds - 1);
    this.armHeartbeat();
  }

  /**
   * Save a fresh `runner.heartbeatAt` while a long step runs, so that another host does not take the run for dead. It is a
   * compare-and-swap write of the file as it is now (nothing the author saved is lost) that never touches the step: a
   * conflict or a failing store is ignored until the next heartbeat; another runner's id in the file is the lease lost.
   */
  private async persistHeartbeat(): Promise<void> {
    try {
      const stored = await readStoredAutopilot(this.store);
      if (this.holds > 0 || this.closed || this.leaseLost || stored.corrupt || !stored.state) return;
      if (this.lostLease(stored)) {
        this.loseLease();
        this.stepController?.abort(abortError(TAKEN_OVER));
        this.waiting?.abort();
        return;
      }
      // What the author changed elsewhere (another tab, the server's own routes) reaches a run that waits.
      this.noteOptions(stored.state);
      // Nobody owns the book (somebody paused it): the run's own end is still recorded, but a heartbeat must not bring the lease back.
      if (!stored.state.runner) return;
      const at = this.now();
      const next = stampState({ ...stored.state, runner: { ...stored.state.runner, heartbeatAt: at.toISOString() } }, at);
      // A reply being saved is never overlapped by a heartbeat: it waits for it.
      while (this.checkpointWrite) await this.checkpointWrite;
      if (this.holds > 0 || this.closed || this.leaseLost) return;
      await this.store.commit([stateChange(next, stored.stateHash)], "Autopilot: heartbeat");
      this.savedHeartbeatAt = next.runner?.heartbeatAt ?? null;
      this.noteOptions(next);
    } catch {
      // A conflict, or a store that cannot be written right now: the next heartbeat tries again and the run goes on.
    }
  }

  /** The chapters of the book now: the last chapter entry of the outline (`bookChapters`). */
  private async outlineChapters(): Promise<number> {
    const snapshot = await loadBookSnapshot(this.store, this.cache);
    return snapshot.outline?.chapters.at(-1)?.number ?? 0;
  }

  async execute(start: StartOptions & { afterRestart?: boolean } = {}): Promise<AutopilotState> {
    const { store } = this;
    this.limits = normalizeRunLimits(start.limits) ?? {};
    // Editorial runs that are not ones, or that the book does not have, are the author's request refused, before anything is read or written.
    let editorialStart: ReturnType<typeof readEditorialStart> | undefined;
    try {
      editorialStart = start.editorial === undefined ? undefined : readEditorialStart(start.editorial);
    } catch (error) {
      throw new AutopilotStartError("invalid_request", error instanceof Error ? error.message : String(error));
    }
    const queue: AutopilotEditorialUnit[] = [];
    for (const runId of editorialStart?.runs ?? []) {
      if (!(await store.read(runStatePath(runId)))) throw new AutopilotStartError("invalid_request", `There is no editorial run ${runId} in the book.`);
      const read = await readEditorialRunFromStore(store, runId).catch(() => null);
      if (read?.state.config.scope) queue.push(editorialUnitOfScope(runId, read.state.config.scope, read.state.config.preset));
    }
    const stored = await readStoredAutopilot(store);
    assertStoredStateReadable(stored);
    // A state that another process left with its runner (a crash, a page closed, a server that stopped without pausing it, a runner taken over): the first
    // step of this run may ask again a call whose reply was on its way and was lost, and says so. A run that ended cleanly leaves no runner.
    this.resumedFromInterruption = Boolean(stored.state?.runner);
    const { brief, changes: briefChanges } = await readBrief(store, stored.state);
    let state = stored.state ?? createAutopilotState(this.now(), brief, start.options);
    const startedAt = this.now().toISOString();
    // A run that starts is nobody's pause any more: what the server said of its stop goes, and so does the limit that stopped it (one still reached stops it
    // again, before its first step); a campaign held for the author goes on, and the rounds of a review it allows are counted again from here.
    let acknowledged = start.acknowledgePlanningGate
      ? acknowledgePlanningGate(state, start.acknowledgePlanningGate, startedAt)
      : state;
    if (acknowledged.plan?.approved) {
      acknowledged = structuredClone(acknowledged);
      reconcilePlanningGates(acknowledged, startedAt);
    }
    const continued = start.continueQualityReview
      ? continueQualityReview(acknowledged, start.continueQualityReview, startedAt)
      : acknowledged;
    const { limitReached: _limit, ...fresh } = resumeCampaign(withoutStopCause(continued), startedAt);
    const startOptions = normalizeOptions(start.options ?? {}, state.options);
    const reviewDirectorMinimum = fresh.campaign?.reason === "review-target"
      ? fresh.campaign.review?.targetScore ?? startOptions.review?.targetScore
      : startOptions.review?.targetScore;
    startOptions.review = withDefaultReviewQuality(startOptions.review, { readers: startOptions.readers, directorMinimum: reviewDirectorMinimum });
    if (this.config.testingPlanning?.neutralizeQuality) {
      const { quality: _quality, ...review } = startOptions.review ?? {};
      startOptions.review = Object.keys(review).length ? review : undefined;
    }
    let next: AutopilotState = {
      ...fresh,
      brief,
      options: startOptions,
      // A normal Resume never acknowledges a planning gate. Only `acknowledgePlanningGate` carries the exact human decision.
      plan: continued.plan,
      status: "running",
      message: null,
      lastError: null,
      runner: { host: this.config.host, label: this.config.hostLabel, ...(this.config.hostId ? { hostId: this.config.hostId } : {}), runId: this.runId, startedAt, heartbeatAt: startedAt },
    };
    const outlineChapters = await this.outlineChapters();
    const startChanges: BookFileChange[] = [];
    // The editorial runs: asked now, they are the run; left by a start that was cut short, they are finished by this start; a start after they are over takes
    // their record away.
    if (editorialStart) next = { ...next, editorial: { runs: editorialStart.runs, done: [], purpose: editorialStart.purpose, startedAt, cursor: 0, ...(queue.length ? { queue } : {}), ...(editorialStart.selection ? { selection: editorialStart.selection } : {}) } };
    else if (next.editorial && !next.editorial.runs.length && !environmentSelectionPending(next.editorial.selection)) {
      next = structuredClone(next);
      delete next.editorial;
    } else if (next.editorial?.selection?.hold) {
      // The pilot stopped before a stage (its plan says stop here, or asks before each stage): resuming it is the confirmation, and it goes on.
      next = { ...next, editorial: { ...next.editorial, selection: liftEnvironmentHold(next.editorial.selection) } };
    }
    // A book with no description, nothing written by the autopilot and no approved plan (§9.1, A09): the room proposes the overview of the work first (an
    // editorial run), never written over the author's files. The author chooses it in the Studio; when the author delegated the first steps, the Director
    // chooses, and the planning goes on from the description it applied.
    if (!next.editorial && !brief.idea.trim() && !chaptersWrittenByAutopilot(next).length && !next.plan?.approved) {
      const waiting = await proposedDescriptionRun(store);
      if (waiting) {
        // The description proposed before still waits for the author's choice: nothing is asked again, the run stops at once and says where it is.
        next = { ...next, editorial: { runs: [], done: [{ runId: waiting.runId, status: waiting.status, at: startedAt }], purpose: "overview", startedAt, cursor: 0 } };
      } else {
        const language = await loadBookSnapshot(store, this.cache).then((snapshot) => languageCode(snapshot.book.language), () => this.language);
        const request = overviewRequest(brief, language, next);
        const prepared = await prepareEditorialRun(store, this.now(), request, { createdBy: "autopilot" });
        if (!prepared.state) throw new AutopilotStartError("no_description", prepared.problems.join("; "));
        startChanges.push(...prepared.changes);
        const delegated = request.apply === "delegate" || request.apply === "replace";
        next = { ...next, editorial: { runs: [prepared.state.config.runId], done: [], purpose: "overview", startedAt, cursor: 0, ...(delegated ? { continuePlanning: true as const } : {}) } };
      }
    }
    state = extendPlanIfNeeded(next, outlineChapters);
    state = stampState(this.drainQueue(state, "start"), this.now());
    await store.commit([...briefChanges, ...startChanges, stateChange(state, stored.stateHash)], "Autopilot: started");
    this.known = state;
    // The replies earlier runs saved for steps that were not saved: the step that comes back takes its own, the first step this run saves removes the others.
    const leftovers = await listReplyCheckpoints(store, AUTOPILOT_CHECKPOINTS_DIRECTORY, { deep: true }).catch((): StoredReplyCheckpoint[] => []);
    if (leftovers.length) {
      this.leftovers = new Map();
      for (const entry of leftovers) {
        const folder = entry.path.slice(0, entry.path.lastIndexOf("/"));
        this.leftovers.set(folder, [...(this.leftovers.get(folder) ?? []), entry]);
      }
    }
    this.emit({ type: "run-started", runId: this.runId, host: this.config.host });
    this.emit({ type: "state", state: this.summarize(state) });
    if (start.afterRestart) {
      // Said in the language of the book, which no step has read yet: a book that cannot be read now is told in English (the step will say why).
      this.language = await loadBookSnapshot(store, this.cache).then((snapshot) => languageCode(snapshot.book.language), () => this.language);
      this.emit({ type: "insight", tone: "info", code: "resumedAfterRestart", title: resumedAfterRestartTitle(isItalian(this.language)) });
    }
    this.armHeartbeat();
    try {
      return await this.runSteps(state);
    } catch (error) {
      // Nothing more can be saved (for example the state file became unreadable): the listeners still learn that the run is over.
      this.emit({ type: "run-ended", runId: this.runId, status: "error", message: describeError(error) });
      throw error;
    } finally {
      this.closed = true;
      this.disarmHeartbeat();
    }
  }

  /** The steps of the run, until it completes, pauses, fails, or another runner takes the book. */
  private async runSteps(initial: AutopilotState): Promise<AutopilotState> {
    const { store } = this;
    let state = initial;
    /** The attempt of the step that is running (a retry of a step that failed), and the step that failed last. */
    let stepCount = 0;
    let stepFailedKey: string | null = null;
    let conflictRetries = 0;
    /** Retries used since the last success: provider failures (up to three) and everything else (one). */
    let transientRetries = 0;
    let otherRetries = 0;
    /** What the previous failure said: the same words again from a failure that does not depend on the moment mean it will not pass. */
    let lastFailure = "";
    /** The chapters of the book as the outline has them, from the last step that read it. */
    let bookLength = 0;
    let lastSuccessKey = "";
    let successRepeats = 0;
    /** Reason the previous attempt of a step was rejected, told to the same request of the retry. */
    let retry: { key: string; label: string; note: string } | null = null;
    for (let steps = 0; ; steps += 1) {
      // A heartbeat that found another runner's id may have done so between two steps: nothing more is written.
      if (this.leaseLost) break;
      if (this.stopRequested) {
        state = await this.finish(state, "paused", null);
        break;
      }
      if (steps > runStepCeiling(state, bookLength)) {
        state = await this.finish({ ...state, lastError: { message: "Too many steps in one run.", at: this.now().toISOString(), errorKind: "limit" } }, "error", "Too many steps in one run.");
        break;
      }
      let task: TaskDescriptor | null = null;
      // What the book memory spent after the step before is counted with this one: its calls are the run's like any other.
      const spend = this.takeMemorySpend();
      let lastLabel: string | undefined;
      /** The replies of this execution of the step, saved as each completes (D13); opened once the step is known. */
      let journal: CheckpointJournal | null = null;
      /** The calls of this execution that may have been billed twice, and the calls on their way (by request id), for a stop. */
      const uncertain: Array<{ requestId: string; label: string }> = [];
      const inFlight = new Map<string, string>();
      const stepController = new AbortController();
      this.stepController = stepController;
      const onRunAbort = () => stepController.abort(this.controller.signal.reason);
      this.controller.signal.addEventListener("abort", onRunAbort, { once: true });
      // A stop that already happened is never heard by a listener added afterwards: pass it on, or the step would run and be billed.
      if (this.controller.signal.aborted) onRunAbort();
      try {
        const latest = await readStoredAutopilot(store);
        assertStoredStateReadable(latest);
        if (this.lostLease(latest)) {
          this.loseLease();
          break;
        }
        if (latest.state) {
          state = { ...latest.state, status: "running", runner: state.runner };
          this.known = latest.state;
          this.noteOptions(latest.state);
        }
        await this.config.hooks?.beforeStep?.(stepController.signal);
        const snapshot = await loadBookSnapshot(store, this.cache);
        const context = await this.stepContext(snapshot, state);
        // An outline the author made longer than the plan extends it, as the author's chapters always did.
        bookLength = bookChapters(context.planner.outline);
        state = extendPlanIfNeeded(state, bookLength);
        state = advanceState(state, context.planner);
        state = extendPlanIfNeeded(state, bookLength);
        reconcilePlanningGates(state, this.now().toISOString());
        // Before a chapter is started: an entry of the outline the author changed or deleted since the plan followed it.
        const outlineStatus = await outlinePlanStatus(context.outline, state, context.planner.language);
        for (const note of outlineStatus.notes) this.announce(note);
        context.planner.outline = { lastChapter: context.planner.outline?.lastChapter ?? 0, changed: outlineStatus.changed };
        // The author changed a frozen chapter, or the outline of a written one: asked, reviewed or said, as `frozenEdits` says, before the step.
        const at = this.now().toISOString();
        const settled = settleFrozenChanges(state, { snapshot, outlineWritten: outlineStatus.written, language: context.planner.language, now: at });
        for (const note of settled.notes) this.announce(note);
        this.frozenWaitingCount = settled.waiting;
        // A review of the book leaves the author's chapters to the author: it learns which they are now.
        context.planner.frozen = { outlineWritten: outlineStatus.written, now: at, ...(settled.state.campaign?.review || settled.state.campaign?.annotations ? authorHeldChapters(snapshot) : {}) };
        // A decision about a change may start now (the chapter goes back to review, before the plan). Advancing is idempotent: it is done
        // again only when there is something new for it.
        if (settled.state !== state || settled.state.pendingReviews?.some((entry) => !entry.started) || campaignGoesOn(settled.state)) state = advanceState(settled.state, context.planner);
        state = extendPlanIfNeeded(state, bookLength);
        reconcilePlanningGates(state, at);
        // The Synopsis the author consolidated in Design, entry by entry with the fingerprints of the plan, is the review its gate asks for (D15).
        await acknowledgeConsolidatedSynopsisGate(store, state, { at, outline: context.outline });
        if (this.config.testingPlanning?.enabled) {
          const requestId = state.review?.qualityReviewId ?? state.bookQualityReviewId;
          const request = (state.reviewRequests ?? []).find((entry) => entry.id === requestId && entry.status === "waiting-author");
          if (request) {
            state = continueQualityReview(state, {
              requestId: request.id,
              revision: request.revision,
              contentDigest: request.contentDigest,
              action: "override",
              note: "Deterministic test continuation.",
            }, at);
          }
        }
        if (this.config.testingPlanning?.enabled) {
          let planningGate = pendingPlanningGate(state);
          while (planningGate) {
            state = acknowledgePlanningGate(state, {
              gate: planningGate.kind,
              revision: planningGate.revision,
              contentDigest: planningGate.contentDigest,
            }, at);
            planningGate = pendingPlanningGate(state);
          }
        }
        let step = nextStep(state, context.planner);
        if (this.queue.length) {
          // Interventions recorded during the previous step steer the choice of this one.
          state = advanceState(this.drainQueue(state, step.kind === "task" ? step.task.title : step.message), context.planner);
          step = nextStep(state, context.planner);
        }
        if (step.kind === "stop" && step.code === "editorialReady" && overviewApplied(state.editorial)) {
          // The overview the author delegated was applied: the ordinary planning goes on from it in this run (§9.1).
          const continued = await this.continuePlanningAfterOverview(state);
          if (continued) {
            state = continued;
            continue;
          }
        }
        if (step.kind === "stop") {
          state = await this.finish(state, step.status, step.message, step.code);
          break;
        }
        const italian = isItalian(context.planner.language);
        // A pause at the end of the chapter asked when the next step is not part of a chapter that is in progress (the run is between two chapters, or in the plan): there is no chapter to finish, so the run pauses here, before spending anything.
        if (this.chapterStopRequested && !chapterInProgress(state, step.task)) {
          const closed = this.closedChapter;
          state = await this.finish(state, "paused", closed === null ? null : chapterPauseMessage(italian, closed), closed === null ? undefined : "chapterPause");
          break;
        }
        // The steps this run was limited to are done. The planner has had its say first, so a limit never takes the place of a reason to stop the book has (the plan waits for the author, the book is complete).
        if (this.limits.steps && this.stepsThisRun >= this.limits.steps) {
          state = await this.finish(state, "paused", stepLimitMessage(italian, this.limits.steps), "stepLimit");
          break;
        }
        // A profile the autopilot cannot read as it is written (a typo in director.md, a ghostwriter with broken YAML) is the author's to correct: nothing is spent, and no file is replaced by the defaults.
        const problems = await profileProblems({ store, snapshot, state, director: context.director, panel: context.panel, wildcardPanel: context.wildcardPanel, task: step.task, evaluationStyle: context.evaluationStyle });
        if (problems.length) {
          recordTaskParticipationProblems(state, step.task, problems, {
            store, snapshot, director: context.director, evaluationStyle: context.evaluationStyle,
            readers: context.panel, wildcards: context.wildcardPanel, at: this.now().toISOString(),
          });
          this.emit({ type: "insight", tone: "warning", code: "profileProblems", title: profileProblemsTitle(problems, context.planner.language), detail: problems.join("\n") });
          state = await this.finish(state, "waiting-author", profileProblemsMessage(problems, context.planner.language));
          break;
        }
        // The caps of the book: what it spent in all its runs (`stats`, never set back by a restart) against the caps of the options. The stop says the numbers.
        if (state.options.budgetLimit > 0 && state.stats.cost >= state.options.budgetLimit) {
          const limit: AutopilotLimitReached = { kind: "money", used: state.stats.cost, limit: state.options.budgetLimit, ...(state.stats.currency ? { currency: state.stats.currency } : {}), at: this.now().toISOString() };
          this.emit({ type: "insight", tone: "warning", code: "budgetReached", title: italian ? "Budget raggiunto: alza il limite per continuare." : "Budget reached: raise the limit to continue.", figures: { used: limit.used, limit: limit.limit, ...(limit.currency ? { currency: limit.currency } : {}) } });
          state = await this.finish({ ...state, limitReached: limit }, "paused", italian ? "Budget raggiunto: alza il limite per continuare." : "Budget reached: raise the limit to continue.", "budgetReached");
          break;
        }
        if ((state.options.budgetTokens ?? 0) > 0 && state.stats.inputTokens + state.stats.outputTokens >= (state.options.budgetTokens ?? 0)) {
          const limit: AutopilotLimitReached = { kind: "tokens", used: state.stats.inputTokens + state.stats.outputTokens, limit: state.options.budgetTokens ?? 0, at: this.now().toISOString() };
          this.emit({ type: "insight", tone: "warning", code: "tokenBudgetReached", title: italian ? "Budget di token raggiunto: alza il limite per continuare." : "Token budget reached: raise the limit to continue.", figures: { used: limit.used, limit: limit.limit } });
          state = await this.finish({ ...state, limitReached: limit }, "paused", italian ? "Budget di token raggiunto: alza il limite per continuare." : "Token budget reached: raise the limit to continue.", "tokenBudgetReached");
          break;
        }
        task = step.task;
        this.inChapter = chapterInProgress(state, task);
        const boostKey = step.task.kind;
        const key = taskKey(task);
        // A retry of a step is a new activity: its attempt counts from 1 and goes up while the same step fails again.
        const stepAttempt = stepFailedKey === key ? ++stepCount : (stepCount = 1);
        stepFailedKey = null;
        if (key === lastSuccessKey && successRepeats >= 2) throw new AutopilotNoProgressError(task.kind, key, successRepeats + 1);
        const correction = retry?.key === key ? retry : null;
        retry = null;
        const notes = task.acceptsNotes ? pendingNotes(state) : [];
        const startedAt = this.now();
        const activity: AutopilotActivity = {
          id: randomId("activity"),
          runId: this.runId,
          task: task.kind,
          phase: task.phase,
          title: task.title,
          reason: task.reason,
          next: task.next,
          chapterNumber: task.chapterNumber,
          sceneNumber: task.sceneNumber,
          reader: task.readerName ?? task.reader,
          status: "running",
          startedAt: startedAt.toISOString(),
          host: this.config.host,
          interventionIds: notes.map((note) => note.id),
        };
        this.current = activity;
        this.emit({ type: "task-started", activity });
        this.recordTask(activity, "running");
        // The replies this step saved when it was executed before (a crash, a pause, a save that failed, a provider that was down) are given back
        // instead of new calls; every new reply is saved as it completes, before any call that may depend on it.
        const scale = (this.config.retryDelayMs ?? BASE_RETRY_DELAY_MS) / BASE_RETRY_DELAY_MS;
        const stepJournal = await CheckpointJournal.open({
          store: this.checkpointStore,
          folder: checkpointFolder(AUTOPILOT_CHECKPOINTS_DIRECTORY, await checkpointScopeOf(key)),
          namespace: this.config.bookId,
          writer: this.runId,
          mayWrite: () => this.mayWriteCheckpoint(),
          retryDelayMs: Math.round(500 * scale),
          message: (replies) => `Autopilot: ${replies.length === 1 ? "reply" : `${replies.length} replies`} saved (${activity.title})`,
          onSaved: (saved) => this.noteReplySaved(saved, stepJournal),
        });
        journal = stepJournal;
        /** Calls this step left on their way when it was stopped before (a pause «now», an intervention): asked again, they may be billed twice. */
        const abandonedBefore = new Set(latest.activities.slice(-20).flatMap((entry) => (entry.abandoned ?? []).map((call) => call.requestId)));
        /** A call of this execution answered already: the calls that start after it were not on their way when an earlier process died. */
        let answered = false;
        const firstExecution = this.resumedFromInterruption && !this.firstExecutionDone;
        let callSeq = 0;
        const ai = async (request: Omit<AiRequest, "signal">): Promise<AiResponse> => {
          lastLabel = request.label;
          const user = correction?.label === request.label ? `${request.user}\n\n${currentRequest(correction.note)}` : request.user;
          const identity = await stepJournal.identify({ ...request, user });
          const saved = stepJournal.saved(identity);
          if (saved) {
            // The reply an earlier execution of this step saved for the same prompt: no call, nothing billed now (it is counted once, when the step is saved).
            const reused = replyOfCheckpoint(saved);
            if (!request.json && reused.text) (request.onText ?? ((text: string) => this.emit({ type: "task-progress", activityId: activity.id, characters: text.length, preview: tail(text, 700) })))(reused.text);
            return reused.json === undefined ? reused : { ...reused, json: unescapePromptDataDeep(reused.json) };
          }
          // What the calls before this one received is durable before a call that may depend on it; a reply that cannot be saved stops the step.
          try {
            await stepJournal.settle();
          } catch (error) {
            if (error && typeof error === "object") storeFailures.add(error);
            stepController.abort(error);
            throw error;
          }
          stepController.signal.throwIfAborted();
          // The first safe moment of a pause after the call: the calls in flight answer and are saved, and this one, and every other, is not made.
          if (this.callBoundary) {
            while (inFlight.size > 0 && !stepController.signal.aborted) await new Promise<void>((resolve) => setTimeout(resolve, 20));
            try {
              await stepJournal.settle();
            } catch (error) {
              if (error && typeof error === "object") storeFailures.add(error);
            }
            if (!this.controller.signal.aborted) this.controller.abort(abortError("Paused after the call in flight."));
            stepController.signal.throwIfAborted();
          }
          // A call made again after a process died before its reply was saved, or after a stop left it on its way: it may be billed twice.
          if ((firstExecution && !answered) || abandonedBefore.has(identity.requestId)) {
            uncertain.push({ requestId: identity.requestId, label: request.label });
            if (uncertain.length === 1) this.emit({ type: "insight", activityId: activity.id, tone: "warning", code: "possibleDuplicateBilling", title: italian ? "Una richiesta all'AI viene rifatta: la corsa si era fermata prima di salvarne la risposta, e il fornitore potrebbe addebitarla due volte." : "An AI request is made again: the run stopped before its reply was saved, and the provider may bill it twice." });
          }
          inFlight.set(identity.requestId, request.label);
          const callStarted = Date.now();
          const seq = ++callSeq;
          // What this call says of itself while it answers: its own text, its own pace, nothing of the call before it.
          let lastProgress = 0;
          let lastStructuredProgress: number | undefined;
          let lastJsonTail: number | undefined;
          let structuredTail = "";
          let structuredLength: number | undefined;
          const call = this.calls?.start({
            runId: this.runId,
            activityId: activity.id,
            seq,
            stepAttempt,
            task: activity.task,
            chapter: activity.chapterNumber ?? null,
            scene: activity.sceneNumber ?? null,
            label: request.label,
            capability: request.capability,
            system: request.system,
            user,
            structured: Boolean(request.json),
            tool: request.json?.name ?? null,
            toolSchemaHash: request.json ? schemaHashOf(request.json.parameters) : null,
            maxOutputTokens: request.maxOutputTokens ?? null,
            temperature: request.temperature ?? null,
            // The logical request of the call (D13): the record names it as the trace of the client and the saved reply do, also after a resume.
            requestId: identity.requestId,
            trace: { step: key },
          }) ?? null;
          if (call) this.emit({ type: "call-started", activityId: activity.id, callId: call.callId, seq: call.seq, label: request.label, capability: request.capability, structured: Boolean(request.json), systemBytes: call.systemBytes, userBytes: call.userBytes });
          const callId = { ...(call ? { callId: call.callId } : {}), callSeq: seq };
          const finishCall = (status: Exclude<AiCallStatus, "running">, outcome: { response?: AiResponse; error?: unknown } = {}): void => {
            if (!call) return;
            const info: CallEndInfo = call.end(status, outcome);
            this.emit({ type: "call-ended", activityId: activity.id, callId: info.callId, status: info.status, attempts: info.attempts, characters: info.characters, storedBytes: info.storedBytes, partial: info.partial, durationMs: info.durationMs, dropped: info.dropped });
          };
          const onText = (text: string) => {
            call?.onText(text);
            if (request.onText) {
              request.onText(text);
              return;
            }
            if (request.json) return;
            const at = Date.now();
            if (text.length > 0 && at - lastProgress < 350) return;
            lastProgress = at;
            this.emit({ type: "task-progress", activityId: activity.id, ...callId, characters: text.length, preview: tail(text, 700) });
          };
          // A structured reply streams its JSON: its tail is said as the text of a prose step is, at most about three times a second, and the
          // arguments themselves are never kept by the runner (the records keep them when the book keeps records). A shorter JSON (`""` too) is a new
          // attempt of the call: it is said at once, so that what a client shows starts again with it.
          const onStructuredText = request.json ? (text: string) => {
            call?.onText(text);
            request.onStructuredText?.(text);
            const restart = structuredLength !== undefined && text.length < structuredLength;
            structuredTail = tail(text, 700);
            structuredLength = text.length;
            const at = Date.now();
            if (!restart && lastJsonTail !== undefined && at - lastJsonTail < 350) return;
            lastJsonTail = at;
            this.emit({ type: "task-progress", activityId: activity.id, ...callId, kind: "json", characters: text.length, preview: structuredTail });
          } : undefined;
          // The client reports how much of a structured reply has arrived (up to four times a second), and one report a second is said, as numbers. Its
          // characters are the JSON's once the JSON streams (one count for the call, the one its tail says), the client's count before.
          const onProgress = request.json ? (progress: AiProgress) => {
            const at = this.now().getTime();
            if (lastStructuredProgress !== undefined && at - lastStructuredProgress < STRUCTURED_PROGRESS_INTERVAL_MS) return;
            lastStructuredProgress = at;
            this.emit({ type: "task-progress", activityId: activity.id, ...callId, bytes: progress.bytes, characters: structuredLength ?? progress.characters, preview: structuredTail });
          } : undefined;
          let response: AiResponse;
          const boost = this.outputBoosts.get(boostKey) ?? 1;
          /** The candidates of the route this call has asked: a retry of the same one is not another attempt (`AutopilotAttemptInfo`). */
          const askedCandidates = new Set<number>();
          try {
            response = await this.config.ai.complete({
              ...request,
              user,
              // The calls of one task of this book share the start of their prompt: a provider that takes a key for its cache is told which they are (the engine sends a hash of it).
              cacheKey: request.cacheKey ?? `${this.config.bookId}/${promptTaskOf(request.label)}`,
              signal: stepController.signal,
              onText,
              ...(onStructuredText ? { onStructuredText } : {}),
              ...(onProgress ? { onProgress: request.onProgress ?? onProgress } : {}),
              // Which candidate of the route the call asks now is said whether or not the book keeps records (`call-attempt`, which a client shows as it is sent).
              onAttempt: (attempt) => {
                request.onAttempt?.(attempt);
                call?.onAttempt(attempt);
                askedCandidates.add(attempt.index);
                const trying = attemptInfoOf(attempt, askedCandidates.size);
                if (trying) this.emit({ type: "call-attempt", activityId: activity.id, ...callId, ...trying });
              },
              // What a refusal teaches about a model is remembered by the session, and said: to a host that keeps settings (`model-learned`), and to the author, in words (the insight).
              ...(this.config.memory ? { memory: this.config.memory } : {}),
              onLearned: (learning) => this.learned(activity.id, learning, italian),
              ...(call ? { onAttemptEnd: call.onAttemptEnd } : {}),
              ...(boost > 1 ? { outputBoost: boost } : {}),
              // The logical request of the call (D13): the same id in the AI call records, the cost ledger and the saved reply, also after a resume.
              trace: { ...request.trace, requestId: identity.requestId, requestKey: identity.requestKey, runId: this.runId, step: key, origin: "autopilot" },
              // The run's listeners apply nothing before the call returns and take a restart: a reply cut while it streamed may be asked again of the same integration.
              ...(request.onText ? {} : { restartableStream: true }),
            });
          } catch (error) {
            // A call the stop abandoned stays named (the provider may still bill it); any other failure ends it.
            if (!stepController.signal.aborted) inFlight.delete(identity.requestId);
            if (error && typeof error === "object") clientFailures.add(error);
            finishCall(statusOf(error, stepController.signal.aborted), { error });
            // A failed attempt may still have been billed: count what the provider reported.
            if (error instanceof AiProviderError && (error.usage || error.cost !== undefined || error.model)) recordSpend(spend, error);
            // A model that spent its whole limit reasoning gets one more try with a larger one, and the same for the steps after it.
            if (error instanceof AiProviderError && error.truncated && error.reasoningOnly && !error.limitReached && boost < OUTPUT_BOOST) {
              this.outputBoosts.set(boostKey, OUTPUT_BOOST);
              boostedRetries.add(error);
            }
            throw error;
          }
          inFlight.delete(identity.requestId);
          answered = true;
          recordSpend(spend, response);
          if (response.costKnown === false && response.cost === undefined && state.options.budgetLimit > 0 && !this.budgetWarned) {
            this.budgetWarned = true;
            const model = response.model ?? "?";
            this.emit({ type: "insight", activityId: activity.id, tone: "warning", code: "budgetNotApplicable", title: italian ? `Il budget in denaro non è applicabile: il modello ${model} non ha prezzo.` : `The money budget does not apply: the model ${model} has no price.`, detail: italian ? "Imposta un budget in token: vale per ogni modello." : "Set a token budget instead: it works for every model." });
          }
          if (response.truncated) {
            const failure = new AiProviderError(`${[response.provider, response.model].filter(Boolean).join(" ") || "The model"}: the reply was cut by the output token limit. Nothing was applied.`, undefined, false, { truncated: true });
            clientFailures.add(failure);
            finishCall("failed", { response, error: failure });
            throw failure;
          }
          finishCall("ok", { response });
          // A reply that arrives after the step was stopped is a late reply: never saved, never used.
          stepController.signal.throwIfAborted();
          // The reply is saved as it completes (its own file, written after the ones before it): the next execution of the step takes it instead of a call.
          stepJournal.record({ type: AI_REPLY_CHECKPOINT_TYPE, version: AI_REPLY_CHECKPOINT_VERSION, requestId: identity.requestId, label: request.label, occurrence: identity.occurrence, promptHash: identity.promptHash, capability: request.capability, writer: this.runId, activityId: activity.id, at: this.now().toISOString(), ms: Date.now() - callStarted, response: checkpointResponseOf(response) });
          // The model repeats what it read, and what it read was escaped: the book gets the text as written.
          return response.json === undefined ? response : { ...response, json: unescapePromptDataDeep(response.json) };
        };
        const working = structuredClone(state);
        if (context.bibleAudience && working.brief.audience !== context.bibleAudience) {
          working.brief = { ...working.brief, audience: context.bibleAudience };
        }
        const taskContext: TaskContext = {
          bookId: this.config.bookId,
          store,
          state: working,
          snapshot,
          director: context.director,
          readerPanel: context.panel,
          language: context.planner.language,
          task,
          notes,
          now: this.now,
          signal: stepController.signal,
          rejectedBefore: Boolean(correction),
          ai,
          insight: (tone, title, detail, extra) => this.emit({
            type: "insight",
            activityId: activity.id,
            tone,
            title,
            ...(detail ? { detail } : {}),
            ...(extra?.code ? { code: extra.code } : {}),
            ...(extra?.chapterNumber !== undefined ? { chapterNumber: extra.chapterNumber } : {}),
            ...(extra?.ghostwriter ? { ghostwriter: extra.ghostwriter } : {}),
            ...(extra?.figures ? { figures: extra.figures } : {}),
          }),
          progressed: () => this.emit({ type: "state", state: this.summarize(working) }),
          evaluationStyle: context.evaluationStyle,
          outline: context.outline,
          decisions: context.decisions,
          bibleAudience: context.bibleAudience,
        };
        const result = await TASK_EXECUTORS[task.kind](taskContext);
        // A step that was stopped while it ran (a pause «now», a server that stops, an interrupting intervention, another runner) is never
        // committed, whatever its task made of the stop: what it produced after the stop is a late reply.
        stepController.signal.throwIfAborted();
        await recordTaskParticipation(working, task, {
          store,
          snapshot,
          director: context.director,
          evaluationStyle: context.evaluationStyle,
          readers: context.panel,
          wildcards: context.wildcardPanel,
          at: this.now().toISOString(),
        }, result.participation);
        // A locked decision of the author binds the step: a change that contradicts one is not committed (the step is repeated once with the reason).
        await guardLockedDecisions(this.store, context.decisions, result.changes);
        const finishedAt = this.now();
        const applied = new Set(notes.map((note) => note.id));
        // The director's question about the story is an open question of the book too (`bible/decisions.md`), and closed there when the author has answered.
        const questionChange = await syncDirectorQuestions(this.store, working, finishedAt);
        const changes = normalizeChanges(questionChange ? [...result.changes, questionChange] : result.changes);
        // The replies of the step are not needed once the step is saved: the commit removes them, and counts once what this execution did not pay itself
        // (the replies an earlier execution saved). The replies earlier runs left for steps that did not come back first go with the first step saved.
        const completion = await stepJournal.completion();
        const stale = this.leftovers ? [...this.leftovers].filter(([folder]) => folder !== stepJournal.folder).flatMap(([, entries]) => entries) : [];
        const earlier = joinSpend(spendOfReplies(completion.charge), spendOfReplies(stale.map((entry) => entry.entry)));
        const counted = joinSpend(spend, earlier);
        const reused = stepJournal.reusedCount;
        const done: AutopilotActivity = {
          ...activity,
          status: "succeeded",
          endedAt: finishedAt.toISOString(),
          ...(result.title?.trim() ? { title: result.title.trim().slice(0, 300) } : {}),
          summary: result.summary,
          changedPaths: changes.map((change) => change.path),
          model: counted.model,
          provider: counted.provider,
          usage: counted.usage,
          cost: counted.cost || undefined,
          ...(reused ? { replayed: reused } : {}),
          ...(uncertain.length ? { possibleDuplicates: [...uncertain] } : {}),
        };
        let next: AutopilotState = {
          ...working,
          interventions: working.interventions.map((entry) => applied.has(entry.id) ? { ...entry, status: "applied" as const, appliedAt: finishedAt.toISOString(), appliedBy: activity.id } : entry),
          // The time of the step that is saved, from its start to its end (a clock that went back counts for nothing). The count is born with the
          // first step it counts, and the moment that step began is the moment the count began: said once, never moved, and not made up for a count that was born without it.
          // A count born on a book that had already saved steps says that it is partial.
          stats: {
            ...withSpend(working.stats, counted),
            tasks: working.stats.tasks + 1,
            workedMs: (working.stats.workedMs ?? 0) + Math.max(0, Math.round(finishedAt.getTime() - startedAt.getTime())),
            ...(working.stats.workedMs === undefined && working.stats.workedMsSince === undefined ? { workedMsSince: startedAt.toISOString(), ...(working.stats.tasks > 0 ? { workedMsPartial: true as const } : {}) } : {}),
            ...(uncertain.length ? { possibleDuplicateCalls: (working.stats.possibleDuplicateCalls ?? 0) + uncertain.length } : {}),
          },
          runner: state.runner ? { ...state.runner, heartbeatAt: finishedAt.toISOString() } : null,
          lastError: null,
        };
        next = this.drainQueue(next, task.title);
        next = stampState({ ...next, phase: phaseOf(next) }, finishedAt);
        const message = `Autopilot: ${task.title}`;
        await this.holdHeartbeat();
        try {
          state = await this.commitStep([...changes, ...completion.changes, ...removalOf(stale)], activityChange([...latest.activities, done], latest.activityHash), next, latest, message);
        } finally {
          this.releaseHeartbeat();
        }
        this.leftovers = null;
        this.firstExecutionDone = true;
        this.lastSave = { kind: "step", at: finishedAt.toISOString(), label: task.title, ...(this.lastRevision ? { revision: this.lastRevision } : {}) };
        if (reused) this.emit({ type: "insight", activityId: activity.id, tone: "info", code: "repliesReused", title: italian ? (reused === 1 ? "Una risposta salvata prima è stata riusata: nessuna nuova richiesta all'AI per essa." : `${reused} risposte salvate prima sono state riusate: nessuna nuova richiesta all'AI per esse.`) : (reused === 1 ? "A reply saved earlier was reused: no new AI request for it." : `${reused} replies saved earlier were reused: no new AI request for them.`), figures: { used: reused } });
        this.known = state;
        this.noteOptions(state);
        this.current = null;
        conflictRetries = 0;
        transientRetries = 0;
        otherRetries = 0;
        lastFailure = "";
        successRepeats = key === lastSuccessKey ? successRepeats + 1 : 0;
        lastSuccessKey = key;
        // The counts of the run include this step before anybody is told about it.
        this.stepsThisRun += 1;
        if (task.kind === "consolidate") this.chaptersThisRun += 1;
        this.closedChapter = task.kind === "consolidate" ? task.chapterNumber ?? null : null;
        this.emit({ type: "task-finished", activity: done });
        this.recordTask(done, "done");
        this.emit({ type: "state", state: this.summarize(state) });
        // Where the book is published is read from the state this step saved, which holds what the author changed while it ran: a change takes hold at the end of the step that is running.
        const publish = effectivePublish(state.options, this.defaultPublish);
        if (task.kind === "editorial") {
          this.editorialUnpublished = true;
          this.editorialRan = true;
        }
        // The memory of the book is brought up to date before the book is published, so that it travels with the chapter.
        if (task.kind === "consolidate") await this.refreshBookMemory({ kind: "chapter-approved", ref: String(task.chapterNumber ?? "") });
        if (publish === "step") {
          await this.config.hooks?.afterCommit?.({ task, message, paths: done.changedPaths ?? [] }).then(() => { this.editorialUnpublished = false; }, (error) => {
            this.emit({ type: "sync", activityId: done.id, tone: "warning", code: "syncFailed", title: italian ? "Sincronizzazione dopo il passo non riuscita." : "Sync after the step failed.", detail: describeError(error) });
          });
        }
        if (task.kind === "consolidate") {
          const chapter = state.plan?.chapters.find((entry) => entry.number === task!.chapterNumber);
          if (chapter && publish !== "off" && this.config.hooks?.afterChapter) {
            await this.config.hooks.afterChapter({ chapterNumber: chapter.number, title: chapter.title }).then(() => { this.editorialUnpublished = false; }, (error) => {
              this.emit({ type: "sync", activityId: done.id, tone: "warning", code: "publishFailed", title: italian ? "Pubblicazione del capitolo non riuscita." : "Publishing the chapter failed.", detail: describeError(error) });
            });
          }
          // The chapter is closed and published: the pause the author asked for at its end happens now. What was asked just now is what is said, before the option that pauses after every chapter.
          if (this.chapterStopRequested) {
            state = await this.finish(state, "paused", chapterPauseMessage(italian, task.chapterNumber ?? 0), "chapterPause");
            break;
          }
          if (state.options.pauseAfterEachChapter || context.director.autonomy === "ask-always") {
            state = await this.finish(state, "paused", italian ? `Capitolo ${task.chapterNumber} approvato: rileggilo e riprendi.` : `Chapter ${task.chapterNumber} approved: read it and resume.`);
            break;
          }
          const chaptersLimit = this.chaptersLimit(state.options.chaptersPerRun);
          if (chaptersLimit > 0 && this.chaptersThisRun >= chaptersLimit) {
            state = await this.finish(state, "paused", chapterLimitMessage(italian, this.chaptersThisRun), "chapterLimit");
            break;
          }
        }
      } catch (error) {
        const activity = this.current;
        this.current = null;
        const runAborted = this.controller.signal.aborted;
        const interrupted = this.interrupted && isAbortError(error) && !runAborted;
        this.interrupted = false;
        this.firstExecutionDone = true;
        if (error instanceof CheckpointSaveError) storeFailures.add(error);
        // The replies that completed before the failure are saved (paid, and valid unless the failure says otherwise), then the step writes nothing more.
        const stepJournal = journal;
        if (stepJournal && !this.leaseLost) await stepJournal.settle().catch(() => undefined);
        await stepJournal?.close();
        const keep = keepsReplies(error);
        const kept = keep && stepJournal ? stepJournal.ownReplies() : [];
        /** A failure that says nothing against the replies keeps them for the next execution; any other drops them, counting what they cost. */
        const dropReplies = async (): Promise<StoredReplyCheckpoint[]> => (!keep && stepJournal ? await listReplyCheckpoints(store, stepJournal.folder).catch(() => []) : []);
        const persistence = storeFailures.has(error as object);
        const exhausted = isAiChainExhausted(error);
        // What the failure is owed is known before it is saved, so that its activity says how far the retries of its kind have got. A step the author cancelled is no failure.
        const plan = isAbortError(error) ? null : planRetry(error, { transient: transientRetries, other: otherRetries, lastFailure });
        // The client tried every model of the route as its policy allows, and the loop as far as it was told to (D12): the step is not tried again at once, the run pauses.
        if (plan && exhausted) plan.granted = false;
        const classified = isAbortError(error) ? {} : autopilotErrorFields(error, plan && !exhausted ? { attempt: plan.attempt, retries: plan.retries } : undefined);
        const failure = persistence ? { ...classified, errorKind: "persistence" as const } : classified;
        const abandoned = isAbortError(error) ? [...inFlight].map(([requestId, label]) => ({ requestId, label })) : [];
        if (activity) {
          const dropped = await dropReplies();
          // What this execution paid and nobody will count later: its calls, without the replies it leaves saved (counted when they are used), with the ones
          // of earlier executions it drops.
          const charged = joinSpend(withoutSpend(spend, spendOfReplies(kept.map((entry) => entry.entry))), spendOfReplies(dropped.filter((entry) => !stepJournal?.wrote(entry.entry.requestId)).map((entry) => entry.entry)));
          const spent = spentSomething(charged);
          const failed: AutopilotActivity = {
            ...activity,
            status: isAbortError(error) ? "cancelled" : "failed",
            endedAt: this.now().toISOString(),
            error: describeError(error),
            ...failure,
            ...(spent ? { model: charged.model, provider: charged.provider, usage: charged.usage, cost: charged.cost || undefined } : {}),
            ...(kept.length ? { saved: kept.length } : {}),
            ...(stepJournal?.reusedCount ? { replayed: stepJournal.reusedCount } : {}),
            ...(uncertain.length ? { possibleDuplicates: [...uncertain] } : {}),
            ...(abandoned.length ? { abandoned } : {}),
          };
          this.emit({ type: "task-finished", activity: failed });
          this.recordTask(failed, failed.status === "cancelled" ? "stopped" : "failed");
          if (task) stepFailedKey = taskKey(task);
          const saved = await this.persistFailure(failed, spent ? charged : null, { duplicates: uncertain.length, changes: async () => removalOf(await dropReplies()) }).catch(() => null);
          if (spent || uncertain.length) state = { ...state, stats: saved?.stats ?? withPossibleDuplicates(withSpend(state.stats, charged), uncertain.length) };
        }
        if (this.leaseLost) break;
        if (interrupted) continue;
        if (runAborted || isAbortError(error)) {
          state = await this.finish(state, "paused", null);
          break;
        }
        if (isBookConflictError(error) && conflictRetries < 2) {
          conflictRetries += 1;
          this.emit({ type: "insight", tone: "warning", code: "conflictRetry", title: "The book changed during the step: repeating it on the latest version.", detail: describeError(error) });
          continue;
        }
        if (plan) {
          lastFailure = plan.message;
          if (plan.granted) {
            const base = this.config.retryDelayMs ?? BASE_RETRY_DELAY_MS;
            const scale = base / BASE_RETRY_DELAY_MS;
            let waitMs = Math.round(base);
            let title = "The step failed: retrying once.";
            if (plan.kind === "boost") {
              waitMs = 0;
              title = `The model used all its output tokens while reasoning: retrying once with a ${OUTPUT_BOOST}× larger limit.`;
            } else if (plan.kind === "transient") {
              transientRetries += 1;
              const jitter = 0.75 + (this.config.random ?? Math.random)() * 0.5;
              const retryAfter = error instanceof AiProviderError && typeof error.retryAfterMs === "number" ? error.retryAfterMs : 0;
              waitMs = Math.round(Math.max(BASE_RETRY_DELAY_MS * 3 ** (plan.attempt - 1) * jitter * scale, retryAfter * scale));
              title = `The step failed: retry ${plan.attempt} of ${MAX_TRANSIENT_RETRIES} in ${formatWait(waitMs)}.`;
            } else {
              otherRetries += 1;
            }
            const note = retryNoteFor(error);
            if (task && note && lastLabel) retry = { key: taskKey(task), label: lastLabel, note };
            this.emit({ type: "insight", tone: "warning", code: "failureRetry", title, detail: plan.message, attempt: plan.attempt, retries: plan.retries, waitMs });
            const outcome = await this.waitBeforeRetry(waitMs, state, { attempt: plan.attempt, retries: plan.retries });
            if (outcome === "stopped") {
              state = await this.finish(state, "paused", null);
              break;
            }
            // The attempt starts now: nothing waits any more («Retry now» said it already).
            if (outcome === "elapsed") this.emit({ type: "state", state: this.summarize(state) });
            continue;
          }
        }
        const italian = isItalian(this.language);
        // Every integration of the route failed as its policy allows, or the book could not be saved: a recoverable pause with its reason, never a failure
        // that ends the run. What the step received is kept (its saved replies), and «Resume» goes on from the call that failed (D12, D13, B57, B60).
        if (exhausted || persistence) {
          const code: AutopilotLastErrorCode = exhausted ? "aiExhausted" : "persistenceFailed";
          const message = pausedMessage(italian, code);
          this.emit({ type: "insight", tone: "warning", code, title: message, detail: describeError(error) });
          const editorialRun = exhausted && task?.kind === "editorial" ? state.editorial?.runs[0] : undefined;
          state = await this.finish({
            ...state,
            stats: { ...state.stats, failures: state.stats.failures + 1 },
            lastError: { message: describeError(error), at: this.now().toISOString(), task: task?.kind, ...(activity ? { activityId: activity.id } : {}), ...failure, code },
          }, "paused", message, code, editorialRun ? () => editorialAwaitingChange(store, editorialRun, describeError(error), this.now().toISOString()) : undefined);
          break;
        }
        state = await this.finish({
          ...state,
          stats: { ...state.stats, failures: state.stats.failures + 1 },
          lastError: { message: describeError(error), at: this.now().toISOString(), task: task?.kind, ...(activity ? { activityId: activity.id } : {}), ...failure },
        }, "error", describeError(error));
        break;
      } finally {
        this.controller.signal.removeEventListener("abort", onRunAbort);
        this.stepController = null;
        this.inChapter = false;
        // An interrupt that came when the step was already over must not make a later abort look like one.
        this.interrupted = false;
      }
    }
    if (this.leaseLost) state = { ...state, status: "paused", message: TAKEN_OVER, runner: null };
    const code: AutopilotMessageCode | undefined = this.leaseLost ? "takenOver" : this.endCode;
    if (this.editorialRan && !this.leaseLost) {
      this.editorialRan = false;
      await this.refreshBookMemory({ kind: "editorial-run-ended", ref: this.runId });
    }
    if (this.editorialUnpublished && !this.leaseLost) await this.publishEditorialWork(state, code);
    state = await this.settleMemorySpend(state);
    this.emit({ type: "run-ended", runId: this.runId, status: state.status, message: state.message, ...(code ? { code } : {}) });
    return state;
  }

  /** What the book memory has spent since the last step counted it: its calls are the run's calls, in its stats, its tokens and its cost. */
  private memorySpend: StepSpend = newSpend();

  private takeMemorySpend(): StepSpend {
    const taken = this.memorySpend;
    this.memorySpend = newSpend();
    return taken;
  }

  /**
   * The memory of the book after an event. Never blocks, never throws: a limit, a failure or a memory that cannot be read is in its log and the run goes on. The calls it makes are counted
   * (`memorySpend`) with the next step's, or at the end of the run, so that the run's stats say what the ledger says.
   */
  private async refreshBookMemory(event: MemoryEvent): Promise<void> {
    if (!this.config.bookMemory || this.leaseLost) return;
    const counted: AiPort = { complete: async (request) => { const response = await this.config.ai.complete(request); recordSpend(this.memorySpend, response); return response; } };
    try {
      await updateBookMemory({ store: this.config.store, ai: counted, now: this.now, language: this.language || undefined, signal: this.controller.signal }, event);
    } catch {
      // The memory is a convenience of the book: it never stops the run.
    }
  }

  /** At the end of the run: what the book memory spent since the last step is added to the stats of the state the run leaves (a compare-and-swap write of the file as it is). */
  private async settleMemorySpend(state: AutopilotState): Promise<AutopilotState> {
    if (!spentSomething(this.memorySpend) || this.leaseLost) return state;
    const spend = this.takeMemorySpend();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const stored = await readStoredAutopilot(this.store);
        if (stored.corrupt || !stored.state) return state;
        const next = stampState({ ...stored.state, stats: withSpend(stored.state.stats, spend) }, this.now());
        await this.store.commit([stateChange(next, stored.stateHash)], "Autopilot: the calls of the book memory");
        this.known = next;
        return { ...state, stats: next.stats };
      } catch {
        // A conflict: the file is read again.
      }
    }
    return state;
  }

  /** The end of a run that saved editorial work that is not published yet: the host publishes the book as the run leaves it, when the book is published at all. A failure is told, never raised. */
  private async publishEditorialWork(state: AutopilotState, code: AutopilotMessageCode | undefined): Promise<void> {
    this.editorialUnpublished = false;
    const hook = this.config.hooks?.afterRun;
    if (!hook || effectivePublish(state.options, this.defaultPublish) === "off") return;
    const italian = isItalian(this.language);
    await hook({ status: state.status, ...(code ? { code } : {}) }).catch((error) => {
      this.emit({ type: "sync", tone: "warning", code: "publishFailed", title: italian ? "Pubblicazione delle proposte non riuscita." : "Publishing the proposals failed.", detail: describeError(error) });
    });
  }

  /**
   * Save a finished step. The state file is read again first. What the author saved to it while the step ran (interventions,
   * rules) is carried into the state this step writes, and the run's own heartbeat needs no carrying: the step is neither
   * repeated nor is an AI call with it. When anything else changed, or another runner owns the book, it is a conflict, as it
   * always was, and the step is repeated on the latest state. A commit that fails only because the author saved again in the
   * meantime is tried again on that state; one rejected for another file is not (the step has to be repeated).
   */
  private async commitStep(changes: BookFileChange[], activity: BookFileChange, next: AutopilotState, latest: StoredAutopilot, message: string): Promise<AutopilotState> {
    const conflict = (reason: string) => new BookConflictError(reason, AUTOPILOT_STATE_FILE);
    let rejected: unknown = null;
    let expected: string | null | undefined;
    for (let attempt = 0; attempt < COMMIT_ATTEMPTS; attempt += 1) {
      const fresh = await readStoredAutopilot(this.store);
      assertStoredStateReadable(fresh);
      if (this.lostLease(fresh)) {
        this.loseLease();
        throw rejected ?? conflict("Another runner owns the book now.");
      }
      if (fresh.activityHash !== latest.activityHash) throw rejected ?? conflict("The activity log changed during the step.");
      if (rejected && fresh.stateHash === expected) throw rejected;
      let candidate = next;
      if (fresh.stateHash !== latest.stateHash) {
        if (!latest.state || !fresh.state) throw rejected ?? conflict("The autopilot state changed during the step.");
        const merged = reconcileAuthorChanges(next, latest.state, fresh.state);
        if (merged.foreign) throw rejected ?? conflict("The autopilot state changed during the step.");
        candidate = { ...merged.state, version: fresh.state.version + 1, phase: phaseOf(merged.state) };
      }
      expected = fresh.stateHash;
      try {
        const committed = await this.store.commit(normalizeChanges([...changes, stateChange(candidate, fresh.stateHash), activity]), message);
        this.lastRevision = committed?.revision;
        return candidate;
      } catch (error) {
        if (!isBookConflictError(error)) throw error;
        rejected = error;
      }
    }
    throw rejected;
  }

  /** Another run is recorded as the owner of the book. A stored runner of `null` means nobody owns it: this run may still record its end. */
  private lostLease(stored: StoredAutopilot): boolean {
    const owner = stored.state?.runner?.runId;
    return Boolean(owner) && owner !== this.runId;
  }

  /** From now on this run writes nothing: the book belongs to another runner. */
  private loseLease(): void {
    if (this.leaseLost) return;
    this.leaseLost = true;
    this.emit({ type: "insight", tone: "warning", code: "takenOver", title: TAKEN_OVER });
  }

  /**
   * Whether the run may still save a reply: the book is its own. A reply that arrives when another runner owns the book (the run lost it) stops the step and is
   * never saved (no late write); one that arrives when nobody owns it (the run was ended elsewhere) is not saved either. A state that cannot be read right now
   * does not stop the write (the save itself says whether the store works).
   */
  private async mayWriteCheckpoint(): Promise<boolean> {
    if (this.leaseLost) return false;
    let stored: StoredAutopilot;
    try {
      stored = await readStoredAutopilot(this.store);
    } catch {
      return true;
    }
    if (stored.state?.runner?.runId === this.runId) return true;
    if (this.lostLease(stored)) {
      this.loseLease();
      this.stepController?.abort(abortError(TAKEN_OVER));
    }
    return false;
  }

  /** A reply of the step in progress was saved: what the summary says as the last checkpoint, told at once (a `checkpoint` event, not kept for replay). */
  private noteReplySaved(saved: CheckpointSaved, journal: CheckpointJournal): void {
    const last = saved.replies[saved.replies.length - 1];
    if (!last) return;
    this.lastSave = {
      kind: "reply",
      at: saved.at,
      label: last.label,
      requestId: last.requestId,
      ...(saved.revision ? { revision: saved.revision } : {}),
      replies: saved.saved,
      ...(journal.reusedCount ? { reused: journal.reusedCount } : {}),
      ...(journal.unsaved ? { unsaved: journal.unsaved } : {}),
    };
    if (!this.closed && this.current) this.emit({ type: "checkpoint", activityId: this.current.id, checkpoint: this.lastSave });
  }

  /**
   * Save a failed or cancelled step. What its AI calls cost is added to the state's statistics in the same commit, so the budget limit never under-counts
   * rejected replies; the replies the step drops go in the same commit, and the calls that may have been billed twice are counted with it.
   */
  private async persistFailure(activity: AutopilotActivity, spend: StepSpend | null, extra: { duplicates?: number; changes?: () => Promise<BookFileChange[]> } = {}): Promise<AutopilotState | null> {
    await this.holdHeartbeat();
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const stored = await readStoredAutopilot(this.store);
        assertStoredStateReadable(stored);
        if (this.lostLease(stored)) {
          this.loseLease();
          return null;
        }
        this.noteOptions(stored.state);
        const changes = [activityChange([...stored.activities, activity], stored.activityHash), ...(extra.changes ? await extra.changes() : [])];
        const duplicates = extra.duplicates ?? 0;
        const next = (spend || duplicates) && stored.state ? stampState({ ...stored.state, stats: withPossibleDuplicates(spend ? withSpend(stored.state.stats, spend) : stored.state.stats, duplicates) }, this.now()) : null;
        if (next) changes.push(stateChange(next, stored.stateHash));
        try {
          await this.store.commit(changes, `Autopilot: ${activity.title} (${activity.status})`);
          this.noteOptions(next);
          return next;
        } catch (error) {
          if (!isBookConflictError(error)) throw error;
        }
      }
      return null;
    } finally {
      this.releaseHeartbeat();
    }
  }

  /**
   * Close the run with a final status, persisted together with any queued intervention and with what the author saved since the run last read the state.
   * `code` is the reason a client can say in its language (`run-ended`'s `code`), when there is one.
   */
  /** Saves the header of a task in the records (its title, kind, chapter, scene and status); a finished task makes room for the budget. */
  private recordTask(activity: AutopilotActivity, status: AiCallTaskStatus): void {
    if (!this.calls) return;
    this.calls.saveTask({ bookId: this.config.bookId, activityId: activity.id, title: activity.title, kind: activity.task, chapter: activity.chapterNumber ?? null, scene: activity.sceneNumber ?? null, status, startedAt: activity.startedAt, endedAt: activity.endedAt ?? null });
    if (status !== "running") this.calls.prune();
  }

  /**
   * The ordinary planning a delegated overview leads to (§9.1): the brief read again (its description is the one applied), the empty entries of the Synopsis when it has none
   * (`DEFAULT_PLAN_CHAPTERS`), the record of the overview taken away, in one commit. `null` when there is nothing to go on from: the run stops for the author.
   */
  private async continuePlanningAfterOverview(state: AutopilotState): Promise<AutopilotState | null> {
    if (!state.editorial?.continuePlanning) return null;
    const stored = await readStoredAutopilot(this.store);
    assertStoredStateReadable(stored);
    if (this.lostLease(stored)) return null;
    const { brief, changes: briefChanges } = await readBrief(this.store, stored.state);
    if (!brief.idea.trim()) return null;
    const outlineChapters = await this.outlineChapters();
    const next: AutopilotState = structuredClone({ ...state, brief });
    delete next.editorial;
    const placeholders = outlineChapters ? [] : outlinePlaceholderChanges(0, DEFAULT_PLAN_CHAPTERS);
    const saved = stampState(next, this.now());
    await this.store.commit([...briefChanges, ...placeholders, stateChange(saved, stored.stateHash)], "Autopilot: the planning goes on from the adopted description");
    this.known = saved;
    const italian = isItalian(this.language);
    this.emit({ type: "insight", tone: "ok", code: "planningContinued", title: italian ? "Il Direttore ha adottato la visione d'insieme: la pianificazione prosegue da lì." : "The Director adopted the overview: the planning goes on from it." });
    this.emit({ type: "state", state: this.summarize(saved) });
    return saved;
  }

  private async finish(state: AutopilotState, status: AutopilotState["status"], message: string | null, code?: AutopilotMessageCode, extra?: () => Promise<BookFileChange[]>): Promise<AutopilotState> {
    const ending = state.question ? "waiting-author" : status;
    // A pause that the server's stop caused (and nothing else: a limit, a budget, the end of a chapter have their own words) says so, so that the
    // server can resume the run when it starts again.
    const shutdown = this.shutdown && ending === "paused" && message === null && code === undefined;
    this.endCode = shutdown ? "serverShutdown" : code;
    this.closed = true;
    this.disarmHeartbeat();
    await this.heartbeatInFlight;
    const ended: AutopilotState = {
      ...withoutStopCause(state),
      status: ending,
      message: shutdown ? serverShutdownMessage(isItalian(this.language)) : message,
      runner: null,
      phase: phaseOf(state),
      ...(shutdown ? { stoppedBy: "server-shutdown" as const } : {}),
    };
    let final = ended;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      let stored: StoredAutopilot;
      try {
        stored = await readStoredAutopilot(this.store);
      } catch (error) {
        this.emit({ type: "insight", tone: "warning", code: "finalStateFailed", title: "Could not save the final autopilot state.", detail: describeError(error) });
        return final;
      }
      assertStoredStateReadable(stored);
      if (this.lostLease(stored)) {
        this.loseLease();
        return state;
      }
      const closing = stored.state && this.known ? reconcileAuthorChanges(ended, this.known, stored.state).state : ended;
      final = stampState(this.drainQueue({ ...closing, phase: phaseOf(closing) }, message ?? status), this.now());
      try {
        // What the end changes besides the state (the editorial run that waits for its agent), read again at every try.
        const others = extra ? await extra().catch(() => []) : [];
        await this.store.commit([...others, stateChange(final, stored.stateHash)], `Autopilot: ${final.status}`);
        this.emit({ type: "state", state: this.summarize(final) });
        return final;
      } catch (error) {
        if (!isBookConflictError(error)) {
          this.emit({ type: "insight", tone: "warning", code: "finalStateFailed", title: "Could not save the final autopilot state.", detail: describeError(error) });
          return final;
        }
      }
    }
    return final;
  }
}
