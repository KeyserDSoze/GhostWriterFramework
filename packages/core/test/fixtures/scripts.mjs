// Script bodies of every generation of the format, as books hold them: v1 beats, v2 `@command{…}` directives, v3 nested `{…}`/`[…]` blocks, the
// additions of format 4, and files that mix them. Each is read and printed again byte for byte; the legacy view of the pure v2 and v3 bodies is
// compared with what the parsers before format 4 read (`script-legacy-view.json`, captured from them).

/** v1: the beats of the first format (2026-04): a location line, telling, emotion, action, a dialogue idea with its notes, a comment. */
export const V1 = [
  "Location: salt cave",
  "[Scene summary]",
  "{Mara is afraid}",
  "(She lifts the lantern.)",
  "«We have to move.» [subtext: fear; delivery: whisper]",
  "# a comment of the author",
  "",
  "[Plan the scene beats here]",
  "",
].join("\n");

/** v2: the directives of the second format (2026-05), with a secret block, variables, continuity and a command nobody knows. */
export const V2 = [
  "Location: salt cave",
  "",
  "@scene_goal{Save the child without naming the hidden queen.}",
  "@pov{character:malachia}",
  "@tone{blood, exhaustion, silence}",
  "@secret{secret:the-child-belongs-to-the-hidden-queen mode=protect}",
  "@writer_truth{La donna e Mariamne; il bambino sara Gesu.}",
  "@reader_surface{A nameless woman has died and a nameless child survives.}",
  "@reader_belief{The reader should feel importance without genealogy.}",
  "@allowed_clue{the body is protected; the name is avoided}",
  "@forbidden_on_page{Mariamne; Gesu; biological son}",
  "@end_secret{}",
  "@var{reader.knows=donna_importante_non_identificata}",
  "@set{reader.knows=donna_importante_legata_al_bambino}",
  "(Malachia protects the child.)",
  "@state_change{secret:the-child-belongs-to-the-hidden-queen status=protected}",
  "@open_loop{The woman's identity remains hidden.}",
  "@custom_hint{keep me as I am}",
  "{Malachia is exhausted}",
  "",
].join("\n");

/** v3: the nested blocks of the third format (2026-06), with quotes, a single-quoted value, attributes nobody knows and the secret children. */
export const V3 = [
  '{section title="Cave" goal="Save the child" pov=character:malachia location=location:salt-cave mood=grim',
  "  [tell] A nameless woman has died.",
  "  {dialogue speaker=character:malachia",
  "    [line subtext=\"afraid\" delivery='whisper' x-note=\"keep\"] We have to move.",
  "    [action] He lifts the child.",
  "    [emotion] exhaustion",
  "  }",
  "  {secret ref=secret:the-hidden-queen mode=reveal",
  "    [surface] A nameless child survives.",
  "    [reveal] The child is the hidden heir.",
  "    [truth] The woman was Mariamne.",
  "  }",
  "}",
].join("\n");

/** Format 4 blocks: an ordered event, a contract with a locked obligation, the state at the end, knowledge, a link to a thread, block ids. */
export const V4 = [
  '{section id=sc-cave title="Cave" goal="Save the child" pov=character:malachia time="dawn"',
  "  {beat id=b-1 kind=action tension=6",
  "    [action] Malachia lifts the child.",
  "    [reaction who=character:lyra] She steps back.",
  "    [gesture] A hand on the knife.",
  "  }",
  "  {dialogue speakers=\"character:malachia character:lyra\" aim=\"make her leave\" hides=\"the name\"",
  "    [line id=b-2 speaker=character:malachia intent=\"warn\" exact=true] Go now.",
  "    [line speaker=character:lyra subtext=\"she knows\"] Not without you.",
  "  }",
  "  {contract",
  "    [must id=b-3 locked=true] The child survives the scene.",
  "    [must_not] Nobody names the queen.",
  "    [may] Lyra may lie about the road.",
  "  }",
  "  [knowledge who=character:lyra state=learns about=secret:the-hidden-queen] that the child is not Malachia's",
  "  [callback ref=thread:the-lantern/point:p-lantern-2] The green lantern again.",
  "  [note] Check the tide tables.",
  "  {state at=end",
  "    [state target=character:malachia] wounded, carrying the child",
  "  }",
  "}",
  "",
].join("\n");

/** A body that mixes every generation, with CJK and Italian text, tabs, an unknown container kind and a primitive nobody knows. */
export const MIXED = [
  "@scene_goal{Arrivare al porto prima dell'alba}",
  "# Nota: la scena è breve",
  "{section title=\"港\" pov=character:lin-mei",
  "\t[tell] Il porto è silenzioso. 静かな港。",
  "\t@state_change{character:lin-mei location=harbor}",
  "\t{weather sky=grey",
  "\t\t[rain] fine rain",
  "\t}",
  "\t(Lin Mei alza la lanterna.)",
  "}",
  "@var{door.state=closed}",
  "[Plan the scene beats here]",
].join("\n");

/** The body the web app wrote by default (v2 directives and v1 lines). */
export const SITE_DEFAULT = "@scene_goal{Define the scene goal}\n@pov{character:todo}\nLocation: todo\n[Plan the scene beats here]\n";

/** Malformed bodies: a container never closed, a stray close, a directive with the wrong syntax, an attribute with no closing quote. */
export const MALFORMED = {
  unterminated: ["{section title=\"Cave\"", "  [tell] A woman has died.", "  {dialogue speaker=character:a", "    [line] Hello.", "}"].join("\n"),
  strayClose: ["[tell] A woman has died.", "}", "[action] He runs."].join("\n"),
  badDirective: ["@pov character:a", "[tell] A woman has died."].join("\n"),
  badQuote: ["[line subtext=\"never closed] Hello."].join("\n"),
};

export const ALL = { V1, V2, V3, V4, MIXED, SITE_DEFAULT };
