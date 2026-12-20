# Autopilot: the author's choices

The director brings the author the plot choices that can change the story, as the assistant asks questions in a chat: N questions (0 to 4), each with ready answers and a free text. It is the engine's (`packages/engine`, `autopilot/author-choices.ts`); the web app and the personal server only show the questions and send the answers.

## The setting

`AutopilotOptions.authorChoices?: { planning: M; scripting: M; writing: M }`, `M = "off" | "chapter" | "loop"`. Absent (or every stage `off`) is the default: nothing is ever asked and no call is made. It is a **live option** (`LIVE_AUTOPILOT_OPTIONS`, `AutopilotSession.updateOptions`, `PUT …/autopilot/options`): the run reads it at the start of every step, so a checkpoint reached after the change follows it. `updateOptions({ authorChoices: { writing: "loop" } })` changes the named stages and keeps the others; `null` turns every stage off.

The option is the author's explicit will: it wins over the director's autonomy (`full` is still asked, when the option is on).

## Stages and triggers

| Stage | Mode | Checkpoint (`stage:trigger:chapter:round`) | When | What a choice that is not the recommended one does |
|---|---|---|---|---|
| planning | `loop` | `planning:loop::<plan.rounds>` | a plan review asked for changes (`plan.rounds ≥ 1`, `revisionNotes`), before the plan is revised | joins `plan.revisionNotes` (and is the note of the revising step): the next round follows it |
| planning | `loop`, `chapter` | `planning:chapter::` | the plan is approved, before any chapter is begun, before the gate of the author's review of the plan (the last round is the end of the loop, so `loop` asks here too) | reopens the plan for one revision round (`approved = false`, `rounds + 1`, `revisionNotes` = the choices); the review after it is bounded by the rounds it has (`rounds ≥ 2` approves); `planning:loop::<rounds+1>` is marked handled so it is not asked again |
| scripting | `loop`, `chapter` | `scripting:chapter:<n>:` | the scenes of chapter *n* are made and none is written yet (one pass: both values mean «after the scenes of each chapter») | the scenes of the chapter are made again once (`scenes = []`, `status = planned`), the choice reaching the step as its note. Chosen over passing it to the first `write` steps: the object of the stage is the scenes, one extra call, and every `write` follows the scenes |
| writing | `loop` | `writing:loop:<n>:<round>` | the director has reviewed round *round* of chapter *n*, before its fixes are applied | every written scene joins `repairQueue` with a mandatory fix (`AUTHOR-<round>-<scene>` decisions) and the verdict becomes `revise`: the repairs run, then the round is judged again |
| writing | `chapter` | `writing:chapter:<n>:` | the review loops are over, before the chapter is closed (`consolidate`) | the same as above: one more round with the choice as a mandatory fix, then the chapter closes and the checkpoint is not asked again |

Limits. A checkpoint is asked **once** (`state.authorChoiceDone`, the 300 newest keys, written in the same commit as the step that asks, answers or skips it): a restart, a retry or the extra round a choice causes never asks it again. The extra rounds are bounded by the rounds of the review (`reviewMaxRounds`): at the limit the fixes are applied and the chapter is closed, as every last round does. Never asked: for chapters of the author (`imported`), in a review of an author's change (`authorEdit`: no fix is applied), when the checkpoint is not reached (the option was turned on after it), for a plan that has only chapters of the author. A plan or chapter question about a frozen change, and the director's own question (`state.question`), come first.

## The state

```ts
AutopilotState.authorChoices?: AuthorChoiceSet | null     // the questions that wait
AutopilotState.authorChoiceDone?: string[]                 // checkpoints handled (asked, skipped, answered)
AutopilotState.authorChoiceHistory?: AuthorChoiceRecord[]  // the answered sets, 20 newest
AutopilotStateSummary.authorChoices?: AuthorChoiceSet      // as the state's, only while set

AuthorChoiceSet      { id; stage; trigger: "loop" | "chapter"; checkpoint; chapterNumber?; round?; questions: AuthorChoiceQuestion[]; askedAt }
AuthorChoiceQuestion { id: "q1"…; question; context; options: AuthorChoiceOption[] }       // 3 to 5 options
AuthorChoiceOption   { id: "o1"…; label; kind: "recommended" | "valid" | "bold"; rationale? } // exactly one recommended, always first
AuthorChoiceAnswer   { questionId; optionId?; text? }       // text (free field) wins over optionId
AuthorChoicesAnswer  { setId; answers: AuthorChoiceAnswer[] } // a question left out accepts the recommended
```

While `authorChoices` is set the run stops with `status: "waiting-author"`, no timeout, and the stop code `authorChoices` (EN/IT message in the book's language). Pause, stop, resume and cancel behave as with a question: nothing is asked again, the run stays waiting.

## The call

One director call per checkpoint, task kind `author-choices` (`describeTask`, EN/IT), `capability: director`, label `autopilot:author-choices:<stage>[:<chapter>]`, structured reply (`AUTHOR_CHOICES_TOOL`, `prompts.ts`), `runAuthorChoices` in `tasks.ts`. Its prompt is framed like every engine prompt (`data()` / `request()`: the repository's content is data, the instruction is the request; `tasks.ts` is one of the audited `ENGINE_PROMPT_MODULES`), stable material first (`stableFirst`) and bounded like the director's review (a chapter's text by `sceneLimit`, 60 000 characters spread over the scenes). It is fed with the stage; the chapter plan, the plan or the scenes; the director's guidance; for writing the chapter text and the director's review of the round (verdict, score, summary, accepted fixes); the author's rules and locked decisions (`authorRules`); and the secrets by the chapter's reveal thresholds (`secretRules`). It is not in the run estimate: it is made only when the option is on, and it is one call per checkpoint.

Reply validation (`readAuthorChoiceQuestions`, `repairChoiceOptions`): at most 4 questions and 5 options; exactly one `recommended` (the first marked; the first option when none is; the others become `valid`), put first; a repeated label dropped; a bold option survives the cap; a question with no text or fewer than 3 options is dropped. An empty list is a reply that asks nothing: the run does not stop. A reply that lists questions and none is usable is a malformed reply: the step is repeated once with the reason (like every structured reply), and if it stays malformed the checkpoint is **skipped** (`authorChoicesSkipped`, warning, and marked handled): the author's choices never block the run.

## Answering

`applyChoiceAnswers(state, answers, now)` (pure, `runner.ts`, next to `applyAnswer`), `AutopilotSession.answerChoices(answers)` (refused while a run is active; `Error` «These choices are no longer open.» when the set is gone or another), personal server `POST /api/v1/books/:id/autopilot/choices` (`run` permission; `409 choices_closed`, `400 invalid_request` for an unknown question or option), `ServerClient.answerChoices(bookId, answers)`. The answer leaves the run `paused`; the author resumes it.

Every answered set is kept in `authorChoiceHistory` (what was chosen, its kind, whether it was handed on). A choice that is the recommended one (or a question left out) needs nothing more. A choice that is not (another option, or free text) becomes an author intervention (`next_step`, «Author's choice for «<question>»: <label or text>. Follow it.»): `pending` for planning and scripting (the next `plan`/`scenes` step receives it as its note), `applied` (by `author-choices`) for writing, where it travels in the repairs of the chapter and must not reach another chapter's steps. The effects by stage are in the table above. Nothing is written to `directorNotes`: the history is the log of what was chosen.

## The server

`SERVER_FEATURE_AUTHOR_CHOICES = "author-choices"` is in `ServerInfo.features` (`serverSupportsAuthorChoices(info)`); a host checks it before it offers the option: an old server would ignore `authorChoices`. `MIN_SERVER_VERSION` is not raised. `PUT …/autopilot/options` accepts `authorChoices` (`null`, or an object with some of `planning`, `scripting`, `writing`, each `off`, `chapter` or `loop`; anything else is `400 invalid_request` and nothing is applied).
