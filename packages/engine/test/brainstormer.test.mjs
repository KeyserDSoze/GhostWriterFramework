import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";

// The Brainstormer (`brainstormer.md`): a profile like the director's (a personality, a boldness, what it refuses), read softly and kept by the author.

const {
  BRAINSTORMER_FILE,
  brainstormerBoldnessBand,
  brainstormerBoldnessText,
  brainstormerPrompt,
  defaultBrainstormer,
  parseBrainstormer,
  serializeBrainstormer,
} = engine;

test("the default brainstormer speaks the language of the book and has a middle boldness", () => {
  const english = defaultBrainstormer("en");
  const italian = defaultBrainstormer("it");
  assert.equal(BRAINSTORMER_FILE, "brainstormer.md");
  assert.deepEqual([english.name, english.language, english.boldness, english.path], ["The Brainstormer", "en", 6, "brainstormer.md"]);
  assert.deepEqual([italian.name, italian.language], ["Il Brainstormer", "it"]);
  assert.match(italian.persona, /co-autore/);
  assert.ok(english.priorities.length > 0 && english.avoid.length > 0 && english.body.includes("# Method"));
  assert.equal(defaultBrainstormer().language, "en");
});

test("the profile is read from its file: every field, a decimal comma, a boldness kept in range, and nothing to warn about", () => {
  const profile = parseBrainstormer([
    "---",
    "type: brainstormer",
    "name: Ada",
    "language: it",
    "persona: Un'autrice di gialli che odia i colpi di scena gratuiti.",
    "boldness: 8,4",
    "priorities:",
    "  - Un delitto che si spiega da solo",
    "  - Un detective che sbaglia",
    "avoid:",
    "  - Il maggiordomo",
    "---",
    "",
    "# Metodo",
    "",
    "Prima l'assassino, poi il delitto.",
  ].join("\n"));
  assert.deepEqual(profile.warnings, []);
  assert.deepEqual([profile.name, profile.language, profile.boldness], ["Ada", "it", 8]);
  assert.deepEqual(profile.priorities, ["Un delitto che si spiega da solo", "Un detective che sbaglia"]);
  assert.deepEqual(profile.avoid, ["Il maggiordomo"]);
  assert.match(profile.body, /Prima l'assassino/);
  assert.equal(parseBrainstormer("---\nboldness: 40\n---\n").boldness, 10, "kept in range");
  assert.equal(parseBrainstormer("---\nboldness: -3\n---\n").boldness, 1);
});

test("a file with a value that is not understood is read with the default for it, and the warning names the file and the field", () => {
  const profile = parseBrainstormer("---\nboldness: very\nname: [a, b]\npriorities: {a: 1}\navoid:\n  - ok\n  - {a: {b: 1}}\n---\n\nNotes");
  const warnings = profile.warnings.join("\n");
  assert.match(warnings, /brainstormer\.md: boldness «very» is not a number from 1 to 10: 6 is used/);
  assert.match(warnings, /brainstormer\.md: name is not text \(a list\): the default is used/);
  assert.match(warnings, /brainstormer\.md: priorities must be a list of lines \(a mapping is not one\)/);
  assert.match(warnings, /one entry of avoid cannot be read as a line of text and was left out/);
  assert.equal(profile.boldness, 6);
  assert.equal(profile.name, "The Brainstormer");
  assert.deepEqual(profile.avoid, ["ok"]);
  assert.equal(profile.body, "Notes");
});

test("YAML that cannot be read is one warning, and an empty file is the default profile", () => {
  const broken = parseBrainstormer("---\nname: [unclosed\n---\n\nBody");
  assert.equal(broken.warnings.length, 1);
  assert.match(broken.warnings[0], /brainstormer\.md: the frontmatter is not valid YAML/);
  assert.deepEqual(parseBrainstormer("").warnings, []);
  assert.equal(parseBrainstormer("").name, "The Brainstormer");
  assert.equal(parseBrainstormer("", "it").name, "Il Brainstormer");
});

test("a profile serializes to a file that reads back as the same profile", () => {
  const original = { ...defaultBrainstormer("en"), name: "Ada", boldness: 9, avoid: ["The butler"], priorities: ["One clue per chapter"] };
  const again = parseBrainstormer(serializeBrainstormer(original));
  assert.deepEqual({ ...again, warnings: undefined }, { ...original, warnings: undefined });
  assert.match(serializeBrainstormer(original), /^---\ntype: brainstormer\nid: brainstormer:main\nname: Ada\n/);
});

test("the prompt says who the brainstormer is, how bold, what it prefers and what it refuses, and the boldness is said in four bands", () => {
  const prompt = brainstormerPrompt({ ...defaultBrainstormer("en"), name: "Ada", boldness: 9 });
  assert.match(prompt, /^Brainstormer: Ada\. A curious and daring co-author/);
  assert.match(prompt, /Boldness: 9\/10 — break the expected/);
  assert.match(prompt, /Priorities, in order:\n- A premise that can be said in one sentence/);
  assert.match(prompt, /Never \(clichés and devices you refuse\):\n- Coincidences that solve problems/);
  assert.match(prompt, /Method:\n# Method/);
  // The band a host says of a boldness is the one the prompt asks for: one table.
  assert.deepEqual([1, 3, 4, 6, 7, 8, 9, 10].map(brainstormerBoldnessBand), ["prudent", "prudent", "balanced", "balanced", "daring", "daring", "breaking", "breaking"]);
  assert.deepEqual([1, 3, 4, 6, 7, 8, 9, 10].map((value) => brainstormerBoldnessText(value).split(":")[0]), ["keep to what the genre and the author's idea expect", "keep to what the genre and the author's idea expect", "balance", "balance", "dare", "dare", "break the expected", "break the expected"]);
});
