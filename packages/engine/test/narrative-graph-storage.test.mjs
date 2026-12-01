import test from "node:test";
import assert from "node:assert/strict";
import * as graph from "../dist/graph/index.js";
import { isUid } from "../dist/refs/index.js";
import { parseMarkdown, renderMarkdown } from "../dist/markdown/frontmatter.js";

// The canonical files of the Narrative Graph besides the threads: arcs, knowledge, causality, the glossary (in `bible/`), contracts, scene plans and the planned
// curve (in the design of an entry of the Synopsis), voices (in the frontmatter of a character). Read softly, written back with every key the engine does not know.

const md = (frontmatter, body = "") => renderMarkdown(frontmatter, body);
const isFrontmatterError = (error) => error?.name === "FrontmatterError";

test("arcs: read softly, written back with the keys the engine does not know, and no formula imposed", () => {
  const file = md({
    type: "bible", id: "bible:arcs", title: "Arcs", file_extra: 1,
    arcs: [
      {
        id: "arc-elena00001", title: "Elena learns to trust", kind: "character", subject_refs: ["character:elena"], scope: "saga",
        initial_state: "Distrustful", desire: "The truth", need: "Forgiveness", motivation: "Her father", inner_conflict: "Love and anger", outer_conflict: "The harbor",
        final_state_planned: "Trusting", shape: "positive",
        stages: [{ id: "p-stage00001", target: "chapter:ch-c000008", kind: "test", state: "She hides the letter", change: "Silence", prose_status: "implemented", stage_extra: "s", evidence: { quote: "She folded it twice.", ref: "chapter:ch-c000008" } }],
        per_book: [{ book: "book:bk-book4aaaaaaa", state: "Tested again", per_extra: true }],
        related_threads: ["t-002", "thread:t-003"],
        arc_extra: [1],
      },
      { id: "arc-sea0000001", title: "The sea", kind: "theme" },
    ],
  }, "Arc notes.");
  const { value, problems } = graph.readNarrativeArcs(file);
  assert.deepEqual(problems, []);
  const [arc, theme] = value.arcs;
  assert.equal(arc.scope, "saga");
  assert.equal(arc.shape, "positive");
  assert.equal(arc.innerConflict, "Love and anger");
  assert.deepEqual(arc.relatedThreads, ["t-002", "t-003"]);
  assert.equal(arc.stages[0].designStatus, "approved");
  assert.equal(arc.stages[0].proseStatus, "implemented");
  assert.equal(arc.stages[0].evidence.quote, "She folded it twice.");
  assert.deepEqual(arc.perBook, [{ book: "book:bk-book4aaaaaaa", state: "Tested again", extra: { per_extra: true } }]);
  assert.equal(theme.shape, undefined, "no shape is imposed");
  assert.equal(theme.scope, "book");
  assert.deepEqual(theme.stages, []);

  const written = graph.serializeNarrativeArcs(value, file);
  const document = parseMarkdown(written);
  assert.equal(document.frontmatter.file_extra, 1);
  assert.deepEqual(document.frontmatter.arcs[0].arc_extra, [1]);
  assert.equal(document.frontmatter.arcs[0].stages[0].stage_extra, "s");
  assert.equal(document.frontmatter.arcs[0].per_book[0].per_extra, true);
  assert.equal(document.frontmatter.arcs[0].inner_conflict, "Love and anger");
  assert.equal(document.body, "Arc notes.");
  assert.equal(graph.serializeNarrativeArcs(graph.readNarrativeArcs(written).value, written), written);

  const bad = graph.readNarrativeArcs(md({ arcs: [{ id: "arc-x0000001", title: "Bad", kind: "saga-thing", stages: [{ id: "p-st000001", target: "nowhere" }] }, "plain"] }));
  assert.equal(bad.problems.length, 3, bad.problems.join(" | "));
  assert.throws(() => graph.requireNarrativeArcs(md({ arcs: "nope" })), isFrontmatterError);
  assert.throws(() => graph.serializeNarrativeArcs(value, md({ arcs: [{ id: "arc-x0000001" }] })), isFrontmatterError);

  const fresh = graph.newNarrativeArc({ title: "Marco's fall", subjectRefs: ["character:marco"] });
  assert.ok(isUid(fresh.id, "arc"));
  assert.equal(fresh.kind, "character");
  assert.deepEqual(fresh.stages, []);
  const stage = graph.newArcStage({ target: "chapter:ch-c000010", state: "He lies" });
  assert.ok(isUid(stage.id, "point"));
  assert.equal(stage.kind, "progress");
  assert.equal(stage.designStatus, "approved");
  assert.equal(stage.proseStatus, "not_written");
});

test("knowledge: who knows what from when; a lie is only a lie when it says so; the ledger of a secret gives derived propositions", () => {
  const file = md({
    type: "bible",
    propositions: [
      {
        id: "kn-father0001", statement: "Elena's father is alive", truth: true, secret_ref: "secret:father-alive", prop_extra: "p",
        holders: [
          { who: "character:elena", state: "knows", from: "chapter:ch-c000001", source: "She saw him at the window", holder_extra: 1 },
          { who: "character:marco", state: "believes_false", belief: "Elena killed him", certainty: 0.8, from: "chapter:ch-c000010" },
          { who: "reader", state: "suspects", from: "chapter:ch-c000018", until: "chapter:ch-c000021" },
        ],
      },
      { id: "kn-boat0000001", statement: "The boat was sabotaged", truth: "unknown", visibility: "reader_safe", holders: [{ who: "character:marco", state: "lies_about" }] },
      { id: "kn-curse000001", statement: "The harbor is cursed", truth: false, holders: [] },
    ],
  });
  const { value, problems } = graph.readNarrativeKnowledge(file);
  assert.deepEqual(problems, []);
  const [father, boat, curse] = value.propositions;
  assert.equal(father.truth, true);
  assert.equal(father.visibility, "private");
  assert.equal(boat.truth, "unknown");
  assert.equal(boat.visibility, "reader_safe");
  assert.equal(curse.truth, false);
  assert.equal(father.holders[1].certainty, 0.8);
  assert.equal(father.holders[1].belief, "Elena killed him");
  assert.equal(father.holders[0].source, "She saw him at the window");
  assert.deepEqual(father.holders[0].extra, { holder_extra: 1 });
  // Saying something is not lying: only `lies_about` says it.
  assert.deepEqual(father.holders.map((holder) => holder.state), ["knows", "believes_false", "suspects"]);
  assert.deepEqual(boat.holders.map((holder) => holder.state), ["lies_about"]);

  const written = graph.serializeNarrativeKnowledge(value, file);
  const fm = parseMarkdown(written).frontmatter;
  assert.equal(fm.propositions[0].truth, true);
  assert.equal(fm.propositions[1].truth, "unknown");
  assert.equal(fm.propositions[2].truth, false);
  assert.equal(fm.propositions[0].prop_extra, "p");
  assert.equal(fm.propositions[0].holders[0].holder_extra, 1);
  assert.equal(graph.serializeNarrativeKnowledge(graph.readNarrativeKnowledge(written).value, written), written);

  const bad = graph.readNarrativeKnowledge(md({ propositions: [{ id: "kn-bad0000001", statement: "x", holders: [{ who: "Marco", state: "knows" }, { who: "reader", state: "guesses" }, { who: "reader", state: "knows", certainty: 2 }] }] }));
  assert.equal(bad.problems.length, 3, bad.problems.join(" | "));

  // Derived from the ledger of a secret: never written, the secret stays the source of truth.
  const derived = graph.ledgerPropositions("father-alive", {
    title: "The father is alive", holders: ["character:elena"], reveal_in: "chapter:021-the-return",
    learned_by: [{ character: "character:marco", chapter: 21 }, { character: "Nonna Rosa", chapter: 5 }],
    reader_knows: [{ chapter: 3, note: "Something is wrong with the funeral." }],
  });
  assert.deepEqual(derived.problems, []);
  const [main, readerNote] = derived.propositions;
  assert.equal(main.id, "secret.father-alive");
  assert.equal(main.secretRef, "secret:father-alive");
  assert.equal(main.statement, "The father is alive");
  assert.equal(main.derived, true);
  assert.deepEqual(main.holders.map((holder) => [holder.who, holder.state, holder.from]), [
    ["character:elena", "knows", undefined],
    ["character:nonna-rosa", "knows", "chapter:5"],
    ["character:marco", "knows", "chapter:21"],
    ["reader", "knows", "chapter:021-the-return"],
  ]);
  assert.equal(readerNote.statement, "Something is wrong with the funeral.");
  assert.deepEqual(readerNote.holders, [{ who: "reader", state: "knows", from: "chapter:3" }]);

  const fresh = graph.newNarrativeProposition({ statement: "Marco owes the harbor" });
  assert.ok(isUid(fresh.id, "knowledge"));
  assert.equal(fresh.truth, true);
  assert.equal(fresh.visibility, "private");
  assert.deepEqual(fresh.holders, []);
});

test("causality: links with their kind, necessity and world rule; timeline events give derived links; story time is not reading order", () => {
  const file = md({
    links: [
      { id: "cz-loop000001", cause: "timeline-event:the-wreck", effect: "timeline-event:the-storm", kind: "causes", necessary: true, world_rule: "The harbor relives the night", link_extra: "l" },
      { id: "cz-mot0000001", cause: "character:marco", effect: "chapter:ch-c000010", kind: "motivates", intentional: { reason: "on purpose" } },
    ],
  });
  const { value, problems } = graph.readNarrativeCausality(file);
  assert.deepEqual(problems, []);
  assert.equal(value.links[0].necessary, true);
  assert.equal(value.links[1].necessary, false);
  assert.equal(value.links[0].worldRule, "The harbor relives the night");
  assert.equal(value.links[1].intentional.reason, "on purpose");
  assert.deepEqual(value.links[0].extra, { link_extra: "l" });
  const written = graph.serializeNarrativeCausality(value, file);
  assert.equal(parseMarkdown(written).frontmatter.links[0].link_extra, "l");
  assert.equal(graph.serializeNarrativeCausality(graph.readNarrativeCausality(written).value, written), written);
  assert.equal(graph.readNarrativeCausality(md({ links: [{ id: "cz-x00000001", cause: "x", effect: "chapter:1", kind: "because" }] })).problems.length, 2);

  const derived = graph.timelineCausalLinks("the-storm", { causes: ["timeline-event:the-wreck"], enables: ["chapter:ch-c000008", "not a ref"] });
  assert.deepEqual(derived.links.map((link) => [link.id, link.cause, link.effect, link.kind, link.derived]), [
    ["the-storm.causes.1", "timeline-event:the-storm", "timeline-event:the-wreck", "causes", true],
    ["the-storm.enables.1", "timeline-event:the-storm", "chapter:ch-c000008", "enables", true],
  ]);
  assert.equal(derived.problems.length, 1);

  // The order of the story's time comes from the dates, never from the order of the chapters.
  assert.equal(graph.compareDiegeticDates("1899-03-02", "1899-03-01"), 1);
  assert.equal(graph.compareDiegeticDates("spring 1899", "1899-03-01"), 0);
  assert.equal(graph.compareDiegeticDates("three days later", "1899-03-01"), undefined);

  const fresh = graph.newCausalLink({ cause: "chapter:ch-c000001", effect: "chapter:ch-c000002" });
  assert.ok(isUid(fresh.id, "causal"));
  assert.equal(fresh.kind, "causes");
  assert.equal(fresh.necessary, false);
});

test("contracts: must, must not and may with their evidence; a scene plan of intentions, never whole dialogues", () => {
  const design = {
    goal: "The letter",
    design_extra: "kept",
    contract: {
      objective: "Elena finds the letter", preconditions: ["She is alone"],
      must: [{ id: "must-1", text: "She reads the date", refs: ["character:elena"], locked: true, must_extra: 1 }, { id: "must-2", text: "Marco is not told" }],
      must_not: [{ id: "not-1", text: "No reveal", refs: ["secret:father-alive"] }],
      may: [{ id: "may-1", text: "It rains" }],
      results: ["She hides it"], freedom: "The hour", refs: ["thread:t-001"],
      evidence: [{ requirement: "must-1", quote: "dated the ninth  of\nMarch", target: "chapter:ch-c000008/scene:sc-s008001", status: "verified", checked_at: "2026-11-30", text_hash: "h1" }],
      contract_extra: "c",
    },
    scene_plan: [{
      id: "sc-s008001", title: "The drawer", pov: "character:elena", goal: "Find it", beats: ["She opens the drawer"],
      dialogue_intents: [{ speakers: ["character:elena", "character:marco"], aim: "Elena deflects", hides: "the letter", subtext: "fear", exact_line: { text: "It's nothing.", binding: true } }],
      tension: 6, transition: "Hard cut",
      contract: { objective: "Keep it", must: [{ id: "must-1", text: "She pockets it" }] },
      plan_extra: true,
    }],
  };
  const contract = graph.readChapterContract(design);
  assert.deepEqual(contract.problems, []);
  assert.equal(contract.value.objective, "Elena finds the letter");
  assert.deepEqual(contract.value.must.map((item) => [item.id, item.locked === true]), [["must-1", true], ["must-2", false]]);
  assert.deepEqual(contract.value.mustNot.map((item) => item.id), ["not-1"]);
  assert.deepEqual(contract.value.may.map((item) => item.text), ["It rains"]);
  assert.equal(contract.value.freedom, "The hour");
  assert.equal(contract.value.evidence[0].status, "verified");
  assert.equal(contract.value.evidence[0].checkedAt, "2026-11-30");

  const plan = graph.readScenePlan(design);
  assert.deepEqual(plan.problems, []);
  assert.equal(plan.value[0].dialogueIntents[0].exactLine.binding, true);
  assert.equal(plan.value[0].dialogueIntents[0].aim, "Elena deflects");
  assert.equal(plan.value[0].contract.objective, "Keep it");
  assert.equal(plan.value[0].tension, 6);
  assert.deepEqual(plan.value[0].extra, { plan_extra: true });

  // Back to the design: the values the outline writer keeps, unknown keys included.
  const value = graph.contractDesignValue(contract.value);
  assert.equal(value.contract_extra, "c");
  assert.equal(value.must[0].must_extra, 1);
  assert.deepEqual(value.must_not[0].refs, ["secret:father-alive"]);
  assert.deepEqual(graph.readChapterContract({ contract: value }).value, contract.value);
  assert.deepEqual(graph.readScenePlan({ scene_plan: graph.scenePlanDesignValue(plan.value) }).value, plan.value);
  const next = graph.withNarrativeDesign(design, { contract: null, curve: { tension: 3 } });
  assert.equal(next.contract, undefined);
  assert.equal(next.design_extra, "kept");
  assert.equal(next.goal, "The letter");
  assert.deepEqual(next.curve, { tension: 3 });
  assert.deepEqual(next.scene_plan, design.scene_plan);

  // Evidence: found (spacing aside) keeps its status; not found is stale and stays; a requirement without evidence is missing.
  const target = "chapter:ch-c000008/scene:sc-s008001";
  const found = graph.contractEvidenceStatus(contract.value, new Map([[target, { text: "The letter was dated the ninth of March.", hash: "h2" }]]));
  assert.deepEqual(found.requirements.map((entry) => [entry.id, entry.status]), [["must-1", "verified"], ["must-2", "missing"]]);
  const stale = graph.contractEvidenceStatus(contract.value, new Map([[target, { text: "No date.", hash: "h3" }]]));
  assert.deepEqual(stale.requirements.map((entry) => entry.status), ["stale", "missing"]);
  assert.equal(stale.evidence.length, 1);
  assert.equal(stale.evidence[0].status, "stale");
  assert.equal(stale.evidence[0].quote, "dated the ninth  of\nMarch");
  assert.equal(graph.contractEvidenceStatus(contract.value, new Map()).evidence[0].status, "verified", "a text nobody gave leaves the evidence as it is");

  const bad = graph.readChapterContract({ contract: { objective: ["a"], must: [{ text: "no id" }, "plain"], evidence: [{ requirement: "must-1", status: "done" }] } });
  assert.ok(bad.problems.length >= 4, bad.problems.join(" | "));
  assert.equal(bad.value.must[0].id, "must-1", "an item without an id is read with its place");
  assert.equal(graph.readChapterContract({ goal: "x" }).value, undefined);
  assert.equal(graph.readChapterContract({ contract: "x" }).problems.length, 1);
  // What constrains an agent is read fail-closed: a problem is a refusal that names the file, never a shorter contract.
  assert.throws(() => graph.requireChapterContract({ contract: { must: [{ text: "no id" }] } }, "outline/chapters/008.md"), (error) => isFrontmatterError(error) && /outline\/chapters\/008\.md/.test(error.message));
  assert.throws(() => graph.requireScenePlan({ scene_plan: ["plain"] }, "outline/chapters/008.md"), isFrontmatterError);
  assert.equal(graph.requireChapterContract({ goal: "x" }, "outline/chapters/008.md"), undefined);
  assert.deepEqual(graph.requireChapterContract(design, "outline/chapters/008.md"), contract.value);
  assert.deepEqual(graph.requireScenePlan(design, "outline/chapters/008.md"), plan.value);
  assert.equal(graph.nextContractRequirementId(contract.value, "must"), "must-3");
  assert.equal(graph.nextContractRequirementId(contract.value, "must_not"), "not-2");
});

test("voices: a profile in the character's frontmatter, patched without losing what the engine does not know; the glossary", () => {
  const frontmatter = {
    name: "Elena",
    voice: {
      register: "plain", sentence_length: "short", rhythm: "clipped", lexicon: ["tide", "glass"], humor: "dry", idiolect: ["you see"], subtext: "fear", under_stress: "silent",
      avoid: ["slang"], evolution: [{ from: "chapter:ch-c000021", change: "softer" }], social_context: "harbor", approved_examples: ["I keep what I find."], voice_extra: "v",
    },
  };
  const { value, problems } = graph.readVoiceProfile(frontmatter);
  assert.deepEqual(problems, []);
  assert.equal(value.sentenceLength, "short");
  assert.equal(value.underStress, "silent");
  assert.deepEqual(value.lexicon, ["tide", "glass"]);
  assert.deepEqual(value.evolution.map((entry) => [entry.from, entry.change]), [["chapter:ch-c000021", "softer"]]);
  assert.deepEqual(value.approvedExamples, ["I keep what I find."]);
  assert.deepEqual(value.extra, { voice_extra: "v" });
  const patched = graph.voicePatch(frontmatter.voice, { humor: null, rhythm: "long", lexicon: ["salt"] });
  assert.equal(patched.humor, undefined);
  assert.equal(patched.rhythm, "long");
  assert.deepEqual(patched.lexicon, ["salt"]);
  assert.equal(patched.voice_extra, "v");
  assert.equal(patched.register, "plain");
  assert.equal(graph.voicePatch(frontmatter.voice, null), undefined);
  assert.deepEqual(graph.voicePatch(undefined, { register: "formal" }), { register: "formal" });
  assert.equal(graph.readVoiceProfile({ name: "x" }).value, undefined);
  assert.equal(graph.readVoiceProfile({ voice: "plain" }).problems.length, 1);
  assert.throws(() => graph.requireVoiceProfile({ voice: "plain" }, "characters/elena.md"), isFrontmatterError);
  assert.deepEqual(graph.requireVoiceProfile(frontmatter, "characters/elena.md"), value);

  const file = md({ terms: [{ id: "g-001", term: "the Keeper", kind: "nickname", refers_to: "character:marco", translations: { it: "il Guardiano" }, notes: "Only the sailors say it", scope: "saga", term_extra: 1 }, { id: "g-002", term: "low water", kind: "term" }] }, "Glossary notes.");
  const glossary = graph.readNarrativeGlossary(file);
  assert.deepEqual(glossary.problems, []);
  assert.deepEqual(glossary.value.terms[0].translations, { it: "il Guardiano" });
  assert.equal(glossary.value.terms[0].refersTo, "character:marco");
  assert.equal(glossary.value.terms[1].scope, "book");
  const written = graph.serializeNarrativeGlossary(glossary.value, file);
  assert.equal(parseMarkdown(written).frontmatter.terms[0].term_extra, 1);
  assert.equal(parseMarkdown(written).body, "Glossary notes.");
  assert.equal(graph.serializeNarrativeGlossary(graph.readNarrativeGlossary(written).value, written), written);
  assert.equal(graph.nextGlossaryTermId(glossary.value.terms), "g-003");
  assert.equal(graph.readNarrativeGlossary(md({ terms: [{ id: "g-001", term: "x", kind: "slang" }] })).problems.length, 1);
});

test("the planned curve is in the design; the perceived one stays apart, by source, and is always said to be indicative", () => {
  const { value, problems } = graph.readEmotionalCurve({ curve: { tension: 6, curiosity: 8, surprise: 11, custom: { dread: 7 }, curve_extra: 1 } });
  assert.equal(problems.length, 1, problems.join(" | "));
  assert.equal(value.tension, 6);
  assert.equal(value.surprise, undefined);
  assert.deepEqual(value.custom, { dread: 7 });
  assert.deepEqual(value.extra, { curve_extra: 1 });
  assert.deepEqual(graph.curveDesignValue(value), { tension: 6, curiosity: 8, custom: { dread: 7 }, curve_extra: 1 });
  assert.equal(graph.readEmotionalCurve({ goal: "x" }).value, undefined);
  assert.throws(() => graph.requireEmotionalCurve({ curve: { tension: 11 } }, "outline/chapters/001.md"), isFrontmatterError);
  assert.deepEqual(graph.requireEmotionalCurve({ curve: { tension: 6 } }, "outline/chapters/001.md"), { tension: 6 });

  const series = graph.curveSeries({
    planned: [{ chapter: "chapter:ch-c000001", values: { tension: 3 } }, { chapter: "chapter:ch-c000002", values: { tension: 5, impact: 7 } }],
    perceived: [
      { chapter: "chapter:ch-c000002", source: "simulated", reader: "reader:anna", values: { tension: 6 } },
      { chapter: "chapter:ch-c000002", source: "simulated", reader: "reader:bruno", values: { tension: 8, impact: 5 } },
      { chapter: "chapter:ch-c000002", source: "real", reader: "beta-1", values: { tension: 4 } },
      { chapter: "chapter:ch-c000003", source: "real", reader: "beta-1", values: { tension: 9 } },
    ],
  });
  assert.equal(series.indicative, true);
  assert.match(series.note, /indicative/);
  assert.deepEqual(series.chapters.map((entry) => entry.chapter), ["chapter:ch-c000001", "chapter:ch-c000002", "chapter:ch-c000003"]);
  const second = series.chapters[1];
  assert.deepEqual(second.planned, { tension: 5, impact: 7 });
  assert.deepEqual(second.perceivedSimulated.values, { tension: 7, impact: 5 });
  assert.deepEqual(second.perceivedSimulated.readers, ["reader:anna", "reader:bruno"]);
  assert.equal(second.perceivedSimulated.count, 2);
  assert.deepEqual(second.perceivedReal.values, { tension: 4 });
  assert.equal(second.indicative, true);
  assert.equal(series.chapters[2].planned, undefined);
});
