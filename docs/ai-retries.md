# AI retries, fallbacks and request ids

How every AI request of Narrarium is asked again, passed to a fallback, or stopped, and how its attempts are traced.

The rules live once in the engine's client (`packages/engine/src/ai/retry.ts`, `ai/fetch-client.ts`). The Copilot, the autopilot, the editorial runs, the Writing and Scripting requests and the personal server all ask the same client, and none of them repeats what the client already repeated (decision D12 of `plans/consolidation.md`).

## The policy

A failure of the moment is asked again of the **same integration**, after a wait, as its retry policy says. Only then does the next candidate of the route the author wrote get the request, with its own policy.

| Value | Default | Limits | Meaning |
|---|---|---|---|
| `retries` | 3 | 0–10 | Requests after the first one to the same integration: 3 makes at most 4. 0 turns the retries off. |
| `waitMs` | 5000 | 0–120,000 | The wait before each retry (`fixed`), or before the first one (`exponential`). |
| `strategy` | `fixed` | `fixed`, `exponential` | `exponential` doubles the wait at each retry, up to `maxWaitMs`. |
| `maxWaitMs` | 60,000 | 0–120,000 | The longest wait of the exponential strategy. |
| `jitter` | `false` | | Each wait moves by up to a quarter either way, so that clients that failed together do not come back together. |

- `DEFAULT_AI_RETRY_POLICY` and `AI_RETRY_LIMITS` hold these numbers. A configuration that says nothing gets the defaults, so no settings migration is needed.
- **Where it is set.** The global policy is `aiRetryPolicy` in the app settings (`AiRuntimeConfig.retryPolicy` for the engine). An integration may override some of the values with its own `retryPolicy`, whether it is a primary or a fallback. `effectiveAiRetryPolicy(config, integration)` resolves the policy one value at a time and says where each value comes from (`default`, `global`, `integration`).
- **In the app.** AI Router → routing options → **Retries before the fallback**: retries, wait, strategy, longest wait, jitter, **Reset to defaults**. It warns when the waits cannot fit the total routing time (`aiRetryPolicyProblems`, problem `beyond-routing-time`). Each integration of AI Integrations has **A retry policy of its own**: off, it inherits the AI Router's policy; on, the values written there win for that integration.
- **Normalisation.** `normalizeAiRetryPolicy` keeps only valid values: whole numbers clamped to the limits, a known strategy, a boolean jitter. Anything else is dropped, so the value is inherited.
- **On the personal server.** The policy travels with the AI configuration the app sends (`pickAiRuntimeConfig` keeps `retryPolicy` and each integration's override), and the server's runs use the same client.

## What is retried

`classifyAiFailure(error)` reads every failure into one of four classes:

| Class | Failures | What happens |
|---|---|---|
| `transient` | HTTP 408, 429 and every 5xx except 501 and 505; a timeout of the start or of the silence of a stream; a failure the client marks `transient` (the network, a stream that stopped, a reply that could not be read); a connection the SDK or `fetch` could not make | Asked again of the same integration, as its policy allows. |
| `permanent` | Any other status (400, 401, 403, 404, 422…); a reply cut by its output limit; a timeout of the routing time or of the total time of a request; an empty reply; anything unclassified | Never asked again of the same integration. The next candidate of the route gets it. |
| `rejected` | A reply the client refused (`AiReplyRejectedError`) | Never a technical retry: repairing it is the caller's work (`cause: "repair"`). |
| `cancelled` | An abort: the author's Stop, a pause, a cancel | Nothing follows: no retry, no fallback. |

A permanent failure goes to the next integration because the author configured that route: the route is the authorisation. A cancel never falls back.

### The wait before a retry

- `aiRetryWaitMs(policy, retry)`: `waitMs` for `fixed`; `waitMs · 2^(retry−1)` up to `maxWaitMs` for `exponential`; with `jitter`, a factor between 0.75 and 1.25.
- `planAiRetryWait` never waits less than the provider's `Retry-After` (`retryAfterMs`).
- The first attempt of a call is never cut. Retries and fallbacks are bounded by the routing time (`maxTotalDurationMs` of the routing options): a wait that would use all of what is left is not made.
- Without a routing time, a `Retry-After` longer than 120 s (`AI_RETRY_LIMITS.maxWaitMs`) is not waited for.

### Why a candidate is not asked again

Every failed attempt that its candidate does not repeat says why (`noRetry`, `AiNoRetryReason`):

| `noRetry` | Meaning |
|---|---|
| `exhausted` | The policy's retries were all made. |
| `disabled` | The policy has no retries. |
| `permanent` | The failure is not of the moment. |
| `rejected` | The client refused the reply. |
| `streamed` | Part of the reply had already reached the caller (`onText`, `onStructuredText`). A caller whose listeners can take a restart says `restartableStream: true`, and then the text so far is replaced, never added to. |
| `retry-after-beyond-deadline` | The provider asked to wait longer than the routing time leaves (or longer than 120 s without one). |
| `out-of-time` | The wait would end after the routing time. |

## When every candidate failed

When every integration of the route was asked, and asked again as its policy allows, the client throws the **last** provider error of the chain, keeping its class and everything it says, marked with `chainExhausted: true`, `attempts` (every request, `AiChainAttempt`) and `requestId` (`markAiChainExhausted`). `isAiChainExhausted(error)` and `error instanceof AiChainExhaustedError` recognise it, also after it crossed a boundary such as the personal server. A refused reply, a cut reply and a cancel are never marked: the first two are the caller's to repair, the last one is the author's.

What each host does with it:

- **The autopilot** pauses in a recoverable state: run-ended code and `lastError.code` `aiExhausted`. The step keeps the replies it already saved, and **Resume** goes on from the call that failed (see [Checkpoints](checkpoints.md)). With «Retry later» on (`options.longRetry`, see [Autopilot spec](autopilot-spec.md#retries)), a transient failure waits for it instead.
- **An editorial run** waits for the agent: status `awaiting_agent`, stop code `agent_unavailable`. It is never failed for it; driving it again (or `resumeEditorialRun`) asks only that participant again.
- **The Copilot** shows the error to the author.

### What the autopilot still repeats itself

The client's retries replace the old quick retry of a step after an exhausted chain, the Copilot's private retries and the editorial immediate re-run. The autopilot's runner still repeats a step itself only for failures that the client does not handle:

- a reply that could not be used (`AiReplyRejectedError`, a structured reply that cannot be read): once, with the reason;
- a reply cut while the model only reasoned: once, with a larger output limit (×3);
- a failure from elsewhere (the book store, a host): once;
- a conflict on the book (it changed during the step): up to twice, on the latest version;
- an AI port that does not mark its errors (not the engine's client): up to three times, waiting about 4, 12 and 36 s.

A store that could not save the step, or its replies, pauses the run with `persistenceFailed` (error kind `persistence`).

## Request ids and the trace of the attempts

Every call carries a logical request id, the same on every attempt of the call (retries and fallbacks included), and never sent to the provider.

- **The trace.** `AiRequest.trace` (`AiRequestTrace`) says `requestId` or `requestKey`, `runId`, `round`, `step`, `agent`, `family` and `origin` (`autopilot`, `editorial`, `copilot`, `chat`, `mcp`, `manual`…).
- **The id.** `resolveAiRequestId`: the id the trace gives (when it is safe for a file name), else `aiRequestIdOf(requestKey)` (`req_` and 16 hex digits, the same for the same key in every host, so that a resumed request keeps its id), else a new one.
- **Each attempt** (`onAttempt`, `onAttemptEnd`, and the records of the calls) carries:
  - `requestId`;
  - `cause`: `first`, `retry`, `fallback` or `repair`;
  - `candidateAttempt`: which request to this candidate it is, from 1;
  - for a retry, `retry: { number, of, reason, waitedMs, after }`;
  - for a failure, `failure` (the class above), `retryWaitMs` when the candidate is asked again, `noRetry` when it is not;
  - `cachedReported`: `false` when the provider's usage said nothing about cached tokens (then `cachedInputTokens: 0` means unknown, never zero);
  - the trace fields.
- **The response** says its `requestId` and how many `attempts` it took.
- **What a host shows** before a retry (`AiRetryNotice`): the request, the candidate, which retry of how many, the wait and the reason (a status, `timeout`, `stream`, `network`…), never the provider's words. The Copilot tells the chat once for each retry (`assistant/retryNotice.ts`, `retryNoticeText`); the autopilot's band says «attempt N/M», which counts the candidates of the route, with «retry k/R» for the retries of one candidate.
- **Redaction.** Addresses in errors and records lose their credentials, the query parameters `code`, `secret`, `client_secret`, `password`, `pwd` and `authorization` included.

## Media

Images and voice do not use the chat client: the OpenAI SDK is told never to retry (`maxRetries: 0`), and `retryWithPolicy` applies the same policy to each candidate of their route (a `Retry-After` in the error's headers is honoured, a permanent failure goes to the next candidate, an abort ends a wait at once).

## The tasks of the AI Router

Each agent family has its own task (capability) in the AI Router. A task without a route of its own follows another one (`AI_CAPABILITY_FOLLOWS`, `aiCapabilityChain`), so a setup made before the task existed keeps working:

| Task | Asked for | Follows |
|---|---|---|
| `brainstormer` | The Brainstormer of the editorial runs, a Synopsis entry from a prompt, the Brainstormer of a merge | `autopilot` |
| `ghostwriter` | The Ghostwriter of the editorial runs (prose) and of the Writing requests | `autopilot` |
| `script` | The Ghostwriter in Scripting (a Script from a design, prose from a Script) | `default` |
| `merge` | The version C of a merge | `default` |
| `provocateurs` | The Provocateurs | `wildcards` → `review` |
| `guardians` | The Guardians | `wildcards` → `review` |
| `auditors` | The auditors of the editorial runs (an auditor that names its own task keeps it) | `review` |
| `researchers` | The planning and the synthesis of a research (never its web requests) | `deep-research` |
| `brainstorming` | Brainstorming (the Copilot's mode) | `copilot` |
| `wildcards` | The room of the autopilot's plateau breaker | `review` |

In the app the AI Router shows `brainstormer`, `ghostwriter`, `provocateurs`, `guardians`, `auditors` and `researchers` in the group **Editorial team**, and `script` and `merge` in **Copilot and actions**. A model the author allows for the followed task is allowed for the follower too, not the other way round.

## FAQ

**Why does a failing model take 15 seconds before the fallback answers?** The default policy asks the same integration three more times, five seconds apart. Lower `retries` or `waitMs` in **Retries before the fallback**, or give the integration a policy of its own.

**A 401 is not retried. Is that a bug?** No. Credentials, invalid requests and capabilities a model does not have are permanent: the same integration would refuse again, so the next one of the route is asked at once.

**Can a retry make the provider bill twice?** Yes. Every attempt is a request the provider may bill, also when it failed; every attempt is recorded with its own cost. See [Checkpoints](checkpoints.md) for what happens when a run stops between a reply and its save.

**Why did the Copilot's text start over?** The Copilot asks with `restartableStream`: a reply that stopped halfway is asked again, and what was shown is replaced by the new reply, never added to.
