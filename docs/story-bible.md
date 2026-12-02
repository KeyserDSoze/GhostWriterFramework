# The Story Bible: decisions, questions, threads, the Constitution and checks

The Bible page under Planning composes everything the book has agreed, from its own files (the format is in `repository-spec.md`, «The Synopsis and the Story Bible»). This note says how the parts work together.

## Decisions and open questions (`bible/decisions.md`)

- Capture what you settle in the Bible (**Decisions**), or let Brainstorming propose it (`propose_bible_decisions`, the hook an agent calls to «capture this decision»: it proposes the file, you confirm, nothing is written before). Brainstorming can also propose shared themes, tone, audience, world rules and new threads (each with the chapter that plants it and the one that pays it off, written as points of the multi-point format) with `propose_bible_edits`; every file is shown and confirmed first. A decision captured by an agent is always **open**.
- **Lock** a decision (the button is yours: no agent can press it, and `edit_bible` of the MCP endpoint captures open too). From then on:
  - the writing autopilot and the agents of the editorial runs are told it in every request as your instruction; a step of the autopilot whose result touches what it covers is not committed: it is repeated once with the reason, then the run stops and names the decision (open the decision again in the Bible, or change the request, and resume);
  - an editorial run never applies a version that touches what it covers: the version stays a draft, and the run says why;
  - Brainstorming is told it, flags its own proposals that touch it, and the Copilot's apply asks you «apply it anyway, or leave it» instead of applying.
- What a decision covers is what you say: `chapters` (the entry of these chapters in the Synopsis is held), `files`, `secrets`, and `avoid` (phrases the new text must not have). A decision with none of them still binds by words: it is in the instructions of every agent.
- **Open questions** are the story's still-unsettled points: the director's questions about the story, Brainstorming's and the Copilot's. You answer them (optionally recording the answer as a locked decision); the agents never settle them, and the autopilot closes its own question in the file when you have answered it in the autopilot.
- **In a volume of a saga** the locked decisions of the saga bind too. A decision of the book may say that it is a local exception to one of the saga's (`exception_of`, only while it is open) or that it goes against it (`overrides`); a locked decision of the book that contradicts a locked decision of the saga is a conflict only you settle. See [Sagas](sagas.md#decisions-and-conflicts).

When a structured Bible file cannot be parsed, it is not treated as empty and is never rewritten from a partial reading. The Autopilot stops, and the file that must be corrected is linked from the error. This is the fail-closed boundary that keeps locked decisions, world rules and threads from disappearing silently.

## Threads (`bible/threads.md`)

A thread is something the story plants and has to pay off: an object, a promise, a danger. Edit them in the Bible. A secret has its own clues and reveal in its file; a thread is everything else the reader is promised.

The file is in the multi-point format (`schema_version: 2`), the only one read. A thread has:

- a kind: a mystery, a promise, a subplot, a setup, a motif, a relationship, a question or a danger;
- a priority and a status: `open`, `active`, `resolved`, `dropped`, or `deferred` to a later book;
- any number of **points**: setups, foreshadowing, clues, red herrings, callbacks, reminders, partial payoffs, payoffs, reveals, consequences and more.

How the points work:

- **Shared, never copied.** Each point is one record on a chapter or a scene (or on a chapter of another book of the saga). A point that serves several threads is shared, never copied.
- **Two statuses.** A point has a design status (`proposed`, `approved`, `abandoned`, `obsolete`) and, apart from it, a prose status (`not_written`, `implemented`, `to_verify`, `verified`, `stale`).
- **Evidence.** `verified` needs evidence, and evidence is only ever a quote taken from the text. When the quote leaves the text, the point goes stale.
- **Intentional exceptions.** A point may carry an intentional exception to a check, with its reason: a payoff before its setup in a cold open. A thread may be told out of order (`non_linear`), left open on purpose (`intentional_open`), or expected to close in a later book of the saga (`expected_resolution`). None of these is then a finding.
- **The thread's own secret.** A thread about a secret (`secret_ref`) cannot pay off before the secret's reveal.

What the author does with them:

- **In the Bible.** The threads section lists every thread with all its points in reading order, their roles and statuses. **New thread** adds one (a title, a kind and a priority, then **Add the thread**). **Edit «…» and its points** opens the editor of a thread: its title, kind, priority, status and what it is about, and each point (role, place, what the prose must do, design and prose status, evidence as a quote of the text); a point removed is marked abandoned, never deleted. **Open the Network** opens the Narrative network.
- **With Brainstorming.** Brainstorming proposes new threads with `propose_bible_edits` (`addThreads`: a title, and if it says them a kind, a priority, a status, what the thread is about, the chapter that plants it and the one that pays it off). They are written in the multi-point format, the chapters as a `setup` point and a `payoff` point, and nothing is written before you confirm.
- **A file in another format.** A `bible/threads.md` that does not say `schema_version: 2` is refused with a problem that says so: none of its threads is read, and nothing writes over it. The Bible says «bible/threads.md cannot be read, so its threads are not shown and nothing changes it» with the problem, Brainstorming and the MCP tools refuse to change it, and the autopilot stops and links the file. A missing file is a book without threads.
- **A file of the old format** (one setup and one payoff for each thread, `open`, `paid` or `dropped`) is converted when you ask for it: **Convert to the multi-point format**, in the threads of the Bible, in the Narrative network or beside a chapter, says first what it would do and then writes it in one commit; through MCP, `edit_network` with `migrate: true`. Every id, title, note, status (`paid` becomes `resolved`), chapter and key is kept, the setups and payoffs become points, and a file that cannot be converted is said with its reasons and left as it is (see [Narrative network](narrative-network.md#the-format)).
- **The checks.** The threads are checked by the narrative network (`checkNarrativeGraph`, the Issues of the Narrative network), not by the checks of the design.
- **The other files.** The threads are part of the **narrative network** of the book, with the arcs (`bible/arcs.md`), who knows what (`bible/knowledge.md`), what causes what (`bible/causality.md`), the glossary (`bible/glossary.md`), and the contracts, scene plans and curves of the Synopsis entries. The format and the checks are in [Narrative network](narrative-network.md).

## The Constitution (`bible/vision.md`)

The **Constitution** («Costituzione narrativa») says what the author wants the work to communicate and to be, and the limits within which every agent works. It is neither the Director's prompt nor the Synopsis. In the Bible it is the section **Constitution**.

It holds only what no other file says, and it refers to the files that say the rest, copying nothing twice:

- the description in `outline/book.md`;
- genre, audience, tone and themes in `bible/themes.md`;
- the rules of the world in `bible/world.md`;
- the locked decisions in `bible/decisions.md`.

| Section | Label (en / it) | What it holds |
|---|---|---|
| `experience` | Experience for the reader / Esperienza per il lettore | What the reader should feel, while reading and after. |
| `identity` | Identity of the work / Identità dell'opera | What the work is, and what it is not. |
| `messages_primary` | Main messages / Messaggi principali | What the work must say above all. |
| `messages_secondary` | Secondary messages / Messaggi secondari | What it may also say, without insisting. |
| `purpose` | Purpose / Finalità | Why the work exists: what it is for. |
| `boundaries` | Creative boundaries / Confini creativi | The limits the writing stays within. |
| `principles` | Principles that cannot be given up / Principi irrinunciabili | What is never given up, whatever changes. |
| `avoid` | To avoid / Da evitare | What the work must never do or be. |
| `open_to_rethink` | Open to being rethought / Ripensabile radicalmente | What the agents may rethink from the ground up. |
| `protected` | Protected / Protetto | What no agent may touch. |

Each section is a list of items in the frontmatter (`type: bible`, `id: bible:vision`, `schema_version: 1`); the body is free notes. An item is:

```yaml
- id: v-001                  # never reused
  text: The sea is never a metaphor for death.
  status: locked             # author | locked | adopted | proposed | rejected
  kind: constraint           # intent | preference | recommendation | constraint
  by: author                 # author | director | brainstormer | editorial | autopilot | copilot
  date: 2026-12-01
  source: …                  # the file or reference it comes from or refers to
  reason: …                  # why an agent proposed it, or why it was rejected
  history: [{ at, by, from, to, reason }]
```

An item's text is at most 1,200 characters, and a section holds at most 60 items.

### Whose each item is

| Status | Label | Binds the agents | What the author can do |
|---|---|---|---|
| `author` | Yours | yes | **Edit**, **Lock**, **Remove** |
| `locked` | Locked | yes; no agent may change it or work around it | **Unlock** |
| `adopted` | Adopted by the director | yes, and it stays distinguishable from the author's own word | **Adopt as yours**, **Reject** |
| `proposed` | Proposed by … | no: it is a draft, never the author's will | **Adopt as yours**, **Reject** |
| `rejected` | Rejected | no | **Adopt as yours** |

- **Only the author locks.** A proposal never becomes the author's by itself.
- **Proposals.** Agents add proposals: a `book-overview` run proposes the main and secondary messages and the experience it found (`by: editorial`).
- **Adoption under delegation.** The Director adopts a proposal only when the author delegated the choice. What it adopts binds, marked as adopted.
- **The author's own items.** **Add** writes an item that is the author's from the start.
- **Filtering.** The section can show everything, only what binds, or only the proposals.

### What the agents are told

Every agent gets the items that bind, as constraints: the author's, the locked ones (as LOCKED) and those the Director adopted. It also gets the audience, tone and themes of `bible/themes.md` and one line of freedom: what may be rethought and what must not be touched.

- Only the agents that review proposals see them, marked as proposals.
- In a volume of a saga, the Constitution of the saga (`bible/vision.md` of the saga's repository) binds every volume, and its items are marked as the saga's.
- A Constitution that cannot be read is not shown, nothing is written to it, and the agents do not work with it until it is corrected.
- The reader never shows it.

## What is shown

- **All the chapter designs**: a table of the 17 fields of every chapter, the gaps in the needed fields (goal, point of view, main events, ending) marked in words and in colour, with a search and filters (only the gaps, only the chapters missing one field, only those with a finding).
- **One shared audience**: the Bible's audience is the value the Autopilot, Copilot and Brainstorming use. The older audience in the brief stays only as compatibility data when the Bible has none.
- **Timeline** and **Guidelines**: the events in the order of their dates with the chapter each is anchored to; the guidelines edited in place.
- **Checks**: findings with severity («Warning», «To look at») and chapter, filtered by severity. The **spoiler check on written text** reads the chapters already written when you ask, and lists the sentences that state a secret before its reveal. The director's review of a written chapter gets the spoiler check of that chapter as evidence. The threads are checked by the narrative network, in the Issues of the Narrative network.
- **Constitution**: the items of `bible/vision.md`, section by section, with whose each one is and the actions it allows (see above).
- **Threads**: every thread with all its points, a new thread, and the editor of a thread and its points (see above).
- **From the saga**: for a volume of a saga, the canon it inherits with where each entry lives, the book's entries that add to one of the saga, and the conflicts only you settle (see [Sagas](sagas.md#shared-canon-and-inheritance)).

## For tools

MCP (`/mcp` of a book on the personal server): `read_bible` (the threads included, in the multi-point format), `read_design` (with `written` for the spoiler check) and `edit_bible` (decisions, questions, themes, tone, audience and rules: not the threads). `bible/` is not written with `write_file`. The threads, the arcs, the knowledge and the causes are read and changed with `read_network`, `check_network`, `network_impact` and `edit_network` (see [Narrative network](narrative-network.md#for-tools)).
