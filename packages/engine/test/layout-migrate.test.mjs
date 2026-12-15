import test from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import {
  applyLayoutPlanToFiles, classifyPath, detectLayout, layoutPlanInputFromStore, layoutTargetOf, planLayoutMigration, serializeProjectManifest, verifyLayoutMigration, withBookUid,
  BOOK_LEVEL_ENTRIES, PROJECT_LEVEL_ENTRIES, readProjectManifest,
} from "../dist/index.js";
import {
  FIXTURE_BOOK_UID, FIXTURE_NOW, MemoryBookStore, caseCollisionTree, fixedUids, layoutMatrix, layoutPlanInputOf, lfsTree, sagaTree, templateTree, unknownFilesTree, unreadableBookMdTree,
} from "../dist/testing/index.js";

const json = (value) => JSON.parse(JSON.stringify(value));
const goldenPath = (name) => new URL(`./fixtures/layout-plan.${name}.json`, import.meta.url);

for (const fixture of layoutMatrix()) {
  test(`planner golden: ${fixture.name}`, async () => {
    const plan = json(planLayoutMigration(layoutPlanInputOf(fixture)));
    if (process.env.UPDATE_GOLDENS) await writeFile(goldenPath(fixture.name), `${JSON.stringify(plan, null, 2)}\n`);
    assert.deepEqual(plan, JSON.parse(await readFile(goldenPath(fixture.name), "utf8")));
  });
  test(`planner is deterministic: ${fixture.name}`, () => {
    const reversed = { ...fixture, files: Object.fromEntries(Object.entries(fixture.files).reverse()) };
    assert.deepEqual(json(planLayoutMigration(layoutPlanInputOf(reversed))), json(planLayoutMigration(layoutPlanInputOf(fixture))));
  });
}

function migrate(fixture) {
  const plan = planLayoutMigration(layoutPlanInputOf(fixture));
  assert.equal(plan.status, "migrate", JSON.stringify(plan.refusals));
  return { plan, after: applyLayoutPlanToFiles(fixture.files, plan) };
}

test("the template tree: the book moves, the tooling stays, scripts/ is split, and the binaries move by path", () => {
  const fixture = templateTree();
  const { plan, after } = migrate(fixture);
  assert.deepEqual(plan.entity, { kind: "book", folder: "book_001", root: "books/book_001", uid: "bk-000000000001", title: "Alessandro" });
  assert.deepEqual(plan.moves.map((move) => move.from), ["assets", "autopilot", "book.md", "build", "chapters", "characters", "context.md", "editorial", "manuscript.yaml", "memory", "outline", "plot.md"]);
  assert.deepEqual(plan.splits, [{ folder: "scripts", toBook: ["scripts/001-first/001-opening.md"], stay: ["scripts/build_manuscript.py", "scripts/requirements-manuscript.txt", "scripts/run-manuscript.mjs"] }]);
  assert.deepEqual(plan.unknown, []);
  assert.ok(after["books/book_001/scripts/001-first/001-opening.md"]);
  assert.ok(after["scripts/build_manuscript.py"]);
  assert.ok(after["books/book_001/chapters/001-first/chapter.md"]);
  assert.ok(after[".github/workflows/deploy-reader-pages.yml"] && after["reader/.env"] && after["README.md"]);
  assert.equal(layoutTargetOf(plan, "assets/book/cover.png"), "books/book_001/assets/book/cover.png");
  assert.equal(layoutTargetOf(plan, "reader/.env"), "reader/.env");
  assert.deepEqual(plan.commits.map((commit) => commit.id), ["move", "identity"]);
  assert.deepEqual(plan.writes.map((write) => [write.commit, write.kind, write.path]), [
    ["move", "create", "project.md"],
    ["identity", "edit", ".github/workflows/deploy-reader-pages.yml"],
    ["identity", "edit", "books/book_001/book.md"],
    ["identity", "edit", "reader/.env"],
    ["identity", "edit", "reader/scripts/book-config.mjs"],
    ["identity", "edit", "reader/src/lib/book-config.ts"],
  ]);
  assert.equal(after["reader/.env"], "NARRARIUM_BOOK_ROOT=../books/book_001\n# NARRARIUM_READER_CANON_MODE=full\n");
  assert.equal(after["reader/scripts/book-config.mjs"], 'export const defaultBookRoot = "../books/book_001";\n');
  assert.match(after[".github/workflows/deploy-reader-pages.yml"], /NARRARIUM_BOOK_ROOT: \.\.\/books\/book_001\n/);
  assert.equal(after["books/book_001/book.md"], fixture.files["book.md"].replace("---\n", "---\nuid: bk-000000000001\n"));
  assert.equal(readProjectManifest(after["project.md"]).manifest.books[0].folder, "book_001");
});

test("a saga repository becomes sagas/saga_001 with the uid of saga.md", () => {
  const { plan, after } = migrate(sagaTree());
  assert.deepEqual(plan.entity, { kind: "saga", folder: "saga_001", root: "sagas/saga_001", uid: "sg-4k2m9q7x1a0b", title: "La storia dei nomi" });
  assert.ok(after["sagas/saga_001/saga.md"] && after["sagas/saga_001/bible/decisions.md"] && after["sagas/saga_001/book.md"]);
  assert.ok(after[".github/workflows/ci.yml"] && after["README.md"]);
  assert.deepEqual(plan.writes.map((write) => write.path), ["project.md"]);
  assert.deepEqual(plan.commits.map((commit) => commit.id), ["move"]);
  assert.equal(readProjectManifest(after["project.md"]).manifest.sagas[0].uid, "sg-4k2m9q7x1a0b");
});

test("unknown files stay where they are and are reported; .gitattributes is a warning", () => {
  const plan = planLayoutMigration(layoutPlanInputOf(unknownFilesTree()));
  assert.equal(plan.status, "migrate");
  assert.deepEqual(plan.unknown, ["LICENSE", "canon", "misc", "notes-private"]);
  assert.deepEqual(plan.warnings.map((warning) => warning.code).sort(), ["gitattributes_not_rewritten", "unknown_entry", "unknown_entry", "unknown_entry", "unknown_entry"]);
  assert.ok(!plan.moves.some((move) => plan.unknown.includes(move.from)));
  const after = applyLayoutPlanToFiles(unknownFilesTree().files, plan);
  assert.equal(after["LICENSE"], "MIT\n");
  assert.equal(after["notes-private/todo.txt"], "secret todo\n");
  assert.equal(layoutTargetOf(plan, "misc/photo.jpg"), "misc/photo.jpg");
});

test("refusals: case collision, unreadable book.md, LFS, title in use, unsafe path, no entity, large file", () => {
  const codes = (plan) => plan.refusals.map((refusal) => refusal.code);
  const collision = planLayoutMigration(layoutPlanInputOf(caseCollisionTree()));
  assert.deepEqual(codes(collision), ["case_collision", "case_collision"]);
  assert.deepEqual([collision.status, collision.moves, collision.writes, collision.commits], ["refused", [], [], []]);
  assert.deepEqual(codes(planLayoutMigration(layoutPlanInputOf(unreadableBookMdTree()))), ["book_unreadable"]);
  assert.deepEqual(codes(planLayoutMigration(layoutPlanInputOf(lfsTree()))), ["lfs_tracked"]);
  const used = templateTree();
  used.files["books/old/readme.md"] = "x";
  assert.deepEqual(codes(planLayoutMigration(layoutPlanInputOf(used))), ["target_in_use"]);
  const unsafe = templateTree();
  unsafe.files["a/../b.md"] = "x";
  assert.deepEqual(codes(planLayoutMigration(layoutPlanInputOf(unsafe))), ["unsafe_path"]);
  assert.deepEqual(codes(planLayoutMigration(layoutPlanInputOf({ name: "x", files: { "readme.txt": "x" } }))), ["no_entity"]);
  const big = templateTree();
  const input = layoutPlanInputOf(big);
  input.sizes.set("assets/book/cover.png", 150 * 1024 * 1024);
  assert.deepEqual(codes(planLayoutMigration(input)), ["file_too_large"]);
  input.sizes.set("assets/book/cover.png", 30 * 1024 * 1024);
  const warned = planLayoutMigration(input);
  assert.equal(warned.status, "migrate");
  assert.deepEqual(warned.warnings.map((warning) => warning.code), ["large_file"]);
  const noBook = planLayoutMigration(layoutPlanInputOf({ name: "x", files: { "saga.md": "---\ntype: saga\nuid: nope\n---\n", "book.md": "---\nkind: saga\n---\n" } }));
  assert.deepEqual(codes(noBook), ["saga_manifest_unreadable"]);
});

test("a book that has a uid keeps it: no identity write for book.md", () => {
  const fixture = templateTree();
  fixture.files["book.md"] = `---\ntitle: Alessandro\nuid: ${FIXTURE_BOOK_UID}\n---\n`;
  const plan = planLayoutMigration(layoutPlanInputOf(fixture));
  assert.equal(plan.entity.uid, FIXTURE_BOOK_UID);
  assert.ok(!plan.writes.some((write) => write.path.endsWith("book.md")));
});

test("a reader pointed elsewhere is left alone and reported", () => {
  const fixture = templateTree();
  fixture.files["reader/.env"] = "NARRARIUM_BOOK_ROOT=../elsewhere\n";
  const plan = planLayoutMigration(layoutPlanInputOf(fixture));
  assert.ok(!plan.writes.some((write) => write.path === "reader/.env"));
  assert.deepEqual(plan.warnings.map((warning) => [warning.code, warning.path]), [["reader_config_unrecognised", "reader/.env"]]);
});

test("withBookUid keeps every byte: CRLF, BOM, an empty uid, no frontmatter", () => {
  assert.equal(withBookUid("---\r\ntitle: x\r\n---\r\n\r\nBody\r\n", "bk-aaaaaaaaaaaa"), "---\r\nuid: bk-aaaaaaaaaaaa\r\ntitle: x\r\n---\r\n\r\nBody\r\n");
  assert.equal(withBookUid("\uFEFF---\ntitle: x\n---\n", "bk-aaaaaaaaaaaa"), "\uFEFF---\nuid: bk-aaaaaaaaaaaa\ntitle: x\n---\n");
  assert.equal(withBookUid("---\ntitle: x\nuid:\nauthor: y\n---\n", "bk-aaaaaaaaaaaa"), "---\ntitle: x\nuid: bk-aaaaaaaaaaaa\nauthor: y\n---\n");
  assert.equal(withBookUid("---\r\ntitle: x\r\nuid:\r\n---\r\n", "bk-aaaaaaaaaaaa"), "---\r\ntitle: x\r\nuid: bk-aaaaaaaaaaaa\r\n---\r\n");
  assert.equal(withBookUid("no frontmatter", "bk-aaaaaaaaaaaa"), "no frontmatter");
});

test("classification: the tables are disjoint and scripts/ is split by file", () => {
  for (const name of BOOK_LEVEL_ENTRIES) assert.ok(!PROJECT_LEVEL_ENTRIES.has(name), name);
  assert.equal(classifyPath("scripts/build.py").level, "project");
  assert.equal(classifyPath("scripts/001/a.md").level, "book");
  assert.equal(classifyPath("scripts/chapter.md").level, "book");
  assert.equal(classifyPath("scripts/001/tool.py").level, "book");
  assert.equal(classifyPath("chapters/001/chapter.md").level, "book");
  assert.equal(classifyPath("book.md").level, "book");
  assert.equal(classifyPath("chapters").level, "unknown");
  assert.equal(classifyPath("README.md").level, "project");
  assert.equal(classifyPath(".github/workflows/x.yml").level, "project");
  assert.equal(classifyPath("LICENSE").level, "unknown");
  assert.equal(classifyPath("manuscript.yaml").level, "book");
  assert.equal(classifyPath("manuscript.yml").level, "book");
  assert.equal(classifyPath("build/manuscript.docx").level, "book");
  assert.equal(classifyPath("build").level, "unknown");
});

test("the manuscript export is the book's: manuscript.yaml and build/ move into the entity", () => {
  const fixture = templateTree();
  const { plan, after } = migrate(fixture);
  assert.ok(plan.moves.some((move) => move.from === "manuscript.yaml" && move.type === "blob"));
  assert.ok(plan.moves.some((move) => move.from === "build" && move.type === "tree"));
  assert.equal(layoutTargetOf(plan, "build/manuscript.docx"), "books/book_001/build/manuscript.docx");
  assert.equal(after["books/book_001/manuscript.yaml"], fixture.files["manuscript.yaml"]);
  assert.ok(!("manuscript.yaml" in after));
  assert.ok(!plan.warnings.some((warning) => warning.code === "unknown_entry"));
});

test("idempotence: the plan of a migrated tree is empty, for every fixture that migrates", () => {
  for (const fixture of [templateTree(), sagaTree(), unknownFilesTree()]) {
    const { after } = migrate(fixture);
    const second = planLayoutMigration({ ...layoutPlanInputOf({ name: "after", files: after }), read: (path) => after[path] ?? null });
    assert.equal(second.status, "up_to_date", fixture.name);
    assert.deepEqual([second.moves, second.splits, second.writes, second.commits, second.warnings, second.refusals], [[], [], [], [], [], []]);
    assert.equal(detectLayout((path) => after[path] ?? null, new Set(Object.keys(after))).schema, 2);
  }
});

test("a project.md that cannot be read is refused, never overwritten", () => {
  const fixture = templateTree();
  fixture.files["project.md"] = "garbage";
  assert.deepEqual(planLayoutMigration(layoutPlanInputOf(fixture)).refusals.map((refusal) => refusal.code), ["project_unreadable"]);
  fixture.files["project.md"] = "---\ntype: project\nuid: pj-4k2m9q7x1a0b\nschema_version: 3\n---\n";
  assert.deepEqual(planLayoutMigration(layoutPlanInputOf(fixture)).refusals.map((refusal) => refusal.code), ["project_newer_schema"]);
});

test("the planner reads a store (text files, sizes) like a tree", async () => {
  const fixture = templateTree();
  const store = new MemoryBookStore(fixture.files);
  const input = await layoutPlanInputFromStore(store, { now: FIXTURE_NOW, newUid: fixedUids() }, { paths: Object.keys(fixture.binaries), sizes: new Map(Object.entries(fixture.binaries)) });
  const unsized = (plan) => ({ ...json(plan), counts: { ...plan.counts, bytes: null } });
  assert.deepEqual(unsized(planLayoutMigration(input)), unsized(planLayoutMigration(layoutPlanInputOf(fixture))));
});

// ─── The verifier ───────────────────────────────────────────────────────────

async function verified(fixture, mutate) {
  const { plan, after } = migrate(fixture);
  const changed = { ...after };
  mutate?.(changed, plan);
  return verifyLayoutMigration({ before: new MemoryBookStore(fixture.files), after: new MemoryBookStore(changed), plan });
}
const codes = (result) => [...new Set(result.problems.map((problem) => problem.code))].sort();

test("verifier: a faithful migration is ok, for the book, the saga and the unknown-files tree", async () => {
  for (const fixture of [templateTree(), sagaTree(), unknownFilesTree()]) {
    const result = await verified(fixture);
    assert.deepEqual(result.problems, [], fixture.name);
    assert.ok(result.ok);
    assert.equal(result.digestBefore, result.digestAfter);
    assert.ok(result.moved > 0);
  }
  const result = await verified(templateTree());
  assert.deepEqual(result.edited, ["project.md", ".github/workflows/deploy-reader-pages.yml", "books/book_001/book.md", "reader/.env", "reader/scripts/book-config.mjs", "reader/src/lib/book-config.ts"].filter((path) => result.edited.includes(path)));
  assert.equal(result.stayed + result.moved, Object.keys(templateTree().files).length);
});

test("verifier: a dropped file", async () => {
  const result = await verified(templateTree(), (files) => delete files["books/book_001/chapters/001-first/001-opening.md"]);
  assert.ok(!result.ok);
  assert.deepEqual(codes(result).filter((code) => code === "file_missing"), ["file_missing"]);
  assert.ok(codes(result).includes("digest_mismatch"));
  assert.equal(result.problems.find((problem) => problem.code === "file_missing").path, "chapters/001-first/001-opening.md");
});

test("verifier: a changed byte in a moved file, and in a file that stayed", async () => {
  const moved = await verified(templateTree(), (files) => (files["books/book_001/characters/alessandro.md"] += " "));
  assert.deepEqual(moved.problems.map((problem) => problem.code).filter((code) => code === "moved_content_changed"), ["moved_content_changed"]);
  assert.ok(!moved.ok && codes(moved).includes("digest_mismatch"));
  const stayed = await verified(templateTree(), (files) => (files["README.md"] += "!"));
  assert.ok(codes(stayed).includes("content_changed") && !stayed.ok);
});

test("verifier: a moved-but-different blob (the right path with another file's content)", async () => {
  const result = await verified(templateTree(), (files) => (files["books/book_001/context.md"] = files["books/book_001/plot.md"]));
  assert.ok(!result.ok);
  assert.ok(codes(result).includes("moved_content_changed"));
});

test("verifier: a file left behind (not moved) and an unexplained extra file", async () => {
  const left = await verified(templateTree(), (files) => {
    files["chapters/001-first/chapter.md"] = files["books/book_001/chapters/001-first/chapter.md"];
    delete files["books/book_001/chapters/001-first/chapter.md"];
  });
  assert.ok(codes(left).includes("file_missing") && codes(left).includes("unexplained_path"));
  const extra = await verified(templateTree(), (files) => (files["stray.md"] = "x"));
  assert.deepEqual(codes(extra).filter((code) => code === "unexplained_path"), ["unexplained_path"]);
});

test("verifier: book.md may gain its uid and nothing else; the plan's edits are exact", async () => {
  const more = await verified(templateTree(), (files) => (files["books/book_001/book.md"] = files["books/book_001/book.md"].replace("Alessandro", "Alessandra")));
  assert.ok(codes(more).includes("book_changed_beyond_uid") && codes(more).includes("edit_differs_from_plan"));
  const reader = await verified(templateTree(), (files) => (files["reader/.env"] = "NARRARIUM_BOOK_ROOT=..\n"));
  assert.ok(codes(reader).includes("edit_differs_from_plan"));
});

test("verifier: project.md missing, broken, or not listing the entity", async () => {
  assert.ok(codes(await verified(templateTree(), (files) => delete files["project.md"])).includes("project_missing"));
  const broken = await verified(templateTree(), (files) => (files["project.md"] = "garbage"));
  assert.ok(codes(broken).includes("project_manifest_invalid"));
  const other = await verified(templateTree(), (files, plan) => {
    const manifest = readProjectManifest(files["project.md"]).manifest;
    files["project.md"] = serializeProjectManifest({ ...manifest, books: [{ ...manifest.books[0], uid: "bk-zzzzzzzzzzzz" }] });
  });
  assert.ok(codes(other).includes("project_entity_missing"));
});

test("verifier: a book that cannot be read before the migration is a coded problem, not a silent skip", async () => {
  const fixture = templateTree();
  const { plan, after } = migrate(fixture);
  const before = new MemoryBookStore(fixture.files);
  const original = before.list.bind(before);
  let calls = 0;
  before.list = async () => {
    calls += 1;
    if (calls > 1) throw new Error("the listing broke");
    return original();
  };
  const result = await verifyLayoutMigration({ before, after: new MemoryBookStore(after), plan });
  assert.ok(!result.ok);
  assert.deepEqual(result.problems.filter((problem) => problem.code === "snapshot_unreadable").map((problem) => problem.message.startsWith("the book before the migration cannot be read: the listing broke")), [true]);
});

test("verifier: a book that cannot be read after the migration is also reported", async () => {
  const fixture = templateTree();
  const { plan, after } = migrate(fixture);
  const broken = new MemoryBookStore(after);
  const original = broken.list.bind(broken);
  let calls = 0;
  broken.list = async () => {
    calls += 1;
    if (calls > 1) throw new Error("the listing broke");
    return original();
  };
  const result = await verifyLayoutMigration({ before: new MemoryBookStore(fixture.files), after: broken, plan });
  assert.ok(codes(result).includes("snapshot_unreadable"));
});

test("verifier: a plan that is not executable verifies nothing", async () => {
  const plan = planLayoutMigration(layoutPlanInputOf(caseCollisionTree()));
  const result = await verifyLayoutMigration({ before: new MemoryBookStore({}), after: new MemoryBookStore({}), plan });
  assert.deepEqual(codes(result), ["plan_not_executable"]);
});

test("audit: a book.md with `uid: \"\"` gets one uid, not two", () => {
  const raw = '---\ntitle: T\nuid: ""\nlanguage: en\n---\nBody\n';
  const out = withBookUid(raw, "bk-aaaaaaaaaaaa");
  assert.equal((out.match(/^uid:/gm) ?? []).length, 1, out);
  assert.match(out, /^uid: bk-aaaaaaaaaaaa$/m);
  assert.equal(withBookUid("---\ntitle: T\nuid: ''\n---\nB\n", "bk-aaaaaaaaaaaa").match(/^uid:/gm).length, 1);
});

test("audit: a top-level folder that differs from `books` or `sagas` only by case is refused", () => {
  for (const name of ["Books", "SAGAS"]) {
    const plan = planLayoutMigration({ paths: ["book.md", "chapters/001/chapter.md", `${name}/x.md`], read: (path) => (path === "book.md" ? "---\ntitle: T\n---\n" : null), now: new Date("2026-12-14T10:00:00Z"), newUid: () => "bk-aaaaaaaaaaaa" });
    assert.equal(plan.status, "refused", name);
  }
});
