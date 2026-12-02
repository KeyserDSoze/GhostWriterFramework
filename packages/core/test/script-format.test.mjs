import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  createScriptContainer,
  createScriptDirective,
  createScriptPrimitive,
  duplicateScriptNode,
  findScriptNode,
  indentScriptNode,
  insertScriptNode,
  moveScriptNode,
  outdentScriptNode,
  parseScriptDocument,
  printScriptDocument,
  removeScriptNode,
  scriptAttr,
  scriptNodeLines,
  setScriptAttr,
  splitScriptFile,
  updateScriptNode,
  visibleScriptNodes,
} from "../dist/script/index.js";
import { ALL, MALFORMED, MIXED, V1, V2, V3, V4 } from "./fixtures/scripts.mjs";

// B06: one lossless parser of the Script format. Every generation (v1 beats, v2 directives, v3 blocks, format 4) and every mix of them is read
// line by line; a document printed without edits is the same text byte for byte; an edit changes the lines of the block edited and nothing else.

const variants = (text) => [text, text.replace(/\n/g, "\r\n"), text.replace(/\n$/, ""), `${text}\n\n`, `\uFEFF${text}`, text.replace(/\n/g, "  \n")];

const lines = (text) => text.split(/\r?\n/);
const changedLines = (before, after) => {
  const left = lines(before), right = lines(after);
  const changed = [];
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) if (left[index] !== right[index]) changed.push(index + 1);
  return changed;
};
const byText = (document, predicate) => {
  const found = [];
  const walk = (nodes) => nodes.forEach((node) => { if (predicate(node)) found.push(node); if (node.type === "container") walk(node.children); });
  walk(document.nodes);
  return found;
};
const leafWithText = (document, text) => byText(document, (node) => node.type !== "container" && "text" in node && node.text === text)[0];

test("every generation of the format, and a mix of them, prints back byte for byte (LF, CRLF, no final newline, trailing spaces, BOM)", () => {
  for (const [name, text] of Object.entries(ALL)) {
    for (const variant of variants(text)) assert.equal(printScriptDocument(parseScriptDocument(variant)), variant, `${name}: ${JSON.stringify(variant.slice(0, 40))}`);
  }
  for (const [name, text] of Object.entries(MALFORMED)) assert.equal(printScriptDocument(parseScriptDocument(text)), text, name);
  assert.equal(printScriptDocument(parseScriptDocument("")), "");
  assert.equal(printScriptDocument(parseScriptDocument("\n")), "\n");
});

test("lines are recognized one by one: a v1 emotion stays an emotion, a v3 block is a block, a directive is a directive wherever it is", () => {
  const document = parseScriptDocument(MIXED);
  const top = visibleScriptNodes(document.nodes);
  assert.deepEqual(top.map((node) => node.type), ["directive", "comment", "container", "directive", "beat"]);
  const section = top[2];
  assert.equal(section.kind, "section");
  assert.equal(scriptAttr(section, "title"), "港");
  assert.deepEqual(visibleScriptNodes(section.children).map((node) => node.type), ["primitive", "directive", "container", "beat"]);
  assert.equal(section.children[1].command, "state_change");
  assert.equal(section.children[2].kind, "weather", "an unknown kind of container is kept as a container");
  assert.equal(section.children[2].children[0].kind, "rain", "an unknown kind of element is kept");
  assert.ok(document.diagnostics.some((item) => item.code === "unknown-block-kind" && item.line === 6 && item.severity === "warning"));

  const v1 = parseScriptDocument(V1);
  assert.deepEqual(visibleScriptNodes(v1.nodes).map((node) => node.type === "beat" ? `beat:${node.beat}` : node.type), ["beat:location", "beat:tell", "beat:emotion", "beat:action", "beat:dialogue", "comment", "beat:tell"]);
  assert.equal(leafWithText(v1, "Mara is afraid").beat, "emotion");
  const v2 = parseScriptDocument(V2);
  assert.equal(leafWithText(v2, "Malachia is exhausted").beat, "emotion", "{Malachia is exhausted} is not a container");
  assert.equal(v1.diagnostics.filter((item) => item.severity !== "info").length, 0);
});

test("one edit changes the lines of the block it edits, and keeps the rest as it was written", () => {
  const document = parseScriptDocument(V3);
  const action = leafWithText(document, "He lifts the child.");
  const edited = updateScriptNode(document, action.key, { text: "He lifts the child and runs." });
  const printed = printScriptDocument(edited);
  assert.deepEqual(changedLines(V3, printed), [5]);
  assert.equal(lines(printed)[4], "    [action] He lifts the child and runs.");

  const line = byText(document, (node) => node.type === "primitive" && node.kind === "line")[0];
  const withSubtext = updateScriptNode(document, line.key, { attrs: setScriptAttr(line.attrs, "subtext", "terrified \"really\"") });
  const second = printScriptDocument(withSubtext);
  assert.deepEqual(changedLines(V3, second), [4]);
  assert.equal(lines(second)[3], "    [line subtext=\"terrified \\\"really\\\"\" delivery='whisper' x-note=\"keep\"] We have to move.", "the other attributes keep how they were written");
  const reread = parseScriptDocument(second);
  assert.equal(scriptAttr(byText(reread, (node) => node.kind === "line")[0], "subtext"), "terrified \"really\"");

  const section = document.nodes[0];
  const goal = printScriptDocument(updateScriptNode(document, section.key, { attrs: setScriptAttr(section.attrs, "goal", "Save the child at dawn") }));
  assert.deepEqual(changedLines(V3, goal), [1]);
  assert.match(lines(goal)[0], /mood=grim$/, "an attribute nobody knows is kept");

  const v1 = parseScriptDocument(V1);
  const emotion = leafWithText(v1, "Mara is afraid");
  const v1Edit = printScriptDocument(updateScriptNode(v1, emotion.key, { text: "Mara is terrified" }));
  assert.deepEqual(changedLines(V1, v1Edit), [3]);
  assert.equal(lines(v1Edit)[2], "{Mara is terrified}");

  const v2 = parseScriptDocument(V2);
  const truth = byText(v2, (node) => node.type === "directive" && node.command === "writer_truth")[0];
  const v2Edit = printScriptDocument(updateScriptNode(v2, truth.key, { content: "La donna e Mariamne." }));
  assert.deepEqual(changedLines(V2, v2Edit), [7]);
  assert.equal(lines(v2Edit)[6], "@writer_truth{La donna e Mariamne.}");
});

test("insert, duplicate, move, indent, outdent and remove keep the untouched lines and the indentation of the file", () => {
  const document = parseScriptDocument(V3);
  const dialogue = byText(document, (node) => node.type === "container" && node.kind === "dialogue")[0];
  const action = leafWithText(document, "He lifts the child.");

  const inserted = insertScriptNode(document, { after: action.key }, createScriptPrimitive("gesture", [], "He checks the door."));
  assert.equal(lines(printScriptDocument(inserted))[5], "    [gesture] He checks the door.");
  assert.deepEqual(changedLines(V3, printScriptDocument(inserted)).slice(0, 1), [6]);

  const inside = insertScriptNode(document, { parent: dialogue.key }, createScriptDirective("tone", "hushed"));
  assert.equal(lines(printScriptDocument(inside))[6], "    @tone{hushed}", "added at the end of the container, before its close");
  assert.equal(lines(printScriptDocument(inside))[7], "  }");

  const moved = moveScriptNode(document, action.key, "up");
  assert.deepEqual(lines(printScriptDocument(moved)).slice(3, 5), ["    [action] He lifts the child.", "    [line subtext=\"afraid\" delivery='whisper' x-note=\"keep\"] We have to move."]);
  assert.equal(moveScriptNode(document, dialogue.children[0].key, "up"), document, "the first block does not move up");

  const duplicated = printScriptDocument(duplicateScriptNode(document, dialogue.key));
  assert.equal(lines(duplicated).length, lines(V3).length + 5);
  assert.deepEqual(lines(duplicated).slice(2, 7), lines(duplicated).slice(7, 12));

  const secret = byText(document, (node) => node.type === "container" && node.kind === "secret")[0];
  const tell = leafWithText(document, "A nameless woman has died.");
  const indented = indentScriptNode(document, secret.children[0].key);
  assert.equal(indented, document, "a block with no container before it cannot go into one");
  const intoDialogue = printScriptDocument(indentScriptNode(moveScriptNode(document, tell.key, "down"), tell.key));
  assert.ok(lines(intoDialogue).includes("    [tell] A nameless woman has died."), intoDialogue);
  const out = printScriptDocument(outdentScriptNode(document, action.key));
  assert.ok(lines(out).includes("  [action] He lifts the child."), out);

  const removed = printScriptDocument(removeScriptNode(document, secret.key));
  assert.equal(removed, lines(V3).filter((_, index) => index < 7 || index > 11).join("\n"));

  const fresh = parseScriptDocument("");
  const section = createScriptContainer("section", [{ key: "title", value: "New scene" }]);
  const built = insertScriptNode(insertScriptNode(fresh, { parent: null }, section), { parent: section.key }, createScriptPrimitive("action", [], "Mara runs."));
  assert.equal(printScriptDocument(built), "{section title=\"New scene\"\n  [action] Mara runs.\n}\n");
});

test("block ids and locks are kept, a duplicate never repeats an id, and tabs or CRLF of the file are used for new lines", () => {
  const document = parseScriptDocument(V4);
  const locked = byText(document, (node) => scriptAttr(node, "id") === "b-3")[0];
  assert.equal(scriptAttr(locked, "locked"), "true");
  const copy = duplicateScriptNode(document, locked.key);
  const ids = byText(copy, (node) => scriptAttr(node, "id") === "b-3");
  assert.equal(ids.length, 1, "the copy has no id of its own");

  const mixed = parseScriptDocument(MIXED.replace(/\n/g, "\r\n"));
  const section = mixed.nodes.find((node) => node.type === "container");
  const added = printScriptDocument(insertScriptNode(mixed, { parent: section.key }, createScriptPrimitive("action", [], "Fine.")));
  assert.ok(added.includes("\t[action] Fine.\r\n}"), JSON.stringify(added));
});

test("a malformed body is read without throwing: problems with their lines, the same text printed, and no block editing when its structure is unsure", () => {
  const unterminated = parseScriptDocument(MALFORMED.unterminated);
  assert.equal(unterminated.editable, false);
  const problem = unterminated.diagnostics.find((item) => item.code === "unterminated-block");
  assert.equal(problem?.line, 1);
  assert.equal(problem?.severity, "error");

  const stray = parseScriptDocument(MALFORMED.strayClose);
  assert.ok(stray.diagnostics.some((item) => item.code === "unexpected-close" && item.line === 2));
  assert.equal(stray.editable, true, "a stray close is a line of its own: the rest can be edited");

  const directive = parseScriptDocument(MALFORMED.badDirective);
  assert.ok(directive.diagnostics.some((item) => item.code === "invalid-command-syntax" && item.line === 1 && item.severity === "error"));
  const quote = parseScriptDocument(MALFORMED.badQuote);
  assert.ok(quote.diagnostics.some((item) => item.code === "unterminated-quote" && item.line === 1));

  const offset = parseScriptDocument(MALFORMED.unterminated, { lineOffset: 10 });
  assert.equal(offset.diagnostics.find((item) => item.code === "unterminated-block")?.line, 11, "lines of the whole file when the body starts lower");
});

test("the frontmatter is split off exactly, so a file is the frontmatter as written plus its body", () => {
  const raw = "---\ntype: script\ntitle: \"Cave\"\n# a comment\n---\n\n[tell] Hello.\n";
  const split = splitScriptFile(raw);
  assert.equal(split.prefix + split.body, raw);
  assert.equal(split.body, "[tell] Hello.\n");
  assert.equal(split.bodyLineOffset, 6);
  assert.equal(split.frontmatter, "type: script\ntitle: \"Cave\"\n# a comment");
  const none = splitScriptFile("[tell] Hello.");
  assert.deepEqual([none.prefix, none.body, none.frontmatter, none.bodyLineOffset], ["", "[tell] Hello.", null, 0]);
  const crlf = "---\r\ntype: script\r\n---\r\n[tell] x";
  assert.equal(splitScriptFile(crlf).prefix + splitScriptFile(crlf).body, crlf);
});

test("the line of each block in the printed text is known, so a problem can be shown on its block", () => {
  const document = parseScriptDocument(V3);
  const map = scriptNodeLines(document);
  const action = leafWithText(document, "He lifts the child.");
  assert.equal(map.get(action.key), 5);
  assert.equal(map.get(document.nodes[0].key), 1);
  assert.equal(findScriptNode(document, action.key)?.parent?.kind, "dialogue");
});

test("the browser entry of the Script format has no Node imports", async () => {
  for (const file of ["script/index.js", "script/syntax.js", "script/edit.js", "script/semantics.js", "script/legend.js", "script/prose-checks.js"]) {
    const source = await readFile(new URL(`../dist/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /from ["']node:/, file);
    assert.doesNotMatch(source, /from ["'](?:fast-glob|marked|zod|yaml)["']/, file);
  }
});

test("a body of every kind of block, in the documentation's grammar, has no problem", () => {
  assert.deepEqual(parseScriptDocument(V4).diagnostics.filter((item) => item.severity !== "info"), []);
  assert.deepEqual(parseScriptDocument(V3).diagnostics.filter((item) => item.severity !== "info"), []);
  assert.deepEqual(parseScriptDocument(V2).diagnostics.filter((item) => item.severity !== "info"), []);
});
