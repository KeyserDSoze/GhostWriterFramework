# The Copilot with scope — design contract

Status: design, not implemented. Baseline: site 0.170.7, engine/server 0.2.2. Author of the request: the book's author (only tester). This document is the contract the implementers code against; where it says **MUST** a test or a review enforces it.

Paths are relative to `src/narrarium-site/src/` unless they start with `packages/` or `docs`. Line numbers are of the baseline and are evidence, not API.

Vocabulary used here (and nowhere else in the code):

| Word | Meaning |
|---|---|
| **Scope** | What the Copilot is *for* on the page the author is on: its name, what it may do, what it tells the author it can do, which tools it is offered, its mode. New concept, `assistant/scopes/`. |
| **Pack** | The executable part of a scope: the page's state reader and tools. This is today's `PageCapability` (`assistant/pages/types.ts`); its id is today's `PageId`. **Not renamed** (no churn): a scope *points to* a pack. |
| **Mode** | `copilot` or `brainstorm`. A property of the scope. Brainstorm = the Brainstormer's way of working (persona, divergent ideas, decisions, the room, its own router task). |
| **Catalogue tool** | The ~60 tools of `assistant/tools/builtinTools.ts` that run with the author's own words, and the environment tools (`assistant/environment/`). Available everywhere today. |

---

## 1. Findings (verified in the code)

### 1.1 What already exists — the idea of «Copilot with scope» is half built

1. **A page contract exists, for 9 pages.** `assistant/pages/registry.ts:11-23` maps route kinds to `PageId`s (`readers, ghostwriters, director, evaluation-style, autopilot-settings, canon, assets, provocateurs, guardians`). Each pack (`pages/*.ts`) gives `prompt`, `state(env)`, `tools`, optional `fallbackToolId`/`proposeToolId`/`proposeParameters` (`pages/types.ts:31-66`). The page can publish what the author sees (filter, selection) with `data-copilot-page` / `data-copilot-view` (`pages/view.ts`; used by 5 pages: `ReaderPersonasPage.tsx:167`, `GhostwritersPage.tsx:207`, `AssetGalleryPage.tsx:113`, `AutopilotSettingsPage.tsx:67`, `TeamFamilyPage.tsx:261`).
2. **Page tools are first-class.** `copilotLoop.ts:82-110` lists the tools of the current page first, then the other packs' tools, then the environment tools (`bookTools`), then the catalogue; the model calls one forced function `copilot_turn` through the AI router (`completeToolRouted`, task `copilot`). A call to a tool that is not registered is refused in code (`scopedTools.ts:49-60`).
3. **Writes already have one review/apply flow.** A pack proposes with `pageProposal()` (`pages/proposal.ts:60-80`): an `apply-file-updates` action with `sourceRevisions` (git SHAs), a `PageChangesReview` of `PageChangeRow`s (`store.ts:42-72`), applied in `AssistantPanel.tsx` (`applySelectedFileUpdates`, ~2641-2660 and ~2954-2970), with `ApplyConflict`, undo, and the frozen-chapter notices (`frozen/proposal.ts:51-100`). Nothing is written before the author applies. The tool-level gate is the Settings switch «Change This Page» = `edit-page` (`pages/registry.ts:12`, `pages/proposal.ts:76-79`).
4. **The Studio's functionality is already tools.** `assistant/environment/` has 15 tools (`unit-status, consolidate-units, reopen-units, set-instruction, decide-proposal, start-editorial-run, generate-script-proposal, generate-prose-proposal, compare-versions, merge-versions, regenerate-with-prompt, ask-readers, ask-director, query-network, query-memory`; `environment/catalog.ts`), each with a card the author confirms (`confirm-environment-action`, `EnvironmentActionCard.tsx`) and its own Settings switch.
5. **«What can you do?» exists, but is global.** `orchestrator.ts:30-32` (`isCapabilityQuestion`, a regex of 5 phrases) and `:34-55` (`buildCapabilitiesMessage`: every enabled catalogue tool grouped by area) are answered without the model (`service.ts:318-320`). It knows nothing about the page and does not list the pack tools.
6. **Brainstorming is already a mode of the Copilot panel, not a second panel.** Same `AssistantPanel`, same store (`store.ts:398-448`: `brainstorming: BrainstormingTarget | null`, `startBrainstorming`, `stopBrainstorming`), same chat persistence (`session.mode === "brainstorming"` + `bookId`, `store.ts:291-292`, `sessionSchema.ts:382-385`), same `runToolLoop` and `scopedTools`. i18n already calls it «The Copilot, powered up» (`i18n/locales/brainstorm.en.ts:4`).

### 1.2 What does not exist (the gaps)

| # | Gap | Evidence |
|---|---|---|
| G1 | Only 9 of 40 route kinds have a pack. | `context.ts:13-57` (40 kinds); `registry.ts` `ROUTE_PAGES` (9). No pack for squads, researchers, auditors, brainstormer, team hub, chapter, paragraph, scripting, writing, planning, autopilot, secrets, timeline, research, costs, settings, saga, memory, export, reader, annotations, audit… |
| G2 | **Squads: nothing.** `grep -ri squad assistant/` finds only `context.ts`. The page writes through `useSquads` (`squads/useSquads.ts`: engine `squadChanges`/`squadDeleteChanges`/`squadDefaultsChanges` + `expectedHash`), a path the Copilot never touches. | `pages/SquadsPage.tsx:159-183` |
| G3 | **Director edits only the default `director.md`.** The page has several profiles (`structure.directorProfiles`, selection `book.md director_profile` via `setBookProfileSelection`, `narrarium/profileSelection.ts`); the pack has no create / duplicate / select / delete. | `pages/director.ts:23-30,87-100` vs `pages/DirectorPage.tsx:144-157` |
| G4 | Canon pack edits **only an open, existing** character/location/faction/item. Secrets and timeline events are excluded on purpose (`CANON_PAGE_SECTIONS`, `registry.ts:26`). Creating an entity is the catalogue's free-text `create-entity`. | `pages/canon.ts`, `registry.ts:26` |
| G5 | Chapter/paragraph pages: no pack, no page state, no starters; the help is the catalogue + hard-coded quick actions in the panel (`AssistantPanel.tsx:3123-3180`, `toolPolicy.ts:3-17`). | no `chapter`/`paragraph` in `pages/` |
| G6 | Brainstorm is **isolated by design**: «it cannot write prose, change a chapter, open a page, use GitHub or reach any tool of the Copilot» (`brainstorm/tools.ts:21-23`). It cannot use the 15 environment tools that the Studio is made of. | `brainstorm/tools.ts` |
| G7 | Brainstorm is entered by a **separate pill and a page button**, only on the Planning page (all five views: Synopsis, Bible, Studio, Network, Memory — not only the Studio), and ends when the author leaves (`BrainstormLauncher.tsx`, `useBrainstormLauncher`; `OutlinePage.tsx:507-510,556`). Elsewhere there is no brainstorming. | `OutlinePage.tsx:39,507-510` |
| G8 | Two transports for the same loop: Copilot = forced function call (`copilotLoop.ts`, `completeToolRouted`, task `copilot`); Brainstorm = JSON-in-text (`brainstorm/runner.ts:122`, `completeTextRouted`, task `brainstorming`). Two context loaders (`context.ts` `loadWriterContext` vs `brainstorm/context.ts`), two system prompts, two proposal cards (`PageChangesReview` vs `BrainstormProposal`, `AssistantPanel.tsx:3293-3320`). | see refs |
| G9 | The panel's header shows «Copilot» + a context label; «Working on: <page>» appears only on the 9 pack pages (`AssistantPanel.tsx:297-307,3578`). No info affordance; no per-page starters (except Brainstorm's `BrainstormEmpty`/starters). | `AssistantPanel.tsx:3440-3470` |
| G10 | Keyword fallback for models that cannot call tools is per-pack (`PAGE_SUBJECTS`, `registry.ts:41-50`): a new pack without an entry has no fallback. | `registry.ts` |
| G11 | The Settings switches («Tools for Copilot», `tools/registry.ts`) know catalogue tools and `edit-page`; there is no list of «what the Copilot does on page X» to compare with. | `tools/builtinTools.ts` |

### 1.3 Inventory: every page → what the Copilot does today → gap

Route kinds from `AppRouteContext` (`context.ts:13-57`), routes from `router.tsx:67-141`, lazy modules from `routes/appPages.ts`. «Cat» = catalogue tools available everywhere (create-chapter, create-paragraph, create-entity, create-script, create-draft, update-plot, write-resume, write-evaluation, rewrite-current-paragraph, create-note, multi-file-edit, edit-outline, review/summarize/answer-from-context, get-*, search-book, run/open/update-audit, deep-research, readers/provocateurs/guardians asks, git tools, navigate-app, read-aloud). «Env» = the 15 environment tools.

| Route kind (page) | Today: pack | Today: what it can do there | Gap |
|---|---|---|---|
| `app-home`, `/app/books` (Books) | – | Cat only (no book) | explain + navigate (generic) |
| `app-page` `books/add`, `chats`, `patch-notes`, `docs`, `migrate`, `reader-settings`, `custom-actions`, `account-sync` | – | Cat without a book | explain only |
| `app-page` `autopilot` (hub), `costs`, `settings/*` (ai-integrations, ai-router, deep-search, tools, github, speech, repository, annotations, server, costs, appearance, app) | – | `autopilot-settings` pack is a *book* route; the hubs have none. A Settings request is answered from context, no tools | read + explain (never secrets/tokens) |
| `book`, `book-dashboard` | – | Cat + Env | overview scope: starters + state summary |
| `book-saga` | – | Cat | explain |
| `book-memory` | – | Cat (`query-memory` Env) | read-only scope (the memory is machine-kept, AGENTS.md) |
| `book-annotations`, `chapter` annotations | – | `create-note` | notes scope later |
| `book-outline` (`/planning`, `bible`, `studio`, `network`, `memory`) | none; **Brainstorm mode** | Brainstorm: 11 tools (read synopsis/entry/chapter summary/canon, propose synopsis edits, import synopsis, check synopsis, save notes, propose bible edits/decisions, ask the room). Copilot there: Cat + Env + `edit-outline` | two objects, two launchers (G6–G8); Studio functionality is Env only in the Copilot, not in Brainstorm |
| `book-scripting` (hub, `/scripting/<n>`) | – | Cat (`create-script`) + Env (`generate-script-proposal`, consolidate…) | scope with state + starters |
| `book-writing` (hub) | – | Cat (`create-draft`, `rewrite…`) + Env (`generate-prose-proposal`) | scope |
| `chapter`, `chapter-workspace`, `chapter-reader-evaluations`, `chapter-audit` | – | Cat: quick actions (summary…), create-paragraph, write-resume, evaluations, audit, readers | chapter scope (state, frontmatter edits, starters) |
| `paragraph`, `paragraph-workspace`, `paragraph-reader-evaluations`, `paragraph-audit` | – | Cat: rewrite-current-paragraph, delete-current-paragraph, quick actions | paragraph scope (selection-aware) |
| `canon` (character/location/faction/item page) | `canon` | read entry, propose field/body changes of the open or a named entry | create new entry as a reviewed batch; lists |
| `canon` (secret, timeline) | – (excluded) | `get-secret` / `get-timeline-event`, `create-entity` | scopes with secret discipline (§3.12) |
| `book-director` | `director` | read, propose field changes to the default director | profiles: create/duplicate/select/delete (G3) |
| `book-brainstormer` (profile page) | – | Cat | profile pack (create/edit/select profile) |
| `book-ghostwriters` | `ghostwriters` | read, propose create/edit/select/… (269 lines) | covered; add starters/capability text |
| `book-provocateurs`, `book-guardians` | `provocateurs`/`guardians` | read, propose batch (create/edit/on-off/remove) | covered |
| `book-simulated-readers` | `readers` | read, propose batch | covered |
| `book-evaluation-style` | `evaluation-style` | read, propose | covered |
| `book-researchers`, `book-auditors` | – | Cat | profile packs |
| `book-squads` | – | Cat | **G2: whole pack** |
| `book-team` (hub) | – | Cat | read-only cross-family scope |
| `book-assets` | `assets` | read, prompts for assets | covered |
| `book-autopilot` (the pilot) | – | Cat | read the pilot plan + steer within its rules |
| `book-autopilot-settings` | `autopilot-settings` | read only, explains where to change (by design, `pages/autopilotSettings.ts:8-14`) | stays read-only |
| `research`, `research-detail` | – | Cat `deep-research`, `create-from-research` | research scope |
| `reader`, `book-export`, `book-settings`, `book-audit` (+ `chapter-audit`, `paragraph-audit`) | – | Cat (audit tools, navigate) | explain + audit scope |
| `other` | – | Cat | generic |

Totals: 40 route kinds; 9 with a pack today (22%); the rest are served by the unscoped catalogue.

### 1.4 Brainstorm vs Copilot, side by side

| Aspect | Copilot (`service.ts` → `copilotLoop.ts`) | Brainstorm (`brainstorm/*`) |
|---|---|---|
| Entry | floating pill (`AssistantLauncher.tsx`), everywhere | page button + page launcher, Planning page only (`BrainstormLauncher.tsx`) |
| Panel | `AssistantPanel`, `data-assistant-mode="copilot"` | same panel, `brainstorm-accent`, `data-assistant-mode="brainstorming"` (`AssistantPanel.tsx:3440`) |
| Context | route + page state + relevant files (`loadWriterContext`, `context.ts`) | Synopsis + Story Bible + written chapters (`brainstorm/context.ts`, 305 lines) |
| Tools | 9 packs + catalogue + Env, chosen by the model; keyword rules for models without tool calls | 11 own tools, nothing else; **no** keyword fallback |
| Transport / router task | forced function `copilot_turn`; task `copilot` | JSON in text; task `brainstorming` (`types/settings.ts:32-40`, falls back to `copilot` when it has no route) |
| Persona | none | the Brainstormer profile of the book (`brainstormerPrompt`, `brainstorm/runner.ts:102`) |
| Proposals | `PageChangesReview` / environment cards / paragraph rewrite | `BrainstormProposal` (`components/assistant/brainstorm/BrainstormPanelParts.tsx`), outline diff + autopilot outcome per chapter |
| Persistence | `AssistantSession` (chatLocal/chatCloud/chatArchive, `sessionSchema.ts`) | same type, `mode:"brainstorming"`, `bookId`; History tab filtered (`AssistantPanel.tsx:3411`) |
| Attachments, autopilot tab | yes | no (`AssistantPanel.tsx:3626-3630`) |
| Voice | yes: `spoken` in the forced function, `onSpoken`/`onToolCall`, the tools below | yes (WP-V6): the same panel button; the JSON answer carries `spoken` first only in a voice turn (`brainstormSystemPrompt(…, { voice })`), `runBrainstormPrompt` takes `voice`/`onSpoken`/`onToolCall`; allowlist and design-only rules untouched, no catalogue tool (the live-reading ones included) is reachable |
| Info/starters | quick-actions menu per route (`AssistantPanel.tsx:3123`) | `BrainstormEmpty` + starters + «Capture this decision» |

**Duplicated machinery** (to merge): the loop (already shared `toolLoop.ts`, `scopedTools.ts`), the instruction builder (`copilotLoop.instructionFor` vs `brainstorm/prompts.ts`), the context loaders, the empty-state/starters, the launcher, the title/identity, the proposal card. **Genuinely different** (keep): the persona, the isolation allowlist, the router task, the Synopsis-centred context, the decision capture and «the room».

### 1.5 AI path (AGENTS.md rule)

Every call goes through the engine's client: `copilotAi.ts:20-165` (`createBrowserAi` → engine `createFetchAi`), via `router.ts` (`completeToolRouted`, `completeTextRouted`). **No scope tool may add a second path**: tools that need a model call `completeTextRouted`/`structuredCall` (`pages/structured.ts`) with their router task; tools that need none must not call one.

---

## 2. The model: one Copilot with scope

### 2.1 Layers

```
route ──parseAppRoute──▶ AppRouteContext ──scopeForRoute()──▶ ScopeDefinition
                                                     │
              ┌──────────────────────────────────────┼────────────────────────────┐
              ▼                                      ▼                            ▼
        presentation                           policy                       execution
  title, summary, capabilities,      mode, catalogue allowlist,       pack (PageCapability): state(), tools,
  starters  (EN/IT, i18n keys)       confirmation per capability      → pageProposal / environment cards
```

- **Scope = presentation + policy**, static, light (no heavy imports; strings are i18n keys). Lives in `assistant/scopes/`.
- **Pack = execution**, lazy (`pages/registry.ts` `LOADERS`), exactly as today. Several scopes may share one pack (the four Planning views share `planning`; the team families share `team`; chapter and paragraph share `chapter`).
- The panel, the info button, the «what can I do» answer, the instruction given to the model and the Settings page of tools **all read the same `ScopeDefinition`**. No second list.

### 2.2 Types (`assistant/scopes/types.ts`)

```ts
import type { AppRouteContext } from "@/assistant/context";
import type { PageId } from "@/assistant/pages/types";

/** Stable id of a scope. One per route kind family; the list is closed (a test enumerates it). */
export type ScopeId =
  | "app" | "books" | "settings" | "costs" | "autopilot-hub"
  | "overview" | "saga" | "memory" | "annotations" | "export" | "reader" | "book-settings" | "audit"
  | "planning-synopsis" | "planning-bible" | "planning-studio" | "planning-network" | "planning-memory"
  | "scripting" | "writing" | "chapter" | "paragraph"
  | "canon-entity" | "secrets" | "timeline"
  | "team" | "squads" | "director" | "brainstormer" | "ghostwriters" | "provocateurs" | "guardians"
  | "researchers" | "auditors" | "evaluation-style" | "readers" | "assets"
  | "autopilot" | "autopilot-settings" | "research";

export type ScopeMode = "copilot" | "brainstorm";

/** A key into the `copilotScopes` i18n namespace; EN and IT MUST both exist (test). */
export type TextKey = string;

export type CapabilityKind =
  | "explain"     // answers in words, no tool, no AI spend beyond the answer
  | "read"        // a tool reads the book and tells (no write, no AI spend)
  | "propose"     // a tool proposes a change the author reviews and applies (PageChangesReview / confirm card)
  | "run"         // spends AI credits once the author confirms (an editorial run, a proposal of prose, an audit)
  | "navigate";   // opens a page / filters; never changes data

export interface Capability {
  id: string;                      // unique inside the scope, kebab-case
  kind: CapabilityKind;
  /** Plain words, one sentence: what the author can ask. `scopes.<scope>.cap.<id>` (EN/IT). */
  text: TextKey;
  /** The tools that do it: pack tool ids, catalogue tool ids or environment tool ids. Empty only for `explain`. */
  tools: readonly string[];
  /** An example request, in the author's words (EN/IT). Shown in the info popover as «Try: …». Optional. */
  example?: TextKey;
}

export interface Starter { id: string; label: TextKey; prompt: TextKey }   // fills the composer, never sends

export interface ScopeDefinition {
  id: ScopeId;
  /** The route kinds (and, when needed, a refinement) that this scope serves. */
  routes: ReadonlyArray<{ kind: AppRouteContext["kind"]; match?: (route: AppRouteContext) => boolean }>;
  /** Plain name of the page, EN/IT: «Squads», «Squadre». Used in «Working on: …» and the info title. */
  title: TextKey;
  /** One sentence: what the Copilot is on this page. */
  summary: TextKey;
  mode: ScopeMode;
  /** The pack that executes this scope's tools; `null` = no pack of its own (generic: only the catalogue). */
  pack: PageId | null;
  /** What the Copilot tells it can do here. Ordered; the first four are the starters of the empty chat when `starters` is empty. */
  capabilities: readonly Capability[];
  starters: readonly Starter[];               // 3–5
  /**
   * Which catalogue/environment tools this scope offers besides its pack's. `"all"` = today's behaviour (every enabled catalogue tool).
   * A list narrows (the brainstorm scopes; no prose writing). Pack tools are always offered.
   */
  catalogue: "all" | readonly string[];
  /** The material the page contributes to the request, in words (docs for the implementer and for the info popover's «It reads: …» line). */
  context: readonly TextKey[];
  /** A scope that inherits another's capabilities (paragraph → chapter): its own list is appended. */
  inherits?: ScopeId;
}
```

### 2.3 Registry (single source of truth)

`assistant/scopes/` (new directory, ~150 lines of code + definitions):

```
scopes/types.ts            — the types above
scopes/index.ts            — SCOPES: readonly ScopeDefinition[] (imports the defs files), scopeForRoute(route), scopeById(id), allScopes()
scopes/defs/<pack>.ts      — the definitions of one pack's scopes (one file per work package, see §7)
scopes/describe.ts         — pure: capabilitiesAnswer(scope, settings, language) → markdown; scopeInstruction(scope) → text for the model; toolsOfScope(scope)
scopes/enabled.ts          — which capabilities are on now (Settings switches, missing book/credential)
```

`scopeForRoute(route)` is the **only** function that maps routes to scopes; `pageIdForRoute` (`registry.ts:79-84`) becomes `scopeForRoute(route)?.pack ?? null` and `ROUTE_PAGES` is deleted (no second map). Texts live in `i18n/locales/copilotScopes.core.{en,it}.ts` (shared strings) and `copilotScopes.<group>.{en,it}.ts` (one file per work package), assembled by `i18n/copilotScopes.ts` and loaded with the Copilot panel (as `i18n/pageCopilot` is today).

### 2.4 Completeness test (`test/copilotScopes.test.mjs`, node, no browser)

MUST fail the build when:

1. a route kind of `AppRouteContext` (parsed from the type by a generated list, or an explicit `ROUTE_KINDS` const exported from `context.ts` and asserted `satisfies Record<AppRouteContext["kind"], true>`) has no scope, or a scope claims a kind twice with the same `match`;
2. every kind of the router's pages (`router.tsx` path → `parseAppRoute`) resolves to a scope: the test feeds a representative URL for each `path:` of `router.tsx` (the list is derived by reading `router.tsx`, as `test/routePreload.test.mjs` does for `appPages`) and checks `scopeForRoute(parseAppRoute(url))` is defined;
3. a scope has no `title`, `summary`, or ≥1 capability (generic scopes have ≥1 `explain`);
4. any `TextKey` of any scope is missing in `en` **or** `it`, or the IT text equals the EN text for a non-proper-noun string longer than 3 words (catches copy-paste);
5. a tool id named by a capability does not exist (pack tool in `loadPageCapability(pack).tools`, catalogue in `BUILTIN_TOOLS`, environment in `ENVIRONMENT_TOOLS`);
6. a **pack tool is not named by any capability of any scope that uses the pack** («every tool is documented»);
7. a `propose`/`run` capability names a tool whose descriptor is not `mutatesData`/`requiresLlm` consistent (catalogue/Env), or a pack tool whose `PageTool` is not tagged `writes` (see §2.6);
8. `mode: "brainstorm"` scopes have `catalogue` as an explicit list that contains no tool of area `chapter`, `paragraph`, `git`, `export`, `audio` (the isolation guarantee of G6 is kept);
9. starters: 3–5 per scope, each prompt non-empty in both languages;
10. a user-visible text of a capability is ≥ 12 characters and ends without a trailing period mismatch (lint-level only; optional).

### 2.5 How the turn uses the scope

`service.ts` (`runAssistantPrompt`) keeps its order; the scope enters in three places:

1. **Before the model**: `isCapabilityQuestion(prompt)` is replaced by `isScopeHelpQuestion(prompt)` (§4.1) → `capabilitiesAnswer(scope, …)`; no model, no spend.
2. **In the instruction**: `copilotLoop.instructionFor` gets `scopeInstruction(scope)` — the scope title, summary and its capability list in the model's words (so «can you create a squad?» is answered truthfully) — and the tool lists are built from `toolsOfScope(scope)` = pack tools first, then (a) other packs' tools if `catalogue === "all"`, (b) the environment tools allowed, (c) the catalogue tools allowed. Today's `pageInstruction` text («Work on this page first… Everything else you can do stays available.») is produced from the scope; for `catalogue` lists it says «Only these tools exist here».
3. **In the mode switch** (`mode === "brainstorm"`): the panel and the runner are the unified Brainstorm mode (§5).

A scope never *removes* a safety rule: `secretPolicy.ts`, `mutationIntent.ts`, `toolPolicy.ts`, the Settings switches and the confirmation flow apply to every tool whatever the scope says. Scope narrows; it never widens past the Settings switches.

### 2.6 Tools of a page: execution and writes (decision)

**Reuse and extend; do not build a second executor.**

- Page tools stay `PageTool = ScopedTool<never, PageEnv>` (`pages/types.ts:29`), registered in the pack's `tools`, run by `runScopedTool` (arguments checked by their **zod schema**; refusal in code for unknown tools or bad args).
- A pack tool **MUST** be one of: `read` (returns `toolData`), or `propose` (returns `kind:"proposal"` built with `pageProposal(...)` — the existing `apply-file-updates` action + `PageChangesReview` — or, for actions that are not file edits (starting a run, spending credits), the existing **environment card** `confirm-environment-action`). Nothing else may write. A tool that «does» without the author's click does not exist in this design.
- Add `writes?: true` and `needs?: "ai"` flags to `ScopedTool` (additive; `scopedTools.ts:13-22`) so the completeness test, the info popover (kind badge) and the Settings page can show what a tool is without running it. `read` tools have neither.
- **Writes go through the same functions as the page** so validation, ownership and conflict rules are identical:

| Domain | Pack computes with | Applied by | Rules inherited |
|---|---|---|---|
| Squads | engine `normalizeSquad`, `validateSquad(squad, roster)` (`packages/engine/src/squads/validate.ts:75`), `serializeSquad`, `duplicateSquad`, `squadChanges`/`squadDeleteChanges`/`squadDefaultsChanges` for **paths and contents only** (their `expectedHash` is dropped: `pageProposal` takes the git SHA read with `readPageFiles`) | `apply-file-updates` | built-ins never written or deleted; id `sq-<8hex>` via `newSquadId`; deleting a default resets the family default to the built-in (as `SquadsPage.tsx:171-176`); `SquadProblem` severity `error` blocks the proposal |
| Director / profiles | `renderDirectorFile`, `parseDirector` (`narrarium/director.ts`); profile selection = an edit of `book.md` front-matter `director_profile` (the same keys as `setBookProfileSelection`, **as a proposed file update, not as an immediate commit**) | `apply-file-updates` | the page's validation (`profile.warnings`) refuses to propose over a broken file (`pages/director.ts:74`) |
| Team families, ghostwriters, readers, evaluation style, canon | existing `teamChanges.ts`, `readerChanges.ts`, `ghostwriters.ts`, `canon.ts` | `apply-file-updates` | unchanged |
| Synopsis / Bible / decisions | engine `composeOutlineEdits`, `outlineProposal.ts`, `decisionCapture.ts` | `apply-file-updates` with outline/bible whole-proposal rules (`actionValidation.ts:81-112`) | `changeOfWritten`, autopilot outcome per chapter shown, intact vs author entries |
| Chapters / paragraphs / scripts / drafts | the **existing handlers** (`handlerCatalog`: `create-chapter`, `create-paragraph`, `rewrite-paragraph`, `write-resume`, …) and Env tools | their existing actions | frozen chapters: `readFrozenProposal` (`frozen/proposal.ts:88`) MUST run for any pack proposal that touches `chapters/**` (pack helper `withFrozenNotice(env, updates)` added to `pages/proposal.ts`); `approved/frozen` never written silently |
| Runs, versions, consolidation, instructions | the 15 Env tools | environment cards | unchanged |

- **Deletions**: `content: null` is accepted only for files matched by `OUTLINE_FILE | PERSONA_FILE | WILDCARD_FILE | TEAM_FILE` (`sessionSchema.ts:78`, `actionValidation.ts:81-112`). Squads and director profiles need their path regexes added to both places (`SQUAD_FILE = ^editorial/squads/sq-[0-9a-f]{8}\.yml$`, `DIRECTOR_PROFILE_FILE`); nothing else.
- **Confirmation policy** (a field of each tool in the registry docs, enforced by construction): `read` → none; `propose` → the author applies in the review (default) ; `run` → the environment card shows cost estimate (`moneyEstimate`) and the author confirms; **destructive** (`remove`, delete) → only inside a proposal batch, shown as a `removed` row, never a separate tool; `deleteFile` immediate paths (`AssistantPanel.tsx:2797`) stay the catalogue's `confirm-delete`.
- **Settings gate**: scope write tools ride the existing switch `edit-page` («Change This Page»); `run` tools ride the Env switches. **No new Settings switch is added in the MVP** (every new switch is a settings-page change; if the author wants finer control later, one switch per pack id can be derived from the registry).
- **Canon discipline** (AGENTS.md): prose and descriptions a tool writes use canon names as plain text, never markdown links (the pack prompt says so; the `unescapePromptData*` helpers already used by packs are applied); **no secret body** is read or written unless the existing `secretPolicy.ts` allows it for the route (`secretAccessMapForRoute`); packs read the book only through `readPageFiles`/`environment/book.ts`, which already apply it; the `secrets` scope never reveals a secret before `known_from`/`reveal_in`.
- **Autopilot files**: `autopilot/state.json`, `activity.json`, `plan.md` are **read only** for the Copilot (AGENTS.md). The `autopilot` scope's only write is a `PilotEdit` through the page's own runtime function (see §3.14).

---

## 3. Page-by-page capabilities

Legend. **MVP** = in the first release of the feature; **L** = later. `R` read-only, `P` propose (reviewed), `RUN` spends credits after confirm, `N` navigate. Texts: EN / IT. Every capability below is `Capability.text`; the EN/IT strings are the contract (wording may be polished, the meaning and the language pair stay).

Common to every scope with a book (not repeated below): the catalogue's search, navigation, summaries and answers (`catalogue: "all"`), subject to Settings.

### 3.1 Squads (`squads`, pack `squads`, new — **MVP**)

Pack file `assistant/pages/squads.ts`. State: every squad (id, name, family, default flag, built-in flag, the round in one line from `describeRound`, problems) and the roster counts; page view `{squad, family}` (the page must publish `data-copilot-page="squads"`).

| Capability | Tools | Kind |
|---|---|---|
| EN: Create a squad for design, scripting or writing — from scratch or from a built-in. IT: Creare una squadra per ideazione, scrittura dello script o prosa, da zero o partendo da una predefinita. | `propose_squad_changes` (`create`) | P |
| EN: Duplicate, rename and edit a squad: who sits in it (readers, auditors, Provocateurs, Guardians, ghostwriter), the rounds and the score targets. IT: Duplicare, rinominare e modificare una squadra: chi ne fa parte (lettori, revisori, Provocatori, Guardiani, ghostwriter), i round e i punteggi da raggiungere. | `propose_squad_changes` (`duplicate`, `update`) | P |
| EN: Choose which squad is the default of each family. IT: Scegliere quale squadra è quella predefinita di ogni famiglia. | `propose_squad_changes` (`setDefault`) | P |
| EN: Delete my own squads (the built-in ones stay). IT: Eliminare le mie squadre (quelle predefinite restano). | `propose_squad_changes` (`remove`) | P |
| EN: Explain a squad's round in plain words and estimate what it costs. IT: Spiegare a parole il round di una squadra e stimare quanto costa. | `describe_squad_round` | R |
| EN: Tell me who is available for a squad (my readers, auditors, Provocateurs…). IT: Dirmi chi è disponibile per una squadra (i miei lettori, revisori, Provocatori…). | `read_squads` | R |

Tools:

```ts
read_squads            args { squad?: string /* id or name */ }                       -> data
describe_squad_round   args { squad: string, stage?: "create"|"validate", units?: int 1..200 }
                       -> data; runs engine describeRound(resolveSquadLineup(squad, stage, roster), roster, { family, units, language }) ; no AI
propose_squad_changes  args {
  summary?: string,
  create?:    Array<{ name: string(<=80), family: "design"|"scripting"|"writing", from?: string /* squad id or name to copy */, description?: string(<=400), set?: SquadSet }>,
  duplicate?: Array<{ squad: string, name?: string }>,
  update?:    Array<{ squad: string, set: SquadSet }>,
  setDefault?: Array<{ family: Family, squad: string }>,
  remove?:    string[]
}
SquadSet = { name?, description?, create?: LineupSet, validate?: LineupSet, objective? }   // same keys as Squad/SquadLineup (engine types.ts:20-79); readers by slug or {mode:"auto",count}, providers by id or name
```

Rules: resolve every reference against the roster (unknown voice → problem row, nothing proposed for that squad); `validateSquad` errors block, warnings are shown; built-ins cannot be updated or removed (a `kept` row, as `PageChangeRow.kept`); writes go to `editorial/squads/<id>.yml` and, for defaults, `editorial/squads/_defaults.yml`. One proposal per turn. Page view hint: when `squad` is selected on the page, «this squad» means it.

### 3.2 Director (`director`, pack `director` — extend, **MVP**)

Existing: `read_director`, `propose_director_changes` (fields of the default profile). Add (same file, `pages/director.ts`):

| Capability | Tools | Kind |
|---|---|---|
| EN: Change the director's persona, strictness, approval score, priorities, taste, red lines and reader weights. IT: Cambiare persona, severità, punteggio di approvazione, priorità, gusti, linee rosse e pesi dei lettori del direttore. | `propose_director_changes` | P |
| EN: Create a new director profile, or duplicate one, and choose which one the book uses. IT: Creare un nuovo profilo di direttore, o duplicarne uno, e scegliere quale usa il libro. | `propose_director_profile` | P |
| EN: Delete a director profile of mine (the default stays). IT: Eliminare un mio profilo di direttore (quello predefinito resta). | `propose_director_profile` (`remove`) | P |
| EN: Show how each director would judge differently. IT: Mostrare come giudicherebbero in modo diverso i vari direttori. | `read_director` (`profile?`) | R |

```ts
read_director   args { profile?: string }   // default: the selected one (extends today's {})
propose_director_profile args { summary?, create?: Array<{ name, from?: profileId, set?: DirectorSet }>, select?: profileId, remove?: profileId[] }
```
Files: `director.md` (default) or the profile path from `structure.directorProfiles`; selection = `book.md` front-matter `director_profile`. `directorMayApprove`-like consent fields are not director fields; autonomy `full` is shown with a warning row («the director may decide alone») — it is the author's explicit field and is proposed only when the author's request says so (mutation-intent check on the prompt).

### 3.3 Brainstormer profile (`brainstormer`, pack `brainstormer`, new — **MVP**)

This is the **profile page of a team member** (`BrainstormerPage.tsx`), not the brainstorm chat (§5). Tools: `read_brainstormer` (`profile?`), `propose_brainstormer_changes` (fields the page edits: name, priorities, avoid, boldness, … read from `narrarium/brainstormer.ts` `renderBrainstormerFile`) and profile create/select like the director (`book.md brainstormer_profile`). Capabilities: change how bold or conservative the Brainstormer is / its priorities and what it avoids; create or choose a profile; explain what the Brainstormer does in squads and in brainstorm. Rules identical to Director.

### 3.4 Ghostwriters, Provocateurs, Guardians, Simulated readers, Evaluation style, Assets (existing packs — **MVP: only add scope definitions**)

No new tools: `ghostwriters.ts` (create/edit/select), `team.ts` (batch), `readers.ts`/`readerChanges.ts`, `evaluationStyle.ts`, `assets.ts`. Work = write the `ScopeDefinition` (capabilities as plain words matching the tools, 3–5 starters) and the completeness test coverage. Provocateurs/Guardians keep `ask-provocateurs` / `ask-guardians` (catalogue, `RUN`) listed as capabilities on **chapter**/**paragraph**/**planning** scopes too.

### 3.5 Researchers and Auditors (`researchers`, `auditors`, packs new — **MVP**)

Both are teams of profiles of the book (see `ResearchersPage.tsx`, `AuditorsPage.tsx`, `docs/researchers.md`, `docs/auditors.md`). Tools `read_researchers`/`propose_researcher_changes`, `read_auditors`/`propose_auditor_changes`, as the team pack (batch: create/edit/on-off/remove; engine profile parse/serialize used by the page). Capabilities: create a researcher (domain, sources, how deep), turn auditors on/off per kind of check, edit a profile, explain who is in the squads. Implementers MUST reuse the page's own save function module (the same `narrarium/*` or `team/*` helper), not re-implement serialization. If a page has no shared serializer (it writes inline), WP5 extracts one into `narrarium/` and uses it from both (smallest possible refactor, covered by the page's existing tests).

### 3.6 Team hub (`team`, no pack — **MVP**, read-only)

`book-team` (`TeamHubPage.tsx`): explain the team (director, brainstormer, ghostwriters, Provocateurs, Guardians, researchers, auditors, readers, squads) and what each does; `navigate` to each page; read counts via a `read_team_overview` tool (data only). No writes: changes are made on the family's page (the Copilot says which).

### 3.7 Canon entities: characters, locations, factions, items (`canon-entity`, pack `canon` — **MVP: add creation**)

Existing `read_canon_entry`, `propose_canon_entry_changes` (open or named entry). Add `propose_canon_entries` (new entries as a reviewed batch: name, section, frontmatter facts, description; uses the page's `renderEntryFile`/`canon.ts` creators so slug rules and frontmatter match; creates `characters/<slug>.md` etc.). Also rename aliases, link to timeline/faction. Rules: names as plain text; **never** create a secret here (secrets have their own scope). Capabilities: describe/enrich the open entry; create a new character/location/faction/item (from a short brief or a research file: `create-from-research`); fix facts and aliases; check consistency against the chapters (`search-book` + answer); read another entry.

### 3.8 Secrets (`secrets`, pack `secrets`, new — **L**, read + propose, strictly gated)

Route: canon page with `section==="secrets"`. Read uses `secretPolicy.ts` (`canDiscloseSecretBody`, `secretAccessMapForRoute`): on the author's own secret page the Copilot reads the open secret (the author is the owner; `author` access), never shows another secret's body, and when proposing a `known_from`/`reveal_in` threshold **runs a check** that no chapter before the threshold mentions it (`search-book`). MVP: the scope exists with explain + `get-secret` + navigation; write tools are L because they need a design pass with the secret policy owner (the author).

### 3.9 Timeline (`timeline`, pack `timeline`, new — **L**)

Route: canon `section==="timeline"`. L: read events, propose new events/anchors with dates consistent with `plot.md`. MVP: scope with explain + `get-timeline-event` + `create-entity`.

### 3.10 Chapter (`chapter`, pack `chapter`, new — **MVP**; covers chapter, chapter-workspace, chapter-audit, chapter-reader-evaluations)

Pack `assistant/pages/chapter.ts`. State: chapter title/number/summary/ghostwriter/status (draft, approved, frozen, consolidated), its paragraph list with word counts, its Synopsis entry, resume/evaluation presence, pending proposals, instructions that apply (`effectiveInstructions`, `environment/book.ts`).

| Capability | Tools | Kind |
|---|---|---|
| EN: Write this chapter, or a new one, from its Synopsis entry. IT: Scrivere questo capitolo, o uno nuovo, a partire dalla sua voce di Sinossi. | `generate-prose-proposal`, `create-chapter` | RUN |
| EN: Add, split or reorder the scenes (paragraphs) of this chapter. IT: Aggiungere, dividere o riordinare le scene (paragrafi) di questo capitolo. | `create-paragraph`, `propose_chapter_changes` (`paragraphs.order`) | P |
| EN: Change the chapter's title, summary or ghostwriter. IT: Cambiare titolo, riassunto o ghostwriter del capitolo. | `propose_chapter_changes` | P |
| EN: Write its resume and its evaluation; ask the readers, Provocateurs or Guardians. IT: Scrivere il riassunto e la valutazione; chiedere ai lettori, ai Provocatori o ai Guardiani. | `write-resume`, `write-evaluation`, `evaluate-with-readers`, `ask-provocateurs`, `ask-guardians` | RUN |
| EN: Tell me where it stands (consolidated? stale? what is waiting). IT: Dirmi a che punto è (consolidato? da rivedere? cosa aspetta). | `unit-status`, `read_chapter` | R |
| EN: Audit it. IT: Fare un audit del capitolo. | `run-audit`, `open-audit` | RUN |

Tools: `read_chapter {chapter?}` (R), `propose_chapter_changes {chapter?, set?: {title?, summary?, ghostwriter?}, paragraphs?: {order?: number[]}}` (P, **MUST** run `withFrozenNotice`; refuses a frozen chapter unless the author's frozen-edits mode allows it, same as `service.ts` multi-file). Writing prose itself stays the existing handlers/Env tools (they own style, ghostwriter selection, review, frozen rules).

### 3.11 Paragraph (`paragraph`, shares pack `chapter`; covers paragraph, paragraph-workspace, paragraph-audit, paragraph-reader-evaluations — **MVP**)

Capabilities (helper «in paragraphs»): rewrite or polish the paragraph (or the selected text, `selectionMenu.tsx`) keeping facts; continue it; change tone/POV; write a script for it; compare with the draft; evaluate with readers; delete it (confirm); split it (opens the split page). Tools: `rewrite-current-paragraph`, `create-script`, `create-draft`, `evaluate-with-readers`, `delete-current-paragraph` (default OFF today; stays so), `navigate-app` (split). New pack tool: `read_paragraph_context {paragraph?}` (R) giving the previous and next scene summaries (so polishing keeps continuity) — never later chapters' secrets (secretPolicy by route position).

### 3.12 Scripting and Writing (`scripting`, `writing`, pack `environments` → thin, **MVP**)

Hubs and chapter pages of the two environments (`environments.md`). The tools are the Env tools already; the new part is the **scope**: state of the units (from `unit-status`) in the page state, starters (`«Write the scripts of chapters 3–5»`, `«Consolidate what is approved»`), and a capabilities list: consolidate/reopen, persistent instructions, scoped runs, script/prose proposals, compare/merge/regenerate, ask readers/director. Writes: Env cards only.

### 3.13 Planning (`planning-synopsis`, `planning-bible`, `planning-studio`, `planning-network`, `planning-memory`; mode **brainstorm**; **MVP** — see §5)

Pack `planning` = the brainstorm tools (move `brainstorm/tools.ts` registration into a pack `assistant/pages/planning.ts`; same implementations, same ids, same zod). Catalogue allowlist = Design Env tools (`unit-status, consolidate-units, reopen-units, set-instruction, decide-proposal, start-editorial-run (design/brainstorm presets), compare-versions, merge-versions, regenerate-with-prompt, ask-readers, ask-director, query-network, query-memory`) + read-only catalogue (`search-book, get-*, summarize-context, review-context, answer-from-context, ask-provocateurs, ask-guardians, deep-research, navigate-app`). **Not** in the allowlist: `create-chapter, create-paragraph, rewrite-current-paragraph, write-resume, create-script, create-draft, multi-file-edit, git*`.

Per-view starters/capabilities (Studio = everything one can do there, in words): *Synopsis*: propose entries, move/merge, import a pasted synopsis, check coherence. *Bible*: propose/capture decisions, themes, world rules, threads. *Studio*: see state per chapter, start a Design run (brainstorm / chapter-design) with a squad, compare and choose proposals, consolidate/reopen, persistent instructions, ask readers/director to choose, history. *Network*: read threads/setups/payoffs, who knows what. *Memory*: read what was decided and why (read-only; the memory is machine-kept).

### 3.14 Autopilot — the pilot (`autopilot`, pack `autopilot`, new — **read MVP; steer L**) and Autopilot settings (existing, read-only)

- **MVP**: `read_pilot` (plan, stages, resolved squads, progress, estimate via `estimatePilot`, asks that wait), `explain_pilot_next` (what the primary button does, from `pilotNext`). Read `state.json` only through the same loader the page uses.
- **L — steer**: `propose_pilot_edit` takes the engine's `PilotEdit` (`pilot-types.ts:69-77`: stages on/off + squad, `stopAfter`, `validate`, `confirmEach`, `chapters`, `budget`) and shows it as an environment-style confirm card whose confirm calls `runtime.updatePilot(bookId, edit)` (`autopilot/runtime.ts:1144`), i.e. **`applyPilotEdit` with all its refusals** (`stage-done`, `stage-running`, `unknown-squad`, `wrong-family`, **`consent`**). Hard rules: the tool schema **has no `directorMayApprove`** (author only, `pilot-types.ts:68`); the Copilot never starts, resumes, stops or accepts an ask of the autopilot, never edits `autopilot/*` files; consent and confirm-each are shown, never changed silently.
- **Autopilot settings**: stays read-only by design (`pages/autopilotSettings.ts:8-14`): it says what to change and in which tab.

### 3.15 Settings, AI integrations, AI router, Costs, GitHub/Drive sync, account (`settings`, `costs`, `app`, `autopilot-hub`; no pack until L — **MVP: explain/read only**)

Decision: **read and explain only, no writes, in this first release.** Reasons: these pages hold credentials and spending limits; the AI router/budget rows are the author's money and keys; an AI that edits them is a prompt-injection target. The Copilot may: explain each tab; read non-secret state (which tasks have a route, budget status via `costs/budgetOutlook.ts`, repository/sync state: branch, last sync, conflicts); explain a cost line; **navigate** to the tab (a `navigate` action). It MUST NOT read or print tokens, keys, `accessToken`, `integration.apiKey`, OAuth data (a test greps the pack state strings for the secret fields). L (separate author decision): propose non-secret router changes (route a task to a model), raise a routing limit (already exists: `raise-routing-limit` action, `routingLimitRaise.ts`).

### 3.16 Research (`research`, pack `research` — **MVP light**)

`research`, `research-detail`: read research files (`research/**`), run `deep-research` (RUN, existing handler and router routes), `create-from-research` (existing confirm), propose to attach a research file to an entry. Wikipedia snapshot rule of AGENTS.md: factual requests save a snapshot in `research/wikipedia/` — enforced by the existing handler; the scope tells it.

### 3.17 Bible overview, book overview, saga, memory, export, reader, book settings, annotations, audit (`overview`, `saga`, `memory`, `export`, `reader`, `book-settings`, `annotations`, `audit` — **MVP: explain + generic + navigate**)

- `overview` (`book`, `book-dashboard`): state of the book (chapters written/approved, what waits: `needsYou`, `environment/needsYou.ts`), starters («what should I do next?» answered from `pilotNext` + `needsYou`).
- `memory`: read-only (`query-memory`); never edits `memory/book.md` (AGENTS.md).
- `book-settings`, `export`, `reader`, `saga`: explain + navigate; `book-settings` L for propose (title, language, defaults) through `multi-file-edit`-style review.
- `annotations`: `create-note` (existing). `audit`: `run-audit`, `update-audit`, `open-audit`, `set-audit-finding-status` (existing, confirm).
- **Needs you** (`NeedsYou.tsx`, a sidebar widget, not a route): the `overview` scope reads `needsYou()` and offers to open each item (navigate). It is not a scope of its own.

---

## 4. «What can I do with you?» and the info button

### 4.1 Deterministic answer (no model)

`isScopeHelpQuestion(prompt)` (replaces `isCapabilityQuestion`, `orchestrator.ts:30`): matches, case-insensitive, EN+IT, with punctuation tolerant: `what can I do (with you|here)`, `what can you do( here)?`, `how can you help`, `what are you for`, `help`, `/help`, `cosa posso fare (con te|qui)`, `cosa puoi fare( qui)?`, `cosa sai fare`, `come mi puoi aiutare`, `che strumenti hai`, `a cosa servi`, `aiuto`, `come funzioni`. A question that **contains** these but is longer than 12 words and names a specific action («can you create a squad with three readers?») is **not** a help question (the model answers, informed by `scopeInstruction`).

`capabilitiesAnswer(scope, ctx)` returns the chat message (markdown, EN or IT by the prompt language, as `promptReadsItalian`):

```
**Copilot · Squads** — what I can do on this page
<summary sentence>

- 🔎 Reads — <capability text> (turned off in Settings → Tools for Copilot)   ← only when disabled
- ✏️ Proposes — …        (you review and apply; nothing changes before)
- ▶️ Runs — …            (spends AI credits after you confirm)
- ↗ Opens — …
Try: «<example 1>» · «<example 2>»          ← each is a button that fills the composer
Everywhere in this book I can also: search, navigate, answer from your chapters, … (N tools) — Settings
```

Each capability's line is the i18n text of the scope; a disabled capability (all its tools off in Settings: `isCopilotToolIdEnabled`) is shown struck through with «off in Settings»; a capability missing a prerequisite (no book, no model for `RUN`) shows the reason (`evaluateToolContract`). **Zero model calls, zero cost, works offline.** The message is a normal assistant message in the chat (saved with the chat). The old catalogue list becomes the last paragraph («Everywhere…») behind a «Show all tools» disclosure.

### 4.2 The ⓘ button

Component `components/assistant/scope/ScopeInfo.tsx` (new), placed in the panel header (`AssistantPanel.tsx:3441-3460`) **left of** the voice button.

- Element: `<Button variant="ghost" size="icon">` with the lucide `Info` icon; **accessible name** `aria-label` = `t("copilotScopes.info.label", { page })` → EN «What the Copilot can do on {{page}}» / IT «Cosa può fare il Copilot in {{page}}»; `aria-haspopup="dialog"`, `aria-expanded`, `aria-controls`.
- Size: `h-11 w-11 sm:h-8 sm:w-8` (≥44px touch on mobile, per the repo rule; the other header buttons of the panel are `h-8 w-8` today and are raised to the same rule in the same WP).
- Opens a **Popover** on desktop (the app's `components/ui/popover`, as `context/ContextRing.tsx`) and a **bottom sheet** (the app's `Sheet`) on `max-sm`; both inside the panel's dialog, so Escape closes the info first (`hasOpenFloatingLayer()` already guards the panel's Escape, `AssistantPanel.tsx:3760`); focus moves to the popover heading, returns to the button on close; Tab cycles inside; no animation when `prefers-reduced-motion: reduce` (use the `motion-safe:` variants only); ≥ 12px text (`text-xs` minimum); raised surface with the project's border-layer (`border border-layer shadow-md bg-popover`).
- Content, top to bottom: **title** «{{page}}» + mode badge («Brainstorm» in brainstorm scopes); the **summary**; the **capabilities** as a `<ul>` of rows `[kind badge] text` (badge text, not colour alone: «Reads / Proposes / Runs / Opens» → «Legge / Propone / Esegue / Apre»); a **«Try»** list — each example is a `<button>` that fills the composer and closes the popover (never sends); **«It reads»** line (the scope's `context` texts); a footer link «Tools for Copilot (Settings)» and «Show all tools». A capability that is off is announced in text («off in Settings»).
- The same data renders the deterministic answer (4.1): one renderer, two skins (`scopes/describe.ts` returns a structured `ScopeHelp`, the popover and the chat message map it).
- The empty chat (no messages) shows the scope's **title, summary and its 3–5 starters** (like `BrainstormEmpty` does today) and a «What can I do here?» button that posts the deterministic answer. Starters replace the hard-coded quick-action lists of `AssistantPanel.tsx:3123-3180` where a scope defines them (those quick actions stay for chapter/paragraph; they become the `chapter`/`paragraph` starters, so there is one list).

### 4.3 Working-on line

The line «Working on: <page>» (`pageCopilot.workingOn`, `AssistantPanel.tsx:3578`) is shown for **every** scope (generic too: «Working on: Settings»), from `scope.title`. The header sub-label stays the context label (book · page).

---

## 5. Unifying the Brainstormer into the Copilot

### 5.1 Decision

**One object, the Copilot. Brainstorming is a mode of a scope, not a second object.** It already is one panel; the work is to remove the second *entry* and the second *toolbox*, and to make the mode follow the page.

- **Modes and names.** Scope mode `copilot` → panel title **«Copilot»**. Scope mode `brainstorm` (the five Planning scopes) → panel title **«Copilot · Brainstorm»** (EN and IT, same: it is a proper compound; IT sub-label «Il Copilot potenziato per il grande disegno del libro», already in `brainstorm.it.ts`), the existing ghost+spark mark (`BrainstormMark`) and `brainstorm-accent` colours, `data-assistant-mode="brainstorming"` (kept: the e2e and CSS use it). The dialog's `DialogTitle` follows.
- **One launcher.** The floating pill is always «Copilot»; on a Planning page its label and mark become «Copilot · Brainstorm» (the scope's title) — the **separate Brainstorming pill and the page header button are removed**. The mode is derived from the route (`scopeForRoute(route).mode`), not stored by the page: `useBrainstormLauncher` and `OutlinePage.tsx:507-510,556` go away; `store.brainstorming` becomes a *derived* selector (`useBrainstormMode()` = scope mode of the current route) plus the book id. Leaving Planning returns to «Copilot» automatically (today: `stopBrainstorming` on page leave, `BrainstormLauncher.tsx`).
- **Plain Copilot inside Planning?** Yes, one click: in brainstorm scopes the header has a **mode toggle** (segmented control, 2 buttons «Brainstorm | Copilot», `role="radiogroup"`, ≥44px on mobile) — the Copilot mode there uses the Planning scope as the Copilot scope (state, Env tools, `edit-outline`) and today's catalogue (`catalogue:"all"`). It replaces today's «Back to Copilot» (`BrainstormBack`). Default: Brainstorm. The choice is per chat (`session.mode`).
- **What is merged**: the panel and its header, the launcher, the empty state/starters (`ScopeEmpty`), the scope info/help, the chat persistence (same `AssistantSession`), the instruction builder (`scopeInstruction`), the pack mechanism (the 11 brainstorm tools become pack `planning` with the same ids and zod schemas, listed first by the same `instructionFor`), the proposal card for file updates (`BrainstormProposal` stays as the skin used when `review` is an outline/bible diff — a *render variant* of the one proposal component, chosen by `isOutlineProposal`/`isBibleProposal`, not by a global flag).
- **What stays distinct** (on purpose): (a) the **Brainstormer profile** — a team member (page `book-brainstormer`, `narrarium/brainstormer.ts`, a stage voice of squads and of the autopilot): its profile text is injected into the system prompt **only in brainstorm mode** (as `runner.ts:102`); the page and the profile are untouched; (b) the **isolation allowlist** (G6): the brainstorm scopes keep «no prose, no chapter edits, no git»; (c) the **router task** `brainstorming` (its own row in the AI router; falls back to `copilot`): mode decides the task, so costs/debug labels stay as they are; (d) the **transport**: `json` for brainstorm mode in the MVP (the e2e `brainstorming.spec.ts` and the «any model» guarantee rely on it); `function` for copilot mode. Merging the transports (one `copilot_turn` with a `json` fallback for models without tool calls) is **follow-up**, after the author has used the unified panel; it is deliberately not in the first release because it changes answer quality and the e2e provider.
- **Execution**: `service.ts` already branches `session.mode === "brainstorming"` → `askBrainstorming` (`AssistantPanel.tsx:1848,2019`). Keep one entry `askScoped(prompt, session, scope)` that picks the runner by `scope.mode` + the toggle; the brainstorm runner is called with `toolsOfScope(scope)` (the planning pack + allowlist), so Studio actions (Env tools) are reachable **inside** Brainstorm (answers G6). Env tools return `kind:"answer"` messages (cards) which the runner must render (it currently only handles `data`/`proposal`/`refused`): the runner gains the `answer` outcome handling already in `copilotLoop.ts:140-146`.

### 5.2 Existing brainstorm chats

No migration. Stored sessions keep `mode:"brainstorming"` + `bookId` (`sessionSchema.ts:382-385`, unchanged), so they open as «Copilot · Brainstorm» chats of their book, in the History tab of Planning, exactly as now; a chat saved before this change and opened from History elsewhere switches the panel to its mode only on Planning (outside Planning the History tab lists the Copilot's chats, as today, `AssistantPanel.tsx:3411`; a «Brainstorm chats» filter chip of the History tab lists the brainstorm ones of the current book from any page and opens them on the Planning page — **follow-up**). The author loses nothing; nothing is rewritten. Chats in `chatCloud`/`chatArchive` are untouched.

### 5.3 Labels (EN / IT)

| Key | EN | IT |
|---|---|---|
| `copilotScopes.mode.copilot` | Copilot | Copilot |
| `copilotScopes.mode.brainstorm` | Copilot · Brainstorm | Copilot · Brainstorm |
| `copilotScopes.mode.tagline.brainstorm` | The Copilot, powered up for the big design of the book | Il Copilot potenziato per il grande disegno del libro |
| `copilotScopes.mode.toggle.label` | Mode of the Copilot | Modalità del Copilot |
| `copilotScopes.mode.toggle.brainstorm` / `.copilot` | Brainstorm / Copilot | Brainstorm / Copilot |
| Launcher | Copilot · Brainstorm | Copilot · Brainstorm |

Icons: `Ghost` (Copilot), `BrainstormMark` (brainstorm). `brainstorm.*` texts are kept where they are still used (`empty`, `capture`, `starters`), moved under the scopes namespace only if touched.

---

## 6. Engine / server, tests, texts, a11y, docs, patch notes

### 6.1 Engine and server impact

- **None for the MVP.** The Copilot is browser-side only: `AssistantPanel`/`service.ts`/`copilotLoop.ts` run in the site; no scope tool runs on `narrarium-server`; no scope data is synced to the server (chats go to `chatCloud` as today). `packages/engine` is **read** (`validateSquad`, `describeRound`, `applyPilotEdit`, `composeOutlineEdits`, parsers) and **not changed** — the engine/server versions stay 0.2.2.
- Possible engine addition (only if WP4 finds the squad `set` merge logic duplicated in the page): a pure `applySquadSet(squad, set, roster)` helper in `packages/engine/src/squads/` used by both the page's editor and the pack. If added, the usual engine release rules apply (version bump of the engine and the reader pin check, `npm run template:generate -w narrarium-site` if a new-book scaffold changes — it does not).
- AI calls: no new path. Scope tools that need a model use `completeTextRouted`/`structuredCall` with an **existing** router task (`copilot`, `brainstorming`, `director`, …). A tool that would need a task that does not exist asks the author for a decision; it does not invent one.

### 6.2 Tests (no local full runs; GitHub verifies — AGENTS.md)

Never weaken or delete an existing test; update the ones that assert old strings only when the string is the thing being renamed (the brainstorm launcher test `brainstormMode.test.mjs`, `brainstormAccent.test.mjs`, `brainstormTexts.test.mjs`, e2e `brainstorming.spec.ts`).

| Level | Test | Covers |
|---|---|---|
| unit (`test/*.test.mjs`) | `copilotScopes.test.mjs` | all of §2.4 |
| unit | `copilotScopeHelp.test.mjs` | `isScopeHelpQuestion` positive/negative EN+IT; `capabilitiesAnswer` for 3 scopes (no model call: the module imports no router); disabled-capability rendering |
| unit | `copilotScopeInstruction.test.mjs` | `toolsOfScope` order (pack, others, Env, catalogue); brainstorm allowlist has no prose tools |
| unit (per pack, stub AI via `structuredCall` double, as existing pack tests) | `squadsPack.test.mjs`, `directorProfiles.test.mjs`, `brainstormerPack.test.mjs`, `researchersPack.test.mjs`, `auditorsPack.test.mjs`, `chapterPack.test.mjs`, `canonCreate.test.mjs`, `pilotRead.test.mjs` | zod schemas accept/reject; proposal rows; built-in refusal; consent field absent from the pilot schema; frozen notice; no secret in state; deletion whitelist |
| unit | `sessionSchema`/`actionValidation` tests extended | squad/director-profile deletion accepted, any other `content:null` still refused |
| component (vitest browser, `test-browser/`) | `scopeInfo.test.tsx` | button name EN/IT, `aria-expanded`, Escape closes info before the panel, focus return, 44px class on mobile viewport, popover lists the scope's capabilities, a «Try» button fills the composer and does not send |
| component | `assistantModeNaming.test.tsx` | title «Copilot» generally, «Copilot · Brainstorm» on Planning, toggle switches the mode and the chat's `mode`, leaving Planning returns to Copilot |
| e2e (`e2e/copilot-scope.spec.ts`, stub provider as `e2e/brainstorming.spec.ts`) | (1) ask «what can I do with you?» on **Squads**, **Director**, **Planning**: answer lists that page's capabilities, **zero provider calls**; (2) Squads: «create a squad for scripting with 3 readers», review shows the new squad row, apply, the page lists it, default untouched; (3) Director: «create a director called Marta, strict, score 8», review, apply, the profile list has it and `book.md` is unchanged until «use it»; (4) Studio: «start a design run for chapter 2» → the environment card with cost estimate, nothing runs before confirm; (5) Planning: the pill reads «Copilot · Brainstorm», no separate Brainstorming pill, Back/toggle to «Copilot», navigate to Squads → «Copilot»; (6) info button on Squads opens, lists, closes with Escape. |

### 6.3 Texts, a11y, motion, touch

EN+IT for every string (test §2.4 + the existing `*Texts.test.mjs` pattern: add `copilotScopesTexts.test.mjs`). All text ≥ 12px; interactive targets ≥ 44px on mobile (`h-11 … sm:h-8`); `prefers-reduced-motion`: no popover/sheet animation beyond opacity-free instant show; raised surfaces use the project's border-layer; focus-visible rings from the existing button styles; kind of capability never conveyed by colour alone; the deterministic answer and the popover are plain lists (screen-reader friendly); live region `requestStatus` of the panel announces «Help shown» when the answer is posted.

### 6.4 Docs and patch notes

- User docs: add a section «The Copilot on each page» to `docs/guide-3-writing-flow.{en,it}.md` (or a new `docs/copilot.md` registered in the docs index and its two language siblings if the index requires) and update `docs/team.md` (squads/directors/profiles by Copilot). The in-app «what can I do» is the primary documentation; docs describe the concept and link Settings → Tools for Copilot. **This spec stays in `docs-internal/`.**
- Patch notes (`src/content/patch-notes.json`, EN+IT, title+summary+non-empty changes list, user-visible): one entry per release train (see §7): e.g. «The Copilot knows the page», «Squads and directors with the Copilot», «Copilot · Brainstorm: one assistant, in Planning». Each versioned push bumps `package.json` + lockfile (release gate compares tip with parent; the release commit is last).
- Settings → Tools for Copilot page: shows, per tool, which pages use it (derived from the registry) — **L**.

---

## 7. Work breakdown

Rules for all packages: work on `main`, small pushes, rebase first, no local test runs (typecheck of the touched package `tsc --noEmit` is allowed), version bump + bilingual patch note in the release commit, follow the CI runs and fix forward; no legacy/migrations; never weaken tests; EN+IT; a11y; ≥12px text; 44px touch; reduced motion; border-layer on raised surfaces; canon discipline; **no new Settings switches** in the MVP; no second AI path.

File ownership is non-overlapping **per package**; shared files are listed under the one package that may touch them, and later packages only add to their own `defs/` and `i18n` files.

### WP1 — Scope registry, texts, completeness test, deterministic help (foundation) — **risk: medium; first**

- Owns: `assistant/scopes/**` (types, index, describe, enabled, `defs/*.ts` **all pre-created** with their stubs so later WPs only edit their own file), `i18n/copilotScopes.ts`, `i18n/locales/copilotScopes.core.{en,it}.ts` and empty `copilotScopes.<group>.{en,it}.ts` per later WP, `assistant/pages/registry.ts` (`ROUTE_PAGES` → `scopeForRoute`, `pageIdForRoute`), `assistant/pages/types.ts` (add `writes?`, `needs?` to the tool type via `scopedTools.ts`), `assistant/scopedTools.ts` (flags), `assistant/orchestrator.ts` (`isScopeHelpQuestion`, `buildCapabilitiesMessage` → "everywhere" paragraph), `assistant/service.ts` (the two call sites: help branch ~318 and scope instruction ~371-396), `assistant/copilotLoop.ts` (`instructionFor` takes the scope), `assistant/context.ts` (export `ROUTE_KINDS`), tests `copilotScopes*.test.mjs`.
- Content: scope **definitions for all 40 route kinds**: the nine existing packs with full capability lists; every other scope as `generic` (title, summary, `explain` capabilities, starters, `catalogue:"all"`) — so the completeness test is green from day one.
- Acceptance: completeness test green; `what can I do with you` answered on any route with no provider call; `isCapabilityQuestion`'s old phrases still match; no behaviour change in tools; `tsc` clean.
- MVP: all. Follow-up: Settings page «which pages use this tool».

**CONTRACT FROZEN by WP1** (implemented; later work packages code against this, and change a name only by agreement with the lead). Paths under `src/narrarium-site/src/`. Author's answers to §8: all recommendations accepted (toggle Brainstorm | Copilot in Planning, default Brainstorm; Brainstorm may use the Design/Studio tools with confirm card and cost; Settings, router, costs and sync read-only; autopilot read-only first; secrets and timeline read-only first).

Files and exports (one line each):

- `assistant/scopes/types.ts` — `ScopeId`, `ScopeMode`, `TextKey` (a full i18n key), `CapabilityKind` (`explain|read|propose|run|navigate`), `Capability`, `Starter`, `ScopeDefinition` as in §2.2.
- `assistant/scopes/define.ts` — `defineScope(input)` builds a `ScopeDefinition` from its structure and derives every text key: `copilotScopes.scopes.<scope>.{title,summary,cap.<capId>,ex.<capId>,starter.<id>.{label,prompt},ctx.<name>}`; a starter or context name `core:<name>` is a shared text (`copilotScopes.starters.<name>.{label,prompt}`, `copilotScopes.context.<name>`). `scopeText(scope, ...path)`, `GENERIC_STARTERS` (`core:whatCanIDo`, `core:explain`, `core:next`).
- `assistant/scopes/index.ts` — `SCOPES`, `allScopes()`, `scopeById(id)`, `scopeForRoute(route)` (the only route→scope map: the first scope whose `match` holds, else the one that serves the kind without `match`), `capabilitiesOf(scope)` (inherited first, own after).
- `assistant/scopes/enabled.ts` — `ScopeAvailability {toolEnabled, pageEditsEnabled, hasBook}`, `capabilityStatus(scope, capability, availability)` → `{on, reason?: "no-book"|"tools-off"|"page-edits-off"}`, `scopeNeedsBook`, `isPackToolId` (a pack tool id has underscores: `read_x`, `propose_x`; the catalogue's and the environments' are kebab-case).
- `assistant/scopes/describe.ts` — `Translate`, `scopeHelp(scope, t, availability)` → `ScopeHelp` (the structure for the chat answer and the ⓘ popover: `modeName, title, summary, capabilities[{id,kind,text,on,reason?,example?}], examples, context`), `capabilitiesAnswer(scope, t, availability, everywhere?)` (markdown, pure, no model), `scopeInstruction(scope, t)` (English text for the model), `toolsOfScope(scope)` → `{pack, catalogue, named}`.
- `assistant/scopes/helpQuestion.ts` — `isScopeHelpQuestion(prompt)` (EN+IT, ≤ 12 words, plus bare `help`/`/help`/`aiuto`), `helpQuestionLanguage(prompt, fallback)`, `asksForAllTools(prompt)` («what tools do you have» also appends the full catalogue list). All pure: no `@/` runtime import, so node tests load them.
- `assistant/scopes/defs/*.ts` — one file per owner, each exports `<name>Scopes: readonly ScopeDefinition[]`: `team.ts` (team, provocateurs, guardians), `director.ts`, `ghostwriters.ts`, `readers.ts`, `evaluation.ts`, `assets.ts` (WP5); `squads.ts`, `brainstormer.ts`, `researchers.ts`, `auditors.ts` (WP4); `canon.ts` (canon-entity, secrets, timeline), `chapter.ts` (chapter, paragraph), `environments.ts` (scripting, writing) (WP6); `autopilot.ts` (autopilot, autopilot-settings), `research.ts`, `settings.ts` (settings, costs, autopilot-hub), `app.ts` (books, app), `overview.ts` (overview, saga, memory, annotations, export, reader, book-settings, audit) (WP7); `planning.ts` (the five Brainstorm scopes and `BRAINSTORM_CATALOGUE`, the allowlist) (WP3). A WP replaces the stub scope in its own file (new capabilities, starters, `pack`) and the texts in its own group file.
- `i18n/copilotScopes.ts` — registers the catalogues (import it where the texts are shown: the panel, WP2). `i18n/locales/copilotScopes.{core,ui,planning,team,team2,book,app}.{en,it}.ts`.
- `assistant/pages/registry.ts` — `ROUTE_PAGES` is gone; `pageIdForRoute(route)` = `scopeForRoute(route)?.pack` when that pack has a loader in `LOADERS` (and the canon section guard stays). A WP that adds a pack adds its `LOADERS` line (and a `PAGE_SUBJECTS` line if it wants the keyword rule).
- `assistant/pages/types.ts` — `PageId` now already lists the packs later WPs add: `squads, brainstormer, researchers, auditors, team-hub, chapter, environments, planning, autopilot, research, app-state` (a pack without a loader is ignored).
- `assistant/scopedTools.ts` — `ScopedTool` gains optional `writes?: true` and `needs?: "ai"`.
- `assistant/context.ts` — `ROUTE_KINDS` (`satisfies Record<AppRouteContext["kind"], true>`).
- `assistant/orchestrator.ts` — `isScopeHelpQuestion` (re-export), `buildScopeHelpMessage(prompt, settings, handlerIds, scope, hasBook, evaluateContract?)` (the answer: scope + «everywhere» line), `buildCapabilitiesMessage` (unchanged signature: the catalogue list only; `isCapabilityQuestion` is gone).
- `assistant/service.ts` — help branch answers `buildScopeHelpMessage` with the scope of the route (fallback `app`); `runWithTools` passes `scope` to `runCopilotLoop`, whose `instructionFor` adds `scopeInstruction(scope)` after the Copilot's own sentence. No tool list is narrowed by the scope yet (WP3 consumes `catalogue` for Brainstorm).
- Tests — `test/copilotScopes.test.mjs` (completeness: §2.4 items 1, 3, 4, 5, 6, 7 (by convention: a `propose` pack tool is `propose_*`, a `read` one `read_*`; catalogue/Env by descriptor), 8, 9; plus the read-only guarantee of settings/costs/app/autopilot/secrets/timeline/memory) and `test/copilotScopeHelp.test.mjs`. They read the sources (node has no `@/` aliases): the pack tool ids come from `id: "read_…"/"propose_…"` lines of the pack file named in `LOADERS`.

Deviations from the text above:

1. The texts of every scope (not only the shared ones) are written now, in the group file of the work package that owns the scope (not empty stubs): `team` (WP5), `team2` (WP4), `book` (WP6), `app` (WP7), `planning` (WP3). A WP edits its group file; `registerTranslations` never overwrites, so a text lives in one file only (the test refuses a key defined twice). `ui` (WP2) is empty: the info/empty-state texts are WP2's to add.
2. §2.4 item 2 (a URL per `path:` of `router.tsx`) is covered at the level of route kinds and of every `parseAppRoute` refinement (canon sections, planning views, app-page pages); the router test of `routePreload` stays the owner of the path list.
3. §2.4 item 7 for pack tools uses the id convention, not `writes` (the nine existing packs are not touched in WP1); WP4–WP7 set `writes: true` on their new write tools and may tighten the test to read it.
4. `buildCapabilitiesMessage` keeps its old shape (an existing test uses it); the scope answer is `buildScopeHelpMessage`.
5. `pack` of a stub scope already names its future pack (`squads`, `chapter`, `planning`, …); it is inert until the pack has a loader.
6. Planning scopes have `pack: "planning"` and the allowlist `BRAINSTORM_CATALOGUE` (no tool of area chapter/paragraph/git/export/audio, no prose tool); nothing consumes it before WP3.

### WP2 — Panel: ⓘ button, naming, empty state, working-on — **risk: medium (AssistantPanel.tsx is 3.7k lines); after WP1**

- Owns: `components/assistant/scope/ScopeInfo.tsx`, `ScopeEmpty.tsx`, `ScopeHeader.tsx` (new), the header/empty-state/`workingOn` hunks of `components/assistant/AssistantPanel.tsx` (lines ~297-307, ~3123-3180, ~3248, ~3440-3470, ~3578, ~3760) and only those, `components/assistant/AssistantLauncher.tsx` (pill label from scope), `i18n/locales/copilotScopes.ui.{en,it}.ts`, header buttons raised to 44px on mobile.
- Acceptance: component tests of §6.2; manual check at 360×640 and 1280×800; Escape order; reduced-motion.
- MVP: all. Follow-up: «Brainstorm chats» filter in History.

### WP3 — Brainstorm → «Copilot · Brainstorm» (the unification) — **risk: high; after WP2**

- Owns: `assistant/store.ts` (`brainstorming` slice → derived), `components/assistant/brainstorm/BrainstormLauncher.tsx` (removed), `BrainstormPanelParts.tsx` (identity/back → toggle), `pages/OutlinePage.tsx` (remove the launcher hook and header button only), `assistant/pages/planning.ts` (pack: the 11 tools moved from `brainstorm/tools.ts`, which re-exports them, ids and schemas unchanged), `assistant/brainstorm/runner.ts` (accepts `toolsOfScope`, handles `answer` outcomes), `scopes/defs/planning.ts`, the brainstorm hunks of `AssistantPanel.tsx` (lines ~229-251, 380-390, 603-620, 706-721, 887-899, 1848, 2019-2050, 3293-3320, 3411), `i18n/locales/copilotScopes.planning.{en,it}.ts`, updates of `brainstormMode/Accent/Texts` tests and `e2e/brainstorming.spec.ts`, `e2e/copilot-scope.spec.ts` (5).
- Acceptance: on all five Planning views the pill reads «Copilot · Brainstorm», no second pill, the mode toggle works, the existing brainstorm e2e (edit synopsis, apply, outline diff, autopilot outcome) passes; Design Env tools reachable inside Brainstorm (cost card appears; confirm required); allowlist test; old chats open.
- MVP: all except the transport merge (follow-up) and the History filter chip.

### WP4 — Squads + Team profile packs (squads, brainstormer, researchers, auditors) — **risk: medium; after WP1, parallel to WP5–WP7**

- Owns: `assistant/pages/squads.ts`, `brainstormer.ts`, `researchers.ts`, `auditors.ts`, `scopes/defs/{squads,brainstormer,researchers,auditors}.ts`, `i18n/locales/copilotScopes.team2.{en,it}.ts`, `pages/SquadsPage.tsx` (only the `data-copilot-page`/`data-copilot-view` attribute), the same one-line attribute in `BrainstormerPage.tsx`, `ResearchersPage.tsx`, `AuditorsPage.tsx`, `assistant/sessionSchema.ts` + `assistant/actionValidation.ts` (the `SQUAD_FILE`, director-profile, researcher and auditor profile deletion regexes next to `TEAM_FILE` — **only** package that touches them; verify each page's real file paths first), a squad-set helper in `squads/` if needed, `assistant/pages/registry.ts` entries `LOADERS`/`PAGE_SUBJECTS` for its packs (additive lines), tests `squadsPack`, `brainstormerPack`, `researchersPack`, `auditorsPack`.
- Acceptance: e2e (2): create, duplicate, edit, set default, delete a squad via Copilot; built-ins refused; `describe_squad_round` equals the page's round text for the same squad; conflicts handled (change the file elsewhere → `ApplyConflict`).
- MVP: squads full; brainstormer/researchers/auditors read + propose.

### WP5 — Director profiles + Ghostwriters/Provocateurs/Guardians/Readers/Evaluation-style/Assets scope defs + Team hub — **risk: low; after WP1**

- Owns: `assistant/pages/director.ts` (extend), `scopes/defs/{director,team,ghostwriters,readers,evaluation,assets}.ts`, `i18n/locales/copilotScopes.team.{en,it}.ts`, `assistant/pages/teamHub.ts` (read-only), `PageTool` additions, tests `directorProfiles`, e2e (3).
- Note: the director-profile deletion regex is added by WP4 (the only owner of `sessionSchema.ts`/`actionValidation.ts`); WP5 ships profile delete after it lands, create/duplicate/select need no regex.
- Acceptance: create / duplicate / select / delete director profile; selection is a reviewed edit of `book.md`; broken file refused; autonomy `full` shown with warning.
- MVP: all.

**WP5 as built** (director profiles, team hub, scope defs): `pages/director.ts` — `read_director {profile?}`, `propose_director_changes {profile?, set}` (default target: the profile the book uses, not always `director.md`), new `propose_director_profile {create[{name, from?, set?}], select?, remove[]}` (all `writes: true`); `create` writes only `directors/<slug>.md` (never selects), `select` is an edit of `book.md` front matter `director_profile` (other keys and the body kept), `remove` (alone, never with create/select; never the default or the profile in use) rides `DIRECTOR_PROFILE_FILE` added by WP4 and is refused if the action shape is not valid. Autonomy `full` is proposed only if the request says so (`asksForFullAutonomy`), with a warning in the row and the text (EN/IT). `pages/teamHub.ts` — pack `team-hub`, read-only `read_team_overview` (uses `loadSquadRoster`). Defs: capabilities added (team: read/navigate; Provocateurs/Guardians `ask-*`; readers `evaluate-with-readers`; explain for ghostwriters/evaluation; director profile create/select/remove). Tests: `test-browser/directorProfiles.test.ts`, `e2e/copilot-director.spec.ts` (3 tests; a separate file from `copilot-scope.spec.ts` to avoid conflicts with WP3). Deviation: `pageCopilotPages.test.ts` asserts the nine `pageIds()`; it must list every pack the WPs add (lead).

### WP6 — Canon creation, Secrets/Timeline scopes, Chapter + Paragraph + Scripting/Writing scopes — **risk: medium-high (frozen rules); after WP1**

- Owns: `assistant/pages/canon.ts` (add `propose_canon_entries`), `assistant/pages/chapter.ts` (new; `read_chapter`, `propose_chapter_changes`, `read_paragraph_context`), `pages/proposal.ts` (`withFrozenNotice` helper — only package touching it), `scopes/defs/{canon,secrets,timeline,chapter,environments}.ts`, `i18n/locales/copilotScopes.book.{en,it}.ts`, the `data-copilot-page` attribute on `ChapterPage.tsx`/`ParagraphPage.tsx`/`CanonEntityPage.tsx`, tests `chapterPack`, `canonCreate`, frozen.
- Acceptance: new character via batch review; chapter title/ghostwriter change on a frozen chapter shows the frozen notice and follows the author's frozen-edits mode; paragraph polishing keeps existing handler behaviour; no secret in any state string.
- MVP: canon creation, chapter, paragraph, scripting, writing; **L**: secrets/timeline write tools.

### WP7 — Autopilot read, Research, Settings/Costs/Sync read-only, generic app scopes — **risk: low-medium; after WP1**

- Owns: `assistant/pages/autopilot.ts` (`read_pilot`, `explain_pilot_next`), `assistant/pages/appState.ts` (read-only settings/costs/sync state with secret redaction), `scopes/defs/{autopilot,research,settings,app,overview}.ts`, `i18n/locales/copilotScopes.app.{en,it}.ts`, tests `pilotRead` (consent field absent, no `autopilot/*` write), `appStateRedaction` (no token/key in any state string).
- Acceptance: «what is the autopilot doing and what will it do next?» answered from the pilot; «why did I spend X on …» from costs; no write tool on these scopes.
- MVP: all. **L (separate decision)**: `propose_pilot_edit` through `runtime.updatePilot`; router/budget proposals.

### Order and dependencies

```
WP1 ─┬─▶ WP2 ─▶ WP3          (panel work is serial: one file, AssistantPanel.tsx)
     ├─▶ WP4 ┐
     ├─▶ WP5 ├─ parallel, disjoint files
     ├─▶ WP6 │
     └─▶ WP7 ┘
```
Release trains (each pushes its own versioned commit): **Train A** = WP1 + WP2 (the Copilot knows the page, ⓘ and «what can I do» everywhere); **Train B** = WP4 + WP5 (squads and directors); **Train C** = WP3 (Brainstorm unification); **Train D** = WP6 + WP7. WP3 is its own train because of risk and because it touches the e2e the author relies on.

### MVP vs follow-up (summary)

MVP: registry + completeness test, deterministic help, ⓘ, per-scope starters, working-on line, squads (full), director profiles, brainstormer/researchers/auditors profile packs, canon creation, chapter/paragraph scope, scripting/writing/planning scopes, unified «Copilot · Brainstorm» entry and toggle, read-only autopilot/research/settings/costs. Follow-up: unify transports, History «Brainstorm chats» filter, secrets/timeline writes, `propose_pilot_edit`, router/budget proposals, book-settings proposals, Settings page «pages that use this tool», per-pack Settings switches.

### Main risks

1. `AssistantPanel.tsx` merge conflicts → WP2 and WP3 are serial and own named hunks; no other WP touches it.
2. Brainstorm regression (answer quality/e2e) → transport kept, tools moved without change, e2e of the existing spec kept green before adding the new.
3. Scope text drift from real tools → completeness test ties capabilities to tool ids both ways.
4. Squad/director writes bypassing validation → only through `validateSquad`/`parseDirector`; a unit test proves a proposal never contains an invalid squad.
5. A tool reading secrets or tokens → state redaction tests; scope `settings` has no pack writes at all.

---

## 8. Open questions for the author

1. **Brainstorm inside Planning: is the «Brainstorm | Copilot» toggle wanted?** Alternative: Planning is *always* Brainstorm (simpler, but you lose the plain Copilot there, e.g. to open a chapter or write prose from the Synopsis page). *Recommendation: keep the toggle, default Brainstorm.*
2. **In Brainstorm mode, may the Copilot also start Studio runs and consolidate/reopen chapters** (the Design tools, each with its confirm card and cost estimate), while still never writing prose or chapters? *Recommendation: yes — it is what «Studio: everything I can do» asks, and every action keeps its confirmation.*
3. **Settings, AI router, Costs, GitHub/Drive: read and explain only, no edits by the Copilot.** *Recommendation: yes for now (keys, money and sync are the riskiest things to hand to a prompt); decide separately if you later want «route this task to model X» as a reviewed proposal.*
4. **Autopilot: first release only reads and explains the plan; steering (stages on/off, squad per stage, stop-after) in a second release, always as a confirm card, never touching «the director may approve» or starting/stopping the pilot.** *Recommendation: yes.*
5. **Secrets and timeline: the Copilot only explains/reads there for now; creating or changing a secret or a reveal threshold stays on its own page.** *Recommendation: yes — a wrong threshold spoils the book; design the writes together with the secret rules later.*

## WP6 implementation notes (deviations)

- `propose_chapter_changes` has `set {title, summary, ghostwriter}` only: **reordering scenes is not offered** (it would rename files; AGENTS.md forbids renumbering without a migration request, and scene deletion is not in the deletion whitelist). Adding scenes is `create-paragraph`; splitting opens the split page.
- Frozen chapters (`withFrozenNotice`, `pages/proposal.ts`): every frozen-edits mode (`ask`/`auto`/`notify`) allows the edit, so nothing is refused; the proposal text states what happens after (the engine's `frozen.copilot.*` texts), chapter.md keeps its freeze (`keepChapterFreeze`), and a frozen chapter touched only in title/summary/ghostwriter (not tracked by the freeze) gets an explicit «not tracked» note.
- Pack `environments` (new, thin): `read_environment_units` runs the environment `unit-status` for the page's level; no write tool.
- `propose_canon_entries`: at most 8 new character/location/faction/item files built by `buildCanonEntityDocument`; existing names/files are never created again; secret/protected fields are never set. Secrets and timeline scopes have no pack and only read/navigate/explain.
- Pack tests live in `test-browser/` (vitest; they need the app aliases): `chapterPack`, `canonCreate`, `frozen`, with `bookCopilotSetup.ts`; node test `test/copilotBookScopes.test.mjs`; e2e `e2e/copilot-book.spec.ts`.

## WP3 implementation notes (deviations)

- **Mode is derived, kept by a hook.** `store.brainstorming` stays as a slice (so saved chats, `ensureSession` and the panel's chat opening are untouched) but no page sets it: `useBrainstormModeSync` (`assistant/brainstormMode.ts`, mounted by `AssistantLauncher`, i.e. always) starts/stops it from the route (`scopeForRoute(route).mode === "brainstorm"`, book on this device) and from the new `store.planningMode` (`"brainstorm"` default, reset each time Planning is left). `startBrainstorming(target, { open: false })` follows the route without opening the panel; `launch()` no longer ends Brainstorm. The toggle choice is **not persisted per book**: it lasts while the author stays on Planning (the chat's own `session.mode` is what persists).
- **Entry**: the pill (`data-assistant-launch`) reads «Copilot · Brainstorm» (accent) on the five views while the mode is Brainstorm, «Copilot» after the author toggles to Copilot. `BrainstormLauncher.tsx`, the Synopsis header button, `StudioTab`'s dead `brainstormTarget` prop and the `brainstorm.name/open/openHint/back/tagline` texts are gone (identity = `copilotScopes.mode.brainstorm` + tagline). The toggle is `components/assistant/scope/ModeToggle.tsx` (a radiogroup, arrows, 44px on mobile), not in `BrainstormPanelParts` (it must exist in the plain Copilot mode too).
- **Pack `planning`** (`assistant/pages/planning.ts`) holds the 11 tools (`brainstorm/tools.ts` re-exports); it has **no loader** in `pages/registry.ts` because the tools run on `BrainstormToolEnv`, not `PageEnv`: the Copilot loop never lists them. The completeness test's `read_/propose_` prefix convention is skipped for Brainstorm scopes (ids kept).
- **Studio tools in Brainstorm**: the runner takes `scope` and `pageEnv` and offers the environment tools named by `BRAINSTORM_CATALOGUE` (`brainstorm/environment.ts`), each wrapped `designOnly` (refuses a level ≠ design, a kind ≠ synopsis, scenes, presets that make Scripts/prose, instructions for scripts/prose). Their confirm cards/cost warnings are the existing `EnvironmentActionCard`. The *catalogue* part of the allowlist (search-book, get-*, ask-provocateurs, deep-research, navigate-app…) is policy only: those handlers need the Copilot's `executeTool`, so in Brainstorm mode they are reachable through the Copilot toggle, not yet inside Brainstorm (follow-up). The runner handles an `answer` outcome (`final`).
- «What can I do with you?» in Brainstorm mode is answered by the runner with `buildScopeHelpMessage`, no model call.
- Planning capability lists (EN/IT) in `defs/planning.ts` + `copilotScopes.planning.*`; `planning-memory` stays read-only.
- Not done: e2e (4) (Studio design run card inside Brainstorm) — covered by the unit test of the guards, not by a browser run.

## Slim prompt: the tools of the page in the request, the others on demand (0.171.2)

Supersedes the tool-list parts of §2.5 and §2.6 (the author: «for every page the Copilot must have only its own tools, and the summary of all the tools must be minimal»).

- **In every request** (`copilotLoop.instructionFor`): the Copilot's sentence, `scopeBrief` (title and the summary of the scope, nothing else), the rules of a round, and **only** (a) the tools of the page's pack with their arguments and one short line (≤12 words: `compactToolLines`), (b) the environment tools that the scope's capabilities name (`listedTools`), (c) the catalogue tools the scope's capabilities name plus `navigate-app` and `search-book`, as `id: name`, (d) the line of `tools_of`. The capability list is no longer in the prompt: it is in the ⓘ, in the deterministic «what can I do?» (no model), and in the tools themselves.
- **`tools_of`** (`assistant/toolsOf.ts`), the one meta tool: no arguments → a minimal index of everything that exists, by page, each tool as `id — ≤8 words`; `{"page": <pack id>|environments|catalogue}` or `{"ids": [...]}` → the full description and arguments of those tools, which the model calls in the next round. For a request that crosses pages («change the director's profile» from a chapter) and for discovery by the model; «what can I do?» stays answered without the model.
- **Callable, not described**: the function `copilot_turn` has `tool` as a plain string (no enum of every id). At execution: the page's tools, the environment tools that can run, the catalogue, then — lazily, only now — the packs of the other pages (`isPackToolId`, loaded on demand: no pack is imported per request); an unknown id returns «There is no tool «x»… Call tools_of to see the tools that exist». Arguments are checked by each tool's own zod schema, and a change is still a proposal the author reviews (same `pageProposal`/environment card, same validation); the Settings switches still apply.
- **Brainstorm** keeps its own 11 tools in full (they are its instructions) and lists the Design tools compactly; no `tools_of` there (the isolation allowlist is unchanged).
- **Budget** (`test-browser/promptBudget.test.ts`): the instruction + page prompt must stay under 4.5k chars on a chapter, 5.2k on Squads, 4.7k on the Studio, 3k on a page with no pack, 12.5k in Brainstorm. Measured at release: 3,641 / 4,147 / 3,761 / 2,406 / 11,590 (before: about 34,600 / 34,500 / 34,800 / 34,200 / 16,500).


## Voice in the Copilot and in Brainstorm (WP-V6)

- **Voice is I/O of the one panel.** The pre-model shortcuts of `sendPrompt` (navigation, read aloud, repeat/rewrite a stanza, the yes/no of a rewrite) are gone: the model chooses catalogue tools, and a model without tool calls reaches the same tools through the keyword rules (`service.ts`: the live-reading rule, `resolveReadAloudAction`, then `chooseToolMatch`).
- **Tools** (catalogue, area `audio`): `read-aloud` (the former `read-current-page`; typed args `chapter`, `paragraph`), `repeat-strofe` (`last`, `ago`), `rewrite-strofe` (`last`, `ago`, `instruction`, `synonym`, `decision`). The last two need the prerequisite `live reading` (the panel passes `liveReading { strofe, pendingRewrite }` to the turn), so they are offered only after something was read aloud. Their handler returns an action `live-voice` that the panel runs after the answer (`useLiveVoiceTools.runLiveVoiceCommand`, `liveVoiceRewrite.ts` untouched) and never stores.
- **Scopes:** capabilities `read-aloud` (read) and `voice-rewrite` (run, spends AI credits) in `chapter` (inherited by `paragraph`), `scripting`, `writing`. Not in the brainstorm scopes.
- **A change by voice** is applied only after the Copilot read the proposal back and the author's own words say yes (`plainConfirmation`, else `classifyConfirmationRouted`); the model's `decision` argument only says «the author is answering», never «apply».
- **A decision by voice:** a voice answer whose `spoken` lists options and ends in a question is `awaiting: "choice"`; the next voice turn's system message carries the decision marker and, when the words plainly name one («the second», «la seconda»), `option N of M: «…»` (`spokenTurn.resolveChoice`). Generic proposal cards are still applied on the card.
