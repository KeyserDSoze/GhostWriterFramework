# Editorial Engine (editorial runs)

An **editorial run** is the one loop in which the agents of Narrarium work together on one part of a book or of a saga: its description, its Synopsis, the design of a chapter or of its scenes, the Script of a scene or of a chapter, the prose of a scene or of a chapter, a review, the resolution of findings, or the comparison of versions. Round after round a version is made, every participant the author chose examines it on its own, and the Director decides.

The autopilot decides **what** is worked on and **when**; the editorial engine decides **how** the agents work together. A run returns versions, decisions and proposals. Nothing it makes changes the active files of the book unless the run's policy allows it (see [End of a run](#end-of-a-run)).

The engine lives once in [`narrarium-engine`](../packages/engine/README.md) (`src/editorial/`). The web app, the autopilot and the MCP endpoint of the personal server call the same code. See also [Environments](environments.md), [The editorial team](team.md), [Researchers](researchers.md), [Auditors](auditors.md), [Editorial memory](editorial-memory.md), [Merge and compare](merge-and-compare.md), [Checkpoints](checkpoints.md), [Narrative network](narrative-network.md) and [Sagas](sagas.md).

## Presets

A preset is not a separate implementation. It sets up the one loop for a kind of work: who makes the version, what the version is, who examines it by default and how many rounds it has. A preset never removes a participant the author selected; the planner says why it skips any participant.

| Preset | Label in the app | Scopes | Version made by | Version (payload) | Modes (default first) | Rounds by default |
|---|---|---|---|---|---|---|
| `saga-overview` | Overview of the saga | saga | Brainstormer | `overview` | create, complete, review, refine, rewrite, evaluate | up to 2 |
| `saga-design` | Synopsis of the saga | saga | Brainstormer | `synopsis` | create, complete, review, refine, rewrite, evaluate | up to 3 |
| `saga-review` | Review of the saga | saga | nobody | `review-plan` | evaluate, review | exactly 1 |
| `brainstorm` | Brainstorming | saga, book, chapter, scene | Brainstormer | `proposal` | refine, create, review, evaluate | up to 2 |
| `book-overview` | Description of the book | book | Brainstormer | `overview` | create, complete, review, refine, rewrite, evaluate | up to 2 |
| `synopsis` | Synopsis of the book | book | Brainstormer | `synopsis` | create, complete, review, refine, rewrite, evaluate | up to 3 |
| `chapter-design` | Design of a chapter | chapter | Brainstormer | `chapter-design` | create, complete, review, refine, rewrite, evaluate | up to 2 |
| `scene-design` | Scenes of a chapter | chapter | Brainstormer | `scene-plan` | create, complete, review, refine, rewrite, evaluate | up to 2 |
| `scene-writing` | Write a scene | scene, paragraph | Ghostwriter | `prose` | create, review, refine, rewrite, evaluate | up to 2 |
| `chapter-writing` | Write a chapter | chapter | Ghostwriter | `prose` | create, review, refine, rewrite, evaluate | up to 2 |
| `book-review` | Review of the book | book | nobody | `review-plan` | evaluate, review | exactly 1 |
| `finding-resolution` | Resolve findings | finding, chapter, scene, paragraph, book | Ghostwriter | `resolution` | resolve, evaluate | up to 2 |
| `version-comparison` | Compare versions | saga, book, chapter, scene, paragraph | nobody | `comparison` | compare | exactly 1 |
| `scene-scripting` | Script of a scene | scene, paragraph | Ghostwriter | `script` | create, complete, review, refine, rewrite, evaluate | up to 2 |
| `chapter-scripting` | Scripts of a chapter | chapter | Ghostwriter | `script` | create, complete, review, refine, rewrite, evaluate | up to 2 |

- The participants a preset calls by default:
  - The design presets call the Brainstormer, the Provocateurs, the Guardians, the simulated readers, the auditors and the Director. `scene-design` calls no readers.
  - The writing presets add the Ghostwriter to those.
  - The Scripting presets call the Brainstormer, the Provocateurs, the Guardians, the Ghostwriter, the readers, the auditors and the Director, and discuss first (`flow: "discuss-first"`): the Brainstormer ideates, each Provocateur provokes and each Guardian guards **before** the Ghostwriter writes the Script; only the readers (on the Script's rubric) and the auditors review it. In `evaluate` mode they judge the Scripts as they are and nothing is written. See [Script format](script-dsl.md#proposals-of-scripts).
  - The review presets call the same participants without anyone who makes a version.
  - `brainstorm` calls the Brainstormer, the Provocateurs, the Guardians and the Director.
  - `finding-resolution` calls the Ghostwriter, the auditors and the Director.
  - `version-comparison` calls the readers, the auditors and the Director.
- What the readers read:
  - In most presets they read the version.
  - In `saga-review` and `book-review` they read the summaries of the story.
  - In `version-comparison` they read the versions being compared. That preset needs at least two versions made by earlier runs.
- Every preset is finalized with the policy `never` unless the author or a layer chooses another.

### Modes

| Mode | Label in the app | What it does |
|---|---|---|
| `create` | Create | Makes it from nothing, or from the author's notes. |
| `complete` | Complete | Fills in what is missing and keeps what exists. The writer is told to keep every existing part exactly as it is. The end of the run makes drafts only for the missing entries, the empty fields of a design and a missing description: an entry the author wrote is never rewritten. |
| `review` | Review | Judges what exists and improves it where it needs to. |
| `refine` | Refine | Improves what exists without turning it upside down. |
| `rewrite` | Rewrite | Writes it again, keeping only what must stay. |
| `evaluate` | Evaluate only | Judges what exists. No version is made. |
| `compare` | Compare | Compares versions. No version is made. |
| `resolve` | Resolve | Fixes the findings with the smallest changes. |

`evaluate` and `compare` make no version, so such a run has no materializer.

### A design is a plan

- A `chapter-design` version is refused and asked again when:
  - its entry is longer than 3,000 characters (that is prose, not a plan);
  - it writes out more than three lines of dialogue. Dialogues are intentions: who speaks, what each wants or hides, what passes.
- A `scene-design` run on a written chapter that has no plan starts from the chapter's scenes, each with its stable id (its uid, otherwise its file). The end of the run says which scenes the new plan adds, removes and reorders. The text of a removed scene stays until the author chooses.

## Configuration

The configuration of a run is resolved from layers: the engine's defaults, then the author's account, the saga, the book and the run's own request. For every value it records the layer it came from. A value outside its limits is a problem that refuses the start; a value is never clamped in silence.

| Setting | Default | Limits |
|---|---|---|
| `rounds.count` | the preset's | 1–10 |
| `rounds.mode` | the preset's | `up-to` or `exact` |
| `rounds.forceFinalDecision` | `false` | |
| `rounds.readerRounds`: the first rounds in which the readers read | every round | 0–10 |
| `participants.brainstormer` | `brainstormer:main` when the preset designs | a Brainstormer profile id |
| `participants.ghostwriter` | none | a ghostwriter slug. The run's prose is written by the Ghostwriter it names, when that profile exists; otherwise by the one the scene, the chapter or the book selects, as for any writing. |
| `participants.provocateurs` | `devils-advocate`, `cliche-hunter` when the preset calls Provocateurs | at most 16 |
| `participants.guardians` | `authors-advocate`, `weaver` when the preset calls Guardians | at most 16 |
| `participants.guardianDialogue`: the Guardians answer the Provocateurs (phase `counter`) | `false` | |
| `participants.readers` | none | at most 40 |
| `participants.readerIdeaReview`: the readers vote on the ideas of the round | `false` | |
| `participants.auditors` | none | at most 40 |
| `participants.director` | `director:main` | |
| `participants.researcher`: the Director may ask for research | `false` | |
| `targets.score`: the score that approves a version | 8 | 1–10 |
| `targets.criteria`: target scores per criterion of the level's rubric | none | at most 20, each 1–10 |
| `targets.readers`: the readers' gate (`average`, `minVotes`) | none | average 1–10 |
| `apply` | the preset's (`never`) | `never`, `ask`, `delegate`, `replace` |
| `limits.maxCalls`: the model calls of the run | 200 | 1–5000, or `null` for no limit |
| `limits.maxRetries` | 1 | 0–3 |
| `limits.concurrency` | 3 | 1–8 |
| `limits.maxCost`, `limits.currency`, `limits.maxInputTokens`, `limits.maxOutputTokens`, `limits.maxMinutes` | none | optional (absent: no limit) |
| `research.maxRequests` | 2 | 0–10 |
| `research.depth` | `medium` | `low`, `medium`, `high` |
| `research.factsBlocking`: a version that rests on an unverified fact is not approved (`needs_human`) | `false` | |
| `objective`: what the author wants, in their own words. Every agent receives it. | | at most 4,000 characters |
| `assumes`: Synopsis drafts the run takes as a hypothesis | none | at most 20 |

`limits.maxMinutes` counts the time the run's calls took, not the time on the clock.

**No limit on the calls.** A request that says `limits.maxCalls: null` asks for no limit on the model calls of the run; a request that says nothing gets the default, 200, and a number is that limit (a whole number from 1 to 5000: `0`, `5001` and `1.5` are refused, never clamped). The resolved configuration of a run with no limit has no `limits.maxCalls`, like the other optional limits (`editorialCallsLimit(limits)` reads it: a number, or `undefined`), and a run saved without one is read as a run with no calls limit; a run saved with a number keeps it. Such a run is never stopped, skipped or held back for its calls, and its estimate is never `overLimit`; it stops only by its rounds, the Director's approval or convergence, the other limits (`limits.maxCost`, the tokens, `limits.maxMinutes`) and the budget of the autopilot. A research of the Director gets no calls ceiling from the run (the researcher's own limit holds), and the Director is told «Calls of the run: N (no limit)». The launcher's **Calls at most** field and the MCP tool's `noCallLimit` ask for it.

**The Brainstormer's profile.** The run speaks with the Brainstormer the book selects (`participants.brainstormer`: `brainstormer.md`, or `brainstormers/<slug>.md`). A profile that cannot be read as it is written (YAML that does not parse, a value that is not understood, a selected file that is missing) refuses the run when it is created, and fails a step of the Brainstormer, rather than letting another voice speak in its name (`brainstormerProfileProblem`).

The names of schema 1 are still read: `participants.sentinels` is read as `participants.guardians`, and `participants.weaver: true` adds the Guardian `weaver` (`false` removes it). A configuration that uses them says so in `deprecations`. See [The editorial team](team.md#in-the-editorial-runs).

**Rubrics.** The simulated readers score the version criterion by criterion, with a reason, on the rubric of its level (`editorial/rubrics.ts`): the Design's (`DESIGN_READING_CRITERIA`: interest, coherence, structure, stakes, character arcs, promises, originality, emotion), the Writing's (`PROSE_READING_CRITERIA`: engagement, voice, clarity, rhythm, dialogue, show don't tell, emotion, consistency) or the Scripting's nine (`SCRIPT_READING_CRITERIA`). A criterion left out is asked again, never invented. A target of `targets.criteria` is reached only when the readers' average for the round's version (else the Director's own score of it) reaches it, an unknown score never does, and the Director's approval counts only when every target is reached; the fit with the Constitution is the Director's alone (`constitution`).

### Editorial squads (the lineups of the team)

The old *Run presets* (`EditorialRunTemplate`, `editorial/templates.ts`) are gone. Their place is taken by **editorial squads** (`packages/engine/src/squads/`, see [Team](team.md#editorial-squads)): a named lineup per family of work (design, scripting, writing) with two lineups, `create` and `validate`, stored in the book (`editorial/squads/<id>.yml`, `_defaults.yml`). An editorial squad is never a second contract: `resolveSquadLineup` expands it against the roster of the book (the `auto` readers and auditors, the profiles that are missing or switched off dropped and said) and `lineupToEditorialRequest` makes the `EditorialRunRequest` the engine resolves like any other (`resolveEditorialConfig`). A create stage asks for `apply: ask`; a validate stage is a `review` run, `delegate` when the Director decides. `describeRound` says the round in plain words (English and Italian) with the estimate. The saved run presets of an account are not migrated; the account key `editorialTemplates` is ignored.

### The readers' gate (`targets.readers`)

`targets.readers = { average, minVotes? }` (average 1–10, `minVotes` a whole number up to the number of readers, default 1) adds a gate to the Director's approval: the average of the valid votes of the readers who read the round's version must reach `average` with at least `minVotes` votes. A reader's vote is its `score`, or the mean of its criteria when it voted per criterion; an unknown average (nobody voted) never approves, and a miss by a hair is not rounded up. A run with the gate needs at least one reader (a configuration problem otherwise; an editorial squad with no readers simply has no gate). With the gate the readers also read the **last** round, even beyond `readerRounds`, because a version nobody read cannot reach their average; the estimate counts that reading. The Director is told the gate in its decision and the next version what the readers found short (`editorialReadersShortfall`: «The readers' average is 9.1; the target is 9.5»); a run that ends short says so (stop code `readers`).

### Payload hooks

`editorial/hooks.ts` (`registerPayloadHooks(kind, hooks)`, `payloadHooks(kind)`) lets one level change a step of the loop without editing `steps.ts`: `readerTool(base)`, `readReader(value, reader, base)`, `directorBlock(state, round)`, `materializerRules(config, round)` and `materializeSegments(context)` (the version made in several calls, returning a `MaterializerReply` the loop then writes as the candidate). A kind with no hooks behaves exactly as before. The Scripts' per-scene votes and the prose's segmented materialize are the users.

### Human inputs

A run may work from the author's notes and from the feedback of real readers (`inputs`):

- `inputs.annotations` reads the notes of `annotations/chapters/<slug>.yml` that are still open or kept for later. A note with the tag `keep` becomes a protected passage.
- `inputs.feedback` holds up to 40 items. Each item is `{ id, source: author | real-reader, name, text, quote, ref, protect }`:
  - `text` is at most 4,000 characters and `quote` at most 600;
  - `protect` needs an exact `quote`.
- A prose version that loses a protected passage is rejected and asked again.
- Human input is given to the agents exactly as written and labelled as such. It is never given to the simulated readers, and it is never mixed with what they say.

### Hypotheses: drafts of the Synopsis not adopted yet

A run may go on from drafts of the Synopsis the author has not adopted yet (`assumes`, candidate ids). The agents are told that the plan is a hypothesis the author may still reject. What such a run makes depends on that choice (`editorialUpstreamState`, `proseDraftUpstream`):

- **pending** while the drafts wait. Under `delegate` or `replace`, a pending result is not applied: it stays a draft (`ask`).
- **stale** once the author rejects one of the drafts (or keeps the active entry, or the draft is superseded). The result must be made again from the active entry.
- **clear** once every draft is adopted, or when the run assumed nothing.

## A round

A round goes through these phases in order: `[ideate → provoke → guard] → materialize → review → [counter] → [reader-ideas] → decide → [research → redecide] → [final-materialize → final-validate]` (`EDITORIAL_PHASES`).

0. **ideate**, **provoke** and **guard**, only in the Scripting presets: the Brainstormer, then each Provocateur, then each Guardian discuss the work before the version is made.
1. **materialize**: the Brainstormer (design) or the Ghostwriter (Script, prose) makes the version of the round from the previous one and from the Director's decisions.
2. **review**: every selected Provocateur and Guardian (in the presets that do not discuss first), every reader and every auditor examines the version. Each is a call of its own, and nobody sees what the others said. A Guardian is never skipped because an auditor is selected: a Guardian takes part creatively, an auditor checks (see [Auditors](auditors.md)).
   - **counter**, only with `guardianDialogue`: the Guardians answer the Provocateurs, with their proposals and the previous version.
3. **reader-ideas** (only with `readerIdeaReview`, and only in the reading rounds): each reader votes on the ideas of the round, again on its own.
4. **decide**: the Director decides on every relevant idea and finding, says what the next version must do, and may ask for research.
5. **research** and **redecide**, only in the last round: the research the Director asked for is carried out, and the Director decides again with it. Research asked for in an earlier round feeds the next round instead.
6. **final-materialize** and **final-validate**, only in the last round and only with `forceFinalDecision`: the final version is made and checked inside that same round. It is a sub-phase of the last round, never an extra round N+1. It is skipped when the Director approved with no instructions.

Every phase is a batch of independent steps; the driver runs up to `limits.concurrency` of them at a time. The planner is pure: it reads the state and says what comes next, what it skips and why, or that the run stops.

### The Director's decision

The Director replies with:

- a **verdict**: `approve`, `revise`, `blocked` or `needs_author`;
- a **score** from 1 to 10, or an explicit `no_score`. A missing score is never read as 0;
- a decision on each idea and finding, each with a reason: `accept`, `adapt`, `reject`, `defer`, `refine`, `research` or `needs_author`;
- the **instructions** for the next version and what it must **preserve**;
- the **best candidate** observed so far, the **research** it asks for, its **questions** and what is **blocking**.

The best version is not always the last one. When the Director prefers an earlier version to the one the round made, the run records a **regression**: `{ round, candidate, preferred, candidateScore, preferredScore, reason, at }`. The run proposes the best version observed, and the Studio shows the score round by round, the regressions, the best version and the last version.

### Readers stay independent

A simulated reader judges like an audience, not like a member of the room:

- each reader is one call;
- it gets only the version and the story so far (the summaries, for the review presets);
- it never gets the other participants' contributions, the Director's decisions, the author's or the real readers' inputs, or the narrative network.

### Research

The Director may ask for research when the run allows it (`participants.researcher`, `research.maxRequests`). Its decision lists the book's Researchers that are on, with the modes this host serves (and why not the others), and a request is structured: the researcher, the mode (`deep`, `ai-only`, `internal`), the purpose, the period, the place, the constraints, the kinds of source, the output, the depth and a call budget. See [Researchers](researchers.md#who-asks).

- A request is about facts of the world, never about the book. Before it leaves the book it is checked (`researchRequestLeaks`), and it is never sent when:
  - it quotes a secret of the book: its name, its summary or the words of its truth, even inside another sentence;
  - it names a local, private or non-web address.
  The run says why it was not sent.
- The host's `ResearchPort` finds an existing report or runs a new one.
- A report of the Deep Research archive is reused when all of these hold:
  - it covers the question (at least 75% of the words in common);
  - its depth is at least the one asked;
  - it is at most 365 days old;
  - it has sources.
- The Director gets a digest of at most 2,400 characters.
- **Before any call** the request is saved with the decision and the run is committed `awaiting_research`. A research only in the first decision of a round, and the same question only once in a run (otherwise `skipped`). A refused or skipped request takes no slot of `research.maxRequests`.
- **Authorisation.** A researcher with `approval: always` makes the run wait: the request is `needs_approval`, the run `awaiting_human` (stop code `research_approval`), and nothing is asked or finalized until the author chooses in the Studio **Authorise the research** or **Refuse it** (`answerResearchApproval`).
- **Outcomes.** `done`, `reused`, `insufficient`, `failed` (with its cause), `unavailable`, `refused`, `skipped`: the Director reads every outcome and never gets an invented source. A drive that stopped after a report was saved adopts it by request id when it resumes: nothing is asked again, and its cost counts once. With `research.factsBlocking`, an approval over a research that ended without its facts becomes `needs_human` (`facts_unverified`).
- The research's calls, tokens, cost and network requests count in the run's usage and budget.
- **Hosts.** In the web app the port is `src/narrarium-site/src/research/editorialPort.ts`; on the personal server it is the server's own research (`ServerResearch.editorialPort`, with Brave when the owner set its key). Both save every new report in `research/*.md` with `origin: director`, `request_id`, `run_id`, `round`, `step`, `researcher`, the mode, `scope_refs`, `saga`, `reason` and `questions`. The Research page shows where each report comes from and filters by who asked for it.

### When a run stops

| Status | When |
|---|---|
| `cancelled` / `paused` | the author (or the host) asked. A paused run is resumed where it stopped. |
| `needs_human` | the Director's verdict is `blocked` or `needs_author`. |
| `approved` | the score reaches the target and nothing is blocking. With `up-to` rounds this stops the run early; otherwise it is said at the end of the last round. A missing score never approves. |
| `completed_proposed` | `up-to` rounds: the work converged (the version did not change and nothing was accepted). Also when the last round ends without approval. |
| `completed_proposed` or `failed` | the writer failed: `completed_proposed` if a version exists, `failed` otherwise. A failure of the Director is `failed`. |
| `incomplete` | the final version of the forced final decision could not be made. |
| `budget_exhausted` | a mandatory step does not fit the budget. |
| `awaiting_research` | the Director's research is about to run: the request was saved first. |
| `awaiting_human` | a researcher waits for the author's authorisation (`research_approval`). |
| `awaiting_agent` | an agent could not be reached (stop code `agent_unavailable`, also when every integration of its route failed): **Resume** (`resumeEditorialRun`) asks only that participant again, with the replies already saved. |

The statuses `verified` and `superseded` exist in the contract but no code sets them on a run yet.

### Budget, estimate and retries

- **Estimate.** Before it starts, a run shows its calls as an interval (`estimateEditorialCalls`):
  - the fewest assume `up-to` rounds that stop at the first round, with no research and no retry;
  - the most assume every round, every participant, the forced final sub-phase, every research allowed and every retry.
  The host prices the calls with its models: the launcher says **Cost: between … and …** (or **Cost: about …**) with the models and prices of the author's AI settings, compares it with the run's budget (`limits.maxCost`) and says when a task has no price (**Cost: not known**). A book on the personal server is estimated with this browser's settings, and the launcher says the server may use others.
- **Budget.**
  - The Director's decision is reserved first (two more calls for the final sub-phase).
  - An optional reviewer that does not fit is skipped, with the reason.
  - A mandatory step that does not fit stops the run with `budget_exhausted`.
  - With no calls limit (`limits.maxCalls: null`) none of this applies to the calls: nothing is reserved, skipped or stopped for them.
  - An unknown cost stays unknown (`null`), never 0.
- **Retries.**
  - A failure of the moment is retried by the AI client, then passed to the fallbacks of the route (see [AI retries](ai-retries.md)).
  - A reply that cannot be used is asked again inside the same step, with the reason: «Your previous reply was rejected: … Answer again, fixing exactly that.»
  - Other errors are retried by the planner while the attempts are at most `limits.maxRetries`.
- **Checkpoints.** Every reply of a phase is saved as it arrives (`editorial/runs/<runId>/checkpoints/…`, or the autopilot's own folder when the autopilot drives the run): a phase executed again reuses them. See [Checkpoints](checkpoints.md).
- **Commits.**
  - Every step is written with the state of the run, in one commit that expects `run.json` as it was read (compare-and-set). A run interrupted at any point resumes where it stopped.
  - A step that succeeded is never paid for twice: its idempotency key is in `steps`.
- **One driver at a time.** A standalone driver holds the run's lease (`EditorialRunState.lease`, stale after 20 minutes): another driver gets `EditorialRunBusyError` and writes nothing. `createEditorialRun(…, { idempotencyKey })` (and `editorial_start` with `idempotencyKey`) finds the run a lost request created instead of creating a second one.
- **Cancel, pause and resume.** `cancelEditorialRun` ends a run that has not ended, in one commit, and the run keeps everything it made. A paused run waits; `resumeEditorialRun` puts it back in the queue, and the next drive continues where it stopped. A run interrupted in the middle continues from its last committed step.

### What the agents are told

Prompts put the stable part first and the variable part last, so that a provider can cache the prefix. Every call of a role in a run shares the cache key `<runId>/<role>`.

- **The Constitution.** The items of `bible/vision.md` that bind are given as constraints: the author's, the locked ones and those the Director adopted, of the saga and of the book. See [Story Bible](story-bible.md#the-constitution-biblevisionmd).
- **The memory of the room.** The ideas and decisions that matter for the target, ranked. See [Editorial memory](editorial-memory.md).
- **The author's persistent instructions** that apply to the target (`editorial/instructions.md`), in their order, below the Constitution and the locks and above the run's objective. See [Environments](environments.md#persistent-instructions).
- **The narrative network** of the target:
  - the Director, the Brainstormer, the Ghostwriter and the Guardians that know the secrets as the author does (`secrets: author`: the Plot Weaver, the Secrets Guardian) get the author's view;
  - the other examiners get the view of a reader at the target's position;
  - the readers get nothing of it.
  The block has the sections «WHAT THIS CHAPTER MUST PLANT, RECALL OR PAY OFF», «WHAT LEADS HERE» and «WHAT DEPENDS ON THIS CHAPTER», then the projected network as text (at most 6,000 characters). See [Narrative network](narrative-network.md).
- **The saga.** The runs of a volume are told about its saga through the host's `sagaContextProvider`, as one block (`sagaContextBlock`, at most 8,000 characters). The block holds:
  - the saga and the volume's place in it;
  - the saga's locked decisions and the conflicts only the author settles;
  - the volumes;
  - the saga's Constitution;
  - the shared canon.
  The readers are told nothing of it. The web app registers the provider for a saga of the library whose working copy is on the device; the personal server does not register one. See [Sagas](sagas.md).

## Files

| Path | What it is |
|---|---|
| `editorial/runs/<runId>/run.json` | The state of a run: `type: editorial-run`, `schemaVersion: 2` (a file of schema 1 is migrated when it is read, its step keys rewritten), the configuration, the rounds with every contribution and decision, the steps, the usage, the regressions, the proposed version and how it stopped. `runId` is `run-` and 6 to 32 lowercase letters or digits. Read strictly: a file of a later schema is never rewritten. |
| `editorial/runs/<runId>/base.json` | The version the run started from. |
| `editorial/runs/<runId>/cand-r<N>.json` | The version of round `N`. |
| `editorial/runs/<runId>/cand-r<N>f.json` | The final version of the last round, with the forced final decision. |
| `editorial/runs/<runId>/checkpoints/<scope>/<requestId>.json` | A reply of a phase not saved yet. See [Checkpoints](checkpoints.md). |
| `editorial/candidates/synopsis/<id>.md` | A draft of the Synopsis made by a run. See [Editorial memory](editorial-memory.md#versions). |
| `editorial/candidates/script/<id>/` | A proposal of Scripts made by a Scripting run. See [Script format](script-dsl.md#proposals-of-scripts). |
| `editorial/candidates/prose/<id>/` | A proposal of prose made by a run (`candidate.md` and one file per scene, with the hash of what it was made on). Never in `drafts/`. See [Writing](writing.md). |

## Drivers

A run is created first (`createEditorialRun`, one commit) and then driven step by step.

- **The Studio** (Design → Studio, section **Editorial runs**):
  - **New editorial run** opens the launcher: what to work on, how, on what, the objective, the rounds, who takes part, the auditors, the author's notes and real readers' feedback, what happens to the result, the budget (**Calls at most** and **Cost at most**, each optional: empty is no limit, and the run then stops only by its rounds, the Director and the other limits), and the estimate. While the form has a problem the start stays off, and the launcher lists the problems under it (the first five, then «and N more»), each as «field: what is wrong» with a button that moves the focus to that field; the same in «Redo the loop» and in the loops for several chapters.
  - The list shows every run with its status. **Details** shows the rounds, the score trend, the regressions, the versions and how the run stopped. **Continue**, **Resume** and **Cancel the run** act on it. A Scripting run links to its chapter in Scripting (**Compare in Scripting**, `/app/books/:bookId/scripting/<chapter>?run=<runId>`), where its proposal is compared.
  - The web app creates the run in the book, then starts the autopilot to drive it. See the app's guide «Editorial work».
  - A chapter in Scripting has **Start a Scripting run**, which starts a `chapter-scripting` run of that chapter at once, with the voices on for the Scripting and up to two of the book's readers (`startScriptingRun`).
  - Other pages open the launcher prefilled through a link to the Studio (`editorialRunHref`) that names a preset, a chapter, an objective and a mode. The Studio removes them from the address once the launcher is open, and drops what does not fit the book or the preset. The pages that use it:
    - a chapter's page has the chip **Work on it in rounds** (`chapter-writing` in `refine` mode);
    - a card of the Synopsis has **Work on chapter N in rounds with the room** (`chapter-design` in `refine` mode);
    - an issue of the Narrative network has **Start a loop** (`chapter-design` in `review` mode on the issue's chapter, or `book-review` when it spans several chapters) and **Propose a solution** (`finding-resolution` in `resolve` mode), each with the issue as the objective;
    - a record of the Editorial memory has **Make it a run objective** (`chapter-design` when it is about one chapter, otherwise `brainstorm`).
- **The autopilot task `editorial`.**
  - `StartOptions.editorial` is `{ runs, purpose }`, with `purpose` one of `run`, `overview` and `campaign`.
  - The task drives the runs one after the other and records them in `AutopilotState.editorial`: `{ runs, done (at most 50), purpose, startedAt, cursor }`.
  - Each entry of `done` is `{ runId, status, at, message?, scope?, preset? }`: `scope` is the label the run gave its scope ("Chapter 5: The harbour") and `preset` its preset, kept so that the author is told which loops ended (older records have neither, and are read as they are).
  - When they are done, the autopilot stops paused with the code `editorialReady`: the message names the loops that ended (the first three, then «and N more») and how many were approved or need a decision, and the step that ends a run is titled after its scope («Editorial run on “Chapter 5”: finished»). The apps say this state as «Round finished» and send the author to the drafts in the Studio, not as an ordinary pause.
- **MCP** (the `/mcp` of a book on the personal server):
  - `editorial_runs` lists the runs (20 by default);
  - `editorial_run` reads one;
  - `editorial_start` creates a run and starts the book's autopilot on it, as the app does. It takes `preset`, `chapter`, `scene` (for `scene-scripting` and `scene-writing`), `objective`, `mode`, `rounds`, `exact`, `forceFinalDecision`, `provocateurs`, `guardians`, `guardianDialogue`, `readers`, `auditors`, `annotations`, `feedback`, `assumes`, `apply`, `confirmReplace`, `maxCalls`, `noCallLimit`, `targetScore`, `targetCriteria` and `idempotencyKey`; `sentinels` and `weaver` are deprecated aliases. `apply: replace` requires `confirmReplace`. `maxCalls` is a whole number from 1 to 5000; `noCallLimit: true` asks for no limit on the model calls of the run (it sends `limits.maxCalls: null`: the run stops only by its rounds, the Director and the other limits), and `maxCalls` with `noCallLimit` is `invalid_input`. It has no research parameter: the Director's research follows the book's settings.
  - A saga-scoped run started through MCP is scoped to `saga:self`.
- **An alternative of the book** (a sandbox, see [Editorial memory](editorial-memory.md#the-sandbox-editorialsandboxes)). The autopilot drives runs only on the book's own store, so the web app drives the run of an alternative in the page with `driveEditorialRun`, on the alternative's store: everything the run writes goes into the alternative. **Stop** cancels it, and the replies still on their way are not kept. No Deep Research is lent to it, because its reports would be written into the book.

## End of a run

At the end, `finalizeEditorialRun` writes what the run leaves:

- **Memory.** One consultation per round is added to `bible/ideas.yml`, with the key `<runId>:r<round>` and the source `editorial`. The Director's verdicts are mapped as follows: accept → accepted, adapt → adapted, reject → rejected, defer → deferred, refine → refine, research → in_review, needs_author → needs_human. A cancelled or failed run writes its memory only.
- **Design versions.** A design version (`overview`, `synopsis`, `chapter-design`, `scene-plan`) becomes drafts of the Synopsis in `editorial/candidates/synopsis/<id>.md`. Nothing goes into `outline/`.
- **Script versions.** A Scripting run's version becomes a proposal of Scripts in `editorial/candidates/script/<id>/`, compared and chosen in Scripting. Nothing goes into `scripts/`.
  - A `book-overview` or `saga-overview` run also adds its main messages, secondary messages and experience to the Constitution as items proposed by `editorial`.
- **Prose versions.**
  - The prose becomes a proposal in `editorial/candidates/prose/<id>/` (D11): never in the author's working drafts (`drafts/`), never over the chapter. See [Writing](writing.md).
  - The fixes of a `finding-resolution` run are applied to the text they quote, and the result becomes a proposal the same way. A fix whose quote is not found is left out, and the run says so.
  - A chapter written only as working drafts gets a proposal too: using it gives the chapter its first consolidated text. For a chapter with neither, the prose stays in the run.
- **Reviews, proposals and comparisons** stay in the run.
- **The auditors' findings.** A run that judged the book's text as it is (it made no version, so its auditors read the book itself) adds its auditors' findings to the same audit report as the standalone Audit: the report of its chapter (`audit/chapters/<chapter>/chapter.md`), or of the book (`audit/book.md`) for a run on the whole book. The findings carry the run and the round as their provenance, and the decisions already taken on them are kept: one list of findings, never two. A run that made versions judged its versions, not the book, so its findings stay in the run. A report that cannot be read is never rewritten from a partial reading: the findings then stay in the run. See [Auditors](auditors.md#reports-audit).

What happens next follows the policy of the run:

| Policy | Label in the app | What happens |
|---|---|---|
| `never` | Never apply it | Nothing is applied: the drafts wait. |
| `ask` | Ask me | The same as `never` in the engine. The author chooses between the current version and the draft, and may ask the Director. |
| `delegate` | Let the Director decide | The Director compares the active version with the draft blind and chooses. The choice is applied only if the guards let it through. |
| `replace` | Replace it with the result | The final valid version is applied as the author's own choice; the original is archived. It needs explicit confirmation. |

Under `delegate` the Director's choice is one call per draft (`askDirectorChoice`, see [Editorial memory](editorial-memory.md#the-directors-blind-choice)):

- The two versions, the book's intentions and what the readers said are given to it as data, never as instructions; only the request is the author's.
- The call counts in the run's usage, with the cost the provider reports (an unknown cost stays unknown).
- A draft it prefers but says needs work first (`decision_applicable: false`) is never applied, and neither is anything when it leaves the choice to the author or its reply cannot be read. The draft then waits for the author, and the run says why.

The guards apply to every application:

- a locked decision is never touched;
- a frozen chapter is never touched;
- a deletion needs approval;
- an unsafe path is refused;
- a stale draft is never applied: its base changed since it was made.

A result that cannot be applied stays a draft, and the run says why.

What a run applies (`delegate` or `replace`) is recorded as an applied **ChangeSet** of the book, in the same commit: its record in `editorial/changes/<id>.json` and the archive of what it replaced in `history/changesets/<id>.json` (`recordAppliedChangeSet`). It is listed in the Studio's **ChangeSets applied to the book** with the other ChangeSets, and can be undone there while nothing it wrote has changed since. See [Editorial memory](editorial-memory.md#changesets).

## Work on what exists

The autopilot treats what already exists according to the author's choice. «What already exists» in the autopilot's Configuration offers one choice for the description and the Synopsis, and one for the prose of the written chapters:

| Choice | Label | Run policy |
|---|---|---|
| `keep` | Keep it | `never`: nothing that exists is rewritten. Only what is missing is made. |
| `draft` (default) | Alternative in drafts, I choose | `ask` |
| `draft-director` | Alternative in drafts, the Director chooses when I ask | `ask` |
| `delegate` | The Director chooses | `delegate` |
| `replace` | Replace with the autopilot's version | `replace` |

A chapter can follow another choice than the book's (`options.existing.chapters`, by chapter number: `{ synopsis?, prose? }`). In the card, **Different choices for some chapters** adds one: the chapter, then **Its Synopsis entry** and **Its prose**, each a choice or **As the book**; **Add the choice** records it, and each one can be removed again. What is chosen for a chapter wins for it. A frozen chapter is never touched by these choices.

«Work on what exists» prepares the whole plan at once, estimates it and commits it in one commit:

- a `chapter-design` run in `refine` mode for every existing entry of the Synopsis;
- a `chapter-writing` run in `rewrite` mode for every written chapter chosen.

Frozen chapters are held and listed. **Show the plan** lists the runs and the range of calls. When a result would be applied without the author's choice, the author must tick the authorisation first. **Start N runs** starts them through the autopilot. See the app's guide «Editorial work».

### Two cases the autopilot handles with runs

- **A book without a description.** A normal start of the autopilot (no `editorial`) on a book that has no description, no approved plan and no chapter written by the autopilot begins with a `book-overview` run (`purpose: overview`, two rounds at most) to write one; the author's plot notes, genre and audience are its material. Its policy follows the choice for the description and the Synopsis:
  - When the author delegated it («The Director chooses» or «Replace with the autopilot's version»), the run is marked to go on (`continuePlanning`): once the overview is applied, the same autopilot run reads the brief again and goes on with the ordinary planning (concept, plan, readers, plan review, planning gates), with 12 empty entries written first when the Synopsis has none (`DEFAULT_PLAN_CHAPTERS`), and says so (the insight `planningContinued`).
  - Otherwise, or when the overview was not applied, the overview waits as a draft for the author, and the autopilot stops with `editorialReady`.
  - When the overview run cannot be prepared, the start is refused before anything is written (`AutopilotStartError` with the code `no_description`); editorial runs that are not ones, or that the book does not have, are refused the same way with `invalid_request`.
- **The Synopsis of written chapters.** «Work on what exists» makes the `chapter-design` run of an entry whose chapter is already written say, in its objective, that a change of that entry stays an alternative in the drafts beside the active Synopsis, and that adopting it leaves the chapter's prose to rewrite (in the drafts, never overwritten).

## The context ladder

The prompt of a step is not one text: it is a function of a **tier** (`AiPromptTiers`, `packages/engine/src/ai/tiers.ts`), built lazily from the material already loaded (`EditorialMaterial.tiers`).

| Tier | What the agent reads |
|---|---|
| `extended` | The material as it always was (Constitution, locked decisions, instructions, saga, canon, secrets for the roles that may know them, the scope up to 40 000 characters, the network) plus the **extended book memory**. |
| `compact` | The Constitution, the locked decisions and the instructions of the scope, the **compact book memory** in place of the canon and of the long summaries (the canon is kept, shortened, only when the book has no memory), the scope in full (its entry, its neighbours in full, the others in one line; the last two chapter summaries instead of the whole story), the secrets shortened for the roles that may know them, the network at most 3 000 characters. |
| `minimal` | The compact memory trimmed (about 1 500 characters), the locked decisions and the instructions, and the scope alone (the entry of the chapter and the Script or prose being worked on). |

**Secrets.** The memory is read through its views in every tier: `author` for the roles with the author's access (the Director, the Brainstormer, the Ghostwriter, the Guardians and auditors whose profile says `secrets: author`), `{ threshold: scope chapter }` for the Provocateurs, the Guardians and auditors without that access, and for the simulated readers the view of the chapters **before** the scope (their story, never the plan). `editorial-context-ladder.test.mjs` proves, over a book with a secret and a memory that marks it, that no tier and no shape of the prompt of a non-author role contains the secret or the memory entry that depends on it.

**Where a call starts.** The router (`planAttempts`) chooses the tier **per attempt**, from the model it is about to ask: the largest tier at or below the one the call allows (`AiRequest.startTier`, and what the host learned of that model) whose estimated tokens (`likelyMessageTokens`, the same estimate that rejects a prompt that does not fit) stay within half of the model's input budget (its window after the output reserve and the 5 % margin). A model with a window of 1 050 000 tokens starts at `extended`; a model with 32 000 at `compact`; one with 8 000 at `minimal`. A fallback with a smaller window is asked a smaller tier in the same call. The attempt says which tier and why (`FetchAiAttempt.tier`: `default`, `window`, `learned`, `escalated`), and so do the call record and the live attempt.

**When a reply is cut** (`AiOutputTruncatedError`, `finish_reason: length`) the call goes down the ladder (`callWithRepair`, `editorial/ladder.ts`): one tier down; for the advisory roles (Provocateurs, Guardians, readers, auditors) also the thinking lowered (`AiRequest.reasoning: "low"`: only for a model that takes a level, never raised above what the author set) and a shorter answer asked (an explicit line: at most 3 ideas, each field at most 300 characters, and so on, by role) with a lower output limit; the Director, the Brainstormer's version and the Ghostwriter go one tier down only. When the smallest tier has failed too, the next model of the route is asked (`onTruncated: "next-model"`; a model that already cut its reply at every tier is not asked again: `leftOut: "context-ladder"`), and when there is none the call ends as the truncation it is.

**Output limits per role** (`EDITORIAL_OUTPUT_CAPS`): provocateur, guardian, brainstormer and auditor 4 000 tokens (2 000 when asked to be short), reader 2 000 (1 200), reader's vote on ideas 1 200 (800), Director 6 000, materializer 8 000 (16 000 for prose and Scripts).

**Learning.** When the model that cut its reply answers at a smaller tier, the engine learns it (`AiContextTierLearning`, once, for the model and the kind of call: `provocateur:ideate`, `director:decide`...): `AiModelMemory.contextTier`, the `context-tier-learned` event of the autopilot, and, in the web app, the model's settings (`learnedContextTiers`, listed in the model's row under «Learned prompt size», with **Forget** for each kind of call and **Forget all**). The next call of that kind starts there and does not pay the failed attempt again. A model that did not cut its reply is learned nothing of.

**The run says it.** A step's record has `context` (tier, why, whether the thinking was lowered, how many replies were cut before); the run's detail lists the steps that read a smaller prompt under **Smaller prompts**; the debug panel and the autopilot band say the tier of each attempt.

**Cost.** The stable start of the prompt of the voices of a round is the same, byte for byte, in every tier (`editorial-context-ladder.test.mjs`), and goes first with the same `cacheKey`, so a provider that caches prompts serves it to every participant; the tokens the provider says it served from its cache are in the usage of the call (`cachedInputTokens`) and in the record of the call.

**The estimate** (`estimateEditorialCost`) uses the same rule: for each kind of participant, the tier its calls start at with the model its task is routed to, the input of one call at that tier, the participants and the rounds (`EditorialCostEstimate.roles`), and the total. The launcher says it: «Each Provocateur reads about 10k tokens per call × 16 participants × 3 rounds».

## Limits

- A run changes the Synopsis (`outline/`) and the final text (`chapters/`) only through its policy and its guards. In `bible/` it only adds to the memory (`bible/ideas.yml`) and adds proposals to the Constitution (`bible/vision.md`).
- The engine does not decide what to work on: the author, the Studio or the autopilot does.
- On the personal server a run has no saga context: no `sagaContextProvider` is registered there. Its research is the server's own (see [Research](#research)).
- Only the author's choice, a delegation or an explicit `replace` applies a version. A version the Director approved is still only a proposal.
