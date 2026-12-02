# Checkpoints: every AI reply saved as it arrives

How each AI reply is saved as it arrives, and reused when a run resumes.

Decision D13 of `plans/consolidation.md`; the code is `packages/engine/src/checkpoints/journal.ts` (`CheckpointJournal`), used by the autopilot's runner and by the driver of the editorial runs.

## One file per reply

A step of the autopilot, or a phase of an editorial run, may make several AI calls before its result is saved. Each reply is saved in the book's repository as soon as it completes, as a create-only file of its own:

| Where | Path |
|---|---|
| An autopilot step | `autopilot/checkpoints/<scope>/<requestId>.json` |
| A phase of a standalone editorial run (driven by `driveEditorialRun`) | `editorial/runs/<runId>/checkpoints/<scope>/<requestId>.json` |

- `<scope>` is the first 16 hex digits of the SHA-256 of the key of the step (`checkpointScopeOf`): the autopilot's task key, or the planned phase of the run.
- `<requestId>` is the logical request: `aiRequestIdOf` of `<namespace>/<folder>/<label>#<occurrence>/<prompt hash>`, where the namespace is the book's id for the autopilot and the run's id for an editorial run (see [AI retries](ai-retries.md#request-ids-and-the-trace-of-the-attempts)). It is recomputed from the step, the call and the prompt, so nothing is written before a call to find its reply again.
- The file (`type: ai-reply-checkpoint`, `version: 1`) holds `requestId`, `label`, `occurrence`, `promptHash`, `capability`, `writer` (the run), `activityId`, `at`, `ms` and the `response`: the text, the structured value, the model, the provider, the integration, the usage, the cost and its currency, and how many requests the call made. **Never the prompt, a header, an address or a key.**
- `promptHashOf` hashes the instructions, the text or the messages, and the tool the call must answer with: not the route, the model or the limits. A reply to the same prompt is the same work, also after a change of model.

The replies of calls made at the same time are written one write after the other (a write carries every reply that completed meanwhile), each write tried 3 times with a growing wait. Before every write the journal asks whether it may still write: a run that lost its lease, or was cancelled, writes nothing more.

## When the step is saved

The commit that completes the step removes its reply files (each expected as it was read) and counts their cost once, with the step. Replies left by an earlier execution that are not reused are removed by the next commit that saves a step, and what they cost is counted then. Resetting the autopilot removes every file under `autopilot/checkpoints/`.

In the conflicts of a book on the personal server with GitHub, the checkpoint folders (`autopilot/checkpoints/…` and `editorial/runs/<run>/checkpoints/…`) are the autopilot's own files: a conflict in them is never put to the author (see [Autopilot spec](autopilot-spec.md#where-it-runs)).

## When a run resumes

A step executed again (after a crash, a pause, a save that failed, a provider that was down) opens the journal of its folder first:

- a call whose request id and prompt hash match a saved reply takes that reply: **no new request, nothing billed now** (insight `repliesReused`, activity field `replayed`);
- a call with another prompt is made again;
- a reply that was on its way when the process stopped cannot be found again: the call is made again, and the step records it as possibly billed twice (insight `possibleDuplicateBilling`, activity field `possibleDuplicates`, `stats.possibleDuplicateCalls` for the run). Narrarium never claims that a call happened exactly once.

## Pauses that keep the work

| Code | When | What the author does |
|---|---|---|
| `aiExhausted` | Every integration of the route failed as its retry policy allows (see [AI retries](ai-retries.md#when-every-candidate-failed)) | **Resume**: the step starts again from the call that failed, with the replies already saved. |
| `persistenceFailed` | The book's store could not save the step or one of its replies (error kind `persistence`) | **Resume** once the storage answers: the saved replies are reused, the reply held in memory is asked again. |

Both are `paused` states with `lastError.code`, never failures that end the run. An editorial run whose agent cannot be reached waits in `awaiting_agent` (stop code `agent_unavailable`); driving it again, or `resumeEditorialRun`, asks only that participant again.

## Two drivers never run one step

- **The autopilot** holds the book with its lease (`runner`, heartbeat); another host does not drive a book whose lease is fresh.
- **A standalone editorial run** has a lease of its own (`EditorialRunState.lease: { owner, heartbeatAt }`, stale after 20 minutes, `EDITORIAL_LEASE_STALE_MINUTES`): another driver gets `EditorialRunBusyError` and writes nothing. In the web app a run of an alternative is also driven under a Web Lock (`narrarium:sandbox-run:<book>:<run>`), so two tabs of one browser never drive it together.
- **Creating a run twice.** `createEditorialRun(…, { idempotencyKey })` and the MCP tool `editorial_start` with `idempotencyKey` derive the run id from the key: a second request with the same key returns the run that exists instead of creating another one.

## What the author sees

- **The band of the Autopilot page** says **Last saved** with the time and what it was: a reply of the step in progress (with how many are saved so far) or the step itself, and where it is: on this device, on the server, synced to GitHub, or that the last sync with GitHub failed. While the storage does not answer it says how many replies are held in memory. The engine sends a `checkpoint` event after every write (`AutopilotCheckpointInfo`), and `summary.checkpoint` carries the last one for a client that connects later.
- **The history** says how many replies were reused, and how many requests may have been billed twice.
- **The error panel** of a paused run says what happened and that what it received is kept.

## FAQ

**Do the reply files fill my repository?** They live only while their step is not saved: the commit that saves the step removes them. On GitHub each reply is a commit of its own until then.

**I changed the model and resumed: was the reply asked again?** No. A saved reply with the same prompt is reused whatever model made it: it is work already paid for.

**Why does the page say a request may have been billed twice?** The run stopped after the provider was asked and before the reply was saved. The provider may have billed that request; the run had to ask it again.
