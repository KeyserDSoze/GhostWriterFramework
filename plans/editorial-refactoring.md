# Editorial, narrative and multi-book refactoring — execution plan

Living document of the single development run that implements the mandate «NARRARIUM — Grande refactoring editoriale, narrativo e multi-libro».
It is the persistent plan: what was decided, in which order the work goes, what is done, what is verified and how. A run that is interrupted
restarts from the **Progress log** at the bottom, never from scratch.

- Baseline: `628c24796db57d76959aeb830bde66daab53b7b3` (HEAD of `main` when the run began, equal to `origin/main`).
- Delivery: straight to `main` (AGENTS.md, «Delivery»), full lane only (no `Fast-Track`, no express), version bump and bilingual patch note with
  every push that touches the site, GitHub `Deploy Narrarium Site` + `CI` as the verification of record.
- Test policy of this run: test-first for every new behaviour. The **targeted** engine/core tests of the modules being written (one
  `node --test test/<file>.test.mjs` after a 5 s `tsc` build: sub-second runs) are run locally to observe RED and GREEN; this is the
  «test mirati» case the mandate allows. Suites (site unit/component, E2E, `release:check`, builds of the site) are never run locally:
  GitHub runs them on every push (`checks.yml`). A typecheck (`tsc --noEmit`) of a touched package is allowed and used.

## 1. Baseline findings (verified in the code)

| Area | What exists | Gap with the mandate |
|---|---|---|
| Autopilot | `AutopilotSession` (start/pause/interventions), `AutopilotRun` step loop with CAS commits, pure `nextStep` planner, `TASK_EXECUTORS`, `autopilot/state.json` | No shared editorial loop: design, review-on-request, «Review and complete», book round and room each have their own loops |
| Design run | `design.ts`, `design-flow.ts`, `design-review-rounds.ts`, `design-rewrite.ts`, `review-policy.ts` | `design_no_description` is thrown with an empty description; `design_written` refuses a book whose chapters the autopilot wrote; `forceFinalDecision` adds a review (`maxRounds + 1`); the director judges readers/devil's advocate in one call; `design-chapter-review` plays director+ghostwriter+readers in one call |
| Wildcards | 14 built-in voices (9 provocateurs incl. the Devil's Advocate, 5 sentinels), one call per voice, Director triage, `bible/ideas.yml` journal (365 days / 300 entries) | Only at fixed points; journal retention can drop decisions the loops must remember |
| Bible | `bible/decisions.md` (locks, `decisionConflicts`), `bible/threads.md` (one setup + one payoff, `open/paid/dropped`), `bible/themes.md`, `bible/world.md`, secret ledgers (`learned_by`, `reader_knows`, `clues`, `red_herrings`, `consequences`) | Threads are single setup/payoff and `serializeBibleThreads` drops unknown keys of a thread; no arcs, promises, causality, knowledge, contracts, voices, glossary |
| Synopsis | `outline/` entries with a 17-field design, journal `outline/changes.yml`, history `history/design/*.json`, «Before and after» (`outline-review/<version>/<NNN>.md`, choices `old/new/prompt`) | The autopilot writes the active Synopsis; no draft of an entry outside `outline/`; no «ask the Director» choice |
| Prose drafts | core `drafts/<chapter>/chapter.md` (`chapter-draft`) and `drafts/<chapter>/<NNN-slug>.md` (`paragraph-draft`); site `switchDraftFinal.ts`, `useMergeDraftFinal.tsx` | No chapter-level atomic promotion, no autopilot candidates in drafts |
| Evaluation style | `evaluation-guidelines.md`, `evaluation-styles/<slug>.md`, `book.md: evaluation_style` | Not used by Audit; no auditor profiles |
| Audit | Site only (`narrarium/audit.ts`): chunked map/synthesis, `audit/**.md` reports, finding statuses `open/resolved/ignored/false-positive/needs-review` | No engine counterpart, no profiles, no verification lifecycle |
| Deep Research | Site only (`research/engine.ts` `runDeepResearch`), `research/<date>-<slug>.md` | No engine port; no origin/run/scope links; same-day same-query overwrites |
| Catalog | `settings.books: BookEntry[]` (UUID ids), local-only or GitHub working copies, account sync of `books.json` | No grouping, no saga |
| Annotations | engine `annotations/*` with robust anchoring (`locateAnchor`) | Reused as is for finding anchors |

## 2. Architecture decisions

D1. **Saga = a project stored like a book.** A saga is a repository with the same working-copy, sync and GitHub machinery as a book (`BookEntry`
with `kind: "saga"`), whose manifest is `saga.md` (`type: saga`), and which holds the shared canon in the usual folders (`characters/`,
`locations/`, `secrets/`, `timelines/`, `bible/`, `research/`, …) plus the saga Synopsis (`outline/`, whose entries are volumes). Membership is
the ordered `books:` list of the manifest (stable `book:<uid>` refs, reading order, publication order, diegetic position, status). A member
book carries `saga: saga:<uid>` and `uid: <uid>` in `book.md`; no credential is ever stored in either file: a ref is resolved through the
account catalog. Legacy books (no `saga`) behave exactly as before.

D2. **One editorial loop engine, a step machine.** `packages/engine/src/editorial/` holds the run contract, the presets, the participants, the
context builder, a pure planner (`planEditorialStep`) and the step executors. Two drivers use the same steps: the standalone driver
(`driveEditorialRun`, used by the web app, the MCP tools and tests) and the autopilot task `editorial` (one step per autopilot step, so
pause, resume, lease, budget and CAS are the autopilot's). Each step is checkpointed in `editorial/runs/<runId>.json` in the same commit as its
output; an idempotency key per step makes a resume skip what succeeded.

D3. **Rounds are visible units.** A round is `[materialize] → independent reviewers → [research] → director decision → [final materialize →
final validation]`. `exact` runs N rounds, `up-to` stops early on approval/convergence. The forced final decision is a sub-phase of round N,
never round N+1 (fixed in the legacy design flow too).

D4. **Drafts never overwrite active content.** Synopsis candidates live in `editorial/candidates/…` (outside `outline/`), prose candidates in the
core `drafts/` convention (an existing author draft is archived, never overwritten). Promotion is an `EditorialChangeSet` applied with CAS in one
commit, with the previous version archived (`history/changesets/<id>/…`).

D5. **Narrative graph = canonical files + derived index.** `bible/threads.md` v2 (multi-point threads, promises as `kind: promise`), new
`bible/arcs.md`, `bible/knowledge.md`, `bible/causality.md`, `bible/glossary.md`, contracts in the outline design (`design.contract`,
`design.scene_plan[].contract`), voices in character frontmatter (`voice:`). The graph index is built from them (never a second source of truth).
Stable ids: `uid:` in `chapter.md`, scenes and outline entries, assigned lazily and kept through renames.

D6. **Editorial memory = generalized ideas journal + run records + archive.** `bible/ideas.yml` v2 accepts every agent (not only wildcards),
statuses (`proposed … verified, needs_human`), clusters, reopen with reason; pruning moves decided ideas to `editorial/memory/archive.yml`
instead of dropping them. Runs, contributions, decisions and candidates are in `editorial/runs/`.

D7. **Auditors = built-in catalog + book/account profiles.** `auditors/<slug>.md` (override of a built-in id or custom). The legacy evaluation
styles are exposed as the «Editorial evaluation» auditor (mapped, not moved). The Custodi are built-in auditors; sentinel wildcards that share a
mandate are mapped to them (`covers`), so the loop never calls both for the same job. Audit findings and loop findings share one model.

D8. **Researcher = port over the existing Deep Research.** `editorial/research.ts` defines `ResearchPort`; the web app adapts `runDeepResearch`
and saves in the same `research/` archive with `origin: director`, request id, run id and scope refs.

## 3. Phases (all in this run)

1. Discovery and baseline (done: §1).
2. Contracts and persistence: refs/uids, saga, vision, graph v2 schema + migration, memory v2, quality profiles/findings, changesets, versions.
3. Editorial loop engine: presets, rounds, participants, context, planner, steps, driver, budget, resume, finalization, comparison.
4. Graph services: queries, checks, visibility projections, impact analysis, tools.
5. Quality and Researcher: auditors catalog + migration, finding lifecycle, standalone audit adapters, research port.
6. Integration: autopilot (task `editorial`, existing-content policies, design fixes), server API + MCP tools, site runtime.
7. UI: catalog/saga, Studio (Constitution, Network, Memory, Loops, Alternatives), synopsis draft comparison, prose comparison, Auditors,
   Deep Research origins, Autopilot policies.
8. Hardening and release: docs, i18n, patch notes, versions, template snapshot, full CI, deploy monitoring.

## 4. Acceptance matrix (A01–A78)

Status: `—` not started, `T` test written (RED observed), `G` green locally (targeted), `CI` green on GitHub, `X` blocked (see notes).
The «Test» column names the test file(s) that cover the item.

| ID | Status | Test | Notes |
|---|---|---|---|
(filled in as the work goes; see the Progress log)

## 5. Progress log

- Run start: discovery of engine, site, core, server, MCP, SDK, reader; five exploration reports summarised in §1.
- Parallel engine work (sub-agents, disjoint folders, build lock `/tmp/opencode/engine-build.lock`): `graph/` (narrative graph),
  `saga/`, `quality/` (auditors, findings, comparison), `editorial/{memory,changes,versions}/`. The integrator (this run) owns
  `refs/`, `vision/`, `editorial/*.ts`, the autopilot integration, hosts and UI.
- `refs/` (stable references and uids; `uid:` added to `BookInfo`, `ChapterInfo`, `ParagraphInfo` of the snapshot): tests
  `test/refs.test.mjs` (5) written right after the first draft of the module (characterization of new plumbing, GREEN 5/5).
- `vision/constitution.ts` (Author Vision): `test/vision.test.mjs` (3) written right after the module, GREEN 3/3.
- Editorial loop engine — planner and configuration: `test/editorial-planner.test.mjs` written FIRST: RED observed (15 of 16
  failing: `planEditorialSteps` missing), then GREEN 16/16 (A33, A34, A35, A41, A42 at planner level).
- Editorial loop engine — steps, roles, payloads, material, run store, driver: `test/editorial-driver.test.mjs` (9) written after
  the first implementation; 2 failures found real defects (a rejected reply counted as two calls; a test helper bug) and were fixed:
  GREEN 9/9 (A35, A36, A37, A40, A41, A58–A60 engine side, A12 engine side: a run never writes the active Synopsis).
- Legacy design flows (design run, «Review and complete», review on request that rewrites): the forced final decision is now inside
  the rounds asked (`autopilot/final-decision.ts`, `allowedRewrites`); with one round the decisive pass and its validation are a
  visible sub-phase of round 1 (`DesignRound.final`). Existing tests that pinned `maxRounds + 1` rewritten FIRST to the new rule:
  RED observed (4 failing), then GREEN (61/61 across design-run, design-review-rewrite, design-complete, design-review-server,
  review-policy, design-chapter-review). Site texts that still describe «after the ordinary reviews» are to update (§6).

- Autopilot integration: `StartOptions.editorial` (runs driven one phase per autopilot step, stop `editorialReady`), new task kind
  `editorial`, state `AutopilotState.editorial`; `test/editorial-autopilot.test.mjs` 2 tests (GREEN; one assertion on the event shape was
  wrong in the test, not in the code). A design asked without a description begins with a `book-overview` run instead of
  `design_no_description` (A09): test written FIRST, RED observed (the error), then GREEN; the legacy tests that pinned the error
  (engine `design-run`, server `autopilot-design`) were changed to the new behaviour.
- Existing-content policies (§10): `options.existing` (`keep | draft | draft-director | delegate | replace`, overrides by chapter),
  `existingContentPlan` → editorial runs; `test/existing-content.test.mjs` written FIRST: RED 0/5, then GREEN 5/5 (A12, A16, A18, A19,
  A20 at plan level; frozen chapters held).
- Sagas (`saga/`, sub-agent): 18 tests, RED then GREEN as reported by the sub-agent; integrated in the engine index. `bible/decisions.md`
  now keeps the keys of a decision it does not manage (needed for `exception_of`/`overrides`): test FIRST, RED 1, GREEN 11/11.
- Personal server: start route accepts `editorial`, features `editorial-runs` and `autopilot-final-decision-in-rounds`, MCP tools
  `editorial_runs`, `editorial_run`, `editorial_start` (`mcp-tools.json` regenerated; site lines in `mcpBookTools.*`). Server tests run
  locally only for the touched files (autopilot-design, design reviews, MCP tool lists): GREEN.
- Engine fake model (`testing/index.ts`) answers the editorial tools (used by engine, server and E2E fakes).
- Verification of the committed tree in an isolated worktree (`/tmp/opencode/verify`): engine `tsc` exit 0, 132 targeted tests GREEN.

## 6. Open items noticed while working

- Site i18n hints of the final decision (`designReview.*.ts`, `design.*.ts`, `reviewRewrite.*.ts`) describe one more review: update
  them, and announce the new rule with a server feature so that an older personal server is described correctly.
- The site's `switchDraftFinal` keeps only `title` and `ghostwriter` of a file's frontmatter (drops `uid` and the author's keys) and
  falls back to the legacy `chapters/<ch>/drafts/` path: fix both when the prose comparison is integrated.
