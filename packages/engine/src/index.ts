export { ENGINE_VERSION } from "./version.js";

export * from "./util/hash.js";
export * from "./util/text.js";
export * from "./util/json.js";
export * from "./util/abort.js";
export * from "./markdown/frontmatter.js";
export * from "./prompt/trust.js";

export * from "./book/paths.js";
export * from "./book/store.js";
export * from "./book/snapshot.js";
export * from "./book/freeze.js";
export * from "./book/context.js";
export * from "./book/outline.js";
export * from "./book/design.js";
export * from "./book/design-history.js";
export * from "./book/design-check-input.js";
export * from "./book/bible.js";
export * from "./book/design-checks.js";
export * from "./book/spoilers.js";
export * from "./book/design-load.js";
export * from "./book/outline-brief.js";
export * from "./book/outline-journal.js";
export * from "./book/legacy-drafts.js";

export * from "./profiles/ghostwriter.js";
export * from "./profiles/readers.js";
export * from "./profiles/director.js";
export * from "./profiles/brainstormer.js";
export * from "./profiles/evaluation-style.js";
export * from "./profiles/wildcards.js";

// WS3 (wave 2, E): the two families of voices of the editorial team — the Provocateurs and the Guardians: their role names and constants
// (`PROVOCATEUR_ROLE`, `GUARDIAN_ROLE`, `TEAM_FAMILIES`), profiles, the migrations of the old voices (D10), and the one executor of a voice.
export * from "./team/index.js";

export * from "./readers/evaluation.js";

export * from "./wildcards/context.js";
export * from "./wildcards/estimate.js";
export * from "./wildcards/ideas.js";
export * from "./wildcards/journal.js";
export * from "./wildcards/room.js";
export * from "./wildcards/triage.js";
export * from "./wildcards/autopilot.js";

export * from "./ai/types.js";
export * from "./ai/config.js";
export * from "./ai/router.js";
export * from "./ai/token-limit.js";
export * from "./ai/budget.js";
export * from "./ai/redact.js";
export * from "./ai/structured.js";
export * from "./ai/request.js";
export * from "./ai/responses.js";
export * from "./ai/routing.js";
export * from "./ai/fetch-client.js";
export * from "./ai/memory.js";
export * from "./ai/tiers.js";
export * from "./ai/prompt-cache.js";
export * from "./ai/provider-error.js";
export * from "./ai/catalog.js";
export * from "./ai/catalog-fetch.js";
export * from "./ai/probe.js";
// WS2: the retry policy of the shared client (AiChainExhaustedError, effectiveAiRetryPolicy, retryWithPolicy...).
export * from "./ai/retry.js";

export * from "./director/opinion.js";

export * from "./autopilot/types.js";
export * from "./autopilot/state.js";
export * from "./autopilot/errors.js";
export * from "./autopilot/decisions-guard.js";
export * from "./autopilot/planner.js";
export * from "./autopilot/outline.js";
export * from "./autopilot/outline-check.js";
export * from "./autopilot/outline-change.js";
export * from "./autopilot/outline-compose.js";
export * from "./autopilot/book-round.js";
export * from "./autopilot/campaign.js";
export * from "./autopilot/plateau.js";
export * from "./autopilot/annotations.js";
export * from "./autopilot/review-policy.js";
export * from "./autopilot/review-readers.js";
export * from "./autopilot/author-review.js";
export { CHOICE_END_CODES, authorChoiceMode, authorChoicesMessage, choiceCheckpointKey, choiceExtensionKey, choiceInstruction, choiceStageOfFamily, normalizeAuthorChoiceEffect, normalizeAuthorChoiceSet, parseChoiceCheckpoint, pilotCheckpoint, readAuthorChoiceQuestions, readChoiceAnswer, repairChoiceOptions, type ChoiceCheckpoint, type ChoiceMoment } from "./autopilot/author-choices.js";
export { applyChoiceEffect, choiceMoment, choiceUnitOf } from "./autopilot/editorial-choices.js";
export * from "./autopilot/quality-gate.js";
export * from "./autopilot/participation.js";
export * from "./autopilot/writing-context.js";
export * from "./autopilot/frozen.js";
export * from "./autopilot/story-so-far.js";
export { TASK_EXECUTORS, cleanProse, renderPlanMarkdown, sameCanonEntity, type TaskContext, type TaskResult, type TaskAi } from "./autopilot/tasks.js";
export * from "./autopilot/runner.js";
export * from "./autopilot/session.js";
export * from "./autopilot/live.js";
export * from "./autopilot/calls/index.js";

export * from "./server/protocol.js";
export * from "./server/client.js";

export * from "./sync/files.js";

// What a run will cost before it starts, the books the interface offers first, and how fast a model writes (the estimate of a run).
export * from "./autopilot/estimate.js";
export * from "./autopilot/presets.js";
export * from "./autopilot/pilot-types.js";
// WP2a: the pilot's logic (presets, progress, what to do next, plan edits), its driver registry, the fill, the estimate.
export * from "./autopilot/pilot.js";
export { isDirectDriver, type DirectFamilyDriver, type PilotDriverContext } from "./autopilot/pilot-drivers.js";
export * from "./autopilot/pilot-fill.js";
export type { PilotEstimate, PilotStageEstimate } from "./autopilot/pilot-estimate.js";
export * from "./squads/index.js";
export * from "./autopilot/speed.js";

// The editorial, narrative and multi-book refactoring: stable references, the Author Vision and the editorial loop engine.
export * from "./refs/index.js";
export * from "./book-memory/index.js";
export * from "./vision/index.js";
export * from "./saga/index.js";
export * from "./project/index.js";
export * from "./layout/index.js";
export * from "./graph/index.js";
export * from "./quality/index.js";
export * from "./editorial/index.js";
export * from "./editorial/services.js";
export * from "./autopilot/editorial-runs.js";
export * from "./autopilot/current-unit.js";
export * from "./autopilot/existing-content.js";
// The selective autopilot (mandate 2 §9; B04, B34): chosen units and phases, planned from the consolidation states.
export * from "./autopilot/environment-runs.js";
// B05: one entry of the Synopsis made again from a prompt, without the autopilot (a proposal of the Brainstormer).
export * from "./editorial/design-request.js";

// WS9 (D13): the replies of the AI calls of a step saved as each completes, reused when the step is executed again.
export * from "./checkpoints/index.js";

// The three environments (mandate 2 §2, §5.2, §10; D15): consolidation per level and per unit, and the author's persistent instructions per unit.
export * from "./editorial/consolidation/index.js";
export * from "./editorial/instructions/index.js";

// WS7 (D11): the Writing environment — the working draft, the current consolidated text and the proposed one; the Ghostwriter's point requests.
export * from "./writing/index.js";

// WS6 (mandate 2 §6): the Scripting environment's units and states (what the hubs and the Copilot read). Every other service of the Scripts — the
// proposals, «Generate scene scripts», the view of a chapter — is `narrarium-engine/script`, loaded by the pages that use it.
export { loadScriptingBook, scriptingConsolidationUnits, scriptingUnitStates, type ScriptingBook, type ScriptingUnitState } from "./script/states.js";

// WS3/WS4 (D17): the Deep Research — Researchers, the three modes, providers, router, page fetcher and the one archive; the network is the host's.
export * from "./research/index.js";
