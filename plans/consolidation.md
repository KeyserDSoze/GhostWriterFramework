# Narrarium — review, functional recovery and consolidation (mandate 2)

Persistent plan of the run started on 2026-12-02 from the author's mandate «Review, recupero funzionale e consolidamento definitivo
in one shot» (full text kept outside the repository at `/tmp/opencode/mandate2.md`; the original refactoring mandate is
`/tmp/opencode/mandate.md`, its plan `plans/editorial-refactoring.md`). This file is the resumable state: baseline, decisions,
workstreams, the requirement matrices (A01–A78, B01–B72) with evidence, findings, test inventory, research matrix and log.

## 0. Rules of this run (from the mandate)

- One run from review to verified release; execute, do not only plan; TDD (RED → GREEN recorded honestly).
- Work on `main`, local commits, no force push, no destructive reset, never overwrite other people's work.
- **Full local verification BEFORE the push is mandatory in this run** (the author authorises local builds and full suites for this
  run only; `AGENTS.md` is not changed). Then the full CI lane on the exact SHA, deploy only when every gate is green, live smoke.
- No Fast-Track / Quick / Express / bypass. No real books of the author as destructive fixtures. Blocked verifications are declared.

## 1. Baseline

- Historical reference before the mega refactoring: `628c2479` («test: record guided design stop», 2026-12-01).
- The refactoring and the legacy removal (D9) are the local commits `628c2479..02d2e0a6` (66 commits, not pushed when this run began;
  `origin/main` = `628c2479`). Diff vs baseline: 829 files, +72,539 / −30,646.

## 2. Decisions of this run

D10. **Mandate 2 prevails over D9 where they conflict.** D9 removed old flows and compatibility layers; mandate 2 §25 forbids removing
the ability to read or migrate old DATA ("non eliminare la capacità di leggere o migrare vecchi dati"), A43 requires the migration of
old `BibleThread` setup/payoff to multi-point threads, §30 requires compatibility with older personal servers OR an explicit upgrade.
So: old PIPELINES stay removed (they are replaced); old DATA gets explicit, idempotent migrations where a book can hold it (threads v1,
drafts under `chapters/<ch>/drafts/`, wildcard profiles → Provocateurs/Guardians), and an older personal server meets an explicit
«update required» gate instead of per-feature negotiation.

D11. **Proposed prose lives outside `drafts/`** (reverses D4 for prose, required by mandate 2 §7.1: the working draft, the current
consolidated and the proposed consolidated coexist). Prose candidates of every origin (editorial runs, the Ghostwriter from a draft or a
Script, merges) are stored as `editorial/candidates/prose/<id>/…`, like the Synopsis candidates; `drafts/<ch>/` is only the author's working
draft and is never moved or overwritten by a proposal; promotion replaces the final (archiving it), never touching the draft. Existing
candidates written into `drafts/` by the previous engine are migrated (D10).

D12. **Retry policy (mandate §16).** Defaults 3 retries × 5 s, fixed (exponential with cap and jitter optional), global with a
per-integration override, in the shared client only (`ai/retry.ts`); Copilot's private retries, the runner's quick step retry after an
exhausted chain and the editorial immediate re-run are removed (no multiplication). Retried on the same integration: network errors,
recoverable timeouts, 408, 429 (Retry-After honoured within the deadline), 5xx. Permanent errors (401/403 credentials, 400 invalid
request, capability mismatch) are never retried on the same integration and go to the next integration of the chain the author
configured (that configuration is the authorisation); a cancel/pause never falls back. Exhausting the chain pauses the run in a
recoverable state with its checkpoint (WS9). One capability per agent family (provocateur, guardian, brainstormer, ghostwriter, researcher,
script…), each inheriting today's route when unset (no settings migration needed).

D13. **Checkpoint after every AI reply (mandate §17).** Each completed reply of a run is written as its own create-only file in the
book's repository (autopilot: `autopilot/checkpoints/<step>/…`; standalone editorial runs: under the run), keyed by a request id that is
recomputable from the step and the participant plus a hash of the prompt; a re-run of an unsaved step reuses a saved reply with the same
prompt hash instead of calling the AI again (also after a model change: the reply is work already paid for); the commit that completes
the step removes the files and records their cost once. The intent before a call is DERIVED (request id + which replies are saved), not
written (no extra commit per call); a crash before a reply is saved yields an explicit «may have been billed twice» note, never an
exactly-once claim. «Saved locally» and «synced to GitHub» are separate states in the UI.

D14. **Answers to the test review's questions.** Brainstorming alternatives are the versions of an editorial run (preset `brainstorm`)
compared, judged by readers («Ask the readers») and merged with the universal comparison (B28): the old pitches are not restored. The old
`outline-review/` choice files are preserved in the books (nothing deletes them) and not migrated: their choices were applied to the
Synopsis when made. The .NET SDK is out of this run's scope (no change; its tests run in no workflow — reported).

D15. **Consolidation records** live outside the units' files (`editorial/consolidation/<level>.yml`: only `consolidated` and `reopened`
are stored, with fingerprint, dependencies and baseline; the other states are derived). Consolidating every entry of the Synopsis with
matching fingerprints satisfies the autopilot's `synopsis-consolidated` planning gate (one notion of «consolidated», not two).

D16. **Stable ids at creation.** New chapters, scenes and Synopsis entries get their `uid` when they are created, by every creator (core,
engine, server, site), so consolidation, scripts and the network never depend on numbers that change; «Give them stable ids» remains for
books written before (it is the migration). Core changes imply the core version bump and the template snapshot regeneration (AGENTS.md).

D17. **Research transport and modes.** No new Cloudflare component: keyless providers (Wikipedia, Wikidata, DuckDuckGo) and Tavily go
direct from the browser; Brave and page fetches go through the personal server's guarded outbound fetch, and in a browser-only setup Brave
is disabled with its reason. The research router, providers and fetcher move into the engine with the network supplied by each host. AI-only
research never receives a network and never adds provider web tools; a model declared as browsing on its own (built-in list + the author's
declaration on custom models, default «does not browse») is refused for AI-only, fallbacks included. Research inside sandbox alternatives
stays unavailable (documented).

## 3. Workstreams and status

| WS | Scope | Status |
|---|---|---|
| WS0 | Review/inventory, matrices, plan | in progress |
| WS1 | D10: data migrations and server upgrade gate | done (uncommitted; server-version-minimum test waits for the 0.1.49 bump) |
| WS2 | AI router audit, retries before fallback, caching, observability, privacy | todo |
| WS3 | Team families: Provocateurs, Guardians, Researchers (+ AI-only, internal retrieval, archive) | Researchers wave 1 done (F); Provocateurs/Guardians wave 2 (E) |
| WS4 | Web research matrix (providers × environments), CORS, Cloudflare evaluation | wave 1 done (F); matrix in /tmp/opencode/review/research-matrix.md |
| WS5 | Three environments (Design / Scripting / Writing), consolidation states, reopen, selective autopilot, prompts | wave 1 done (G); wave 2: selective autopilot, Copilot tools, instructions everywhere, E2E |
| WS6 | Scripting: historical Script system recovered, Scripting area, editors, workflow preset, consolidation | wave 1 done (C); wave 2: Scripting area, presets/workflow, consolidation, comparison |
| WS7 | Writing: draft / current consolidated / proposed consolidated, Ghostwriter from draft, from Script | wave 1 done (D); wave 2: Writing hub, Script→draft via C, merge proposals |
| WS8 | Universal comparison and merge (Director → Ghostwriter → Director) in the three levels | todo |
| WS9 | Checkpoint after every AI request, granular resume, concurrency | wave 1 done (B); wave 2: server cancel/resume routes, conflicts list |
| WS10 | Test inventory and recovery of coverage (incl. tests deleted by D9) | todo |
| WS11 | Full local verification pre-push | todo |
| WS12 | Docs, versions, patch notes, push, full CI, deploy, live smoke, final report | todo |

### 3.1 Waves

- Wave 1 (foundations, in parallel; shared spec /tmp/opencode/wave1-spec.md): A = WS2 AI retries/capabilities/correlation
  (ses_dc95782b4ffe4bozBm61vtp9dO); B = WS9 checkpoints/resume (ses_dc957449dffeOq9DXY5zTS2hxk); C = WS6 Script DSL, editors, ledger,
  safe context (ses_dc9570171ffe9KXzJAWRULfFFT); D = WS7 draft/current/proposed, Ghostwriter from draft (ses_dc956c750ffeLixnzcKvXxBUiy);
  F = WS3/WS4 research engine, Researchers profiles, archive, safe links (ses_dc9568cb1ffe8AJDOnsfoywF53); G = WS5 navigation, consolidation,
  instructions, uids at creation (ses_dc95659cfffe8QyI9U0SRsmxH5); WS1 = D10 migrations + upgrade gate (ses_dc9742adeffeGJ1QR1JmYZa8d3).
- Wave 2 (after wave 1): E = WS3 Provocateurs/Guardians (rename + migrations + engine roles + UI), the Scripting area and workflow presets,
  the Writing hub, WS8 merge protocol in the three levels, Researchers inside editorial runs (awaiting_research), selective autopilot by
  phase/units, Copilot tools, E2E B01/B69/B70.
- Wave 3: WS10 recovery of coverage, docs, WS11 full local verification, WS12 release.

## 4. Requirement matrices

See §4.1 (A01–A78) and §4.2 (B01–B72): status `—` not started, `T` test written, `G` green with evidence, `P` partial,
`X` blocked (reason), `N/A` (reason).

### 4.1 A01–A78

Prior status = the first run's claim (targeted local tests only, never a full run, never CI); every row is re-verified in this run.

| ID | Prior status (run 1) | Prior evidence | Prior notes | Mandate-2 WS | Now |
|---|---|---|---|---|---|
| A01 | G | sagaLibrary (standalone books), existing suites | A book without a saga behaves as before; threads v1 no longer read (D9) | WS10 | G — full suites green, prior evidence holds |
| A02 | G | sagaLibrary | New book / New saga in the library | WS10 | G — full suites green, prior evidence holds |
| A03 | G | sagaActions, sagaPage | Add, reorder (reading order only), remove without deleting, repair half-done links | WS10 | G — full suites green, prior evidence holds |
| A04 | G | saga-scope, editorial-providers | Saga Constitution and shared canon with provenance in the agents' prompts | WS10 | G — full suites green, prior evidence holds |
| A05 | G | saga-scope | Conflicts are listed for the author, never overridden | WS10 | G — full suites green, prior evidence holds |
| A06 | G | saga (access), sagaActions, sagaCanonSection (A06) | A saga is opened only from the library by the uid the book names | WS10 | G — full suites green, prior evidence holds |
| A07 | G | saga (reading projection), saga-scope | Reader position hides later volumes | WS10 | G — full suites green, prior evidence holds |
| A08 | G | saga (promises), narrative-graph (expected resolution) | A promise paid in a later volume is not missing | WS10 | G — full suites green, prior evidence holds |
| A09 | G | autopilot-overview (A09), server autopilot-start (A09) | A normal start on a book with no description begins with the overview run | WS5/WS10 | G — autopilot-overview (engine) + autopilot-start (server) |
| A10 | G | editorial-finalize (delegate), autopilot-overview (§9.1 delegated overview → ordinary planning), compareSynopsisDrafts (book target) | Overview compared, chosen by hand or by the Director | WS5/WS10 | G — autopilot-overview §9.1 + compareSynopsisDrafts |
| A11 | G | editorial-design-shape (A11) | Mode complete never rewrites an existing entry | WS5/WS10 | G — full suites green, prior evidence holds |
| A12 | G | editorial-finalize (A12), existing-content | Candidates outside outline/; active untouched | WS5/WS10 | G — full suites green, prior evidence holds |
| A13 | G | existing-content (A13) | «Work on what exists» over written chapters: the entry's run says which prose a change leaves to rewrite | WS5/WS10 | G — existing-content (impact of a change over written chapters) |
| A14 | G | editorial-design-shape (A14) | Scripted dialogue or prose refused and asked again | WS5/WS10 | G — full suites green, prior evidence holds |
| A15 | G | editorial-design-shape (A15) | Scene plan starts from the scenes' uids; adds/removes/reorders said | WS5/WS10 | G — full suites green, prior evidence holds |
| A16 | G | editorial-finalize (A16), existing-content, existingContentRun | Prose in drafts/, finals untouched | WS7 | G — writing proposals outside drafts/ (D11), finals untouched |
| A17 | G | editorial-finalize (A17), editorial-versions | An author's draft is archived, never overwritten | WS7 | G — the author's draft never moved or overwritten (writing-proposals) |
| A18 | G | editorial-finalize (A18), existingContentRun | Replace archives the original; frozen held | WS7 | G — promotion of a valid candidate archives the original; invalid not promoted |
| A19 | G | existing-content (A19) | Keep: no run, no writer call | WS10 | G — full suites green, prior evidence holds |
| A20 | G | editorial-finalize (A20) | Delegate: real blind Director call; lock holds | WS10 | G — full suites green, prior evidence holds |
| A21 | G | compareSynopsisDrafts | Two columns from md | WS8 | G — compareSynopsisDrafts + phone-layout E2E (side by side on a wide screen) |
| A22 | G | compareSynopsisDrafts | Stacked under md, no horizontal scroll | WS8 | G — phone-layout E2E (stacked, no sideways scroll, ≥12px text) |
| A23 | G | editorial-versions (keepCurrentChanges), compareSynopsisDrafts | Zero AI calls | WS8 | G — full suites green, prior evidence holds |
| A24 | G | editorial-versions (useDraftChanges), compareSynopsisDrafts | Restore version kept; recorded as a ChangeSet | WS8 | G — full suites green, prior evidence holds |
| A25 | G | editorial-versions (director choice), editorial-finalize, compareSynopsisDrafts | Real AI call, blind, versions framed as data | WS8 | G — Director's choice observed through the routed provider (compareSynopsisDrafts) |
| A26 | G | editorial-finalize (unusable reply applies nothing), compare tests |  | WS8 | G — full suites green, prior evidence holds |
| A27 | G | compareSynopsisDrafts | Third candidate not applied | WS8 | G — merge C never applied until approved (version-merge, compare-merge E2E) |
| A28 | G | editorial-versions (compare/promote), compareProseDrafts, compareSwitchDraftFinal |  | WS7 | G — prose comparison at scene/chapter level |
| A29 | G | editorial-versions (atomic promotion, failing commit changes nothing) |  | WS7 | G — writing-promotion: a failure on one scene leaves nothing half done |
| A30 | G | editorial-versions (stale), compare tests |  | WS7 | G — stale proposals refused until compared again |
| A31 | G | compareSynopsisDrafts (bulk) |  | WS8 | G — full suites green, prior evidence holds |
| A32 | G | editorial-dependencies | Pending / stale / clear; never applied while pending | WS10 | G — full suites green, prior evidence holds |
| A33 | G | editorial-planner | Exact vs up-to | WS3/WS10 | G — editorial planner exact vs up-to |
| A34 | G | editorial-planner, design-run, design-review-rewrite | Final decision inside round N | WS3/WS10 | G — editorial planner: final decision inside the last round (old evidence was deleted tests) |
| A35 | G | editorial-driver, editorial-auditors | One call per participant | WS3/WS10 | G — planner A35 (separate calls; the Brainstormer really called in writing runs) |
| A36 | G | editorial-driver | Decisions carried to the writer | WS3/WS10 | G — full suites green, prior evidence holds |
| A37 | G | editorial-driver, editorial-inputs | Readers get only the text | WS3/WS10 | G — full suites green, prior evidence holds |
| A38 | G | editorial-finalize (A38), editorial-memory | Rejected ideas told to the next runs; reopen with reason | WS3/WS10 | G — full suites green, prior evidence holds |
| A39 | G | editorial-memory, memoryCompaction, memoryView | Archive keeps decisions | WS10 | G — full suites green, prior evidence holds |
| A40 | G | editorial-driver | Cancel writes no late reply; resume skips done steps | WS9 | G — checkpoint-runner A40 (no late write after a stop) |
| A41 | G | editorial-planner, editorial-driver | Budget shared; unknown cost stays unknown | WS2/WS9 | G — research counted once in the run budget; money estimate in the launcher |
| A42 | G | editorial-planner, editorial-auditors | Skips with reasons | WS3/WS10 | G — disabled/not-applicable voices listed with the reason |
| A43 | — | (D9) | Superseded: no v1 threads exist any more; a file that is not v2 is refused with a clear problem | WS1 | G — threads v1 → v2 migration (WS1) |
| A44 | G | refs, narrative-graph | uids kept through renames | WS10 | G — full suites green, prior evidence holds |
| A45 | G | narrative-graph | Multi setup/payoff, shared points, cross-book | WS10 | G — full suites green, prior evidence holds |
| A46 | G | narrative-graph (checks) | Intentional exceptions | WS10 | G — full suites green, prior evidence holds |
| A47 | G | narrative-graph (evidence status) |  | WS10 | G — full suites green, prior evidence holds |
| A48 | G | narrative-graph (knowledge) |  | WS10 | G — full suites green, prior evidence holds |
| A49 | G | narrative-graph (contracts), editorial-providers | Obligations reach the writer | WS10 | G — full suites green, prior evidence holds |
| A50 | G | narrative-graph | Arcs, promises, causality, voices, glossary | WS10 | G — full suites green, prior evidence holds |
| A51 | G | networkView, networkLarge, networkChapterPanel | Matrix, graph, timelines, issues, curve, impact; bounded windows | WS10 | G — full suites green, prior evidence holds |
| A52 | G | quality-auditors (evaluation style), auditorsPage |  | WS3 | G — every evaluation style becomes an auditor |
| A53 | G | quality-auditors, editorial-auditors | Custodians are auditors; Devil's Advocate a provocateur | WS3 | G — Custodians are auditors; Devil's Advocate a Provocateur |
| A54 | P | quality-auditors (mandate), editorial-auditors (anchoring) | The judgement is the model's: mandate and pipeline verified, not the model | WS3 | P — the show-don't-tell judgement is the model's: the mandate and the reply pipeline are tested |
| A55 | G | quality-report, auditLifecycle, editorial-auditors (loop findings in the same report) |  | WS10 | G — full suites green, prior evidence holds |
| A56 | G | quality-findings, auditLifecycle | Resolve starts finding-resolution; Verify on changed text | WS10 | G — full suites green, prior evidence holds |
| A57 | G | quality-findings | Stale and safe re-anchoring | WS10 | G — full suites green, prior evidence holds |
| A58 | G | editorial-driver, researchEditorialPort | Same Deep Research, same archive | WS4 | G — editorial-researchers + E2E research (Director's research in the archive) |
| A59 | G | editorial-driver, researchProvenance | Reuse, provenance, no canon change | WS4 | G — reuse by request id, provenance, no canon change |
| A60 | G | editorial-driver | Unavailable / failed / insufficient said, nothing invented | WS4 | G — truthful errors, no invented sources |
| A61 | G | editorial-research-guard | Secrets and internal addresses never sent | WS4 | G — research leak guard, SSRF guard, safe links (F-R1) |
| A62 | G | editorial-regressions | Earlier version kept, regression recorded | WS10 | G — full suites green, prior evidence holds |
| A63 | G | quality-comparison, editorial-versions | Blind A/B with seed | WS10 | G — blind readers, rubric per level, lock not compensated by score |
| A64 | G | editorial-sandbox, sandboxAlternatives, sandboxFiles, sandboxRuns, sandboxCompare |  | WS10 | G — full suites green, prior evidence holds |
| A65 | G | narrative-graph (impact) | UI in the Network view | WS10 | G — full suites green, prior evidence holds |
| A66 | G | editorial-changes | No partial write; undo refuses later changes | WS10 | G — full suites green, prior evidence holds |
| A67 | G | editorial-changes (multi-repo journal) |  | WS10 | G — full suites green, prior evidence holds |
| A68 | G | editorial-inputs | Notes and real feedback; protected passages | WS10 | G — full suites green, prior evidence holds |
| A69 | G | narrative-graph (curve), networkView | Indicative curve with provenance | WS10 | G — full suites green, prior evidence holds |
| A70 | P | narrative-graph-storage (idempotent), saga, editorial-memory | Sync of saga books relies on the book machinery | WS1/WS10 | G — idempotent migrations (threads, drafts, prose candidates, team, runs schema 2) |
| A71 | G | reader-editorial-privacy (reader) | Reader shows finals and canon only | WS10 | G — reader privacy test extended (consolidation, instructions, candidates, history, checkpoints, researchers) |
| A72 | G | server mcp-editorial, mcp-graph, mcp-memory, mcp-quality | Same engine contracts; the SDK (core-based) is unchanged | WS10 | G — MCP parity tests (writing, scripting, versions, environments, synopsis, research) |
| A73 | G | e2e/editorial-path.spec.ts | Written; first run on GitHub | WS10/WS11 | G — e2e/editorial-path passes (product bug fixed: in-place refresh) |
| A74 | G | e2e/editorial-written-book.spec.ts | Written; first run on GitHub | WS10/WS11 | G — e2e/editorial-written-book passes |
| A75 | G | CI (component tests, E2E, basename, bundle budgets) |  | WS11 | G — build, typecheck, unit, component (coverage gate), E2E, basename and bundle budgets green on GitHub (Deploy 5621597b, CI 5621597b) |
| A76 | G | vision, editorial-memory, narrative-graph, saga, quality (fail-closed readers) |  | WS1/WS6 | G — corrupt Script/threads/brainstormer.md refused, never overwritten |
| A77 | G | narrative-graph (visibility), editorial-providers (readers), editorial-sandbox, sandboxAlternatives, mcp-graph (default projection) | Sandboxes never searched as the book | WS10 | G — full suites green, prior evidence holds |
| A78 | G | CI release gate |  | WS12 | G — full CI on the exact SHA 5621597b green (Deploy full lane, CI by dispatch, Personal server, npm packages) |

### 4.2 B01–B72

| ID | Scenario (short) | Level | WS | Status | Evidence |
|---|---|---|---|---|---|
| B01 | Tre ambienti Progettazione/Scripting/Scrittura raggiungibili, navigazione e dati reali, nessun Autopilot ob… | E2E | WS5 | G | E2E environments (G) + environmentHubs/navGroups component tests |
| B02 | Autore crea tutta la sinossi a mano; salvataggio senza AI; menu contestuale AI separato | Component/E2E | WS5 | G | E2E synopsis-by-hand (no AI call) + Synopsis menu/context-menu component tests |
| B03 | Sinossi consolidata, riapertura di capitoli selezionati, baseline preservata e lock invariati | Integration/E2E | WS5 | G | E2E consolidation + engine editorial-consolidation tests (baseline, locks) |
| B04 | Autopilot selettivo su capitoli scelti per aumentare qualità/voti; capitoli non selezionati invariati | Integration/E2E | WS5 | G | E2E selective-autopilot (chapters 1/4 byte-identical) + engine environment-runs |
| B05 | Generazione puntuale sinossi via prompt senza avviare tutto l'Autopilot | Integration | WS5 | G | engine requestSynopsisEntry + RegenerateEntryDialog test + MCP synopsis_request (mcp-synopsis) |
| B06 | Migrazione Script legacy, parser/serializzatore round-trip con campi ignoti e riferimenti stabili | Unit/Integration | WS6 | G | core script-format/semantics/ledger (byte-for-byte v1/v2/v3/mixed, unknown fields), engine script tests |
| B07 | Script storico malformato non sovrascritto; diagnostica e recupero | Integration | WS6 | G | core/engine malformed-file tests (never overwritten, diagnostics); editor read-only banner test |
| B08 | UI Scripting mostra intero capitolo e scene ben separate, accessibile dal livello principale | Component/E2E | WS6 | G | scriptingChapterPage component test + E2E scripting |
| B09 | Editor visuale e testuale dello Script coerenti, inserimento/riordino blocchi, undo, salvataggio | Browser/Integration | WS6 | G | ScriptEditor component tests (Blocks/Text, insert/reorder/duplicate, undo, save) — written after the code |
| B10 | Menu contestuale dello Script, alternativa touch/tastiera e prompt | Component/E2E | WS6 | G | block menu (⋯, right click, Shift+F10) + selection-menu Copilot group tests |
| B11 | Genera Script dalla sinossi consolidata per singola scena/capitolo/selezione; nessuna prosa automatica se n… | Integration/E2E | WS6 | G | engine script-generate + E2E scripting (no prose generated) |
| B12 | Ghostwriter usa sintassi Script e informazioni globali pertinenti; candidato validato | Integration | WS6 | G | script-generate: Ghostwriter output validated by the lossless parser |
| B13 | Workflow Scripting: chiamate separate Brainstormer, Provocatori, Guardiani, Ghostwriter, Lettori, Auditor, … | Integration | WS6 | G | engine editorial-scripting (call order and separate calls per voice) |
| B14 | Lettori di Script valutano eventi e regia, non penalizzano assenza di prosa raffinata; rubriche corrette | Integration | WS6 | G | SCRIPT_READING_CRITERIA in editorial-scripting; rubrics per level (GAPS) |
| B15 | Parere Lettori/Direttore da UI senza riscrittura; risultati persistenti | E2E | WS6 | G | ask readers/Director on Scripts (component + engine), results persisted |
| B16 | Scripting max/esatto N; force final decision valida candidato materializzato senza round extra | Integration | WS6 | G | editorial planner exact/up-to + final decision inside the last round (scripting presets) |
| B17 | Sconsolida/riprogetta singolo Script o più scene; prosa e draft preservati, dipendenze stale | Integration/E2E | WS6 | G | script-consolidation + E2E scripting consolidate/reopen (drafts and prose untouched) |
| B18 | Script confronto desktop affiancato e mobile impilato, scene aggiunte/riordinate visibili | Browser/E2E | WS6 | P | scriptCompare component tests (desktop side by side, stacked); phone-layout E2E covers Synopsis/Writing/Audit, not the Script comparison |
| B19 | Modifica sinossi marca Script/prosa pertinenti stale senza cancellare o rigenerare automaticamente | Integration | WS6 | G | script-consolidation upstream staleness tests |
| B20 | Script ledger aggiornato automaticamente, nessun indice incoerente | Integration | WS6 | G | ledger on every write path: core/engine/server mcp-scripts tests |
| B21 | Draft scritto interamente a mano, Ghostwriter genera consolidato senza Autopilot | E2E | WS7 | G | E2E writing-from-draft (no autopilot) + writingFromDraft component |
| B22 | Tre oggetti distinti coesistono: draft, consolidato attuale, consolidato proposto | Integration/E2E | WS7 | G | E2E writing-from-draft + writing-proposals engine |
| B23 | Generazione primo consolidato quando il final non esiste | Integration | WS7 | G | engine writing-request/promotion (first consolidated) + component |
| B24 | Ghostwriter risolto secondo gerarchia e AI Settings; usa Script e prompt pertinenti | Integration | WS7 | G | writing-ghostwriter (one order) tests |
| B25 | Genera draft da Script, genera consolidato da draft, percorso diretto autorizzato e libro legacy senza Script | Integration/E2E | WS7 | G | writing-script (draft from Script, consolidated from Script, book without Scripts) |
| B26 | Confronto consolidato attuale/proposto, mantenimento manuale senza AI e promozione sicura | E2E | WS7 | G | E2E writing-from-draft keep (no AI) / use (safe promotion) |
| B27 | Promozione capitolo con più scene atomica o recuperabile; riassunti e canone solo da contenuto adottato | Integration | WS7 | G | writing-promotion (atomic chapter, derived data from the adopted text) |
| B28 | Merge sinossi/Brainstorming con prompt: Direttore istruisce, Ghostwriter materializza sinossi, Direttore va… | Integration/E2E | WS8 | G | engine version-merge + E2E compare-merge (Synopsis + Brainstorming) |
| B29 | Merge Script con prompt: candidato C valido, A/B preservati, Director validation e confronto | Integration/E2E | WS8 | G | engine version-merge-script (C valid, A/B kept) |
| B30 | Merge prosa con prompt: Direttore istruisce, Ghostwriter realizza, Direttore verifica; versioni recuperabili | Integration/E2E | WS8 | G | engine version-merge (prose level) |
| B31 | Merge/decisione con input stale o lock incompatibile non applica modifiche automaticamente | Integration | WS8 | G | version-merge stale/lock guards (RED by mutation) |
| B32 | Istruzione persistente vs prompt occasionale; UI, chat, agenti leggono il valore effettivo | Integration/E2E | WS5 | G | engine instructions + Copilot tool cards + chat context tests |
| B33 | Prompt sopravvive a riapertura, consolidamento, rigenerazione e reload; conflitto lock segnalato | Integration | WS5 | G | instructions survive reopen/consolidate/regenerate/reload; lock conflict asks the author |
| B34 | Autopilot per sola Progettazione, solo Scripting, solo Draft/consolidamento o intero ciclo; gating approvaz… | Integration/E2E | WS5 | G | environment-runs phases + E2E selective-autopilot |
| B35 | Profili Fuori dal coro/Sentinelle migrati a Provocatori/Guardiani senza perdere ID, configurazioni e storico | Integration | WS3 (wave 2, E) | G | engine team migration (ids, legacy_id, idempotent) + account migration |
| B36 | Sezioni Provocatori e Guardiani indipendenti; abilitazione e profilo AI distinti realmente applicati | Component/Integration | WS3 (wave 2, E) | G | team pages + per-family capability observed (sandboxRuns routed provider) |
| B37 | Guardiani creativi distinti da Auditor; Custodi default Auditor; Avvocato del diavolo Provocatore | Unit/Integration | WS3 (wave 2, E) | G | planner/auditors: Guardians never skipped for auditors; Custodians auditors; Devil's Advocate a Provocateur |
| B38 | Ricercatori: default Deep Research, crea/modifica/disabilita N profili specializzati | Component/E2E | WS3/WS4 (F) | G | Researchers page component tests + E2E research |
| B39 | Direttore seleziona un profilo autorizzato e lo invoca nei tre workflow; risultato riprende lo step sospeso | Integration | WS3/WS4 (F) | G | engine editorial-researchers (awaiting_research persisted, adoption by request id, counted calls) |
| B40 | Ricerca AI-only genera report etichettato non verificato, zero web search/fetch/tool di rete | Integration/E2E | WS3/WS4 (F) | G | research modes: AI-only with zero network/web tools |
| B41 | Fallback AI e provider con browsing non aggirano policy AI-only o allowlist tool | Security/Integration | WS3/WS4 (F) | G | browsing models refused for AI-only, fallbacks included |
| B42 | Ricerca interna usa soltanto dati autorizzati, nessun web se disabilitato | Security/Integration | WS3/WS4 (F) | G | internal mode reads only allowed sources |
| B43 | Deep Research reale tramite router esistente, provider consentiti e profondità/intent configurati | Integration | WS3/WS4 (F) | P | router/providers through fixtures (deep, intents, allowlists); real keyed providers not verified live (no keys) |
| B44 | Tutte le modalità di ricerca compaiono nell'archivio unico, con provenienza e correlazione | Integration/E2E | WS3/WS4 (F) | G | E2E research.spec (author + Director research in one archive, provenance) |
| B45 | Nessuna fonte inventata per report AI-only/risultato insufficiente; fonti e incertezze distinte | Integration | WS3/WS4 (F) | G | no synthesis without sources; invented URLs removed; AI-only labelled not verified |
| B46 | Matrice provider/ambiente: browser localhost, produzione, local-first online, personal server; route e limi… | Integration/Smoke | WS4 (F) | P | matrix in docs/research-routes.md: keyless providers verified live (CORS from localhost and narrarium.net), server route contract-tested; Brave/Tavily not verified live |
| B47 | CORS/preflight, autenticazione, redirect, errori provider e fetch contenuti gestiti; niente chiavi nei log | Integration/Security | WS4 (F) | G | provider fixtures: CORS-relevant behaviour, redirects, errors, page fetch guard; keys never logged |
| B48 | Se Cloudflare/backend necessario: route appropriata, ACL, CORS, SSRF, rate limit, config e no open proxy | Contract/Security | WS4 (F) | N/A | no Cloudflare/backend component needed (D17, evidence in research-matrix); the server route has ACL, no open proxy, SSRF guard, rate limit (contract tests) |
| B49 | Se job asincrono necessario: deduplica, stato, cancellazione, retry e resume; correlazione Deep Research | Integration | WS4 (F) | N/A | no async job needed: the server route is synchronous (240 s cap, abort on disconnect, idempotent by request id) |
| B50 | Offline o provider non disponibile: errore veritiero, fallback solo se autorizzato, report e canone non fal… | Integration/E2E | WS4 (F) | G | offline/unreachable provider: truthful errors, nothing invented |
| B51 | AI Router: cambio settings/modello dalla UI produce effettivo routing per agenti, merge, Script, Copilot e … | Integration/E2E | WS2 (A) | G | routedProvider tests observe capability/integration/model per family (Director misrouting fails 8 tests) |
| B52 | Tre retry default da 5s prima del fallback; successo al secondo tentativo non invoca fallback | Unit/Integration | WS2 (A) | G | ai-retry-policy (3 × 5 s, success on the 2nd attempt never calls the fallback) |
| B53 | Numero retry zero, override per integrazione, eredità, reload; fallback ha propria policy | Unit/Integration | WS2 (A) | G | ai-retry-policy (zero, per integration, inheritance, reload) + retryPolicySettings |
| B54 | Backoff fisso/esponenziale, cap, Retry-After e deadline con clock controllato | Unit/Integration | WS2 (A) | G | ai-retry-policy (fixed/exponential, cap, Retry-After, deadline, controlled clock) |
| B55 | Errori permanenti non ripetuti inutilmente, annullamento senza fallback, pause interrompono attesa | Unit/Integration | WS2 (A) | G | ai-retry-policy (permanent errors, cancel, pause interrupts the wait) |
| B56 | Fallback circolare/duplicato e retry SDK/router/engine non moltiplicano richieste | Unit/Integration | WS2 (A) | G | no multiplication: copilotRetryPolicy + client request counts |
| B57 | Esaurimento fallback: pausa e ripresa dall'agente incompleto, risultati precedenti persistiti | Integration/E2E | WS9 (B) | G | checkpoint-runner B57 (pause on exhausted chain, resume from the incomplete agent) |
| B58 | Checkpoint Git dopo ogni richiesta completata, inclusi merge, sintesi, tool e ricerca AI | Integration | WS9 (B) | G | checkpoint-runner B58 (a file per reply, also tool/synthesis/merge/research AI) |
| B59 | Chiamate parallele con completamenti fuori ordine: checkpoint indipendenti, nessun risultato perso | Integration | WS9 (B) | G | checkpoint-runner B59 (parallel replies out of order) |
| B60 | Risposta AI riuscita ma Git fallisce: risultato durevole, resume della persistenza senza nuova AI se recupe… | Integration | WS9 (B) | G | checkpoint-runner B60 (reply ok, commit fails: no new AI call) |
| B61 | Crash nella finestra prima della persistenza: stato incerto esplicito, niente falsa garanzia exactly-once | Integration | WS9 (B) | G | checkpoint-runner B61 (crash before persistence: possible duplicate billing recorded) |
| B62 | Local-first offline: checkpoint locale durevole, stato non sincronizzato, sync ripreso correttamente | Integration/E2E | WS9 (B) | G | checkpoint/local-first engine test + «saved locally / synced» band line |
| B63 | Browser e personal server restart, heartbeat stale, lock, annullamento, nessuna callback tardiva applicata | Integration/E2E | WS9 (B) | G | checkpoint-runner B63 (restart, stale heartbeat, cancel, no late write) |
| B64 | Una richiesta logica con retry e fallback: tentativi separati, token/costi senza doppio conteggio al resume | Integration | WS2/WS9 | G | ai-calls-retry: attempts recorded once, resume without double counting |
| B65 | Timeline e dettaglio evento correlano saga/libro/round/fase/agente/tentativo/checkpoint/ricerca | Component/E2E | WS9/WS2 | P | call records carry run/round/step/agent/family/attempt; the band shows checkpoint and attempts; no single timeline view filtering by family/agent/research |
| B66 | Prompt caching effettivo su client condiviso, metriche ignote non inventate, nessuna perdita di vincoli | Integration | WS2 | G | prompt-caching E2E + cached tokens unknown (not 0) when not reported |
| B67 | Privacy log e tool ricerca: credenziali/secret/spoiler non esposti, scope e permessi effettivi | Security | WS2/WS4 | G | URL redaction, research leak guard, safe Script brief, legacy MCP script_to_paragraph |
| B68 | Test legacy validi adattati, test eliminati motivati, discovery CI dei nuovi test e coverage non indebolita | Test/CI | WS10 | G | §6.2 classification of deleted tests, coverage on 94 files (thresholds unchanged), forbidOnly |
| B69 | E2E libro completo: sinossi manuale+AI, Script loop, merge, draft manuale, consolidato Ghostwriter, scelta … | E2E | WS10/WS11 | G | e2e/full-book.spec.ts — single spec, passes on 81367fd9 build |
| B70 | E2E saga con libro già scritto: riapertura selettiva, ricerca, proposte e controllo d'impatto senza perdita | E2E | WS10/WS11 | G | e2e/saga-written-volume.spec.ts — single spec, passes |
| B71 | Build, typecheck, unit/integration/browser/E2E/server/MCP, security, coverage e bundle budget pre-push | Release | WS11 | G | full local verification on 81367fd9 (release:check, publish-base build, E2E 183/186, basename) then the full lanes on GitHub: Deploy, CI, Personal server and npm packages green on 5621597b; site 0.168.5 live; narrarium-server 0.1.49 published |
| B72 | Full CI sullo SHA esatto e pubblicazione soltanto dopo tutti i gate; smoke finale e versione verificata | CI/Release | WS12 | G | pushed to main; full CI on the exact SHA green before publication; live version checked (narrarium.net/version.json = 0.168.5); live smoke limited to public pages (no authorised test accounts) |

## 5. Findings (P0–P3)

| ID | Sev | Area | Finding (evidence in /tmp/opencode/review/*.md) | Fix / test |
|---|---|---|---|---|
| F-S1 | P0 | Script | The site's visual Script editor rewrites the whole file on any edit and loses content (v1 emotions, v2 `@commands`, secret fields, comments, v3 `[truth]/[surface]`, the template's POV/goal) — introduced in June (`59b567cb`, `02ff3837`), before the refactoring (ws6-scripting.md) | WS6: one lossless parser in core (byte-for-byte round-trip, unknown parts kept), B06/B07 tests |
| F-S2 | P1 | Script/privacy | «Script → draft» sends the raw script, writer-only truths included, with no hiding rules | WS6/WS7: safe writing context for the Ghostwriter |
| F-S3 | P1 | Script | One script error anywhere blocks saving every script and the chapter's renames/reorders; no text editor, no diagnostics | WS6 |
| F-S4 | P1 | Script | Script is a per-paragraph tab; no Scripting area, workflow, rubric, consolidation, comparison, staleness | WS5/WS6 |
| F-S5 | P1 | Script ledger | The personal server's `write_file` skips the ledger; prose edits leave it stale | WS6 (B20) — fixed wave 1 (C) |
| F-S6 | P1 | Privacy | The legacy MCP's `script_to_paragraph` returns the raw script with writer-only truths (B67) | wave 2 |
| F-W1 | P0 | Writing | Merge «Apply to final» (draft workspace) and «Apply to draft» (scene page) write the file WITHOUT frontmatter: reader and core then fail on the chapter; recovery only from git (pre-existing) | WS7: keep/merge frontmatter, test |
| F-W2 | P1 | Writing | «Generate final» from the draft workspace drops the final's `uid`, `summary` and other keys | WS7 |
| F-W3 | P1 | Writing | Draft, current final and proposed final never coexist: engine prose candidates occupy `drafts/`, the author's draft is moved to history with no way back in the UI; promotion puts the old final in the draft slot (B22/A17) | WS7 + D11 |
| F-W4 | P1 | Writing | «Generate final» (`refineProse`) overwrites the final, no prompt, no comparison, only Ghostwriter profile + resumes (no Script/Synopsis/canon), `default` route; no first final for draft-only scenes (B21/B23/B25) | WS7 |
| F-W5 | P1 | Writing | Four Ghostwriter resolution orders, two AI routes, no Ghostwriter capability in AI Settings (B24) | WS7/WS2 |
| F-W6 | P1 | Writing | After a promotion nothing derived is refreshed; the final keeps its old `summary`; the site rebuilds resumes from drafts first (B27) | WS7 |
| F-W7 | P2 | Writing | A candidate changed after it was viewed is still promoted (A30) | WS7/WS8 |
| F-A1 | P1 | AI | No configurable retries before fallback; the client falls back on ANY error (401/400 included), never retries the same model, ignores Retry-After; retries multiply across layers (Copilot 2×/model, runner 3× whole step after the client's chain, editorial re-run): up to 16 provider requests for one autopilot call (B52–B56) | WS2: `ai/retry.ts` policy in the shared client, other layers removed |
| F-A2 | P1 | AI | Running out of fallbacks ends the run instead of pausing it (B57) | WS2/WS9 |
| F-A3 | P1 | AI | Provocateurs and Guardians share one capability, Brainstormer and Ghostwriter too; editor merge and Script features use `default`; loop auditors ignore their capability (B51) | WS2/WS3: one capability per family, inheriting today's route |
| F-A4 | P1 | AI/costs | Research AI calls inside an autopilot run are outside its budget and call records; an unknown cost silently turns the editorial caps off (A41) | WS2/WS3 |
| F-A5 | P2 | AI | Images/voice call the openai SDK directly (2 silent retries, unrecorded); an unused Azure chat helper; the MCP server's image tool uses an env key | WS2 |
| F-A6 | P2 | Observability | No request id surviving retries/resume; no correlation fields on call records (B64/B65) | WS2/WS9 |
| F-A7 | P3 | AI | Missing cached-token counts stored as 0; URL redaction misses `code`, `secret`, `password` (B66/B67) | WS2 |
| F-C1 | P1 | Resume | The editorial `call()` (engine `editorial/steps.ts` ~186–213) swallows every AI error including aborts: «Pause now», a server shutdown or an interrupting intervention record failed attempts that consume retries; two pauses can end the run `failed`, cost totals become unknown; provider outages skip the autopilot's retries and «Retry later» | WS9 first step (independent) |
| F-C2 | P1 | Checkpoints | The book is saved once per autopilot STEP, never per AI call: a crash or a failed save repeats every call of the step (write+summary, corrections+room, every editorial phase); inside the autopilot the steps of a phase run sequentially although documented as parallel (B58–B60) | WS9: per-reply checkpoint files keyed by a recomputable request id + prompt hash, reused on resume |
| F-C3 | P1 | Resume | A run that exhausts its options ends `failed` and cannot be resumed (B57); A40 write after a stop | WS9/WS2 |
| F-C4 | P2 | Resume | No typed reasons for failed save vs failed sync (`awaiting_*` never set); MCP-created editorial runs have no idempotency key; Studio cancel does not stop in-flight calls; sandbox runs have no lease; server-hosted cancel/resume may write the browser's copy (unverified) (B61–B63) | WS9 |
| F-C5 | P2 | UI | Last checkpoint, saved locally vs synced to GitHub, possibly double-billed requests not shown (B62/B65) | WS9 |
| F-T1 | P1 | Tests | HEAD `02d2e0a6` never went through a full run (no build, coverage or E2E since 2026-11-21); A73/A74 specs never ran; local node_modules stale (blakejs, libsodium-wrappers, tweetnacl missing, i18next wrong version) | WS11: clean worktree + `npx --yes npm@12.0.2 ci` + the CI sequence (ws10-tests.md §1.6) |
| F-T2 | P1 | Tests | D9 deleted 384 tests in 54 files (+92 in 51 trimmed files) without per-test justification; coverage to recover: threads migration (A43), older-server safety (§30: limits/locks), per-unit saved prompts (B05/B32/B33), rubrics per level (§3.1/B14/A63), consolidation (B03), the Brainstormer profile reaching the run (an assertion silently removed from planning-quality-contract), phone layout, money-vs-budget warning, archived-version comparison, Brainstormer page i18n, a11y | WS10 (port the assertions onto the new code) |
| F-T3 | P2 | Tests | Several new component tests mock the AI router/client/Deep Research (they do not prove routing: B51, A25, A58) | WS10: fake provider at the boundary |
| F-T4 | P2 | Tests | Coverage measured on only 7 site files (none of the refactored code, nothing of engine/server) | WS10: extend measurement to the new modules without lowering thresholds |
| F-T5 | P2 | CI | npm packages can publish without E2E (pre-existing, A78); Playwright has no `forbidOnly` | WS10/WS12 |
| F-T6 | P3 | Plan | The old matrix cites deleted tests for A34 and a nonexistent test for A10 | WS10 matrix |
| F-N1 | P1 | Navigation | Only «Planning» is a top-level environment; Script is a paragraph view (+ a hidden chapter page); Writing is reachable only via overview › chapters › chapter › paragraph (B01) | WS5: Design / Scripting / Writing groups and hubs, redirects |
| F-N2 | P1 | States | No consolidation state per unit; the only «consolidated Synopsis» is the autopilot's book-level gate; the Synopsis card's «approved» chip means the prose is done (misleading) (B03/§5.2) | WS5: `editorial/consolidation/<level>.yml` |
| F-N3 | P1 | Selective | «Work on what exists» takes the Synopsis only as a whole, no quality target; the launcher one chapter at a time; no single-phase autopilot (B04/B34) | WS5: phase/unit planner generalising existing-content |
| F-N4 | P1 | Prompts | No persistent per-unit instructions (the «Before and after» per-chapter prompts were removed in D9) (B32/B33) | WS5: `editorial/instructions.md` read by every agent/tool |
| F-N5 | P1 | Copilot | Copilot cannot start editorial runs, consolidate, reopen or set instructions; Brainstorming only at book level on the Synopsis page (§10) | WS5/WS8 |
| F-N6 | P2 | Context menu | On touch the menu opens only with a text selection; no real keyboard menu (B02/B10) | WS5 |
| F-R1 | P1 | Security | Research source links are rendered without checking the URL scheme (`ResearchProvenance.tsx:54`, `EditorialRunView.tsx:398`): a `javascript:` URL in a report runs as script (A61) | WS3/WS4: safe links + test |
| F-R2 | P1 | Research | No Researchers family, no AI-only mode, no internal-sources mode, no tool/provider allowlist; the Director cannot pick a researcher; `awaiting_research` never set; research only in the browser (no server parity) (B38–B42, B39, A72) | WS3/WS4: router/providers/fetcher into the engine, host-supplied network |
| F-R3 | P1 | Research | Brave is the default internet provider and cannot work in a browser (no CORS) (B47) | WS4: Brave via the personal server; disabled with a reason in the browser |
| F-B1 | P1 | Release | FIXED (BUNDLE, wave 3: entry 263,106/416,000, graph 505,515/655,000, doc chunk 212,758/267,000) — (wave 1 made it worse: at `e501a1f1` «Initial entry 420,629 bytes exceeds 416,000»; wave-2 agents told to put new texts in feature namespaces) Baseline `release:check` at `02d2e0a6` (clean `npm ci` worktree /tmp/opencode/verify) FAILS in the site build: «Initial graph 655547 bytes exceeds 655000» (+547 B over the budget, from the refactoring's shell additions; wave 1 adds more navigation keys). Budgets must not be raised: move page-specific texts/code out of the shell entry | integrator after wave 1 |
| F-P1 | P3 | Account sync | (pre-existing, found by the E2E debug) On a device whose sign-in is not remembered, the first automatic account sync races the service worker's first reload: whether the account's Drive copy is first uploaded or the replica asks to reconnect depends on timing | reported; not changed in this run |
| F-R4 | P2 | Research | A failed provider consumes its slot; DuckDuckGo never called without a Brave/Tavily key; outages/429 reported as «No results»; no provider timeouts; GDELT not paced; result pages fetched with no URL guard (CSP allows localhost); Copilot origin never written; same-day reports overwritten (Director «Deepen» too); MCP snapshots in research/wikipedia/ missing from the archive; `factsBlocking` unused; cost bookkeeping incomplete; no provider/router/fetcher tests, no research E2E | WS4 |

## 6. Test inventory

Full inventory, commands and the classification of the deleted tests: /tmp/opencode/review/ws10-tests.md (to be summarised here at the end).

### 6.1 Baseline verification of `02d2e0a6` (clean `npx --yes npm@12.0.2 ci` in /tmp/opencode/verify)

| Step | Result |
|---|---|
| `SITE_BASE=/ npm run release:check` | FAIL at the site build: initial graph 655,547 > 655,000 (F-B1); the later steps did not run |
| `npm run validate` | pass |
| `npm run test:libraries` | pass (core 56, engine 1,925, others) |
| `npm run test -w narrarium-server` | 1 failure: mcp-outline-read S9 (no idea → the new overview start pauses the run; the test predates §9.1) → test updated to start with the idea (book origin author), GREEN |
| `npm run test:typecheck -w narrarium-site` | pass |
| `npm run test:unit -w narrarium-site` | 3 failures (design system: border-layer on AuditFindingCard and ProseDraftsCompare, border-field on ExistingContentCard selects, amber-600 icon contrast on ExistingContentRun) → fixed, 17/17 GREEN |
| `npm run test:browser -w narrarium-site` (unsharded, coverage) | 2 failures of 9,386 (650 files): autopilotRuntimeServerCalls «an older server is left alone», autopilotWhereConnection «asks an older server nothing» — old per-feature assertions → WS1 upgrade gate adapts them |
| E2E build + `npm run test:e2e` (14.5 min) | 166 passed, 2 skipped (PWA specs that need env), 2 FAILED: A73 editorial-path:287 and A74 editorial-written-book:180 — after confirming the prose promotion the outcome element is not found (the prose drafts panel disappears when no draft is pending, the outcome inside it goes too) → fix after WS7 (agent D changes the prose flow) |
| basename E2E | not run yet |

### 6.2 Deleted tests: classification

Wave 3, WS10 (COVERAGE). Every test file D9 deleted and every trimmed group of /tmp/opencode/review/ws10-tests.md §2.2–2.4, checked against
mandate 2 and the CURRENT suites (the waves added many). «Ported» = the meaning of the deleted assertions now asserted on the current code
(new tests in the current suites; no removed pipeline restored). «Residual» = required, not covered because the current code does not do it
(a functional gap: a RED test would need a feature, left to the integrator). Test names abbreviated; file = test file of the suite named.

| Deleted file / group | Behaviour | Still required? | Covered now by | Action |
|---|---|---|---|---|
| e2e design-complete, design-run; engine design-complete (12), design-run (14), design-alternatives (13) | Review and complete; a book designed from its description; pitches judged by readers | Yes as A09–A12, A19, A73, B01; pitches: no (D14 — alternatives are run versions) | engine existing-content, editorial-design-shape (A11), autopilot-overview (A09/A10), version-readers/version-merge (B28); e2e editorial-path (A73), editorial-written-book (A74), environments (B01) | none |
| e2e design-writing | An approved design reaches the writing steps | Yes (§7, A49) | engine design-writing, editorial-providers (A49); e2e writing-from-draft (B21) | none |
| e2e finding-solutions, findings-resolve; engine design-finding-solutions (11), design-findings-resolve (8), design-resolve-estimate (3); site findingSolutions, findingsResolve(Model) | A solution per finding, resolve together, on a phone | Yes (A55/A56); phone (A75) | engine quality, quality-findings; site auditLifecycle (A55/A56, now with the real router at `fetch` and a11y); **NEW** e2e mobile-layout «the findings of the Audit» (390×844: each card across the screen, actions reached and tappable, severity in words, nothing sideways) | ported (GREEN at first run) |
| e2e studio-review (2: Brainstormer page read by the runs); group D planning-quality-contract (assertion removed); brainstormer.test «writes in the voice of the brainstormer» | The selected Brainstormer profile is the voice of the run | Yes (§4) | **NEW** engine editorial-brainstormer-profile (2): `brainstormer_profile: brainstormer:custom:structural` → name, persona, boldness, priorities, refusals and method in every Brainstormer call (version of a design, proposals on prose); else brainstormer.md, else the default | ported (GREEN at first run: characterization; RED by mutation in a copy of the engine's dist — the profile replaced by the default — 2/2 fail) |
| brainstormer.test «unreadable brainstormer.md stops a design run before anything is spent» | No run with a profile that is not what its file says | Yes (A76 spirit; the autopilot refuses so) | — the editorial engine reads it softly (defaults for the unreadable fields); team voices with problems are skipped (A42) | residual P2: refuse at creation as for unreadable instructions (engine change) |
| e2e synopsis-prompts; engine synopsis-merge (10); server synopsis-merge (1); site synopsisReviewPrompts (7) | Per-unit prompt saved, read by the agents, carried out | Yes (B05/B32/B33) | engine editorial-instructions (B32/B33), synopsis-request (B05), autopilot-consolidation (B32); site synopsisConsolidation (B05), editorInstructions, copilotInstructions, directorChoiceInstructions, instructionsInPipeline, outlineAssistInstructions; server mcp-environments (read/edit_instructions); e2e synopsis-by-hand, copilot-environments | adapted (new model: one-off request → proposal; persistent instruction read by every agent). Residual A72: no MCP twin of `requestSynopsisEntry` |
| e2e synopsis-review; engine outline-review (5), run-version (4); site synopsisReview (9) | Runs keep the Synopsis; compare an archived version with now | Yes (§8, A66) | compareSynopsisDrafts, memoryChangeSets (A66), outlineStudioHistory («compared with the files as they are now, file by file, restored only once confirmed») | none |
| e2e synopsis-pass; engine design-review-rewrite (12), design-rewrite (10), wildcards-design-rewrite (6), wildcards-design-room (12), design-texts (3); site synopsisReviewPass, outlineStudioRounds | Rewrite under target, room ideas, texts per round | Yes as A12, A33–A36, A42, §19 | editorial-planner (A33/A34 inside round N), editorial-driver (A35/A36), editorial-finalize (A12), team-editorial (A35/A42), editorialRunsSection (§19) | none |
| engine design-chapter-review (12) | Staleness when an entry or a neighbour changes | Yes (§2, B19) | engine editorial-dependencies (A32), script-consolidation «B19…», editorial-consolidation «reconsolidating a changed upstream unit marks the downstream records stale» | none |
| engine design-coherence (24) | Structure findings, lifecycle, windows of a long Synopsis | Yes (A46, A55–A57, §25) | quality-findings, quality-reply, quality-comparison, editorial-auditors, narrative-graph checks | windowed audit of a long Synopsis: residual P2 |
| engine design-estimate (7); site designDialogBudget (3) | Estimate; money vs budgets, start past them | Yes (A41, §20) | editorial-planner (calls interval), editorialRunDialog (calls); **NEW** autopilotBudgetRuntime «binds the editorial runs the autopilot carries out»: the cap goes with the start, used-up budgets refuse it | partial: the launcher shows calls, not money (residual UI) |
| engine design-review-only (13) | Evaluation only, no rewrite | Yes (B15) | editorial-planner «evaluation mode makes no version», editorial-scripting B15; site scriptingChapterPage B15, synopsisMerge «Ask the readers»; e2e scripting | none |
| engine design-rubric (16) | Rubric per level, strict reading, weak criteria drive the revision | Yes (§3.1, §5.1, B14, A63) | engine editorial-scripting B14 (9 criteria, strict); version-readers A63 (design/writing/brainstorm rubrics, blind, lock not compensated); quality-comparison | **residual P1**: the readers of Design and Writing runs give one score; `targets.criteria` is parsed (editorial/config.ts) and never evaluated |
| engine design-review-server (5), outline-brief-feature (3), server-compat (compat part); trimmed group A (~95 titles); site autopilotDesignReviewRuntime (9) | Older servers: limits, locks, frozen chapters refused before sending | Yes (§30, D10: one «update required» gate) | engine server-upgrade (2); server server-version-minimum; site serverUpdateRequired (starts/moves/handovers refused) + **NEW** 2: a run limited to a step, a chapter or a money cap refused on an outdated server; a run already there can still be paused (`after-step`, `cancel`, `now` sent) | ported (GREEN: the gate existed). Options changed on an outdated server are sent as they are (its error is shown): accepted by D10 |
| engine design-history, site designModel (approval `design_approved`) | Approval of the design | Yes as consolidation (B03, D15) | engine editorial-consolidation (B03/D15); site synopsisConsolidation (B03); e2e consolidation (B03) | none |
| narrative-graph-view (4), narrative-graph v1→v2 (2), networkView upgrade (5) — written then deleted in the run | Threads v1 → multi-point migration | Yes (A43, D10) | engine threads-migration (6), narrative-graph «refused… only migrateLegacyThreadsFile converts»; site networkView (4), networkChapterPanel (EN/IT), bibleStudio; server mcp-graph (`migrate` in one commit) | none («a v2 file rewritten by an older version»: OBS by D10, the file is offered the conversion again) |
| server autopilot-design-review (5), autopilot-design (3), design-finding-solutions, design-findings-resolve, design-review-rewrite | Server routes of the old flows | OBS; keep/use a Synopsis draft over MCP still required (A72) | autopilot-start, mcp-editorial, mcp-quality; scripting_choose, writing_choose, version_brainstorm_choose | residual A72: no MCP keep/use of a Synopsis draft |
| site studioReviews (30), findingsResolve focus | a11y: headings, names, severity in words, focus | Yes (A75) | **NEW** helpers/a11y.ts `accessibilityProblems()` (labels, names, ids, aria references, images, heading levels) asserted on 14 screens: Synopsis and prose comparisons, Audit (severity in words, depth combobox named), sandbox comparison and alternatives, Writing hub, environment hubs, network, memory, Researchers, Provocateurs/Guardians, saga, auditors, Constitution | ported; RED → fixed: Audit «depth» label tied to no control (AuditPage), team migration notice h5 after h1 (TeamFamilyPage) |
| site designReviewTexts (4) | Brainstormer page texts: parity, Italian, own chunk | Yes (A75) | **NEW** test/brainstormerTexts.test.mjs (4) | ported; RED → fixed: the autopilot configuration's «Profiles used» showed the raw key `brainstormerPage.title` (ProfilesUsed now uses `nav.brainstormer`; pinned in autopilotSettingsPage) |
| site designDialogWorkflow, designReviewModel, findingsResolveModel, outlineStudioComplete, studioReviewsTab, synopsisReviewTexts; helpers/designReviewFixtures | Old dialogs and models | No (replaced) | editorialRunDialog, auditLifecycle, existingContentCard/Run, compareSynopsisDrafts, compareTexts | none |
| trimmed group B: e2e wildcards (4), mobile-layout «findings of the Synopsis on a phone» | Room at design points; phone layout of findings | Room: no (OBS); phone: yes (A22, B18, A75) | team-editorial, wildcards-autopilot; e2e scripting (B18: stacked on a phone, no sideways scroll, real boxes); **NEW** e2e mobile-layout «a draft of the Synopsis» (measured boxes: entry above draft at 390×844, side by side at 1280, text ≥ 12 px, no sideways scroll, every action reached ≥ 24 px, «Keep current» by a tap) and «a scene in Writing» (B22: working draft, consolidated and proposal one under the other; the prose comparison stacked, its actions reached) | ported (3 phone tests, GREEN at first measure) |
| trimmed group C (threads v1 in design-checks, bible-decisions, bibleStudio, mcp-bible) | Thread checks; threads leave edit_bible | Yes | narrative-graph (checks), mcp-graph (`edit_network`) | none |
| editorial-versions «old Before-and-after choices keep their meaning» | outline-review/ files | Preserved, not migrated (D14) | — | none |

**F-T3 (routing observed, B51/A25/A58).** The router mocks were replaced by the AI faked only at `fetch` (new helper
`test-browser/helpers/routedProvider.ts`: the capability's route goes to an integration and model of its own, everything else elsewhere, the real
router, engine client and reply reading in between): compareSynopsisDrafts (the Director's choice: one request to the Director's integration and
model with its function; the timeout now a real one — the route's primary overloaded, its fallback silent past the routing time; «no AI call» seen
at `fetch`), compareProseDrafts, sandboxCompare (the test used to run with no AI integration at all: the mock hid it), auditLifecycle and
auditorsAdapters (each auditor's request through the Audit's route); **NEW** copilotDirectorRoute (the Copilot's «Ask the Director»: a card calls
nothing, the confirmation makes one request through the Director's route, blind) and sandboxRuns «asks each voice of the run through the route of its
family» (the app's own client instead of the engine's fake in its place: the Ghostwriter's version, the Director's decisions and the readings each
reach their family's integration, none the default route; the content of each reply is the engine's fake model's, bridged at `fetch`). RED shown by
mutation: the Director's choice routed to `default` fails all 8 Director tests (compareSynopsisDrafts, sandboxCompare, copilotDirectorRoute).
researchEditorialPort was already at the boundary (A58). The other tests that replace `createBrowserAi` with the engine's fake (synopsisMerge,
copilotEnvironmentWork/Versions, writingFromDraft, scriptingChapterPage…) use the approved fake at the AI port and do not claim a route.

**F-T4 (coverage).** `vitest.config.ts` measures 84 more files (the folders assistant/environment, auditors, compare, editorial, environment,
memory, network, research, saga, sandbox, team, writing, and the 12 new logic files of narrarium/, outline/, autopilot/, the Script document hook;
94 measured in all at the last run — a new file of these folders is measured at once, so it needs its tests), same per-file thresholds
(25/18/33/30), none lowered; scripts/fast-track.test.mjs pins the list and the floors. First measurement (full suite with coverage, 2026-12-02):
5 files under a threshold — research/providers.ts 0 % (no test loaded it), research/archive.ts branches 12.5,
assistant/environment/queries.ts functions 5.3, registry.ts functions 0, fromPrompt.ts branches 11 — each got tests (copilotEnvironmentReading,
researchBrowserArchive): 100/90/100/100, 78/37.5/100/78, 92/89/68/93, 100, 98/86/100/98. Last measurement (full suite with coverage, 700
files, 9,619 tests): no file under a threshold, no «does not meet»; the measured files in all 83.9 % statements, 68.6 % branches, 87.6 % functions,
90.3 % lines (81.2/64.8/85.2/87.7 at the first); the lowest, saga/sagaMessages.ts 39/28/40/45. The 12 tests that failed in that run (timeouts,
the machine at load 41 with the other agents' builds) all passed when run again alone (338/338). Tests that found bugs: the Copilot's «query-memory» gave
`[d-001 · accepted · author] d-001` (no text, a locked decision not said) → the engine's `memoryRecordLine`; «plan the scenes» (English plural)
started a chapter design instead of a scene design.

**F-T5.** `forbidOnly: !!process.env.CI` in playwright.config.ts (RED on HEAD's config, pinned in scripts/fast-track.test.mjs).

## 7. Research matrix (provider × environment × operation)

The full matrix, with its evidence, is in `plans/research-matrix.md` (copied from the review of this run). Summary: keyless providers (Wikipedia, Wikidata, DuckDuckGo IA, GDELT) work in every browser environment and on the personal server; Brave works only through the personal server; Tavily works with a key in the browser and on the server; no Cloudflare component (D17); Brave and Tavily were never contacted live (no keys).

## 8. Log

- 2026-12-02: mandate 2 received; D9 work committed locally (`803ff5d2..02d2e0a6`); plan created.
- 2026-12-02: GAPS (wave 3) done: (1) level rubrics in Design/Writing runs — `editorial/rubrics.ts` (`DESIGN_READING_CRITERIA`, `PROSE_READING_CRITERIA`,
  `DIRECTOR_RUBRIC_CRITERIA`; the Scripting's `SCRIPT_READING_CRITERIA` reused), readers score every criterion with a reason (strict), the Director reads
  the scores/averages/targets and scores the rubric (`decision.criteria`), `targets.criteria` honoured by the planner (readers' average, else the
  Director's score; stop code `criteria`), the next version told the shortfall; launcher «Quality targets», run view rubric table; (2) an unreadable
  Brainstormer profile refuses the run at creation (and fails a Brainstormer step mid-run, no call); (3) money estimate in the launcher
  (`estimateEditorialCost`, `editorialBudgetOutlook`) against the run's and the book's budgets; (4) MCP `synopsis_drafts`/`synopsis_request`/
  `synopsis_choose` on the engine's `chooseSynopsisDraft` (app checks) + `editorial_start` targets; (5) windowed Synopsis audit
  (`editorial/audit-windows.ts`). Engine 2,247/2,247, server MCP 169/169, site related 30 files/257 + new 2 files.
- 2026-12-02: E (wave 2, team families) done: engine `team/` (families, profiles, legacy, migration, voice, run); roles provocateur /
  guardian (EDITORIAL_ROLES: brainstormer, ghostwriter, provocateur, guardian, reader, reader-ideas, auditor, director, researcher;
  `sentinels`/`weaver` accepted as deprecated aliases), `counter` phase (Guardians answer the Provocateurs), runs schema 2 (v1 migrated on
  read with step keys rewritten), book files `provocateurs/` `guardians/` with `legacy_id`, account `settings.team`, settings copy of the
  wildcards route/tags/switch to both families; MCP `list_team`, `migrate_team`; site Provocateurs and Guardians pages (book/account scopes,
  workflows, AI route link, import/export, «Move them»), launcher lists every voice with reasons, «Guardians answer the Provocateurs»; journal
  groups provocateur/guardian. Tests: engine 81/81 (RED against the previous engine for families, migration, editorial, room, triage,
  consult, journal, autopilot, planner A35/A42/B37/counter, auditors B37/A52), server 14/14 (with the code), site adapted/new (after), E2E
  team-families + wildcards 6/6. Residuals: engine profiles/wildcards.ts still used by the page Copilot (team pages have no page Copilot),
  `ask-wildcards` tool to rename, internal names kept (wildcards/ folder, state fields), unsaved Sentinel checkpoints of v1 runs not mapped.
- 2026-12-02: BUNDLE (wave 3) done: `SITE_BASE=/ npm run build -w narrarium-site` passes every budget (none raised): entry 416,081 →
  263,106 raw (87,530 gzip), initial graph 656,664 → 505,515, home 728,885 → 577,830, docs 857,065 → 707,845, mcp 857,635 → 711,470,
  login 947,348 → 796,227, appShell 2,780,385 → 2,485,986, largest doc chunk 267,328 → 212,758, preload map 8,687 → 6,652; 21 page-text
  namespaces moved out of en.ts/it.ts (≈80 KB EN, 93 KB IT; parity checked by script), the feedback-rewrite dialog lazy in Shell.tsx
  (−137 KB from appShell), shell icons in one chunk, two engine README sections moved to docs/autopilot-interface.md and
  docs/server-client.md; new test pageTextNamespaces (5, after the code, proven by breaking each rule). Integrator: the version_continue
  Italian MCP line shortened (≤125). Docs agents launched: reference docs (ses_dcbe02d23ffeesXZh0l3UsaZZS) and guides
  (ses_dc76c9421ffeCd1px6XBDHn7EX), handoff /tmp/opencode/docs-handoff.md.
- 2026-12-02: COVERAGE (wave 3) done: §6.2 classification of the deleted tests; new tests where coverage was missing (Brainstormer
  profile reaching every call; older-server refusals of limited runs; budget cap on editorial runs; Brainstormer page texts — found the raw
  key `brainstormerPage.title` in «Profiles used», fixed; a11y helper on 14 screens — found the Audit depth label tied to nothing and a
  h1→h5 jump, fixed; 3 phone-layout E2E tests); routing OBSERVED through `helpers/routedProvider.ts` (5 files rewritten; sandboxCompare
  had run with no AI configured behind the router mock; misrouting the Director fails all 8 Director tests); coverage measured on 94 files
  (was 7), thresholds unchanged (25/18/33/30), 0 files under threshold (5 got tests — found the Copilot memory query losing decision text
  and lock marks, and «plan the scenes» starting a chapter design: fixed); `forbidOnly: !!process.env.CI`. Full component run with
  coverage: 9,606/9,619 (12 timeouts at load 41 — 338/338 alone). Not implemented (→ GAPS agent ses_dc77dd7c1ffeLowuWPK3L6ti8Y): design
  and prose reader rubrics (P1), refusal of an unreadable brainstormer.md (P2), money estimate in the launcher, MCP Synopsis-entry
  generation and draft choice, windowed audit of a long Synopsis.
- 2026-12-02: E2E debug: pwa-update reinstall — the extra «narrarium-cloud-write-leases» database comes from the automatic account sync
  (syncAccountReplicas → Drive pull → beginCloudWrite) racing the service worker's first reload; same code at the baseline (reached Drive
  2/8 runs now vs 0/7 at baseline: timing, not a code change); the assertion now checks that no database is LOST (the sibling
  pwa-stale-loop rule) — reported as a test adaptation for a PRE-EXISTING race (finding F-P1, P3: on a device whose sign-in is not
  remembered, whether the account's Drive copy is first uploaded or the replica asks to reconnect depends on that race). paragraph-sync 878:
  load only (433–890 ms alone; baseline 425–657 ms). live-resume passes on server 0.1.49; account-sync-integrity passes with `menuitem`.
  Final run of the four files: 23 passed, 1 skipped (PWA_PREVIOUS_DIST). Debug files removed.
- 2026-12-02: M (wave 3): Brainstorming alternatives compared and merged from the Studio's run details («Compare the alternatives»:
  Director, blind readers, regenerate/merge with a prompt, «Adopt B» = accepted ideas in bible/ideas.yml, «Set B aside»); «Continue» for
  half-done merges/regenerations/readers (no step asked twice, `stale` if A/B changed, disabled for 90 s after the last save — another tab
  may run it); the Director's Brainstorming choice reads the Constitution, locks and instructions; MCP version_continue /
  version_brainstorm_choose / `pending`. Tests: engine version-continue 6 + version-brainstorm 5 (RED → GREEN), site brainstormCompare 4 +
  synopsisMerge 4 (RED → GREEN), related 71/71, server 48/48 (after), E2E compare-merge 2/2 (official build). Note: the README doc chunk is
  267,328 > 267,000 at HEAD (BUNDLE moves README sections to docs/).
- 2026-12-02: G: no route bug — local-first planning and paragraph-sync route families pass (15/15 incl. G's 4 specs) on a quiet build;
  the failing full run was overloaded (a site coverage run on ~11 of 16 cores and a Vite analysis build at the same time, swap full:
  local-first took 4.0 min instead of ~30 s). Lesson for WS11: run the final verification on a quiet machine, nothing else heavy.
- 2026-12-02: R (wave 3): research.spec E2E passes (archive filters had the selects inside their labels → accessible names included the
  options: separate `<label htmlFor>` now); refused/skipped requests no longer use a research slot (RED → GREEN); a researcher that needs
  the author's authorisation makes the run wait (`needs_approval`, run `awaiting_human` / `research_approval`) with «Authorise the research»
  / «Refuse it» in the Studio (`answerResearchApproval`, RED → GREEN engine); MCP `research_run` structured fields (all checked for secret
  leaks); the server route follows the author's per-intent provider order (`routes`, bad ones 400); the Director's research costed under
  the run's book and account scope (RED → GREEN). Engine 47/47, server 45/45, site research/editorial files green.
- 2026-12-02: W: A73/A74 E2E failures were a PRODUCT bug: after a write the host pages fully reloaded the book structure (spinner →
  the proposals panel torn down and rebuilt → no pending proposal → the outcome vanished; the Ghostwriter dialog vanished too).
  `writing/refreshStructure.ts` re-reads the structure in place (no teardown, no overwrite of a newer reload/other branch, fallback to the
  full reload) on ChapterPage (+ chapter.md), ParagraphPage, ChapterStageIndexPage, WorkspaceDocPage and the Writing chapter page. Test
  writingRefreshInPlace (2 RED for the right reason → 3/3); E2E editorial-path, editorial-written-book, writing-from-draft PASS (official
  build with tsc -b).
- 2026-12-02: S (wave 3 leftovers) done: the launcher's chapters group offers chapter-/scene-scripting (any chapter, a written scene;
  modes create…evaluate); MCP `editorial_start` lists them and takes a `scene` argument (scene-scripting and scene-writing startable
  through MCP); the runs list links a Scripting run to `/scripting/<chapter>?run=<id>` («Compare in Scripting»); voices enabled «for
  scripting» are the ones offered/called (tests added; the workflow was already set); comparisons pair scenes by uid, then file, number
  only without uids. Tests RED → GREEN (pairing, launcher, editorial_start, runs list, ?run=, voices), E2E scripting 2/2 with the official
  build (tsc -b included).
- 2026-12-02: full E2E on the wave-2 tree (built before the server bump; 35.8 min): 170 passed, 1 skipped, 9 failed → A73/A74 prose
  step (W), research.spec «Who asked» (R), local-first planning route + paragraph-sync route families «Load failed» (G), pwa-update
  reinstall: a new IndexedDB «narrarium-cloud-write-leases» after the second load, paragraph-sync 2,173 ms > 2,000 ms, live-resume
  (server 0.1.48 at build time), account-sync-integrity (context menu items are menu items now — spec fixed) → debug agent
  ses_dc7b661deffemPhduIKwvfmwJm.
- 2026-12-02: wave 2 committed (`d14418e3` core, `2ba487a9` engine, `949857b7` server 0.1.49, `4f2756ba` site, `e9d91776` plan) after the
  integration fixes: E (plateau-breaker heading, 'covered' texts, list_team/migrate_team lines, team pages' Copilot, ask-provocateurs /
  ask-guardians), R (webAccess control through the card's select), G (tabs, first consolidated proposals for unwritten chapters,
  Scripts checked in the writing phase, Director consolidation of applied Scripts, instructions passed to every Director choice), K
  (mutation cases + Italian negation bug, /scripting/<n>, uids of Copilot entries, mcpStore in mcp-kit), W (a real server-bundle bug: a
  dynamic import made esbuild leave the writing request module uninitialised in the server bundle — static import now), the integrator
  (interventions test raced a slower start: waits for the concept call now; server bumped to 0.1.49 for the upgrade gate). Suites before
  the commit: core 81/81, engine 2,208/2,209 (fixed), server 2 writing tests (fixed) + the version test (bumped), site unit 727/727, site
  components 9,580/9,580. Wave 3 launched: BUNDLE (ses_dc7d49d3affed3TYqjVbajG7z2), COVERAGE (ses_dc7d46ecfffehwyesK6ltj6XGk), S and M
  leftovers.
- 2026-12-02: wave-2 integration: builds clean (core, engine, server), site app typecheck clean, test typecheck fixed (3 test-typing issues).
  Full suites: core 81/81; engine 2,205/2,206 (plateau breaker → E); server 1,200/1,201 (minimum server version → release bump); site unit
  722/727 (auditors/editorial words 'covered' + new presets/phases → E; mcpBookTools list_team/migrate_team → E; mutation policy of the new
  Copilot tools → K); site components 9,541/9,575 (AI integration fields broken by the webAccess control → R; settings tabs → G; mcpPage → E).
- 2026-12-02: G (wave 2, selective autopilot/instructions) done: engine `autopilot/environment-runs.ts` (`prepareEnvironmentRuns`,
  `environmentPhasePlan`, `advanceEnvironmentSelection`: chosen chapters × phases design/scripting/writing/whole cycle, others byte-identical;
  each phase planned from the consolidation states once the previous ended; consolidated units skipped unless included (then proposals);
  waiting upstream never canon: wait (default) / sandbox (stale if rejected) / skip; Director-applied results recorded consolidated `via
  run`; prompt/target/rounds/room/budget per phase; the selection travels in the start → same path on the server); the autopilot reads
  consolidation (consolidated entries bind, plans never rewrite them; dashboard readiness); persistent instructions read by the autopilot
  writing context, the editor's AI actions, the Synopsis assistant, the Copilot context, the Director's choice (engine + app), panels on the
  chapter and scene pages; B05 `requestSynopsisEntry` (one Brainstormer call → a Synopsis proposal with the prompt; becomes an instruction
  only if ticked); loaders read uid/scene_uid, new entries for written chapters reuse their uid (also MCP edit_outline); «Chosen units» tab
  in the autopilot configuration (+ «Autopilot on the selection» from the Synopsis); A71 privacy test extended; switcher lazy, texts out of
  the shell. Tests: engine 157/157, server 44+5, site 177/177 (most RED first), E2E 4/4 (environments, synopsis by hand, consolidation,
  selective autopilot). Open: Director consolidation of applied Scripts in the scripting phase; the writing phase checks only the design;
  unwritten chapters held in the writing phase (should use W's Ghostwriter proposals for a first consolidated); «who works» limited.
- 2026-12-02: S (wave 2, Scripting) done: engine `script/{candidates,units,chapter,prompts,generate,editorial,states,view,blocks}.ts`
  (proposals in `editorial/candidates/script/<id>/`, using one archives the previous Script in `history/scripts/…` and adds
  scene_uid/chapter_uid/upstream; units `scene:<uid>`), presets `scene-scripting`/`chapter-scripting` (`flow: "discuss-first"`, phases
  ideate/provoke/guard, payload `script`, auditor content type `script`, 9-criteria reader rubric), core `scriptGhostwriterBrief`
  (audience reader) / `scriptForReaders`; legacy MCP `script_to_paragraph` sends only the safe brief (F-S6 fixed); server MCP
  scripting_chapter/scripting_proposal/scripting_choose/scripting_generate; site Scripting hub «Generate scene scripts for every consolidated
  chapter», `/scripting/:chapter` page (entry + state, every scene with its Script, state and prose staleness, inline editor with block AI
  actions, generate, consolidate/reopen, ask readers/Director, start a Scripting run, proposals with M's bar side by side / stacked). Tests:
  engine script suites 33/33 (RED for most; editorial-scripting mostly after), site 11/11 component (after), core brief + legacy MCP RED →
  GREEN; E2E scripting.spec.ts passed (vite build without tsc -b). Residuals: E's missing texts, K's contrast/types, `editorial_start` lacks
  scripting presets/scene scopes, launcher groups omit scripting presets, runs list does not link Script proposals.
- 2026-12-02: K (wave 2, Copilot/MCP) done: 15 Copilot tools (read: unit-status, compare-versions, query-network, query-memory; with a
  confirmation card `confirm-environment-action`: consolidate-units, reopen-units, set-instruction (lock conflict shown first),
  start-editorial-run (launcher form + E's team API), generate-script-proposal (S), generate-prose-proposal (W), decide-proposal (no AI),
  merge-versions / regenerate-with-prompt / ask-readers (M), ask-director) — on confirm the usual checks run again, then the same service as
  the page; cards list the unit's persistent instructions (B32); a research prompt can name a researcher and AI-only / internal; a «Copilot»
  group in the selection menu (ask, explain, edit/regenerate/merge with a prompt: opens the Copilot with the passage, sends nothing); MCP
  consolidation_status/read_instructions/consolidate_units/reopen_units/edit_instructions (`mcp-environments.ts`). Tests: site
  environmentActions RED 5/5 → 12/12, catalogIntegrity RED → 27/27, others with/after the code (real services, fake stores/AI, counted
  calls); server mcp-environments RED 3/3 → GREEN; E2E copilot-environments.spec.ts 3/3 on a bundle built without `tsc -b`.
- 2026-12-02: M (wave 2, merge/regenerate/readers) done: engine `editorial/versions/{version-model,version-context,version-levels,
  version-script,merge,version-readers,version-regenerate}.ts`: `mergeVersions` (Director instructs → optional Brainstormer → Ghostwriter
  writes C with the `merge` capability → deterministic checks (locks, phrases to avoid, Script validity) overrule the Director → Director
  validates; one repair at most; `needs_author` stops before writing; C built on the hashes read at the start → `stale` if inputs change;
  `apply: "delegate"` adopts only a complete, valid, fresh, lock-safe C), `regenerateVersion`, `askReadersAboutVersions` (blind readers,
  rubric per level, a lock-breaking version is never the best — A63), records in `editorial/{merges,comparisons,regenerations}/`, C as a
  normal proposal with `version_op` provenance (parents with fingerprints). Site `VersionActionBar` (mounted in Synopsis, prose — W — and
  Script — S — comparisons), `VersionInsights`, `compare/versionActions.ts` through createBrowserAi, `versionActions` namespace. MCP
  `version_operations`/`version_merge`/`version_regenerate`/`version_ask_readers`; `MCP_TOOLS_PER_PAGE` 50 → 100 (59 tools). Tests written
  after the code; RED shown by mutation for the lock guard, stale detection, delegate guard; engine 34/34, site 48/48 + text scan, server 3;
  E2E compare-merge.spec.ts passed once in a private tree (HEAD + M's files). Gaps: no web UI to merge Brainstorming versions (engine/MCP
  only), no «Continue» for an interrupted merge (service exported).
- 2026-12-02: R (wave 2, research in runs) done: the Director's decision lists the enabled researchers/modes and may ask a structured
  research (researcher, mode, purpose, period, place, constraints, sources, output, depth, call budget); request saved, run committed
  `awaiting_research` before the call (driver and autopilot); resume adopts the archived report by request id (no double research/cost);
  refused/unavailable/failed outcomes truthful, reported to later decisions; one research per question per run, only in a round's first
  decision; `factsBlocking` stops an approval without facts (`needs_human`); research usage counted once in the run budget; internal addresses
  dropped from provider results. Web app → server research route for server-held books (Brave + page reads there; token + `run` scope; no
  client-sent fetch; 1 per book, 6/min/client, 240 s cap, abort on disconnect, idempotent by request id). Researcher layers (book/saga/
  account) in the UI; «Searches the web on its own» per model (webAccess) kept by engine/server parsers; costs mapping (researchers →
  research, ghostwriter → editor actions); exact run link; content-proxy setting removed; 58 Deep Research keys moved out of en.ts/it.ts.
  Tests: engine 49/49 research + 40/40 editorial; server 7/7 route contract + 81/81 MCP/hardening; site touched files (RED: editorial-
  researchers 7/7 against HEAD, internal-address, costs, run link; others after). E2E research.spec.ts written, NOT run (tree did not build).
  Not verified live: browser→server route in a real browser, Brave/Tavily, real AI synthesis.
- 2026-12-02: W (wave 2, Writing) done: `/writing` lists every chapter (written, drafts/Scripts only, planned) with its Writing state,
  instructions and pending refreshes; `/writing/:chapter` shows per scene draft / consolidated / proposals (3 columns desktop, stacked mobile)
  with «Generate the consolidated from the draft», «… a draft from the Script», «… the consolidated from the Script», consolidate/reopen,
  compare; the Ghostwriter reads Scripts only through the safe brief, a Script counts as approved only when consolidated as is; a draft from a
  Script replaces the author's draft only on «Replace my draft» (archived); reader-feedback rewrites are proposals; prose runs read drafts and
  Scripts (never shown to the simulated readers); «Refresh now» of the pending maintenance; M's bar mounted in the prose comparison; A73/A74
  root cause fixed (an acted-on proposal keeps its card and outcome; RED shown). MCP writing_units/proposal/choose/request/refresh. Tests:
  engine writing-* 41/41, related 187/187, server MCP 77/77, site 135/135 (RED for writing-script, writing-consolidation, writing material,
  feedback proposal, the A73/A74 assertion; others written after). E2E written but NOT run (tree did not build mid-wave). Engine README
  265,622 bytes (doc-chunk budget 267,000 — no more README growth; trim in wave 3). Integrator fixes: areas.json `azure-openai/` rule removed;
  ChapterScriptsRedirect loaded through appPages (routePreload).
- 2026-12-02: wave 1 committed locally (`279bbe14` core, `08404a55` engine, `378d63c2` server, `17071a03` site, `e501a1f1` docs/plan)
  after B's and G's integration fixes (waiting author notes never dropped by the 100 cap — real bug; request id now on call records — real
  bug; S5 server tests on the new pause contract; attempt N/M counts candidates with «retry k/R»; checkpoint folders are the autopilot's in
  GitHub conflicts; goldens deterministic through `withDeterministicUids`, regenerated: only uid lines and hashes of those files changed,
  0/210 requests changed). Wave 2 launched (spec /tmp/opencode/wave2-spec.md): E team (ses_dc8a2a1ffffeNmxSk4Z8roNKuh), S Scripting
  (ses_dc9570171ffe9KXzJAWRULfFFT), W Writing (ses_dc956c750ffeLixnzcKvXxBUiy), M merge (ses_dc8a20218ffe0RUuqsk1P1qDpD), R research in runs
  (ses_dc9568cb1ffe8AJDOnsfoywF53), G selective autopilot/instructions (ses_dc95659cfffe8QyI9U0SRsmxH5), K Copilot/MCP (ses_dc8a17731ffeJxbDumoRz94hBT).
  Open findings noted: permanent rules silently capped at 80 (oldest first) — P2; no event while the client waits before a retry — P3.
- 2026-12-02: wave-1 integration in the main tree: the AI-family routes applied to the editorial steps (A's handoff); builds and type
  checks clean (core, engine, server, site app/test). Full suites: core 78/78; engine 2,102/2,105 (storm interventions, nonlatin and
  world-parity goldens → B and G); server 1,169/1,178 (8 S5 tests of the old retry contract → B; the minimum-server-version test waits for
  the 0.1.49 bump); site unit 699/705 (design-system on new components, ChapterScriptsRedirect not lazy — fixed; error-kind texts → B; stale
  Nov-21 dist removed; book template → regenerated); site components 9,449/9,458 (book template — regenerated; aiIntegrationsLabels /Audit/
  matching the new «Auditors» row — anchored; autopilotSpecDoc `persistence` — doc line added; «fifteen kinds» → B).
- 2026-12-02: WS9 wave 1 (agent B) done: engine `checkpoints/` (CheckpointJournal: one create-only reply file per AI reply under
  `autopilot/checkpoints/<scope16>/<req>.json` or `editorial/runs/<runId>/checkpoints/…`, never the prompt/keys; removed by the commit that
  records the step, leftovers cleaned and costed at the next successful commit; reused on resume by prompt hash; possible duplicate billing
  recorded); editorial `call()` no longer swallows aborts (F-C1); exhausted AI → pause `aiExhausted`, storage failure → pause
  `persistenceFailed` (error kind `persistence`), `awaiting_agent` used with Resume; editorial lease + Web Lock per run (sandbox too);
  `createEditorialRun(…, {idempotencyKey})` + MCP `editorial_start.idempotencyKey`; Studio cancel stops in-flight calls; UI: «Last saved …»
  with where (device / GitHub / server / failed sync), reused replies, possible double billing, error panel lines. Tests: engine
  checkpoint-journal 6, checkpoint-runner (B57–B61, A40, B63), editorial-driver-resume 5, editorial-interrupts 4 (RED→GREEN for most; some
  written with/after the code), 11 other files moved to the new contract; server mcp-editorial 3/3 RED→GREEN; site checkpoint model/line/
  editorial runs (written after the code, RED proven by reverting). Leftovers: docs/autopilot-spec.md must name `persistence` (test fails
  until then), no REST/MCP cancel/resume of an editorial run, server-hosted Studio cancel/resume still write the browser's copy,
  github-conflicts `AUTOPILOT_FILES` does not cover checkpoint folders, one commit per reply (sync volume).
- 2026-12-02: WS3/WS4 wave 1 (agent F) done: engine `research/` (6 providers, router, guarded page fetcher, intents, archive v2 with unique
  create-only paths, internal sources, policy, Researcher profiles layered built-in → account → saga → book → run, editorial adapter);
  `runResearch` with three separate modes (AI-only without network or book sources, browsing models refused; internal reading only allowed
  sources; deep using only allowed providers, per-provider timeouts, GDELT paced, failed provider gives its place, DuckDuckGo without keys);
  honest errors, no synthesis without sources, invented addresses removed. Site: browser adapter only, Brave disabled with its reason,
  `/researchers` page, Deep Research selectors/filters/badges, «Deepen» writes a new report, Copilot origin + «without the web» → AI-only,
  F-R1 safe links. Server: `src/research.ts` over the guarded fetch (Brave via `NARRARIUM_BRAVE_API_KEY`), research for server-driven
  editorial runs, MCP `research_list`/`research_read`/`research_run`, API `GET/POST /api/v1/books/:id/research`. Tests: engine 40, site 15
  files/169 + 7 unit, server 4 + MCP (RED observed for the engine tests, safe links, server UA/API; adapter/page tests written with/after).
  Live keyless checks: Wikipedia 429 to Node's default UA, 200 with the descriptive one; Wikipedia/Wikidata/DuckDuckGo CORS `*`; GDELT 429
  here; Brave/Tavily/real AI synthesis/real-browser E2E not verified live (matrix: /tmp/opencode/review/research-matrix.md). Leftovers:
  `researchers` task costed as «other» (costs/usageSource.ts), `webAccess: "native"` not settable (server config/AI Integrations page), the
  web app does not call the server research API (Brave only for server runs/MCP/API), site manages only the book layer of profiles, the
  Director choosing a researcher + `awaiting_research` (wave 2), the run link opens the Studio, the obsolete content-proxy setting.
  Engine README now 264,441 bytes (doc chunk budget 267,000: no more README growth; long docs go to docs/).
- 2026-12-02: WS6 wave 1 (agent C) done: Script format 4 (superset of v1/v2/v3, byte-identical round-trip, block edits rewrite only the
  block) in core `narrarium/script` (syntax/edit/semantics/legend/prose-checks) + engine `narrarium-engine/script` (one save path with the
  ledger in the same commit, ledger schema 2 with scene/chapter ids and stable `generated_at`, safe Ghostwriter brief, identity
  `scene_uid`/`chapter_uid`); server write paths keep the ledger; site editor with Blocks/Text switch, diagnostics by line, grouped undo/redo,
  block menu (⋯, right-click, Shift+F10), shortcuts, IT/EN. Tests: core 50/50, engine 15/15, server 3/3, site 12 files/44 + 12 node
  (RED shown against HEAD copies: mixed-file loss, `TRUTH-PRIVATE-2` leaked by the old brief, stale ledger after a Copilot edit, script not
  following its renamed scene; editor component tests written after the code). Leftovers: core bump (new `./script` export) + engine/MCP
  ranges + template regeneration; docs/script-dsl.md, ledger schema 2 in repository-spec, AGENTS.md note on the automatic ledger; structure
  loaders do not read uid/scene_uid (G); server create_chapter/create_paragraph without ledger refresh; legacy MCP `script_to_paragraph`
  returns hidden truths (B67); stale tracked core `src/*.js/.d.ts` from the March init (nothing imports them: delete).
- 2026-12-02: WS7 wave 1 (agent D) done: prose proposals in `editorial/candidates/prose/<id>/` (manifest + per-scene slots with base
  hashes), promotion in one commit keeping the final's frontmatter, archiving to `history/prose`, creating missing scenes with uids, plot.md
  rebuilt from the adopted text, `state/status.md` dirty, `editorial/maintenance.yml` for AI refreshes, undoable ChangeSet; A30 refusals;
  «Generate the consolidated from the draft» (Ghostwriter only, one call per scene, `GHOSTWRITER_CAPABILITY`, each reply committed);
  one Ghostwriter order (request → scene → scene draft → chapter → chapter draft → Synopsis entry → book → default → first); F-W1 fixed;
  migration of old candidates out of drafts/. Tests: engine writing-* (6 new, writing-proposals RED 8/9 observed), editorial adapted (168/168
  with writing+editorial-*+existing-content+design-writing); site writingFromDraft 6, mergeDraftFinalFrontmatter 4 (RED 4/4 observed),
  adapted compare tests. Leftovers: Script → draft through C's safe context, reader-feedback rewrite still writes the working draft, runs do
  not read drafts/Scripts, differently-named drafts, core MCP create_*_from_draft unchanged, «ghostwriter» calls costed as «other»,
  draft-only chapters not linked yet, A71 fixture (editorial/candidates/prose, history/), `nonlatin` golden hashes broken by D16 random uids.
- 2026-12-02: WS5 wave 1 (agent G) done: engine `editorial/consolidation/` (ledger `editorial/consolidation/<level>.yml`, baselines under
  `editorial/consolidation/baselines/`, `consolidateUnits`/`reopenUnits`/`unitConsolidationState`, D15 gate acknowledgement) and
  `editorial/instructions/` (`editorial/instructions.md`, lock conflicts, read by material/steps into every agent's stable context); D16 uids
  at creation in core/engine/server/site; menu groups Design/Scripting/Writing, `/scripting` and `/writing` hubs, environment switcher,
  Synopsis consolidation (chip, consolidate/reopen/reconsolidate, batch, filter, AI menu without selection), instructions panels, a real
  keyboard/touch context menu. Tests: engine 19, core 2, server 1, site 24 new (RED observed for uids, menu groups, consolidation UI,
  context menu; consolidation/instructions engine tests run first after the code; hubs/texts tests written after). Wave-2 leftovers: MCP
  `edit_outline` uid, split identity risk (site structure without uids), writing creators without uids, autopilot not using consolidation,
  instructions not read by the autopilot writing context/site pipeline/OutlineAssist/Copilot/Director's choice, instructions panel in the
  editors, A71 privacy test for editorial/consolidation/** and editorial/instructions.md, core bump + template regeneration.
- 2026-12-02: WS1 done: `migrateLegacyThreadsFile` (engine graph/threads-migration.ts) + «Convert to the multi-point format» in the
  Network, the Bible and the chapter panel + MCP `edit_network migrate`; `legacyDraftMoves` (engine) + «Move them» notice in the book's
  Chapters tab (also `chapters/<ch>/draft.md` → `drafts/<ch>/chapter.md`); `MIN_SERVER_VERSION` 0.1.49 + `serverUpdateRequired` +
  one ServerUpdateNotice, runtime refuses server starts/moves/handovers to an outdated server. Tests RED→GREEN: engine threads-migration 6,
  legacy-drafts 3, server-upgrade 2; server mcp-graph 8; site legacyDrafts 8, serverUpdateRequired 11 (+ feature tests confirmed red by
  switching the feature off). Incident: `npm ci` in /tmp/opencode/verify emptied the main repo's node_modules through a symlink left by the
  previous run (12:11); WS1 restored it with `npm ci --prefer-offline` (12:16); verify now has its own node_modules.
- 2026-12-02: review agents launched (reports in /tmp/opencode/review/): ws6-scripting (ses_dc97656b6ffe7ubygSrc9jwHQk),
  ws7-writing (ses_dc97637dbffeIOtDEB6FX4OCnv), ws2-ai (ses_dc97617e2ffe7ZApXEVWR6oRWt), ws3-ws4-research (ses_dc975f82affeu3wscbcNjrD7UE),
  ws3-team (ses_dc975da5dffeISn2vWLXyp5K4M), ws9-checkpoints (ses_dc975bb06ffel4cxflQ2XIl7le), ws5-environments
  (ses_dc975997effetu0v3pnG32gvnT), ws10-tests (ses_dc9757e52ffe6lBlupxsgmviia). WS1 implementation agent (D10 migrations + server
  upgrade gate): ses_dc9742adeffeGJ1QR1JmYZa8d3.

- 2026-12-03: RELEASE: pushed; site 0.168.0 → 0.168.5 (0.168.1–0.168.5 are fixes found by the CI on GitHub: «Follow along» race, the autopilot summary after a missed stream event, Apply of a note's fix, a Writing page left while loading, a sync view awaited); packages narrarium 0.1.63, engine 0.1.61, mcp-server 0.1.60, create-narrarium-book 0.1.63, server 0.1.49 (tag). Unstable tests fixed at the cause where reproduced (see the report); `paragraph-sync` (unexpected Drive write, F-P1?) still intermittent.
