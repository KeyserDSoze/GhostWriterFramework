# Autopilot squads and the pilot plan: spec

The contract for «squads» (the team lineups of the book, one per kind of work) and the «pilot» (the autopilot as a pipeline of six stages: design, scripting and writing, each created and then validated). Written against site 0.169.21, engine 0.1.73, server 0.1.61 (HEAD `ea90fa26`). Implementers code against the types, functions, files, routes and texts below; where this document says *decision*, it is closed. The author's answers to the open questions are recorded in [§14](#14-author-decisions-closed) and are built into every section (revision 2: one uniform schedule `create` unit by unit then `validate` once at the end, with the plan option `validate: "end" | "each"`; per-stage squads and an editable plan; writing with the full squad through the editorial engine; defaults of 9; squads in the book).

Vocabulary used here and in the app: **squad** (IT «squadra», the lineup of the team that works on one kind of work), **to field a squad** (IT «schierare»), **stage** (IT «fase»), **pilot** (the autopilot's plan across the stages), **create** and **validate** (IT «crea» / «valida»), **vote** (the simulated readers' score from 1 to 10). «Round» always means one round of an editorial run (materialize → review → decide); a whole stage is never called a round.

Contents: 1 Findings · 2 The six stages · 3 Squads · 4 The pilot · 5 What each stage does in the engine · 6 The Scripts (votes and polish) · 7 Site: where it lives · 8 The explainer card and the flows · 9 Engine, server, protocol · 10 Texts · 11 Tests · 12 Docs · 13 Work packages · 14 Open questions.

---

## 1. Findings (verified in code, and on screenshots of a seeded 37-chapter book)

The screenshots were taken from the e2e harness on a seeded book (37 Synopsis entries, a paused autopilot with 37 finished `chapter-design` runs, no Scripts); they reproduce the author's four screens (kept in `/root/opencode-logs/shots/`: `autopilot.png`, `team.png`, `scripting-hub.png`, `scripting-dialog.png`).

**F1. «Resume the autopilot» continues something the page never names, and skips Scripting.**
`components/autopilot/quick/RunGroup.tsx:186` (`resumeLabel = round ? t("autopilot.roundDone.resume") : main`) puts one fixed label on `commands.resume()`, which resumes the *classic* autopilot. After an editorial campaign that means «the phases of its plan» (the hint `autopilot.roundDone.resumeHint` admits it: «It goes on with the book (the phases of its plan)… It does not finish or decide anything of the round»). The classic pipeline (plan → per-chapter scenes → readers → specialists → Director) **never reads the Scripts**: there is no `scripts/` read in `packages/engine/src/autopilot/` except `environment-runs.ts` and `state.ts`. So the button the author sees after the Design is, in effect, «start writing the chapters from the Synopsis and skip Scripting». The band also offers `Run ▾` (one step / one chapter / until stopped), which is a second, unexplained way to resume.

**F2. «Next step: look at the result in the Studio» is a dead end for everything but the Synopsis.** The text (`autopilot.roundDone.next`, shown in the band, the dock and the hub card) and the card `EditorialReadyCard` only know the Synopsis drafts: «Resolve with the Director» (`resolveSynopsisDrafts`, `editorial/versions/synopsis-resolve.ts`) is the only Director chooser; `docs/autopilot-spec.md` says «Only the Synopsis' drafts are resolved; Script and prose proposals stay for the Studio». The counter reads «Runs done 37/37» (the author reads «Rounds»: the words *round*, *run* and *phase* are used for three different things).

**F3. There is no pipeline.** The engine has three environment phases (`ENVIRONMENT_PHASES = design | scripting | writing`, `autopilot/environment-runs.ts:46`), each planned when the previous is over (`advanceEnvironmentSelection`), but they are reachable only from the tab *Chosen units* of the Configuration (`SelectiveRun.tsx`, 361 lines: phases, units, prompt, room *team|lean*, readers, rounds, target, budget, final decision, «Differently for a phase»). The Autopilot page shows «Where we are: Plan 0/37 · Scripting 0/37 · Writing 0/37» (`ProgressPanel`) but nothing on that page starts Scripting. When all the Synopsis is approved nothing says «now the Scripts»: the Needs-you list says «37 entries to approve» (`environment/needsYou.ts`, kinds `drafts | approve | autopilot` only) and the Scripting hub shows **«Approve the 37 ready entries»** and a disabled **«Generate scene scripts for every consolidated chapter»**.

**F4. The Scripting page bypasses the squad.** On a chapter's page the primary button **Generate scene scripts** (`pages/ScriptingChapterPage.tsx:363`, `data-scripting-generate`) opens `GenerateScriptsDialog` (which scenes, an optional prompt), and calls `generateSceneScriptsHere` (`narrarium/scripting.ts`, engine `generateSceneScripts`): one Ghostwriter call per chapter, no Brainstormer, no Provocateurs or Guardians, no readers, no Director, no rounds; the result is a proposal. The real thing, a `chapter-scripting` editorial run (discuss-first: Brainstormer → Provocateurs → Guardians, then the Ghostwriter, then readers and auditors, then the Director), is hidden in **More ▾ → Run** (`data-scripting-run`, `startScriptingRun`) and starts with the engine's defaults, with no choice of squad and no explanation. Asking the readers is also in **More ▾** (`ask("readers")`).

**F5. A readers' vote on Scripts exists, but nothing gates on it.** `script/editorial.ts` defines the readers' rubric `SCRIPT_READING_CRITERIA` (events, staging, coherence, rhythm, clarity, tension, dialogue_intent, credibility, emotional_progression; 1–10 each), and `ScriptEvaluations` shows each reader's vote and criteria under the chapter. But (a) the direct generation of F4 produces no vote at all; (b) a vote is per chapter version, never per scene; (c) in the editorial engine `targets.score` is the **Director's** score (`editorial/config.ts:265`, `planner.ts:126`: `decision.score < targets.score`), and the only readers-based gate is per criterion (`targets.criteria`, `rubrics.ts` `editorialCriteriaShortfall`). There is **no «the readers' average must exceed 9.5»** in the editorial engine. (The classic autopilot has one: `options.review.readersTarget`.)

**F6. Two incompatible writing paths.** (a) The classic autopilot pipeline (scenes, readers, specialists, Director, repairs, memory, freezing; knobs `AutopilotOptions.readers`, `maxReaders`, `specialists`, `review.{targetScore,maxRounds,readerRounds,readersTarget}`); (b) the selective autopilot's Writing phase: a chapter **not written yet** gets the Ghostwriter's proposal alone (`environmentPhasePlan`, `via: "ghostwriter"`: «one call per scene, no room»), a written chapter gets a `chapter-writing` `rewrite` run. So «write the chapters with the whole squad that checks» exists only in (a), which ignores Scripts.

**F7. The settings of «who works» are scattered in six places.** (1) Autopilot **Configuration** tabs Overview (brief, readers, specialists, budget), Review (target, rounds, readers' target, book round, *TemplateChooser*), Chosen units, Resume, Publishing, AI calls, Rules, Profiles; (2) the Studio's **EditorialRunDialog** (1,110 lines: preset, scope, versions, rounds, targets, participants by family, readers, auditors, apply, limits); (3) **Run presets** (`pages/EditorialTemplatesPage.tsx`, route `planning/presets`, account-wide `settings.editorialTemplates`; built-ins Complete/Light/Minimal); (4) the member pages (profiles) and the **Director** page (`approval_score`, `max_review_rounds`); (5) the Scripting page's dialog and its «More» menu; (6) the Writing hub. The bridge between 3 and 1 is lossy: `editorial/templateAutopilot.ts` (`autopilotMappingOfTemplate`) maps only target, rounds, readers and specialists and lists Provocateurs, Guardians, researcher, limits, apply, objective, mode as *ignored*.

**F8. Team is one row.** `components/layout/bookMenu.ts:91`: `{ id: "team", items: [{ labelKey: "nav.team", href: ".../team", members: team }] }`; the nine `members` are «pages that live under the entry and are not rows» (they only mark the entry current and open its group). `TeamHubPage` lists them as four sections of cards (Steering, Writing, Challenge and defend, Evaluation) with a name and one sentence: **it never says who is active on the book** and nothing about how they are fielded.

**F9. «Who decides» is a hidden boolean.** The selective autopilot's `decision: "author" | "director"` (`EnvironmentRunInput.decision`) decides whether the runs' results are `apply: ask` or `delegate`, and whether the end of each phase consolidates what the Director applied (`consolidateApplied`). It is a radio at the bottom of the *Chosen units* form. Design has the Director's chooser for Synopsis drafts, Scripting and Writing do not.

**F10. What is already good and must be reused (not rebuilt).** The editorial engine's loop and its presets; `EditorialRunTemplate` + `editorialTemplateRequest` + `validateEditorialTemplate` (the right shape for a squad's request); the readers' rubrics; `environmentPhasePlan` / `advanceEnvironmentSelection` (phase after phase planned from the book as it is, consolidating what the Director applied); `resolveSynopsisDrafts`; `Script` and prose candidates with a `director` choice action (`SCRIPT_CHOICE_ACTIONS`, `promoteWritingProposal`); consolidation ledgers per level; the estimate (`estimateEditorialCalls/Cost`, `estimateAutopilotRun`); budgets (`budgetLimit`, `budgetTokens`, `planCap`); the handover browser↔server; `bookMenu.ts`' `members`.

---

## 2. The six stages (decisions)

```ts
// packages/engine/src/squads/stages.ts
export const SQUAD_FAMILIES = ["design", "scripting", "writing"] as const;   // = ENVIRONMENT_PHASES
export type SquadFamily = (typeof SQUAD_FAMILIES)[number];
export const STAGE_KINDS = ["create", "validate"] as const;
export type StageKind = (typeof STAGE_KINDS)[number];
export const PILOT_STAGES = ["design-create", "design-validate", "scripting-create", "scripting-validate", "writing-create", "writing-validate"] as const;
export type PilotStageId = (typeof PILOT_STAGES)[number];
export function stageOf(family: SquadFamily, kind: StageKind): PilotStageId;
export function splitStage(stage: PilotStageId): { family: SquadFamily; kind: StageKind };
```

### 2.1 The one schedule rule (author decision 1), the same for the three families

A **unit** is the description plus one Synopsis entry (design), one chapter's Scripts (scripting), one chapter's prose (writing).

1. **Create goes unit by unit, in chapter order.** Each unit is made, and **already reviewed inside its own run** by the create squad (readers, auditors, Provocateurs, Guardians, the Director, as the create lineup says, with the lineup's rounds and targets). The run's last round is the unit's «created» version.
2. **Validate is the acceptance and approval, and runs once at the end** over every unit the plan created, after **all** the requested units are created (`validate: "end"`, the default): decide the proposals, the readers' vote gate, consolidation. **Plan option `validate: "end" | "each"`**, one value for the whole plan and for the three families: with `each`, a unit is validated and consolidated right after its create run, and the next unit is built on the approved one.
3. Validate is its own stage with its own squad lineup, so the readers of the acceptance are independent of the room that made the work, and so the author can run a cheap create (even with **zero readers and zero auditors**) and a demanding validate with many, or the reverse.

**What create does with its result.** A create run always ends with `apply: "ask"` (a proposal; it never touches an approved unit). Then the pilot **fills**: if the unit was **empty** when the run began and is still empty (same hash), the created version is applied as the unit's *working text* — never consolidated, `origin: autopilot` — because there is nothing to protect, and the next unit is built on it. A unit that already had content (the author's, a working text or an approved one) stays a **proposal** beside it and the next unit reads the active text, never the proposal. The fill uses the promotion functions that exist (`chooseSynopsisDraft`, `promoteScriptCandidate`, `promoteWritingProposal`) so every check of the author's own choice applies (locks, stale, frozen); a refused fill leaves the proposal and says why. The fill is `autopilot/pilot-fill.ts` (design, Scripts) and `autopilot/pilot-writing.ts` (prose); it is **not** a new editorial apply policy (the editorial engine is unchanged here).

**What unit k+1 is built on (precise).**

| Family | Unit k+1 reads | After unit k is created | With `validate: "each"` |
|---|---|---|---|
| Design | the Synopsis as it is: the entries 1..k are now filled working entries, so the neighbours' lines the run already reads (`outlineText`) show them | nothing more | k is consolidated first; k+1 reads it as approved |
| Scripting | its own entry (working or consolidated), the canon, the instructions; no cross-chapter Script context is added | nothing more | k's Scripts are consolidated first |
| Writing | the **story so far** the editorial material already builds from the book's memory and summaries (`hasMemory`/`authorStory` in `editorial/material.ts`), i.e. chapters 1..k **as created** | the pilot runs `refreshWritingMaintenance` for chapter k (scene summaries, chapter resume, total resume, story state; `plot.md` is rebuilt by the promotion itself) **before** k+1 starts, so the memory is current | chapter k, as approved (including what the validate run revised), then the same refresh |

With `validate: "end"` a validate run may change chapter *k* after later chapters were written from its earlier version. The validate run of *k* therefore tells the Director which later chapters exist and asks it to keep what they rely on (`preserve`), and the pilot reports at its end «chapters 5–9 were written before chapter 4 was revised: they may need a reread» (insight `laterChaptersMayDepend`, listed on the NextActionCard). Nothing is rewritten by itself.

### 2.2 What each stage runs

| Stage | Units | What it runs (engine) | Version made by | Reviewed by (inside the run) | Ends with |
|---|---|---|---|---|---|
| **design-create** | the description (`outline:book`) and each Synopsis entry, in order | `book-overview` (empty or `complete` description) and one `chapter-design` per chapter: `create` for an empty entry, `complete` for a partial one, `refine` for the others (as `environmentPhasePlan` plans today); `apply: ask`, then the pilot fill | Brainstormer | the create lineup: Provocateurs, Guardians, readers (design rubric), auditors, Director | entries filled (working) or drafts (`editorial/candidates/synopsis/`); counter «created N/37» |
| **design-validate** | the same units created in the plan | (1) **decide the proposals** by the lineup's `decider`: Director (or Director + Brainstormer merge) with `resolveSynopsisDrafts`, or leave them to the author; (2) **one book-wide `synopsis` run, mode `review`, scope book, apply `delegate`**: readers read the whole Synopsis, auditors check, the Director decides, up to `rounds` rounds (book-wide: coherence is the point and it is one run, not 37); with `each`, instead, one `chapter-design` `review` run per entry right after its create; (3) **consolidate** (`by`, `how: pilot:design-validate`) every unit of the plan when the run `approved` | Brainstormer (only to fix) | validate lineup | Synopsis consolidated; the planning gate `synopsis-consolidated` acknowledged in the author's name (D15) **only with the plan's consent** (§4) |
| **scripting-create** | each chapter's Scripts, in order | `chapter-scripting` (discuss-first flow): `create` / `refine`; `apply: ask`, then the pilot fill | Ghostwriter, after the discussion | create lineup; readers vote per scene (§6) | Scripts filled (working) or proposals |
| **scripting-validate** | the chapters created in the plan | per chapter, in order: `resolveScriptProposals` (§5.3) → `chapter-scripting` mode `review`, apply `delegate` → consolidate | Ghostwriter (only to fix) | validate lineup | Scripts consolidated |
| **writing-create** | each chapter's prose, in order | **the editorial engine's `chapter-writing` with the FULL squad** (§5.4): the Ghostwriter writes (from the consolidated Scripts; scene by scene), Brainstormer, Provocateurs and Guardians review and challenge, readers read blind, auditors check, the Director decides, rounds as the lineup says; mode `create` for an unwritten chapter, `rewrite` for a written one; `apply: ask`, then the pilot fill (the first final of the chapter), then the maintenance refresh | Ghostwriter | create lineup (all of `WRITING_ROLES`) | chapter written (working) or a prose proposal; counter «written N/37» |
| **writing-validate** | the chapters created in the plan | per chapter, in order: `chapter-writing` mode `review`, apply `delegate` (the engine's path for written chapters) → consolidate the chapter and its scenes → freeze as the autopilot always did for an approved chapter | Ghostwriter (only to fix) | validate lineup | prose consolidated |

**Approve semantics per stage (what «approved» writes, and who).**
- Design: `consolidateUnits("design", refs, …)` for `outline:book` and the entries; baselines copied (`editorial/consolidation/design.yml`).
- Scripting: the chapter unit and each scene's Script consolidated (`consolidation/scripting.yml`).
- Writing: the chapter's prose and its scenes consolidated (`consolidation/writing.yml`); the chapter frozen with the same writer the autopilot's `freeze` step uses, so the frozen-edit detection keeps working.
- `by` is `director` when the validate lineup's `decider` is `director`, `author` when the author pressed the button, and the pilot never consolidates without a verdict. `how` takes the new value `pilot:<stage>` (a free string in the ledgers; format stays 1).

**Targets and limits.** A validate stage's target is the pair «readers' average ≥ A with at least V valid votes» **and** «the Director's score ≥ D» (`targets.score`). **With zero readers there is no readers' gate** (only the Director's score decides) and **with zero auditors nothing is checked by auditors**: the explainer says it in words («No readers vote: only the Director's score of 9 decides»), `validateSquad` gives a warning (`no-readers`), never an error. A create stage has the same fields but they only steer its rounds (the best version is proposed whatever the score). The whole-book cap is the pilot's (§4).

---

## 3. Squads

### 3.1 Decision: one concept, extending the run presets; the Run presets disappear

A squad is what `EditorialRunTemplate` (Run presets, `editorial/templates.ts`) wanted to be, made first-class: named, **per family** (design / scripting / writing), with **two lineups** (`create`, `validate`), stored **in the book**, with defaults per family. `EditorialRunTemplate`, its account storage (`settings.editorialTemplates`), `EditorialTemplatesPage`, the route `planning/presets`, the nav row `nav.runPresets`, `TemplateChooser` and `editorial/templateAutopilot.ts` (the lossy mapping) are **removed**; the engine's `editorialTemplateRequest` / `validateEditorialTemplate` internals are moved into `squads/` and reused (a lineup is validated by resolving it to an `EditorialRunRequest` and calling `resolveEditorialConfig`, so a squad is never a second contract). The saved presets of the author's account are **not migrated** (the key `settings.editorialTemplates` is left untouched in the account data, ignored by the app, and removed by a later cleanup; a one-time «Import my old run presets as squads» is the optional follow-up in §14, Q6).

### 3.2 Data model

```ts
// packages/engine/src/squads/types.ts
export const SQUAD_FORMAT_VERSION = 1;

/** Who sits in a lineup. Ids are the ones `EditorialParticipants` already uses. */
export interface SquadLineup {
  /** The book's Director (`director:main` today). Kept as a field so that several Directors can come later; the editor shows it read-only with a link to the Director page. */
  director: string;
  /** The Brainstormer profile id, or null for none. The maker of a design or a Script; in a writing lineup it reviews and challenges the prose like the other voices of `WRITING_ROLES`. */
  brainstormer: string | null;
  /** The Ghostwriter slug, or null: the one the book / chapter / scene selects. */
  ghostwriter: string | null;
  /** Provocateur / Guardian ids. Called as the lineup's rounds say (in the review phase, or after the Provocateurs with `guardianDialogue`). */
  provocateurs: string[];
  guardians: string[];
  guardianDialogue: boolean;
  /** The simulated readers who vote. `auto`: the first `count` enabled personas of the book when the squad is resolved (so a built-in squad works on any book). */
  readers: { mode: "auto"; count: number } | { mode: "chosen"; personas: string[] };
  auditors: string[];
  /** The Director may ask for research (`participants.researcher`). */
  researcher: boolean;
  round: {
    count: number;               // 1..10 (`rounds.count`)
    mode: "up-to" | "exact";
    /** In how many of the first rounds the readers vote (`rounds.readerRounds`); default: all. */
    readerRounds: number;
    target: {
      /** The Director's score that approves (`targets.score`), 1..10 to a tenth. */
      director: number;
      /** The readers' average that approves, 1..10 to a tenth, with at least `minVotes` valid votes. Absent: no readers' gate. */
      readers?: { average: number; minVotes: number };
      /** Optional targets per criterion of the level's rubric (`targets.criteria`). */
      criteria?: Record<string, number>;
    };
  };
  /** Validate lineups only. Create lineups never decide. */
  decider?: "director" | "author";
  /** Validate lineups only: when the rounds are over and a target is not reached — `stop`: the best version stays a proposal, the pilot stops and says why; `accept-best`: the Director approves the best version anyway (said and recorded, never silent). */
  onShortfall?: "stop" | "accept-best";
  limits: { maxCalls?: number | null; maxCost?: number; currency?: string; maxMinutes?: number };
  /** The squad's standing request, in the author's words (the objective of every run; one-off, never an instruction). */
  objective?: string;
}

export interface Squad {
  version: 1;
  /** `builtin-<family>-<complete|light|minimal>` for the built-ins, `sq-<8 hex>` for the author's. */
  id: string;
  name: string;               // ≤ 80
  description: string;        // ≤ 400
  family: SquadFamily;
  create: SquadLineup;
  validate: SquadLineup;
  builtin?: boolean;
  updated?: string;           // ISO, written by the editors
}

export interface SquadDefaults { version: 1; defaults: Partial<Record<SquadFamily, string>> }
```

Rules (`validateSquad(squad, roster) → SquadProblem[]`, each `{ path, code, message }`): zero readers and zero auditors are allowed (warning `no-readers` when a readers' target is set without readers; the explainer says in words that nobody votes); a validate lineup has `decider` (default `director`) and `onShortfall` (default `stop`); `readers.count` 0–40 and a validate lineup with `readers.count = 0` is allowed only with `decider: "director"` («Director only»); `target.readers.minVotes` ≤ the number of readers; Provocateurs/Guardians/Auditors ≤ 16/16/40; every id must exist in the roster **or** the problem is a *warning* (`missing`: the profile was deleted; the resolution skips it and says so, it never invents a voice); `limits` as `EditorialLimitsRequest`; plus every problem `resolveEditorialConfig` finds for the request the lineup resolves to (for each preset of its family).

`SquadRoster` (what exists in the book/account, supplied by the host; engine never reads the account):

```ts
export interface SquadRoster {
  language: string;
  director: { id: string; name: string; approvalScore?: number; maxReviewRounds?: number } | null;
  brainstormers: Array<{ id: string; name: string }>;
  ghostwriters: Array<{ slug: string; name: string; selected: "book" | "chapter" | "scene" | null }>;
  provocateurs: Array<{ id: string; name: string; enabled: boolean }>;
  guardians: Array<{ id: string; name: string; enabled: boolean }>;
  auditors: Array<{ id: string; name: string; enabled: boolean }>;
  readers: Array<{ slug: string; name: string; enabled: boolean }>;
  researchers: Array<{ id: string; name: string; enabled: boolean }>;
}
```

### 3.3 Where it is stored (decision: the book)

The squad is «set up in the field of the book» and must be readable by the personal server with no account data. Therefore **the book's repository** (versioned, synced, merged by git):

- `editorial/squads/<slug>.yml`: one file per squad (`version: 1`, the fields above; a key the version does not know is kept and written back; a file that cannot be read is a warning naming the file and is **never written over**, and the squad is not offered).
- `editorial/squads/_defaults.yml`: `version: 1`, `defaults: { design, scripting, writing }` (ids). Absent: the built-in «Complete» of each family.
- **Built-ins** live in the engine (`builtinSquads(language)`), read-only, never written to the book; the author duplicates one to change it («Duplicate»). A file whose `id` is a built-in id is rejected (`id_reserved`).
- The account does not store squads in the MVP. (Follow-up, same as the profiles' *Where your changes go*: «Copy to all my books» through a `settings.squads` mirror; the layer order would be built-in < account < book.)
- The **pilot plan** (§4) is in `autopilot/state.json` (`options.pilot`), because it is a run setting like `budgetLimit`.

Functions (`packages/engine/src/squads/store.ts`):

```ts
export async function loadSquads(store: BookStore, options: { language: string }): Promise<{ squads: Squad[]; defaults: Record<SquadFamily, string>; problems: SquadFileProblem[] }>; // built-ins first, then the book's; unreadable files in `problems`
export function squadChanges(squad: Squad, options: { now: Date; expectedHash: string | null }): BookFileChange[];   // one file
export function squadDeleteChanges(id: string): BookFileChange[];
export function squadDefaultsChanges(defaults: Partial<Record<SquadFamily, string>>, options: { expectedHash: string | null }): BookFileChange[];
export function normalizeSquad(raw: unknown): { squad: Squad | null; problems: string[] };
```

### 3.4 Built-in squads (they «just work»; names and descriptions in English and Italian)

Per family three built-ins, the same names as today's run presets so nothing is learned twice: **Complete** (`builtin-<family>-complete`), **Light**, **Minimal**. `readers: auto` makes them valid on any book. The book's default per family is Complete. **Every built-in passes at 9: readers' average 9 and Director's score 9** (author decision 3); Light and Minimal differ from Complete by who takes part and by the rounds, never by the threshold. The author edits the numbers in his own squads.

| | create lineup (every family; writing included) | validate lineup |
|---|---|---|
| **Complete** | the whole room: Brainstormer main (design, scripting; in writing it reviews); Ghostwriter: the book's (scripting, writing); Provocateurs devils-advocate, cliche-hunter; Guardians authors-advocate, weaver; readers auto×3; auditors: the book's enabled auditors, at most 4; rounds up-to 2, readerRounds 1; Director 9, readers 9 (min votes 3) | Director + Brainstormer (design) / Ghostwriter (scripting, writing, to fix); Guardians authors-advocate, weaver; readers auto×3 (min votes 3); the same auditors; rounds up-to 2; readers 9 / Director 9; `decider: director`; `onShortfall: stop` |
| **Light** | the maker (Brainstormer / Ghostwriter) and the Director; readers `standard-general`, `standard-plot` (chosen); no Provocateurs, Guardians, auditors or researcher; rounds up-to 2, readerRounds 1; readers 9 / Director 9 | Director; the same two readers; 1 round exact; readers 9 / Director 9; `decider: director`; `onShortfall: stop` |
| **Minimal** | the maker and the Director only: **zero readers, zero auditors**; 1 round; Director 9 | **Director only** (`readers.count 0`), 1 round exact, Director 9; `decider: director`; `onShortfall: stop` |

The author's own squads for a family are created from any of them (**Duplicate**), typically: «Writing — easy» (Minimal's create: zero readers and zero auditors) and «Writing — full» (many readers, many auditors, Provocateurs and Guardians, three rounds), chosen **per stage** in the pilot plan (§4.1): the easy one for the writing create of a first pass, the full one for a later validate or a second plan.

### 3.5 Resolution: squad → what the engine runs

```ts
// packages/engine/src/squads/resolve.ts
export interface ResolvedLineup {            // a lineup with every `auto` expanded and every missing profile dropped (and said)
  stage: PilotStageId;
  squadId: string;
  squadName: string;
  lineup: SquadLineup;                       // `readers` always `chosen`
  skipped: Array<{ role: "brainstormer" | "ghostwriter" | "provocateur" | "guardian" | "reader" | "auditor"; id: string; reason: "missing" | "disabled" }>;
  /** The profile texts of the layers the book does not hold (the account), so that a server runs the same voices (`teamAccount`). */
  teamAccount?: Array<{ id: string; slug: string; text: string }>;
}

export function resolveSquadLineup(squad: Squad, stage: PilotStageId, roster: SquadRoster): ResolvedLineup;

/** The request of one editorial run, for the six stages. */
export function lineupToEditorialRequest(resolved: ResolvedLineup, input: { preset: EditorialPresetId; scope: EditorialScope; mode?: EditorialMode; project?: EditorialRunRequest["project"]; language: string; objective?: string; assumes?: readonly string[] }): EditorialRunRequest;
//   create stage: apply "ask" (the pilot fills afterwards, §2.1); validate stage: mode "review", apply "delegate" when `decider` is "director" (else "ask");
//   rounds / participants / targets (incl. `targets.readers`) / limits / objective from the lineup. The preset is the family's: chapter-design | chapter-scripting | chapter-writing (and synopsis / book-overview for design).
```

There is **one** resolution, to `EditorialRunRequest`: the three families all run through the editorial engine (writing too, §5.4). `autopilotMappingOfTemplate` and the classic pipeline's review options (`options.readers`, `maxReaders`, `specialists`, `review.*`) are no longer fed from a squad: the classic chapter pipeline is not started from the app any more (§7.4).

### 3.6 The round in plain words (one source for the confirmation step)

```ts
// packages/engine/src/squads/describe.ts
export interface RoundDescription {
  title: string;                 // «Scripts · create», «Design · validate»
  lines: Array<{ role: "makes" | "discusses" | "votes" | "checks" | "decides" | "target" | "rounds" | "shortfall" | "then"; text: string }>;
  warnings: string[];            // «Anna is switched off in this book: skipped.»
  estimate: { calls: { min: number; max: number }; cost: { min: number; max: number; currency: string } | null; minutes: { min: number; max: number } | null; units: number };
  text: string;                  // the lines as one paragraph (for the Copilot, the MCP and screen readers)
}
export function describeRound(resolved: ResolvedLineup, roster: SquadRoster, input: { family: SquadFamily; units: number; language: string; estimate?: RoundEstimateInput }): RoundDescription;
```

The sentences are fixed templates in English and Italian (list in §10, key `squads.round.*`), filled with real names from the roster. Example (English, scripting-create, one chapter):

> **Scripts · create.** *Dante* (Ghostwriter) writes the Scripts, after *the Brainstormer*, 2 Provocateurs and 2 Guardians have discussed the scenes. Readers *Anna*, *Marco* and *Luca* each vote from 1 to 10 on every scene. The round is passed at a readers' average of **9.5** (at least 3 votes) and a Director's score of 8.5. Up to 3 rounds: in each, the scenes under target are written again. *Nora* (Director) judges each round. If the target is not reached the best version stays as a proposal for you. About 120–180 calls, ≈ 2.1–3.4 USD for this chapter.

The estimate reuses `estimateEditorialCalls` + `estimateEditorialCost` on the resolved request (`lineupToEditorialRequest` with a placeholder scope) × `units`, and the segments of §5.4 for the writing family (one materialize call per scene in round 1). Nothing is invented: a price that is not known is said («unpriced»), as everywhere.

---

## 4. The pilot: the autopilot as a pipeline

### 4.1 Plan

```ts
// packages/engine/src/autopilot/pilot-types.ts  (frozen by WP1; the logic is in pilot.ts, WP2a)
export const PILOT_PRESETS = ["step-by-step", "director-design", "auto-design", "auto-scripts", "auto-book"] as const;
export type PilotPresetId = (typeof PILOT_PRESETS)[number];

export interface PilotPlan {
  version: 1;
  /** Which stages run, and **which squad each of the six stages uses** (the lineup of that kind of the squad: `create` or `validate`). Chosen at creation, editable later (4.5). A stage that is off is skipped and its units are left as they are. Defaults: the book's default squad of the family (`_defaults.yml`). */
  stages: Record<PilotStageId, { on: boolean; squad: string }>;
  /** `end`: every unit is created, then every created unit is validated once (the default). `each`: a unit is validated and consolidated right after its create run, and the next unit builds on the approved one. One value for the whole plan, the three families. */
  validate: "end" | "each";
  /** Stop after this stage is over (null: go on to the end of the stages that are on). Stopping is always possible; resuming later is a normal start of the next stage. */
  stopAfter: PilotStageId | null;
  /** Stop before each stage that is on and ask («Step by step»). */
  confirmEach: boolean;
  /** One explicit consent of the author: the Director's approvals stand for his (the gate `synopsis-consolidated` is acknowledged by consolidating; `acknowledgeConsolidatedSynopsisGate`). Required to run any validate stage whose `decider` is `director` without a stop after it. Ticked only in the plan dialog, never by a preset. */
  directorMayApprove: boolean;
  /** The chapters it works on (all, or a chosen set: the old «Chosen units»). */
  chapters: "all" | number[];
  book: boolean;                                  // the description of the book (design)
  /** What happens to what exists, per environment (the old `existing`), and what to do when a design is not consolidated (`gating`). */
  existing?: ExistingContentOptions;
  gating: UpstreamGating;
  includeConsolidated: boolean;
  /** The author's prompt: the objective of every run (one-off). */
  prompt?: string;
  /** The cap of the whole pilot: it stops before the next call when reached; it is `options.budgetLimit` / `budgetTokens` of the autopilot (one mechanism). */
  budget: { maxCost?: number; currency?: string; maxTokens?: number };
  /** The lineups, resolved against the roster of the book **per unit, when the unit starts** (so that a change of squad reaches the next unit, 4.5); the last resolution is kept for the server (4.4). */
  resolved: Partial<Record<PilotStageId, ResolvedLineup>>;
  /** A compact copy of the roster taken at start (ids, names, enabled flags, `teamAccount` texts), so that an engine with no account data resolves the squads the same way (4.4). */
  roster: SquadRoster;
}
export interface PilotEditProblem { path: string; code: "stage-done" | "stage-running" | "unknown-squad" | "wrong-family" | "consent" | "invalid"; message: string }
```

Presets (`pilotPreset(id, input): PilotPlan`, pure; every preset takes the squads from the book's defaults and `validate: "end"`; the first three are what the author named):

| Id | Label (EN) | stages on | confirmEach | decider (from the squad's validate lineup) | stopAfter |
|---|---|---|---|---|---|
| `step-by-step` | **Step by step** — I confirm each stage | all six | **yes** | the lineups' | — |
| `director-design` | **Design with the Director, I decide the rest** | all six; the Director decides design, the others are set `decider: author` by the preset | after design | design: Director; scripting and writing: me | — |
| `auto-design` | **Everything on its own up to the Synopsis** | design-create, design-validate | no | Director | `design-validate` |
| `auto-scripts` | **Everything on its own up to the Scripts** | design + scripting (four stages) | no | Director | `scripting-validate` |
| `auto-book` | **The whole book on its own** | all six | no | Director | — |

A preset only fills a plan; the author edits every field («Customize»), and **if he chooses to do all six stages right away he also imposes the squad of each of the six** in the same dialog (each stage row has its squad selector; the defaults are filled, so the two-click path needs no choice). The default for a book with nothing done is `step-by-step`; the plan is remembered per book (`options.pilot`).

### 4.2 The state of the book, and the one function that says what to do next

```ts
export interface StageProgress {
  stage: PilotStageId;
  state: "off" | "blocked" | "todo" | "working" | "waiting-decision" | "partial" | "done";
  total: number;                   // units in scope (chapters; +1 for the description in design)
  done: number;                    // created: the unit has a created version (create) | consolidated (validate)
  proposals: number;               // waiting for a choice
  reason?: "upstream-open" | "upstream-decision" | "no-model" | "budget" | "frozen" | "nothing";
}

export interface PilotInput {
  plan: PilotPlan | null;
  progress: Record<PilotStageId, StageProgress>;            // `pilotProgress(view, plan)`, pure over the `EnvironmentView`
  autopilot: { status: AutopilotStatus; editorialReady: boolean; question: boolean; error: boolean; planGate: "synopsis-consolidated" | "plan-approved" | null; running: boolean; pausedBy: "author" | "limit" | "budget" | "server" | "stage-end" | "gate" | null };
  where: "browser" | "server";
}

export interface PilotAction {
  id: PilotActionId;
  stage: PilotStageId | null;
  label: { en: string; it: string };                        // 4.3: the only labels the pages show
  hint: { en: string; it: string };                        // one line: what it will do and why now (names «validated as it is created» when `validate: "each"`)
  count?: number;
}
export interface PilotNext { primary: PilotAction; secondary: PilotAction[]; headline: { en: string; it: string }; stage: PilotStageId | null }

export function pilotNext(input: PilotInput): PilotNext;   // pure; the ONLY source of the primary button
```

With `validate: "each"` the validate stage of a family has no separate sweep: its `done` follows its create unit by unit (a unit counts done when consolidated), the create stage's `continue-*` hint says «each chapter is validated as it is made», and the `validate-*` actions never appear.

Rules, in order (the first that applies wins):
1. An autopilot `error` or `question` → the engine's own (`retry`, `answer`), unchanged: `primary: { id: "handle-error" }`, the page shows its `ErrorPanel`/`QuestionCard`.
2. `running` → `primary: pause`; the headline names the stage and the unit in progress.
3. A planning gate waiting (`synopsis-consolidated`, `plan-approved`) → `approve-gate`.
4. The first stage of `PILOT_STAGES` with `on` and not `done`, *S*. If `plan.stopAfter` is *S* or before it and that stage is over → `plan-next`; if every stage that is on is done → `finished-plan` (or `finished-all` when all six are done).
5. For *S*, by `state`: `blocked` → `fix-upstream-*`; `waiting-decision` → `decide-*`/`review-*`; `todo`/`partial` → `start-*`/`continue-*`/`validate-*`; with `confirmEach` and the stage not yet confirmed the click on the primary is the confirmation, and the dialog explains the round.

### 4.3 The labels (the complete list; all other labels of the old band are removed)

| `PilotActionId` | When | English (button) | Italian (button) |
|---|---|---|---|
| `start-design` | design-create `todo` | **Start the design** | **Avvia il progetto** |
| `continue-design` | design-create `partial` | **Complete the design** (N chapters left) | **Completa il progetto** (mancano N capitoli) |
| `decide-design-director` | design-create done, drafts wait, decider director | **Let the Director decide the design** — N drafts | **Lascia decidere al Direttore il progetto** — N bozze |
| `decide-design-director-missing` | same, and entries still empty | **Let the Director decide the project and the missing chapters** | **Lascia decidere al Direttore il progetto e i capitoli mancanti** |
| `review-design` | decider author | **Review the N drafts in the Studio** | **Rivedi le N bozze nello Studio** |
| `validate-design` | drafts decided, entries not consolidated | **Validate and approve the design** | **Valida e approva il progetto** |
| `start-scripts` | scripting-create `todo` | **Start the Scripts** (N chapters) | **Avvia gli Script** (N capitoli) |
| `continue-scripts` | `partial` | **Continue with the Scripts** (N left) | **Continua con gli Script** (ne mancano N) |
| `decide-scripts-director` / `review-scripts` | proposals wait | **Let the Director choose the Scripts** / **Review the Scripts** | **Lascia scegliere al Direttore gli Script** / **Rivedi gli Script** |
| `validate-scripts` | scripting-validate `todo` | **Validate and approve the Scripts** | **Valida e approva gli Script** |
| `start-writing` | writing-create `todo` | **Start writing the chapters** (N) | **Inizia a scrivere i capitoli** (N) |
| `continue-writing` | `partial` | **Continue writing** (chapter K of N) | **Continua a scrivere** (capitolo K di N) |
| `validate-writing` | writing-create done, validate on with `validate: "end"`, chapters created and not approved | **Validate the chapters** | **Valida i capitoli** |
| `resume-after-pause` | the author paused; no stage logic applies | **Resume — <stage in progress>** | **Riprendi — <fase in corso>** |
| `fix-upstream-design` | Scripts need an approved design | **Approve the Synopsis first** | **Approva prima la Sinossi** |
| `fix-upstream-scripts` | writing needs approved Scripts | **Approve the Scripts first** | **Approva prima gli Script** |
| `approve-gate` | planning gate | **Approve the plan** (existing) | **Approva il piano** |
| `retry` | error | **Retry** (existing) | **Riprova** |
| `plan-next` | plan over | **Choose what comes next** | **Scegli cosa viene dopo** |
| `finished-all` | all six done | **The book is written and approved** → *Open the result* | **Il libro è scritto e approvato** → *Apri il risultato* |

Secondary actions (never more than three, always the same three families): **Review it myself in the Studio / Scripting / Writing** (opens the stage's page), **Change the plan or the squad** (opens the plan dialog, §4.5), **Run only one chapter** (the old «Run ▾ → one chapter»; «one step» is moved under *More ▾*). The word **Resume** is used only for `resume-after-pause`, and always followed by the stage.

The headline replaces «Round finished» and the pill of the band: *Design created: 37/37 · waiting for validation* (EN), *Progetto creato: 37/37 · in attesa di validazione* (IT); the stage chips are on the page (§7.1).

### 4.4 How the pilot runs (engine)

The pilot is the existing **campaign** (`AutopilotEditorial.selection`, `advanceEnvironmentSelection`) with these changes. All of the three families run through it, **and no longer through the classic chapter pipeline**.

- **Stages, not phases.** `EnvironmentRunInput` is **replaced** (no shim; an autopilot state with a selection in the old shape is refused cleanly by the state `version`): `phases` → `stages: PilotStageId[]` (the ones on), `phaseRequests`/`request`/`decision` removed (the lineups say it), `validate: "end" | "each"` added; `existing`, `gating`, `includeConsolidated`, `prompt`, `chapters`, `book`, `language` stay. `EnvironmentSelection.next: PilotStageId[]`, `phase?: PilotStageId`.
- **Lazy runs: unit by unit.** Today `prepareEnvironmentRuns` creates the run files of a whole phase at planning time. The pilot plans the stage (the list of units and what will happen with each, as now) but **creates each unit's run when its turn comes** (the previous unit's run, fill and maintenance are over): `EnvironmentSelection.units: Array<{ stage; ref; chapter?; status: "pending" | "running" | "created" | "validated" | "held" | "failed"; runId? }>` replaces `runs`/`proposals` bookkeeping. This gives (a) the sequential context of §2.1, (b) the editing of 4.5 (a squad changed now is used from the next unit), (c) a stop at any unit boundary. Estimates are unchanged (they are over the plan).
- **After each create run:** the fill (§2.1), and for writing the maintenance refresh; with `validate: "each"`, the unit's validate step (§5.2) before the next unit.
- **After the last unit of a validate stage:** `consolidateApproved(store, selection, done)` consolidates what the Director approved (4.3 / §5.2). A stage that ends gives `{ stop: "stage-end", stage }` when it is `stopAfter` or the plan has `confirmEach`: the autopilot pauses with kind `stage-end` (replacing `editorialReady`'s generic stop; `summary.stoppedAt = { stage, counts }`) so every page can say what finished.
- **Budget.** `plan.budget` is written to `options.budgetLimit` / `budgetTokens` at start (the engine's one mechanism); a lineup's `limits` still bound each run. When it is reached the run pauses with the existing `limit`/`budget` reason and the headline says where («Stopped by the budget in Scripts, chapter 14 of 37»). The start dialog shows `estimatePilot(plan, view)` per stage and in total against `budgetOutlook`.
- **Consent.** `directorMayApprove` is required (`needs-consent` hold) for a validate stage whose `decider` is `director` that is not followed by a stop (`stopAfter` or `confirmEach`).
- **Snapshot.** When a unit starts, the host-independent engine resolves the lineup from the roster it was given at start (`plan.roster`, a compact copy: names, ids, enabled flags, `teamAccount` texts) and records `plan.resolved[stage]`; a personal server therefore needs no squad file, no account data and no profile lookup beyond the book's own files. The squads themselves are also in the book (git), so a squad edited on another device reaches the server's next start.
- **No classic chapter pipeline.** The Writing stages do not call the classic plan → scenes → write → readers → specialists → Director → repairs pipeline (§5.4 says what is reused and what is rewritten). The classic code stays in the engine for the book-level review (`book-review`, `bookRound`, the stall consultation) and for books started by it, but **no page of the app starts it any more** (§7.4); deleting it is a follow-up.

### 4.5 Editing the plan while it is stopped or running (author decision 5)

The plan is changeable at any time through one function, used by the plan dialog, the NextActionCard and the Scripting/Writing launchers:

```ts
export interface PilotEdit { stages?: Partial<Record<PilotStageId, { on?: boolean; squad?: string }>>; stopAfter?: PilotStageId | null; validate?: "end" | "each"; confirmEach?: boolean; chapters?: "all" | number[]; budget?: PilotPlan["budget"]; directorMayApprove?: boolean }
export function applyPilotEdit(plan: PilotPlan, edit: PilotEdit, progress: Record<PilotStageId, StageProgress>, running: PilotStageId | null): { plan: PilotPlan; problems: PilotEditProblem[]; effect: Array<{ stage: PilotStageId; from: "now" | "next-unit" | "next-stage" }> };
// AutopilotSession.updatePilot(edit)   (browser session and `PATCH /api/v1/books/:id/autopilot/pilot` on the server)
```

Rules: a stage that is **done** cannot be switched or re-squadded (to redo it, start a new plan on those units); a stage **not started** takes any change (`next-stage`); the stage that is **running** takes a new squad **from its next unit** (`next-unit`; the unit in progress finishes with the squad it began with, and the run page says which squad made each unit) and cannot be switched off while a unit is in progress; `stopAfter` can always be set to any stage not yet over, including «none»; `validate` can be changed until the validate stage has started (a switch from `end` to `each` while create units are done leaves them for the end sweep; from `each` to `end` leaves the validated ones validated: the end stage processes every created unit not yet consolidated); `chapters` can grow (new chapters are queued after the current ones) but a chapter already created is not removed; the consent is only ever set by the author. The edit is written to `options.pilot` in one commit with the state, and a stopped pilot can be resumed with the new plan (`resume-after-pause` / the stage's own `start-*` label). «Stop at an earlier stage and resume later» is the same operation: set `stopAfter`, or just pause, and later edit and continue.

## 5. What each stage does in the engine (new work)

### 5.1 `targets.readers`, the readers' gate (editorial engine)

```ts
// EditorialRunRequest.targets / EditorialTargets
targets?: { score?: number; criteria?: Record<string, number>; readers?: { average: number; minVotes?: number } }
```
`approved()` (`editorial/planner.ts`) gains: «the round's readers' average (the mean of the valid readers' overall votes for the round's version — each reader's `score`, or the mean of its criteria when it voted per criterion) ≥ `average`, with at least `minVotes` valid votes (default 1)». An unknown average never approves (as an unknown score). A round where the readers did not read (`readerRounds`) cannot approve when `targets.readers` is set: it is read again in the last round (the planner schedules the reading, as the criteria gate already does via `editorialRoundCriteria`). `editorialCriteriaShortfall`'s sibling `editorialReadersShortfall(state, round)` produces the text («The readers' average is 9.1; the target is 9.5») given to the Director for the next round and shown in the run. Config: `resolveEditorialConfig` validates 1–10 and `minVotes ≤ participants.readers.length`. The estimate counts the extra reading round when needed. Resolved into `EditorialRunConfig.targets.readers` and shown on the run page.

### 5.2 The validate plan (stages `*-validate`, and the validate step of `each`)

`pilotStagePlan(input, "design-validate", view)` and the other two are one planner with a family table. Over the **units created in the plan and not yet consolidated** (held units keep their reason):
1. **Decide the proposals.** For design, if Synopsis drafts wait and the lineup's `decider` is `director`: `resolveSynopsisDrafts({ by: "director" | "director-brainstormer" })` (a Brainstormer in the validate lineup means the second); for Scripts and prose, `resolveProposals` of §5.3. If `author`: the stage stops `waiting-decision` and the page leads to the Studio / Scripting / Writing.
2. **The validation run(s).** Design: **one book-wide** `synopsis` run, mode `review`, scope book, apply `delegate` when `decider: director` (else `ask`) — with `validate: "each"`, one `chapter-design` `review` run per entry right after its create. Scripting: one `chapter-scripting` `review` run per chapter. Writing: one `chapter-writing` `review` run per chapter. Each is `lineupToEditorialRequest` of the validate lineup; the objective names the later units that exist and asks the Director to preserve what they rely on (§2.1).
3. **Consolidate** (`consolidateApproved(store, selection, done)`): for each run `approved` (the Director's score and the readers' gate both reach the targets, nothing blocking), consolidate the units it covers by `director`/`author`, `how: pilot:<stage>`. A run `completed_proposed` / `needs_human` leaves its units as they are and the stage `partial` with reason `below-target`, **or**, with the lineup's `onShortfall: "accept-best"`, the Director's decision on the best version is requested once more (`forceFinalDecision`) and its verdict is the approval, recorded with `shortfall: true` in the consolidation note (never silent). A writing approval also freezes the chapter (§2.2).

### 5.3 The Director chooses for Scripts and prose

Generalise `resolveSynopsisDrafts` without duplicating: `resolveProposals({ level: "design" | "scripting" | "writing", by, candidateIds?, rest? })` in `editorial/versions/resolve.ts`; `resolveSynopsisDrafts` becomes the `design` case. For `scripting`: for each chapter with a proposed Script candidate (the newest; older are `superseded`), the Director compares the active Scripts and the candidate scene by scene (blind: A/B), may choose per scene (`partially_applied` exists in `SCRIPT_CANDIDATE_STATUSES`), applied with the author's own checks (`promoteScriptCandidate`: locked blocks (`lostLockedBlocks`), stale scenes, consolidated scenes stay). For `writing`: whole-chapter choice with `promoteWritingProposal`. `AutopilotSession.resolveProposals` and the server route `POST /api/v1/books/:id/autopilot/resolve` get `level` (default `design`, so the existing call stays valid). The «Let the Director choose» card of the Copilot and of the Scripting/Writing pages call the same function.

### 5.4 Writing with the full squad (author decision 5): the route, with the evidence

The writing create stage must call the whole room: the Ghostwriter writes, the Brainstormer, Provocateurs and Guardians challenge, the readers read blind, the auditors check, the Director decides. Two routes were measured against the code.

**Route A — the editorial engine's `chapter-writing` (chosen).** `EDITORIAL_PRESET_DEFINITIONS["chapter-writing"]` already has `defaultRoles: WRITING_ROLES` = ghostwriter, brainstormer, provocateur, guardian, reader, auditor, director (`editorial/presets.ts:57`), the full round (materialize → review → counter → decide), readers' independence, per-round Director decisions, checkpoints and run files, estimates (`estimateEditorialCalls/Cost`), and the autopilot **already drives it** as a task (`AutopilotTaskKind "editorial"`, the campaign queue; the selective Writing phase already runs `chapter-writing` `rewrite` for written chapters). A `draftOnly` writing unit already covers a chapter that exists only as drafts **or Scripts** (`writing/units.ts:143`), and `finalize.ts` already writes a prose proposal for such a chapter (`draftOnly` branch), whose use gives it its first final (`promoteWritingProposal`) and queues the AI refresh of the summaries in `editorial/maintenance.yml` (`writing/derived.ts`, `refreshWritingMaintenance`).

**Route B — extend the classic pipeline to call the room.** The classic chapter pipeline is `autopilot/runner.ts` (2,324 lines) + `tasks.ts` (2,698) over `AutopilotState.plan` (`PlannedChapter`, scenes, review cycles, participation ledgers, `pendingReviews`). Calling a room from it means new task kinds in the planner, new state, new prompts, a parallel reimplementation of the rounds, the readers' independence, the checkpoints and the estimate that the editorial engine already has, and keeps **two** machineries for the same job (the author's rule is one). It would also not give design and scripting a Director-decided, unit-by-unit shape for free.

**Decision: Route A**, because it is smaller (new code is concentrated in four places, below), safer (it reuses a loop that already runs three environments), and uniform with design and scripting (one machinery, one set of lineups, one set of estimates).

**What is new for Route A (WP2b-2):**
1. **The Script as the source of the prose** (`editorial/material.ts`): for a `chapter-writing` run on a `draftOnly` unit, the version starts from the chapter's **consolidated Scripts** read through the Scripting's safe brief (`writingScriptSource`, as `requestGhostwriterProposal` does: never the raw file, the writer-only truths guarded, the secrets' forbidden words checked), and the scene skeleton of the version is the Scripts' scenes (keys, titles, order). Mode `create` is allowed for it. Without Scripts the draft (`draftBase`) or the Synopsis entry is the source, as today.
2. **Segmented materialize** (`editorial/segments.ts`, hooked in `steps.ts` by WP1's hook, §9.1): in round 1 the Ghostwriter writes **scene by scene** (one call per scene, each seeing the scenes already written in the version, with the scene brief and the ghostwriter profile — the prompt and context builders are **extracted from `writing/request.ts`** into a shared module so the Writing's quick path and the editorial run use the same code); in later rounds it edits the whole version with the existing quote-based edits. Segmenting removes the single-call output limit (`PAYLOAD_PROSE_MAX` 60,000 characters; a long chapter in one reply would be cut) and keeps the quality of the classic one-scene-at-a-time writing.
3. **The fill** (`autopilot/pilot-writing.ts`): after the run, `promoteWritingProposal` of the run's proposal as the chapter's first final (the working text, not consolidated, `by: autopilot`, `how: pilot:writing-create`); then `refreshWritingMaintenance` for the chapter (summaries, resumes, story state; `plot.md` is rebuilt by the promotion). The scene summaries the Writing's quick path gets from `GHOSTWRITER_SCENE_TOOL` are asked in the same scene call (segmented materialize reuses that tool) so the refresh has less to do.
4. **`PILOT_CAPABILITIES`** (`autopilot/pilot-types.ts`): `{ writingCreateRoom: boolean }`, so the app tells the truth when it is off (see the fallback).

**What is reused from the classic pipeline, and what is not.**

| Classic part | Fate |
|---|---|
| Chapter close: summary, recap, story so far, `plot.md` (`consolidate` task) | **Reused as functions**: `promotionDerivedChanges` + `refreshWritingMaintenance` (`writing/derived.ts`, `writing/maintenance.ts`) do the same deterministically + one AI call per summary; `story-so-far.ts` helpers stay for the classic code |
| Scene plan from consolidated Scripts | **Reused as the idea, rewritten**: it is the Script-source of item 1 (no plan call when Scripts exist; without Scripts the version's scene list comes from the entry/draft as the editorial prose run does today) |
| Frozen chapters and frozen-edit detection (`frozen.ts`, `freeze` step) | **Reused**: the pilot freezes an approved chapter with the same writer; the detection of the author's later edits is the existing one |
| Repairs (per-scene fixes of accepted findings) | **Replaced** by the editorial loop: the Director's instructions and the quote-based edits of the next round |
| Readers (blind), specialists, wildcards-rating, Director review | **Replaced** by the editorial roles (`reader`, `auditor`, `provocateur`/`guardian`, `director`) in the create/validate lineups |
| Per-scene write loop (`write` task), scene plan (`scenes`), `plan`, `concept`, `replan` | **Not used** by the pilot (the segmented materialize replaces the write loop; design-create replaces concept/plan) |
| `final` (judgement of the whole book), `book-corrections` | **Kept** as the book-level review, outside the six stages |
| Budget caps, retries, checkpoints, publish modes, handover | **Reused** (they belong to the autopilot session, not to the pipeline) |

**Risk and fallback.** This is the highest-risk work (it changes how the first prose of a book is made, in a new place). It is split in two packages. **WP2b-1 (the fallback, ships first, must be in the first release):** `writing-create` uses the Ghostwriter's own request (`requestGhostwriterProposal`, one call per scene, `source: "script"`, `target: "final"`, the Writing's quick path) followed by the same fill and refresh; `writing-validate` is the **full squad** through the existing `chapter-writing` `review` run on the now-written chapter (the engine's present path for written chapters). With `writingCreateRoom: false` the six stages all exist and all honor their squads: the create lineup's Brainstormer, Provocateurs, Guardians, readers and auditors are **not called** in the writing create, and `describeRound` says so in a warning line («In this version the chapters are first written by the Ghostwriter alone; the room reviews them in the validation»), and the squad editor shows the same note on the writing create lineup. **WP2b-2 (full squad in the create)** flips `writingCreateRoom` to `true`; nothing in the site changes. If WP2b-2 slips, the first release ships with the fallback: the pilot still honors the six stages, `validate: "each"` and `"end"`, per-stage squads and plan editing.

### 5.5 Not in the first release
Writing/prose per-scene votes in the editorial reader reply (Scripts have them, §6); a squad per chapter; account-level squads; several Directors; Researchers per stage beyond the `researcher` flag; deleting the classic chapter pipeline; `discuss-first` flow for `chapter-writing`.

## 6. The Scripts: the readers' vote and «every scene improved»

**Vote on the Script.** The readers of a `chapter-scripting` / `scene-scripting` run already read with the Script rubric; the vote is shown everywhere a Script version is shown:
- `ScriptingChapterView` (engine `script/view.ts`) gets `score: { readers: { average: number | null; votes: number; target?: number; round: number } | null; director: number | null }` for the active Scripts, and each proposal (`ScriptCandidate` view) the same, read from the run that made it (`candidate.run`).
- The page shows it as a badge on the chapter header and on each proposal («Readers 8.7 · 3 votes · Director 8.5»), and in the compare view; the existing `ScriptEvaluations` stays the detail.
- The direct «Ghostwriter alone» generation has **no vote** and says so; a button **Ask the readers** (existing `ask("readers")`, now a visible secondary button) gives one.

**Per-scene votes and polish.** Today a reader votes once per version. Change the reader's Script reply (`EDITORIAL_SCRIPT_READING_TOOL`, `readScriptReadingReply`) to also carry `scenes: Array<{ key: string; score: number; weakness?: string; wish?: string }>` (one entry per scene key of the version; a scene the reader leaves out is asked again, never invented, as for criteria). The round machinery then does what the author asked, round by round:
1. After the readers vote, the engine computes for each scene its readers' average (`sceneVotes`), and the weakest scenes against the target (`target.readers.average`).
2. The Director's decision receives them as a block («Scene 3: 7.8 — the readers: the staging is flat; wish: a clearer obstacle») and its `instructions` are asked **per scene** for those under target and, for the others, `preserve`.
3. The next round's materializer (the Ghostwriter) is told: rewrite only the scenes listed, keep the others exactly (`SCRIPT_GHOSTWRITER_RULES` gets this rule; a scene not listed is carried unchanged byte for byte, so the cost of later rounds falls).
4. The run ends `approved` when every scene reaches the target (default: the chapter's average and no scene below `target.readers.average − 1`; configurable by `target.criteria`), else after `rounds` it ends as the lineup's `onShortfall` says. The run page shows the per-scene score per round (a small table, «Scene · round 1 · round 2 · round 3»).
Where the polish happens: **inside the create run** (the rounds of the create lineup improve every scene until the target or the rounds end) and again, lighter, in the validate run (one or two rounds that fix only what the readers' gate finds). Per-scene votes for the prose (the same machinery at level `writing`) are **not** in the first release: the writing rounds use the whole-chapter votes and the Director's quote-based edits.

---

## 7. Site: where it lives

### 7.1 Autopilot page (`pages/AutopilotPage.tsx`, `components/autopilot/**`)

Replace, in this order, the top of the live page (the control band stays, slimmed):
1. **`PilotPanel`** (new, `components/autopilot/pilot/PilotPanel.tsx`): the plan's name and preset («Step by step»), **six stage chips in three groups** — `Design [create 37/37] [validate 0/37]`, `Scripting [create 0/37] [validate 0/37]`, `Writing [create 0/37] [validate 0/37]` — each chip a link to its page, a state icon (off, todo, working, waiting, done, blocked), and the stop marker «stops here» on `stopAfter`. It **replaces** the «Where we are» tabs of `ProgressPanel` (one data source: `pilotProgress`) and the generic `Round finished` pill. A button **Plan** opens `PilotPlanDialog`.
2. **`NextActionCard`** (new, replaces `EditorialReadyCard` as the owner of the stop; the Director's chooser dialog `ResolveProposalsDialog` is reused as the confirmation for `decide-*-director`): headline from `pilotNext.headline`, a sentence from `primary.hint`, the **primary button** (the label of §4.3), up to three secondary actions, and the collapsed **«How this stage will run»** disclosure containing `RoundExplainer` (§8) with a *Change squad* select. Example at the state of the screenshots: *«Design created: 37/37. The Director can now decide the drafts and approve the Synopsis (readers vote; it passes at 9.0).»* — **[Let the Director decide the project and the missing chapters]** — *Review the 37 drafts in the Studio* · *Change the squad*.
3. The band (`AutopilotControlBand`, `RunGroup`, `QuickCommands`): the main button is `pilotNext.primary`'s label (no fixed «Resume the autopilot»); `Run ▾` is renamed **Run only… ▾** (one chapter · one step · until the next stop); the unexplained hint under the button is removed. The dock (`AutopilotDock.tsx`), the hub card (`hub/BookCard.tsx`) and the status line (`BookStatusLine`) read `pilotNext.headline` instead of `roundDone.next`. `autopilot.roundDone.*` texts and `editorialRound.ts`' `editorialReady` UI use are removed (the engine's `editorialReady` code stays as the reason of a stop that is *not* a pilot's: an old-style run).
4. **Needs you** (`environment/needsYou.ts`): new item kind `{ kind: "pilot"; action: PilotActionId; label; href }` shown first when the pilot waits on the author (`waiting-decision`, `confirmEach` stop, `blocked: upstream`), e.g. «Scripts: 0/37 — start them»; the counts of `drafts`/`approve` stay and link to the Synopsis.

**Configuration** (`pages/AutopilotSettingsPage.tsx`, tabs in `config/ConfigTabs.tsx`): tab **Chosen units** → **Pilot plan** (`#autopilot-pilot`, the same form as `PilotPlanDialog`, with units, `existing`, `gating`, `includeConsolidated`, prompt, budget); tab **Review** keeps only the **book-level review** (book round, stall consultation `wildcards`) — its chapter fields (target, rounds, readers' rounds, readers' target, `TemplateChooser`) move to the writing squad and are **removed** (one source of truth: `options.review` is derived at start). **Profiles** becomes a read-only list of «who is fielded now» with links to Team. Overview keeps the brief, the budget cap (now the pilot's), readers/specialists **removed** (squad), «Where it runs», Publishing (GitHub mode), Resume, AI calls, Rules, Danger zone. The deep links `?units=…&phases=design|scripting|writing` from the Synopsis keep working: they open the plan dialog with those chapters and the two stages of that family on, the rest off.

### 7.2 Scripting and Writing pages

- `ScriptingChapterPage` toolbar becomes: **[Write the Scripts with the squad]** (primary, opens `SquadRoundDialog` for family scripting), **Quick: Ghostwriter alone** (the present `GenerateScriptsDialog`, renamed, with a one-line note «No discussion, no readers: a proposal to compare»), **Ask the readers**, **Approve** (unchanged), and **More** (Director's opinion, persistent instructions). The hub's action becomes **Write the Scripts of every chapter with the squad** (`ScriptingHubActions`); it is enabled when the design of the chosen chapters is consolidated *or* the squad's gating says otherwise (and then explains).
- `SquadRoundDialog` (new, `components/squads/SquadRoundDialog.tsx`): the **two-click path**: it opens already showing the default squad's `RoundExplainer`, the scope («this chapter» / «the N chapters without Scripts» / chosen), an optional prompt, a **checkbox «Then validate with the validate squad and approve if it passes»** (on if the book's pilot plan has the validate stage on), the estimate against the budget, and **Start**. A select **Squad** lists the family's squads («Complete — default», «Light», «Minimal», the author's) and re-renders the explainer; **Customize…** opens the squad editor in a new tab/sheet. Starting it creates a one-stage pilot plan (create, optionally validate, `chapters` = scope, `stopAfter` set) and starts the autopilot with it (browser or server as the book is set), so the Scripting page and the Autopilot are the same machinery and the run shows in the Autopilot page.
- `WritingChapterPage` / `WritingHubPage`: same: **Write the chapter with the squad** (writing family; one-chapter pilot) beside the existing **Quick: Ghostwriter proposal** (`runGhostwriterRequest`, `writingProposals.ts`), and the same score badges (the readers' average and the Director's score of the `chapter-writing` run that made the version).
- The Studio's `EditorialRunDialog` gets a top block **Squad**: a select of the squads of the run's family and `RoundExplainer`; picking one fills rounds/participants/targets/limits (what the *Preset* radio group does today), and every existing section is under **Customize** (collapsed by default, expanded if the author already edited something). The *Preset* group (`editorialRuns.dialog.preset`) is the **kind of work** (unchanged); the old *Run presets* templates group is removed.

### 7.3 Team (`components/layout/bookMenu.ts`, `Sidebar.tsx`, `pages/TeamHubPage.tsx`, new `pages/SquadsPage.tsx`)

- **Menu.** The Team entry becomes an **expandable group**: the row **Team** (the overview) and its sub-links **Squads**, Director, Brainstormer, Ghostwriters, Researchers, Provocateurs, Guardians, Auditors, Evaluation style, Simulated readers (the current `members`, promoted to real sub-rows, plus `{ id: "squads", href: "…/team/squads" }`). The sub-rows indent under the row, the chevron toggles, the group is open when the current page is the hub or a member (the logic `ownsSubpages`/`members` already has) and its state is remembered per book. The Squads row is shown first. `bookMenuGroups` stays the single model for the sidebar, the hub, `PageTrail`, `QuickJumpDialog` and the mobile drawer (so the new rows appear in «Go to…» too).
- **Hub.** The four sections stay as the *general view*. Each card gets a second line **«Active on this book»** from `teamActive(bookId)` (pure, `team/active.ts`): Director — «Nora · approval score 8.5»; Brainstormer — «the main Brainstormer»; Ghostwriters — «Dante (the book's), 2 others»; Researchers — «2 on»; Provocateurs — «5 on (2 in the default squads)»; Guardians; Auditors; Evaluation style — «scale 1–10»; Simulated readers — «6 on: Anna, Marco, Luca…». A new first section **Squads** shows the **six stage cards** (three families × create/validate) with the default squad's name, a one-line description (`describeRound(...).text` truncated), **Change**, **Edit** and **Use for the autopilot** (set as default), and the link **All squads**.
- **Squads page** (`/app/books/:bookId/team/squads`, master-detail like the old presets page): list by family; selecting shows the editor; **New squad** (from a built-in or blank), **Duplicate**, **Delete**, **Set as default for the family**; the built-ins are read-only (Duplicate to edit). Editor: top, *name*, *description*, *family*; two tabs **Create** and **Validate**; each tab has **Who**: Director (read-only chip → Director page), Brainstormer (select), Ghostwriter (select), Provocateurs / Guardians / Auditors (multi-selects of the *enabled* members with a **room** shortcut: «Creative room», «Pre-mortem», «Defence» from `TEAM_ROOM_PRESETS`), Readers (**Choose by number** [3] or **Choose by name** list, with the personas' taste line), **Rounds** (count, up-to/exact), **Passes at** (readers' average, minimum votes, Director's score) and for validate **Who decides** (Director / me) and **If it does not pass** (Stop and tell me / The Director accepts the best); **Advanced** (collapsed): Guardians answer the Provocateurs, readers' rounds, Researcher, per-criterion targets, limits (calls, money, minutes), the squad's objective. The right/bottom **`RoundExplainer`** updates live; problems from `validateSquad` appear next to their field. **No profile editing here**: each chosen member is a chip with a link («Edit Dante's profile») to its own page; a profile that is missing or switched off is a warning with the link to switch it on. The page is the same on a phone: one column, the lineup fields in accordions (**Who / Rounds / Passes at / Advanced**), the explainer as a sticky collapsible bar at the bottom («How the round will run ▴»), multi-selects as full-height sheets, and 44 px targets.
- Saving writes `editorial/squads/<slug>.yml` through the book's store (`squadChanges`) with the usual save bar and unsaved-changes guard (`useRegisterPageSave`).

### 7.4 What moves out of the places of F7
Run presets page, route, nav row, account storage, `TemplateChooser`, `templateAutopilot.ts`: removed. Configuration Review's chapter fields and Overview's readers/specialists: removed (squad). `SelectiveRun` is replaced by the pilot plan form. **No page starts the classic chapter pipeline any more**: the Start/Resume of the old plan, the readers/specialists/review settings that fed it, and the Configuration's «Run» entry points are replaced by the pilot; the book-level review (`bookRound`, stall consultation) stays on the Review tab. The Scripting dialog stays as the quick path. The Director page keeps `approval_score` and `max_review_rounds` (they are the defaults the writing squad inherits when it says «the Director's»; the squad's target may override per stage).

**As built (cleanup after WP5).** The Configuration starts nothing any more: the Start / Resume / «Write the new chapters» button, the classic switches (readers react to the plan, specialists, fill the Synopsis with the plan, chapters per session) and the classic whole-run estimate (`RunPreview`, `FormRunEstimate`) were removed; the Save bar also serves a book that never started (`configure` creates the state, with no brief: the Synopsis owns it). **Kept, because the pilot does not cover them:** the readers' switch and number, the review policy and the money/token caps (the book-level review campaigns and the stall consultation read `options.review`, `options.readers`, `options.maxReaders`; the caps are the same mechanism as the plan's budget), «Pause after every chapter» (the run loop still honours it after a consolidated chapter), the frozen-chapter policy, «What already exists», publishing, resume after a restart, AI calls, rules. The plan dialog now shows the full `BudgetOutlook` (with «Raise the budget»). The engine's classic chapter pipeline and its band fallback («Resume» for a book started classically, `PlanApproval`, `PlanningContinuationDialog`) stay for books started by it. Vocabulary: the configurations are **editorial squads** (IT «squadre editoriali»); «Team» (IT «Squadra») is the group of members.

---

## 8. The explainer card and the flows

**`RoundExplainer`** (`components/squads/RoundExplainer.tsx`): props `{ bookId, stage: PilotStageId, squadId, units, compact? }`. It loads the roster (`loadSquadRoster(bookId)`, host-side, from the same stores the member pages use), resolves (`resolveSquadLineup`), describes (`describeRound`) and renders: a title, the `lines` as a list with one icon per role, warnings in amber, and the estimate as one line with the budget outlook (`budgetOutlook`: fits / may stop / stops). One component in four places: the Autopilot `NextActionCard`, the plan dialog (one explainer per stage on), the Scripting/Writing `SquadRoundDialog`, the Studio launcher, and the Team hub's cards (compact). It is a `section` with `aria-labelledby`, the lines a real list, the estimate `role="status"`.

**Two-click flows.**
- *Design, nothing configured*: Autopilot → **Start the design** → dialog shows the default squad round and **Start** (2 clicks). Then **Let the Director decide the project and the missing chapters** → dialog (the existing `ResolveProposalsDialog` text, plus the readers' vote and the approve step) → **Start** (2 clicks). Then **Start the Scripts**, **Validate…**, **Start writing…**: each 2 clicks.
- *All at once*: the plan dialog → preset **The whole book on its own** → consent checkbox → shows the stages and the total estimate against the budget → **Start** (3 clicks). The same on a personal server (Where it runs), with the usual consents.
- *Scripting page*: **Write the Scripts with the squad** → **Start** (2 clicks).

**Plan dialog** (`PilotPlanDialog`, the same component for creating the plan and for editing it, §4.5; finished stages are shown locked): the preset chooser at the top (five cards, each with one sentence); then **the six stages as rows, collapsed by default** (so the two-click path never opens them): each row has the stage name and its counter, a switch, a **squad selector** (the squads of the family; the book's default pre-selected, the other squads of the family listed, «Edit squads…» links to the Team page) and, when expanded, its `RoundExplainer` (the round in words, the estimate); the **stop after this stage** marker as a radio across the rows; **«Validate: at the end (all the chapters, then the approval) / right after each chapter»** (`validate: "end" | "each"`, the default `end`, one switch for the three families); «Ask me before each stage»; chapters («All» / «Chosen…»); the budget field with the estimate of the whole plan against `budgetOutlook`; the consent checkbox («The Director will approve in my name and the autopilot goes on without asking»); **Start** (or **Save the plan** when it is only edited). Advanced (collapsed): existing-content policies, gating, include consolidated, prompt. While a stage is running its squad selector says «from the next chapter».

**Stop and resume with a different squad (the flow).** The pilot is paused at a stage end (or by the author, or by the budget); the card says what finished and shows **Change the plan or the squad**; the dialog edits the stages not started (and the running one from its next unit); **Resume — <stage>** or the stage's own button continues with the new plan. The explainer of the stage in the card shows the squad that will be used.

**Mobile.** The stage chips wrap in a 3×2 grid; `NextActionCard` is full width and its primary button is `h-11`; the band keeps its bottom bar (`BottomBar`) with the primary action only (`Run only…` and `More` in a sheet); `PilotPlanDialog` is a full-screen sheet with the stages as an accordion; the explainer is collapsed to its first line with «Show the round».

---

## 9. Engine, server, protocol

### 9.1 Engine (`narrarium-engine`, next minor: `0.2.0`, because the selection format changes)
- New `src/squads/` (`types.ts`, `stages.ts`, `builtins.ts`, `store.ts`, `resolve.ts`, `describe.ts`, `validate.ts`, `index.ts`, tests), exported from `narrarium-engine`; `autopilot/pilot-types.ts` (the types of §4: `PilotPlan`, `PilotInput`, `PilotNext`, `StageProgress`, `PilotEdit`, `PILOT_CAPABILITIES`, `FamilyStageDriver`).
- `editorial/config.ts`, `types.ts`, `planner.ts`, `rubrics.ts`, `estimate.ts`: `targets.readers`; `editorialReadersShortfall`; `EditorialRunConfig.targets.readers`. **`editorial/hooks.ts`** (new, WP1) and the **one** edit of `editorial/steps.ts` that calls it: `registerPayloadHooks(kind, hooks)` with `EditorialPayloadHooks { readerTool?(base); readReader?(value, reader); directorBlock?(state, round); materializerRules?(config, round); materializeSegments?(ctx) }`, so that the Scripts' per-scene votes (WP3) and the prose segments (WP2b-2) plug in **without anyone else touching `steps.ts`**.
- `editorial/templates.ts`: **removed**; the built-in lineups are in `squads/builtins.ts`; `EDITORIAL_TEMPLATE_*`, `editorialTemplateRequest`, `normalizeEditorialTemplate`, `validateEditorialTemplate`, `placeholderEditorialScope` move (the last, used by the estimate, to `squads/resolve.ts`).
- Pilot (WP2a): `autopilot/pilot.ts` (presets, `pilotProgress`, `pilotNext`, `applyPilotEdit`, `estimatePilot`), `autopilot/pilot-fill.ts` (the fill for design and Scripts), `autopilot/environment-runs.ts` (stages, lazy per-unit runs, validate planners for design and scripting, `consolidateApproved`), `autopilot/session.ts` (`updatePilot`, `resolveProposals` with `level`, stage-end pause, `summary.pilot`), `autopilot/state.ts` (normalise `options.pilot`; state `version` bump), `editorial/versions/**` (the generalised chooser), `editorial/consolidation/**` (`by`/`how` values).
- Writing (WP2b-1/2): `autopilot/pilot-writing.ts` (the writing `FamilyStageDriver`: plan, create, fill, maintenance refresh, validate, freeze, `resolveWritingProposals`), `editorial/material.ts` (Script source), `editorial/segments.ts`, `writing/scene-prompt.ts` (extracted from `writing/request.ts`, shared by the quick path and the segments).
- Scripting (WP3): `script/editorial.ts`, `script/view.ts`, `script/prompts.ts`: per-scene votes through the hooks, scores in the view.
- `ENGINE_VERSION` and `package.json` together, `README` and `docs/`.

### 9.2 Personal server (`narrarium-server`, next patch)
- The start route (`POST /api/v1/books/:id/autopilot/start`) takes the same keys: the pilot plan rides in `options.pilot` and the campaign in `editorial`; **no new key** (the route refuses unknown keys) — the plan carries `resolved` (the squad snapshot), so the server needs no squad file or account data. `POST …/autopilot/resolve` gains `level?: "design" | "scripting" | "writing"` (default `design`). **New route `PATCH /api/v1/books/:id/autopilot/pilot`** (body `PilotEdit`; refused with `400 invalid_request` and the `PilotEditProblem`s, `409` when a done stage is touched) edits the plan of a stopped or running pilot (§4.5); the start route stays as it is. `summary` carries `pilot: { next: PilotNext, progress, plan }` computed by the engine, so the browser and the server say the same.
- MCP: `list_squads` (squads + defaults + problems), `describe_squad` (`{ squad, stage, units }` → `RoundDescription`), `pilot_status`, `pilot_plan` (read/write `options.pilot` presets), `autopilot_resolve` takes `level`; `editorial_start` accepts `squad` + `stage` as a shorthand resolved with `lineupToEditorialRequest`. `list_team` adds the *active* flag per member (already has «whether it is on»).
- **`MIN_SERVER_VERSION`** rises to the server release that ships engine 0.2.0 (the new `options` shape would otherwise be refused or ignored by an old server); `serverUpdateRequired` then asks the author once, as it always does; the server is released only by the tag workflow, as in AGENTS.md (`packages/server/package.json` + `src/version.ts` together). The browser can still run everything locally meanwhile.
- Runs on the server and in the browser are identical by construction (one engine, snapshot of lineups). The browser alone does: the squad editor, the roster, `describeRound`, the explainer (`describeRound` is also callable on the server for MCP).

### 9.3 Persistence formats (all with `version`)
`editorial/squads/<slug>.yml` (`version: 1`), `editorial/squads/_defaults.yml` (`version: 1`), `options.pilot` (`PilotPlan.version: 1`) in `autopilot/state.json` (state version bumped), `EnvironmentSelection` as in §4.4, consolidation records get `how: "pilot:<stage>"` (the ledgers' format version stays 1: `how` is a free string with known values listed).

---

## 10. Texts (English and Italian, new namespaces `squads` and `pilot`, loaded with their pages; existing `autopilot.roundDone.*`, `editorialTemplates.*`, `selectiveRun.*` removed)

Keys (each with `en` and `it` in `i18n/locales/squads.{en,it}.ts` and `pilot.{en,it}.ts`; the Italian is written, not machine-translated; both are checked by the existing i18n key-parity test):

- `squads.family.{design,scripting,writing}` — Design / Scripting / Writing · Progetto / Script / Scrittura; `squads.kind.{create,validate}` — Create / Validate · Crea / Valida; `squads.stage.<id>` — «Design · create», …
- `squads.builtin.<family>.<complete|light|minimal>.{name,description}`.
- `squads.page.{title,description,new,duplicate,delete,setDefault,default,builtin,readOnly}`; `squads.editor.{who,rounds,passesAt,decides,shortfall,advanced,room.*,readers.byNumber,readers.byName,editProfile,missing,disabled}`.
- `squads.round.*` — the sentences of `describeRound`: `makes`, `discusses`, `votes` («{{readers}} each vote from 1 to 10 on {{what}}» / «{{readers}} votano ciascuno da 1 a 10 su {{what}}»), `checks`, `decides`, `target` («The round passes at a readers' average of {{avg}} (at least {{votes}} votes) and a Director's score of {{director}}»), `rounds`, `shortfall.stop`, `shortfall.accept-best`, `estimate`, `onlyDirector`.
- `pilot.stage.chip.*`, `pilot.state.{off,blocked,todo,working,waiting,partial,done}`, `pilot.headline.*` (one per `PilotActionId` + «Design created: {{done}}/{{total}} · waiting for validation»), `pilot.action.<id>.{label,hint}` — the labels of §4.3, `pilot.preset.<id>.{name,description}`, `pilot.plan.*` (dialog), `pilot.consent` («The Director will approve in my name and the autopilot goes on without asking»), `pilot.budget.stoppedAt`, `pilot.needs.<id>`.
- Team: `teamHub.active.<member>` (the «Active on this book» line, with plurals), `teamHub.squads.*`, `nav.squads`.
- Scripting/Writing: `scripting.actions.writeWithSquad` («Write the Scripts with the squad» / «Scrivi gli Script con la squadra»), `scripting.actions.quick` («Quick: Ghostwriter alone» / «Veloce: solo il Ghostwriter»), `scripting.score.*` (badge), `writing.actions.writeWithSquad`, `squadRound.*` (dialog).

Rules for the texts: the primary button names *what will happen*, in the infinitive/imperative, with the object («Start the Scripts»); «Resume» appears only on a pause the author made and is followed by the stage; «round» is only a round of a run; «vote» is always the readers' 1–10; names come from the profiles (never «the Director» when there is a name).

---

## 11. Tests

**Engine (unit, `packages/engine/test`)**: `squads/normalize` (round trip, unknown keys kept, `id_reserved`, unreadable file never overwritten); `validateSquad` (missing ids as warnings, `minVotes`, `no-readers` warning with a readers' target, every `resolveEditorialConfig` problem surfaced); `resolveSquadLineup` (`auto` readers, disabled/missing skipped and said); `lineupToEditorialRequest` for the six stages × every built-in resolves with `resolveEditorialConfig` without problems (table test); **every built-in passes at 9/9** (a test pins it; Minimal has no readers' gate); `describeRound` (EN/IT goldens for each built-in, names inserted, zero readers/auditors said in words, `writingCreateRoom: false` warning); `targets.readers` (approves only with avg ≥ A and ≥ V votes; unknown never; `readerRounds` forcing a last reading; shortfall text); per-scene votes (`sceneVotes`, only weak scenes rewritten, others byte-identical) through the hooks; `pilotProgress` and `pilotNext` **table test of every row of §4.2/§4.3 in both languages and both `validate` modes** (the 37/37 state → `decide-design-director-missing`; all consolidated → `start-scripts`; paused by the author → `resume-after-pause`; error/question precedence); presets build valid plans with the book's default squads; **`applyPilotEdit`** (done stage locked; running stage: new squad `from: next-unit`; `stopAfter` any; `validate` switch both ways; chapters grow; consent never set by an edit); **lazy per-unit runs** (the run of unit k+1 is created only after unit k's fill and refresh; a squad edited meanwhile is used by k+1 and not by k); the **fill** (empty unit → working text, `by: autopilot`; a unit that became non-empty or consolidated meanwhile → stays a proposal, said); `consolidateApproved` (approved consolidates, below-target does not, `accept-best` records the shortfall, `laterChaptersMayDepend` insight); `resolveProposals` for scripting and writing (per-scene choice, locked blocks stay); **writing**: Script-sourced prose (the scene skeleton is the Scripts' scenes; the secrets' forbidden words are checked; no Script → draft/entry), segmented materialize (one call per scene in round 1, each seeing the previous scenes; whole-version edits after), first-final promotion + maintenance refresh before the next chapter, freeze on approval; the fallback driver (`writingCreateRoom: false`: Ghostwriter-alone create, full-squad validate); selection normalisation (an old-shape selection refused cleanly); no-consent refusal.
**Site (component, vitest + RTL)**: `RoundExplainer` (names, warnings incl. zero readers, estimate, a11y list); `NextActionCard` (label per state; **no «Resume the autopilot» text anywhere**: a test greps the catalogs); `PilotPanel` chips and counters; `PilotPlanDialog` (presets fill the plan; **a different squad per stage**; stages collapsed by default; `validate` switch; consent required; budget outlook; edit mode locks finished stages and labels the running stage «from the next chapter»); Team menu (expandable, sub-rows, open on a member page, mobile drawer); Team hub «Active on this book»; Squads page (create/duplicate/edit/delete/default, several squads per family, built-ins read-only, validation next to fields, no profile editing); `SquadRoundDialog` (2 clicks); Scripting toolbar (squad primary, quick secondary, score badge, hub action); Writing launcher; Studio launcher squad block; needs-you `pilot` item; Configuration tabs (Pilot plan present, chapter review fields gone); i18n parity for `squads` and `pilot`; bundle budgets (explainer, editor and dialog are lazy chunks).
**E2E (Playwright, stub provider, GitHub runs it)**:
1. **The screenshots' scenario**: seeded 37 finished design runs → «Design created: 37/37», primary **Let the Director decide the project and the missing chapters**, no «Resume the autopilot» anywhere.
2. **Full book through the six stages with squads and a budget** (3 chapters, stub): preset *The whole book on its own*, consent, a **different squad for each of the six stages** (e.g. «Writing — easy» for the create with zero readers and zero auditors, «Writing — full» for the validate), `validate: "end"`: asserts the order create(1,2,3) → validate(1,2,3) per family, the ledgers of all three levels with `by: director`, `how: pilot:*`, the gate acknowledged, the Scripts used as the chapters' scene skeleton, and a budget pause at a stage and the resume.
3. **`validate: "each"`**: the same plan on 3 chapters: unit k is consolidated before unit k+1 starts (ledger order and commit order), and the chapter k+1 prompt carries the approved text/summary of k (stub records the prompts).
4. **Step by step**: stops after each stage with the right label and counters.
5. **Stop and resume with a changed squad**: pause at `stopAfter: scripting-create`, edit the plan (switch the writing-validate squad, turn a stage off), resume: the following units use the new squad (the run files record which squad made each unit); an edit to the running stage applies from its next chapter.
6. **Writing create with the FULL squad on the stub provider** (needs WP2b-2; the test is tagged and skipped when `writingCreateRoom` is false, in which case the fallback scenario 6b runs): one chapter from consolidated Scripts: the stub sees the Ghostwriter's scene-by-scene calls, the Brainstormer/Provocateur/Guardian/reader/auditor/Director calls of the room, the chapter promoted as the first final (working, unconsolidated), the maintenance refresh calls, then the next chapter's prompt carrying chapter 1's summary. **6b**: with the capability off, Ghostwriter-alone create, full-squad validate, and the warning in the explainer.
7. **Scripting page**: the squad run from the chapter (2 clicks) leads to Scripts with a readers' badge and per-scene votes; the quick path has no badge.
8. **Team**: the sidebar sub-links reach every member page; the squads editor creates a second writing squad and sets a default; the autopilot's plan dialog lists it.
9. The same pilot started on the **personal-server stub** (`e2e/helpers/personal-server.ts`): the plan edit reaches the server (`PATCH …/pilot`), the summary `pilot` is shown, a squad changed while paused is used after resume.
10. Mobile layouts (390×844) of the Autopilot page, the plan dialog, the explainer and the Squads editor.

---

## 12. Docs to update
New `docs/squads.md` (the user-facing text of §3–§4, the FAQ); `docs/autopilot-spec.md` (the pilot, the stage-end stop, «Resolve the proposals» with `level`, the start route, MIN_SERVER_VERSION, the removal of `roundDone`); `docs/environments.md` («The selective autopilot» becomes «The pilot»); `docs/editorial-engine.md` (`targets.readers`, remove *Run presets*, add per-scene votes to Scripting); `docs/team.md` (the Team menu and «Squads»); `docs/script-dsl.md` (votes on proposals); `packages/engine/README.md`, `packages/server/README.md` (routes, MCP tools, `MIN_SERVER_VERSION`); `src/narrarium-site/src/content/patch-notes.json` (a bilingual entry per release); the `bookTemplate.generated.json` snapshot only if the core/scaffolder changes (it does not here).

---

## 13. Work packages

> **CONTRACT FROZEN by WP1** (engine 0.2.0). Deviations from the text of this spec, all built into the code: (1) `SquadLineup.autoAuditors?: number` (the built-ins say «the book's auditors, at most 4»; `auditors` stays an explicit list) and `extra?` on `Squad` and `SquadLineup` (unknown keys kept and written back); (2) `SquadProblem` has `severity: "error" | "warning"`; (3) `SquadRoster.teamAccount?` carries the account profile texts, `ResolvedLineup.shortages?` says where `auto` found fewer readers/auditors than asked, and `skipped[].role` also has `researcher`; (4) `loadSquads` also returns `hashes` (by squad id) and `defaultsHash` for `expectedHash`; `squadDeleteChanges(id, {expectedHash?})`; `newSquadId`, `duplicateSquad`, `parseSquad`, `serializeSquad`, `squadErrors` are exported; (5) with `targets.readers` the readers also read the last round (`readersReadInRound`), a configuration with the gate and no reader is a problem (a lineup with no readers resolves with no gate), and the stop code is `readers`; (6) `EditorialReaderJudgement.scenes?` exists for WP3; (7) hooks: `readReader(value, reader, base)` takes the standard judgement and returns the extended one, `materializeSegments` returns the whole `MaterializerReply` (the loop writes the candidate and checks the protected passages) and `directorBlock`/`materializerRules` are added; steps.ts calls the hooks at five points (reader tool and reply, Director block, maker rules, segments) and also tells the Director and the next version the readers' gate; (8) `PilotPlan.preset?`, `PilotPausedBy`, `PILOT_ACTION_IDS` (adds `answer`, `pause`, `finished-plan`, `decide-writing-director`, `review-writing`, and the secondary ids `open-stage`, `change-plan`, `run-one-chapter`; `handle-error` is `retry`/`answer`), `FamilyStageDriver` shapes as in `autopilot/pilot-types.ts`; (9) `describeRound` input takes `estimate.capabilities`, `secondsPerCall`, `scenesPerUnit`; writing-create with `writingCreateRoom: false` has no money estimate (not priced), and the segment calls of the room are counted in calls only; (10) the engine bump also moved the server's engine dependency to `^0.2.0`; (11) the site lost the Run presets feature surface (see WP4/WP5 notes) in this step.

Rules for all packages: no edit outside the owned files (an interface change goes through WP1's frozen files and a note to the lead); no local test runs beyond a typecheck of the touched package (AGENTS.md: GitHub verifies); bilingual texts for anything user-visible; no legacy shims; every format has a `version`. **WP1 freezes the contract first**; after its merge WP2a, WP2b-1, WP3 and WP4 run in parallel; then WP2b-2, WP5, WP6; then WP7; the closing test is e2e 2/3/5/6.

| WP | Scope | Risk | Depends on |
|---|---|---|---|
| **WP1** Contract: squads core, readers' gate, hooks, pilot types | engine | M | — |
| **WP2a** Pilot core: design + scripting stages, lazy units, fill, validate, edit, summary | engine | **H** | WP1 |
| **WP2b-1** Writing with the squad, **fallback** (Ghostwriter-alone create, full-squad validate) | engine | M | WP1, WP2a's driver registry (a stub is enough to start) |
| **WP2b-2** Writing with the **full squad** in the create | engine | **H** (highest of the series) | WP2b-1, WP1 hooks |
| **WP3** Scripting quality: per-scene votes, scores in the view | engine | M | WP1 |
| **WP4** Site: Squads page and editor, Team menu and hub, `RoundExplainer`, roster | site | M | WP1 |
| **WP5** Site: the pilot on the Autopilot page, plan dialog, labels, needs-you, Configuration | site | M–H | WP1 (types/fixtures), WP2a (summary), WP4 (`RoundExplainer`) |
| **WP6** Site: Scripting, Writing and Studio launchers, score badges | site | M | WP1, WP3, WP4 |
| **WP7** Server, MCP, docs, release | server/docs | M | WP2a, WP2b-1 |

Owned files are **non-overlapping**; the only shared surfaces are WP1's frozen files (read by everyone) and the registries named below.

### WP1 — Contract: squads core, readers' gate, hooks, pilot types
- **Scope.** §3 in full (types, store, builtins at 9/9, `validateSquad`, `resolveSquadLineup`, `lineupToEditorialRequest`, `describeRound` with EN/IT texts and the estimate input), §5.1 `targets.readers`, `editorial/hooks.ts` and the one `steps.ts` hook edit, `autopilot/pilot-types.ts` (every type of §4, `PILOT_CAPABILITIES = { writingCreateRoom: false }`, `FamilyStageDriver`), the removal of `editorial/templates.ts`, the engine version bump, and test fixtures `pilot-fixtures.ts` (the `PilotInput` of every state of §4.3) for the site packages.
- **Owns.** `packages/engine/src/squads/**`, `packages/engine/src/editorial/{config,types,planner,rubrics,estimate,hooks,templates}.ts` (+ the single hook call in `steps.ts`), `packages/engine/src/autopilot/pilot-types.ts`, `packages/engine/src/autopilot/pilot-fixtures.ts`, `packages/engine/src/index.ts`, `version.ts`, `package.json`, their tests.
- **Contract (code against this).** Types and signatures of §2.0, §3.2, §3.3 (`loadSquads`, `squadChanges`, `squadDeleteChanges`, `squadDefaultsChanges`, `normalizeSquad`), §3.5, §3.6, §4.1, §4.2, §4.5 (`PilotEdit`), §9.1 hooks. Squad files `editorial/squads/<slug>.yml` and `_defaults.yml` (`version: 1`); every built-in: readers' average 9 and Director 9; a lineup may have zero readers and zero auditors (warning `no-readers`, never an error); several squads per family are normal.
- **Acceptance.** All built-ins resolve for the six stages with no problem; EN/IT goldens of `describeRound`; `targets.readers` tests; the site package typechecks against the new exports; no export of the removed templates remains.

### WP2a — Pilot core
- **Scope.** `PilotPlan` runtime: `pilotProgress`, `pilotNext` (both languages, both `validate` modes), presets, `estimatePilot`, `applyPilotEdit` + `AutopilotSession.updatePilot`, stages in the campaign (replacing `EnvironmentRunInput.phases`), **lazy per-unit runs** (§4.4), the fill for design and Scripts, validate planners for design (book-wide `synopsis` review; per-entry for `each`) and scripting, `consolidateApproved`, `resolveProposals({ level })` for design and scripting, stage-end pause, budget, consent, roster snapshot, `summary.pilot`, state `version` bump, the **family driver registry** (`registerFamilyDriver`) that WP2b uses for writing.
- **Owns.** `packages/engine/src/autopilot/{pilot,pilot-fill,pilot-estimate,environment-runs,session,state}.ts`, the campaign hooks of `autopilot/runner.ts` (no other change in it), `editorial/versions/**`, `editorial/consolidation/**`, their tests.
- **Contract.** §2.1 schedule and fill, §2.2 table (design and scripting rows), §4.2 rules and labels (§4.3 is data in `pilot.ts`), §4.4, §4.5, §5.2, §5.3; the `FamilyStageDriver` of WP1 (`plan`, `create`, `afterCreate`, `validateUnit`, `consolidate`); lazy runs: `EnvironmentSelection.units`; a squad change reaches the next unit.
- **Acceptance.** Table tests of §11; the e2e 1, 3, 4, 5 on the stub for design and scripting; an old-shape selection is refused cleanly; with no driver registered for writing, the plan says `unavailable` and does not crash.

### WP2b-1 — Writing with the squad: fallback (ships in the first release)
- **Scope.** The writing `FamilyStageDriver` with `writingCreateRoom: false`: **create** = `requestGhostwriterProposal` (`source: "script"` when consolidated Scripts exist, else draft/entry; `target: "final"`), the pilot fill (`promoteWritingProposal` as first final, working text, `by: autopilot`), then `refreshWritingMaintenance` for the chapter **before** the next chapter; **validate** = `chapter-writing` mode `review` on the written chapter with the validate lineup (`lineupToEditorialRequest`), `resolveWritingProposals`, consolidation in `writing/consolidation.ts`, freeze of the approved chapter with the writer of the `freeze` step; `validate: "each"` and `"end"`; the `laterChaptersMayDepend` insight; `describeRound`'s warning line is WP1's.
- **Owns.** `packages/engine/src/autopilot/pilot-writing.ts`, `autopilot/pilot-freeze.ts`, `packages/engine/src/writing/**` (only small exports needed by the driver), tests.
- **Contract.** §2.1 (writing rows), §2.2 (writing rows), §5.4 «Risk and fallback», `FamilyStageDriver`. The create lineup's non-Ghostwriter members are **not called** and the explainer says so (capability flag).
- **Acceptance.** e2e 6b and the writing legs of 2/3/5 pass on the stub: six stages honored, per-stage squads, plan editing, `end` and `each`; chapter k+1's prompt carries chapter k's refreshed summary.
- **As built (deviations).** `autopilot/pilot-writing.ts` exports `writingStageDriver` (+ `resolveWritingProposals`, `writingCreateIsDirect`, `WritingDriverContext`), `autopilot/pilot-freeze.ts` exports `freezeApprovedChapter` and `laterChaptersInsights`. (1) A Ghostwriter's own request is not an editorial run, so the driver has two extra members: `isDirect(unit)` (true for a `create` unit of a chapter not written yet while `writingCreateRoom` is off) and `createDirect(context, unit) → { runId (= the proposal id), status, calls, usage, error? }`; for such a unit the pilot calls `createDirect` instead of `create` (which throws) and hands the pair to `afterCreate` as it would a run's. A written chapter (`action: "rewrite"`) is a normal editorial `chapter-writing` `rewrite` run with the create lineup (so the room IS called for it) and its `afterCreate` is a `proposal`. (2) The context the pilot gives the writing driver carries `ai`, `signal`, optional `bookMemory` and `saga` beside `FamilyStageDriverContext` (`WritingDriverContext`); without `ai` nothing that calls a model is made. (3) The fill promotes with `by: "director"` (`promoteWritingProposal` knows only `author | director`) and a rationale naming `pilot:writing-create`; consolidation writes `via: "pilot:writing-validate"` (the ledger's `how`), `by` from the validate lineup's `decider`. (4) `validateUnit` first lets the Director choose among the chapter's waiting proposals (`resolveWritingProposals`: blind A/B with `askDirectorChoice`, whole chapter, `promoteWritingProposal`) when the lineup's `decider` is the Director and `ai` is given; with `decider: author` a chapter with a waiting proposal is held `upstream-decision`. (5) A chapter with only a Synopsis entry (no draft, no Script) is held `unavailable`, as the selective Writing phase always did. (6) `laterChaptersMayDepend` is computed from runs that ended `applied` (the review revised the chapter): the written chapters after it.

### WP2b-2 — Writing with the FULL squad in the create (highest risk)
- **Scope.** §5.4 items 1–4: the Script as the source of a `chapter-writing` run on a `draftOnly` unit (`editorial/material.ts`), **segmented materialize** (one Ghostwriter call per scene in round 1, whole-version quote edits afterwards) via the WP1 hook, the scene prompt/context builders **extracted** from `writing/request.ts` into `writing/scene-prompt.ts` and used by both callers, the driver's create switching to the room run (`apply: ask` → fill → refresh) and `PILOT_CAPABILITIES.writingCreateRoom = true`; the readers read blind, the auditors check, the Director decides, each round, as in any `chapter-writing` run; estimates count segments.
- **Owns.** `editorial/{material,segments}.ts`, the prose parts of `editorial/payloads.ts`, `writing/{request,scene-prompt}.ts`, and the create branch of `autopilot/pilot-writing.ts` (after WP2b-1 merged; sequential, not parallel).
- **Contract.** §5.4; hooks of WP1 (`materializeSegments`); mode `create` allowed for a `draftOnly` unit with Script source; the secrets' forbidden words checked per scene as `requestGhostwriterProposal` does; the quick path's behavior and tests are unchanged.
- **Acceptance.** e2e 6 on the stub (the room's calls, the scene-by-scene calls, the first-final promotion, the refresh, chapter 2's prompt carrying chapter 1); a long chapter (many scenes) is written without a cut reply; the Writing page's quick path is unchanged (its tests pass). **If it slips**, the release ships with WP2b-1 and the capability off.

- **As built (deviations).** `writingCreateRoom` is **true**. New: `writing/scene-prompt.ts` (scene tool, system prompt, task wording, reply reading, output budget and forbidden-words check, shared by `requestGhostwriterProposal` and the segments), `editorial/segments.ts` (registers `materializeSegments` for payload `prose`, imported at the end of `payloads.ts`), `EditorialMaterial.writingSource` (scenes of a chapter not written yet, each with its safe Script, draft and Ghostwriter; `writingMaterial` also returns `scenes`). (1) The Script is the source through `writingSource`, not a prose `base`; mode `create` already worked for a draftOnly chapter. (2) Segmented only in round 1, mode `create`/`rewrite`/`refine`, for a chapter with no final text; a written chapter, a review and the final materialization stay the single call. (3) `ProsePayload.scenes[].summary?` is new and `finalize.ts` passes it to the proposal. (4) A scene using a word its Script forbids is asked again while attempts remain; on the last attempt it is kept and said in the version's rationale. (5) The room's `afterCreate` finds the run's proposal by `candidate.run`. (6) A failed scene call fails the materialize step (no mid-step checkpoint). (7) The segments estimate is in `describeRound` (WP1); the bare `estimateEditorialCalls` does not know the scene count. (8) The fake AI answers `ghostwriter_scene`.

### WP3 — Scripting quality
- **Scope.** §6: the reader's Script reply with `scenes[]`, `sceneVotes`, the Director's per-scene block, the materializer rule «rewrite only the listed scenes, carry the others byte for byte», the readers' gate per scene, `ScriptingChapterView.score` and the same on proposals, the per-scene table of the run page data; all through the WP1 hooks registered for payload `script`.
- **Owns.** `packages/engine/src/script/**` (and nothing in `editorial/`).
- **Contract.** `EDITORIAL_SCRIPT_READING_TOOL` gains `scenes: Array<{ key; score; weakness?; wish? }>`; `ScriptingChapterView.score: { readers: { average; votes; target?; round } | null; director: number | null }`.
- **Acceptance.** §11 unit tests; a stub run rewrites only the weak scenes in round 2; the view exposes the scores for the active Scripts and for a proposal.

### WP4 — Site: Squads, Team, explainer
- **Scope.** §7.3 and §8 (`RoundExplainer`, delivered **first**, props frozen in §8), the roster loader, `teamActive`, the Team menu as an expandable group (`bookMenu.ts` + `Sidebar` + `PageTrail` + `QuickJumpDialog` + mobile drawer), the hub's «Active on this book» and Squads section, the Squads page and editor (several squads per family, zero readers/auditors allowed with the explainer saying so), removal of Run presets (page, route, nav row, account storage use, `TemplateChooser` callers excluded: WP5 removes them) and i18n `squads`.
- **Owns.** `components/layout/{bookMenu,Sidebar,PageTrail,QuickJumpDialog}.ts(x)`, `pages/{TeamHubPage,SquadsPage}.tsx`, `components/squads/**`, `squads/roster.ts`, `team/active.ts`, `i18n/**squads**`, `router.tsx`, `routes/appPages.ts`; deletes `pages/EditorialTemplatesPage.tsx`, `components/editorial/templates/**`, `editorial/{accountTemplates,runTemplates}.ts`.
- **Contract.** `RoundExplainer({ bookId, stage, squadId, units, compact? })`; `loadSquadRoster(bookId): Promise<SquadRoster>`; squads read/written through `loadSquads`/`squadChanges` on the book store; no profile editing in the editor (chips link to member pages).
- **Acceptance.** §7.3 behaviors; component tests; mobile screenshots; budgets.

### WP5 — Site: the pilot on the Autopilot page
- **Scope.** `PilotPanel`, `NextActionCard`, `PilotPlanDialog` (§8: six collapsed stage rows with a squad each, `validate` switch, stop marker, consent, budget, edit mode), band/dock/hub/status-line labels from `pilotNext`, the needs-you `pilot` item, Configuration tabs (Pilot plan tab; chapter review fields, `TemplateChooser`, readers/specialists of Overview removed), removal of `autopilot.roundDone.*`, `SelectiveRun`, `editorial/templateAutopilot.ts`; deep links `?units=&phases=`; the plan edit through `updatePilot` (browser) / `PATCH …/pilot` (server).
- **Owns.** `components/autopilot/**` (except `squads/`), `pages/{AutopilotPage,AutopilotSettingsPage,AutopilotHubPage}.tsx`, `autopilot/{editorialRound,hubModel,bandModel,store,runtime}.ts` (only the pilot parts), `environment/needsYou.ts`, `i18n/**pilot**`, `i18n/locales/autopilot.*.ts`, `editorial/templateAutopilot.ts` (deleted).
- **Contract.** `pilotNext(input): PilotNext` and `summary.pilot` from the engine (the site never recomputes labels); `PilotEdit`; the explainer from WP4; fixtures of WP1 for tests until WP2a lands.
- **Acceptance.** e2e 1, 2 (UI legs), 4, 5, 10; no «Resume the autopilot»; stage chips; labels EN/IT of §4.3.

### WP6 — Site: launchers
- **Scope.** `SquadRoundDialog` (two clicks, validate checkbox, estimate), Scripting chapter and hub toolbars (squad primary, quick secondary, Ask the readers visible), the score badge from `ScriptingChapterView.score`, the Writing chapter and hub launchers (same dialog; badges), the Studio launcher's Squad block; a launcher creates a one-stage plan, or **adds its chapters to the running plan** when a pilot is running.
- **Owns.** `pages/{ScriptingChapterPage,WritingChapterPage,WritingHubPage}.tsx`, `components/script/**`, `components/squads/SquadRoundDialog.tsx`, `components/editorial/{EditorialRunDialog,formParts}.tsx`, `narrarium/{scripting,writingProposals}.ts`, `i18n/**squadRound**`.
- **Contract.** the §7.2 behavior; `RoundExplainer`; `updatePilot`/start from WP2a.
- **Acceptance.** e2e 7; the quick paths unchanged.
> **WP6 as built (deviations).** (1) Launcher logic: `narrarium/squadRound.ts` (`squadRoundPlan`, `squadRoundEdit`, `runningPilot`, `startSquadRound` = `preparePilotRuns` + `runtime.start({ options, editorial: { runs: [], purpose: "campaign", selection } })`, `addToRunningPilot`). A round = one-family plan (create, + validate when ticked, `stopAfter` the last, `existing` policies `draft`, `directorMayApprove` = the validate box, `gating: allow-assumed` only when the author ticks «Go on even if … not approved», required when no chosen chapter is approved). (2) Adding to a running plan calls `runtime.updatePilot(bookId, edit)` which the runtime (WP5) must expose; until then the dialog says to wait (`status: "unsupported"`). (3) `WritingChapterPage` is in `pages/WritingHubPage.tsx`: squad button, quick note, **Votes** section (`loadWritingVotes`: prose proposals' runs read with `scriptRunScore`). (4) Scripting chapter toolbar: [squad (primary)] [Quick: Ghostwriter alone] [Ask the readers] [Approve] [Writing] [More: Director's opinion, Scripting run]; hub keeps the quick button unchanged beside the new squad button. (5) Studio launcher: **Customize** is OPEN while no squad is chosen (closes when a squad fills the form; reopens on a problem) so no-squad behaviour is unchanged; the squad fills rounds, participants, Director's target, criteria targets, limits; `targets.readers` is not a form field and is not carried. (6) Texts `squadRound.*`, `scriptScore.*`, `studioSquad.*` (lazy); `scripting.actions.generate` = «Quick: Ghostwriter alone». (7) Existing tests adapted for the renamed quick button / visible Ask-readers: test-browser/scriptingChapterPage (toolbar list, ask readers), e2e/scripting.spec.ts, e2e/full-book.spec.ts; guides scene-scripts.{en,it}.md.

### WP7 — Server, MCP, docs, release
- **Scope.** `PATCH /api/v1/books/:id/autopilot/pilot` (`PilotEdit`), `resolve` with `level`, `summary.pilot`, the MCP tools (`list_squads`, `describe_squad`, `pilot_status`, `pilot_plan`, `pilot_edit`, `editorial_start` with `squad`+`stage`), `MIN_SERVER_VERSION`, the server release by tag, the docs of §12, the patch notes, the personal-server e2e.
- **Owns.** `packages/server/**`, `packages/mcp*/**`, `docs/**`, `src/narrarium-site/src/content/patch-notes.json`, `e2e/helpers/personal-server.ts`.
- **Acceptance.** e2e 9; `serverUpdateRequired` asks once; docs complete.

**Order.** WP1 → {WP2a, WP2b-1, WP3, WP4} → {WP2b-2, WP5, WP6} → WP7 → closing e2e. Releases: site and engine bump together at the end of WP5/WP6 (one bilingual patch note per version); the server is tagged after WP7. **If WP2b-2 slips**, everything else ships with `writingCreateRoom: false` (the six stages, per-stage squads, `validate: "each" | "end"` and plan editing all work; the writing create is the Ghostwriter alone, the room reviews in the validation) and WP2b-2 follows as a patch release with no site change.

**MVP (first release).** WP1, WP2a, WP2b-1, WP3, WP4, WP5, WP6 (Scripting, Writing, Studio), WP7; WP2b-2 is in the first release **if ready**, never blocking it. **Follow-up:** writing per-scene votes; account-level squads; import of old run presets; several Directors; deletion of the classic chapter pipeline; Copilot tools for squads and the pilot.

---

## 14. Author decisions (closed)

1. **Schedule.** One rule for all three families: create goes unit by unit and each unit is already reviewed by the create squad inside its run; validate (acceptance and approval) runs once at the end over everything created; plan option `validate: "end" | "each"` (default `end`) validates and consolidates each unit right after it is created. Writing is therefore a sweep in the first release too.
2. **The Director may approve in the author's name**, after one explicit consent in the plan dialog.
3. **Every built-in squad passes at 9** (readers' average 9, Director's score 9); the author edits his own.
4. **Squads live in the book** (`editorial/squads/`), several per family.
5. **Writing with the full squad** in the first release (fallback in §5.4 if the full create slips); per-stage squads chosen at plan creation; the plan stays editable between stages and units; zero readers and zero auditors are allowed.
6. **The old Run presets are dropped**, without migration.
