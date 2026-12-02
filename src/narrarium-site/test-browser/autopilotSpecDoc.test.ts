import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AUTOPILOT_ERROR_KINDS } from "narrarium-engine";

const doc = readFileSync(resolve(process.cwd(), "../../docs/autopilot-spec.md"), "utf8");
const section = (title: string) => {
  const start = doc.indexOf(`\n## ${title}`);
  expect(start, `the doc has a section «${title}»`).toBeGreaterThan(-1);
  const next = doc.indexOf("\n## ", start + 4);
  return doc.slice(start, next === -1 ? undefined : next);
};

describe("the doc of the autopilot says what the page does with what the engine tells", () => {
  it.each([...AUTOPILOT_ERROR_KINDS])("names the kind of error `%s`: the doc lists every kind the engine tells, so a new one cannot be forgotten", (kind) => {
    expect(doc).toContain(`\`${kind}\``);
  });

  it("says how the failed step is found, the two details of a timeout and of a rate limit, and what a configuration error offers", () => {
    for (const word of ["lastError.activityId", "timeoutPhase", "timeoutMs", "retryAfterMs", "Access-Control-Expose-Headers", "#tools-only", "toolsOnlyReport"]) expect(doc, word).toContain(word);
  });

  it("says how the Copilot rides over a passing error, and what it never repeats, in the section of the slow models", () => {
    const slow = section("Slow models");
    for (const word of ["restartableStream", "aiRetryPolicy", "runCopilotAttempt", "retryAfterMs", "maxTotalDurationMs", "retryNotice", "timedOut", "never added to"]) expect(slow, word).toContain(word);
    expect(slow, "the Copilot's own retry is gone").not.toContain("quietRetry");
  });

  it("says how the app settles the conflicts with GitHub: where it is told, the window, what is held and sent, every refusal, and that it never resumes by itself", () => {
    const where = section("Where it runs");
    for (const word of [
      "GithubConflictsDialog",
      "GithubConflictsAction",
      "GithubConflictsWindow",
      "githubConflictsSettled",
      "githubConflictsOfError",
      "githubConflict: true",
      "lastSync.conflicts",
      "409 github_conflict",
      "assertGithubConflicts",
      "github-conflicts",
      "`git` is not installed",
      "fingerprint",
      "conflicts_changed",
      "choice_missing",
      "not_conflicted",
      "no_remote",
      "unrelated_histories",
      "invalid_github_path",
      "busy",
      "resolvable: false",
      "5000",
      "never started by itself",
      "githubConflicts",
    ]) expect(where, word).toContain(word);
    expect(where).not.toContain("comes with a version of the app after this one");
  });

  it("says what the book-level round of a review is, how the author decides about its corrections, and the extension point a plateau gives to what takes it on", () => {
    const round = section("The book-level round of a review");
    for (const word of [
      "ReviewPolicy.bookRound", "off", "apply", "ask", "book-corrections", "book_corrections", "finalReview.points", "readBookCorrections", "bookRoundProposed", "decideBookCorrections", "no_proposal", "stale",
      "held: \"author\"", "campaignMaxRounds", "/autopilot/review/corrections", "registerPlateauBreaker", "PLATEAU_BREAKS_MAX", "ReviewPlateauBreaker", "wildcards",
      "{ action: \"stop\" }", "{ action: \"continue\", material }", "context.ai", "read only",
    ]) expect(round, word).toContain(word);
    const result = doc.slice(doc.indexOf("### The result of a finished book"), doc.indexOf("### The start form"));
    for (const word of ["result/BookRound.tsx", "BookRoundField.tsx", "BookRoundSlot.tsx", "decideBookCorrections", "CampaignChip"]) expect(result, word).toContain(word);
  });

  it("says how the room of the wildcards takes on a plateau (which books, what it may write), what turns it on, and where the author chooses it", () => {
    const round = section("The book-level round of a review");
    for (const word of ["registerWildcardsPlateauBreaker", "applies", "plateauBreakersFor", "`changes`", "ReviewPolicy.wildcards.plateau", "wildcards.rounds", "bible/ideas.yml", "team.md#in-the-autopilot"]) expect(round, word).toContain(word);
    for (const word of ["review/WildcardsField.tsx", "autopilot/wildcardsEstimate.ts"]) expect(doc, word).toContain(word);
  });

  // Changed on purpose (engine 0.1.15): the reply of a structured step is shown as it streams; «answering» only says how much has arrived until then.
  it("says that a step which answers with a value shows its reply as it streams, how much has arrived until then, and that every host follows one rule", () => {
    for (const word of ["task-progress", "The model is answering", "shows the JSON of its reply as it streams", "applyLiveProgress", "callSeq"]) expect(doc, word).toContain(word);
  });

  it("says which candidate of the router the step asks now: the event, the rule that every host follows, the line, where it is, what it shows before a request and the polite status", () => {
    const page = section("Where it runs");
    for (const word of ["call-attempt", "live.trying", "applyLiveAttempt", "AttemptNow", "Primary", "Fallback N", "Thinking: not sent", "attempt 2/3", "live-request", "seedLive", "stepSpendOf", "no placeholder and no error", "once for each fallback"]) expect(page, word).toContain(word);
  });

  it("says that each model of an Azure integration may have its own API version, where it is edited, which rule decides and where the version that was sent is told", () => {
    const router = section("AI router tasks");
    for (const word of ["ChatModel.apiVersion", "effectiveApiVersion", "Own version", "Inherits from the integration", "aria-invalid", "AiRouteStep.apiVersion", "sends each model's version"]) expect(router, word).toContain(word);
  });

  it("says that each model has an API protocol and may have an address of its own, where they are edited, which rule decides where a request goes, how the Responses API is asked and read, where the trail says it and the server", () => {
    const router = section("AI router tasks");
    for (const word of ["ChatModel.apiProtocol", "ChatModel.endpointUrl", "Address of this model (optional)", "Requests go to", "modelRequestTarget", "effectiveResponsesApiVersion", "2025-04-01-preview", "data-responses-suggestion", "never switches a model by itself", "store: false", "tool_choice: \"required\"", "AiRouteStep.protocol", "AiRouteStep.path", "Protocol: Responses API", "no API version is used for that model", "GitHub Models has no Responses API", "asks each model with its protocol and at its address"]) expect(router, word).toContain(word);
  });

  it("says that a provider that refuses is told in its own words as labelled fields, wherever a failure is told, and what the debug panel keeps of it", () => {
    const router = section("AI router tasks");
    for (const word of ["What the provider said", "AiErrorBody", "errorDetail.body", "route[].body", "Provider message:", "Provider param:", "HTTP 400, no body", "short words", "OpenAI library"]) expect(router, word).toContain(word);
  });

  it("says what happens when a provider refuses a thinking level with tools: the retry, the memory, the setting and where it is, the notice with both ways out and the server", () => {
    const router = section("AI router tasks");
    for (const word of ["Do not use thinking when tools are used", "ChatModel.noThinkingWithTools", "refusesThinkingWithTools", "AiModelMemory", "model-learned", "LearnedModelNotices", "Responses API first", "chooseResponsesApi", "Thinking: not sent (tools)", "Thinking: off (tools)", "thinkingWhy", "Responses API only", "gpt-6.2-sol", "with `none`", "keeps it and learns it as the browser does"]) expect(router, word).toContain(word);
  });

  it("says what prompt caching is, what the model's row, the engine and the pages do about it, and where the saving shows", () => {
    const router = section("AI router tasks");
    for (const word of ["Supports prompt caching", "ChatModel.promptCaching", "cacheWritePerMTok", "prompt_cache_key", "cache_control", "AiRequest.cacheKey", "cacheBreak", "AiModelMemory.promptCacheHintsRefused", "prompt-caching-learned", "promptCacheHints", "cachedSavings", "Prompt cache", "EstimateModel.cacheHitRate", "basis.caching", "prompt-prefix.test.mjs", "learned automatically", "1,024 tokens"]) expect(router, word).toContain(word);
  });

  it("says that the verdict of a round and the beginning of the working time come from the engine, with a fallback", () => {
    for (const word of ["rounds[].verdict", "stats.workedMsSince"]) expect(doc, word).toContain(word);
  });

  it("explains «Tools only» and the thinking in the section of the AI router, where an author looks for them", () => {
    const router = section("AI router tasks");
    for (const word of ["Tools only", "aiToolsOnly", "Forced tool calls", "Default thinking", "Default", "Thinking parameter", "reasoningParameter", "suggestedReasoningParameter", "chat_template_kwargs.reasoning_strength"]) expect(router, word).toContain(word);
  });

  it("says that the card of an OpenAI-compatible integration reads the models of its endpoint and checks the connection, and what an update never does, in the section of the AI router", () => {
    const router = section("AI router tasks");
    for (const word of ["fetchModelCatalog", "modelFieldsFromCatalogEntry", "probeEndpoint", "Read the models from the endpoint", "Check the connection", "/models/details", "/modalities", "never overwrites", "`false`"]) expect(router, word).toContain(word);
  });

  it("says that the error panel offers the same check, for which kinds, on which integration and where it leads", () => {
    const page = section("Where it runs");
    for (const word of ["probeEndpoint", "Check the connection", "`network`", "`timeout`", "`auth`", "`provider`", "errorDetail.integration", "#integration-", "offersConnectionCheck"]) expect(page, word).toContain(word);
  });

  it("explains the sizes and the preview of the start form: what they set, where each figure comes from, and what they never touch", () => {
    const page = section("Where it runs");
    expect(page).toContain("### The start form: sizes and the preview of the run");
    const form = page.slice(page.indexOf("### The start form"), page.indexOf("### The page of every book"));
    for (const word of [
      "AUTOPILOT_PRESETS", "autopilotPresetSkeleton", "outline/_brief.md", "readOutlineBrief", "writeOutlineBrief",
      "estimateAutopilotRun", "measuredSpeed", "TWO_CALL_TASKS", "estimateModelsFromConfig", "estimateProgressFromState", "estimateProgressFromChapters", "estimateContextFromState", "isThinDocument", "parseOutline", "ghostwriterPrompt", "directorPrompt", "evaluationStyleBlock",
      "tokensPerWord", "usage.outputTokens", "GET /api/v1/ai", "configFromServerStatus", "pickAiRuntimeConfig", "noModel", "smallWindow", "router-row-", "roundRange", "Intl.NumberFormat", "live region", "lang", "AutopilotTimeline",
    ]) expect(form, word).toContain(word);
  });

  it("explains what the rest will cost, at the end of the plan to approve: from the plan as it is, only what is left, once for a version, after the first paint, and which problems it says and how", () => {
    const page = section("Where it runs");
    expect(page).toContain("### The approval of the plan");
    const approval = page.slice(page.indexOf("### The approval of the plan"), page.indexOf("### The map of the chapters"));
    for (const word of [
      "PlanRestCost", "estimateRest", "restScenesPerChapter", "restProblems", "REST_WARNING_CODES", "estimateProgressFromState", "estimateContextFromState", "plan.removedChapters", "the engine never plans them again", "runScenes",
      "useAfterFirstPaint", "state.version", "useRunEstimateSources", "GET /api/v1/ai", "Intl.NumberFormat", "Not known", "Not estimated", "noModelWhy", "live region", "router-row-", "#autopilot-estimate", "EstimateParts.tsx", "planReviewMode",
    ]) expect(approval, word).toContain(word);
    expect(approval).not.toContain("which is not in this engine yet");
    expect(page).toContain("is made by `estimateRest`");
  });

  it("describes what the debug panel keeps of an attempt, and that it is metadata only", () => {
    const debug = section("What the debug panel keeps of an attempt");
    for (const word of ["metadata only", "onAttempt", "attemptBadges", "chat template"]) expect(debug, word).toContain(word);
  });

  it("says that the design of the book is the editorial runs', how a book with no description begins, and that the personal server is the current one", () => {
    const design = section("The design of the book: editorial runs");
    for (const word of ["book-overview", "continuePlanning", "planningContinued", "DEFAULT_PLAN_CHAPTERS", "editorialReady", "AutopilotStartError", "invalid_request", "409 no_description", "«Work on what exists»"]) expect(design, word).toContain(word);
    const where = section("Where it runs");
    for (const word of ["The current server", "`github` and `github-conflicts`", "400 invalid_request", "acknowledgePlanningGate", "continueQualityReview"]) expect(where, word).toContain(word);
    for (const removed of ["design_approved", "Review and complete", "Before and after", "outline-review", "pauseAfterPlan", "Resolve together", "Design the book", "older server", "autopilot-frozen", "bible-decisions", "REVIEW_TARGETS_SERVER_VERSION", "feature_unavailable", "forceFinalDecision"]) expect(doc, removed).not.toContain(removed);
  });
});
