# Narrative Network

The **narrative network** of a book (and of a saga) is one structure that holds:

- its threads and promises;
- its arcs;
- what causes what;
- who knows what, and from when;
- the contracts of its chapters and scenes;
- the voices of its characters and its glossary;
- its planned emotional curve.

The canonical files are the source of truth. The **narrative graph** is derived from them: deterministic, and never saved.

The network lives once in [`narrarium-engine`](../packages/engine/README.md) (`src/graph/`). The editorial runs tell their agents the part of the network that concerns their target (see [Editorial engine](editorial-engine.md#what-the-agents-are-told)). The author sees it in the **Narrative network** view under Planning, in the threads of the Bible and in the network panel of each chapter (see [In the app](#in-the-app)).

## The files

| File | What it holds |
|---|---|
| `bible/threads.md` | The threads, in the multi-point format (`schema_version: 2`): each thread with any number of points. |
| `bible/arcs.md` | How a character, a subplot, a relationship or a theme changes, stage by stage. |
| `bible/knowledge.md` | Propositions of the story, their truth, and who knows them from when. |
| `bible/causality.md` | What causes, enables, motivates, prevents or requires what. |
| `bible/glossary.md` | The names, nicknames, titles, terms, translations and conventions of the book or of the saga. |
| `outline/chapters/<NNN>.md` | `design.contract`, `design.scene_plan` and `design.curve` of a chapter's entry. |
| `characters/<slug>.md` | `voice:`, how a character speaks. |
| `secrets/<slug>.md` | The ledger of a secret (`holders`, `learned_by`, `reader_knows`, `reveal_in`), read as propositions. These are derived and never written into `bible/knowledge.md`: the secret stays the source of truth. |
| `timelines/events/<slug>.md` | `causes` and `enables` of an event, read as causal links. These are derived and never written into `bible/causality.md`. |

Every file of `bible/` here is `type: bible` with an `id` (`bible:threads`, `bible:arcs`, `bible:knowledge`, `bible:causality`, `bible:glossary`). The list is in the frontmatter, and the body holds free notes.

All the files follow these rules:

- Keys the engine does not know are kept and written back.
- A file that cannot be read is never rewritten from a partial reading.

### References and uids

A point, a stage or a link names where it happens by a reference that survives renumbering:

- `chapter:<uid>` or `chapter:<number>`;
- `chapter:…/scene:…`;
- `book:<uid>/chapter:…` for another book of the saga.

The stable uids live in the files: `uid:` of `book.md`, of every `chapter.md`, of a scene and of an entry of the Synopsis. They look like `bk-…`, `ch-…`, `sc-…`. A rename, a renumbering or a move keeps them. An entry of the Synopsis and the written chapter of the same number share the uid when both have one. A reference by number still works, but the check `legacy_ref` says that a renumbering would break it.

`assignUids` gives a uid to the written chapters and scenes that have none, in one commit that adds the key and changes nothing of their text. In the app it is **Give them stable ids** in the Narrative network view, offered while some chapters or scenes have no stable id.

## Threads

A thread is something the story plants and has to pay off: a mystery, a promise, a subplot, a setup, a motif, a relationship, a question, a danger. A thread has **points** on chapters and scenes of this book or of another book of the saga. One point is one record: a point that serves several threads lists the others in `threads`, and it is never copied.

```yaml
---
type: bible
id: bible:threads
schema_version: 2
threads:
  - id: t-001
    title: The father's fate
    kind: mystery
    priority: essential
    status: active
    secret_ref: secret:father-alive
    character_refs: [character:mara]
    expected_resolution: { chapter: chapter:ch-… }
    points:
      - id: p-…
        role: setup
        target: chapter:ch-…
        design_status: approved
        prose_status: verified
        instruction: The boots are wet on a dry day.
        evidence: { quote: "His boots were soaked…", ref: chapter:ch-…/scene:sc-…, text_hash: …, verified_at: …, by: … }
      - { id: p-…, role: payoff, target: chapter:ch-…, design_status: proposed, prose_status: not_written, instruction: … }
---
```

### Thread keys

| Key | Values |
|---|---|
| `id` | `t-001`, `t-002`… |
| `kind` | `mystery`, `promise`, `subplot`, `setup`, `motif`, `relationship`, `question`, `danger`, `other` |
| `priority` | `essential`, `important`, `minor` |
| `status` | `open`, `active`, `resolved`, `dropped`, `deferred` (to a later book, with a reason) |
| `outcome`, `outcome_reason` | `satisfied`, `subverted`, `deferred`, `open_intentional`, `abandoned` |
| `secret_ref` | The secret the thread is about. Its reveal is the threshold of the thread's payoffs. |
| `character_refs`, `related_threads`, `decision_refs` | What the thread concerns. |
| `expected_resolution` | `{ book, chapter }`: where the thread is meant to close, possibly in a later book of the saga. |
| `intentional_open` | `{ reason, by, at }`: the thread is left open on purpose. |
| `non_linear` | The book tells the thread out of order, so the order of its setups and payoffs is not checked. |
| `points` | The points. |

### Points

| Key | Values |
|---|---|
| `id` | `p-…`, stable |
| `role` | `setup`, `foreshadowing`, `clue`, `red_herring`, `callback`, `reminder`, `partial_payoff`, `payoff`, `reveal`, `consequence`, `cause`, `motivation`, `dependency`, `contrast`, `parallel`, `theme`, `emotional_beat`, `promise`, `relationship` |
| `target` | Where the point happens (see [References](#references-and-uids)). |
| `threads` | The other threads this point belongs to. |
| `order` | An explicit order of the point, when it is given. |
| `design_status` | `proposed`, `approved`, `abandoned`, `obsolete` |
| `prose_status` | `not_written`, `implemented`, `to_verify`, `verified`, `stale` |
| `instruction` | What the point asks the prose to do. |
| `evidence` | `{ quote, ref, text_hash, verified_at, by }`: the proof that the prose does it. |
| `intentional` | `{ reason }`: an intentional exception to a check. For example, a payoff before its setup in a cold open. |
| `note` | Free text. |

How the roles and statuses work together:

- `setup`, `promise`, `foreshadowing` and `clue` plant a thread. A payoff before all of them is a finding.
- `payoff` and `reveal` pay it off. A `partial_payoff` does not close it.
- The design status and the prose status are separate. A point counts in the design while it is `proposed` or `approved`. Removing a point marks it `abandoned`, so it keeps its history.
- `verified` needs evidence, and evidence is only ever a quote taken from the text, never invented. When the quote is no longer in the text, the point goes `stale` (`threadEvidenceStatus`).

### The format

The multi-point format (`schema_version: 2`) is the only one read (`readNarrativeThreads`, `requireNarrativeThreads`) and the only one written (`serializeNarrativeThreads`, `newNarrativeThread`, `newThreadPoint`, `applyGraphDelta`).

- **A missing file** is a file without threads.
- **A file that does not say `schema_version: 2`** is refused with a problem that says so («bible/threads.md is not in the multi-point format (schema_version 2): …»): none of its threads is read, nothing converts it while it is read, and it is never written over. A writer that needs it (the Bible, Brainstorming, the MCP tools) refuses to change it, and the autopilot stops on it with the file named, as for any structured file of the Bible it cannot read. `threadsFileFormat` says which case a file is (`missing`, `multi-point`, `legacy`, `unknown`, `unreadable`).
- **A file of the old format** (no `schema_version`, or `1`: one `setup` and one `payoff` `{ chapter, note }` for each thread, a status among `open`, `paid` and `dropped`) is converted once, when the author asks for it: the problem says how («can be converted … «Convert to the multi-point format» in the Network or in the threads of the Bible, or edit_network with migrate: true»). `migrateLegacyThreadsFile(content, { sources })` is the conversion, the same on every host: every thread keeps its id, title and keys; `paid` becomes `resolved`; the setup and the payoff (a list of setups written by hand gives one point each) become approved points with ids that are the same on every conversion (`p-t001setup`, `p-t001setup2`, `p-t001payoff`), on the chapter they named (by its stable id when the book's sources are given and the chapter has one), the note as the point's instruction and every other key of the setup kept on the point; the points of a paid thread are only `to_verify` (no evidence is invented). A setup that names no chapter, and the setup of a thread that already has points, are kept as they are under the thread and said in the report. The keys of the file and its notes stay. A file already in the multi-point format comes back unchanged; one that cannot be read whole (its frontmatter, `threads` that is not a list, an unknown version, a thread without id or title or twice, anything the multi-point format would refuse once converted) is refused with its reasons and no content, and nothing is written. The private reader of the old format is in `packages/engine/src/graph/threads-migration.ts`: nothing else reads it.
- **One line of a thread** (`narrativeThreadLine`) is how the agents that plan, write or judge the prose are told it: its title, kind, priority and status, then its active points by role in the order of their chapters, and, for an open thread without a payoff, whether it is left open on purpose, expected to close in another book, or still to be paid off.

## Arcs (`bible/arcs.md`)

No formula is imposed: an arc says what it starts from, what is wanted and needed, its conflicts, its stages and where it is planned to end. It has a shape only when the author gives one.

```yaml
arcs:
  - id: arc-…
    title: Mara learns to trust
    kind: character            # character | subplot | relationship | theme
    subject_refs: [character:mara]
    scope: book                # book | saga
    initial_state: …
    desire: …
    need: …
    motivation: …
    inner_conflict: …
    outer_conflict: …
    stages:
      - { id: p-…, target: chapter:ch-…, kind: test, state: …, change: …, design_status: approved, prose_status: not_written, evidence: … }
    final_state_planned: …
    shape: positive            # positive | negative | tragic | ambiguous | flat | incomplete (optional)
    per_book: […]              # a saga arc: where it stands at the end of each book
    related_threads: [t-001]
```

A stage has a `kind`: `progress`, `regression`, `transformation`, `test` or `reveal`. It has the same design and prose statuses and the same kind of evidence as a point of a thread.

## Knowledge (`bible/knowledge.md`)

Who knows what, and from when. A proposition of the story has:

- a truth: `true`, `false` or deliberately `unknown`;
- a visibility: `private` or `reader_safe`;
- holders, each a character or the reader.

```yaml
propositions:
  - id: kn-…
    statement: The keeper's son is alive.
    truth: true
    secret_ref: secret:father-alive
    visibility: private
    holders:
      - { who: character:keeper, state: knows, from: chapter:ch-… }
      - { who: character:mara, state: believes_false, belief: He drowned., from: chapter:ch-…, until: chapter:ch-… }
      - { who: reader, state: suspects, from: chapter:ch-… }
```

A holder's `state` is `knows`, `suspects`, `ignores`, `believes_false`, `lies_about` or `forgot`. It may also have:

- `certainty`: how sure the holder is;
- `source`: how the holder learned it;
- `from` and `until`: the span in which the state holds.

A character who says something is not lying by that: only `lies_about` records a lie.

## Causality (`bible/causality.md`)

```yaml
links:
  - { id: cz-…, cause: timeline-event:the-wreck, effect: chapter:ch-…, kind: causes, necessary: true, note: … }
  - { id: cz-…, cause: …, effect: …, kind: prevents, necessary: false, world_rule: The tide loop, intentional: { reason: … } }
```

- **Kinds.** `kind` is `causes`, `enables`, `motivates`, `prevents` or `requires`. `necessary` says whether the effect needs the cause.
- **Story time.** The order of the story's time comes from the dates, never from the order of the chapters: a flashback tells later what happened before.
- **Nearness is not cause.** Two events side by side are linked only when a file says so.
- **Cycles.** A cycle of causes is a finding, unless the world allows it (`world_rule`: a time loop, a prophecy) or the link says it is intentional (`intentional: { reason }`). That key is written in `bible/causality.md` itself: the app's **Mark intentional** does not apply to causal links.

## Glossary (`bible/glossary.md`)

```yaml
terms:
  - { id: …, term: The Lantern, kind: nickname, refers_to: character:keeper, translations: { it: La Lanterna }, notes: …, scope: book }
```

`kind` is `name`, `nickname`, `title`, `term`, `translation` or `convention`. `scope` is `book` or `saga`.

## Contracts, scene plans, curve and voices

These live in the design of an entry of the Synopsis (`outline/chapters/<NNN>.md`) and in the frontmatter of the characters. The outline writer keeps the keys of a design it does not know.

- **The contract of a chapter** (`design.contract`) and **of a planned scene** (`design.scene_plan[i].contract`) has these keys:
  - `objective`: what the chapter or scene is for;
  - `preconditions`: what must hold before;
  - `must`, `must_not` and `may`: requirements with ids, what it must do, must not do and may do;
  - `results`: what holds at its end;
  - `freedom`: what the ghostwriter is free to decide;
  - `refs`: what it is about;
  - `evidence`: quotes that show the prose keeps it, with `text_hash` and `checked_at`.
  A written chapter whose contract has no evidence is a finding (`contract_unimplemented`).
- **The scene plan** (`design.scene_plan`) holds the intentions of each scene, never whole dialogues. Each scene has `id`, `title`, `pov`, `goal`, `beats`, `dialogue_intents` (what each exchange aims at and hides), `tension`, `transition` and an optional `contract`. A line is exact only when the author gives it (`exact_line`, binding or not).
- **The emotional curve** (`design.curve`) is planned on five axes from 1 to 10, each optional: `tension`, `curiosity`, `surprise`, `engagement` and `impact`. The author may add more (`custom`). What simulated or real readers perceive is kept apart, by source and by who said it. Every value is indicative, a plan or an impression, never a measurement.
- **The voice of a character** (`voice:` in `characters/<slug>.md`) has these keys:
  - `register`, `sentence_length`, `rhythm`, `lexicon`, `humor`, `idiolect` (turns of phrase) and `subtext`;
  - `under_stress`: how the voice changes under stress;
  - `avoid`: what the character never says;
  - `evolution`: how the voice evolves from a point of the book;
  - `social_context` and `approved_examples`.

## The graph

`loadGraphSources` reads the files once from a store, with what could not be read of each. `buildNarrativeGraph` makes the graph from them, pure and deterministic: the same files give the same nodes and edges in the same order.

- **Nodes:** `book`, `saga`, `chapter`, `scene`, `thread`, `arc`, `character`, `location`, `faction`, `item`, `secret`, `timeline-event`, `knowledge`, `contract`, `decision`, `glossary`, `voice`, `other`.
- **Edges:** the role of a point (`setup`, `foreshadowing`, `clue`, `red_herring`, `callback`, `payoff`, `reveal`, `consequence`, `cause`, `motivation`, `dependency`, `contrast`, `parallel`, `theme`, `emotional`, `promise`, `subplot`, `relationship`), a causal kind (`enables`, `prevents`, `requires`), or a structural link (`cross_book`, `knowledge`, `contract`, `arc_stage`).
- Every node and edge says where it comes from (`provenance`) and who may see it (`visibility`).

### Queries

Every list is a page of at most 500 items, and every traversal stops at depth 4.

| Query | Answers |
|---|---|
| `chapterThreads` | What a chapter must plant, recall and pay off. |
| `incomingOutgoing` | What leads to a chapter (or any node) and what depends on it. |
| `sceneObligations` | What a scene must do and must not know. |
| `unresolvedThreads`, `threadResolution` | What is still open, what is deferred to a later book, and what is left open on purpose. |
| `knowledgeAt`, `knowledgeHolderStateAt` | Who knows what at a point of the book. |
| `characterStateAt` | Where a character stands at a point of the book. |

### Checks

`checkNarrativeGraph` reads only the files' own relations and never invents one. Each finding has:

- a `code`;
- a `severity`: `error`, `warning` or `info`;
- `refs`: where it is;
- a `message` in English (`graphCheckText` gives the Italian).

| Code | Finding |
|---|---|
| `missing_ref` | A reference names nothing. |
| `legacy_ref` | A chapter is named by a number that a renumbering would break. |
| `duplicate_point` | The same point is recorded twice. |
| `payoff_before_setup` | A payoff comes before every setup of its thread. |
| `missing_payoff` | A thread is planted and never paid. Promises meant for a later book and threads left open on purpose are not findings. |
| `inconsistent_status` | Statuses contradict each other: a thread marked resolved with no payoff, or a point or an arc stage verified with no evidence. |
| `contract_unimplemented` | A written chapter's contract has no evidence. |
| `cross_book_unauthorized` | A reference points into a book the caller may not open. |
| `causal_cycle` | The causes form a cycle with no world rule and no intention. |
| `effect_before_cause` | An effect comes before its cause in the story's time. |
| `knowledge_before_acquisition` | A character uses knowledge before acquiring it. |
| `reveal_before_threshold` | A reveal comes before the secret's threshold. |
| `stale_evidence` | The evidence is no longer in the text. |

The errors come first, then the warnings, then the rest.

### Projections per viewer

What a viewer may see is filtered in the data, not only in an interface (`projectGraph`, `projectGraphText`). What a viewer may not see is not in the projection at all: the nodes, edges and labels that would reveal a secret beyond their position.

| Viewer | Sees |
|---|---|
| `author` | Everything. |
| `agent` with `secrets: author` | Everything. |
| `agent` with `secrets: threshold` | What a reader at its position has read. |
| `reader` at a position | What is behind the point reached. |
| `public` | Only what is public. |

Hidden beyond a position are:

- the secret itself;
- the reveals and payoffs ahead;
- the truth of a private proposition;
- what a red herring is;
- the title of a mystery not solved yet.

In an editorial run, the Director, the Brainstormer, the Ghostwriter and the Guardians that know the secrets as the author does (`secrets: author`: the Plot Weaver, the Secrets Guardian) get the author's view. The other examiners get the threshold view, and the readers get nothing.

### Impact

`analyzeNarrativeImpact` says what a change would touch before it is made. The change can be:

- removing an entity (a character, a place, a secret, an event, a thread);
- removing a chapter;
- rewriting the text of some chapters or scenes;
- removing points.

Each item says what is touched and why. It has a severity: `blocking` (the change breaks it), `warning` (it needs a look) or `info`. It also says whether the relation is in the files (`deterministic`) or only likely. The chapters to look at come in reading order.

### Deltas

A change of the graph proposed by an agent, the Copilot or an editor is a **delta**:

- `addThreads` and `updateThreads`;
- `addPoints`, `updatePoints` and `removePoints`;
- `addArcs`, `addLinks` and `addPropositions`.

Nothing applies a delta by itself:

- `validateGraphDelta` says what is wrong with it against the book: ids that do not exist or already exist, references that are not references or name nothing.
- `applyGraphDelta` turns it into file changes, each expecting the file as it was read, for the caller to commit in one commit, or not.

## For tools

The MCP endpoint of the personal server exposes the network to a book's clients:

- `read_network` reads the network as a reader at a position knows it: by default the last written chapter, so nothing ahead of it and no secret before its reveal. The whole network is given only when asked. It also gives the hash of each file.
- `check_network` runs the checks.
- `network_impact` says what a change would touch.
- `edit_network` applies a delta in one commit that expects the files as read (`expectedHashes`). It needs the write permission. A point or a stage it adds is `proposed` unless the author asked for `approved`. It is refused, and nothing is written, when the delta is wrong, when a locked decision covers what it changes, or when a file of the network cannot be read as the engine writes it. A `bible/threads.md` of the old format is refused with `migration_needed` (and the problem that says how) when the call changes threads or points; with `migrate: true`, which the author agrees to, the file is converted first (`migrateLegacyThreadsFile`, the chapters named by their stable ids) and the change is written over it in the same commit, and the answer says what was converted (`migrated`); `migrate: true` alone only converts it, and a file that cannot be converted is refused with `migration_refused`.
- `read_bible` gives the threads too, in the same format, and `edit_bible` does not change them: they are changed with `edit_network`.

No MCP tool assigns stable ids: that is done in the app (**Give them stable ids**).

## In the app

**The Narrative network** (Design → **Narrative network**) reads the book's files once and shows six views. Above them it offers **Give them stable ids** while written chapters or scenes have no uid. A `bible/threads.md` that is not in the multi-point format is said as a problem of the file, and none of its threads is shown; one of the old format is offered **Convert to the multi-point format** (to the author), which first says what it would do (the threads, the points made from their setups and payoffs, the paid threads now resolved, what is kept as it is), then writes it in one commit with **Convert**, expecting the file as it was read (a file changed meanwhile is a conflict, and **Read the book again** reads it), or says why the file cannot be converted.

- **Matrix**: the chapters in rows, the threads and arcs in columns, every point by its role and its design and prose status, a shared point marked as such. It can be filtered by kind, arc, character, design, prose and priority, and it pages through long books. A cell shows its points: where, the instruction, the evidence or its absence, an intentional exception with its reason, with **Open the text**, **Show it in the Synopsis** and **Edit «…» and its points**.
- **The editor of a thread**: the thread itself (title, kind, priority, status, what it is about) and each point with its role, place (chapter, then a scene or **The whole chapter**), what the prose must do, design and prose status, and evidence as a quote of the text (verified needs one). **Remove (mark abandoned)** keeps the point with its history, and **Restore** brings it back. A point shared with another thread is edited in that thread. **Add a point**, then **Save the thread**: the file is written only if it is as it was read.
- **Graph**: **Find a node**, focus on it, and see what is linked to it up to four **Levels** away, with the links that lead to it and those that leave it, and a link to the node's page.
- **Timelines**: who knows what in reading order (the reader and each character), the reveals of the secrets, the story's time with its causes (by the dates of the events, not the order of the chapters), and the order of the volumes of the saga.
- **Issues**: the findings of the checks, filtered by severity. **Mark intentional** records the author's reason in `bible/threads.md`; it is offered only for a payoff before its setup, a reveal before the secret's threshold (an intentional point) and a thread with no payoff (a thread left open on purpose), and never for causal links or the other checks. **Start a loop** and **Propose a solution** open the launcher of an editorial run with the issue as its objective (see [Editorial engine](editorial-engine.md#drivers)).
- **Curve**: the planned emotional curve of each chapter by axis, with what simulated and real readers perceived beside it, as indicative values, each with where it comes from.
- **Impact**: **Find what changes** (a character, a place, a secret, an item, a thread, a chapter), say whether it is removed or its text is rewritten, then **What would it touch?**: the chapters to look at, what is certain because the files say so, and the possible risks to check.

**The Bible**, in its threads section, lists every thread with all its points in reading order, adds a thread (**New thread**: title, kind, priority, then **Add the thread**) and opens the editor of each (**Edit «…» and its points**); **Open the Network** opens the Narrative network. A file it cannot read is said with its problems («bible/threads.md cannot be read, so its threads are not shown and nothing changes it»), and nothing is offered to change it but, for a file of the old format, **Convert to the multi-point format**, the same as in the Network.

**Network of this chapter**, on each chapter's page, says what leads to the chapter, what it must plant, recall and pay off, what else happens there, what depends on it later, the arcs that change there, the secrets it must not reveal yet, its obligations (objective, must, must not, may), what its characters do not know yet, and how much of what is designed is written. With threads of the old format it does not say that nothing reaches the chapter: it offers their conversion, as the Network does.

## Limits

- The graph is derived and never saved. Only the canonical files are written, each in one commit that expects the file as it was read.
- Evidence is only ever a quote taken from the text.
- The checks never block a write. They are findings for the author, the Director and the auditors.
