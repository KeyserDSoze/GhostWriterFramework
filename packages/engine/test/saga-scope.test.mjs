import test from "node:test";
import assert from "node:assert/strict";
import * as saga from "../dist/saga/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

// What a volume inherits from its saga, resolved over the files of the two repositories: the shared canon with where each fact lives, the locked
// decisions of both, the conflicts only the author settles; and the context block an agent (or a reader) is told, within its permissions and its
// place in the reading order.

const NOW = new Date("2026-12-01T10:00:00.000Z");
const SG = "sg-aaaaaaaaaaaa";
const B1 = "bk-111111111111";
const B2 = "bk-222222222222";
const B3 = "bk-333333333333";

const decisions = (items) => `---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions:\n${items}---\n`;

function cycle() {
  let manifest = saga.newSagaManifest({ title: "The Glass Cycle", language: "en", uid: SG, description: "Three books about the harbor." });
  for (const book of [
    { ref: `book:${B1}`, title: "The Harbor", publicationOrder: 1, chronology: { relation: "main", position: 2 }, status: "published", role: "The opening" },
    { ref: `book:${B2}`, title: "Before the Tide", chronology: { relation: "prequel", position: 1 }, status: "writing" },
    { ref: `book:${B3}`, title: "The Last Tide", chronology: { relation: "sequel", position: 3 } },
  ]) manifest = saga.addBookToSaga(manifest, book, NOW).manifest;
  return manifest;
}

function sagaRepository(extra = {}) {
  const manifest = cycle();
  const store = new MemoryBookStore({
    "saga.md": saga.serializeSagaManifest(manifest),
    "characters/mira.md": "---\ntype: character\nid: character:mira\nname: Mira Vale\nsummary: The glassmaker's daughter.\n---\n\nMira grows up in the harbor.\n",
    "characters/orrin.md": `---\ntype: character\nid: character:orrin\nname: Orrin Hale\nknown_from: book:${B2}\n---\n`,
    "locations/harbor.md": "---\ntype: location\nid: location:harbor\nname: Glass Harbor\n---\n",
    "secrets/the-wall.md": "---\ntype: secret\nid: secret:the-wall\ntitle: The wall is failing\n---\n\nThe sea wall cracked years ago.\n",
    "bible/decisions.md": decisions(
      "  - id: d-001\n    decision: Mira never leaves the harbor.\n    reason: The saga ends where it began.\n    by: author\n    status: locked\n    secrets: [the-wall]\n    avoid: [\"Mira leaves the harbor\"]\n"
      + "  - id: d-002\n    decision: Orrin is never forgiven.\n    by: author\n    status: locked\n",
    ),
    ...extra,
  });
  return { manifest, store };
}

function bookRepository(uid, extra = {}) {
  const files = seedBookFiles({ title: uid === B1 ? "The Harbor" : "Before the Tide" });
  files["book.md"] = files["book.md"].replace("canon: draft\n", `canon: draft\nuid: ${uid}\nsaga: saga:${SG}\n`);
  return new MemoryBookStore({
    ...files,
    "chapters/001-arrival/chapter.md": "---\ntype: chapter\nid: chapter:001-arrival\nnumber: 1\ntitle: Arrival\npov: [character:mira]\n---\n\n# Arrival\n",
    ...extra,
  });
}

const scopeOf = (sagaRepo, book, uid = B1) => saga.resolveSagaScope({ saga: { manifest: sagaRepo.manifest, files: sagaRepo.store.files }, book: { uid, files: book.files } });

test("a book that names a character of the saga inherits it with its provenance, and nothing is copied into the book", async () => {
  const sagaRepo = sagaRepository();
  const book = bookRepository(B1);
  const before = book.toObject();
  const scope = scopeOf(sagaRepo, book);
  assert.equal(scope.legacy, false);
  assert.equal(scope.member, true);
  assert.equal(scope.saga, `saga:${SG}`);
  assert.equal(scope.book, `book:${B1}`);
  assert.deepEqual(scope.problems, []);
  assert.deepEqual(scope.conflicts, []);
  const mira = scope.canon.find((item) => item.slug === "mira");
  assert.deepEqual(
    { ref: mira.ref, kind: mira.kind, name: mira.name, scope: mira.scope, provenance: mira.provenance },
    { ref: `saga:${SG}/character:mira`, kind: "character", name: "Mira Vale", scope: "saga", provenance: { repository: `saga:${SG}`, path: "characters/mira.md" } },
  );
  assert.equal(scope.canon.filter((item) => item.slug === "mira").length, 1);
  assert.ok(scope.canon.every((item) => item.provenance && item.provenance.repository && item.provenance.path));
  const found = saga.lookupSagaCanon(scope, "character:mira");
  assert.equal(found.item, mira);
  assert.equal(found.inherited, true);
  assert.equal(saga.lookupSagaCanon(scope, `saga:${SG}/location:harbor`).item.name, "Glass Harbor");
  assert.equal(saga.lookupSagaCanon(scope, "character:nobody"), null);
  assert.deepEqual(book.toObject(), before);
  assert.equal(book.files.has("characters/mira.md"), false);

  // The locked decisions of the saga bind the book too, each with where it is written.
  assert.deepEqual(scope.decisions.saga.map((decision) => [decision.ref, decision.status, decision.provenance.repository, decision.provenance.path]), [
    [`saga:${SG}/decision:d-001`, "locked", `saga:${SG}`, "bible/decisions.md"],
    [`saga:${SG}/decision:d-002`, "locked", `saga:${SG}`, "bible/decisions.md"],
  ]);

  // The host loads the same files from the two stores.
  const loaded = await saga.loadSagaScopeFiles(sagaRepo.store);
  for (const path of ["saga.md", "characters/mira.md", "secrets/the-wall.md", "bible/decisions.md"]) assert.equal(loaded.get(path), sagaRepo.store.files.get(path), path);
  assert.deepEqual(saga.resolveSagaScope({ saga: { manifest: sagaRepo.manifest, files: loaded }, book: { uid: B1, files: await saga.loadSagaScopeFiles(book) } }), scope);
});

test("a book file with the slug of a saga entity and no extends is a duplicate the author settles; with extends it is a specialization", () => {
  const sagaRepo = sagaRepository();
  const duplicate = scopeOf(sagaRepo, bookRepository(B1, { "characters/mira.md": "---\ntype: character\nid: character:mira\nname: Mira\n---\n\nA copy.\n" }));
  assert.equal(duplicate.conflicts.length, 1);
  const conflict = duplicate.conflicts[0];
  assert.equal(conflict.kind, "duplicate_entity");
  assert.equal(conflict.needsAuthor, true);
  assert.deepEqual(conflict.refs, [`saga:${SG}/character:mira`, `book:${B1}/character:mira`]);
  assert.deepEqual(conflict.paths, ["characters/mira.md", "characters/mira.md"]);
  assert.deepEqual(conflict.provenance.map((entry) => entry.repository), [`saga:${SG}`, `book:${B1}`]);
  assert.match(conflict.message, /extends/);
  assert.match(saga.sagaConflictText(conflict, "it"), /saga/);
  // Neither silently wins: both are listed, each with its provenance.
  assert.deepEqual(duplicate.canon.filter((item) => item.slug === "mira").map((item) => item.scope), ["saga", "book"]);
  assert.equal(saga.lookupSagaCanon(duplicate, "character:mira").conflict, conflict);

  const special = scopeOf(sagaRepo, bookRepository(B1, { "characters/mira.md": `---\ntype: character\nid: character:mira\nname: Mira Vale\nextends: saga:${SG}/character:mira\nage: 12\n---\n\nIn this volume Mira is twelve.\n` }));
  assert.deepEqual(special.conflicts, []);
  assert.deepEqual(special.problems, []);
  const local = special.canon.find((item) => item.scope === "book" && item.slug === "mira");
  assert.equal(local.specializes, `saga:${SG}/character:mira`);
  assert.equal(local.ref, `book:${B1}/character:mira`);
  assert.deepEqual(local.provenance, { repository: `book:${B1}`, path: "characters/mira.md" });
  const lookup = saga.lookupSagaCanon(special, "character:mira");
  assert.equal(lookup.item, local);
  assert.equal(lookup.inherited, false);
  assert.equal(lookup.specializes.ref, `saga:${SG}/character:mira`);

  // A specialization under another name (a time snapshot) is one too; an extends to another saga, or to what the saga does not have, is said and not followed.
  const snapshot = scopeOf(sagaRepo, bookRepository(B1, { "characters/young-mira.md": `---\ntype: character\nname: Young Mira\nextends: saga:${SG}/character:mira\n---\n` }));
  assert.equal(snapshot.canon.find((item) => item.slug === "young-mira").specializes, `saga:${SG}/character:mira`);
  const stray = scopeOf(sagaRepo, bookRepository(B1, {
    "characters/elio.md": "---\ntype: character\nname: Elio\nextends: saga:sg-bbbbbbbbbbbb/character:elio\n---\n",
    "characters/tessa.md": `---\ntype: character\nname: Tessa\nextends: saga:${SG}/character:tessa\n---\n`,
  }));
  assert.equal(stray.problems.length, 2, stray.problems.join(" | "));
  assert.ok(stray.canon.filter((item) => item.scope === "book").every((item) => !item.specializes));
  assert.deepEqual(stray.conflicts, []);
});

test("a locked decision of the book that contradicts a locked decision of the saga needs the author; an open local exception is allowed for that book only", () => {
  const sagaRepo = sagaRepository();
  const sagaDecisionsBefore = sagaRepo.store.files.get("bible/decisions.md");
  const scope = scopeOf(sagaRepo, bookRepository(B1, {
    "bible/decisions.md": decisions(
      "  - id: d-001\n    decision: In the end Mira leaves the harbor for good.\n    by: author\n    status: locked\n"
      + "  - id: d-002\n    decision: Orrin is forgiven in the epilogue.\n    by: author\n    status: locked\n    overrides: d-002\n"
      + `  - id: d-003\n    decision: In chapter 9 Mira leaves the harbor for one night.\n    by: author\n    status: open\n    exception_of: saga:${SG}/decision:d-001\n`,
    ),
  }));
  const locks = scope.conflicts.filter((conflict) => conflict.kind === "lock_conflict");
  assert.deepEqual(locks.map((conflict) => [conflict.reason, conflict.refs]), [
    ["avoid", [`saga:${SG}/decision:d-001`, `book:${B1}/decision:d-001`]],
    ["overrides", [`saga:${SG}/decision:d-002`, `book:${B1}/decision:d-002`]],
  ]);
  assert.equal(scope.conflicts.length, 2);
  assert.ok(locks.every((conflict) => conflict.needsAuthor === true && conflict.message.length > 0));
  assert.match(saga.sagaConflictText(locks[0], "it"), /decisione/);

  // The exception binds this book only: no conflict for it, recorded on both sides, and the saga's file is not touched.
  assert.equal(scope.conflicts.some((conflict) => conflict.refs.includes(`book:${B1}/decision:d-003`)), false);
  const exception = scope.decisions.book.find((decision) => decision.id === "d-003");
  assert.equal(exception.status, "open");
  assert.deepEqual(exception.exceptionOf, [`saga:${SG}/decision:d-001`]);
  assert.deepEqual(scope.decisions.saga.find((decision) => decision.id === "d-001").exceptions, [`book:${B1}/decision:d-003`]);
  assert.equal(scope.decisions.saga.find((decision) => decision.id === "d-001").status, "locked");
  assert.equal(sagaRepo.store.files.get("bible/decisions.md"), sagaDecisionsBefore);
  assert.deepEqual(scope.decisions.book.map((decision) => [decision.ref, decision.provenance.repository]), [
    [`book:${B1}/decision:d-001`, `book:${B1}`],
    [`book:${B1}/decision:d-002`, `book:${B1}`],
    [`book:${B1}/decision:d-003`, `book:${B1}`],
  ]);

  const lockedException = scopeOf(sagaRepo, bookRepository(B1, { "bible/decisions.md": decisions(`  - id: d-001\n    decision: Mira goes away for one night.\n    by: author\n    status: locked\n    exception_of: saga:${SG}/decision:d-001\n`) }));
  assert.deepEqual(lockedException.conflicts.map((conflict) => [conflict.kind, conflict.reason]), [["lock_conflict", "locked_exception"]]);
  const sameScope = scopeOf(sagaRepo, bookRepository(B1, { "bible/decisions.md": decisions("  - id: d-001\n    decision: Only Elio knows about the wall in this volume.\n    by: author\n    status: locked\n    secrets: [the-wall]\n") }));
  assert.deepEqual(sameScope.conflicts.map((conflict) => [conflict.kind, conflict.reason]), [["lock_conflict", "scope"]]);
  const restated = scopeOf(sagaRepo, bookRepository(B1, { "bible/decisions.md": decisions("  - id: d-001\n    decision: Mira never leaves the harbor.\n    by: author\n    status: locked\n    secrets: [the-wall]\n") }));
  assert.deepEqual(restated.conflicts, []);
  const open = scopeOf(sagaRepo, bookRepository(B1, { "bible/decisions.md": decisions("  - id: d-001\n    decision: Maybe Mira leaves the harbor at the end.\n    by: brainstorming\n    status: open\n") }));
  assert.deepEqual(open.conflicts.map((conflict) => [conflict.kind, conflict.needsAuthor]), [["decision_divergence", true]]);
  const dangling = scopeOf(sagaRepo, bookRepository(B1, { "bible/decisions.md": decisions(`  - id: d-001\n    decision: A night away.\n    by: author\n    status: open\n    exception_of: saga:${SG}/decision:d-009\n`) }));
  assert.match(dangling.problems.join(" | "), /d-009/);

  // Decisions that cannot be read never count as none.
  const unreadable = { saga: { manifest: sagaRepo.manifest, files: sagaRepo.store.files }, book: { uid: B1, files: bookRepository(B1, { "bible/decisions.md": "---\ndecisions: [\n---\n" }).files } };
  assert.ok(saga.resolveSagaScope(unreadable).problems.length > 0);
  assert.throws(() => saga.requireSagaScope(unreadable), /bible\/decisions\.md/);
  assert.doesNotThrow(() => saga.requireSagaScope({ saga: { manifest: sagaRepo.manifest, files: sagaRepo.store.files }, book: { uid: B1, files: bookRepository(B1).files } }));
});

test("a book the manifest does not list inherits nothing from the saga", () => {
  const sagaRepo = sagaRepository();
  const outsider = "bk-999999999999";
  const scope = scopeOf(sagaRepo, bookRepository(outsider), outsider);
  assert.equal(scope.member, false);
  assert.match(scope.problems.join(" | "), /not a member|does not list/);
  assert.deepEqual(scope.canon.filter((item) => item.scope === "saga"), []);
  assert.deepEqual(scope.decisions.saga, []);
  assert.equal(saga.sagaContextBlock({ scope, manifest: sagaRepo.manifest }, { viewer: { kind: "author", allowedBooks: new Set([outsider, B1, B2, B3]) }, maxChars: 8000, language: "en" }), "");
});

const THREADS = [
  { id: "t-001", title: "The ledger", status: "open", kind: "promise", expected_resolution: { book: `book:${B3}` }, points: [{ role: "setup", target: `book:${B1}/chapter:ch-aaaaaaaaaaaa` }] },
  { id: "t-002", title: "The letter", status: "open", expected_resolution: { book: B2 }, points: [] },
  { id: "t-003", title: "The storm to come", status: "open", points: [{ role: "setup", target: `book:${B3}/chapter:ch-cccccccccccc` }] },
];

test("the context of a volume tells the saga and its place in it, the locked decisions, the shared canon with provenance, the threads, the earlier events and the secrets allowed", () => {
  const sagaRepo = sagaRepository();
  const scope = scopeOf(sagaRepo, bookRepository(B2, { "characters/mira.md": `---\ntype: character\nname: Mira Vale\nextends: saga:${SG}/character:mira\n---\n` }), B2);
  const input = {
    scope,
    manifest: sagaRepo.manifest,
    vision: "A saga about what a town owes the sea.",
    multiBookThreads: THREADS,
    pastEvents: [{ book: B1, text: "Mira finds the ledger in her father's workshop." }, { book: B3, text: "The wall falls and the harbor floods." }],
    authorizedSecrets: [{ ref: `saga:${SG}/secret:the-wall`, title: "The wall is failing", truth: "The sea wall cracked years ago." }],
  };
  const author = { kind: "author", allowedBooks: new Set([B1, B2, B3]) };
  const block = saga.sagaContextBlock(input, { viewer: author, maxChars: 8000, language: "en" });
  for (const expected of [
    "The Glass Cycle", "Before the Tide", "volume 2 of 3", "prequel", "The Harbor",
    "d-001", "Mira never leaves the harbor.", "Mira leaves the harbor", "Orrin is never forgiven.",
    "Mira Vale", `saga:${SG}/character:mira`, "characters/mira.md", "Glass Harbor",
    "The ledger", "The letter", "Mira finds the ledger", "The wall is failing", "what a town owes the sea",
  ]) assert.ok(block.includes(expected), `${expected}\n---\n${block}`);
  assert.equal(block.includes("The wall falls"), false, "an event of a later volume is not an earlier event");
  assert.equal(block.includes("The storm to come"), false, "a thread only of a later volume is not this volume's");
  assert.equal(block.includes("Left out"), false);
  assert.equal(/\d{4}-\d{2}-\d{2}T\d{2}/.test(block), false, "no timestamps");
  assert.equal(saga.sagaContextBlock(input, { viewer: author, maxChars: 8000, language: "en" }), block);

  // The secrets are told only as the caller authorizes them, never through the canon.
  assert.equal(saga.sagaContextBlock({ ...input, authorizedSecrets: [] }, { viewer: author, maxChars: 8000, language: "en" }).includes("The wall is failing"), false);
  // A volume the author may not open is never named.
  const partial = saga.sagaContextBlock(input, { viewer: { kind: "agent", allowedBooks: new Set([B1, B2]) }, maxChars: 8000, language: "en" });
  assert.equal(partial.includes("The Last Tide"), false);
  assert.ok(partial.includes("The ledger"));
  // The language of the volume is said when the saga's files are in another one.
  assert.match(saga.sagaContextBlock(input, { viewer: author, maxChars: 8000, language: "it" }), /Italian/);
});

test("within its length the block never cuts a locked decision: the descriptive parts go first, and what was left out is said", () => {
  const sagaRepo = sagaRepository();
  const scope = scopeOf(sagaRepo, bookRepository(B2), B2);
  const input = {
    scope,
    manifest: sagaRepo.manifest,
    vision: "The harbor remembers what the town forgets. ".repeat(100),
    multiBookThreads: THREADS,
    pastEvents: Array.from({ length: 40 }, (_, index) => ({ book: B1, text: `Event ${index + 1}: ${"the tide comes and goes. ".repeat(8)}` })),
  };
  const author = { kind: "author", allowedBooks: new Set([B1, B2, B3]) };
  const block = saga.sagaContextBlock(input, { viewer: author, maxChars: 2000, language: "en" });
  assert.ok(block.length <= 2000, String(block.length));
  for (const kept of ["Mira never leaves the harbor.", "Never write", "Mira leaves the harbor", "Orrin is never forgiven.", "Before the Tide"]) assert.ok(block.includes(kept), kept);
  assert.match(block, /Left out/);
  assert.equal(saga.sagaContextBlock(input, { viewer: author, maxChars: 2000, language: "en" }), block);
  // Even a budget smaller than the locked decisions keeps all of them, and says what went: whole sections by name, nothing "shortened" that is gone.
  const tiny = saga.sagaContextBlock(input, { viewer: author, maxChars: 100, language: "en" });
  for (const kept of ["Mira never leaves the harbor.", "Orrin is never forgiven."]) assert.ok(tiny.includes(kept), kept);
  assert.match(tiny, /the list of the volumes; the vision of the saga; all 3 canon entries; all 2 threads; all 40 events of the earlier volumes\./);
  assert.doesNotMatch(tiny, /shortened/);
});

test("a reader in the first volume gets nothing of the prequel listed second, even though its story comes first", () => {
  const sagaRepo = sagaRepository();
  const scope = scopeOf(sagaRepo, bookRepository(B1), B1);
  const reader = { kind: "reader", allowedBooks: new Set([B1, B2, B3]), position: { book: B1 } };
  const block = saga.sagaContextBlock({
    scope,
    manifest: sagaRepo.manifest,
    vision: "In the end the sea takes the town.",
    multiBookThreads: [
      ...THREADS,
      { id: "t-009", title: "The prequel's oath", status: "open", points: [{ role: "setup", target: `book:${B2}/chapter:ch-bbbbbbbbbbbb` }] },
    ],
    pastEvents: [{ book: B2, text: "The oath is sworn before the flood." }],
    authorizedSecrets: [{ ref: `book:${B2}/secret:the-oath`, title: "The oath was a lie" }, { ref: `saga:${SG}/secret:the-wall`, title: "The wall is failing", book: B3 }],
  }, { viewer: reader, maxChars: 8000, language: "en" });
  assert.ok(block.includes("The Glass Cycle"), block);
  assert.ok(block.includes("The Harbor"));
  assert.ok(block.includes("Mira Vale"));
  assert.ok(block.includes("The ledger"));
  for (const hidden of ["Before the Tide", "The Last Tide", "prequel's oath", "The oath is sworn", "The oath was a lie", "The wall is failing", "Orrin Hale", "Mira never leaves", "the sea takes the town", "of 3"]) {
    assert.equal(block.includes(hidden), false, `${hidden}\n---\n${block}`);
  }
  // Positioned in the prequel, the same reader has read the first volume.
  const later = saga.sagaContextBlock({ scope: scopeOf(sagaRepo, bookRepository(B2), B2), manifest: sagaRepo.manifest, pastEvents: [{ book: B1, text: "Mira finds the ledger." }] }, { viewer: { ...reader, position: { book: B2 } }, maxChars: 8000, language: "en" });
  assert.ok(later.includes("Mira finds the ledger."));
  assert.ok(later.includes("Orrin Hale"));
  // A reader may not be told about a volume beyond the one being read.
  assert.equal(saga.sagaContextBlock({ scope: scopeOf(sagaRepo, bookRepository(B3), B3), manifest: sagaRepo.manifest }, { viewer: reader, maxChars: 8000, language: "en" }), "");
});
