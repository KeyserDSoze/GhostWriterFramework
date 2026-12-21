# Autopilot: the author's choices

The director brings the author the plot choices that can change the story, as the assistant asks questions in a chat: N questions (every fork that matters and only those: one, many or none, decided by the story; 20 at most as a technical guard), each with ready answers and a free text. It is the engine's (`packages/engine`, `autopilot/author-choices.ts` for the rules and the state, `autopilot/editorial-choices.ts` for the hook in the editorial runs); the web app and the personal server only show the questions and send the answers.

## The setting

`AutopilotOptions.authorChoices?: { planning: M; scripting: M; writing: M }`, `M = "off" | "chapter" | "loop"`. Absent (or every stage `off`) is the default: nothing is ever asked and no call is made. It is a **live option** (`LIVE_AUTOPILOT_OPTIONS`, `AutopilotSession.updateOptions`, `PUT …/autopilot/options`): the run reads it at the start of every step, so a checkpoint reached after the change follows it. `updateOptions({ authorChoices: { writing: "loop" } })` changes the named stages and keeps the others; `null` turns every stage off.

The option is the author's explicit will: it wins over the director's autonomy (`full` is still asked, when the option is on).

## Where it lives: the pilot's editorial runs

Every start from the app goes through the pilot (docs-internal/autopilot-squads-spec.md §4.4): six stages, each unit (the Synopsis, a chapter's design, a chapter's Scripts, a chapter's prose) is **one editorial run**, a loop of rounds: make a version (materialize) → review (readers, auditors, Provocateurs, Guardians) → the Director decides (`decide`, and `final-validate`). The classic chapter pipeline (plan → scenes → write → director-review) is no longer started by the app, and **the checkpoints are not wired there** (they were, in the first version; that code and its tests were removed: one machinery). The book-level review and a book started by the classic pipeline do not ask.

The mapping: stage `design` → `planning`, `scripting` → `scripting`, `writing` → `writing` (`choiceStageOfFamily`); the run's unit is found in `AutopilotEditorial.selection.units` (`runIds`), its `label` and `chapter` name it. A run of an `overview` purpose is `planning`. A run that is in no stage (a manual run) is never asked.

## Checkpoints

A **loop** is a round of an editorial run; **the end of the loops** is the moment the run's planner (`planEditorialSteps`) would stop with a result to apply (`approved`, `converged`, `rounds`, `criteria`, `readers`: `CHOICE_END_CODES`), i.e. before `finalizeEditorialRun`. `runEditorialTask` plans the step, and when the run is at a checkpoint that is on and not handled the step asks the Director instead of making the phase (`editorialChoicesStep`; the phase is planned again afterwards).

| Mode | Asks | Key (`stage:trigger:run:round`) |
|---|---|---|
| `loop` | after the Director's verdict of every round: when the next round is about to start (`next-round`), or, when that verdict ends the loops, before the result is applied (`end`) | `<stage>:loop:<runId>:<round>` |
| `chapter` | once, when the loops of the unit are over, before the result is applied, whatever round ends them | `<stage>:chapter:<runId>:` |

Never asked: a run that makes no version (a review preset: `runMaterializer` is `null`: an answer would have no version to be put in), a unit made directly by the Ghostwriter (no editorial run), a checkpoint already handled, a run that is not in a stage, a stop that is not the end of the loops (budget, `blocked`, `needs_author`, a failure), and the end of a run that already used its extra round.

## What a choice does

The **instruction of a round** in an editorial run is the Director's decision: `decision.instructions` («what the next version must do») is what the next round's materializer integrates (`decisionsText` in `steps.ts`). The answer joins it.

- Recommended, or a question left out: nothing changes except the history.
- Not the recommended one (another option, or free text): `applyChoiceAnswers` records `authorChoiceEffect { runId, round, trigger, checkpoint, instructions }` in the state. The next editorial step of that run (`applyChoiceEffect`, before the run is planned) appends the instructions, as «Author's choice for «<question>»: <choice>. Follow it.», to the Director's decision of the round (and to its `final` decision), turns an `approve` verdict into `revise` so that **the loop goes on** instead of closing, and clears the effect. The run is changed in one commit with the step.
- **At the limit.** When the verdict is the last round's (`round ≥ rounds.count`) there is no round left: the run is given **one extra round** (`config.rounds.count + 1`), once per run (`authorChoiceDone` holds `extended:<runId>`); after it the run ends as it would have and its end is not asked again. Elsewhere the rounds the run was set to make are the limit.
- `loop`: the effect lands on the round the verdict belongs to, so the next round follows it (an unanswered question costs nothing). `chapter`: the same, and the key has no round, so after the extra round the unit is finalized **without asking again for that checkpoint**.

Limits. A checkpoint is asked **once** (`state.authorChoiceDone`, the 300 newest keys, written in the same commit as the step that asks, answers or skips it): a restart, a retry, the next round or the extra round never asks it again. The hold of a stage (`selection.hold`: `stage-end`, `consent`) and the choices stop are different things: the choices stop is `status: "waiting-author"` with code `authorChoices`, resumes the pilot exactly where it stopped, and does not touch the plan's `confirmEach`/`stopAfter`.

## The state

```ts
AutopilotState.authorChoices?: AuthorChoiceSet | null     // the questions that wait
AutopilotState.authorChoiceDone?: string[]                 // checkpoints handled (asked, skipped, answered)
AutopilotState.authorChoiceHistory?: AuthorChoiceRecord[]  // the answered sets, 10 newest (`AUTHOR_CHOICE_HISTORY_MAX`; sets can hold 20 questions)
AutopilotStateSummary.authorChoices?: AuthorChoiceSet      // as the state's, only while set

AuthorChoiceSet      { id; stage; trigger: "loop" | "chapter"; checkpoint; runId?; unit?; chapterNumber?; round?; questions: AuthorChoiceQuestion[]; askedAt }
AutopilotState.authorChoiceEffect?: AuthorChoiceEffect   // what an answer asks of the run: { runId; round; trigger; checkpoint; instructions }
AuthorChoiceQuestion { id: "q1"…; question; context; options: AuthorChoiceOption[] }       // 3 to 5 options
AuthorChoiceOption   { id: "o1"…; label; kind: "recommended" | "valid" | "bold"; rationale? } // exactly one recommended, always first
AuthorChoiceAnswer   { questionId; optionId?; text? }       // text (free field) wins over optionId
AuthorChoicesAnswer  { setId; answers: AuthorChoiceAnswer[] } // a question left out accepts the recommended
```

While `authorChoices` is set the run stops with `status: "waiting-author"`, no timeout, and the stop code `authorChoices` (EN/IT message in the book's language). Pause, stop, resume and cancel behave as with a question: nothing is asked again, the run stays waiting.

## The call

One director call per checkpoint, inside the editorial step that finds the run at it (no task kind of its own: the step is an `editorial` one, titled «The director prepares its choices for you»), `capability: director`, label `autopilot:author-choices:<stage>[:<chapter>]`, structured reply (`AUTHOR_CHOICES_TOOL`, `prompts.ts`), `askEditorialChoices` in `tasks.ts` (the prompt and the framing live there: `data()` / `request()`, one of the audited `ENGINE_PROMPT_MODULES`), fed by `editorialChoicesStep` (`editorial-choices.ts`) with the unit's material: its **current version** (the round's candidate, else the base, bounded to 16 000 characters), **the Director's verdict of the round** (verdict, score, summary, instructions, what to preserve, remaining problems, questions), the context of the unit (the Synopsis around it and what came before: `tiers.scope`, bounded), the author's constitution, freedom and locked decisions, the canon and the secrets **with their thresholds** (the Director has the author's access; the request says never to describe a reveal as happened before its chapter), the book memory (author view) and the author's rules. Stable material first (`stableFirst`).

Reply validation (`readAuthorChoiceQuestions`, `repairChoiceOptions`): at most 20 questions (`AUTHOR_CHOICE_MAX_QUESTIONS`, a guard against a runaway reply, never a target: the director is asked for every fork that can change the story, as many as the story needs, never padded with minor choices) and 5 options; the instructions of an answered set have their own cap (`AUTHOR_CHOICE_INSTRUCTIONS_MAX`, 20); exactly one `recommended` (the first marked; the first option when none is; the others become `valid`), put first; a repeated label dropped; a bold option survives the cap; a question with no text or fewer than 3 options is dropped. An empty list is a reply that asks nothing: the run does not stop. A reply that lists questions and none is usable is a malformed reply: the step is repeated once with the reason (like every structured reply), and if it stays malformed the checkpoint is **skipped** (`authorChoicesSkipped`, warning, and marked handled): the author's choices never block the run.

## Answering

`applyChoiceAnswers(state, answers, now)` (pure, `runner.ts`, next to `applyAnswer`), `AutopilotSession.answerChoices(answers)` (refused while a run is active; `Error` «These choices are no longer open.» when the set is gone or another), personal server `POST /api/v1/books/:id/autopilot/choices` (`run` permission; `409 choices_closed`, `400 invalid_request` for an unknown question or option), `ServerClient.answerChoices(bookId, answers)`. The answer leaves the run `paused`; the author resumes it.

Every answered set is kept in `authorChoiceHistory` (what was chosen, its kind, whether it was handed on, the run and the unit). What a choice does is above (*What a choice does*). It is not an intervention (`next_step` notes belong to the classic steps) and nothing is written to `directorNotes`.

## The server

`SERVER_FEATURE_AUTHOR_CHOICES = "author-choices"` is in `ServerInfo.features` (`serverSupportsAuthorChoices(info)`); a host checks it before it offers the option: an old server would ignore `authorChoices`. `MIN_SERVER_VERSION` is not raised. `PUT …/autopilot/options` accepts `authorChoices` (`null`, or an object with some of `planning`, `scripting`, `writing`, each `off`, `chapter` or `loop`; anything else is `400 invalid_request` and nothing is applied).

## Many questions

- **The call.** One reply of up to 20 questions × at least 3 options with rationales: `maxOutputTokens` is 12,000 (scaled for the language, ceiling 16,000). A reply cut by the output limit (`truncated`) is asked once more, shorter and only the most decisive forks (label `…:shorter`); cut again, the checkpoint is skipped like a malformed one (`authorChoicesSkipped`, handled), never blocking the run and never losing the questions silently.
- **The answer.** `POST …/autopilot/choices` takes at most 20 `answers` (`400 invalid_request` for more).
- **The panel.** From two questions a polite status line says «12 questions · 2 changed from the recommended» (a question left on its recommended option is an accepted default, so what it counts is the answers changed, an own answer included); from five a keyboard list of numbered buttons jumps to a question (marked when changed or incomplete) or to the send buttons, and moves the focus; the fieldsets shrink (`min-w-0`) for a 320 px screen. **Accept all recommended** stays. The history folds a set of six or more answers into one line («9 answers · 3 applied») that opens.
