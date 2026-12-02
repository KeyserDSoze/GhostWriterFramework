# The Script format

The format of a scene's Script, its ledger, its editor and its proposals.

A **Script** is the direction of one scene: its events in order, actions, reactions, dialogues as intentions, the point of view, the setting, what is learned and hidden, the obligations. It sits between the Synopsis (Design) and the prose (Writing); see [Environments](environments.md). The format is the core's (`narrarium/script`: `packages/core/src/script/`), read by a lossless parser that every host shares: the web app's editor, the engine, the personal server and the MCP servers.

The next sections, up to *The script ledger*, are the text of `SCRIPT_GRAMMAR` as it is: the same words the Ghostwriter receives when it generates a Script. Its part from «A script is the direction of one scene» is `SCRIPT_LEGEND`, which the merges and regenerations of Scripts and the core MCP server send.

A script lives in `scripts/<chapter-slug>/<NNN-scene-slug>.md`: a YAML frontmatter (`type: script`, `id`, `chapter`, `paragraph`, `number`,
`title`, and optionally `scene_uid`/`chapter_uid` — the stable uid of its scene and chapter, which the association prefers to the path — and any
key of the author's) and a body in this format.

## Reading a body

The body is read one line at a time; the first rule that matches decides what the line is:

1. blank (only spaces) — kept where it is;
2. `# …` — a comment of the author (never parsed, never sent to an agent);
3. `@name{content}` — a v2 directive (`name` in lower case); any other line starting with `@` is an error (`invalid-command-syntax`);
4. `}` or `{/kind}` alone — closes the innermost open block;
5. `{kind attr=value …` — opens a block (`kind` in lower case; a kind the format does not know is kept with a warning);
   `{kind attr=value …}` closed on the same line, with a known kind and only attributes, is an empty block;
   any other `{…}` closed on its line is a v1 emotion (`{Mara is afraid}`);
6. `[kind attr=value …] text` — an element, when `kind` is a known kind (or an unknown lower-case kind followed by attributes or text);
   any other `[…]` is a v1 telling beat (`[Plan the scene beats here]`);
7. `(…)` a v1 action, `«…»` a v1 dialogue idea (its notes follow), `Location: …` the v1 place;
8. anything else is free text.

Attributes are `key=value`, `key="quoted value"` (with `\"` and `\\` as escapes) or `key='single quoted'`; a word that is not an
attribute is kept and reported (`loose-attribute-text`). Blocks nest; a block never closed is an error that makes the body editable as text only.

## Keeping every byte

A body printed without changes is the same text, byte for byte: line endings (LF or CRLF), the last newline or its absence, indentation, quotes and
the order of the attributes, unknown kinds, attributes and directives, comments and blank lines. An edit changes only the lines of what it edits; a
new line takes the indentation and the line ending the file uses.

## Format 4

Format 4 adds kinds to the blocks and elements of v3 and nothing else: `{beat}`, `{contract}` (`[must]`, `[must_not]`, `[may]`,
`[precondition]`, `[result]`, `[freedom]`), `{state at=start|end}` (`[state target=…]`), `[event]`, `[reaction]`, `[gesture]`,
`[movement]`, `[thought]`, `[sense]`, `[transition]`, `[knowledge]`, `[setup]`, `[payoff]`, `[callback]`, `[note]`, the secret elements
`[limit]`, `[dialogue_surface]`, `[dialogue_hidden]`, and the attributes `id`, `locked`, `intent`, `exact`, `binding`, `aim`, `hides`,
`speakers`, `time`, `tone`, `pace`, `stakes`, `question`, `lens`. No marker is needed: every older body is a body of format 4.

A script is the direction of one scene, not its prose: the events in order, actions, reactions, dialogues as intentions, the point of view, the
setting, what is learned and hidden, the obligations. One construct per line. `{ … }` are BLOCKS that hold other lines and close with a `}` line of
their own; `[ … ]` are ELEMENTS (one line, optionally followed by text); `@command{…}` are DIRECTIVES; `# …` is a comment of the author.

### Blocks

| Syntax | Meaning |
| --- | --- |
| `{section title="…" goal="…" pov=character:id location=location:id time="…" tone="…" pace="…" stakes="…" question="…" lens="…"` | The scene. `goal` is the scene goal, `pov` the point of view. |
| `{dialogue speaker=character:id speakers="character:a character:b" aim="…" hides="…" subtext="…" information="…" effect="…"` | An exchange: what it aims at, what it hides, what it tells, what it changes. Put [line] elements inside. |
| `{secret ref=secret:id mode=protect\|seed\|partial\|misdirect\|reveal` | A secret in play and how the scene treats it. Put its elements inside: [surface], [reveal], [truth], [belief], [clue], [forbidden], [misdirect], [limit], [dialogue_surface], [dialogue_hidden]. |
| `{location ref=location:id …}, {character ref=character:id …}, {item ref=item:id …}, {faction ref=faction:id …}` | A canon reference around the elements that concern it. |
| `{timeline ref=timeline-event:id date="…"` | Anchors the elements inside to an event of the timeline. |
| `{beat kind=action\|reaction\|turn\|reveal\|decision\|transition tension=1-10` | An event of the scene, in order, with its elements inside. |
| `{contract` | What the scene must do: [must], [must_not], [may], [precondition], [result], [freedom] inside. |
| `{state at=start\|end` | How things stand when the scene starts or ends: [state target=ref] elements inside. |

### Elements

| Syntax | Meaning |
| --- | --- |
| `[tell] …` | A telling beat. |
| `[action] …` | A physical action. |
| `[emotion] …` | An emotion, a state of the body or of the mind. |
| `[line speaker=character:id intent="…" subtext="…" delivery="…" exact=true\|false binding=true\|false] …` | A line of dialogue: an idea to write freely, or the exact words when `exact=true` (`binding=true`: never changed). |
| `[event] …, [reaction who=ref] …, [gesture] …, [movement] …, [thought] …, [sense] …, [transition] …` | What happens, how someone reacts, gestures and movements on the stage, a thought, a perception, the passage to what follows. |
| `[knowledge who=ref state=learns\|knows\|suspects\|believes\|hides\|forgets about=ref] …` | Who learns, hides, suspects or believes what in this scene. |
| `[setup ref=thread:id/point:id] …, [payoff ref=…] …, [callback ref=…] …` | A setup, a payoff or a callback, linked to a thread or a point of the narrative network. |
| `[must] …, [must_not] …, [may] …, [precondition] …, [result] …, [freedom] …` | Inside {contract}: obligations, prohibitions, options, what holds before and after, what is left to the writer. |
| `[state target=ref] …` | Inside {state}: how something or someone stands. |
| `[note] …` | A note of the author: never written into the prose, never sent to the Ghostwriter. |
| `[surface] …, [reveal] …, [truth] …, [belief] …, [clue] …, [forbidden] a; b, [misdirect] …, [limit] …, [dialogue_surface] …, [dialogue_hidden] …` | Inside {secret}: what the page shows, what it reveals, the truth (the writer's only), what the reader believes, the clues allowed, the words never on the page, the misdirection, how far a partial reveal goes, what the characters say and hide. |

### Directives

| Syntax | Meaning |
| --- | --- |
| `@scene_goal{…} @pov{…} @location{…} @tone{…} @pace{…} @stakes{…} @dramatic_question{…} @turning_point{…} @cost{…}` | The scene: its goal, point of view, place, tone, pace, stakes, question, turn and cost. |
| `@lens{…} @distance{…} @narration{…} @voice{…} @focus{…} @blind_spot{…} @subtext{…} @dialogue_constraint{…}` | How it is told. |
| `@transition_in{…} @transition_out{…} @continuity_in{…} @continuity_out{…}` | How it starts from the scene before and leads to the next. |
| `@secret{secret:id mode=…} … @end_secret{}` | A secret block, with @writer_truth, @reader_surface, @reader_belief, @allowed_clue, @forbidden_on_page, @misdirect, @reveal_limit, @reveal, @dialogue_surface, @dialogue_hidden inside. |
| `@var{name=value} @set{name=value} @unset{name} @assert{name=value} @track{name}` | The variables of the story, followed across the scripts by the ledger. |
| `@state_change{…} @knowledge_change{…} @relationship_change{…} @inventory_change{…} @location_change{…} @condition_change{…} @false_history{…} @open_loop{…} @payoff_later{…} @payoff_now{…}` | Continuity: what changes, and the loops opened or closed. |

### Example

```text
{section title="Cave" goal="Save the child without naming the queen" pov=character:malachia location=location:salt-cave
  [tell] A nameless woman has died.
  {dialogue speaker=character:malachia aim="make Lyra leave"
    [line subtext="afraid" delivery="whisper"] We have to move.
    [action] He lifts the child.
  }
  {secret ref=secret:the-hidden-queen mode=protect
    [surface] A nameless child survives.
    [truth] The woman was Mariamne.
    [forbidden] Mariamne; queen
  }
  {contract
    [must locked=true] The child survives the scene.
  }
}
```

Rules:
- Attribute values with spaces are quoted: `title="The Arrival"`; a quote inside a value is written `\"`.
- Any block or element may carry `id=b-…` (a stable anchor) and `locked=true` (the author's: kept as it is by every agent).
- References are canon ids (`character:mira`, `secret:the-debt`, `thread:the-lantern`): never copy canon or the network into a script.
- The older forms are still read and may be mixed with these: v1 beats (`Location: …`, `[…]`, `{…}`, `(…)`, `«…»`) and v2 directives (`@pov{…}`, `@secret{…}` … `@end_secret{}`).
- The ledger `state/script-ledger.md` is generated from the scripts in the same commit as every change: never write it by hand.

## The script ledger

`state/script-ledger.md` (`type: script-ledger`, `schema_version: 2`, `generated_at`) is what every Script of the book says about its secrets, its variables and its continuity, with the checks of the Scripts. It is generated, never written by hand:

- **What it reads.** The Scripts, each chapter's `chapter.md` (for its number) and the secrets (for their thresholds). **Not the prose**: the checks of a scene's prose against its Script are made live (`scriptProseChecks`), so an edit of the prose never makes the ledger out of date.
- **What it holds.** For each Script its path, chapter and scene (by number, with `scene_uid`/`chapter_uid` when the Script has them), title, place, point of view, goal and directives; every secret in play with its mode and whether it exists in the canon; the variables (`@var`, `@set`, `@unset`, `@assert`, `@track`) as a timeline and their latest values; the continuity (state changes, open loops, payoffs later and now, false histories); the checks (`severity`, `code`, `path`, `line`, `message`).
- **When it is written.** In the same commit as the change of a Script, a secret or a chapter's `chapter.md`, by every write path: the app's editor and its proposals, the Copilot, the engine (`commitScriptMutation`, `scriptLedgerRefreshChanges`), the personal server's MCP tools and the core MCP's script tools. A ledger that says the same keeps its `generated_at`, so regenerating it changes nothing when nothing changed. Only after a hand edit of the files is `sync_script_ledger` (or `npm run sync:script-ledger -- <book-root>`) needed.
- **The save gate.** A save is refused only for the errors it brings: a Script that already had a problem can still be saved, as long as the change adds no new error.

## Secrets in a Script

A `{secret ref=secret:… mode=…}` block says how the scene treats a secret: `protect` (the page shows its surface only), `seed` (it plants clues), `partial` (it reveals up to its `[limit]`), `misdirect` (it leads the reader elsewhere), `reveal` (the truth comes out here).

What each reader of a Script receives is cut for it (`scriptGhostwriterBrief`, `scriptForReaders` in `narrarium/script`):

- **The Ghostwriter** gets the direction of the scene and only what the scene may know. A secret the reader may not know yet is a constraint: its reference, «hidden until chapter N», what the page may show, the clues to plant and the words never to write; its truth, what a dialogue hides about it, the blocks inside it and what anyone learns about it stay in the book. The truth is given once the reader may know it: a chapter after the secret's threshold (the earlier of `reveal_in` and `known_from`), or this scene revealing it at that threshold.
- **A simulated reader** gets the scene as a reader would meet it: no obligation, no spoiler guard (a guard would tell that a secret exists) and nothing that names a secret, only what a scene that reveals one reveals.
- **Never sent to an agent:** comments (`# …`), notes (`[note]`) and variables.

## The editor

On the page of a chapter in Scripting (**Edit here** on a scene), the editor shows the same document two ways (**Blocks** and **Text**: **How to edit the script**):

- **Blocks**: each block and element as a card, with **Add block**, **Add inside** and the kinds grouped (**Blocks**, **Elements**, **Inside a secret**, **Obligations**, **State**, **Directives**, **Canon**); each block has its menu (**⋯**, a right click, or Shift+F10 / the context-menu key): **Move up**, **Move down**, **Move into the block above**, **Move out of its block**, **Duplicate**, **Delete**, **Lock (the author's: agents keep it as it is)** / **Unlock**, **Add after it**. On a block: Alt+↑/↓ move it, Alt+→/← into or out of the block above, Ctrl+D duplicate, Delete delete.
- **Text**: the body as it is written. A body whose structure is not clear (a block never closed) is shown read-only as blocks, with **Edit as text**.
- **Problems of the script** lists the diagnostics by line (**Error**, **Warning**, **Note**) with **Go to line N**; a block shows how many problems it has.
- **Undo** and **Redo** work by edit; **Save the Script** writes the Script and the ledger in one commit (**Saved, with the script ledger.**). Every byte the edit does not touch stays as it was (see *Keeping every byte*).

## Proposals of Scripts

Generated Scripts are **proposals**, never written over a Script:

- **Where.** `editorial/candidates/script/<id>/`: `candidate.md` (the manifest: the chapter, the order of its scenes, where it comes from — `ghostwriter`, `editorial`, `merge`, `director`, `author`, `autopilot`, `copilot`, `mcp` —, its status and the choices made on it) and one `<NNN-slug>.md` per scene with its body and the hash of the Script it was made on (`base_hash`). A body is valid when it is written: a broken one is never saved.
- **Statuses.** `generating`, `failed`, `proposed`, `kept_current`, `applied`, `partially_applied`, `discarded`, `superseded`. The page says **Waiting for your choice**, **The Scripts changed since: compare again**, **Used**, **Current kept**, **Discarded**, **Being written**, **Failed**.
- **Generate.** **Generate scene scripts** on a chapter (the scenes without a Script, every scene, or one scene, with an optional request), **Write its Script** on a scene, and **Generate scene scripts for every consolidated chapter** on the hub: the Ghostwriter alone, one call per chapter through the router's `script` task, each reply committed as it arrives. It receives the syntax above and what the chapter needs: the Constitution, the locked decisions, the author's instructions for the Scripting, the canon, the secrets with their thresholds, the Synopsis around the chapter and its entry whole, the network's obligations, the story so far and the Scripts the chapter has. A reply that is not a valid Script is asked again with the reasons. A chapter whose entry is not consolidated is said to it, and to the author.
- **Compare and choose.** **Compare** pairs each scene with its Script (by the scene's uid, then its file), block by block (**Same**, **Changed**, **Moved**, **Added**, **Removed**), and says the scenes the proposal adds, the ones it does not have (left as they are) and a new order. **Use it** writes the chosen Scripts and the ledger in one commit, each Script keeping all its frontmatter and its previous body archived in `history/scripts/<chapter>/<slot>/<when>.md`; a Script the scene does not have yet is created with its stable ids, and records the Synopsis entry it was made from (`upstream: [{ level: design, ref, fingerprint }]`), so that a later change of the entry marks it **Made from an earlier version of the Synopsis entry**. Nothing under `chapters/` or `drafts/` changes: the prose that follows a changed Script is marked **Its prose may no longer follow this Script**.
- **Refusals.** A Script changed since the proposal was made (compare it again first), a locked block the proposal loses, a consolidated Script without the author's authorisation (its baseline stays), and new errors in the Scripts.
- **Keep current** or discard changes only the manifest: no AI, and the proposal stays to be read again. **Ask the readers**, **Ask the Director**, **Regenerate with a prompt** and **Merge with a prompt** work on proposals as everywhere (see [Merge and compare](merge-and-compare.md)).

## Scripting runs

The presets `scene-scripting` (**Script of a scene**) and `chapter-scripting` (**Scripts of a chapter**) discuss first: the Brainstormer ideates, each Provocateur provokes and each Guardian guards, then the Ghostwriter writes the Script, and the readers and the auditors review it (see [Editorial engine](editorial-engine.md#presets)). The readers judge a Script as the direction of a scene, never on its sentences, on nine criteria (`SCRIPT_READING_CRITERIA`): `events`, `staging`, `coherence`, `rhythm`, `clarity`, `tension`, `dialogue_intent`, `credibility`, `emotional_progression`. Auditors whose content types include `script` check it (see [Auditors](auditors.md)). What a run makes is a proposal of Scripts, compared on the chapter's page (**Compare in Scripting** in the Studio).

## MCP

On the personal server: `scripting_chapter` (a chapter as Scripting shows it), `scripting_proposal` (a proposal beside the current Scripts, with its `hash`), `scripting_generate` («Generate scene scripts»; `chapters: ["consolidated"]` for every consolidated chapter) and `scripting_choose` (`keep_current`, `discard` or `use`, with `expectedHash`; a consolidated Script only with `authorized: true`). `editorial_start` starts the Scripting presets. The core MCP (`narrarium-mcp-server`) has `create_script`, `update_script`, `read_script`, `read_script_ledger` and `sync_script_ledger`.

## FAQ

**Can I still write the old forms?** Yes: v1 beats and v2 directives are read and may be mixed with format 4. No marker is needed.

**Why does my save say there are problems but still saves?** A save is refused only for the errors it brings; warnings and notes, and errors the Script already had, never stop it.

**Does using a proposal of Scripts rewrite my prose?** No. Using Scripts never writes prose: the prose that follows a changed Script is marked as possibly stale, and the author decides.
