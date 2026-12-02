import { SCRIPT_FORMAT_VERSION } from "./syntax.js";
import { SCRIPT_SECRET_MODES } from "./semantics.js";

/**
 * What the format says, in one registry: the blocks, the elements and the directives with their attributes and meaning. The legend that prompts and
 * the MCP tools carry (`SCRIPT_LEGEND`) and the grammar of the documentation (`SCRIPT_GRAMMAR`) are written from it, so they never disagree.
 */

export interface ScriptSyntaxEntry {
  syntax: string;
  meaning: string;
  /** The format the entry comes from (1, 2, 3 or 4). */
  since: 1 | 2 | 3 | 4;
}

export const SCRIPT_BLOCKS: readonly ScriptSyntaxEntry[] = Object.freeze([
  { syntax: "{section title=\"…\" goal=\"…\" pov=character:id location=location:id time=\"…\" tone=\"…\" pace=\"…\" stakes=\"…\" question=\"…\" lens=\"…\"", meaning: "The scene. `goal` is the scene goal, `pov` the point of view.", since: 3 },
  { syntax: "{dialogue speaker=character:id speakers=\"character:a character:b\" aim=\"…\" hides=\"…\" subtext=\"…\" information=\"…\" effect=\"…\"", meaning: "An exchange: what it aims at, what it hides, what it tells, what it changes. Put [line] elements inside.", since: 3 },
  { syntax: `{secret ref=secret:id mode=${SCRIPT_SECRET_MODES.join("|")}`, meaning: "A secret in play and how the scene treats it. Put its elements inside: [surface], [reveal], [truth], [belief], [clue], [forbidden], [misdirect], [limit], [dialogue_surface], [dialogue_hidden].", since: 3 },
  { syntax: "{location ref=location:id …}, {character ref=character:id …}, {item ref=item:id …}, {faction ref=faction:id …}", meaning: "A canon reference around the elements that concern it.", since: 3 },
  { syntax: "{timeline ref=timeline-event:id date=\"…\"", meaning: "Anchors the elements inside to an event of the timeline.", since: 3 },
  { syntax: "{beat kind=action|reaction|turn|reveal|decision|transition tension=1-10", meaning: "An event of the scene, in order, with its elements inside.", since: 4 },
  { syntax: "{contract", meaning: "What the scene must do: [must], [must_not], [may], [precondition], [result], [freedom] inside.", since: 4 },
  { syntax: "{state at=start|end", meaning: "How things stand when the scene starts or ends: [state target=ref] elements inside.", since: 4 },
]);

export const SCRIPT_ELEMENTS: readonly ScriptSyntaxEntry[] = Object.freeze([
  { syntax: "[tell] …", meaning: "A telling beat.", since: 3 },
  { syntax: "[action] …", meaning: "A physical action.", since: 3 },
  { syntax: "[emotion] …", meaning: "An emotion, a state of the body or of the mind.", since: 3 },
  { syntax: "[line speaker=character:id intent=\"…\" subtext=\"…\" delivery=\"…\" exact=true|false binding=true|false] …", meaning: "A line of dialogue: an idea to write freely, or the exact words when `exact=true` (`binding=true`: never changed).", since: 3 },
  { syntax: "[event] …, [reaction who=ref] …, [gesture] …, [movement] …, [thought] …, [sense] …, [transition] …", meaning: "What happens, how someone reacts, gestures and movements on the stage, a thought, a perception, the passage to what follows.", since: 4 },
  { syntax: "[knowledge who=ref state=learns|knows|suspects|believes|hides|forgets about=ref] …", meaning: "Who learns, hides, suspects or believes what in this scene.", since: 4 },
  { syntax: "[setup ref=thread:id/point:id] …, [payoff ref=…] …, [callback ref=…] …", meaning: "A setup, a payoff or a callback, linked to a thread or a point of the narrative network.", since: 4 },
  { syntax: "[must] …, [must_not] …, [may] …, [precondition] …, [result] …, [freedom] …", meaning: "Inside {contract}: obligations, prohibitions, options, what holds before and after, what is left to the writer.", since: 4 },
  { syntax: "[state target=ref] …", meaning: "Inside {state}: how something or someone stands.", since: 4 },
  { syntax: "[note] …", meaning: "A note of the author: never written into the prose, never sent to the Ghostwriter.", since: 4 },
  { syntax: "[surface] …, [reveal] …, [truth] …, [belief] …, [clue] …, [forbidden] a; b, [misdirect] …, [limit] …, [dialogue_surface] …, [dialogue_hidden] …", meaning: "Inside {secret}: what the page shows, what it reveals, the truth (the writer's only), what the reader believes, the clues allowed, the words never on the page, the misdirection, how far a partial reveal goes, what the characters say and hide.", since: 3 },
]);

export const SCRIPT_DIRECTIVES: readonly ScriptSyntaxEntry[] = Object.freeze([
  { syntax: "@scene_goal{…} @pov{…} @location{…} @tone{…} @pace{…} @stakes{…} @dramatic_question{…} @turning_point{…} @cost{…}", meaning: "The scene: its goal, point of view, place, tone, pace, stakes, question, turn and cost.", since: 2 },
  { syntax: "@lens{…} @distance{…} @narration{…} @voice{…} @focus{…} @blind_spot{…} @subtext{…} @dialogue_constraint{…}", meaning: "How it is told.", since: 2 },
  { syntax: "@transition_in{…} @transition_out{…} @continuity_in{…} @continuity_out{…}", meaning: "How it starts from the scene before and leads to the next.", since: 2 },
  { syntax: "@secret{secret:id mode=…} … @end_secret{}", meaning: "A secret block, with @writer_truth, @reader_surface, @reader_belief, @allowed_clue, @forbidden_on_page, @misdirect, @reveal_limit, @reveal, @dialogue_surface, @dialogue_hidden inside.", since: 2 },
  { syntax: "@var{name=value} @set{name=value} @unset{name} @assert{name=value} @track{name}", meaning: "The variables of the story, followed across the scripts by the ledger.", since: 2 },
  { syntax: "@state_change{…} @knowledge_change{…} @relationship_change{…} @inventory_change{…} @location_change{…} @condition_change{…} @false_history{…} @open_loop{…} @payoff_later{…} @payoff_now{…}", meaning: "Continuity: what changes, and the loops opened or closed.", since: 2 },
]);

export const SCRIPT_BEATS: readonly ScriptSyntaxEntry[] = Object.freeze([
  { syntax: "Location: …", meaning: "Where the scene takes place.", since: 1 },
  { syntax: "[…]", meaning: "A telling beat (a sentence in brackets).", since: 1 },
  { syntax: "{…}", meaning: "An emotion or a state (`{Mara is afraid}`): one line, closed on it.", since: 1 },
  { syntax: "(…)", meaning: "An action.", since: 1 },
  { syntax: "«…» [subtext: …; delivery: …]", meaning: "A dialogue idea and its notes.", since: 1 },
]);

const table = (entries: readonly ScriptSyntaxEntry[]) => ["| Syntax | Meaning |", "| --- | --- |", ...entries.map((entry) => `| \`${entry.syntax.replace(/\|/g, "\\|")}\` | ${entry.meaning.replace(/\|/g, "\\|")} |`)].join("\n");

/** The legend of the format for a prompt or a tool: how to write a script that every Narrarium host reads. */
export const SCRIPT_LEGEND = `## Narrarium Script (format ${SCRIPT_FORMAT_VERSION})

A script is the direction of one scene, not its prose: the events in order, actions, reactions, dialogues as intentions, the point of view, the
setting, what is learned and hidden, the obligations. One construct per line. \`{ … }\` are BLOCKS that hold other lines and close with a \`}\` line of
their own; \`[ … ]\` are ELEMENTS (one line, optionally followed by text); \`@command{…}\` are DIRECTIVES; \`# …\` is a comment of the author.

### Blocks

${table(SCRIPT_BLOCKS)}

### Elements

${table(SCRIPT_ELEMENTS)}

### Directives

${table(SCRIPT_DIRECTIVES)}

### Example

\`\`\`text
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
\`\`\`

Rules:
- Attribute values with spaces are quoted: \`title="The Arrival"\`; a quote inside a value is written \`\\"\`.
- Any block or element may carry \`id=b-…\` (a stable anchor) and \`locked=true\` (the author's: kept as it is by every agent).
- References are canon ids (\`character:mira\`, \`secret:the-debt\`, \`thread:the-lantern\`): never copy canon or the network into a script.
- The older forms are still read and may be mixed with these: v1 beats (\`Location: …\`, \`[…]\`, \`{…}\`, \`(…)\`, \`«…»\`) and v2 directives (\`@pov{…}\`, \`@secret{…}\` … \`@end_secret{}\`).
- The ledger \`state/script-ledger.md\` is generated from the scripts in the same commit as every change: never write it by hand.`;

/**
 * The grammar of the format, for the documentation (`docs/script-dsl.md`): how a body is read line by line, what each line is, how a file of any
 * generation keeps every byte, and what is new in format 4.
 */
export const SCRIPT_GRAMMAR = `# The Narrarium Script format ${SCRIPT_FORMAT_VERSION}

A script lives in \`scripts/<chapter-slug>/<NNN-scene-slug>.md\`: a YAML frontmatter (\`type: script\`, \`id\`, \`chapter\`, \`paragraph\`, \`number\`,
\`title\`, and optionally \`scene_uid\`/\`chapter_uid\` — the stable uid of its scene and chapter, which the association prefers to the path — and any
key of the author's) and a body in this format.

## Reading a body

The body is read one line at a time; the first rule that matches decides what the line is:

1. blank (only spaces) — kept where it is;
2. \`# …\` — a comment of the author (never parsed, never sent to an agent);
3. \`@name{content}\` — a v2 directive (\`name\` in lower case); any other line starting with \`@\` is an error (\`invalid-command-syntax\`);
4. \`}\` or \`{/kind}\` alone — closes the innermost open block;
5. \`{kind attr=value …\` — opens a block (\`kind\` in lower case; a kind the format does not know is kept with a warning);
   \`{kind attr=value …}\` closed on the same line, with a known kind and only attributes, is an empty block;
   any other \`{…}\` closed on its line is a v1 emotion (\`{Mara is afraid}\`);
6. \`[kind attr=value …] text\` — an element, when \`kind\` is a known kind (or an unknown lower-case kind followed by attributes or text);
   any other \`[…]\` is a v1 telling beat (\`[Plan the scene beats here]\`);
7. \`(…)\` a v1 action, \`«…»\` a v1 dialogue idea (its notes follow), \`Location: …\` the v1 place;
8. anything else is free text.

Attributes are \`key=value\`, \`key="quoted value"\` (with \`\\"\` and \`\\\\\` as escapes) or \`key='single quoted'\`; a word that is not an
attribute is kept and reported (\`loose-attribute-text\`). Blocks nest; a block never closed is an error that makes the body editable as text only.

## Keeping every byte

A body printed without changes is the same text, byte for byte: line endings (LF or CRLF), the last newline or its absence, indentation, quotes and
the order of the attributes, unknown kinds, attributes and directives, comments and blank lines. An edit changes only the lines of what it edits; a
new line takes the indentation and the line ending the file uses.

## Format 4

Format 4 adds kinds to the blocks and elements of v3 and nothing else: \`{beat}\`, \`{contract}\` (\`[must]\`, \`[must_not]\`, \`[may]\`,
\`[precondition]\`, \`[result]\`, \`[freedom]\`), \`{state at=start|end}\` (\`[state target=…]\`), \`[event]\`, \`[reaction]\`, \`[gesture]\`,
\`[movement]\`, \`[thought]\`, \`[sense]\`, \`[transition]\`, \`[knowledge]\`, \`[setup]\`, \`[payoff]\`, \`[callback]\`, \`[note]\`, the secret elements
\`[limit]\`, \`[dialogue_surface]\`, \`[dialogue_hidden]\`, and the attributes \`id\`, \`locked\`, \`intent\`, \`exact\`, \`binding\`, \`aim\`, \`hides\`,
\`speakers\`, \`time\`, \`tone\`, \`pace\`, \`stakes\`, \`question\`, \`lens\`. No marker is needed: every older body is a body of format 4.

${SCRIPT_LEGEND.split("\n").slice(2).join("\n")}
`;
