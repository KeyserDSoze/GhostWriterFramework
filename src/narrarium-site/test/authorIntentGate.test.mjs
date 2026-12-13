import assert from "node:assert/strict";
import test from "node:test";
import { IMMEDIATE_WRITER_IDS, REVIEWED_WRITER_IDS, authorIntentGate, entityRefusal, isRefusedEntityKind } from "../src/assistant/writers/guards.ts";
import { mutatingToolIds } from "../src/assistant/mutationIntent.ts";
import { isValidAssistantActionShape } from "../src/assistant/actionValidation.ts";
import { assistantActionToolId } from "../src/assistant/toolPolicy.ts";

// The author's-intent gate is the one defence every write of the chat has against a text of the repository, an attachment or a page that tries to make a writer run:
// only the author's own words, with a verb of the tool, ever allow it.

const asked = [
  ["create-chapter", "create a chapter about the flood", "crea un capitolo sull'alluvione"],
  ["create-paragraph", "add a paragraph where Mira finds the key", "aggiungi un paragrafo in cui Mira trova la chiave"],
  ["create-entity", "create a character called Mira", "crea un personaggio chiamato Mira"],
  ["update-plot", "update the plot", "aggiorna la trama"],
  ["write-resume", "write the resume of chapter 2", "scrivi il riassunto del capitolo 2"],
  ["create-note", "save a note about the key", "salva un appunto sulla chiave"],
];

test("a request that asks for the change opens the gate, in English and in Italian", () => {
  for (const [toolId, ...prompts] of asked) {
    for (const prompt of prompts) assert.deepEqual(authorIntentGate(prompt, toolId), { allow: true, intent: "positive", reason: "asked" }, `${toolId}: ${prompt}`);
  }
});

test("a question, a deliberation and a negation never open it", () => {
  assert.equal(authorIntentGate("what does the plot say?", "update-plot").allow, false);
  assert.equal(authorIntentGate("qual è il riassunto di questo capitolo?", "write-resume").allow, false);
  assert.equal(authorIntentGate("do not create a chapter", "create-chapter").reason, "negated");
  assert.equal(authorIntentGate("non creare un personaggio", "create-entity").reason, "negated");
  assert.equal(authorIntentGate("should I create a chapter?", "create-chapter").allow, false);
});

test("a request in any other language never writes: it is ambiguous, and the author is asked to repeat it", () => {
  const others = [
    ["create-chapter", "crée un chapitre sur l'inondation"],
    ["create-chapter", "ajoute un chapitre"],
    ["create-chapter", "erstelle ein Kapitel über die Flut"],
    ["create-paragraph", "añade un párrafo donde Mira encuentra la llave"],
    ["write-resume", "écris le résumé du chapitre 2"],
    ["update-plot", "atualize o enredo"],
    ["create-entity", "新しいキャラクターを作成してください"],
  ];
  for (const [toolId, prompt] of others) {
    const gate = authorIntentGate(prompt, toolId);
    assert.equal(gate.allow, false, prompt);
    assert.notEqual(gate.reason, "asked", prompt);
  }
});

test("a tool that is not a writer of the chat, and an unknown one, never open it", () => {
  assert.deepEqual(authorIntentGate("create a chapter", "answer-from-context"), { allow: false, intent: "ambiguous", reason: "not-a-writer" });
  assert.equal(authorIntentGate("create a chapter", "no-such-tool").allow, false);
});

test("every writer that writes at once has the verbs of the gate, and no tool is both written at once and reviewed", () => {
  const gated = new Set(mutatingToolIds());
  for (const id of IMMEDIATE_WRITER_IDS) assert.ok(gated.has(id), `${id} has no verbs in the author's-intent gate`);
  for (const id of IMMEDIATE_WRITER_IDS) assert.ok(!(/** @type {readonly string[]} */ (REVIEWED_WRITER_IDS)).includes(id), `${id} is listed as written at once and as reviewed`);
});

test("a secret and a timeline event are refused, with where to make them, in English and in Italian", () => {
  assert.equal(isRefusedEntityKind("secret"), true);
  assert.equal(isRefusedEntityKind("timeline-event"), true);
  for (const kind of ["character", "location", "faction", "item", null, undefined]) assert.equal(isRefusedEntityKind(kind), false);
  const en = entityRefusal("secret", "book-1", false);
  const it = entityRefusal("timeline-event", "book-1", true);
  assert.equal(en.to, "/app/books/book-1#secrets");
  assert.equal(it.to, "/app/books/book-1#timelines");
  assert.match(en.text, /Nothing was written/);
  assert.match(it.text, /Non ho scritto nulla/);
  assert.notEqual(entityRefusal("secret", "book-1", true).text, en.text);
});

test("the Undo of an immediate write is a valid action of its tool, however many files it holds", () => {
  const undo = (/** @type {string[]} */ paths, toolId = "evaluate-chapter-paragraphs") => /** @type {any} */ ({
    kind: "undo-file-updates", bookId: "book", toolId, owner: "o", repo: "r", branch: "main", sourceRevision: "x", generatedAt: new Date().toISOString(),
    updates: paths.map((path) => ({ path, content: "new", previousContent: null, status: "applied", appliedHash: "h" })),
    sourceRevisions: Object.fromEntries(paths.map((path) => [path, "h"])),
  });
  const many = Array.from({ length: 20 }, (_, index) => `evaluations/paragraphs/001-a/${String(index).padStart(3, "0")}.md`);
  assert.equal(isValidAssistantActionShape(undo(many)), true);
  assert.equal(isValidAssistantActionShape(undo(many, "multi-file-edit")), false, "a model's proposal keeps its limit");
  assert.equal(assistantActionToolId(undo(["resumes/chapters/001-a.md"], "write-resume")), "write-resume");
});
