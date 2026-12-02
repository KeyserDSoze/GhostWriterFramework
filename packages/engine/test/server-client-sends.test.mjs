import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";

// The personal server is the current one: the engine's client sends every call as it is given, straight to its route. It never asks the
// server's features first and never refuses a call before sending it; what the server refuses comes back with the server's own status and code.

const BASE = "http://127.0.0.1:24242";

/** A personal server that announces no feature at all, answers every route with `answer()` (`{}` by default) and remembers each request. */
function fakeServer(answer = () => Response.json({})) {
  const log = [];
  const fetch = async (input, init = {}) => {
    const url = new URL(input);
    log.push({ method: init.method ?? "GET", path: url.pathname, search: url.search, body: init.body === undefined ? undefined : JSON.parse(init.body) });
    if (url.pathname === "/api/v1/info") return Response.json({ name: "narrarium-server", apiVersion: 1, serverVersion: "0.1.30", engineVersion: "0.1.60", serverId: "s", label: "Test", git: false, features: [] });
    return answer();
  };
  return { fetch, log };
}

const clientOf = (server) => new engine.NarrariumServerClient({ baseUrl: BASE, token: "nrs_me", fetch: server.fetch });

const REVIEW = {
  targetScore: 8.5,
  maxRounds: 3,
  readersTarget: 7.5,
  readerTargets: { anna: 8 },
  readersExcluded: ["bruno"],
  bookRound: "ask",
  quality: { version: 1 },
  wildcards: { plateau: true, voices: 3 },
};
const START = {
  brief: { idea: "A lighthouse keeper." },
  options: { pauseAfterEachChapter: false, longRetry: { everyMinutes: 15, cycles: 3 }, resumeAfterRestart: true, review: REVIEW },
  limits: { steps: 2, chapters: 1 },
  force: true,
  editorial: { runs: ["run-1"] },
  acknowledgePlanningGate: { gate: "plan-approved", revision: 2, contentDigest: "abc" },
  continueQualityReview: { requestId: "quality-1", action: "retry", revision: 1, contentDigest: "def", customPrompt: "Sharper dialogue." },
};
const GATE = { gate: "plan-approved", revision: 3, contentDigest: "0123abcd", note: "Approved." };
const QUALITY = { requestId: "quality-2", action: "override", revision: 4, contentDigest: "4567ef", note: "Good enough." };

/** Each call, and the one request it must make: method, path and body (the search, for a call that has one). */
const CALLS = [
  ["startAutopilot with every option", (api) => api.startAutopilot("b", START), "POST", "/api/v1/books/b/autopilot/start", START],
  ["a plain startAutopilot", (api) => api.startAutopilot("b"), "POST", "/api/v1/books/b/autopilot/start", {}],
  ["configureAutopilot", (api) => api.configureAutopilot("b", { options: { longRetry: null, resumeAfterRestart: false, review: { bookRound: "apply", readersTarget: 7 } } }), "POST", "/api/v1/books/b/autopilot/configure", { options: { longRetry: null, resumeAfterRestart: false, review: { bookRound: "apply", readersTarget: 7 } } }],
  ["updateAutopilotOptions", (api) => api.updateAutopilotOptions("b", { longRetry: { everyMinutes: 60, cycles: "unlimited" }, resumeAfterRestart: true }), "PUT", "/api/v1/books/b/autopilot/options", { longRetry: { everyMinutes: 60, cycles: "unlimited" }, resumeAfterRestart: true }],
  ["updateOptions", (api) => api.updateOptions("b", { longRetry: null }), "PUT", "/api/v1/books/b/autopilot/options", { longRetry: null }],
  ["acknowledgeAutopilotPlanningGate", (api) => api.acknowledgeAutopilotPlanningGate("b", GATE), "POST", "/api/v1/books/b/autopilot/planning/acknowledge", GATE],
  ["continueAutopilotQualityReview", (api) => api.continueAutopilotQualityReview("b", QUALITY), "POST", "/api/v1/books/b/autopilot/review/continue", QUALITY],
  ["reviseChapters for a change of the Synopsis", (api) => api.reviseChapters("b", { reason: "outline-change", chapters: [{ number: 2, mode: "follow" }] }), "POST", "/api/v1/books/b/autopilot/campaign", { reason: "outline-change", chapters: [{ number: 2, mode: "follow" }] }],
  ["reviseChapters for a review", (api) => api.reviseChapters("b", { reason: "review-target", chapters: [{ number: 1, mode: "follow" }] }), "POST", "/api/v1/books/b/autopilot/campaign", { reason: "review-target", chapters: [{ number: 1, mode: "follow" }] }],
  ["reviseChapters for the annotations", (api) => api.reviseChapters("b", { reason: "annotations", chapters: [{ number: 3, mode: "follow" }] }), "POST", "/api/v1/books/b/autopilot/campaign", { reason: "annotations", chapters: [{ number: 3, mode: "follow" }] }],
  ["cancelRevisionCampaign", (api) => api.cancelRevisionCampaign("b"), "DELETE", "/api/v1/books/b/autopilot/campaign", undefined],
  ["reviewBook", (api) => api.reviewBook("b", { targetScore: 8, readersTarget: 7.5, readerTargets: { anna: 8 }, readersExcluded: ["bruno"], bookRound: "apply" }), "POST", "/api/v1/books/b/autopilot/review", { targetScore: 8, readersTarget: 7.5, readerTargets: { anna: 8 }, readersExcluded: ["bruno"], bookRound: "apply" }],
  ["decideBookCorrections", (api) => api.decideBookCorrections("b", { round: 2, action: "apply", chosen: [1, 3] }), "POST", "/api/v1/books/b/autopilot/review/corrections", { round: 2, action: "apply", chosen: [1, 3] }],
  ["reviseAnnotations", (api) => api.reviseAnnotations("b", { chapters: ["001-one"] }), "POST", "/api/v1/books/b/autopilot/annotations", { chapters: ["001-one"] }],
  ["listGithubConflicts", (api) => api.listGithubConflicts("b", { limit: 50 }), "GET", "/api/v1/books/b/github-conflicts", undefined, "?limit=50"],
  ["resolveGithubConflicts", (api) => api.resolveGithubConflicts("b", { default: "server" }), "POST", "/api/v1/books/b/github-conflicts/resolve", { default: "server" }],
  ["githubConnection", (api) => api.githubConnection(), "GET", "/api/v1/github/connection", undefined],
  ["connectGitHub", (api) => api.connectGitHub({ clientId: "Iv1.0123456789abcdef", broker: "https://auth.example.com" }), "POST", "/api/v1/github/connection", { clientId: "Iv1.0123456789abcdef", broker: "https://auth.example.com" }],
  ["disconnectGitHub", (api) => api.disconnectGitHub(), "DELETE", "/api/v1/github/connection", undefined],
  ["listCalls", (api) => api.listCalls("b", { limit: 5 }), "GET", "/api/v1/books/b/autopilot/calls", undefined, "?limit=5"],
  ["readCallTask", (api) => api.readCallTask("b", "activity_1"), "GET", "/api/v1/books/b/autopilot/calls/tasks/activity_1", undefined],
  ["readCallText", (api) => api.readCallText("b", "activity_1-0001", { field: "user" }), "GET", "/api/v1/books/b/autopilot/calls/activity_1-0001/text", undefined, "?field=user"],
  ["keepCallTask", (api) => api.keepCallTask("b", "activity_1", true), "PUT", "/api/v1/books/b/autopilot/calls/tasks/activity_1/keep", { pinned: true }],
  ["deleteCalls", (api) => api.deleteCalls("b"), "DELETE", "/api/v1/books/b/autopilot/calls", undefined],
];

test("every call goes straight to its route as it was given: the client never asks the server's features first, and never refuses a call itself", async () => {
  for (const [name, call, method, path, body, search = ""] of CALLS) {
    const server = fakeServer();
    await call(clientOf(server));
    assert.deepEqual(server.log, [{ method, path, search, body }], name);
  }
});

test("a refusal is the server's own: the client passes on its status and its code", async () => {
  const server = fakeServer(() => Response.json({ code: "invalid_request", message: "Unknown key: design." }, { status: 400 }));
  const error = await clientOf(server).startAutopilot("b", { design: true }).then(() => null, (failure) => failure);
  assert.ok(error instanceof engine.ServerRequestError, String(error));
  assert.deepEqual([error.status, error.code, error.message], [400, "invalid_request", "Unknown key: design."]);
  assert.deepEqual(server.log.map((request) => request.path), ["/api/v1/books/b/autopilot/start"], "the start itself was sent");
});

test("the old flows and the negotiation of features with older servers are not part of the engine any more; the capabilities of a server with git are", () => {
  const removed = [
    "MIN_SUPPORTED_SERVER_API", "MAX_SUPPORTED_SERVER_API", "serverCompatibility", "announces", "CAMPAIGN_FEATURES", "REVIEW_TARGET_FIELDS",
    "SERVER_FEATURE_AUTOPILOT_CONTROLS", "SERVER_FEATURE_AUTOPILOT_RULES", "SERVER_FEATURE_AUTOPILOT_FROZEN", "SERVER_FEATURE_AUTOPILOT_RETRY",
    "SERVER_FEATURE_AUTOPILOT_AUTO_RESUME", "SERVER_FEATURE_AUTOPILOT_OUTLINE_BRIEF", "SERVER_FEATURE_GITHUB_CONNECTION", "SERVER_FEATURE_AUTOPILOT_CALLS",
    "SERVER_FEATURE_AUTOPILOT_OUTLINE_APPLY", "SERVER_FEATURE_AUTOPILOT_REVIEW_BOOK", "SERVER_FEATURE_AUTOPILOT_REVIEW_POLICY", "SERVER_FEATURE_AUTOPILOT_REVIEW_TARGETS",
    "SERVER_FEATURE_AUTOPILOT_PLANNING_GATES", "SERVER_FEATURE_AUTOPILOT_REVIEW_BOOK_ROUND", "SERVER_FEATURE_AUTOPILOT_WILDCARDS", "SERVER_FEATURE_AUTOPILOT_WILDCARDS_DESIGN",
    "SERVER_FEATURE_AUTOPILOT_DESIGN", "SERVER_FEATURE_BIBLE_DECISIONS", "SERVER_FEATURE_AUTOPILOT_ANNOTATIONS", "SERVER_FEATURE_AUTOPILOT_DESIGN_COMPLETE",
    "SERVER_FEATURE_SYNOPSIS_MERGE", "SERVER_FEATURE_AUTOPILOT_DESIGN_REVIEW", "SERVER_FEATURE_AUTOPILOT_DESIGN_FINAL_DECISION", "SERVER_FEATURE_DESIGN_REVIEW_REWRITE",
    "SERVER_FEATURE_DESIGN_FINDINGS_SOLUTIONS", "SERVER_FEATURE_DESIGN_FINDINGS_RESOLVE", "SERVER_FEATURE_EDITORIAL_RUNS", "SERVER_FEATURE_FINAL_DECISION_IN_ROUNDS",
    "SERVER_FEATURE_MCP", "SERVER_FEATURE_MCP_OAUTH",
    "serverSupportsAutopilotControls", "serverSupportsAutopilotRules", "serverSupportsFrozenChapters", "serverSupportsAutopilotRetry", "serverSupportsAutopilotAutoResume",
    "serverHasOutlineBrief", "serverSupportsGitHubConnection", "serverHasCalls", "serverSupportsOutlineApply", "serverSupportsReviewBook", "serverSupportsReviewPolicy",
    "serverSupportsReviewTargets", "serverSupportsPlanningGates", "serverSupportsReviewBookRound", "serverSupportsWildcards", "serverSupportsDesignWildcards",
    "serverSupportsDesign", "serverSupportsDecisions", "serverSupportsAnnotations", "serverSupportsDesignComplete", "serverSupportsSynopsisMerge",
    "serverSupportsDesignReview", "serverSupportsDesignFinalDecision", "serverSupportsDesignReviewRewrite", "serverSupportsFindingsSolutions",
    "serverSupportsFindingsResolve", "serverSupportsEditorialRuns", "serverHasFinalDecisionInRounds", "serverSupportsMcp", "serverSupportsMcpOAuth",
    "asksReviewQuality", "asksReviewBookRound", "asksWildcards", "asksDesignWildcards", "asksReviewTargets", "asksDesignReview", "asksDesignFinalDecision",
    "asksReviewRewrite", "asksEditorialRuns",
  ];
  assert.deepEqual(removed.filter((name) => name in engine), [], "nothing of it is exported");
  for (const method of ["chooseDesignPitch", "decideDesignFinding", "applyDesignProposals"]) assert.equal(method in engine.NarrariumServerClient.prototype, false, method);

  assert.equal(engine.SERVER_FEATURE_GITHUB, "github");
  assert.equal(engine.SERVER_FEATURE_GITHUB_CONFLICTS, "github-conflicts");
  assert.equal(engine.serverSupportsGithubConflicts({ features: [engine.SERVER_FEATURE_GITHUB, engine.SERVER_FEATURE_GITHUB_CONFLICTS] }), true);
  assert.equal(engine.serverSupportsGithubConflicts({ features: [] }), false, "a server without git announces neither");
});
