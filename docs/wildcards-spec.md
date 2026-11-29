# Wildcards Spec (Fuori dal coro)

The wildcards are a writers' room next to the Director, the Ghostwriters and the simulated Readers: voices that propose and check, never with a score.

The readers **judge**: they simulate the audience and give a score that the autopilot follows. The wildcards **propose and check**: they give ideas and findings, never a score, and nothing they say is applied by itself. The Director triages what they give in the autopilot (adopted, adapted or rejected, always with the reason), the author decides in a review table (accept or skip, one apply), and the ghostwriters use what was accepted as material.

The room lives once in [`narrarium-engine`](../packages/engine/README.md) (`profiles/wildcards.ts` and `wildcards/`): the web app and the personal server call the same code.

## Two groups, fourteen built-in voices

Every wildcard has a name, a mandate, a temperament, an **audacity** from 1 (prudent) to 10 (reckless), a **respect for the canon** (`faithful`: proposes inside what exists; `flexible`: bends it and says what changes; `subversive`: may propose to change it) and an **output format** (`ideas`, `objections`, `questions`, `constraints`, `findings`). The built-in ones exist in English and Italian, in the language of the book.

**Provocateurs** (ideas)

| Slug | Name | Audacity | Canon | Gives |
|---|---|---|---|---|
| `subversive` | The Subversive | 9 | subversive | ideas: inverts premises, point of view, roles |
| `devils-advocate` | The Devil's Advocate | 6 | faithful | objections: the strongest one for each choice, and the pre-mortem (why the book will fail) |
| `cliche-hunter` | The Cliché Hunter | 6 | flexible | ideas: what the reader already predicted, and the unexpected alternative |
| `twist-engineer` | The Twist Engineer | 7 | flexible | ideas: reversals, misdirection, fair clues |
| `genre-guest` | The Genre Guest | 7 | flexible | ideas: what a noir, horror or comic author would do here (`domain` names the guest genres) |
| `naive` | The Naive | 3 | faithful | questions: the obvious «why?» that shows the holes |
| `antagonist` | The Antagonist | 7 | flexible | ideas: thinks as the villain and the secondary characters, gives each an agenda |
| `chaos-maker` | The Chaos Maker | 10 | subversive | constraints: oblique strategies («without dialogue», «from the object's point of view») |
| `poet` | The Poet | 6 | faithful | ideas: non-obvious images, sensory detail, voice experiments |

**Sentinels** (checks, always `findings`)

| Slug | Name | Audacity | Canon | Checks |
|---|---|---|---|---|
| `ledger-keeper` | The Ledger Keeper | 2 | faithful | setups and payoffs: every promise and Chekhov's gun gets its resolution |
| `continuity-keeper` | The Continuity Keeper | 1 | faithful | timeline, logic of events, behaviour of the characters |
| `secrets-guardian` | The Secrets Guardian | 1 | faithful | involuntary spoilers and impossible knowledge, with the secrets and their thresholds |
| `domain-expert` | The Domain Expert | 3 | faithful | technical plausibility from the domain the author sets (a robotics engineer, a lawyer, a historian) |
| `moral-stress-test` | The Moral Stress-Test | 5 | flexible | dilemmas and themes: does each choice cost what it should |

Three **presets** pick the voices of a consultation: *Creative room* (Subversive, Cliché Hunter, Twist Engineer, Poet), *Pre-mortem* (Devil's Advocate, Naive, Antagonist, Ledger Keeper) and *Narrative quality check* (Ledger Keeper, Continuity Keeper, Secrets Guardian, Domain Expert). A consultation asks 4 voices by default and 8 at most.

## The file of a wildcard

A wildcard is a Markdown file: the frontmatter says who it is, the body is the prompt of the persona.

```md
---
type: wildcard
id: wildcard:custom:hacker
name: The Hacker
group: provocateur
mandate: Finds the exploit in every plot: the door nobody locked, the system everybody trusts.
temperament: Laconic, nocturnal, allergic to hand-waving.
audacity: 8
canon_respect: subversive
output_format: ideas
domain: computer security
secrets: threshold
language: en
enabled: true
order: 1000
builtin: false
version: 1
---

Think like an attacker: where would you get in, what would you steal, whom would you fool?
```

- `group`: `provocateur` or `sentinel`. `canon_respect`: `faithful`, `flexible`, `subversive`. `output_format`: `ideas`, `objections`, `questions`, `constraints`, `findings`. `audacity`: 1 to 10. Keys of two words are written in snake case; the camel case spelling (`canonRespect`, `outputFormat`) is read too.
- `secrets`: `threshold` (the default: the voice knows only the secrets the material may know) or `author` (the secrets as the author knows them). Only a **sentinel** may have `author`; a provocateur that says it is read with `threshold`, and the file gets a warning.
- `id`: `wildcard:<slug>` for a built-in one (a file with that id changes it), `wildcard:custom:<…>` for one of the author's own.
- `version`: the version of the format (1). A key this version does not know is kept and written back as it was; a value it cannot read (a group that is none of the known ones, an audacity that is not a number, YAML that cannot be read) is a warning that names the file, and the value is the default. A file with a warning is never asked.

## Where the wildcards live

- **Built-in**: in the engine, in English and Italian. A book does not get files for them.
- **The author's account** (all their books): the same text as a book file, kept with the account's settings and synchronised with them. The personal server never receives the account's data, so the autopilot (in the web app and on the server alike) uses the room of the book: to use one of your own wildcards there, copy it into the book.
- **The book**: `wildcards/<slug>.md`. A file whose `id` is a built-in one changes it (turn it off, give the Domain Expert a domain); any other is one of the author's own.

The layers are merged in this order, each one changing a wildcard of the layers before it by its `id`: built-in, then the account, then the book. A wildcard file can be exported (the `.md` file) and imported, into the book or into the account.

## In the web app

- **The Wildcards page** (the book's menu, *Profiles*) lists every wildcard with its group, where it comes from (built-in, the account, the book) and its switch, and edits all of it. *Where your changes go* chooses the layer a change is saved in: **This book** (`wildcards/<slug>.md`, what the autopilot uses too) or **All my books** (the account's settings, `settings.wildcards`: the text of each file with when it changed, and a tombstone for a deleted one, so that two devices' copies are merged wildcard by wildcard). *Restore default* removes the layer's change of a built-in wildcard; *Copy to this book* and *Copy to all my books* move a wildcard between the two. *Export* downloads the file (`<slug>.wildcard.md`), *Import* adds files (64 KB at most each) where changes go.
- **The page-aware Copilot** sees every wildcard on the page and proposes one batch (`propose_wildcard_changes`): wildcards created in one call of the model («create a provocateur who thinks like a hacker»), edited, turned on or off and removed. The batch changes the book's room: a built-in or account wildcard gets a file of its own in the book, and removing it turns it off there; only the book's own wildcards are deleted. The author sees every wildcard with its resulting state, applies the batch in one change and can undo it.

- **Brainstorming: «Ask the room».** Brainstorming has a tool of its own, `ask_the_room` (and a starter, *Ask the room*): two to four voices (the creative room by default, the pre-mortem, the narrative quality check, or the ones named) read the whole design (the Synopsis), one chapter of it with the entries beside it (`target: chapter`), or one idea of the conversation (`target: idea`), with the question, each in a call of its own, and answer in the chat as their own characters, before Brainstorming weighs them. Brainstorming calls it when the author asks for the room, and on its own when a second opinion would really help (the author is stuck, wants alternatives, or a large change of the design is about to be proposed): at most once in a turn. The chat says what the consultation cost (its calls are the use *Wildcards' ideas* on the Costs page), and the money cap the book's autopilot gives the room (`review.wildcards.moneyCap`) holds here too: with it, the voices are asked one at a time and none starts once the others cost that much. The ideas become a proposal of the Synopsis only as every proposal is made, when the author asks or agrees. Brainstorming never sees a secret, so no voice that knows them as the author does sits in its room, and the others are told none.

- **Right click: «Out-of-the-box ideas…».** On a selection in a scene's editor, on a scene or on a chapter, the menu has *Out-of-the-box ideas…* (next to the other ways to review it). The dialog (loaded only when opened) asks who: a preset (*Creative room*, *Pre-mortem*, *Narrative quality check*) or the voices one by one (8 at most), and an optional question; it shows the estimate of the consultation before it runs (calls, and cost when the room's model has a price). The voices' ideas are in **the review table**: each idea with who gave it, why it works, what it changes, its risk, and *Accept* or *Skip*; one button applies. Applying writes the consultation with the decisions into `bible/ideas.yml` (accepted: `adopted`, skipped: `rejected`, both `by: author`; an idea left undecided stays undecided) and hands the accepted ideas on as material, never applied by themselves: for a selection or a scene, a rewrite by its ghostwriter shown as a difference (*Keep the new one* puts it in the editor, or writes the scene over the version it was made from); for a chapter, its entry of the Synopsis with the accepted ideas added (the author's entry from then on, written with its series of the journal of the Synopsis, so that the autopilot does what the book says for a changed entry of a written chapter). A chapter without an entry keeps the ideas in the journal only.

- **The Copilot: «what do the provocateurs think of this chapter?».** A tool of the Copilot's catalogue, *Ask the Wildcards* (`ask-wildcards`, on by default, routed for the task `wildcards`), asks the room about the chapter or the scene the request is about: the voices the request names (wildcards by name), a pre-mortem, the sentinels (the narrative quality check), else the creative room. The answer shows the voices as their own characters, and the table of their ideas opens, the same as a right click's: nothing is applied by the answer.

## What the room gives

Every voice answers with a structured reply (`wildcard_ideas`): at most 6 items, each read into a record.

```yaml
id: idea-3f2a9c0d1e4b5a67      # the same for the same reply, read again
kind: idea                     # idea (a provocateur) or finding (a sentinel)
persona: { id: wildcard:subversive, slug: subversive, name: The Subversive, group: provocateur }
title: Tell it from the tide
idea: Let the tide narrate the night of the flood.
why: Nobody expects it, and it carries the dread.
changes: { chapters: [3], secrets: [], summary: One scene changes point of view. }
risk: It may feel like a trick.
audacity: 8
evidence: «the key on the hook»   # a finding: the passage it is about
severity: major                   # a finding: minor, major or critical
advisory: true                    # always: never a score, never a gate
decision:                         # when somebody decided
  verdict: adapted                # adopted, adapted or rejected
  reason: The core is right, the form too loud.
  by: director                    # director (autopilot) or author (review table)
  at: 2026-11-28T10:00:00.000Z
  adaptation: Keep the idea, in one paragraph only.
```

Nothing is cut in silence: an item without an idea is counted as invalid, items beyond the cap are counted as omitted, voices beyond the cap are counted, a material too large for the model is shortened in the middle and the prompt and the result say so, and a reply cut by the output limit is marked.

## The journal of the room: `bible/ideas.yml`

Every consultation on which something was decided is kept in the Story Bible, with what each voice gave and what was decided of it:

```yaml
# The journal of the room: every consultation of the wildcards (Fuori dal coro), what each voice proposed and what was decided of it.
version: 1
entries:
  - id: room-7c1e…              # the consultation
    at: 2026-11-28T09:58:00.000Z
    by: author                  # who asked: author, copilot, brainstorming, autopilot
    target: { kind: chapter, label: "Chapter 3: The harbour", chapter: 3 }
    preset: creative-room
    voices: [subversive, cliche-hunter, twist-engineer, poet]
    ideas: [ … the records above … ]
```

- The target is a `selection`, a `paragraph` (scene), a `chapter`, the `book`, the `plan` of a design run or a `conversation` (Brainstorming).
- It is append-only and mergeable: two devices' copies are joined entry by entry by the sync, with no conflict, and an idea decided on both keeps the latest decision.
- It keeps the last 365 days, at most 300 consultations of 40 ideas each. A key this version does not know, in an entry or in an idea, is kept.
- Nothing decides from it and nothing is applied from it. The room is told the ideas rejected before, so that it does not give them again. Deleting it loses only the history.

## Secrets

- The **Secrets Guardian** (and any sentinel with `secrets: author`) is told every secret with its rule for the point of the story the room reads, as the writer is (`secretRules`): what is hidden until which chapter, what is revealed.
- **Every other voice** is told only the secrets the material may know: those whose reveal (`reveal_in`, else `known_from`, the rule of the autopilot) is at or before the chapter the room reads, with their truths. A secret still hidden there is never in its prompt, and without a chapter (a plan, a conversation) none is.
- The canon every voice shares lists characters, places, items and factions, never the secrets.

## Calls, cache and costs

- The room has its own task in the AI router, **Wildcards** (`wildcards`), which follows the review's while it has no route of its own (its own tags first, then what the review would be given), so a setup that never routed it keeps working.
- On the Costs page the room is a use of its own, **Wildcards' ideas** (`ideas`), wherever the author consults it (its voices, the Director's triage and the rewrite with the accepted ideas, all labelled `wildcards:…`); the consultations of the autopilot are the autopilot's, so that its budget counts them.
- The voices are asked in parallel (4 at once at most), each with the forced function. A reply that cannot be read is asked again once with what was wrong; a voice that fails says why and the others go on. A money cap stops starting voices once the answers cost that much.
- Every voice's prompt starts the same way (the instructions of the room, the book and the material) and says who the voice is, what it may know of the secrets and the ideas rejected before only after that: a provider that caches the start of a prompt serves the shared part to every voice after the first.
- The material is sized for the context window of the model the room is routed to.
- The estimate of a consultation (`estimateWildcardRoom`) is an interval: at the least every voice answers once and briefly, the shared start served from the cache; at the most every voice is asked twice and fills its output limit.

## The Director's triage

In the autopilot the Director decides every idea (`wildcard_triage`): adopted, adapted (with the version to use) or rejected, always with the reason, and accepts a few at most (3 by default). A reply that leaves ideas undecided, or decides one without a reason or an adaptation, is asked again once; what is still not decided stays undecided. The accepted ideas become material for the corrections (`wildcardIdeasMaterial`), never orders: the writer uses what serves the text, and never against the canon or the threshold of a secret. The author's binding rules and the decisions locked in the Bible (`bible/decisions.md`, `decisionsBlock`) are given to the triage as the author's instructions, never as data: an idea against them is never accepted. The voices themselves are not told the decisions (a decision may name a secret): they propose freely, and the Director holds them to the decisions.

## In the autopilot

The room is off unless the run's review policy turns it on (`options.review.wildcards`, `WildcardsPolicy`); in the web app it is the part *Wildcards (Fuori dal coro)* of the Review tab of the autopilot's configuration, which shows what one consultation costs (its voices and the Director's triage, `autopilotRoomEstimate`).

```yaml
review:
  wildcards:
    design: true         # before the review of the plan of a design run
    plateau: true        # when a review of the book stalls (with a round for the book as a whole)
    pitches: true        # before the Brainstormer's pitches of a design run (#132)
    designPlateau: true  # when the reviews of a design stall (#132)
    review: true         # before a review of the design on request (#132)
    complete: true       # before «Review and complete» (#132)
    voices: 4            # voices of a consultation, 1 to 8
    rounds: 1            # consultations at a stall in one review of the book, or in one design, 1 to 3
    moneyCap: 0.5        # what one consultation may spend (absent or 0: no cap of its own; the caps of the book still hold)
```

- **Before the review of a design.** With `design` on, a design run has the step `wildcards` after its plan (and the readers of the plan) and before the Director's first review: a pre-mortem (*The Devil's Advocate*, *The Naive*, *The Antagonist*, *The Ledger Keeper*, then the other voices of the book up to `voices`) reads the description, the story design and the chapters, and says why the book would fail as planned and what would make it better. The Director triages; the ideas it accepts wait in the plan (`plan.wildcardsMaterial`) and the review that follows reads them once (*THE ROOM'S IDEAS YOU ACCEPTED*), to fold them into the changes it asks; they never decide its verdict or its score. When that review asks for changes, the revision it asks (the Brainstormer's rewrite of the chapters) reads the same ideas with the changes (`plan.revisionRoom`, *THE ROOM'S IDEAS THE DIRECTOR ACCEPTED (before the review that asked these changes)*), as material and never as orders, in every batch it rewrites; they go with the notes once the revision is done (#132). Once in each design (`plan.wildcardsDone`): a revision of the plan is not consulted again, a new design is.
- **Before the pitches** (#132). With `pitches` on, a design whose workflow asks for alternative pitches has the step `wildcards` (`TaskDescriptor.room: pitches`, title *The wildcards open up the idea*) before the Brainstormer proposes them: the creative room reads the author's idea (the genre, the audience, the idea and the binding synopsis, with the label *The author's idea (before the pitches)*) and is asked for unexpected directions, inversions, genres and angles, different books and never a verdict. The Director triages; what it accepts waits in the design (`design.room.ideas.pitches`) and the pitches read it (*THE ROOM'S IDEAS THE DIRECTOR ACCEPTED (before the pitches)*), as material that pushes them apart, never orders.
- **At a stall of the reviews of a design** (#132). With `designPlateau` on, the review of a design that would end at a stall (two reviews in a row that do not raise the vote, `designPlateau` of the review, before its last round) asks the creative room about the design first (*The design of the book (the reviews stalled)*: the idea, the story design, the chapters of the plan, and the points of the Director's review that name no secret). The Director triages; the ideas it accepts become changes of one more round (`Room (voice) — chapters …: idea`, the adapted ones in the Director's version), which the Brainstormer rewrites into the batches of the chapters they name, and the review after it judges them. With none accepted the design ends at the stall, as it would have. At most `rounds` stalls in a design (`design.room.breaks`), and never past the reviews of its policy: the last review ends the design as it always did.
- **Before a review on request** (#132). With `review` on, a review of the design on request (`reviewing`) has the step `wildcards` before its first chapter is judged: a pre-mortem of the design (*The design of the book (review on request)*: the idea, the story design, a line for each entry of the Synopsis, and the chapters asked about whole). What the Director accepts waits in the design (`design.room.ideas.review`) and the review of the chapters reads it, to say in the summary of a chapter what an idea would change; never a verdict or a score. Once in each review (`design.room.asked.review` is the start of the review it was asked for): another review asks it again. The start of the review is not changed: the switch travels in the options of the start, as every switch of the policy.
- **Before «Review and complete»** (#132). With `complete` on, «Review and complete» has the step `wildcards` before what it proposes next: the creative room reads the chapters the author wrote (*The author's chapters (Review and complete)*), and the proposals of those chapters read what the Director accepted (`design.room.ideas.complete`), to fill what is missing and never against what the author wrote. Once in each «Review and complete».
- **When a review of the book stalls.** The web app and the personal server register the room's plateau breaker where they start (`registerWildcardsPlateauBreaker`, through `registerPlateauBreaker` with `applies: wildcardsTakePlateau`). A review of the book with a round for the book as a whole (`bookRound` `apply` or `ask`) that stalls, with `plateau` on, consults the creative room (*The Subversive*, *The Cliché Hunter*, *The Twist Engineer*, *The Poet*, then the others) about the whole book: its chapters with their summaries, and the points of the Director's last judgement of the book (a point that names a secret still hidden at the last written chapter is left out). The Director triages; the accepted ideas are the material the corrections of the whole book read (*WHAT THE ROOM FOUND*): the Director makes corrections of them or not, and in `ask` mode the author decides on the corrections. With none accepted the review ends at the stall, as it would have. At most `rounds` consultations in one review (`review.broken`). For a review whose policy leaves the room off nothing changes: it ends at its stall exactly as without the room.
- **What is written.** The consultation with the Director's decisions goes into `bible/ideas.yml` (`by: autopilot`) with the step's commit; the room writes nothing else. A step tried again after the room answered (a later call failed) does not ask the voices again: the run keeps the consultation for six hours.
- **Calls and costs.** Every call is the step's own: its route (the task Wildcards for the voices, the Director for the triage), its record, its cost, within the caps of the run. The voices are asked one after the other, and `moneyCap` stops asking them once their answers cost that much. On the Costs page these calls are the autopilot's (its budget counts them), the voices under the task Wildcards.
- **What the run says.** The step `wildcards` is the Director's and is in the group of the plan; its insight `wildcardsTriaged` says the voices, the ideas and the ones accepted (`figures.voices`, `figures.ideas`, `figures.accepted`), and `wildcardsNone` that no voice could be asked (every one is off or has a problem). At a stall the same insight comes from the step `book-corrections`.
- **The personal server** announces `autopilot-wildcards` (`serverSupportsWildcards`, `narrarium-server` 0.1.27, on the engine 0.1.33): it runs the step and registers the breaker. The engine's client refuses to send a policy that turns the room on (`asksWildcards`) to a server without it (`feature_unavailable`), and `null` takes it back anywhere; the Review tab does not offer it there and says why. The server has no account: it uses the room of the book (the built-in voices and `wildcards/*.md`).
- **The other points of a design** (#132) need `autopilot-wildcards-design` (`serverSupportsDesignWildcards`, `narrarium-server` 0.1.35): an older server drops `pitches`, `designPlateau`, `review` and `complete` and would consult nobody there, so the engine's client refuses to send them (`asksDesignWildcards`, `feature_unavailable`), and the Review tab, «Design the book» and «Review the design» offer them off there and say from which version they can (`WILDCARDS_DESIGN_SERVER_VERSION`). Each switch of the Studio says what one consultation costs while it is on.
- **What a design keeps of the room** (`AutopilotDesign.room`, `DesignRoom`): where it was asked (`asked`, by point, the start it was asked for), what the Director accepted there (`ideas`, by point, the material of the steps after it) and the stalls the room took on (`breaks`). A design that goes on keeps it; a new one begins without it. An engine before it leaves it out of the state it reads.
- **Into the rewrite of the chapters** (#132). What the Director accepts reaches the Brainstormer where it writes, not only a review: before the pitches, the pitches; before the first review of a design, that review and the revision it asks (`plan.revisionRoom`); at a stall of the reviews, the changes of the round it makes, which the revision applies; before «Review and complete», the proposals and the proposals the Director sends back to be made again. Before a review on request, the review of the chapters; when that review writes again the chapters under its target (#131), their rewrite too (`designRoomRewriteSection`). A review that only judges rewrites nothing: what the Director accepts goes into the review of the chapters, whose weak points a later round of the design rewrites.
