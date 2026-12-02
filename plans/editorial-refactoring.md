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
never round N+1 (the old design flow that had the same bug was removed, D9).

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

D9. **No legacy (author's decision, 2026-12-02).** Narrarium is 0.x and nobody uses it in production yet, so nothing old is kept or
maintained: the compatibility layers (threads v1 and its view, migrations and tolerant readers of old data, the `old/new/prompt` choices,
the `chapters/<ch>/drafts/` path, the feature negotiation with older personal servers) and the autopilot flows the editorial engine
replaces (the book design, «Review and complete», the review on request, the «Before and after» prompt, the solutions of the design's
findings, their final decision) are removed; their callers, UI, server routes and tests move to editorial runs first (functional parity,
mandate §2), then the old code is deleted. Released as one push with the rest of this refactoring.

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

Status: `—` not started, `T` test written (RED observed), `G` green locally (targeted tests), `CI` green on GitHub, `P` partial (see notes),
`X` blocked. «Test» names the test files (engine `packages/engine/test/`, site unit `src/narrarium-site/test/`, site component
`src/narrarium-site/test-browser/`, server `packages/server/test/`, reader `packages/astro-reader/test/`, E2E `e2e/`).

| ID | Status | Test | Notes |
|---|---|---|---|
| A01 | G | sagaLibrary (standalone books), existing suites | A book without a saga behaves as before; threads v1 no longer read (D9) |
| A02 | G | sagaLibrary | New book / New saga in the library |
| A03 | G | sagaActions, sagaPage | Add, reorder (reading order only), remove without deleting, repair half-done links |
| A04 | G | saga-scope, editorial-providers | Saga Constitution and shared canon with provenance in the agents' prompts |
| A05 | G | saga-scope | Conflicts are listed for the author, never overridden |
| A06 | G | saga (access), sagaActions, sagaCanonSection (A06) | A saga is opened only from the library by the uid the book names |
| A07 | G | saga (reading projection), saga-scope | Reader position hides later volumes |
| A08 | G | saga (promises), narrative-graph (expected resolution) | A promise paid in a later volume is not missing |
| A09 | G | autopilot-overview (A09), server autopilot-start (A09) | A normal start on a book with no description begins with the overview run |
| A10 | G | editorial-finalize (delegate), autopilot-overview (§9.1 delegated overview → ordinary planning), compareSynopsisDrafts (book target) | Overview compared, chosen by hand or by the Director |
| A11 | G | editorial-design-shape (A11) | Mode complete never rewrites an existing entry |
| A12 | G | editorial-finalize (A12), existing-content | Candidates outside outline/; active untouched |
| A13 | G | existing-content (A13) | «Work on what exists» over written chapters: the entry's run says which prose a change leaves to rewrite |
| A14 | G | editorial-design-shape (A14) | Scripted dialogue or prose refused and asked again |
| A15 | G | editorial-design-shape (A15) | Scene plan starts from the scenes' uids; adds/removes/reorders said |
| A16 | G | editorial-finalize (A16), existing-content, existingContentRun | Prose in drafts/, finals untouched |
| A17 | G | editorial-finalize (A17), editorial-versions | An author's draft is archived, never overwritten |
| A18 | G | editorial-finalize (A18), existingContentRun | Replace archives the original; frozen held |
| A19 | G | existing-content (A19) | Keep: no run, no writer call |
| A20 | G | editorial-finalize (A20) | Delegate: real blind Director call; lock holds |
| A21 | G | compareSynopsisDrafts | Two columns from md |
| A22 | G | compareSynopsisDrafts | Stacked under md, no horizontal scroll |
| A23 | G | editorial-versions (keepCurrentChanges), compareSynopsisDrafts | Zero AI calls |
| A24 | G | editorial-versions (useDraftChanges), compareSynopsisDrafts | Restore version kept; recorded as a ChangeSet |
| A25 | G | editorial-versions (director choice), editorial-finalize, compareSynopsisDrafts | Real AI call, blind, versions framed as data |
| A26 | G | editorial-finalize (unusable reply applies nothing), compare tests | |
| A27 | G | compareSynopsisDrafts | Third candidate not applied |
| A28 | G | editorial-versions (compare/promote), compareProseDrafts, compareSwitchDraftFinal | |
| A29 | G | editorial-versions (atomic promotion, failing commit changes nothing) | |
| A30 | G | editorial-versions (stale), compare tests | |
| A31 | G | compareSynopsisDrafts (bulk) | |
| A32 | G | editorial-dependencies | Pending / stale / clear; never applied while pending |
| A33 | G | editorial-planner | Exact vs up-to |
| A34 | G | editorial-planner, design-run, design-review-rewrite | Final decision inside round N |
| A35 | G | editorial-driver, editorial-auditors | One call per participant |
| A36 | G | editorial-driver | Decisions carried to the writer |
| A37 | G | editorial-driver, editorial-inputs | Readers get only the text |
| A38 | G | editorial-finalize (A38), editorial-memory | Rejected ideas told to the next runs; reopen with reason |
| A39 | G | editorial-memory, memoryCompaction, memoryView | Archive keeps decisions |
| A40 | G | editorial-driver | Cancel writes no late reply; resume skips done steps |
| A41 | G | editorial-planner, editorial-driver | Budget shared; unknown cost stays unknown |
| A42 | G | editorial-planner, editorial-auditors | Skips with reasons |
| A43 | — | (D9) | Superseded: no v1 threads exist any more; a file that is not v2 is refused with a clear problem |
| A44 | G | refs, narrative-graph | uids kept through renames |
| A45 | G | narrative-graph | Multi setup/payoff, shared points, cross-book |
| A46 | G | narrative-graph (checks) | Intentional exceptions |
| A47 | G | narrative-graph (evidence status) | |
| A48 | G | narrative-graph (knowledge) | |
| A49 | G | narrative-graph (contracts), editorial-providers | Obligations reach the writer |
| A50 | G | narrative-graph | Arcs, promises, causality, voices, glossary |
| A51 | G | networkView, networkLarge, networkChapterPanel | Matrix, graph, timelines, issues, curve, impact; bounded windows |
| A52 | G | quality-auditors (evaluation style), auditorsPage | |
| A53 | G | quality-auditors, editorial-auditors | Custodians are auditors; Devil's Advocate a provocateur |
| A54 | P | quality-auditors (mandate), editorial-auditors (anchoring) | The judgement is the model's: mandate and pipeline verified, not the model |
| A55 | G | quality-report, auditLifecycle, editorial-auditors (loop findings in the same report) | |
| A56 | G | quality-findings, auditLifecycle | Resolve starts finding-resolution; Verify on changed text |
| A57 | G | quality-findings | Stale and safe re-anchoring |
| A58 | G | editorial-driver, researchEditorialPort | Same Deep Research, same archive |
| A59 | G | editorial-driver, researchProvenance | Reuse, provenance, no canon change |
| A60 | G | editorial-driver | Unavailable / failed / insufficient said, nothing invented |
| A61 | G | editorial-research-guard | Secrets and internal addresses never sent |
| A62 | G | editorial-regressions | Earlier version kept, regression recorded |
| A63 | G | quality-comparison, editorial-versions | Blind A/B with seed |
| A64 | G | editorial-sandbox, sandboxAlternatives, sandboxFiles, sandboxRuns, sandboxCompare | |
| A65 | G | narrative-graph (impact) | UI in the Network view |
| A66 | G | editorial-changes | No partial write; undo refuses later changes |
| A67 | G | editorial-changes (multi-repo journal) | |
| A68 | G | editorial-inputs | Notes and real feedback; protected passages |
| A69 | G | narrative-graph (curve), networkView | Indicative curve with provenance |
| A70 | P | narrative-graph-storage (idempotent), saga, editorial-memory | Sync of saga books relies on the book machinery |
| A71 | G | reader-editorial-privacy (reader) | Reader shows finals and canon only |
| A72 | G | server mcp-editorial, mcp-graph, mcp-memory, mcp-quality | Same engine contracts; the SDK (core-based) is unchanged |
| A73 | T | e2e/editorial-path.spec.ts | Written; first run on GitHub |
| A74 | T | e2e/editorial-written-book.spec.ts | Written; first run on GitHub |
| A75 | — | CI (component tests, E2E, basename, bundle budgets) | |
| A76 | G | vision, editorial-memory, narrative-graph, saga, quality (fail-closed readers) | |
| A77 | G | narrative-graph (visibility), editorial-providers (readers), editorial-sandbox, sandboxAlternatives, mcp-graph (default projection) | Sandboxes never searched as the book |
| A78 | — | CI release gate | |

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

- Narrative graph (`graph/`, sub-agent, 25 tests RED → GREEN) and quality engine (`quality/`, sub-agent, 35 tests RED → GREEN)
  integrated; version-1 code (Story Bible threads editor, Brainstorming tools, MCP `edit_bible`, autopilot context) reads and edits
  version-2 threads through `readThreadsView`/`serializeThreadsView` (`narrative-graph-view`: 4 tests written right after the view).
- Memory, ChangeSets, versions (`editorial/{memory,changes,versions}/`, sub-agent, 28 tests RED → GREEN) integrated; the end of a run
  (`editorial/finalize.ts`): drafts, memory, delegate (real blind Director call) and replace with guards (`editorial-finalize`: 6 tests,
  1 real defect found — design fields serialized as [object Object] in the Director's prompt — fixed).
- Saga context provider for agents (`editorial-providers`), auditors and network obligations in runs (`editorial-auditors`,
  `editorial-providers`), regressions (`editorial-regressions`: RED observed with the old state.ts, then GREEN), human inputs (A68:
  RED 0/3 observed with the previous sources, then GREEN), research guard (A61: RED then GREEN), dependencies between drafts (A32: RED
  then GREEN), design shape (A14/A15/A11: RED then GREEN), design over written chapters (A13: RED then GREEN), delegated overview that
  continues into the design (§9.1: RED then GREEN), the plan for what exists prepared whole (`existing-content`: RED then GREEN).
- Site: existing-content card and «Work on what exists» (component tests; the second written right after the component), Constitution
  section, editorial runs section, saga library and page (sub-agents, RED → GREEN as reported), threads view switch.
- A message-code check of the site (`autopilotMessageCodes`) was broken by doc comments inside the engine's union since the first
  editorial commit: found by running the text checks that read engine sources, fixed before any push.
- Reader privacy (A71): characterization test in the reader package, GREEN.

- Integration round: auditors in loops and the network's obligations (`editorial-auditors`, `editorial-providers`), regressions,
  human inputs (A68), research guard (A61), dependencies between drafts (A32), design shape (A14/A15/A11), A13, §9.1 delegated overview,
  per-chapter policies, applied results recorded as ChangeSets (§20.2, RED then GREEN), auditors' findings of judge-only runs in the
  audit reports (§16.4, RED then GREEN), the Director's choice framed as untrusted data (a site trust-contract test extended for
  engine-framed prompts), stable ids from the Network view (A44).
- Site: saga, Constitution, editorial runs (+ links), comparison, memory and ChangeSets, network, auditors and Audit, alternatives,
  saga canon in the Bible; strict app typecheck clean except the known local modules (tweetnacl, blakejs).
- Personal server: MCP tools of the network, memory, audit (14 tests RED then GREEN) and the extended `editorial_start`.
- E2E: two specs (A73, A74) written statically checked; they run first on GitHub.
- Verification of the committed tree in `/tmp/opencode/verify`: engine `tsc` 0, 321 targeted engine tests GREEN; server: 141 MCP and
  design tests GREEN; site: the component and unit tests of every touched area GREEN.

- D9 (no legacy), the author's decision of 2026-12-02, before the push: the old autopilot flows (book design, «Review and complete», the
  review on request, «Before and after»/synopsis merge, the design's findings solutions and «Resolve together», their forced final decision,
  `pauseAfterPlan`) and the compatibility layers (threads v1 + view + migration + upgrade UI, `old/new/prompt`, the feature negotiation with
  older personal servers, `chapters/<ch>/drafts/`, the memory's legacy prune, the DesignPolicy bridge) are removed from the engine, the
  server, the site, the E2E suite and the docs (about 31,000 lines). Replacements: a normal start on a book with no description begins with
  the overview (A09/A10; a delegated overview goes on with the ordinary planning, `planningContinued`; a description that still waits for the
  author's choice is not asked for again — test written first, RED: 12 calls on the second start, then GREEN), A13 in «Work on what exists»,
  the Synopsis page's calls to the editorial launcher, the planning gates as the only stop after the plan, threads v2 everywhere (Bible «New
  thread», Brainstorming, MCP via `edit_network`), the server's start route refusing unknown keys (400) and announcing only the `github`
  capabilities. New tests: engine autopilot-overview, server-client-sends, server-pairing; server autopilot-start; site autopilotStartErrors,
  designDraft, bibleModel, draftsLocation (written after the code), plus the RED→GREEN cases listed in the agents' reports.

## 6. Open items noticed while working

- (Closed) The final-decision hints went with the old flows (D9); `switchDraftFinal` keeps every key and writes only `drafts/<ch>/`.
- Older compatibility left on purpose (not in D9's scope, for a later decision): the autopilot's older state/brief readers
  (`readBrief` moving a state's brief into the outline, frozen chapters approved by an older engine, older review policies), the site's
  read models' "older engine" fallbacks, auth/account legacy identity code, local repository migrations, IndexedDB upgrades, the personal
  server's operational compat (tunnel token, lock files, data root, AI approvals), core's legacy parsers and its `renameParagraph` move of
  `chapters/<ch>/drafts/`, the audit's two status vocabularies.
- New chapters and scenes still get no `uid` from any creator (core, server, site): the Network's «Give them stable ids» is the only way.
- The autopilot refuses a start while the Synopsis has no chapter entries (the site's choice), so its overview path runs for books
  that have entries but no description.
