import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// The context ladder of the editorial steps: the same prompt at three tiers (extended, compact, minimal), the book memory in place of the canon and the summaries at the smaller tiers,
// no secret before its threshold in any tier, and the stable start of a prompt byte for byte the same between the participants of a round.

const NOW = new Date("2026-12-04T10:00:00.000Z");
const TRUTH = "SECRET-TRUTH-77 Orrin sank the freighter himself";
const RULES = [engine.memorySecretRule({ slug: "the-wreck", title: "The Wreck Was Staged", truth: TRUTH, revealIn: 6 })];
const chapterFile = (n, slug, title) => `---\ntype: chapter\nid: chapter:${slug}\nnumber: ${n}\ntitle: ${title}\nsummary: Summary of ${title}.\n---\n\n# ${title}\n`;
const sceneFile = (n, slug, chapter, text) => `---\ntype: paragraph\nid: paragraph:${chapter}:${slug}\nchapter: chapter:${chapter}\nnumber: ${n}\ntitle: ${slug}\n---\n\n${text}\n`;

function memoryFile() {
  const applied = engine.applyMemoryPatch(engine.emptyBookMemory(), [
    { op: "add", section: "premise", text: "MEMORY-PREMISE-ALPHA a glassmaker's daughter reads the tide.", refs: ["book"] },
    { op: "add", section: "characters", text: "MEMORY-CHAR-BETA Mira distrusts Orrin.", refs: ["chapter:1"] },
    { op: "add", section: "facts", text: "MEMORY-SECRET-GAMMA Orrin sank the freighter himself.", refs: ["chapter:1"], secret: "the-wreck" },
  ], { now: NOW, secrets: RULES, lastChapter: 2 });
  return engine.serializeBookMemory(applied.memory);
}

function book({ memory = true, extra = {} } = {}) {
  return new MemoryBookStore({
    ...seedBookFiles({ title: "The Glass Harbor", chapters: 3 }),
    "characters/mira-vale.md": "---\ntype: character\nid: character:mira-vale\nname: Mira Vale\nsummary: CANON-MIRA a stubborn young glassmaker.\n---\n\nMira.\n",
    "secrets/the-wreck.md": `---\ntype: secret\nid: secret:the-wreck\ntitle: The Wreck Was Staged\nreveal_in: chapter:6\n---\n\n${TRUTH} to hide the cracked wall.\n`,
    "chapters/001-one/chapter.md": chapterFile(1, "001-one", "One"),
    "chapters/001-one/001-a.md": sceneFile(1, "001-a", "001-one", "Mira came to the quay."),
    "chapters/002-two/chapter.md": chapterFile(2, "002-two", "Two"),
    "chapters/002-two/001-a.md": sceneFile(1, "001-a", "002-two", "Orrin kept the key."),
    "resumes/chapters/001-one.md": "---\ntype: resume\n---\n\nSUMMARY-ONE Mira arrives.\n",
    "outline/chapters/002.md": "---\ntype: outline\nid: outline:chapter:002\nnumber: 2\ntitle: Two\norigin: author\n---\n\nPLAN-TWO the ledger is found.\n",
    ...(memory ? { "memory/book.md": memoryFile() } : {}),
    ...extra,
  });
}

async function run(store, participants = {}) {
  const ai = createFakeAutopilotAi();
  const created = await engine.createEditorialRun({ store, now: () => NOW }, {
    preset: "chapter-writing",
    mode: "review",
    scope: { kind: "chapter", ref: "chapter:2", chapter: 2, label: "Chapter 2" },
    rounds: { count: 1, mode: "exact" },
    participants: { provocateurs: ["devils-advocate", "poet"], guardians: ["authors-advocate", "weaver"], readers: ["standard-general"], auditors: [], ...participants },
  }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  await engine.driveEditorialRun({ store, ai: (call) => ai.complete(call), now: () => NOW }, created.state.config.runId);
  return ai.calls;
}

const TIERS = ["extended", "compact", "minimal"];
const textAt = (call, tier, concise = false) => {
  const variant = call.tiers.build(tier, { concise });
  return `${variant.system ?? call.system}\n${variant.user}`;
};
const secretsOf = (label) => {
  const slug = label.split(":")[2];
  return engine.builtinTeamProfiles("en").find((profile) => profile.slug === slug)?.secrets;
};

test("a step gives its prompt as a function of the tier: the extended prompt is what it records, the others are smaller", async () => {
  const calls = await run(book());
  const voice = calls.find((call) => call.label === "editorial:provocateur:devils-advocate");
  assert.ok(voice.tiers, "a voice has tiers");
  assert.match(voice.tiers.kind, /^provocateur:/, "what a host learns of a model is by the kind of call");
  assert.equal(voice.user, voice.tiers.build("extended", { concise: false }).user, "the request is the extended prompt");
  const sizes = TIERS.map((tier) => textAt(voice, tier).length);
  assert.ok(sizes[0] > sizes[1] && sizes[1] > sizes[2], `extended > compact > minimal: ${sizes}`);
  for (const label of ["editorial:director:decide", "editorial:reader:standard-general", "editorial:guardian:weaver"]) {
    const call = calls.find((entry) => entry.label.startsWith(label));
    assert.ok(call?.tiers, label);
  }
  const director = calls.find((call) => call.label.startsWith("editorial:director:"));
  assert.equal(director.tiers.advisory, false, "the Director is never lowered");
  assert.equal(voice.tiers.advisory, true);
});

test("the book memory replaces the canon and the summaries at the compact and minimal tiers, and is added to the extended one", async () => {
  const calls = await run(book());
  const director = calls.find((call) => call.label.startsWith("editorial:director:"));
  const extended = textAt(director, "extended");
  const compact = textAt(director, "compact");
  const minimal = textAt(director, "minimal");
  assert.match(extended, /CANON-MIRA/, "the extended prompt keeps the canon as it always did");
  assert.match(extended, /MEMORY-CHAR-BETA/, "and adds the book memory");
  assert.match(compact, /MEMORY-CHAR-BETA/);
  assert.doesNotMatch(compact, /CANON-MIRA/, "the memory replaces the canon");
  assert.match(compact, /PLAN-TWO/, "the scope stays in full");
  assert.match(minimal, /MEMORY-PREMISE-ALPHA/);
  assert.doesNotMatch(minimal, /CANON-MIRA/);
  assert.match(minimal, /PLAN-TWO/);
  // A book with no memory has nothing to say the canon's words instead: the canon is kept, shortened.
  const bare = await run(book({ memory: false }));
  const bareDirector = bare.find((call) => call.label.startsWith("editorial:director:"));
  assert.match(textAt(bareDirector, "compact"), /CANON-MIRA/);
  assert.doesNotMatch(textAt(bareDirector, "minimal") + textAt(bareDirector, "compact"), /MEMORY-CHAR-BETA/);
});

test("no secret before its threshold in any tier for an agent that may not know it: the memory in its threshold view, never the author's", async () => {
  const calls = await run(book(), { provocateurs: ["devils-advocate", "poet", "naive"], guardians: ["authors-advocate", "continuity-keeper", "weaver"] });
  let checked = 0;
  for (const call of calls.filter((entry) => entry.tiers)) {
    const author = call.label.startsWith("editorial:director:") || call.label.startsWith("editorial:chapter-writing") || call.label.startsWith("editorial:brainstormer:") || secretsOf(call.label) === "author";
    for (const tier of TIERS) for (const concise of [false, true]) {
      const text = textAt(call, tier, concise);
      if (author) continue;
      checked += 1;
      assert.doesNotMatch(text, /SECRET-TRUTH-77|MEMORY-SECRET-GAMMA|freighter/, `${call.label} at ${tier}`);
    }
  }
  assert.ok(checked >= 20, `checked ${checked} prompts`);
  const reader = calls.find((call) => call.label.startsWith("editorial:reader:"));
  for (const tier of TIERS) assert.doesNotMatch(textAt(reader, tier), /PLAN-TWO|SECRET|freighter/, `a reader reads no plan and no secret (${tier})`);
  // An agent with the author's access does know it, in the author's view of the memory.
  const weaver = calls.find((call) => call.label === "editorial:guardian:weaver");
  assert.match(textAt(weaver, "compact"), /MEMORY-SECRET-GAMMA|freighter/);
});

test("a secret that the scope's chapter reveals is told in the threshold view, and not one chapter earlier", async () => {
  const early = engine.applyMemoryPatch(engine.emptyBookMemory(), [{ op: "add", section: "facts", text: "MEMORY-LATE-DELTA the wall is cracked.", refs: ["chapter:2"], secret: "the-wreck" }], { now: NOW, secrets: RULES, lastChapter: 2 });
  assert.ok(early.memory.entries.length >= 1);
  const calls = await run(book({ extra: { "memory/book.md": engine.serializeBookMemory(early.memory) } }));
  const voice = calls.find((call) => call.label === "editorial:provocateur:devils-advocate");
  for (const tier of TIERS) assert.doesNotMatch(textAt(voice, tier), /MEMORY-LATE-DELTA/, tier);
});

test("the stable start of the prompt is byte for byte the same between the participants of a round, at every tier", async () => {
  const calls = await run(book(), { provocateurs: ["devils-advocate", "poet", "naive"], guardians: ["authors-advocate", "continuity-keeper"] });
  const startOf = (call, tier) => {
    const variant = call.tiers.build(tier, { concise: false });
    return variant.user.slice(0, variant.cacheBreak);
  };
  for (const family of ["provocateur", "guardian"]) {
    const voices = calls.filter((call) => call.label.startsWith(`editorial:${family}:`) && secretsOf(call.label) === "threshold");
    assert.ok(voices.length >= 2, family);
    for (const tier of TIERS) {
      const first = startOf(voices[0], tier);
      assert.ok(first.length > 0);
      for (const other of voices.slice(1)) assert.equal(startOf(other, tier), first, `${other.label} at ${tier}`);
    }
    // The request the router sends carries the same start and the same key: what the provider's cache is told.
    assert.equal(new Set(voices.map((call) => call.cacheKey)).size, 1);
  }
  // A shorter answer changes only the end of the prompt, never its stable start.
  const voice = calls.find((call) => call.label === "editorial:provocateur:devils-advocate");
  const normal = voice.tiers.build("compact", { concise: false });
  const short = voice.tiers.build("compact", { concise: true });
  assert.equal(short.user.slice(0, short.cacheBreak), normal.user.slice(0, normal.cacheBreak));
  assert.match(short.user, /too long/);
  assert.doesNotMatch(normal.user, /too long/);
});

test("the output limits are per role: the advisory roles a few thousand tokens, the makers of a version large", async () => {
  const calls = await run(book());
  const cap = (prefix) => calls.find((call) => call.label.startsWith(prefix));
  assert.equal(cap("editorial:provocateur:").maxOutputTokens, engine.EDITORIAL_OUTPUT_CAPS.provocateur.normal);
  assert.equal(cap("editorial:reader:").maxOutputTokens <= 2_000, true);
  assert.ok(cap("editorial:director:").maxOutputTokens >= 6_000);
  assert.equal(cap("editorial:provocateur:").tiers.conciseOutputTokens, engine.EDITORIAL_OUTPUT_CAPS.provocateur.concise);
  assert.equal(cap("editorial:director:").tiers.conciseOutputTokens, undefined, "the Director is never asked for less");
});

test("the rungs of the ladder: one tier down with the thinking lowered and a shorter answer for an advisory role, one tier down only for the others, then the next model", () => {
  const { nextRung, FIRST_RUNG } = engine;
  const advisory = { advisory: true, concise: true };
  let rung = nextRung(FIRST_RUNG, "extended", advisory);
  assert.deepEqual({ ...rung }, { startTier: "compact", concise: true, reasoning: "low", nextModel: false });
  rung = nextRung(rung, "compact", advisory);
  assert.equal(rung.startTier, "minimal");
  rung = nextRung(rung, "minimal", advisory);
  assert.equal(rung.nextModel, true, "the ladder is exhausted: the next model");
  assert.equal(nextRung(rung, "minimal", advisory), null);
  const director = { advisory: false, concise: false };
  let step = nextRung(FIRST_RUNG, "extended", director);
  assert.deepEqual({ ...step }, { startTier: "compact", concise: false, reasoning: undefined, nextModel: false });
  step = nextRung(nextRung(step, "compact", director), "minimal", director);
  assert.equal(step.nextModel, true);
  // Asked at the smallest tier already, an advisory role still has the thinking and the length to lower before the next model.
  const lowest = nextRung(FIRST_RUNG, "minimal", advisory);
  assert.deepEqual({ ...lowest }, { startTier: "minimal", concise: true, reasoning: "low", nextModel: false });
});
