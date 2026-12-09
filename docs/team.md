# The editorial team: Provocateurs and Guardians

The two families of creative voices of the editorial team, which replace the old room «Fuori dal coro» (the «wildcards»).

They live once in [`narrarium-engine`](../packages/engine/README.md) (`src/team/` for the families, the profiles and their migration; `src/wildcards/` for the consultation, the journal and the triage, which keep their internal names). The web app, the editorial runs, the autopilot and the personal server call the same code. The other two families of the team are documented apart: the [Researchers](researchers.md) and the auditors ([Auditors](auditors.md)).

## Two families

| Family | Role id | What they do | What they give |
|---|---|---|---|
| **Provocateurs** | `provocateur` | Challenge the work: divergent ideas, objections, broken clichés, radical alternatives. The Devil's Advocate is one of them. | `ideas`, `objections` (a pre-mortem), `questions`, `constraints` |
| **Guardians** | `guardian` | Defend what works: the author's intentions and the best choices. They contest the changes that make the work worse, answer the Provocateurs and propose coherent improvements. | `defence`, `objections` (their contests first), `connections` (the weaving of the narrative network) |

Neither gives a score, and neither returns findings: findings are the auditors'. **A Guardian is not an auditor**: an auditor checks criteria with evidence (the Custodians are auditors), a Guardian takes part creatively. In an editorial run a Guardian is never skipped because an auditor is selected.

The old names are read only to migrate or to read what was written before: the group `sentinel` and the role `weaver` are Guardians, `wildcard` alone says no family (`teamFamilyOf`).

## Sixteen built-in voices

Every voice has a name, a mandate, a temperament, an **audacity** from 1 (prudent) to 10 (reckless, also the temperature of its calls), a **respect for the canon** (`faithful`: proposes inside what exists; `flexible`: bends it and says what changes; `subversive`: may propose to change it) and what it gives. The built-in ones exist in English and Italian.

**Provocateurs**

| Id | Name | Audacity | Canon | Gives |
|---|---|---|---|---|
| `provocateur:subversive` | The Subversive | 9 | subversive | ideas |
| `provocateur:devils-advocate` | The Devil's Advocate | 6 | faithful | objections |
| `provocateur:cliche-hunter` | The Cliché Hunter | 6 | flexible | ideas |
| `provocateur:twist-engineer` | The Twist Engineer | 7 | flexible | ideas |
| `provocateur:genre-guest` | The Genre Guest | 7 | flexible | ideas (its `domain` names the guest genres) |
| `provocateur:naive` | The Naive | 3 | faithful | questions |
| `provocateur:antagonist` | The Antagonist | 7 | flexible | ideas |
| `provocateur:chaos-maker` | The Chaos Maker | 10 | subversive | constraints |
| `provocateur:poet` | The Poet | 6 | faithful | ideas |

**Guardians**

| Id | Name | Audacity | Canon | Gives |
|---|---|---|---|---|
| `guardian:authors-advocate` | The Author's Advocate | 4 | faithful | defence |
| `guardian:weaver` | The Plot Weaver | 5 | flexible | connections; knows the secrets as the author does |
| `guardian:ledger-keeper` | The Ledger Keeper | 3 | faithful | defence |
| `guardian:continuity-keeper` | The Continuity Guardian | 2 | faithful | defence |
| `guardian:secrets-guardian` | The Secrets Guardian | 2 | faithful | defence; knows the secrets as the author does |
| `guardian:domain-expert` | The Domain Expert | 3 | faithful | defence (its `domain` names the field) |
| `guardian:moral-stress-test` | The Moral Stress-Test | 5 | flexible | defence |

Three **rooms** pick the voices of a quick consultation (`TEAM_ROOM_PRESETS`): `creative-room` (Subversive, Cliché Hunter, Twist Engineer, Poet), `pre-mortem` (Devil's Advocate, Naive, Antagonist, Ledger Keeper) and `defence` (Author's Advocate, Continuity Guardian, Ledger Keeper, Secrets Guardian). The old room `quality-check` is read as `defence`. A consultation asks 4 voices by default and 8 at most.

## The file of a voice

A voice is a Markdown file: the frontmatter says who it is, the body is the prompt of the persona.

```md
---
type: provocateur
id: provocateur:custom:hacker
name: The Hacker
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
workflows: [design, scripting]
builtin: false
version: 1
---

Think like an attacker: where would you get in, what would you steal, whom would you fool?
```

- `type` and the id say the family: `provocateur:<slug>` / `guardian:<slug>` for a built-in voice (a file with that id changes it, field by field), `provocateur:custom:<key>` / `guardian:custom:<key>` for one of the author's own.
- `output_format`: a value of the family (see above). `canon_respect`: `faithful`, `flexible`, `subversive`. `audacity`: 1 to 10.
- `secrets`: `threshold` (the default: the voice knows only the secrets the text in question may know) or `author` (every secret with its thresholds). **Only a Guardian may have `author`**; a Provocateur that says it is read with `threshold`, with a warning.
- `workflows`: where the voice takes part, among `design`, `scripting`, `writing` and `review`; empty means everywhere.
- `capability`: the AI Router task the voice is asked through, when it has one of its own; otherwise its family's (`provocateurs` or `guardians`).
- `legacy_id`: the id the voice had in the old container (`wildcard:<slug>`), when it was moved from there.
- `version` is the format (1). A key this version does not know is kept and written back as it was; a value it cannot read is a warning that names the file, and a file with a warning is never asked.

## Where the voices live

- **Built-in**, in the engine. A book gets no file for them.
- **The author's account** (every book): `settings.team`, kept and synchronised with the account data (each profile's text with when it changed, and a tombstone for a deleted one).
- **The saga**: the same folders in the saga's repository. The engine merges this layer when a host gives it (`loadTeamProfiles(store, { saga })`); the web app's pages and runs read the built-in, account and book layers.
- **The book**: `provocateurs/<slug>.md` and `guardians/<slug>.md`.
- **A run** may carry the text of a profile of a layer the book does not hold (the account), so that every host runs the same voice.

The layers merge in that order, each changing a voice of the layers before it by its id.

**In the app**, the pages **Provocateurs** and **Guardians** (`/app/books/:bookId/provocateurs`, `/app/books/:bookId/guardians`; the old `/wildcards` address leads to the Provocateurs) list every voice with where it comes from and its switch, and edit all of it. **Where your changes go** chooses **This book** or **All my books**; **Restore default**, **Copy to this book**, **Copy to all my books**, **Duplicate**, **Export** and **Import** work on one profile; **AI route** says which router task the voice is asked through, with **Open the AI Router**. Each page has its page-aware Copilot.

## Moving the old voices

The voices of the old container are moved by an explicit, idempotent migration (D10), never in silence:

- **A book**: `wildcards/<slug>.md` becomes `provocateurs/<slug>.md` or `guardians/<slug>.md` with its id mapped and `legacy_id`, the body and every unknown key kept, in **one commit** that also removes the old files (each expected as it was read). A file that cannot be read is left where it is, and said; an old file whose copy is already in a new folder is listed as a leftover the author may remove.
- **The account**: the entries of `settings.wildcards` become entries of `settings.team` in each family, and the old ones stay as tombstones marked `migratedTo`, so that a stale copy of the account data cannot bring them back.
- **Settings**: the route, the model tags and the Copilot switch of the old task `wildcards` and of the tool `ask-wildcards` are copied to both families (`provocateurs`, `guardians`; `ask-provocateurs`, `ask-guardians`) where these have none.
- **Until a book is migrated** the readers read both containers: the team is the same before and after.

In the app the Provocateurs and Guardians pages show **Profiles to move** with **Move them**. Through MCP, `migrate_team` (with `dryRun` to see the plan first). See [Migrations](migrations.md).

## In the editorial runs

The families are roles of the editorial engine (`EDITORIAL_ROLES`). See [Editorial engine](editorial-engine.md#a-round).

- **Who takes part.** `participants.provocateurs` (by default `devils-advocate` and `cliche-hunter`, at most 16) and `participants.guardians` (by default `authors-advocate` and `weaver`, at most 16), in the presets that call each family (`DEFAULT_TEAM_PARTICIPANTS`). Only the voices that are on in the book, and enabled for the run's workflow, are offered or called.
- **When they speak.** In most presets every Provocateur and every Guardian reviews the version of the round (phase `review`). With `participants.guardianDialogue` (**The Guardians answer the Provocateurs**) the Guardians speak after the Provocateurs, with their proposals and the previous version (phase `counter`). In the Scripting presets the room discusses before the Script is made: the Brainstormer ideates, each Provocateur provokes, each Guardian guards (phases `ideate`, `provoke`, `guard`).
- **Old names.** A request with `participants.sentinels` is read as `participants.guardians`, and `participants.weaver: true` adds the Plot Weaver; the run records it in `deprecations`. Runs of schema 1 are migrated when read (their step keys rewritten).
- **MCP.** `editorial_start` takes `provocateurs`, `guardians` and `guardianDialogue` (`sentinels` and `weaver` are deprecated aliases); `list_team` lists the voices of the book, what each is for, whether it is on and where it takes part.

## Quick consultations

- **Right click**: on a selection, a scene or a chapter, **Ask the team…** (or **Ask the team about the selection…**) opens **Ask the Provocateurs and the Guardians**: a room or the voices one by one (up to 8), an optional question, and the estimate before it runs. The ideas arrive in a review table (each idea with who gave it, why it works, what it changes and its risk, to accept or skip); one button applies, and nothing is applied before.
- **The Copilot**: the tools `ask-provocateurs` and `ask-guardians` ask the family about the chapter or the scene of the request (the voices the request names, a pre-mortem, else the family's room); the same review table opens.
- **Brainstorming**: the tool `ask_the_room` (the starter **Ask the room**) asks two to four voices about the Synopsis, one of its chapters or an idea of the conversation, before Brainstorming weighs them. Brainstorming never sees a secret, so no voice that knows them as the author does sits in its room.

## What the voices give, and the journal

Every voice answers with a structured reply: at most 6 items, each read into a record (`id`, `kind`, `persona` with its family, `title`, `idea`, `why`, `changes`, `risk`, `audacity`, and, when somebody decided, `decision: { verdict: adopted | adapted | rejected, reason, by, at, adaptation }`). Nothing is cut in silence: invalid items, items over the cap and a reply cut by its limit are counted and said.

Every consultation on which something was decided is kept in `bible/ideas.yml`, the journal of the room and the memory of every agent: append-only, merged entry by entry by the sync, at most 365 days, 300 consultations and 40 ideas each. The journal and the Editorial memory group the voices by family. See [Editorial memory](editorial-memory.md#the-memory-of-the-room-bibleideasyml).

## Secrets

- A Guardian with `secrets: author` (the Plot Weaver and the Secrets Guardian by default) is told every secret with its rule for the point of the story the room reads.
- Every other voice is told only the secrets the material may know: those whose reveal (`reveal_in`, else `known_from`) is at or before the chapter in question. Without a chapter (a plan, a conversation) none is.
- The canon every voice shares lists characters, places, items and factions, never the secrets.

## In the autopilot

The autopilot asks the voices at one point, when the run's review policy turns it on: when a review of the book stalls (`options.review.wildcards`, `WildcardsPolicy` `{ plateau, voices, rounds, moneyCap }`; in the configuration, **Review** → **Provocateurs and Guardians** → **When a review of the book stalls**). With a round for the book as a whole (`bookRound` `apply` or `ask`), a review that stops getting better consults the creative room about the whole book instead of ending; the Director triages the ideas (adopted, adapted or rejected, with the reason, at most 3 accepted by default) and the accepted ones feed its corrections of the book. The consultation is recorded in `bible/ideas.yml` (`by: autopilot`); its insights are `wildcardsTriaged` and `wildcardsNone`. The web app and the personal server register the breaker where they start (`registerWildcardsPlateauBreaker`). See [Autopilot spec](autopilot-spec.md#the-book-level-round-of-a-review).

## Calls and costs

- The Provocateurs are asked through the AI Router task `provocateurs`, the Guardians through `guardians`; while they have no route of their own both follow `wildcards`, which follows `review` (see [AI retries](ai-retries.md#the-tasks-of-the-ai-router)).
- On the Costs page a consultation the author asks is the use **Provocateurs and Guardians** (`ideas`); the autopilot's consultations are the autopilot's, so its budget counts them.
- The voices of a consultation are asked in parallel (4 at once at most), each with the forced function; a money cap stops starting voices once the answers cost that much. Every voice's prompt starts the same way (the instructions, the book and the material), so a provider that caches the start of a prompt serves it to every voice after the first.

## Editorial squads

An **editorial squad** (IT «squadra editoriale»; the team itself is «Squadra», in the menu as in the pages — the two are never called by each other's name) is the lineup of the team that works on one kind of work: one family (design, scripting or writing), two lineups (`create` and `validate`: who makes, discusses, votes, checks and decides; how many rounds; what passes). Several editorial squads per family live in the book (`editorial/squads/<id>.yml`, versioned, with `_defaults.yml` naming the default of each family). The engine ships nine read-only built-ins: **Complete**, **Light** and **Minimal** for each family; every one passes at **9** (readers' average 9, Director's score 9). Complete is the whole room with three readers and the book's auditors; Light is the maker, two readers and the Director; Minimal has **zero readers and zero auditors** (only the Director's score decides). Zero readers or auditors are allowed in any editorial squad (a warning, never an error); a validation with no readers can only be decided by the Director. To change a built-in, duplicate it. `validateSquad` says what is wrong in words, and `describeRound` explains the round in plain words with its estimate. The [pilot](environments.md#the-pilot) runs the six stages with an editorial squad each; on a personal server the MCP tools `list_squads`, `describe_squad`, `pilot_status`, `pilot_plan` and `pilot_edit` read and steer it.
