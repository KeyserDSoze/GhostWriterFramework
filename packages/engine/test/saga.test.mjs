import test from "node:test";
import assert from "node:assert/strict";
import * as saga from "../dist/saga/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

// A saga is an ordered composition of books with a shared canon, kept in its own repository: the manifest `saga.md` lists the volumes by their
// stable references (reading order, publication order and the chronology of the story are three different orders), a member book names its saga in
// its own `book.md`. Pure functions over the files: nothing is read or written here but what a test commits itself.

const NOW = new Date("2026-12-01T10:00:00.000Z");
const LATER = new Date("2026-12-02T09:30:00.000Z");
const SG = "sg-aaaaaaaaaaaa";
const OTHER_SAGA = "sg-bbbbbbbbbbbb";
const B1 = "bk-111111111111";
const B2 = "bk-222222222222";
const B3 = "bk-333333333333";
const B4 = "bk-444444444444";
const ref = (uid) => `book:${uid}`;
const orders = (manifest) => manifest.books.map((book) => [book.ref, book.readingOrder]);
const titles = (books) => books.map((book) => book.title);

const FILE = `---
type: saga
id: saga:${SG}
uid: ${SG}
schema_version: 1
title: The Glass Cycle
language: en
series_color: teal
books:
  - ref: book:${B2}
    title: Before the Tide
    reading_order: 2
    chronology: { position: 1, relation: prequel }
    status: writing
    added_at: 2026-11-02T08:00:00.000Z
  - ref: book:${B1}
    title: The Harbor
    reading_order: 1
    publication_order: 1
    chronology: { label: Year 12, position: 2, relation: main, era: second age }
    status: published
    role: The opening
    added_at: 2026-11-01T08:00:00.000Z
    cover_note: keep me
removed:
  - ref: book:${B3}
    title: The Lost Draft
    removed_at: 2026-11-15T08:00:00.000Z
    reason: Merged into the second book.
    archived_in: old-drafts
---

Four books about the harbor.
`;

function cycle(...books) {
  let manifest = saga.newSagaManifest({ title: "The Glass Cycle", language: "en", uid: SG });
  for (const book of books) {
    const added = saga.addBookToSaga(manifest, book, NOW);
    assert.deepEqual(added.problems, [], book.ref);
    manifest = added.manifest;
  }
  return manifest;
}

test("the manifest is read in reading order with the keys the engine does not know, and written back the same", () => {
  const { value, problems } = saga.readSagaManifest(FILE);
  assert.deepEqual(problems, []);
  assert.equal(value.uid, SG);
  assert.equal(value.id, `saga:${SG}`);
  assert.equal(value.schemaVersion, 1);
  assert.equal(value.title, "The Glass Cycle");
  assert.equal(value.language, "en");
  assert.equal(value.description, "Four books about the harbor.");
  assert.deepEqual(orders(value), [[ref(B1), 1], [ref(B2), 2]]);
  assert.deepEqual(value.books[0].chronology, { label: "Year 12", position: 2, relation: "main", extra: { era: "second age" } });
  assert.equal(value.books[0].publicationOrder, 1);
  assert.equal(value.books[0].status, "published");
  assert.equal(value.books[0].role, "The opening");
  assert.equal(value.books[0].addedAt, "2026-11-01T08:00:00.000Z");
  assert.equal("publicationOrder" in value.books[1], false);
  assert.deepEqual(value.books[0].extra, { cover_note: "keep me" });
  assert.deepEqual(value.extra, { series_color: "teal" });
  assert.deepEqual(value.removed, [{ ref: ref(B3), title: "The Lost Draft", removedAt: "2026-11-15T08:00:00.000Z", reason: "Merged into the second book.", extra: { archived_in: "old-drafts" } }]);

  const written = saga.serializeSagaManifest(value, FILE);
  for (const kept of ["series_color: teal", "cover_note: keep me", "era: second age", "archived_in: old-drafts", "Four books about the harbor."]) assert.ok(written.includes(kept), kept);
  assert.deepEqual(saga.readSagaManifest(written), { value, problems: [] });
  assert.equal(saga.serializeSagaManifest(saga.readSagaManifest(written).value, written), written);
});

test("a new saga has a saga uid, no volumes, and survives a round trip through its file", () => {
  const fresh = saga.newSagaManifest({ title: "The Glass Cycle", language: "it", description: "Quattro libri sul porto.", uid: SG });
  assert.deepEqual(fresh, { id: `saga:${SG}`, uid: SG, schemaVersion: 1, title: "The Glass Cycle", language: "it", books: [], removed: [], description: "Quattro libri sul porto." });
  const text = saga.serializeSagaManifest(fresh);
  assert.match(text, /^---\ntype: saga\nid: saga:sg-aaaaaaaaaaaa\nuid: sg-aaaaaaaaaaaa\nschema_version: 1\ntitle: The Glass Cycle\nlanguage: it\n---\n\nQuattro libri sul porto\.\n$/);
  assert.deepEqual(saga.readSagaManifest(text), { value: fresh, problems: [] });
  assert.match(saga.newSagaManifest({ title: "Another", language: "en" }).uid, /^sg-[0-9a-z]{12}$/);
  assert.throws(() => saga.newSagaManifest({ title: "  ", language: "en" }), /title/);
  assert.throws(() => saga.newSagaManifest({ title: "X", language: "en", uid: B1 }), /uid/);
});

test("a manifest that cannot be read is said, never read as an empty saga, and never overwritten", () => {
  const broken = "---\ntype: saga\nbooks: [\n---\n\nKeep this.\n";
  assert.ok(saga.readSagaManifest(broken).problems.length > 0);
  assert.throws(() => saga.requireSagaManifest(broken), /Correct the frontmatter of saga\.md/);
  assert.throws(() => saga.serializeSagaManifest(cycle(), broken), /Correct the frontmatter of saga\.md/);
  assert.ok(saga.readSagaManifest(null).problems.length > 0);
  assert.throws(() => saga.requireSagaManifest(""), /saga\.md/);
  assert.match(saga.readSagaManifest(FILE.replace("type: saga", "type: book")).problems.join(" | "), /type/);
  assert.match(saga.readSagaManifest(FILE.replace("schema_version: 1", "schema_version: 2")).problems.join(" | "), /newer/);

  // An entry that is not a book reference is said and left out, and the file it came from is not rewritten without it.
  const stranger = FILE.replace(`  - ref: book:${B2}`, "  - ref: chapter:3");
  const reading = saga.readSagaManifest(stranger);
  assert.match(reading.problems.join(" | "), /book:<uid>/);
  assert.deepEqual(reading.value.books.map((book) => book.ref), [ref(B1)]);
  assert.throws(() => saga.serializeSagaManifest(reading.value, stranger), /saga\.md/);
  assert.match(saga.readSagaManifest(FILE.replace("status: writing", "status: lost")).problems.join(" | "), /status/);

  // Two volumes in the same place of the reading order are said; the order can be set again, and then written.
  const clash = FILE.replace("reading_order: 2", "reading_order: 1");
  const clashing = saga.readSagaManifest(clash);
  assert.match(clashing.problems.join(" | "), /reading order/);
  assert.throws(() => saga.requireSagaManifest(clash), /reading order/);
  assert.throws(() => saga.serializeSagaManifest(clashing.value, clash), saga.SagaManifestError);
  const fixed = saga.reorderSagaBooks(clashing.value, [ref(B1), ref(B2)], "reading_order");
  assert.deepEqual(fixed.problems, []);
  assert.deepEqual(saga.readSagaManifest(saga.serializeSagaManifest(fixed.manifest, clash)).problems, []);

  // The manifest of one saga is never written over the manifest of another.
  const another = saga.newSagaManifest({ title: "Another", language: "en", uid: OTHER_SAGA });
  assert.throws(() => saga.serializeSagaManifest(another, FILE), (error) => error instanceof saga.SagaManifestError && /saga:sg-aaaaaaaaaaaa/.test(error.message));
});

test("books are added where they are asked, and refused when they are in the saga already or are not book references", () => {
  let manifest = cycle({ ref: ref(B1), title: "One" }, { ref: ref(B2), title: "Two" });
  const inserted = saga.addBookToSaga(manifest, { ref: ref(B3), title: "Three", readingOrder: 1, role: "The overture" }, LATER);
  assert.deepEqual(inserted.problems, []);
  manifest = inserted.manifest;
  assert.deepEqual(orders(manifest), [[ref(B3), 1], [ref(B1), 2], [ref(B2), 3]]);
  assert.deepEqual(manifest.books[0], { ref: ref(B3), title: "Three", readingOrder: 1, status: "planned", role: "The overture", addedAt: LATER.toISOString() });

  const twice = saga.addBookToSaga(manifest, { ref: ref(B1), title: "Again" }, NOW);
  assert.equal(twice.manifest, manifest);
  assert.match(twice.problems.join(), /already/);
  for (const bad of [B4, "book:not a uid", `saga:${SG}`, `book:${B4}/chapter:ch-aaaaaaaaaaaa`, "book:bk-x", "chapter:3", ""]) {
    const refused = saga.addBookToSaga(manifest, { ref: bad, title: "X" }, NOW);
    assert.equal(refused.manifest, manifest, bad);
    assert.ok(refused.problems.length > 0, bad);
  }
  for (const input of [{ title: " " }, { status: "lost" }, { readingOrder: 0 }, { readingOrder: 9 }, { chronology: { relation: "sideways" } }, { chronology: { position: "first" } }]) {
    const refused = saga.addBookToSaga(manifest, { ref: ref(B4), title: "Four", ...input }, NOW);
    assert.equal(refused.manifest, manifest, JSON.stringify(input));
    assert.ok(refused.problems.length > 0, JSON.stringify(input));
  }

  const renamed = saga.renameSagaBook(manifest, ref(B1), "One, Revised");
  assert.deepEqual(renamed.problems, []);
  assert.equal(saga.findSagaBook(renamed.manifest, ref(B1)).title, "One, Revised");
  assert.equal(saga.findSagaBook(renamed.manifest, B1).title, "One, Revised");
  assert.ok(saga.renameSagaBook(manifest, ref(B1), "  ").problems.length > 0);
  assert.ok(saga.renameSagaBook(manifest, ref(B4), "Four").problems.length > 0);

  const updated = saga.updateSagaBook(manifest, ref(B2), { status: "published", publicationOrder: 1, role: "The turn", chronology: { relation: "sequel", position: 3 } });
  assert.deepEqual(updated.problems, []);
  assert.deepEqual(saga.findSagaBook(updated.manifest, ref(B2)), { ref: ref(B2), title: "Two", readingOrder: 3, publicationOrder: 1, chronology: { relation: "sequel", position: 3 }, status: "published", role: "The turn", addedAt: NOW.toISOString() });
  const cleared = saga.updateSagaBook(updated.manifest, ref(B2), { role: null, publicationOrder: null, chronology: null, readingOrder: 1 });
  assert.deepEqual(cleared.problems, []);
  assert.deepEqual(saga.findSagaBook(cleared.manifest, ref(B2)), { ref: ref(B2), title: "Two", readingOrder: 1, status: "published", addedAt: NOW.toISOString() });
  assert.deepEqual(orders(cleared.manifest), [[ref(B2), 1], [ref(B3), 2], [ref(B1), 3]]);
  assert.ok(saga.updateSagaBook(manifest, ref(B2), { status: "lost" }).problems.length > 0);
  // Nothing an operation returns changes the manifest it was given.
  assert.deepEqual(orders(manifest), [[ref(B3), 1], [ref(B1), 2], [ref(B2), 3]]);
});

test("a removed book leaves the saga with its history kept: nothing else is deleted and the reading order closes the gap", async () => {
  const manifest = cycle({ ref: ref(B1), title: "One" }, { ref: ref(B2), title: "Two", publicationOrder: 2 }, { ref: ref(B3), title: "Three", publicationOrder: 3 });
  const removed = saga.removeBookFromSaga(manifest, ref(B2), LATER, "It became a standalone.");
  assert.deepEqual(removed.problems, []);
  assert.deepEqual(orders(removed.manifest), [[ref(B1), 1], [ref(B3), 2]]);
  assert.equal(saga.findSagaBook(removed.manifest, ref(B3)).publicationOrder, 3);
  assert.deepEqual(removed.manifest.removed, [{ ref: ref(B2), title: "Two", removedAt: LATER.toISOString(), reason: "It became a standalone." }]);
  assert.equal(manifest.books.length, 3);
  assert.ok(saga.removeBookFromSaga(removed.manifest, ref(B2), LATER).problems.length > 0);

  // The history is in the file, and the file is all that changes in the saga's repository.
  const store = new MemoryBookStore({ "saga.md": saga.serializeSagaManifest(manifest), "characters/mira.md": "---\ntype: character\nname: Mira\n---\n" });
  const changes = saga.sagaManifestChanges(await store.read("saga.md"), removed.manifest);
  assert.deepEqual(changes.map((change) => change.path), ["saga.md"]);
  await store.commit(changes, "remove a book");
  assert.deepEqual(saga.readSagaManifest(store.files.get("saga.md")).value.removed, removed.manifest.removed);
  assert.ok(store.files.has("characters/mira.md"));
  assert.deepEqual(saga.sagaManifestChanges(await store.read("saga.md"), removed.manifest), []);

  // A book that comes back keeps the record of when it left.
  const back = saga.addBookToSaga(removed.manifest, { ref: ref(B2), title: "Two" }, LATER);
  assert.deepEqual(back.problems, []);
  assert.deepEqual(orders(back.manifest), [[ref(B1), 1], [ref(B3), 2], [ref(B2), 3]]);
  assert.equal(back.manifest.removed.length, 1);
});

test("reading order, publication order and the chronology of the story are three different orders", () => {
  const manifest = cycle(
    { ref: ref(B1), title: "The Harbor", publicationOrder: 1, chronology: { relation: "main", position: 2 } },
    { ref: ref(B2), title: "Before the Tide", publicationOrder: 3, chronology: { relation: "prequel", position: 1 } },
    { ref: ref(B3), title: "After the Flood", publicationOrder: 2, chronology: { relation: "sequel", position: 3 } },
  );
  assert.deepEqual(titles(saga.sagaBooksInOrder(manifest, "reading")), ["The Harbor", "Before the Tide", "After the Flood"]);
  assert.deepEqual(titles(saga.sagaBooksInOrder(manifest, "publication")), ["The Harbor", "After the Flood", "Before the Tide"]);
  assert.deepEqual(titles(saga.sagaBooksInOrder(manifest, "chronology")), ["Before the Tide", "The Harbor", "After the Flood"]);

  const byReading = saga.reorderSagaBooks(manifest, [ref(B2), ref(B1), ref(B3)], "reading_order");
  assert.deepEqual(byReading.problems, []);
  assert.deepEqual(titles(saga.sagaBooksInOrder(byReading.manifest, "reading")), ["Before the Tide", "The Harbor", "After the Flood"]);
  assert.deepEqual(titles(saga.sagaBooksInOrder(byReading.manifest, "publication")), ["The Harbor", "After the Flood", "Before the Tide"]);
  assert.deepEqual(titles(saga.sagaBooksInOrder(byReading.manifest, "chronology")), ["Before the Tide", "The Harbor", "After the Flood"]);

  const byPublication = saga.reorderSagaBooks(manifest, [ref(B2), ref(B3), ref(B1)], "publication_order");
  assert.deepEqual(byPublication.problems, []);
  assert.deepEqual(titles(saga.sagaBooksInOrder(byPublication.manifest, "publication")), ["Before the Tide", "After the Flood", "The Harbor"]);
  assert.deepEqual(titles(saga.sagaBooksInOrder(byPublication.manifest, "reading")), ["The Harbor", "Before the Tide", "After the Flood"]);

  const between = saga.updateSagaBook(manifest, ref(B3), { chronology: { relation: "interquel", position: 1.5, label: "Between" } });
  assert.deepEqual(titles(saga.sagaBooksInOrder(between.manifest, "chronology")), ["Before the Tide", "After the Flood", "The Harbor"]);
  assert.deepEqual(titles(saga.sagaBooksInOrder(between.manifest, "reading")), ["The Harbor", "Before the Tide", "After the Flood"]);

  // A place in the publication order is one book's, and a new publication order keeps every book that has one.
  assert.match(saga.addBookToSaga(manifest, { ref: ref(B4), title: "Four", publicationOrder: 2 }, NOW).problems.join(), /publication order 2/);
  assert.ok(saga.reorderSagaBooks(manifest, [ref(B2), ref(B3)], "publication_order").problems.length > 0);
  assert.ok(saga.reorderSagaBooks(manifest, [ref(B1), ref(B2)], "reading_order").problems.length > 0);
  assert.ok(saga.reorderSagaBooks(manifest, [ref(B1), ref(B2), ref(B4)], "reading_order").problems.length > 0);
  assert.ok(saga.reorderSagaBooks(manifest, [ref(B1), ref(B1), ref(B2)], "reading_order").problems.length > 0);
});

test("book.md is linked to a saga and unlinked keeping every other key and its body; a uid is given when it has none", async () => {
  const store = new MemoryBookStore(seedBookFiles({ title: "The Harbor" }));
  const original = store.files.get("book.md");
  assert.deepEqual(saga.readBookSagaLink(original), { value: {}, problems: [] });

  const linked = saga.linkBookToSaga(original, { sagaRef: `saga:${SG}` });
  assert.ok("content" in linked, linked.problem);
  assert.match(linked.bookUid, /^bk-[0-9a-z]{12}$/);
  assert.equal(linked.changed, true);
  assert.deepEqual(saga.readBookSagaLink(linked.content), { value: { uid: linked.bookUid, saga: `saga:${SG}` }, problems: [] });
  for (const kept of ["type: book", "title: The Harbor", "language: en", "canon: draft", "ghostwriter: default"]) assert.ok(linked.content.includes(kept), kept);
  assert.ok(linked.content.endsWith("---\n\n# Book\n\nDescribe the book here.\n"));

  const again = saga.linkBookToSaga(linked.content, { sagaRef: `saga:${SG}` });
  assert.deepEqual(again, { content: linked.content, bookUid: linked.bookUid, sagaRef: `saga:${SG}`, changed: false });
  assert.match(saga.linkBookToSaga(linked.content, { sagaRef: `saga:${SG}`, bookUid: B2 }).problem, /uid/);
  assert.match(saga.linkBookToSaga(linked.content, { sagaRef: `saga:${OTHER_SAGA}` }).problem, /saga/);
  assert.match(saga.linkBookToSaga(original, { sagaRef: ref(B1) }).problem, /saga/);
  assert.match(saga.linkBookToSaga(original, { sagaRef: `saga:${SG}`, bookUid: "bk-x" }).problem, /uid/);

  const given = saga.linkBookToSaga(original, { sagaRef: `saga:${SG}`, bookUid: B1 });
  assert.equal(given.bookUid, B1);
  const unlinked = saga.unlinkBookFromSaga(given.content);
  assert.equal(unlinked.changed, true);
  assert.equal(unlinked.sagaRef, `saga:${SG}`);
  assert.deepEqual(saga.readBookSagaLink(unlinked.content), { value: { uid: B1 }, problems: [] });
  assert.ok(unlinked.content.endsWith("---\n\n# Book\n\nDescribe the book here.\n"));
  assert.deepEqual(saga.unlinkBookFromSaga(original), { content: original, changed: false });

  // What the author wrote around the keys stays: comments, empty values.
  const commented = original.replace("canon: draft\n", "canon: draft # the author's note\nsubtitle: \"\"\n");
  const linkedCommented = saga.linkBookToSaga(commented, { sagaRef: `saga:${SG}`, bookUid: B1 });
  assert.ok(linkedCommented.content.includes("canon: draft # the author's note"));
  assert.ok(linkedCommented.content.includes('subtitle: ""'));

  const broken = "---\ntitle: [\n---\n\nBody.\n";
  assert.throws(() => saga.linkBookToSaga(broken, { sagaRef: `saga:${SG}` }), /Correct the frontmatter of book\.md/);
  assert.throws(() => saga.unlinkBookFromSaga(broken), /Correct the frontmatter of book\.md/);
  assert.match(saga.readBookSagaLink("---\nuid: nope\nsaga: elsewhere\n---\n").problems.join(" | "), /uid.*saga|saga.*uid/s);
  // Line ends stay as they were, a file without frontmatter gets one, and a frontmatter left without keys stays an empty one.
  assert.equal(saga.linkBookToSaga("---\r\ntitle: X\r\n---\r\n\r\nBody\r\n", { sagaRef: `saga:${SG}`, bookUid: B1 }).content, `---\r\ntitle: X\r\nuid: ${B1}\r\nsaga: saga:${SG}\r\n---\r\n\r\nBody\r\n`);
  assert.equal(saga.linkBookToSaga("# Book\n\nText.\n", { sagaRef: `saga:${SG}`, bookUid: B1 }).content, `---\nuid: ${B1}\nsaga: saga:${SG}\n---\n\n# Book\n\nText.\n`);
  assert.equal(saga.unlinkBookFromSaga(`---\nsaga: saga:${SG}\n---\n\nBody\n`).content, "---\n---\n\nBody\n");

  // The change is committed against the file as it was read.
  const link = saga.bookSagaLinkChanges(await store.read("book.md"), { sagaRef: `saga:${SG}`, bookUid: B1 });
  assert.equal(link.bookUid, B1);
  await store.commit(link.changes, "link the book to its saga");
  assert.deepEqual(saga.readBookSagaLink(store.files.get("book.md")).value, { uid: B1, saga: `saga:${SG}` });
  assert.deepEqual(saga.bookSagaLinkChanges(await store.read("book.md"), { sagaRef: `saga:${SG}` }).changes, []);
  const unlink = saga.bookSagaLinkChanges(await store.read("book.md"), null);
  await store.commit(unlink.changes, "unlink the book");
  assert.deepEqual(saga.readBookSagaLink(store.files.get("book.md")).value, { uid: B1 });
});

test("membership problems: a book listed but pointing elsewhere, a book pointing to the saga but not listed, a book in two sagas", () => {
  let main = cycle({ ref: ref(B1), title: "One" }, { ref: ref(B2), title: "Two" }, { ref: ref(B3), title: "Three" });
  main = saga.removeBookFromSaga(main, ref(B3), LATER, "Split off").manifest;
  const other = saga.addBookToSaga(saga.newSagaManifest({ title: "Other", language: "en", uid: OTHER_SAGA }), { ref: ref(B2), title: "Two" }, NOW).manifest;
  const problems = saga.sagaMembershipProblems([main, other], [
    { uid: B1, sagaRef: `saga:${SG}` },
    { uid: B2, sagaRef: `saga:${OTHER_SAGA}` },
    { uid: B3, sagaRef: `saga:${SG}` },
    { uid: B4, sagaRef: `saga:${SG}` },
  ]);
  assert.deepEqual(problems.map((problem) => [problem.kind, problem.book]).sort(), [["not_listed", B3], ["not_listed", B4], ["points_elsewhere", B2], ["two_sagas", B2]]);
  assert.ok(problems.every((problem) => problem.message.length > 0));
  assert.match(problems.find((problem) => problem.book === B3).message, /removed/);
  assert.deepEqual(problems.find((problem) => problem.kind === "two_sagas").sagas, [`saga:${SG}`, `saga:${OTHER_SAGA}`]);
  assert.deepEqual(saga.sagaMembershipProblems(main, [{ uid: B1 }]).map((problem) => problem.kind), ["not_linked"]);
  assert.deepEqual(saga.sagaMembershipProblems(main, [{ uid: B1, sagaRef: `saga:${SG}` }, { uid: B2, sagaRef: `saga:${SG}` }]), []);
  assert.deepEqual(saga.sagaMembershipProblems(main, [{ uid: B1, sagaRef: `saga:${SG}` }, { uid: B1, sagaRef: `saga:${SG}` }]).map((problem) => problem.kind), ["duplicate_uid"]);
  const italian = saga.sagaMembershipProblemText(problems.find((problem) => problem.kind === "two_sagas"), "it");
  assert.match(italian, /saghe/);
  assert.notEqual(italian, saga.sagaMembershipProblemText(problems.find((problem) => problem.kind === "two_sagas"), "en"));
});

test("cross-book references: a book outside the saga, a member the viewer may not see and, for a reader, a later volume are refused", () => {
  const manifest = cycle(
    { ref: ref(B1), title: "The Harbor", chronology: { relation: "main", position: 2 } },
    { ref: ref(B2), title: "Before the Tide", chronology: { relation: "prequel", position: 1 } },
    { ref: ref(B3), title: "After the Flood", chronology: { relation: "sequel", position: 3 } },
  );
  const author = { kind: "author", allowedBooks: new Set([B1, B2]) };
  const filtered = saga.filterCrossBookRefs([
    `book:${B4}/chapter:ch-aaaaaaaaaaaa`,
    `book:${B3}/secret:the-wall`,
    `book:${B2}/chapter:ch-bbbbbbbbbbbb`,
    `saga:${OTHER_SAGA}/character:mira`,
    `saga:${SG}/character:mira`,
    "book:../../etc",
    "book:not-a-uid/chapter:1",
    "character:mira",
  ], manifest, author);
  assert.deepEqual(filtered.allowed, [`book:${B2}/chapter:ch-bbbbbbbbbbbb`, `saga:${SG}/character:mira`, "character:mira"]);
  assert.deepEqual(filtered.denied, [
    { ref: `book:${B4}/chapter:ch-aaaaaaaaaaaa`, reason: "not_member" },
    { ref: `book:${B3}/secret:the-wall`, reason: "not_authorized" },
    { ref: `saga:${OTHER_SAGA}/character:mira`, reason: "other_saga" },
    { ref: "book:../../etc", reason: "invalid" },
    { ref: "book:not-a-uid/chapter:1", reason: "invalid" },
  ]);
  const removed = saga.removeBookFromSaga(manifest, ref(B2), LATER).manifest;
  assert.deepEqual(saga.filterCrossBookRefs([`book:${B2}/chapter:ch-bbbbbbbbbbbb`], removed, author).denied.map((denial) => denial.reason), ["not_member"]);
  assert.deepEqual(saga.authorizedBooks(manifest, { kind: "agent", allowedBooks: new Set([B1, B4]) }).map((book) => book.ref), [ref(B1)]);

  // A reader in the first volume gets nothing of the prequel listed second, even though its story comes first.
  const reader = { kind: "reader", allowedBooks: new Set([B1, B2, B3]), position: { book: B1, chapter: "chapter:ch-aaaaaaaaaaaa" } };
  assert.deepEqual(saga.filterCrossBookRefs([`book:${B2}/secret:the-oath`, `book:${B1}/chapter:ch-aaaaaaaaaaaa`], manifest, reader), {
    allowed: [`book:${B1}/chapter:ch-aaaaaaaaaaaa`],
    denied: [{ ref: `book:${B2}/secret:the-oath`, reason: "later_in_reading_order" }],
  });
  const projection = saga.readingProjection(manifest, reader.position);
  assert.deepEqual(projection.readBooks, []);
  assert.equal(projection.current.book, B1);
  assert.equal(projection.current.chapter, "chapter:ch-aaaaaaaaaaaa");
  assert.deepEqual(projection.unreadBooks.map((book) => book.ref), [ref(B2), ref(B3)]);
  assert.deepEqual(saga.readingProjection(manifest, { book: B2 }).readBooks.map((book) => book.ref), [ref(B1)]);
  assert.deepEqual(saga.readingProjection(manifest, undefined).unreadBooks.length, 3);
  // The author is not held to a reading position.
  assert.deepEqual(saga.filterCrossBookRefs([`book:${B2}/secret:the-oath`], manifest, { ...author, position: { book: B1 } }).allowed, [`book:${B2}/secret:the-oath`]);
});

test("a promise of the first volume expected in the fourth is deferred, not forgotten; the last volume must close what is left", () => {
  const manifest = cycle({ ref: ref(B1), title: "One" }, { ref: ref(B2), title: "Two" }, { ref: ref(B3), title: "Three" }, { ref: ref(B4), title: "Four" });
  const threads = [
    { id: "t-001", title: "The ledger", status: "open", kind: "promise", expected_resolution: { book: ref(B4) }, points: [{ role: "setup", target: `book:${B1}/chapter:ch-aaaaaaaaaaaa` }] },
    { id: "t-002", title: "The key", status: "open", points: [{ role: "setup", target: "chapter:ch-bbbbbbbbbbbb" }] },
    { id: "t-003", title: "The letter", status: "open", expected_resolution: { book: B1 }, points: [] },
    { id: "t-004", title: "The sea", status: "open", intentional_open: true, points: [] },
    { id: "t-005", title: "The debt", status: "resolved", points: [] },
    { id: "t-006", title: "The storm", status: "open", points: [{ role: "setup", target: "chapter:ch-cccccccccccc" }, { role: "payoff", target: `book:${B3}/chapter:ch-dddddddddddd` }] },
  ];
  const first = saga.classifySagaPromises(threads, { bookUid: B1, manifest });
  assert.deepEqual(Object.fromEntries(first.items.map((item) => [item.id, item.class])), { "t-001": "deferred_to_later_book", "t-002": "forgotten", "t-003": "must_close_here", "t-004": "intentional_open", "t-006": "deferred_to_later_book" });
  assert.deepEqual(first.summary, { total: 5, closed: 1, deferredToLaterBook: 2, mustCloseHere: 1, intentionalOpen: 1, forgotten: 1, lastVolume: false, legacy: false });
  assert.equal(first.items.find((item) => item.id === "t-001").book, B4);
  assert.equal(first.items.find((item) => item.id === "t-001").severity, "none");
  assert.equal(first.items.find((item) => item.id === "t-002").severity, "warning");
  assert.equal(first.items.find((item) => item.id === "t-003").severity, "error");
  assert.deepEqual(first.problems, []);

  const last = saga.classifySagaPromises(threads, { bookUid: B4, manifest });
  assert.deepEqual(Object.fromEntries(last.items.map((item) => [item.id, item.class])), { "t-001": "must_close_here", "t-002": "must_close_here", "t-003": "must_close_here", "t-004": "intentional_open", "t-006": "must_close_here" });
  assert.equal(last.summary.lastVolume, true);
  assert.equal(last.items.find((item) => item.id === "t-003").reason, "expected_earlier");
  assert.match(saga.sagaPromiseText(first.items[0], "it"), /volume|libro/);

  // A promise expected in a book that is not in the saga cannot be deferred to it; a thread given twice is classified once.
  const stray = saga.classifySagaPromises([{ id: "t-007", title: "The oath", status: "open", expected_resolution: { book: "book:bk-999999999999" }, points: [] }], { bookUid: B1, manifest });
  assert.deepEqual(stray.items.map((item) => item.class), ["forgotten"]);
  assert.equal(stray.problems.length, 1);
  const twice = saga.classifySagaPromises([threads[0], { ...threads[0], title: "The ledger again" }], { bookUid: B1, manifest });
  assert.deepEqual(twice.items.map((item) => item.title), ["The ledger"]);
  assert.match(twice.problems.join(), /t-001/);
});

test("a book without a saga gets nothing special: no inherited scope, no deferral, no saga context, no cross-book reference", () => {
  const store = new MemoryBookStore({ ...seedBookFiles(), "characters/mira.md": "---\ntype: character\nid: character:mira\nname: Mira\n---\n" });
  assert.deepEqual(saga.readBookSagaLink(store.files.get("book.md")), { value: {}, problems: [] });
  const scope = saga.resolveSagaScope({ saga: null, book: { uid: undefined, files: store.files } });
  assert.equal(scope.legacy, true);
  assert.equal(scope.member, false);
  assert.deepEqual([scope.canon, scope.conflicts, scope.decisions.saga, scope.decisions.book, scope.problems], [[], [], [], [], []]);
  assert.equal(saga.sagaContextBlock({ scope, manifest: null }, { viewer: { kind: "author", allowedBooks: new Set() }, maxChars: 4000, language: "en" }), "");
  const promises = saga.classifySagaPromises([{ id: "t-001", title: "The ledger", status: "open", expected_resolution: { book: ref(B4) }, points: [] }], { bookUid: undefined, manifest: null });
  assert.deepEqual(promises.items.map((item) => item.class), ["must_close_here"]);
  assert.equal(promises.summary.legacy, true);
  assert.deepEqual(saga.filterCrossBookRefs([`book:${B2}/chapter:ch-aaaaaaaaaaaa`, `saga:${SG}/character:mira`, "character:mira"], null, { kind: "author", allowedBooks: new Set([B2]) }), {
    allowed: ["character:mira"],
    denied: [{ ref: `book:${B2}/chapter:ch-aaaaaaaaaaaa`, reason: "not_member" }, { ref: `saga:${SG}/character:mira`, reason: "other_saga" }],
  });
  assert.deepEqual(saga.readingProjection(null, { book: B1 }), { readBooks: [], current: { book: B1 }, unreadBooks: [] });
});
