import test from "node:test";
import assert from "node:assert/strict";
import * as vision from "../dist/vision/index.js";

const NOW = new Date("2026-12-01T10:00:00.000Z");

test("the Constitution keeps the author's items, refers to the existing files and copies nothing", () => {
  const file = "---\ntype: bible\nid: bible:vision\nmood: kept\nprinciples:\n  - Never mock the grief of the characters.\n  - id: v-007\n    text: The sea is never a villain.\n    status: locked\n    by: author\n    custom: yes\n---\n\nFree notes.\n";
  const { value, problems } = vision.readBibleVision(file);
  assert.deepEqual(problems, []);
  assert.equal(value.sections.principles.length, 2);
  assert.equal(value.sections.principles[0].status, "author");
  assert.equal(value.sections.principles[1].status, "locked");
  const written = vision.serializeBibleVision(value, file);
  assert.match(written, /mood: kept/);
  assert.match(written, /custom: yes/);
  assert.match(written, /Free notes\./);
  const composed = vision.composeAuthorVision({
    vision: written,
    sagaVision: "---\nidentity:\n  - id: v-001\n    text: A saga about inheritance.\n    status: author\n---\n",
    themes: "---\nthemes: [inheritance, the sea]\ntone: melancholic\naudience: adult readers of literary mysteries\n---\n",
    outlineBook: "---\ntype: outline\n---\n\nA town of glassmakers.\n",
    decisions: "---\ndecisions:\n  - id: d-001\n    decision: Elio dies in chapter 9.\n    status: locked\n    by: author\n---\n",
  });
  assert.equal(composed.items.filter((item) => item.scope === "saga").length, 1);
  assert.equal(composed.description, "A town of glassmakers.");
  assert.deepEqual(composed.lockedDecisions, [{ id: "d-001", decision: "Elio dies in chapter 9." }]);
  const block = vision.visionBlock(composed);
  assert.match(block, /\[LOCKED\] The sea is never a villain\./);
  assert.match(block, /\[saga author\] A saga about inheritance\./);
  assert.match(block, /Tone: melancholic/);
  assert.equal(vision.visionBlock(composed), block, "deterministic: the stable part of a prompt");
});

test("an agent's proposal is a draft, never the author's will; only the author makes it hers or locks it; the Director adopts only under delegation", () => {
  const { content, items } = vision.proposeVisionItems(null, [{ section: "messages_primary", text: "Forgiveness costs something.", reason: "The ending says so." }], "brainstormer", NOW);
  assert.equal(items[0].status, "proposed");
  const composed = vision.composeAuthorVision({ vision: content });
  assert.equal(vision.visionBlock(composed), "", "a proposal binds nobody");
  assert.match(vision.visionBlock(composed, { includeProposed: true }), /proposed by brainstormer/);
  assert.throws(() => vision.setVisionItemStatus(content, items[0].id, "locked", { by: "director", delegated: true }, NOW), vision.VisionPermissionError);
  assert.throws(() => vision.setVisionItemStatus(content, items[0].id, "adopted", { by: "director" }, NOW), vision.VisionPermissionError);
  const adopted = vision.setVisionItemStatus(content, items[0].id, "adopted", { by: "director", delegated: true, reason: "Fits the ending." }, NOW);
  const after = vision.readBibleVision(adopted).value.sections.messages_primary[0];
  assert.equal(after.status, "adopted");
  assert.equal(after.history.length, 1);
  assert.match(vision.visionBlock(vision.composeAuthorVision({ vision: adopted })), /adopted by the Director/);
  const locked = vision.setVisionItemStatus(adopted, items[0].id, "locked", { by: "author" }, NOW);
  assert.throws(() => vision.setVisionItemStatus(locked, items[0].id, "rejected", { by: "director", delegated: true }, NOW), vision.VisionPermissionError);
});

test("an unreadable vision is refused as a constraint, never read as empty", () => {
  assert.throws(() => vision.requireBibleVision("---\nprinciples: [unclosed\n---\n"), /vision/);
  assert.throws(() => vision.serializeBibleVision({}, "---\nprinciples: [unclosed\n---\n"));
});
