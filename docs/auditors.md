# Auditors (Editorial Quality Engine)

An **auditor** is a specialised reviewer of the book. Each one has:

- a mandate (its prompt), criteria and a method;
- the scopes and the kinds of content it applies to;
- what each of its findings must carry;
- where it runs: the standalone **Audit**, the editorial loops, or both.

The same auditors and the same findings serve the Audit page and the [editorial runs](editorial-engine.md).

The quality engine lives once in [`narrarium-engine`](../packages/engine/README.md) (`src/quality/`). The author sees and changes the auditors on the **Auditors** page of the book (Evaluation → **Auditors**), and chooses them in the **Audit** (Tools → **Audit**): see [In the app](#in-the-app).

## The built-in auditors

There are twenty-one built-in auditors, in English and Italian. They include the eight **Custodians** («Custodi»), the keepers of the plot, the continuity, the secrets and knowledge, the timeline and causality, the characters and arcs, the voices, the author's identity, and the universe and saga. The Custodians are auditors like the others.

**The Devil's Advocate is not an auditor.** It is one of the Provocateurs of the editorial team: it objects, it does not check. The Guardians are not auditors either: they argue, the auditors check, and neither ever takes the other's place in a run. See [The editorial team](team.md).

| Order | Slug | Name (en / it) | Scopes | Reads | Notes |
|---|---|---|---|---|---|
| 10 | `narrative-contracts` | Narrative contracts / Contratti narrativi | chapter, scene | prose, synopsis, design, script | Blocking from `high` |
| 20 | `secrets-knowledge-keeper` | Secrets and knowledge keeper / Custode dei segreti e delle conoscenze | book, chapter, scene, paragraph | prose, synopsis, design, script | Custodian. Reads the author's secrets (`secrets: author`). Related Guardian `secrets-guardian`. Blocking from `high` |
| 30 | `continuity-keeper` | Continuity keeper / Custode della continuità | book, chapter, scene, paragraph | prose, synopsis, design, script | Custodian. Related Guardian `continuity-keeper`. Blocking from `high` |
| 40 | `timeline-causality-keeper` | Timeline and causality keeper / Custode della cronologia e della causalità | book, chapter, scene | prose, synopsis, design, script | Custodian. Blocking from `high` |
| 50 | `plot-keeper` | Plot keeper / Custode della trama | book, chapter, scene | prose, synopsis, design, script | Custodian. `verify_and_propose`. Related Guardian `ledger-keeper` |
| 60 | `characters-arcs-keeper` | Characters and arcs keeper / Custode dei personaggi e degli archi | book, chapter, scene | prose, synopsis, design, script | Custodian |
| 70 | `pov-narrator` | Point of view and narrator / Punto di vista e narratore | chapter, scene, paragraph | prose, script | |
| 80 | `voices-keeper` | Voices keeper / Custode delle voci | chapter, scene, paragraph | prose, script | Custodian |
| 90 | `author-identity-keeper` | Author identity keeper / Custode dell'identità d'autore | book, chapter, scene | prose, synopsis, design, script | Custodian |
| 100 | `editorial-evaluation` | Editorial evaluation / Valutazione editoriale | book, chapter, scene, paragraph | prose | Scores (`scoring`). Carries the book's evaluation style |
| 110 | `ghostwriter-style` | Ghostwriter style / Stile del ghostwriter | chapter, scene, paragraph | prose | |
| 120 | `universe-saga-keeper` | Universe and saga keeper / Custode dell'universo e della saga | saga, book, chapter, scene | prose, synopsis, design, research, script | Custodian |
| 130 | `show-dont-tell` | Show, don't tell / Mostrare, non dire | chapter, scene, paragraph | prose | |
| 140 | `dialogue-subtext` | Dialogue and subtext / Dialoghi e sottotesto | chapter, scene, paragraph | prose, script | |
| 150 | `pacing-structure-tension` | Pacing, structure and tension / Ritmo, struttura e tensione | book, chapter, scene | prose, synopsis, design, script | |
| 160 | `grammar-syntax` | Grammar and syntax / Grammatica e sintassi | chapter, scene, paragraph | prose | |
| 170 | `punctuation-typography` | Punctuation and typography / Punteggiatura e tipografia | chapter, scene, paragraph | prose | |
| 180 | `repetition-redundancy` | Repetition and redundancy / Ripetizioni e ridondanze | chapter, scene, paragraph | prose | |
| 190 | `fact-check-sources` | Fact-check and sources / Verifica dei fatti e delle fonti | book, chapter, scene, paragraph | prose, synopsis, design, research, script | Related Guardian `domain-expert` |
| 200 | `originality-cliche` | Originality and clichés / Originalità e cliché | book, chapter, scene, paragraph | prose, synopsis, design, script | Audit only, not in the loops |
| 210 | `themes-symbolism` | Themes and symbolism / Temi e simbolismo | saga, book, chapter, scene | prose, synopsis, design, script | Audit only, not in the loops. Related Guardian `moral-stress-test` |

- `order` is the priority. When a run cannot call every auditor, the lower order goes first: the checks of correctness before those of style.
- Unless the table says otherwise, a built-in auditor:
  - runs both in the Audit and in the loops;
  - checks in `verify` mode;
  - sees the secrets only up to the reader's threshold (`secrets: threshold`).
- `version` is the version of a built-in's definition. It goes up when a release changes its texts or rules, so the findings it made before become stale.

## The profile of an auditor

| Key | What it says |
|---|---|
| `type: auditor`, `id` | `auditor:<slug>` for a built-in one, `auditor:custom:<slug>` for the author's own. |
| `version` | The revision of what it checks. |
| `name`, `description` | How it is named and what it is for. |
| body | The **mandate**: its prompt. |
| `categories` | What it is about (for example `secret`, `timeline`). |
| `criteria` | `{ id, name, description }`: what it checks, one by one. |
| `methodology` | How it checks. |
| `evidence` | What each finding must carry: `quote`, `reference` or `general`. |
| `severity` | `{ default, blocking_from }`, from `critical`, `high`, `medium`, `low`, `informational`. |
| `scopes` | `saga`, `book`, `chapter`, `scene`, `paragraph`. |
| `content_types` | `synopsis`, `design`, `prose`, `research`, `script` (the Scripts of the scenes, judged as direction: intentions, not sentences). |
| `genres` | It applies only to these genres, when set. |
| `secrets` | `threshold` (what a reader at that point knows) or `author` (every secret). |
| `activation` | `{ standalone, loop }`: whether it runs by itself in the Audit and in the editorial loops. |
| `mode` | `verify` (it finds), or `verify_and_propose` (it also proposes a fix). |
| `capability` | The model task it runs on. |
| `max_findings` | 1–50, default 10. |
| `blocking`, `weight`, `scoring` | Its policy: whether its findings can block, its weight, and whether it scores. |
| `covers` | The Guardians whose themes it shares (`AUDITOR_RELATED_GUARDIANS`): a hint for the interface, never a reason to skip a Guardian or an auditor. |
| `enabled`, `order`, `language` | Whether it runs, its priority and its language. |

The definition is the name, description, mandate, categories, criteria, method, evidence, severity, scopes, content types, secrets, mode and genres. Every edit of the definition raises `version` (`serializeAuditor`), and the findings made by an older version become stale. The other keys are settings: changing them keeps the version.

## Layers: built-in, account, book

The auditors in force are the built-in ones, then the author's account, then the book (`mergeAuditors`, `loadBookAuditors`).

- A layer changes an auditor of the layers below by its id, and adds its own.
- **A file that changes a built-in auditor says only what it changes.** A file of two lines can turn one off, and what a later release improves in the rest still reaches the book. A built-in auditor stays built-in.
- **The author's own auditor** (`auditor:custom:<slug>`) says everything.
- The book's files are `auditors/<slug>.md`: the frontmatter and the mandate as the body.
- The engine also accepts a layer of the author's account between the built-in ones and the book (`loadBookAuditors(store, language, { account })`), meant to hold auditors every book of the author shares. No host passes one yet: the app neither loads nor edits account-level auditors, and the Auditors page works on the book's files only.
- Keys this version does not know are kept and written back. A file with problems makes an auditor with warnings, which never runs.

### Reset and clone

- **Reset to default** (`resetAuditor`) removes the book's change of a built-in auditor by deleting its file, guarded by the hash read. The author's own auditor is not a change: it is deleted, not reset.
- **Duplicate as custom** (`cloneAuditor`) copies any auditor as one of the author's own: `auditor:custom:<slug>`, version 1, enabled, with every field of its definition. A copy never takes the file of a built-in one: its slug gets `-copy` when it would.

## The evaluation style is the «Editorial evaluation» auditor

The evaluation styles (`evaluation-guidelines.md` and `evaluation-styles/<slug>.md`, chosen by `evaluation_style` in `book.md`) become the Editorial evaluation auditor. No file is moved or rewritten.

- Each style becomes an auditor with:
  - its title;
  - its criteria;
  - its body (the critical method and the severity) as `methodology`;
  - the settings of the built-in `editorial-evaluation`, or of the book's change of it.
- The main style is the book's `auditor:editorial-evaluation`. A custom style is `auditor:evaluation-style:<slug>`, an id no auditor file can take. An editorial run may name it.
- Only the selected style runs. A style with warnings makes an auditor with warnings, which never runs, just as the autopilot never judges with such a style.
- In the Audit, the Editorial evaluation runs as the complete-coverage audit: one call for each chunk of the sources, then the synthesis.

## Selection

`selectAuditors` chooses the auditors of one run: the Audit, or a step of an editorial loop. It works in this order:

1. **Applicability**: the scope, the kind of content, the genre.
2. **Mode**: an auditor runs where its `activation` says, unless it is chosen by name.
3. **Budget**: a small fix never costs twenty calls.

The Guardians of the editorial team are not selected here: a Guardian never takes an auditor's place, nor an auditor a Guardian's (B37).

Every auditor left out says why:

| Reason | Meaning |
|---|---|
| `disabled` | It is turned off. |
| `invalid` | Its file has problems. |
| `not_applicable` | It does not check this kind of work on this part of the book. |
| `not_in_mode` | It does not run here unless chosen. |
| `budget` | It is over the limit of calls. |
| `unknown` | No such auditor exists in the book. |

## Auditors in the editorial loops

In an editorial run every selected auditor is one call of the **review** phase of every round. It reads the version against its mandate and returns findings. The Director decides on them with the ideas of the room (see [Editorial engine](editorial-engine.md#a-round)). A run calls at most 24 auditors. The launcher offers only the auditors that apply to the preset and to the part chosen. In the Scripting presets the auditors whose content types include `script` review the Script of the round.

**A long Synopsis** is never sent to an auditor whole in one call, nor cut where a call ends: its entries are read in windows of consecutive chapters (`synopsisAuditWindows`: at most 20 entries and about 24,000 characters each, every entry whole, a window overlapping the one before by 2 entries so that what lies across a border is read whole by both), one call per window, and the findings of the windows are merged: one that two windows saw in their overlap is one finding.

Where the findings of a run go depends on what the auditors read:

- A run that made versions judged its versions, not the book, so its findings stay in the run.
- A run that only judged the book's text as it is (no version made) adds its auditors' findings to the audit report of its chapter or of the book, in the same list as those of the Audit, with the run and the round as their provenance (see [Reports](#reports-audit)).

## Findings

A finding says:

- what is wrong or could be better;
- where: a text anchor on the text it was made on, or explicitly general;
- who found it: an auditor and its version, or a deterministic check;
- on which text (`targetHash`);
- what was decided of it.

| Field | Values |
|---|---|
| kind | `deterministic` (a rule is broken and anyone can verify it), `semantic` (a judgement of meaning, coherence or effect), `style` (a preference), `creative_suggestion` (an opportunity, not a defect). Style preferences and suggestions are never merged with errors and never block. |
| severity | `critical`, `high`, `medium`, `low`, `informational` |
| certainty | `confirmed`, `probable`, `possible`, `needs-context` |
| origin | `audit`, `loop`, `deterministic` |

A finding found by several auditors is one cluster («Found by N auditors»).

An auditor in `verify_and_propose` mode (the plot keeper) may also give **proposals**: ideas, not defects, such as what is already written that could become a clue, a callback or a payoff (at most 8 per reply). They are kept in the report apart from the findings (`auditorProposals`), never as defects, and nothing applies them by itself.

### Lifecycle

`transitionFinding` is a small state machine. The statuses are:

- `open`, `accepted`, `dismissed`, `false_positive`, `intentional`, `deferred`;
- `in_resolution`, `proposed_fix`, `fixed_pending_verification`, `verified`;
- `stale`, `reopened`, `resolved`.

Its rules:

- An agent that says it fixed something only reaches `fixed_pending_verification`.
- Only a verification made on the text as it is now, of a text that really changed, makes a finding `verified`.
- `dismissed`, `false_positive` and `intentional` need a reason.
- A closed finding (`dismissed`, `false_positive`, `intentional`, `verified`, `resolved`) only opens again as `reopened`, with a reason.
- The history is appended to, never rewritten. Its actors are the author, the Director, an auditor, an agent and the system.
- `resolved` is the site's earlier status: the author's declaration that the finding is solved, which is not a verification.

Resolving findings starts a [`finding-resolution`](editorial-engine.md#presets) run on the findings of one chapter (at most 40 at a time). The findings are `in_resolution` while it works, and nothing is applied without the author.

### Staleness and anchoring

A finding goes `stale` when what it was judged against changed (`refreshFindingStates`). The reasons, most important first:

- `passage_removed`: the passage is gone;
- `text_changed`: the text changed, for a finding that is not anchored;
- `auditor_changed`: the auditor's version changed;
- `contract_changed`: a contract it was judged against changed;
- `passage_edited`: the passage was edited. The finding is kept and only flagged.

A finding follows its passage with the same anchoring as the annotations, and it is never attached to another sentence. A quote is at most 3,000 characters. A rerun of the Audit merges what it finds again with the findings already there (`mergeRerun`), keeping their status, notes and history.

## Reports (`audit/`)

The reports are the files the site's Audit has always written:

- `audit/book.md`;
- `audit/chapters/<chapter>/chapter.md`;
- `audit/chapters/<chapter>/paragraphs/<scene>.md`.

Each is Markdown with the whole report in the frontmatter and a body for people.

Compatibility works in both directions:

- The engine reads every file the site writes. The site's statuses (`open`, `resolved`, `ignored`, `false-positive`, `needs-review`) are mapped (`readFindingStatus`).
- It writes files the site still reads: each finding's `status` is one the site knows, and the engine's own status is in `qualityStatus` when it says more.
- Every new field is optional, unknown keys are kept, and a report of the site is written back byte for byte.
- The findings of an editorial run that judged the book's text as it is go into the report of its target, in the same list as those of the Audit (`upsertLoopFindings`): origin `loop`, with the run and the round, and the decisions already taken on a finding found again are kept. A report that cannot be read is never rewritten from a partial reading; the findings then stay in the run.

## In the app

**The Auditors page** (Evaluation → **Auditors**, also reached from the Audit with **Configure the auditors**):

- **The list** shows every auditor of the book: the built-in ones, those the book changed, the author's own, and the evaluation style as the Editorial evaluation. For each it shows whether it is on, whether it blocks, its problems, its scopes, what it reads, and where it runs by itself (the Audit, the editorial loops, or only when chosen by name). A switch turns each one on or off without deleting it.
- **The editor** shows every field of the chosen auditor, in sections: Identity (name, description, mandate), Method and criteria, Evidence and severity, Where it runs, What it returns. **Save** writes only what differs from the built-in definition into `auditors/<slug>.md`; **Discard the changes** drops the edit. A change made elsewhere since the auditor was opened is never overwritten.
- **Reset to default** deletes the book's change of a built-in auditor, **Duplicate as custom** copies any auditor as the author's own, **New auditor** creates one (then **Create**), and **Delete** removes an auditor of the author's own.
- The auditor of the evaluation style takes its name, criteria and method from the style, which is edited on its own page (**Open the evaluation style**).
- The Devil's Advocate is not in the list: the page says it is one of the Provocateurs (and that the Guardians are not auditors either), with **Open the Provocateurs**.
- **Where they run** previews which auditors a run would call for a part of the book, a kind of content and a mode (the Audit or an editorial loop), how many calls that is, and why each other auditor is left out.

**The Audit** (Tools → **Audit**):

- **Auditors of this audit** chooses who reads the text: **Defaults** (those that run in the Audit and apply to this part), **All** or **None**. Each one is a call of its own. The Editorial evaluation runs as the complete-coverage audit, never twice.
- The findings can be filtered by status, by auditor (the complete-coverage audit is one of the choices), by part of the book and by version of the auditor, besides severity, certainty and category. A stale finding says why, and a finding found by several auditors says so.
- Each finding offers what its status allows: an open one can be accepted, dismissed, marked as a false positive or intentional, deferred, or marked as fixed; a closed one can only be reopened. Dismissing, false positive, intentional and reopening ask a reason; deferring takes an optional one. **Verify** asks its auditor again on the current text.
- Several findings can be selected: accepted, dismissed or deferred together, **Verify the selected**, or **Resolve the selected**, which starts a `finding-resolution` run on them.
- **Proposals of the auditors** lists the proposals apart from the findings.
- A new audit run keeps the findings found before, with their status, notes and history.

## For tools

The MCP endpoint of the personal server exposes the auditors and the findings to a book's clients:

- `list_auditors` lists the auditors as the engine loads them;
- `read_findings` reads the findings of the reports with their lifecycle;
- `decide_finding` changes the status of one finding with a reason, in one commit that expects the report as read. A client can declare a fix but never verify it: a declared fix stays `fixed_pending_verification`. The author's decisions are relayed only when the author asked.

## Limits

- An auditor's judgement is the model's: the engine checks the mandate, the anchoring and the pipeline, not the truth of a finding.
- A finding blocks a version only when its auditor's policy makes it blocking (`blocking`, `severity.blocking_from`). Style preferences and creative suggestions never block, and no average score makes up for a blocking finding.
- The Audit and the loops never change the text: a fix is a version that the author or the policy of a run applies.
- Account-level auditors are not edited in the app: the Auditors page changes the book's files only.
