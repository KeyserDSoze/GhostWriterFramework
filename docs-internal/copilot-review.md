# Copilot and Brainstormer — review, parity matrix and plan

Status: review (no code changed). Baseline: site 0.171.3, engine/server 0.2.2, `main` at `e2adc5c5`. Contract reviewed against: `docs-internal/copilot-scope-spec.md` («CONTRACT FROZEN», «WP3 implementation notes», «Slim prompt»), the WP notes in `/root/opencode-logs/copilot-*-notes.md`, and the code as it is today.

Paths are relative to `src/narrarium-site/src/` unless they start with `packages/`, `e2e/`, `docs` or `test`. Line numbers are of the baseline and are evidence, not API.

Method. Part A was done from the code: the router (`router.tsx`, 85 route paths, 49 page modules in `routes/appPages.ts`), the 40 route kinds of `assistant/context.ts`, the page components and their dialogs (every `onClick/onSubmit/onSelect/onCheckedChange/onDrop` handler and the hook or service it calls), set against the Copilot's four doors: page packs (`assistant/pages/**`, 19 packs with a loader, plus the Planning pack), environment tools (`assistant/environment/**`, 15), catalogue handlers (`handlerCatalog.ts`, 62 + 15), and the Brainstorm tools (`assistant/pages/planning.ts`, 11). The inventory is handler-level: every page was read for what its handlers call; the long tail of toggles inside the biggest dialogs (editorial run dialog, settings fields) is grouped. Part B was done with greps and reading the loop, the service and the tests; no test suite was run and no source file was changed. No screenshots were taken (a production e2e build on the shared machine was not worth it for a review that changes no UI).

---

## 1. Summary

### 1.1 Top 10 findings (severity-ranked)

| # | Sev | Finding | Evidence | Closed by |
|---|---|---|---|---|
| 1 | **blocker** | **The catalogue's write handlers commit to the repository immediately: no review, no undo, no frozen check — and `create-entity` still creates secrets and timeline events.** `create-chapter`, `create-paragraph`, `create-entity`, `create-script`, `create-draft`, `write-resume`, `write-evaluation`, `update-plot`, `create-note` call `commitImmediateMutation(s)` and answer with `mutationMessage` (no `undo-file-updates` action). `create-entity` accepts `secret`/`timeline-event` (`service.ts:2446-2455`; descriptor `tools/builtinTools.ts` «creates a character, location, faction, item, secret or timeline event») with `known_from`/`reveal_in` chosen by the model, which contradicts the author's decision «secrets and timeline read-only first» and the pack scopes (`canon.ts` excludes them on purpose). `create-paragraph` adds a scene to a chapter without ever reading its freeze (`grep frozen` in `service.ts` finds only an import and `keepChapterFreezes`, used by `multi-file-edit`). The only guard is a regex on the author's words (`mutationIntent.ts`), which is also, usefully, the prompt-injection gate. | `service.ts:440-460,1510-1560,1743,2025-2079,2217,2446`; `immediateMutation.ts`; `mutationMessage` `service.ts:2476` | WP-A |
| 2 | **major** | **A Copilot-started editorial run shows calls, not money, and can carry `apply: "delegate"` (the Director decides within the mandate) that the card never shows — while the card says «the book is never written over».** `environment/shared.ts:76` lets the model choose `apply: never|ask|delegate`; `tools.ts:284` forwards it; the preview (`tools.ts:326-340`) prints `calls min–max` and the constant `proposalOnly` line; `EnvironmentActionCard.tsx` has no money. The Studio dialog shows a money range (`editorial/moneyEstimate`). Same class as the «director-may-approve» consent the author wants kept out. | `environment/shared.ts:76`, `tools.ts:284,326-340`, `components/assistant/EnvironmentActionCard.tsx` | WP-B |
| 3 | **major** | **Parity: a large part of what the mouse does has no Copilot door.** Annotations (read, status, bulk fix: only `create-note`, which is not an annotation), Studio runs control (cancel / continue / resume), Design history restore, Memory forget / promote / undo change-set, Network thread-point edits, research file edit/delete, book settings (`book.md`), chapter reorder (drag *and* keyboard buttons in the UI), saga, export, per-entry approve/reopen in the Synopsis page beyond `consolidate-units`. See §3 and the matrix (Appendix A: 30 of 131 actions have no Copilot door and 19 more only a partial one; 14 of the 30 are worth closing, the other 16 are deliberately out or low value). | Appendix A | WP-D, WP-E |
| 4 | **major** | **Cross-page discovery rests on one meta tool and on regexes, and nobody measures it.** A request that crosses pages costs an extra round for `tools_of` (of `MAX_TOOL_ROUNDS = 4`), catalogue tools take **no arguments** (the handler re-derives chapter/target from the prompt with regexes: `chapterTargetResolution`, `detectEntityKind`, `classifyMutationIntent`, 3 000+ lines of rules in `service.ts`/`targetRules.ts`/`mutationIntent.ts`), and the model's choice can be vetoed after the fact by those regexes (`executeTool` → `nonPositiveMutationMessage` for any language but EN/IT). There is no e2e of `tools_of` (the stub provider scripts the calls, so it cannot test discovery), no fixture set of prompt → expected tool, no telemetry. The slim prompt saved 30 k chars per request but «did the model find the tool?» is unmeasured. | `copilotLoop.ts:150-220`, `toolsOf.ts`, `service.ts:292-300`, `mutationIntent.ts` | WP-C, WP-I |
| 5 | **major** | **A multi-step request is silently half done.** In `runToolLoop`, the first catalogue tool (kind `answer`) sets `final` and `break`s: the other calls of the round are dropped, the model is not told, the author is not told (`toolLoop.ts:100-107`; `copilotLoop.ts:217` returns `result.final` alone, the model's own `reply` is discarded). «Create chapter 5 and write its resume» runs the first only. | `toolLoop.ts`, `copilotLoop.ts` | WP-C |
| 6 | **major** | **Engineering health: `AssistantPanel()` is one function from line 278 to 3783 (3 500 lines, 119 hook calls); `service.ts` is 2 488 lines and holds both the keyword rules and nine immediate-write handlers.** Every WP of the Copilot work had to be serialised on that one file («WP2 → WP3 serial», spec §7). The keyword machinery (`orchestrator`, `targetRules`, `mutationIntent`, `planner`) still runs *beside* the tool loop (it is the fallback for models without tool calls, the veto for catalogue tools and the target resolver), so every new capability is wired twice. | `AssistantPanel.tsx`, `service.ts`, `orchestrator*.ts` | WP-H |
| 7 | **minor** | **Brainstorm advertises more than it can run.** `BRAINSTORM_CATALOGUE` (`scopes/defs/planning.ts:8-13`) lists `search-book`, `get-*`, `deep-research`, `navigate-app`, `summarize/review/answer`, `ask-provocateurs/guardians`; the runner executes only the Design environment tools (`brainstorm/environment.ts`) and the 11 own tools (WP3 note: «policy only … follow-up»). Brainstorm cannot search the book, cannot navigate, has no `tools_of` and no cross-page tools: anything outside the Synopsis/Bible needs the toggle. The allowlist test passes because it tests the list, not the runner. | `scopes/defs/planning.ts`, `brainstorm/runner.ts:131-149` | WP-C |
| 8 | **minor** | **Docs and descriptors are stale after the unification.** `content/guides/outline.{en,it}.md:77` still says «Open it with Brainstorming at the top of the Synopsis page, or with its orange button beside the Copilot's» (both removed in 0.171.0); `copilot-tools.{en,it}.md` do not mention the ⓘ, scopes, «what can I do», squads, packs (EN: 0 matches); `edit-page` descriptor lists «simulated readers, ghostwriters, director, evaluation style, canon» (now also squads, researchers, auditors, Brainstormer, Provocateurs, Guardians, chapter); the router row says «Brainstorming of the Synopsis» (`aiRouter.en.ts:88`) though it now runs on five views. Three names for one thing (Brainstorming, Brainstorm, Brainstormer). | see evidence | WP-G |
| 9 | **minor** | **UX gaps.** The Planning toggle is not persisted (resets to Brainstorm every time Planning is entered: `store.planningMode`, WP3 note), there is no keyboard shortcut to open/focus the Copilot (`hooks/useGlobalShortcuts.ts` has Ctrl+S/E/D/M, Alt+←/→), the History row delete button is `h-8 w-8` (`AssistantPanel.tsx:3454`) under the 44 px rule, `transition-opacity` is not `motion-safe` (`:3295`). | `store.ts:405,438`, `useGlobalShortcuts.ts`, `AssistantPanel.tsx` | WP-G |
| 10 | **minor** | **Copilot spend is visible after the fact only.** No per-turn money, no budget gate (budgets apply to the autopilot cap only: `costs/budgetCaps.ts` is read by `autopilot/startBudgets.ts` and the autopilot panels, never by `assistant/`); `ask-provocateurs`, `ask-guardians`, `ask_the_room`, `deep-research` and `run-audit` spend with no card. Fallback after a failed loop (`service.ts:414-418`: `ran === false` → keyword rules) may bill a second call for the same turn. | `costs/budgetCaps.ts`, `service.ts:408-420` | WP-B (cards), WP-F (budget soft warning) |

Nits: `assistant/brainstorm/tools.ts` is a 4-line re-export shim; `read_research` / pack `research` has no test; i18n key set `brainstorm.*` and `copilotScopes.*` both name the mode; `PAGE_SUBJECTS` keyword fallback exists for 11 packs only (no chapter, planning, autopilot, research, environments, team-hub, app-state: a model without tool calls on those pages gets the catalogue rules only).

### 1.2 One-paragraph verdict

The Copilot-with-scope work delivered what the contract asked: one scope per route kind, a deterministic «what can I do», ⓘ, packs with reviewed proposals, the Brainstorm folded in, a slim prompt. The weak spots are not in the new code; they are in the **old** machinery that the new one sits on: immediate writers, regex gates and no-argument tools. The biggest risk for the author's trust is finding 1 (an immediate, un-undoable write that can touch secrets or a frozen chapter); the biggest gap for the author's question «can everything be done with the Copilot?» is that the new packs cover **team, canon, chapter metadata and design (Synopsis/Bible)** well, but **operating the Studio, annotations, memory, network, research files, book settings, and anything under Settings/Autopilot** is read-only or absent.

### 1.3 What is already good (do not break)

- **Every pack write is a reviewed proposal** (`pages/proposal.ts` `pageProposal` → `apply-file-updates` with `sourceRevisions`, `ApplyConflict`, undo, `PageChangesReview`), arguments checked by zod (`scopedTools.ts runScopedTool`), unknown tools refused in code, deletions whitelisted (`isDeletableProposalPath`), one proposal per turn (`toolLoop.ts:108`).
- **Frozen chapters are shown on every file-update card** (`FrozenProposalNotice` in the panel at `:3368,3401`; `withFrozenNotice` in `pages/chapter.ts`; `keepChapterFreeze` so a model never freezes or unfreezes).
- **Secrets**: `canon.ts` strips `SECRET_CANON_KEYS`; Brainstorm never loads secrets and drops secret-knowing voices from the room (`planning.ts:514`); `appState.ts` builds every settings/costs string from an allowlist of safe fields and `appStateRedaction.test.ts` fills every secret field with a marker; `get-secret` goes through `secretPolicy`.
- **Prompt-injection handling**: page state, tool results, attachments, transcripts and targets are all `untrustedData(...)`-wrapped (`service.ts:2327-2372`, `copilotLoop.ts:166-171`, `runner.ts` messages); the regex mutation-intent gate means repository text cannot, on its own, make a catalogue writer run.
- **Settings gate**: no tool writes settings, tool toggles, keys or the router; the Copilot cannot widen its own permissions (`raise-routing-limit` is a confirm action).
- **Deterministic help** (`isScopeHelpQuestion` → `buildScopeHelpMessage`): no model, no cost, offline, also in Brainstorm (`runner.ts:76`).
- **Slim prompt with a measured budget** (`promptBudget.test.ts`), single AI path (`copilotAi.ts` → engine `createFetchAi`; `router.ts completeToolRouted/completeTextRouted`), three deadlines, retry notices, context ring + compaction.
- **Completeness test of scopes** (`test/copilotScopes.test.mjs`): every route kind has a scope, EN/IT parity, tool ids exist, pack tools are documented, brainstorm allowlist has no prose tool.
- **Accessible controls where they exist**: the mode toggle is a radiogroup with arrows and `min-h-11`; the chapter/paragraph/outline/custom-action reorder has keyboard buttons next to drag; the ⓘ closes with Escape before the panel.

---

## 2. Part B — general review, with evidence

### 2.1 Correctness and safety

| Topic | Finding | Evidence |
|---|---|---|
| Write paths | Three families: (a) pack tools → reviewed proposal; (b) environment tools → confirm card; (c) **catalogue handlers → immediate commit** (finding 1). Only (c) lacks review, undo and the frozen notice. `multi-file-edit` (reviewed) *does* call `keepChapterFreezes`; `create-paragraph` does not. | `service.ts` |
| Undo | Exists for `apply-file-updates` (`undo-file-updates` action) and the paragraph rewrite; none for immediate writes, environment writes beyond their own cards, `delete-*` (confirm only). | `store.ts:86-186` |
| Intent gate | `classifyMutationIntent` (English + Italian verb lists, negation, deliberative) decides whether a catalogue writer may run. It is the only defence for the immediate writers and it is language-bound; a French or Spanish author gets `ambiguous`. Keep it, but make it a *named, tested* «author-intent gate» for every immediate writer. | `mutationIntent.ts` |
| Tool-argument validation | Packs and environment tools: zod, strict. Catalogue tools: none (called with no args; handlers parse the prompt). `copilot_turn.calls[].args` is `object` without schema, validated per tool. `tool` is a free string (slim prompt), refused if unknown. Fine. | `copilotLoop.ts:44-58`, `scopedTools.ts` |
| Loop limits | 4 rounds, 6 calls per round, 16 per turn (`toolLoop.ts:15-24`), results 48 k chars. No per-session or per-minute limit; acceptable for an interactive single author. A `tools_of` index (≈6.9 k chars) is re-sent in every later round. | `toolLoop.ts` |
| Abort / retries | `signal` is passed to the router and to handlers; `retryNotice`, `completionFallback`, `routingLimitRaise` exist. A failure *before* any catalogue tool ran falls back to the keyword rules (silent second path, possible second charge). | `service.ts:414-418` |
| Conflicts | Proposals carry per-file SHAs and `ApplyConflict`; immediate writers use `RepositoryConflictError` and `resolveRepositoryHeadForMutation`. `create-chapter` numbers as `structure.chapters.length + 1` (a second open tab or the autopilot creating a chapter between read and write is detected by the head SHA, not by number). | `service.ts:1510-1523` |
| Frozen | Handled for pack proposals and file-update cards; **not** for `create-paragraph`, `write-resume` (not text), `create-script`/`create-draft` (workspaces, fine). Spec WP6 note: every frozen-edits mode lets the edit through with a notice; that is consistent with AGENTS.md («ask the author whether to review»), the notice names it. | `pages/proposal.ts:94-152` |
| Canon discipline | Names as plain text: enforced by prompt text and `unescapePromptData`, not by a validator on proposals; a model that writes `[Mira](characters/mira.md)` in a paragraph rewrite is not stopped by code. A cheap lint of the proposal body (markdown link to a canon path or reader route) would make the rule real. | AGENTS.md vs `pages/*` prompts |
| Secret thresholds | Correct on read paths. Write path: finding 1 (`create-entity` secret). `propose_bible_decisions` accepts `secrets: string[]` (names) — names of secrets in `bible/decisions.md` are visible to anyone reading the Bible; Brainstorm itself «sees none», so the field is only fillable by what the author typed. | `planning.ts:316` |
| Logs / states | Chats are stored (local, cloud, archive) with tool texts; page state is truncated (`PAGE_STATE_CHARS`) and never holds secrets by construction in `appState`; canon state strips secret keys; no test greps chat persistence for a secret body. Low risk, add a test with the `appStateRedaction` marker approach on `sessionSchema`. | `chatLocal.ts`, `chatCloud.ts` |

### 2.2 The AI path

- **Single path: respected.** `createBrowserAi` → engine; both Copilot (`completeToolRouted`, task `copilot`) and Brainstorm (`completeTextRouted`, task `brainstorming`) go through `router.ts`. Handlers use `completeStructuredForTask` with their own tasks (`default`, `script`…). One oddity: **creating a chapter or a paragraph uses the `default` task, not `copilot`/`ghostwriter`**: the prose quality of a chapter made from the chat depends on the Default route, not on the author's Ghostwriter route (`service.ts:1517,1533`), whereas the Studio uses the ghostwriter. Document it, or route those through the environment `generate-prose-proposal` (reviewed, ghostwriter-aware).
- **Slim prompt + `tools_of`.** Measured 3.6–4.1 k chars (was 34 k). Failure modes, in the order I expect them: (1) the model **answers without looking** («you can’t do that from here») because the page lists only its own tools and `tools_of` is one line among others; (2) it **asks wrongly** (`tools_of {page:"director"}` when the id is `director`, fine; but `{ids:["create-chapter"]}` returns the catalogue line «call it with no args» — the model then calls with args that are ignored); (3) it **spends two rounds** (index, then page) of four; (4) on a weak model, the forced function with a free `tool` string produces unregistered ids (refused politely, one round lost). Mitigations, cheapest first: **(a) deterministic pre-selection**: reuse `PAGE_SUBJECTS` (`pages/registry.ts:40-52`, already EN/IT keyword sets) to add the *compact lines* of the packs the request names to the prompt (≈1 k chars each) — «change the director’s profile» from a chapter then needs no `tools_of`; **(b)** let `tools_of` take a free-text `about` and answer with the 3 best tools by keyword match; **(c)** add typed args to the 6–8 catalogue tools that today re-derive them from words (`create-chapter {title?, after?}`, `create-paragraph {chapter, position?}`, `rewrite-current-paragraph {instruction}`, `write-resume {chapter}`), so the loop no longer needs the regex target resolver; **(d)** an offline eval (fixtures: 60 prompts × page → expected first tool(s), run on demand against the configured model, not in CI) to put a number on «does the model find it».
- **Cost visibility.** The ring shows context fill and chat cost; the Costs page has the ledger per `copilot:*` label (`costsCopilotTurn.test.ts`). Gaps: environment cards show calls but no money; no per-turn estimate; no soft budget warning (finding 10).
- **Router task selection.** `brainstorming` falls back to `copilot` (`types/settings.ts:52`): good. Mode decides the task, labels stay stable. Missing: a router row note that it now serves the five Planning views.
- **Brainstorm transport.** JSON-in-text (`runner.ts:122`) while Copilot uses a forced function: two parsers, two prompt builders (`brainstorm/prompts.ts` vs `copilotLoop.instructionFor`), two contexts (`brainstorm/context.ts` 305 lines vs `loadWriterContext`). Deliberately kept (spec §5.1 d); revisit once the author has lived in it (WP-H, later).

### 2.3 UX

| Aspect | State | Note |
|---|---|---|
| Naming | Pill/title «Copilot» and «Copilot · Brainstorm»; guides and router say «Brainstorming»; profile page «Brainstormer». | Pick one word for the mode: **Brainstorm**. Keep «Brainstormer» for the team member. Fix guides, router label, `types/settings.ts` comment. |
| Mode toggle | Radiogroup, 44 px, arrows, default Brainstorm, not persisted. | Persist per book (`bookId` → mode) in the same place as chats; reset only when the author leaves the book. |
| Discoverability | ⓘ, empty state with 3–5 starters, «what can I do here?» (no model), «Working on: …» line on every scope. | Good. The ⓘ lists «tools of other pages are not listed»: with pre-selection (§2.2a) say which pages the request can reach. |
| Mobile | Toggle and ⓘ are 44 px; History row delete 32 px; header buttons were raised in WP2. | Sweep `AssistantPanel.tsx` for `h-8 w-8` once (WP-G). |
| Keyboard | ⓘ Escape order, radiogroup arrows, focus return. No shortcut to open/focus the Copilot, no shortcut to send to Brainstorm. | Add `Ctrl/Cmd+Shift+K` style shortcut (check conflicts with `useGlobalShortcuts`, annotate shortcut notes). |
| Reduced motion | `motion-safe` used in the new scope components; `transition-opacity` at `AssistantPanel.tsx:3295` is not. | Nit. |
| Long turns / progress | Streaming `reply` text (`turnReplySoFar`), import progress text in Brainstorm, retry notices. | Rounds are not shown («reading the director… proposing…»): add a one-line status from the tool being run (cheap: `runToolLoop` knows `call.tool`). |
| Errors | `aiFailure.ts`, routing-limit raise action, `retryNotice`. | Good; a refused tool is mentioned as «_There is no «x»: nothing of it was run_» — fine. A **dropped call after `answer`** is not mentioned (finding 5). |
| History / cloud | Local, cloud, archive, chats page; Brainstorm chats filtered per book. | «Brainstorm chats from any page» chip is a documented follow-up. |
| EN/IT | Scope texts are complete and good quality (checked `ui`, `core`; parity test). | Guide text lags (finding 8). |

### 2.4 Brainstormer specifics

- **Persona vs mode.** Cleanly separated: the profile (`narrarium/brainstormer.ts`, page + pack with create/edit/select) is injected only in Brainstorm mode (`runner.ts` system message «AUTHOR'S BRAINSTORMER PROFILE»). In the toggle's Copilot mode there is no persona. Fine, but it means «make the Brainstormer bolder» can be done from any page (pack tool) while the effect is visible only in Brainstorm — say so in the profile's scope summary.
- **Saved decisions / notes.** `propose_bible_decisions` («capture this decision») and `save_brainstorm_notes` write through reviewed proposals; decisions always proposed OPEN (only the author locks): good. Brainstorm notes go to the book's brainstorm-notes file (`OUTLINE_BRAINSTORM_FILE`, a dated section at the end) through the same review.
- **Hand-off.** Brainstorm → Studio works for the Design tools (card + confirm). Brainstorm → Scripting/Writing is refused in code (`designOnly`) and the refusal text points to the Copilot toggle: good, but the hand-off is manual. Proposal: after an applied Synopsis edit, offer a **next-step chip** («Start a design run for chapters 3–5», «Open the Studio») built from the applied outcome — no new tool, a `navigate`/prefilled composer.
- **Duplicate/dead code after the unification.** `brainstorm/tools.ts` shim; `store.brainstorming` is a slice kept «so saved chats open» but now derived by `useBrainstormModeSync` (two sources of truth for the mode: `brainstorming` target and `planningMode`); `brainstorm.*` i18n keys beside `copilotScopes.mode.*`; `BrainstormPanelParts.tsx` (218 lines) still owns identity/empty/starters while `scope/ScopeEmpty.tsx` exists for the other scopes (two empty states). Tests that encode old behaviour are the *negative* ones (`brainstormTexts.test.mjs` asserts the launcher is gone: fine). No test encodes the removed button positively.
- **Copilot mode on Planning** calls `edit-outline` (catalogue, regex-driven, whole-file model rewrite through `outlineProposal.ts`) while Brainstorm calls `propose_synopsis_edits` (composed by the engine's `composeOutlineEdits`): two paths to the same files. In Copilot mode on the Synopsis the safer path is the Brainstorm one; the pack `planning` has no loader because its tools run on `BrainstormToolEnv`, not `PageEnv`.

### 2.5 Engineering health

| Item | Number / evidence | Recommendation |
|---|---|---|
| `AssistantPanel.tsx` | 3 783 lines; `AssistantPanel()` 278→3783; 119 `useState/useEffect/useCallback/useMemo/useRef` | Split by concern without behaviour change: `useAssistantTurn` (ask, abort, retry), `useApplyFlow` (apply/undo/conflict/hold), `useChatSession` (ensure/archive/cloud), `Composer`, `Transcript`, `HistoryTab`; characterization tests first (the apply flow has `copilotApplyFlow/Hold/PendingWork` tests: good base). |
| `service.ts` | 2 488 lines: prompt assembly, 9 immediate writers, keyword rules, target resolvers | Move writers to `assistant/writers/*.ts` (needed by WP-A anyway), leave the dispatcher. |
| Duplicate machinery | keyword rules (`orchestrator`, `targetRules`, `chooseToolMatch`, `PAGE_SUBJECTS`, `fallbackToolId`) vs tool loop; `edit-outline` vs `propose_synopsis_edits`; `brainstorm/prompts.ts` vs `instructionFor`; `BrainstormPanelParts` empty vs `ScopeEmpty` | Keep the keyword path only as the explicit fallback for models without tool calls; give the loop typed args so it stops depending on the regex target resolver. |
| Tests | Node: 157; browser/vitest: ~790 files; e2e: 78 specs. Copilot has 8 e2e specs + ~45 browser tests. Gaps: `tools_of` (unit only: `copilotToolLoop.test.ts`), pack `research` (`read_research` untested), `read_squads` only via prompt budget, no test that **every writing handler either proposes or is on an allowlist of immediate writers with undo**, no e2e of a cross-page request, no e2e that Brainstorm cannot run a catalogue tool it advertises, no test of the `answer`-drops-calls case. | WP-I |
| Docs parity | `content/guides/*` EN/IT pairs exist (38 files); `copilot-tools.*` lacks the scope work; `outline.*` stale; `docs/` has no Copilot-per-page section (spec §6.4 promised one). | WP-G |

---

## 3. Part A — page-by-page completeness and UI-action parity

Legend for the matrix (full tables in Appendix A): **FULL** = the Copilot can do the action end to end (proposal/card/handler); **PART** = it can do a subset or only through the generic `multi-file-edit`; **READ** = it can read/explain only; **NONE** = no door; **UI** = navigation/layout/theme (a Copilot equivalent would be `navigate` or pointless). Class flags: **D** destructive, **$** costs money, **K** secrets/keys/account, **UI**. Door = pack tool id / environment tool id / catalogue handler id.

### 3.1 Coverage at a glance

| Area | Pages | Copilot today | Verdict |
|---|---|---|---|
| Team (Director, Brainstormer, Ghostwriters, Provocateurs, Guardians, Readers, Evaluation style, Researchers, Auditors, Squads, Team hub, Assets) | 12 | **FULL** edit through reviewed packs; Assets and Team hub read-only | Strong. Gaps: asset image generation ($), reader *persona* deletion done as `remove` in batch (FULL). |
| Canon (character/location/faction/item) | 1 page, 4 kinds | FULL for the open/named entry + `propose_canon_entries` (≤8 new) | Strong. Entry **delete** (D) only as `delete-current-entity` (default OFF); **regenerate with AI** ($) only as a new proposal by the pack. |
| Secrets, Timeline | canon sections | read (`get-*`), **write via `create-entity` immediate (finding 1)** | Violates the author's decision; fix by blocking now, designing later (§3.3). |
| Chapter / paragraph | 8 routes | metadata FULL (`propose_chapter_changes`); prose via `rewrite-current-paragraph`, `create-paragraph`, env `generate-prose-proposal`; **reorder**, **delete scene by number**, **meta key edits**, **synonyms**, **switch to draft/merge** NONE/PART | Good for the daily 80 %; structure edits missing. |
| Scripting / Writing | 2 hubs + chapter pages + workspace docs | Env tools FULL (consolidate/reopen/instruction/proposals/compare/merge/regenerate/ask) | Strong. Workspace-doc edits PART (`multi-file-edit`). |
| Planning: Synopsis, Bible | 1 page, 2 views | Brainstorm tools FULL (edit, import, check, decisions, notes, bible edits) | Strong. Per-entry **approve/reopen**, **apply to book** (rewrites chapters, $), **regenerate entry** ($) PART via env. |
| Planning: Studio | view | start run, consolidate, reopen, instruction, decide, compare, merge, regenerate, ask readers/director FULL | Missing: **cancel / continue / resume a run**, **Design history restore**, run delete. |
| Planning: Network, Memory | views | `query-network`, `query-memory` READ | Missing: thread-point approve/abandon, stable ids, threads upgrade; memory forget/promote/undo change-set/compaction. |
| Autopilot (hub, page, settings, config) | 3 pages | READ (`read_pilot`, `read_pilot_next`, `read_autopilot_settings`) | Read-only as accepted; see §3.3 for a safe steer design. |
| Settings (12 tabs), AI integrations/router, Costs, GitHub/Drive sync, account | ~16 | READ (`read_app_settings`, `read_costs`, `read_sync_state`), `raise-routing-limit` | As accepted; §3.3 proposes the one write that pays off (route a task to a model). |
| Research | 2 routes | `deep-research`, `create-from-research`, `read_research` | Missing: edit/delete a research file, attach to entry. |
| Annotations (book + chapter) | 2 pages + reader dialogs | `create-note` only | **Big gap**: no read, no status change, no triage/bulk fix. |
| Audit | 3 routes | run/update/open/delete, set finding status (one id) | Bulk status by filter NONE. |
| Reader, Export, Book settings, Saga, Dashboard, Memory page | 6 | navigate / explain | Book settings and Saga writes NONE; export is a download (UI). |
| Books, Add book, Migrate, Account sync, Chats, Custom actions, Patch notes, Docs | 8 | none or explain | Deliberately out (K/D), except «sync now» (harmless) and Chats (UI). |

### 3.2 Gaps worth closing (SHOULD), with safety

| # | Gap (action the mouse has) | Door to build | Safety design | WP |
|---|---|---|---|---|
| G1 | Block/limit immediate writers (finding 1) | refuse `create-entity` for secret/timeline (answer + `navigate` to the page); frozen notice or proposal for `create-paragraph` in a frozen chapter; **Undo** on every immediate write (reuse `undo-file-updates` with the commit's before-snapshots, already captured by `captureImmediateMutation`) | intent gate kept; no new tool | A |
| G2 | Annotations: read, filter, set status, bulk status, «fix with AI» triage | pack `annotations` (`read_annotations {chapter?,status?,tag?}`, `propose_annotation_status {ids,status}`) through the page's own `changeStatus`/`annotations/repository.ts` writer as a **reviewed file proposal**; triage/fix stays a navigate to the page's flow | review; no delete in MVP; annotation text is untrusted data | D |
| G3 | Studio runs: cancel / continue / resume; Design history restore | env tools `control-run {runId, action}` (confirm card, the page's `act`) and `restore-design-version {version}` (card shows diff and what the autopilot will do) | confirm card; `cancel` is not destructive of the book; restore shows the diff | E |
| G4 | Memory: forget / promote / undo change-set / archive | env/pack `propose_memory_change` calling the engine/page functions (`MemoryRecordCard onForget/onPromote`, `ChangeSetsPanel undo`); never edit `memory/*` files directly (AGENTS.md) | confirm card with the record text and the reason; `undo change-set` shows what returns | E |
| G5 | Network: approve/abandon thread points, give stable ids, upgrade threads | `propose_thread_points {thread, point, status}` through `narrarium/threads` writer (as `ThreadPointsEditor`) | reviewed proposal; stable-ids/upgrade are migrations: navigate only | E |
| G6 | Research files: edit, delete, attach to an entry | pack `research` write tools `propose_research_changes` (review; delete in the whitelist) | review; Wikipedia snapshot rule stays in `deep-research` | D |
| G7 | Book settings (`book.md` title, language, audit, export draft) | pack `book-settings` `propose_book_settings {set}` via the page's `draftOfBook`/save | reviewed; secrets and tokens are not in `book.md` | D |
| G8 | Chapter reorder (drag + keyboard buttons) and renumbering | `propose_chapter_order {order}`: lists every rename the move causes (files, ids, plot refs); only when the author *asks to reorder* (AGENTS.md: no renumbering unless explicit) | confirm card with the full rename list; refuse if any chapter is frozen unless the author says so; later, not MVP | later |
| G9 | Audit: bulk status by filter | `set-audit-finding-status` accepts a list or a filter (`severity`, `category`, `ids`) with a count in the card | confirm card; count shown | D |
| G10 | Asset images ($) and per-entry **regenerate** ($) | env-style card with money estimate calling the page function | confirm card + money; images need the `image` router task | later |
| G11 | Sync now (Ctrl+E), commit history, branches | catalogue already has `switch-branch`, `list-*`; add `sync-now` confirm action (harmless: it is the Ctrl+E) | none needed beyond confirm | F |
| G12 | Quick-start: open a page *with state* (e.g. Studio on chapter 3, Annotations filtered) | extend `navigate-app` with `view` params the pages already publish via `data-copilot-view` | UI-only | C |

### 3.3 Out-of-scope decisions re-evaluated with evidence

| Decision | Evidence it is too limiting | Safe write design (author to approve) |
|---|---|---|
| **Settings / router / costs / sync read-only** | The author asks the Copilot «why did I spend X» (works) but «use the cheaper model for the Provocateurs» ends in «go to Settings». Router rows are non-secret (`taskRouting[task].primary/fallbacks` = `{integrationId, model}`). | **`propose_route_change`**: one card with a before/after of **one task's** route, restricted to models of integrations already configured, with the price-per-million difference and the estimated monthly delta from `costs/budgetOutlook`; applied through the Settings store's existing patch function; never creates/edits an integration, never reads/writes a key; **cannot change `copilotTools` toggles toward «more permissive»** (it may only narrow, never enable a disabled tool: the Copilot must not escalate its own permissions); `raise-routing-limit` stays as is. Cost budgets: read-only, may only *lower* a limit through a card; raising is a page click. |
| **Autopilot read-only first** | Authors will ask «stop after chapter 5», «skip the quality review», «use squad X for the design stage» — all `PilotEdit` fields. | **`propose_pilot_edit`** → confirm card → `runtime.updatePilot(bookId, edit)` (`autopilot/runtime.ts:1144`), i.e. `applyPilotEdit` with all engine refusals (`stage-done`, `stage-running`, `unknown-squad`, `wrong-family`, `consent`). The tool schema has **no `directorMayApprove`, no `confirmEach: false` raised silently** (show it in the card as a warning row), **no start/resume/stop, no `autopilot/*` file writes**. Budget: lowering only; raising → navigate. |
| **Secrets / timeline read-only first** | Today it is not read-only (finding 1). Authors do create secrets by chat. | Now: block `create-entity` for secrets/timeline and say where to do it. Later: pack `secrets` with `propose_secret {name, body, known_from, reveal_in}` that **requires** both thresholds, runs `search-book` over chapters before the threshold and shows every hit in the card («this secret is mentioned in chapter 2, before `known_from`: 3»), refuses to write a body into any other file, and never echoes another secret's body. Timeline: `propose_timeline_event` with dates validated against `plot.md`. |
| **Costs read-only** | Fine. Add the soft «this turn will cost about X / month budget is at Y %» line to cards only. | none |
| **Account / sync / books** | Keys, tokens, deletion of books. | Stay out. «Sync now» only. |

### 3.4 Keyboard-only and accessibility angle

- **Drag/drop**: only two real drag implementations (`ChapterPage.tsx` paragraphs, `ChapterReorderList.tsx` chapters), both with up/down buttons (`requestKeyboardMove`, `aria-label` with the title); `CustomActionsPage`, outline rows and pilot lists use buttons. No action is *only* reachable by dragging. The Copilot has no reorder (G8): for a keyboard user the buttons exist, but a screen-reader user could benefit most from «move chapter 7 before 5».
- **Hover-only**: `group-hover` appears only at `AssistantPanel.tsx:3295` (message actions) and has `md:group-focus-within` plus always-visible on touch: fine.
- **Shortcuts** (global): `Ctrl/Cmd+S` save, `E` sync, `D` debug, `Tab`/`Shift+Tab` next/previous view, `M`, `Alt+←/→` contextual navigation, `Ctrl+Alt+M`/`⌥⌘A` annotate in the reader. **No shortcut opens or focuses the Copilot**; the launcher pill sits in a «tools stack» (hidden under `max-lg` until opened). Add one shortcut and an ARIA-keyshortcuts hint (WP-G).
- **Reader-only actions** (bookmarks, full screen, annotate selection) are UI-only; annotate selection has a `selectionMenu.tsx` bridge to the Copilot (`copilotSelectionMenu.test.tsx`).
- The Copilot is itself the keyboard-first route to every FULL row of the matrix: that is the strongest argument for closing G2–G7.

---

## 4. Prioritised plan

Rules for all packages (repo rules): work on `main`, small pushes, rebase first, **no local test runs** (GitHub verifies; `tsc --noEmit` of the touched package is allowed), no legacy/migrations, never weaken a test, EN + IT for every string, a11y, ≥12 px text, 44 px touch targets, `motion-safe`, border-layer on raised surfaces, canon discipline, no second AI path, site-only (no engine change is needed by any package below; WP-F's `applyPilotEdit` is called, not changed). Every versioned push bumps `src/narrarium-site/package.json` + lockfile and adds a bilingual patch note; the release commit is last. New pack ids are appended to `pages/types.ts` `PageId` and `pages/registry.ts` `LOADERS` **only by the package that creates the pack, one line each, in sequence** (those two files are the only shared ones).

Order: **A ∥ B ∥ I1 → C → D ∥ E → F → G → H (+ I2)**. A, B, I1 are independent and are the MVP.

### WP-A — Close the immediate writers (blocker) — MVP, risk medium, first
- Closes: 1 (and the secret-write half of the author's decision 5), part of 10.
- Owns: `assistant/service.ts` (the nine `*FromPrompt` writers and `commitGeneratedDocuments` hunks only), new `assistant/writers/guards.ts`, `assistant/immediateMutation.ts`, `assistant/mutationRefresh.ts`, `assistant/tools/builtinTools.ts` (descriptor texts for `create-entity`, `edit-page`), `components/assistant/AssistantPanel.tsx` **only** the `message.mutation` render hunk (adds an Undo button), `i18n/locales/*` strings for the new messages.
- Work: (1) `create-entity` refuses `secret` and `timeline-event` with a message and a `navigate` action to the page (`detectEntityKind` keeps the kinds; the writer returns early); (2) `create-paragraph` (and `create-chapter` numbering) read the chapter's freeze: a frozen chapter turns the write into the existing `apply-file-updates` proposal with `withFrozenNotice`; (3) every immediate write returns an `undo-file-updates` action built from the `ImmediateMutationSnapshot`s (`captureImmediateMutation` already holds `content/sha`); (4) a named `authorIntentGate(prompt, toolId)` wrapper with tests (EN/IT/FR-negative: unknown language never writes); (5) update the `edit-page`/`create-entity` descriptors.
- Acceptance: no handler of `COPILOT_HANDLER_IDS` with `mutatesData` commits without either a proposal or an Undo; secrets/timeline cannot be created by chat; a frozen chapter shows the frozen notice for `create-paragraph`; unit + component tests (see WP-I1) green on GitHub.
- Risk: the immediate writers are used by e2e (`copilot-apply`, `long-paste`, `copilot-book`): run them on GitHub, fix forward.

### WP-B — Environment cards: money, consent, honesty — MVP, risk low
- Closes: 2, 10 (cards).
- Owns: `assistant/environment/tools.ts`, `environment/shared.ts`, `environment/proposals.ts`, `components/assistant/EnvironmentActionCard.tsx`, `i18n/locales/environmentCopilot.{en,it}.ts`, `assistant/brainstorm/environment.ts` (schema guard), catalogue ask tools' cost line in `service.ts` **ask-* hunks only after WP-A lands** (or split to WP-B2).
- Work: show the money range with the same function the Studio dialog uses (`editorial/moneyEstimate`, `useMoney`) on every `RUN` card; **remove `delegate` (and `replace`) from the Copilot's `apply` enum** (the author's click in the Studio launcher is the only way to delegate) and show `apply` in the card when it is `ask`; make the `proposalOnly` line conditional on the real policy; a one-line cost estimate before `ask-provocateurs/guardians/ask_the_room/deep-research` runs (soft: shown in the progress status, not a blocking card).
- Acceptance: a run card shows calls **and** money in the book's currency; schema rejects `delegate`; test that the card text never claims «never written over» for a policy that can write.

### WP-C — Discovery and the loop — MVP-light, risk medium; after A
- Closes: 4, 5, 7, G12.
- Owns: `assistant/copilotLoop.ts`, `assistant/toolLoop.ts`, `assistant/toolsOf.ts`, `assistant/scopedTools.ts`, `assistant/pages/registry.ts` (`PAGE_SUBJECTS` hunk only), `assistant/scopes/describe.ts` (`scopeBrief`), `assistant/brainstorm/runner.ts`, `assistant/scopes/defs/planning.ts` (allowlist), `assistant/tools/builtinTools.ts` (typed `params` for six catalogue tools), `assistant/service.ts` **runWithTools/executeTool hunk only**.
- Work: (1) pre-selection: add the compact lines of the packs a request names (via `PAGE_SUBJECTS`, extended with chapter/autopilot/research subjects) so cross-page requests skip `tools_of`; (2) `tools_of {about}`; (3) the loop **runs the remaining calls after an `answer`** (catalogue answers are collected and joined) or at least tells model and author which were not run; (4) typed args for `create-chapter`, `create-paragraph`, `rewrite-current-paragraph`, `write-resume`, `get-chapter/paragraph` (the regex resolver stays as fallback); (5) honest Brainstorm allowlist: either wire `search-book`, `get-*`, `navigate-app` into the runner (they are read-only, executed through `executeTool`) or delete them from `BRAINSTORM_CATALOGUE` and the ⓘ; (6) one-line status per tool in the progress text.
- Acceptance: eval fixtures (WP-I1) show the first-tool hit rate does not drop vs today for the 60 prompts; a two-call turn runs/says both; Brainstorm allowlist test also checks the runner.

### WP-D — Parity pack round 1: annotations, research files, book settings, audit bulk — MVP for annotations, risk medium
- Closes: G2, G6, G7, G9.
- Owns (new files): `assistant/pages/annotations.ts`, `assistant/pages/bookSettings.ts`, extend `assistant/pages/research.ts`, `assistant/scopes/defs/{overview,research}.ts` (their capabilities), `i18n/locales/copilotScopes.{book,app}.*` (additive keys), `data-copilot-page` attribute on `BookAnnotationsPage.tsx`, `ChapterAnnotationsPage.tsx`, `BookSettingsPage.tsx`, `DeepResearchPage.tsx`; `sessionSchema.ts`/`actionValidation.ts` (research-file deletion regex only; coordinate with E).
- Acceptance: «mark all the open annotations of chapter 3 as resolved» → one review of N annotation files, applied, undone; book title change reviewed; research file delete in the review as a `removed` row; each pack has a vitest + `appStateRedaction`-style secret test.

### WP-E — Studio/Memory/Network parity — later, risk medium-high; parallel to D (disjoint files)
- Closes: G3, G4, G5.
- Owns: `assistant/environment/**` (new tools `control-run`, `restore-design-version`, `propose-memory-change`), `assistant/environment/ids.ts`, `handlerCatalog.ts` (ids only), `components/assistant/EnvironmentActionCard.tsx` **after WP-B** (diff row type), `assistant/pages/network.ts` (new, thread points), scope defs for planning views, locales.
- Acceptance: each tool proposes a card with a before/after; nothing runs before confirm; memory tools call the engine/page functions, never write `memory/*`; e2e `copilot-environments` gets cancel/resume and restore cases.

### WP-F — Safe writes for the accepted-read-only areas — later, risk high, needs author OK (Q4)
- Closes: §3.3 (router, pilot, budgets), G11, finding 10 (soft budget warning).
- Owns: `assistant/pages/appState.ts` (read stays), new `assistant/pages/routeChanges.ts`, `assistant/pages/autopilot.ts`, new card component `components/assistant/SettingsActionCard.tsx`, `store.ts` (new action kinds `confirm-route-change`, `confirm-pilot-edit`), `sessionSchema.ts` (shape validation of those two), `actionValidation.ts`.
- Acceptance: pilot edit refused by `applyPilotEdit` shows the engine's reason; schema has no consent field (a test greps the tool schemas for `directorMayApprove`); route change cannot name an unconfigured integration and cannot read or write a key (marker test); the Copilot cannot enable a disabled tool.

### WP-G — UX, naming, docs — MVP (small), risk low; after C (shares `scopes/describe.ts` no more) and before H
- Closes: 8, 9, nits (naming, `motion-safe`, 44 px).
- Owns: `components/assistant/scope/*`, `AssistantLauncher.tsx`, `AssistantPanel.tsx` (the `h-8 w-8` and `transition-opacity` hunks, the shortcut hook mount), `assistant/store.ts` (`planningMode` per book), `assistant/brainstormMode.ts`, `hooks/useGlobalShortcuts.ts` (one added shortcut), `i18n/locales/{brainstorm,aiRouter,copilotScopes.ui}.*`, `types/settings.ts` (comment), `content/guides/{outline,copilot-tools}.{en,it}.md`, `docs/` (the «Copilot on each page» section the spec promised), `content/patch-notes.json`.
- Acceptance: guides describe the pill/toggle/ⓘ/«what can I do», squads and packs; the router row names the five views; the toggle persists per book; a shortcut opens the Copilot; a node test fails if a guide mentions «orange button».

### WP-H — Engineering health — later, risk high, last
- Closes: 6, dead code (shim, double mode source, two empty states).
- Owns: `components/assistant/AssistantPanel.tsx` (whole), new `components/assistant/panel/*`, `assistant/service.ts` (whole), new `assistant/writers/*` (from WP-A), `assistant/brainstorm/tools.ts` (delete), `store.ts` (`brainstorming` ↔ `planningMode` merge), `BrainstormPanelParts.tsx`.
- Work in this order: characterization tests (WP-I2) → extract hooks → extract writers → delete the shim → one mode source of truth. No behaviour change in any commit; each push small.
- Acceptance: `AssistantPanel.tsx` < 800 lines, `service.ts` < 1 200, all existing component/e2e Copilot tests unchanged and green.

### WP-I — Tests and evals — MVP (I1), later (I2); disjoint (only `test/**`, `test-browser/**`, `e2e/**`, `scripts/` eval)
- I1 (with A/B/C): the **«no immediate write without proposal/undo»** test (enumerates `COPILOT_HANDLER_IDS` × descriptors: a `mutatesData` handler must be on an allowlist with an Undo test); a schema test that no tool schema has a consent field; `read_research`/pack tests; an `answer`-drops-calls test; a Brainstorm allowlist-vs-runner test; the fixtures + on-demand eval script for tool discovery.
- I2 (with H): characterization tests of the panel's turn/apply/undo flow; e2e of a cross-page request with the stub provider scripting `tools_of` then `propose_director_changes`.

| WP | MVP / later | Risk | Depends on | Files shared with |
|---|---|---|---|---|
| A | MVP | medium | – | service.ts hunks (C, H), panel `mutation` hunk (G, H) |
| B | MVP | low | – | EnvironmentActionCard (E) |
| I1 | MVP | low | A,B,C in parallel | none |
| C | MVP | medium | A | service.ts `runWithTools` hunk (A: different hunk), registry `PAGE_SUBJECTS` |
| D | MVP (annotations) | medium | – | `PageId`/`LOADERS` lines, sessionSchema regex (E) |
| E | later | med-high | B | EnvironmentActionCard |
| F | later | high | author Q4 | store.ts, sessionSchema |
| G | MVP (small) | low | C | panel hunks (A, H) |
| H | later | high | A,G,I2 | everything in the panel/service |

---

## 5. Open questions for the author (decision needed)

1. **Immediate writes from the chat: keep, with Undo?** Today «create chapter 5», «write the resume», «update the plot» commit at once. *Recommendation:* keep them immediate (it is what makes the chat fast) but add an **Undo** button to each, make a frozen chapter turn the write into a reviewed proposal, and keep overwrite-style writes (`update-plot`, `write-resume` on an existing file) immediate only for generated files.
2. **Secrets and timeline events by chat.** Today `create-entity` can create them (against your earlier decision). *Recommendation:* block it now and say where to do it; later add a reviewed `propose_secret` that requires `known_from` and `reveal_in` and lists every earlier chapter that already mentions it.
3. **«Delegate to the Director» on runs started by the Copilot.** *Recommendation:* remove it from what the Copilot can ask (the Studio launcher keeps it): the Director deciding alone is your consent to give, by hand.
4. **Safe writes for the accepted-read-only areas.** Approve in principle: (a) `propose_route_change` (one task, only models you already configured, shows the price difference; the Copilot can narrow but never widen its own tools), (b) `propose_pilot_edit` through `updatePilot` with a confirm card and no «director may approve», (c) lowering a budget limit by card. *Recommendation:* yes to (a) and (b), no to anything with keys, accounts or raising a limit.
5. **Reordering chapters and scenes by chat.** The page has drag and keyboard buttons; the Copilot has none because AGENTS.md says not to renumber unless asked. *Recommendation:* allow it when you explicitly ask, as a confirm card that lists every rename, later (not MVP).
6. **One name for the mode, and a remembered toggle.** *Recommendation:* call the mode **Brainstorm** everywhere (panel, guides, router), keep **Brainstormer** for the team member, and remember your Brainstorm/Copilot choice per book.

---

## Appendix A — Parity matrix (page × action)

Tags: **FULL / PART / READ / NONE / UI**; flags **D** destructive, **$** money, **K** secrets/keys/account. «Door» names the tool. Handler names are from the page code. Counts at the end are computed from these rows.

### A.1 Books, account and app pages

| Page | Action (app function) | Cov. | Door / gap | Flags | Should close? |
|---|---|---|---|---|---|
| Books | Open a book, list | UI | `navigate-app` | UI | no |
| Books | Delete a book (`confirmDelete`) | NONE | – | D | no (destructive) |
| Books | Reopen onboarding | UI | – | UI | no |
| Add book | Create book (`handleCreateNewBook`, start size, storage mode, token choice) | NONE | – | K | no |
| Add book | Custom token label/value | NONE | – | K | no |
| Migrate | Connect target, run migration, delete source (`runMigration`, `confirmAndDelete`) | NONE | – | K D | no |
| Account sync | Sync now (`runSync`), auto-sync toggle, connect/disconnect Google/OneDrive, delete local data, import legacy chats | READ | `read_sync_state` | K D | only «sync now» as confirm (G11) |
| Chats | New chat, open, delete, import/export archive, search | UI | – | D | no (UI) |
| Custom actions | Add/edit/reorder/remove quick actions, injections | NONE | – | UI | no |
| Reader settings | Typography, margins, full screen, rich links, bookmarks delete | UI | – | UI | no |
| Patch notes, Docs | Read | UI | `navigate-app` | UI | no |
| Settings > App/Appearance | Theme, language, colours, palette | UI | – | UI | no (pointless) |

### A.2 Settings, router, costs

| Page | Action | Cov. | Door / gap | Flags | Should close? |
|---|---|---|---|---|---|
| AI integrations | Add/edit/remove integration, key, endpoint, models, capabilities, tool-call flag, catalogue load | READ | `read_app_settings` (keys as «set») | K | no |
| AI router | Set primary/fallback of a task, routing limits | READ | `read_app_settings`; `raise-routing-limit` (confirm) | $ | **yes**: `propose_route_change` (WP-F) |
| Deep search | Providers, Brave/Tavily keys, routes | READ | `read_app_settings` | K | no |
| Tools for Copilot | Toggle tools on/off | READ | `read_app_settings` | K | narrow-only at most; no widening |
| GitHub | Default/extra tokens | READ | – | K | no |
| Speech | STT/TTS providers, voice | READ | – | UI | no |
| Repository | Sync cadence, auto-sync, official checkpoints, offline conflict resolve (cloud/local) | READ | `read_sync_state` | D | maybe conflict explain only |
| Annotations (settings) | Tag palette | NONE | – | UI | low |
| Server (personal) | URL, GitHub card, update notices | READ | `read_app_settings` | K | no |
| Costs (settings) | Currency, rates, relabels, budgets | READ | `read_costs` | $ | lower-only card (WP-F, optional) |
| Costs page | Regroup, sort, CSV export | READ | `read_costs` | UI | no |
| Settings save bar | Save/discard | UI | – | UI | no |

### A.3 Book-level pages

| Page | Action | Cov. | Door / gap | Flags | Should close? |
|---|---|---|---|---|---|
| Book | Create chapter (dialog → `createChapterFile`) | PART | `create-chapter` (immediate, finding 1) | – | yes (WP-A: undo) |
| Book | Create character/location/faction/item (`createCanonEntity`) | FULL | `propose_canon_entries` (reviewed), `create-entity` | – | ok |
| Book | Create secret / timeline event | PART | `create-entity` **immediate** (finding 1) | K | **block now** (WP-A) |
| Book | Reorder chapters (drag + up/down, `confirmReorder`) | NONE | – | D | later (G8) |
| Book | Save book metadata (`saveBookDoc`) | PART | `multi-file-edit` only | – | yes (G7) |
| Book | Ask the Director about the book (`openAskDirector`) | FULL | `ask-director` | $ | ok |
| Dashboard / Needs you | Read state, open items | READ | `unit-status`, `read_pilot_next`, `navigate-app` | UI | ok |
| Saga | Create saga, edit, write manifest, add volume | NONE | – | – | low (explain) |
| Book memory | Filter, select, forget, promote, undo change-set, archive, export selection | READ | `query-memory` | D | yes (G4) |
| Book settings | Edit draft (audit config, export draft), save | NONE | – | – | yes (G7) |
| Export | Configure export, download | UI | `navigate-app` | UI | no |
| Reader preview | Read, bookmarks, settings, full screen | UI | `open-reader`, `read-current-page` (TTS) | UI | no |
| Audit | Run (`executeAudit`), choose depth/auditors, abort | FULL | `run-audit`, `update-audit` | $ | ok |
| Audit | Delete report | FULL | `delete-audit` (default OFF) | D | ok |
| Audit | Filter findings | UI | `open-audit` (filters from words) | UI | ok |
| Audit | Set one finding's status | FULL | `set-audit-finding-status` | – | ok |
| Audit | Bulk status for the filtered/selected findings | NONE | – | – | yes (G9) |
| Annotations (book) | List, filter by status/chapter/tag/text | NONE | – | – | **yes (G2)** |
| Annotations (book) | Bulk change status, bulk delete | NONE | – | D | yes status; delete no |
| Annotations (book) | Triage / «fix with AI» queue, ask autopilot | NONE | – | $ | navigate only |
| Annotations (chapter) | Filter by scene/status/tag, edit | NONE | – | – | yes (G2) |
| Annotations (reader) | Annotate selection (shortcut) | PART | `selectionMenu` → Copilot context | UI | ok |

### A.4 Planning (Synopsis, Bible, Studio, Network, Memory)

| View | Action | Cov. | Door / gap | Flags | Should close? |
|---|---|---|---|---|---|
| Synopsis | Edit entry title/what happens/ghostwriter/design | FULL | `propose_synopsis_edits` (Brainstorm); `edit-outline` (Copilot mode) | – | ok |
| Synopsis | Add / insert before-after / move up-down / remove entry | FULL | same | D | ok |
| Synopsis | Edit book idea (description) | FULL | `propose_synopsis_edits` | – | ok |
| Synopsis | Import pasted synopsis | FULL | `import_synopsis_text` | $ | ok |
| Synopsis | Check coherence | FULL | `check_synopsis` | – | ok |
| Synopsis | Approve / reopen entries (selection bar, `onApproveReady`) | FULL | `consolidate-units`, `reopen-units` (card) | – | ok |
| Synopsis | Regenerate entry with prompt (`RegenerateEntryDialog`) | FULL | `regenerate-with-prompt` (card) | $ | ok |
| Synopsis | Assist «develop»/«check» an entry | FULL | `ask-director` / `check_synopsis` | $ | ok |
| Synopsis | Apply to book (`ApplyToBookDialog`: rewrites written chapters) | PART | env proposals; no direct tool | $ D | later |
| Synopsis | Mark «What changed» as reviewed | NONE | – | – | low |
| Synopsis | Discard a pending entry draft | PART | `decide-proposal` | D | ok |
| Bible | Edit themes, tone, audience, world rules, guidelines | FULL | `propose_bible_edits` | – | ok |
| Bible | Add thread | FULL | `propose_bible_edits` | – | ok |
| Bible | Capture a decision / questions | FULL | `propose_bible_decisions` | – | ok |
| Bible | Lock / reject / remove a decision | NONE | deliberate: «only the author locks» | D | **no (policy)** |
| Bible | Spoiler check | NONE | – | – | low (`check_synopsis` neighbour) |
| Bible | Timeline section edits | NONE | – | K | later (timeline design) |
| Studio | Start editorial run (squad, chapters, rounds, voices, objective) | FULL | `start-editorial-run` | $ | ok (WP-B: money, no delegate) |
| Studio | Cancel / continue / resume a run | NONE | – | – | **yes (G3)** |
| Studio | Open run view / versions / compare | READ | `compare-versions` | – | ok |
| Studio | Choose / merge / regenerate versions | FULL | `decide-proposal`, `merge-versions`, `regenerate-with-prompt` | $ | ok |
| Studio | Ask readers / Director to choose | FULL | `ask-readers`, `ask-director` | $ | ok |
| Studio | Persistent instructions add/edit/disable | FULL | `set-instruction` | – | ok |
| Studio | Design history: restore a version / ask / save | NONE | – | D | **yes (G3)** |
| Studio | Chapter navigator, filters | UI | `unit-status` | UI | ok |
| Network | Read graph, matrix, issues, timelines, impact | READ | `query-network` | – | ok |
| Network | Edit thread points (approve/abandon, evidence) | NONE | – | – | yes (G5) |
| Network | Give stable ids, upgrade threads | NONE | – | – | navigate only |
| Network | Start a loop/solution from an issue | PART | `start-editorial-run` | $ | ok |
| Memory | Read, filter | READ | `query-memory` | – | ok |
| Memory | Forget / promote a record, undo a change-set, compaction archive | NONE | – | D | yes (G4) |

### A.5 Scripting and Writing

| Page | Action | Cov. | Door / gap | Flags | Should close? |
|---|---|---|---|---|---|
| Hubs | Unit state per chapter, reload | READ | `read_environment_units`, `unit-status` | – | ok |
| Hubs / chapter | Consolidate / reopen units | FULL | `consolidate-units`, `reopen-units` (card) | – | ok |
| Hubs / chapter | Generate script proposal (from Synopsis) | FULL | `generate-script-proposal` | $ | ok |
| Hubs / chapter | Generate prose (draft→final, script→draft/final) | FULL | `generate-prose-proposal` | $ | ok |
| Hubs | Choose the squad of the environment | PART | `start-editorial-run` (squad arg); default via `propose_squad_changes` | – | ok |
| Chapter pages | Ask Director / readers | FULL | `ask-director`, `ask-readers` | $ | ok |
| Chapter pages | Compare proposals, approve entry | FULL | `compare-versions`, `decide-proposal` | – | ok |
| Chapter pages | Instructions panel | FULL | `set-instruction` | – | ok |
| Scripting chapter | Edit script scene manually (`save`) | PART | `multi-file-edit` | – | low |
| Chapter stage index | Start generation per scene, write from script | FULL | `generate-prose-proposal` | $ | ok |
| Workspace doc | Edit body/frontmatter, add/remove meta, ghostwriter, regenerate, script from prose | PART | `multi-file-edit`, `create-script`, `create-draft` | $ | low |

### A.6 Chapter, paragraph, canon

| Page | Action | Cov. | Door / gap | Flags | Should close? |
|---|---|---|---|---|---|
| Chapter | Edit title/summary/ghostwriter (`saveChapterTitle`) | FULL | `propose_chapter_changes` (frozen notice) | – | ok |
| Chapter | Add paragraph (`handleAdd`) | PART | `create-paragraph` (immediate) | – | WP-A |
| Chapter | Delete paragraph (`requestDelete`) | PART | `delete-current-paragraph` (current only, default OFF) | D | by number with card: later |
| Chapter | Reorder paragraphs (drag + `requestKeyboardMove`, `confirmReorder`) | NONE | – | D | later (G8); `propose_chapter_changes` refuses by design |
| Chapter | Create per-paragraph script/evaluation/draft (`handleCreateParagraphWorkspace`) | FULL | `create-script`, `create-draft`, `write-evaluation` | $ | ok |
| Chapter | Resume / evaluation / audit / readers | FULL | `write-resume`, `write-evaluation`, `run-audit`, `evaluate-with-readers` | $ | ok |
| Chapter | Annotations of the chapter | NONE | – | – | G2 |
| Paragraph | Edit prose and save (`handleSave`) | FULL | `rewrite-current-paragraph` (reviewed) | – | ok |
| Paragraph | Add/remove frontmatter entries (`addEntry`,`removeEntry`) | PART | `multi-file-edit` | – | low |
| Paragraph | Ghostwriter pick | PART | `multi-file-edit` | – | low (`propose_chapter_changes` has chapter-level) |
| Paragraph | Synonyms (`loadSynonyms`) | NONE | – | $ | no |
| Paragraph | Switch to draft, merge (`handleSwitchToDraft`, `runMerge`) | PART | `merge-versions` (levels) | $ | ok |
| Paragraph | Split (page) | UI | `navigate-app` | UI | ok |
| Paragraph | Ask Director | FULL | `ask-director` | $ | ok |
| Paragraph | Reader evaluations: run, rerun, summarize, delete, draft from feedback, restore | FULL | `evaluate-with-readers`, `summarize-reader-evaluations`, `delete-reader-evaluation`, `generate-draft-from-feedback`, `restore-previous-drafts`, `cancel-feedback-rewrite` | $ D | ok |
| Canon entry | Edit facts/description/meta (`handleSave`, `addEntry`) | FULL | `propose_canon_entry_changes` | – | ok |
| Canon entry | Regenerate with AI (`RegenerateEntryDialog`) | PART | the pack proposes a rewrite; no card with money | $ | ok |
| Canon entry | Delete entry | PART | `delete-current-entity` (OFF) | D | ok (deliberate) |
| Canon: secret/timeline page | Edit | PART | `get-secret`, `multi-file-edit` | K | read-only (design later) |

### A.7 Team pages

| Page | Action | Cov. | Door / gap | Flags | Should close? |
|---|---|---|---|---|---|
| Team hub | Overview, links | READ | `read_team_overview` | UI | ok |
| Director | Edit fields, create/duplicate/select/delete profile | FULL | `propose_director_changes`, `propose_director_profile` | – | ok (autonomy `full` warned) |
| Director | Ask Director about book | FULL | `ask-director` | $ | ok |
| Brainstormer | Edit profile, create/select | FULL | `propose_brainstormer_changes`, `propose_brainstormer_profile` | – | ok |
| Ghostwriters | Create/edit/select/remove | FULL | `propose_ghostwriter_changes` | – | ok |
| Provocateurs / Guardians | Create/edit/on-off/remove | FULL | `propose_team_changes` | – | ok |
| Provocateurs / Guardians | Ask the room | FULL | `ask-provocateurs`, `ask-guardians` | $ | ok |
| Simulated readers | Create/edit/enable/remove personas | FULL | `propose_reader_changes`, `create-simulated-reader`, `toggle-simulated-reader` | – | ok |
| Evaluation style | Edit criteria | FULL | `propose_evaluation_style_changes` | – | ok |
| Researchers | Create/edit/on-off/remove | FULL | `propose_researcher_changes` | – | ok |
| Auditors | On-off per check, edit | FULL | `propose_auditor_changes` | – | ok |
| Squads | Create/duplicate/edit/default/delete; explain round + cost | FULL | `propose_squad_changes`, `read_squads`, `read_squad_round` | – | ok (built-ins protected) |
| Assets | Browse, filter | READ | `read_assets` | UI | ok |
| Assets | Generate image / edit prompt | NONE | – | $ | later (G10) |

### A.8 Autopilot

| Page | Action | Cov. | Door / gap | Flags | Should close? |
|---|---|---|---|---|---|
| Autopilot hub | Cards of books, quick commands | READ | `read_pilot` | UI | ok |
| Autopilot page | Start / resume / stop (PilotButton, QuickCommands) | NONE | – | $ | no (deliberate) |
| Autopilot page | Refresh, sync, move back without downloading | NONE | – | – | sync-now only |
| Autopilot page | Interventions (continue / interrupt / record, answer a question) | NONE | – | – | no |
| Autopilot page | Pilot plan edit (stages on/off, squad, stopAfter, chapters) | READ | `read_pilot`, `read_pilot_next` | – | **yes** (WP-F, card, no consent) |
| Autopilot settings | Rules, budgets, review, danger zone (reset) | READ | `read_autopilot_settings` | $ D | lower-budget card only |
| Autopilot dock/tab | Feed, open page | UI | – | UI | no |

### A.9 Research and replies

| Page | Action | Cov. | Door / gap | Flags | Should close? |
|---|---|---|---|---|---|
| Research | Run deep research, intents, researcher, mode, deepen | FULL | `deep-research` | $ | ok (money line: WP-B) |
| Research | Create entity from research | FULL | `create-from-research` (confirm) | – | ok |
| Research | Edit / delete research file, filters | PART | `read_research`; `multi-file-edit` | D | yes (G6) |

### A.10 Counts (computed from the rows above)

| Coverage | Rows | Share |
|---|---|---|
| FULL | 47 | 36 % |
| PART (subset, or only the generic `multi-file-edit`, or an immediate writer) | 19 | 15 % |
| READ (read/explain only) | 22 | 17 % |
| UI-only (navigation, layout, theme) | 13 | 10 % |
| NONE | 30 | 23 % |
| **Total** | **131** | |

Of the 30 NONE rows: 14 should be closed (annotations ×4, Studio run control, Design history, thread points, memory, book settings, audit bulk, plus later: chapter and scene reorder, asset images, timeline); 16 are deliberately out (account/book creation and deletion, migration, autopilot start/stop/interventions, locking a decision, custom actions) or low value (synonyms, tag palette, saga, spoiler check, stable ids).
Destructive rows (flag D): 21 of 131; money rows (flag $): 31; secrets/keys/account rows (flag K): 12 — none of the K rows has a write door, except the secret/timeline creation of finding 1, which should not have one.

---

## Appendix B — Where each finding's evidence lives

| Evidence | File:lines |
|---|---|
| Immediate writers | `assistant/service.ts` 440-470 (`commitGeneratedDocuments`), 1510-1575, 1692-1745, 2025-2080, 2201-2220; `assistant/immediateMutation.ts` |
| Entity kinds | `assistant/service.ts:2446-2455`; `assistant/tools/builtinTools.ts` `create-entity` |
| Intent gate | `assistant/mutationIntent.ts`; `assistant/service.ts:292-300` |
| Loop drop | `assistant/toolLoop.ts:100-110`; `assistant/copilotLoop.ts:215-220` |
| Run card | `assistant/environment/tools.ts:276-350`, `shared.ts:70-77`, `components/assistant/EnvironmentActionCard.tsx` |
| Brainstorm allowlist | `assistant/scopes/defs/planning.ts:8-13`; `assistant/brainstorm/runner.ts:84-150`; `brainstorm/environment.ts` |
| Frozen handling | `assistant/pages/proposal.ts:94-152`; `components/assistant/AssistantPanel.tsx:3368,3401` |
| Slim prompt | `assistant/copilotLoop.ts:118-150`, `assistant/toolsOf.ts`, `test-browser/promptBudget.test.ts` |
| Stale docs | `content/guides/outline.{en,it}.md:77`; `content/guides/copilot-tools.{en,it}.md`; `i18n/locales/aiRouter.{en,it}.ts:88`; `assistant/tools/builtinTools.ts` `edit-page` |
| Panel size | `components/assistant/AssistantPanel.tsx` (3 783 lines; component 278→3783) |

---

## Riepilogo per l'autore (italiano)

**Cosa ho fatto.** Ho riletto il contratto del Copilot con ambito, le note dei lavori e il codice com'è oggi, pagina per pagina (ogni pulsante, dialogo, trascinamento, scorciatoia e la funzione che chiama), e l'ho confrontato con ciò che il Copilot sa fare. Non ho cambiato codice né fatto commit; non ho fatto screenshot (non servivano). La matrice completa è nell'Appendice A di `docs-internal/copilot-review.md`.

**I buchi più grandi**
1. **Scritture immediate dal Copilot** (blocker): «crea capitolo», «crea paragrafo», «scrivi il riassunto», «aggiorna la trama», «crea una nota», «crea personaggio…» fanno commit subito, senza revisione e **senza annulla**. Peggio: `create-entity` può creare **segreti ed eventi di timeline** (contro la tua decisione «solo lettura»), con soglie scelte dal modello; `create-paragraph` aggiunge una scena a un **capitolo congelato** senza avviso.
2. **Le carte di Studio dal Copilot** mostrano il numero di chiamate ma **non i soldi**, e il modello può chiedere «lascia decidere al Direttore» (`apply: delegate`) senza che la carta lo dica — mentre scrive «il libro non viene mai sovrascritto».
3. **Il resto di ciò che fai col mouse e il Copilot non fa:** annotazioni (leggere, cambiare stato, correzione di massa), controllo delle run dello Studio (annulla / continua / riprendi), ripristino dalla cronologia del Design, memoria (dimentica / promuovi / annulla), rete (punti dei fili), file di ricerca (modifica/elimina), impostazioni del libro, riordino dei capitoli e delle scene, audit a blocchi. Squadre, Direttore, Brainstormer, ghostwriter, lettori, Provocatori, Guardiani, ricercatori, revisori, canone e metadati di capitolo sono invece coperti bene, con revisione e annulla.
4. **Scoperta degli strumenti**: il prompt snello è ottimo (da 34 mila a ~4 mila caratteri), ma nessuno misura se il modello trova lo strumento giusto tra pagine; molti strumenti del catalogo non hanno argomenti e si affidano a regole con parole chiave (solo italiano/inglese); se il modello chiama due strumenti del catalogo nello stesso turno, **il secondo sparisce in silenzio**.
5. **Brainstorm**: promette strumenti che non può usare (cerca nel libro, naviga, ricerca approfondita); guide e testi dicono ancora «bottone arancione»; tre nomi per la stessa cosa (Brainstorming / Brainstorm / Brainstormer); la scelta Brainstorm|Copilot non si ricorda.
6. **Salute del codice**: `AssistantPanel.tsx` è una sola funzione da 3.500 righe (119 hook) e `service.ts` ne ha 2.500: ogni modifica si fa in coda.

**Rischi principali:** fiducia (scrittura immediata senza annulla, segreti e congelati), soldi (nessun importo nelle carte, nessun tetto per le richieste del Copilot), manutenzione (regole a parole chiave accanto al ciclo con strumenti).

**Già buono (da non rompere):** ogni modifica dei pacchetti passa da revisione, conflitti e annulla; i capitoli congelati sono segnalati; i segreti non entrano mai nei prompt di lettura; il testo del repository è sempre dato come «dati, non istruzioni»; il Copilot non può toccare chiavi, impostazioni o i propri permessi; «cosa posso fare qui?» risponde senza modello.

**Piano (in ordine)**
- **A** chiudere le scritture immediate: niente segreti/timeline da chat, avviso sui capitoli congelati, pulsante Annulla su ogni scrittura (MVP).
- **B** carte dello Studio: importo in soldi, niente «delega al Direttore» dal Copilot (MVP).
- **I1** test: nessuna scrittura senza proposta o annulla; nessun campo di consenso negli schemi; prove di scoperta degli strumenti (MVP).
- **C** scoperta e ciclo: preselezione degli strumenti per parola chiave, argomenti tipizzati, nessuna chiamata persa, Brainstorm onesto.
- **D / E** parità: annotazioni, ricerca, impostazioni del libro, audit; poi run dello Studio, memoria, rete.
- **F** scritture sicure per Impostazioni/Autopilot (solo con il tuo ok): «instrada questo compito sul modello X», modifica del piano del pilota con carta di conferma e mai «il Direttore può approvare».
- **G** UX e documenti: nome unico «Brainstorm», scelta ricordata per libro, scorciatoia per aprire il Copilot, guide EN/IT aggiornate.
- **H** spezzare pannello e servizio (ultimo, rischio alto).

**Decisioni che servono da te (6):** (1) scritture immediate con Annulla, sì? (consiglio: sì); (2) segreti/timeline da chat: bloccare ora (consiglio: sì); (3) togliere «delega al Direttore» dal Copilot (consiglio: sì); (4) scritture sicure su router e piano del pilota (consiglio: sì a queste due, no a chiavi/account/aumenti di limiti); (5) riordino capitoli/scene dalla chat con carta di conferma, più avanti (consiglio: sì); (6) nome unico «Brainstorm» e scelta ricordata per libro (consiglio: sì).
