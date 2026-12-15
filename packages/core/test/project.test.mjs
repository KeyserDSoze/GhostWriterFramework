import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { access, mkdtemp, readFile, readdir, rm, writeFile, mkdir } from "node:fs/promises";
import {
  BookFolderError,
  addBookToProjectRepo,
  allocateProjectFolder,
  createChapter,
  detectLayout,
  doctorBook,
  doctorProject,
  initializeProjectTooling,
  initializeBookRepo,
  initializeProjectRepo,
  listProjectBooks,
  newProjectManifest,
  parseProjectManifest,
  resolveBookRoot,
  seedDefaultPersonas,
  serializeProjectManifest,
  upgradeProjectRepo,
  upgradeProjectTooling,
  validateBook,
  validateProject,
} from "../dist/index.js";

const exists = (file) => access(file).then(() => true, () => false);
const temp = () => mkdtemp(path.join(os.tmpdir(), "narrarium-project-"));

test("a project is written as project.md, books/book_001 and the tooling once at the root", async () => {
  const root = await temp();
  try {
    const result = await initializeProjectRepo(root, { title: "Names", language: "it" });
    assert.equal(result.folder, "book_001");
    assert.equal(result.bookRootPath, path.join(root, "books", "book_001"));
    for (const file of ["project.md", "opencode.jsonc", "books/book_001/manuscript.yaml", ".github/copilot-instructions.md", ".opencode/commands/resume-book.md", "scripts/run-manuscript.mjs", "books/book_001/book.md", "books/book_001/chapters", "books/book_001/conversations/README.md"]) {
      assert.ok(await exists(path.join(root, file)), `${file} exists`);
    }
    for (const file of ["book.md", "chapters", ".opencode", ".github", "opencode.jsonc", "manuscript.yaml"]) {
      assert.equal(await exists(path.join(root, file)), file === ".opencode" || file === ".github" || file === "opencode.jsonc", `${file} at the root (manuscript.yaml is the book's, in its folder)`);
    }
    for (const file of [".opencode", ".github", ".claude", ".vscode", "opencode.jsonc", "scripts/run-manuscript.mjs"]) {
      assert.equal(await exists(path.join(root, "books", "book_001", file)), false, `${file} is not repeated in the book folder`);
    }
    const layout = await detectLayout(root);
    assert.equal(layout.schema, 2);
    assert.equal(layout.manifest.title, "Names");
    assert.equal(layout.manifest.language, "it");
    assert.equal(layout.manifest.books.length, 1);
    const bookMd = await readFile(path.join(root, "books", "book_001", "book.md"), "utf8");
    assert.match(bookMd, new RegExp(`uid: ${layout.manifest.books[0].uid}`));
    assert.match(await readFile(path.join(root, "project.md"), "utf8"), /schema_version: 2/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("validateBook and doctorBook work on a book folder of a project, as on a repository of layout 1", async () => {
  const root = await temp();
  try {
    const { bookRootPath } = await initializeProjectRepo(root, { title: "Names" });
    await createChapter(bookRootPath, { number: 1, title: "Opening" });
    const validation = await validateBook(bookRootPath);
    assert.equal(validation.valid, true, JSON.stringify(validation.errors));
    const doctor = await doctorBook(bookRootPath);
    assert.equal(doctor.errors, 0, JSON.stringify(doctor.issues.filter((issue) => issue.severity === "error")));
    assert.ok(await exists(path.join(bookRootPath, "chapters", "001-opening", "chapter.md")));
    assert.equal(await exists(path.join(root, "chapters")), false);

    const project = await validateProject(root);
    assert.equal(project.valid, true, JSON.stringify(project.errors));
    assert.equal(project.books.length, 1);
    assert.ok(project.checked >= validation.checked);
    assert.equal((await doctorProject(root)).errors, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("layout detection tells a project, a book, a saga, an empty folder and a manifest that cannot be used", async () => {
  const root = await temp();
  try {
    assert.deepEqual(await detectLayout(root), { schema: 1, kind: "empty" });
    await writeFile(path.join(root, "notes.txt"), "x");
    assert.deepEqual(await detectLayout(root), { schema: 1, kind: "unknown" });
    await initializeBookRepo(root, { title: "Plain" });
    assert.deepEqual(await detectLayout(root), { schema: 1, kind: "book" });
    await writeFile(path.join(root, "book.md"), "---\ntype: book\nid: book\ntitle: S\nkind: saga\n---\n");
    assert.deepEqual(await detectLayout(root), { schema: 1, kind: "saga" });

    await writeFile(path.join(root, "project.md"), "no frontmatter");
    const broken = await detectLayout(root);
    assert.equal(broken.schema, "unsupported");
    assert.equal(broken.reason, "unreadable");
    await writeFile(path.join(root, "project.md"), "---\ntype: project\nid: project:pj-abcdefghijkl\nuid: pj-abcdefghijkl\nschema_version: 3\ntitle: T\n---\n");
    const newer = await detectLayout(root);
    assert.equal(newer.schema, "unsupported");
    assert.equal(newer.reason, "newer_schema");
    await assert.rejects(resolveBookRoot(root), (error) => error instanceof BookFolderError && error.code === "unsupported");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("resolveBookRoot: layout 1 is its own book folder; a project's only book needs no choice; several books are an error that lists them", async () => {
  const flat = await temp();
  const root = await temp();
  try {
    await initializeBookRepo(flat, { title: "Plain" });
    const plain = await resolveBookRoot(flat);
    assert.equal(plain.rootPath, path.resolve(flat));
    assert.equal(plain.layout, 1);
    assert.equal(plain.root, "");
    await assert.rejects(resolveBookRoot(flat, { book: "book_001" }), (error) => error.code === "not_a_project");

    const first = await initializeProjectRepo(root, { title: "Names", bookTitle: "Alessandro" });
    const only = await resolveBookRoot(root);
    assert.equal(only.rootPath, first.bookRootPath);
    assert.equal(only.root, "books/book_001");
    assert.equal(only.title, "Alessandro");

    const second = await addBookToProjectRepo(root, { title: "Marta" });
    assert.equal(second.folder, "book_002");
    assert.match(await readFile(path.join(second.bookRootPath, "book.md"), "utf8"), new RegExp(`uid: ${second.uid}`));
    await assert.rejects(resolveBookRoot(root), (error) => {
      assert.ok(error instanceof BookFolderError);
      assert.equal(error.code, "ambiguous");
      assert.match(error.message, /book_001/);
      assert.match(error.message, /book_002/);
      assert.match(error.message, /Marta/);
      assert.equal(error.books.length, 2);
      return true;
    });
    for (const book of ["book_002", "books/book_002", second.uid]) {
      assert.equal((await resolveBookRoot(root, { book })).rootPath, second.bookRootPath, book);
    }
    await assert.rejects(resolveBookRoot(root, { book: "book_009" }), (error) => error.code === "not_found" && /book_001/.test(error.message));
    assert.deepEqual((await listProjectBooks(root)).map((book) => book.folder), ["book_001", "book_002"]);
    assert.deepEqual(await listProjectBooks(flat), []);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(flat, { recursive: true, force: true });
  }
});

test("validateProject and doctorProject report a manifest that does not agree with the tree", async () => {
  const root = await temp();
  try {
    await initializeProjectRepo(root, { title: "Names", bookTitle: "Alessandro" });
    // a stale title cache is a warning of the doctor, not an error
    const raw = await readFile(path.join(root, "books/book_001/book.md"), "utf8");
    await writeFile(path.join(root, "books/book_001/book.md"), raw.replace("title: Alessandro", "title: Renamed"));
    let doctor = await doctorProject(root);
    assert.equal(doctor.errors, 0);
    assert.ok(doctor.issues.some((issue) => issue.code === "project_title_stale" && issue.severity === "warning"));
    await writeFile(path.join(root, "books/book_001/book.md"), raw);

    // a folder with a book.md that the project does not list
    await initializeBookRepo(path.join(root, "books", "book_007"), { title: "Stray", scope: "book" });
    // a listed book whose folder is gone
    const layout = await detectLayout(root);
    const manifest = { ...layout.manifest, books: [...layout.manifest.books, { uid: "bk-aaaaaaaaaaaa", folder: "book_002", title: "Ghost", addedAt: "" }] };
    await writeFile(path.join(root, "project.md"), serializeProjectManifest(manifest));
    await mkdir(path.join(root, "canon"));
    const validation = await validateProject(root);
    assert.equal(validation.valid, false);
    const messages = validation.errors.map((error) => error.message).join("\n");
    assert.match(messages, /books\/book_002\/book\.md is not there/);
    assert.match(messages, /books\/book_007 has a book\.md but the project does not list it/);
    doctor = await doctorProject(root);
    assert.deepEqual(doctor.issues.filter((issue) => issue.severity === "error").map((issue) => issue.code).sort(), ["project_folder_missing", "project_folder_unlisted"]);
    assert.ok(doctor.issues.some((issue) => issue.code === "project_canon_reserved" && issue.severity === "warning"));

    const flat = await temp();
    try {
      assert.equal((await validateProject(flat)).valid, false);
    } finally {
      await rm(flat, { recursive: true, force: true });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the manifest round-trips, keeps unknown keys, never reuses a folder and refuses a newer schema", () => {
  const manifest = newProjectManifest({ title: "  Names ", language: "it", description: "Notes" });
  manifest.books.push({ uid: "bk-111111111111", folder: "book_001", title: "A", addedAt: "2026-12-14T10:00:00.000Z" });
  manifest.removed.push({ kind: "book", uid: "bk-222222222222", folder: "book_002", title: "B", removedAt: "2026-12-15T10:00:00.000Z", reason: "dropped" });
  manifest.extra = { custom: { keep: true } };
  const text = serializeProjectManifest(manifest);
  const parsed = parseProjectManifest(text);
  assert.deepEqual(parsed.problems, []);
  assert.equal(parsed.manifest.title, "Names");
  assert.equal(parsed.manifest.description, "Notes");
  assert.deepEqual(parsed.manifest.extra, { custom: { keep: true } });
  assert.equal(serializeProjectManifest(parsed.manifest), text);
  assert.equal(allocateProjectFolder(parsed.manifest, "book", ["book_004"]), "book_005");
  assert.equal(allocateProjectFolder(parsed.manifest, "saga"), "saga_001");
  assert.equal(allocateProjectFolder({ books: [], sagas: [], removed: [] }, "book"), "book_001");

  const bad = parseProjectManifest(text.replace("schema_version: 2", "schema_version: 9"));
  assert.equal(bad.manifest, null);
  assert.equal(bad.newerSchema, 9);
  assert.equal(parseProjectManifest(text.replace("folder: book_001", "folder: books_1")).manifest, null);
  assert.throws(() => serializeProjectManifest({ ...manifest, schemaVersion: 9 }));
});

test("upgradeProjectRepo refreshes the tooling at the root and the books, and never puts the tooling inside a book folder", async () => {
  const root = await temp();
  try {
    const { bookRootPath } = await initializeProjectRepo(root, { title: "Names" });
    await writeFile(path.join(root, ".opencode/commands/resume-book.md"), "old");
    await rm(path.join(bookRootPath, "personas"), { recursive: true, force: true });
    const result = await upgradeProjectRepo(root);
    assert.ok(result.updated.includes(".opencode/commands/resume-book.md"));
    assert.notEqual(await readFile(path.join(root, ".opencode/commands/resume-book.md"), "utf8"), "old");
    assert.equal(await exists(path.join(bookRootPath, ".opencode")), false);
    assert.equal(await exists(path.join(bookRootPath, "opencode.jsonc")), false);
    assert.ok(result.created.length > 0, "the personas of the book are seeded again");
    assert.ok((await readdir(path.join(bookRootPath, "personas"))).length > 0);
    assert.equal((await validateProject(root)).valid, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the manuscript runner of a project builds the chosen book from the project root, and refuses an ambiguous choice", { skip: process.platform === "win32" }, async () => {
  const { spawnSync } = await import("node:child_process");
  const { chmod } = await import("node:fs/promises");
  const root = await temp();
  const bin = await temp();
  try {
    await initializeProjectRepo(root, { title: "Names" });
    await writeFile(path.join(bin, "python3"), '#!/bin/sh\n[ "$1" = "--version" ] && exit 0\necho "ARGS: $@"\n');
    await chmod(path.join(bin, "python3"), 0o755);
    const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
    const runner = path.join(root, "scripts", "run-manuscript.mjs");
    const only = spawnSync(process.execPath, [runner, "--full-only"], { cwd: root, env, encoding: "utf8" });
    assert.equal(only.status, 0, only.stderr);
    assert.match(only.stdout, /--book-root books\/book_001 --config books\/book_001\/manuscript\.yaml --full-only/);

    await addBookToProjectRepo(root, { title: "Marta" });
    assert.ok(await exists(path.join(root, "books/book_002/manuscript.yaml")), "a book added later has its own manuscript.yaml");
    const ambiguous = spawnSync(process.execPath, [runner], { cwd: root, env, encoding: "utf8" });
    assert.notEqual(ambiguous.status, 0);
    assert.match(ambiguous.stderr, /several books/);
    const chosen = spawnSync(process.execPath, [runner, "--book", "books/book_002", "--sample-only"], { cwd: root, env, encoding: "utf8" });
    assert.equal(chosen.status, 0, chosen.stderr);
    assert.match(chosen.stdout, /--book-root books\/book_002 --config books\/book_002\/manuscript\.yaml --sample-only/);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(bin, { recursive: true, force: true });
  }
});

test("the conversation export of a project writes into the book folder; the plugin of a book repository is unchanged", async () => {
  const root = await temp();
  const bookRoot = await temp();
  try {
    await initializeProjectRepo(root, { title: "Names", language: "it" });
    const plugin = path.join(root, ".opencode", "plugins", "conversation-export.js");
    assert.match(await readFile(plugin, "utf8"), /resolveConversationsRoot/);
    const uid = (await detectLayout(root)).manifest.books[0].uid;
    const run = async (env) => {
      const previous = process.env.NARRARIUM_BOOK;
      if (env === undefined) delete process.env.NARRARIUM_BOOK;
      else process.env.NARRARIUM_BOOK = env;
      try {
        const client = { session: { get: async () => ({ data: { title: "T", createdAt: 1 } }), messages: async () => ({ data: [{ info: { id: "m", role: "user" }, parts: [{ type: "text", text: "hi" }] }] }) } };
        const { ConversationExportPlugin } = await import(`${plugin}?${Math.random()}`);
        const hooks = await ConversationExportPlugin({ client, worktree: root, directory: root });
        await hooks.event({ event: { type: "session.idle", properties: { sessionID: "ses_1" }, sessionID: "ses_1" } });
        await new Promise((resolve) => setTimeout(resolve, 700));
      } finally {
        if (previous === undefined) delete process.env.NARRARIUM_BOOK;
        else process.env.NARRARIUM_BOOK = previous;
      }
    };
    await run(undefined);
    assert.ok(await exists(path.join(root, "books", "book_001", "conversations", "RESUME.md")));
    assert.equal(await exists(path.join(root, "conversations", "RESUME.md")), false);
    await rm(path.join(root, "books", "book_001", "conversations", "RESUME.md"));
    await run(uid);
    assert.ok(await exists(path.join(root, "books", "book_001", "conversations", "RESUME.md")));

    await initializeBookRepo(bookRoot, { title: "Solo", language: "en" });
    const bookPlugin = await readFile(path.join(bookRoot, ".opencode", "plugins", "conversation-export.js"), "utf8");
    assert.doesNotMatch(bookPlugin, /resolveConversationsRoot/);
    assert.match(bookPlugin, /path\.join\(root, "conversations"\)/);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(bookRoot, { recursive: true, force: true });
  }
});

test("upgrading a project's tooling never re-creates a manuscript.yaml at the root", async () => {
  const root = await temp();
  try {
    await initializeProjectRepo(root, { title: "Names" });
    assert.equal(await exists(path.join(root, "manuscript.yaml")), false);
    const { upgradeProjectTooling } = await import("../dist/index.js");
    await upgradeProjectTooling(root, {});
    assert.equal(await exists(path.join(root, "manuscript.yaml")), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the agent texts written for a project say that the paths are inside a book folder and how to pass bookFolder; layout 1 keeps its texts", async () => {
  const root = await temp();
  const flat = await temp();
  try {
    await initializeProjectRepo(root, { title: "Names" });
    await initializeBookRepo(flat, { title: "Plain" });
    for (const file of [".github/copilot-instructions.md", ".opencode/skills/narrarium-book/SKILL.md", ".claude/skills/narrarium-book/SKILL.md"]) {
      const text = await readFile(path.join(root, file), "utf8");
      assert.match(text, /## Project layout/, file);
      assert.match(text, /relative to ONE book folder/, file);
      assert.match(text, /bookFolder/, file);
      assert.ok(text.indexOf("## Project layout") < text.indexOf("## Folder model"), `${file}: the project guide comes before the folder model`);
      assert.doesNotMatch(await readFile(path.join(flat, file), "utf8"), /Project layout/, `${file} of layout 1`);
    }
    const resume = await readFile(path.join(root, ".opencode/commands/resume-book.md"), "utf8");
    assert.match(resume, /project\.md/);
    assert.match(resume, /bookFolder/);
    assert.doesNotMatch(await readFile(path.join(flat, ".opencode/commands/resume-book.md"), "utf8"), /bookFolder/);
    assert.match(await readFile(path.join(root, "opencode.jsonc"), "utf8"), /"\*\*\/conversations\/\*\*"/, "the watcher ignores every file of the conversations of every book");
    assert.match(await readFile(path.join(flat, "opencode.jsonc"), "utf8"), /"conversations\/sessions\/\*\*"/);

    // an upgrade refreshes them
    await writeFile(path.join(root, ".github/copilot-instructions.md"), "old");
    await upgradeProjectRepo(root);
    assert.match(await readFile(path.join(root, ".github/copilot-instructions.md"), "utf8"), /## Project layout/);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(flat, { recursive: true, force: true });
  }
});

test("the conversation-export plugin keeps the letters of the text it summarizes (its whitespace regex was written without the backslash)", async () => {
  const root = await temp();
  try {
    await initializeProjectRepo(root, { title: "Names" });
    const plugin = await readFile(path.join(root, ".opencode/plugins/conversation-export.js"), "utf8");
    assert.match(plugin, /\.replace\(\/\\s\+\/g, " "\)/);
    const body = plugin.match(/function summarizeText\(value, maxLength\) \{[\s\S]*?\n\}/)[0];
    const summarize = new Function(`${body}; return summarizeText;`)();
    assert.equal(summarize("No  assistant\nresponse   so far", 100), "No assistant response so far");
    assert.match(plugin, /These paths are inside the book folder/, "the continuation says where its relative paths are");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("upgradeProjectRepo reports what it created as paths inside the project, and keeps the book's own files and the root without a manuscript.yaml", async () => {
  const root = await temp();
  try {
    const { bookRootPath } = await initializeProjectRepo(root, { title: "Names" });
    await seedDefaultPersonas(bookRootPath, "en");
    const personas = path.join(root, "books", "book_001", "personas");
    const [first] = await readdir(personas);
    await rm(path.join(personas, first), { force: true });
    const bookPath = path.join(root, "books", "book_001", "book.md");
    const before = await readFile(bookPath, "utf8");
    const notes = path.join(root, "books", "book_001", "notes.md");
    await writeFile(notes, "# My notes\n\nKeep me.\n");
    const result = await upgradeProjectRepo(root);
    assert.deepEqual(result.created, [`books/book_001/personas/${first}`]);
    assert.equal(await readFile(bookPath, "utf8"), before);
    assert.equal(await readFile(notes, "utf8"), "# My notes\n\nKeep me.\n");
    assert.equal(await exists(path.join(root, "manuscript.yaml")), false);
    assert.equal(await exists(path.join(root, "book.md")), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a project is never written into a repository that is a book at its root (it would leave two layouts side by side)", async () => {
  const root = await temp();
  try {
    await initializeBookRepo(root, { title: "Plain" });
    await assert.rejects(() => initializeProjectRepo(root, { title: "Names" }), /older layout/);
    assert.equal(await exists(path.join(root, "project.md")), false);
    assert.equal(await exists(path.join(root, "books")), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

/** Runs the conversation-export plugin of a project once, as OpenCode would: resolves with what the event hook did, or rejects with its error. */
async function exportOnce(root, env) {
  const plugin = path.join(root, ".opencode", "plugins", "conversation-export.js");
  const previous = process.env.NARRARIUM_BOOK;
  if (env === undefined) delete process.env.NARRARIUM_BOOK;
  else process.env.NARRARIUM_BOOK = env;
  try {
    const client = { session: { get: async () => ({ data: { title: "T", createdAt: 1 } }), messages: async () => ({ data: [{ info: { id: "m", role: "user" }, parts: [{ type: "text", text: "hi" }] }] }) } };
    const { ConversationExportPlugin } = await import(`${plugin}?${Math.random()}`);
    const hooks = await ConversationExportPlugin({ client, worktree: root, directory: root });
    await hooks.event({ event: { type: "session.idle", properties: { sessionID: "ses_1" }, sessionID: "ses_1" } });
    await new Promise((resolve) => setTimeout(resolve, 700));
  } finally {
    if (previous === undefined) delete process.env.NARRARIUM_BOOK;
    else process.env.NARRARIUM_BOOK = previous;
  }
}

test("the conversation export of a project with several books needs NARRARIUM_BOOK: without it, or with one that names no book, it writes nothing at the root and says what to set", async () => {
  const root = await temp();
  try {
    await initializeProjectRepo(root, { title: "Names", language: "it" });
    await addBookToProjectRepo(root, { title: "Marta" });
    for (const wanted of [undefined, "book_099"]) {
      await assert.rejects(exportOnce(root, wanted), /NARRARIUM_BOOK/, String(wanted));
      assert.equal(await exists(path.join(root, "conversations")), false, "nothing is written at the root of the project");
      for (const folder of ["book_001", "book_002"]) assert.equal(await exists(path.join(root, "books", folder, "conversations", "RESUME.md")), false);
    }
    await exportOnce(root, "book_002");
    assert.ok(await exists(path.join(root, "books", "book_002", "conversations", "RESUME.md")));
    assert.equal(await exists(path.join(root, "conversations")), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the conversation export of a project with no book yet (a saga only) writes nothing at the root and says so", async () => {
  const root = await temp();
  try {
    await initializeProjectTooling(root, {});
    await writeFile(path.join(root, "project.md"), serializeProjectManifest(newProjectManifest({ title: "Names", language: "en" })), "utf8");
    await assert.rejects(exportOnce(root, undefined), /NARRARIUM_BOOK/);
    assert.equal(await exists(path.join(root, "conversations")), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const GLOB = "**/conversations/**";
const opencodeOf = (root) => path.join(root, "opencode.jsonc");

test("a new project ignores every file of its conversations in the watcher of opencode.jsonc", async () => {
  const root = await temp();
  try {
    await initializeProjectRepo(root, { title: "Names" });
    const config = JSON.parse((await readFile(opencodeOf(root), "utf8")).replace(/^\s*\/\/.*$/gm, ""));
    assert.ok(config.watcher.ignore.includes(GLOB), JSON.stringify(config.watcher));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("upgrading a project adds the conversations glob to the watcher of opencode.jsonc and keeps everything else the author wrote, comments included", async () => {
  const root = await temp();
  try {
    await initializeProjectRepo(root, { title: "Names" });
    const mine = `{
  // my own notes: keep me
  "$schema": "https://opencode.ai/config.json",
  "instructions": [".github/copilot-instructions.md", "docs/my-rules.md"], /* trailing */
  "model": "my/model",
  "watcher": {
    "ignore": ["node_modules/**", "**/conversations/sessions/**"]
  },
  "mcp": { "narrarium": { "type": "local", "command": ["npx", "narrarium-mcp-server"], "enabled": true, "environment": { "OPENCODE_ENABLE_EXA": "1" } } }
}
`;
    await writeFile(opencodeOf(root), mine, "utf8");
    const first = await upgradeProjectTooling(root, {});
    assert.ok(first.updated.includes("opencode.jsonc"));
    const after = await readFile(opencodeOf(root), "utf8");
    assert.equal(after, mine.replace('"**/conversations/sessions/**"]', `"**/conversations/sessions/**", "${GLOB}"]`), "only the glob is added");
    const second = await upgradeProjectTooling(root, {});
    assert.equal(second.updated.includes("opencode.jsonc"), false, "idempotent");
    assert.equal(await readFile(opencodeOf(root), "utf8"), after);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("upgrading adds the watcher to an opencode.jsonc that has none, and the glob to an empty ignore list", async () => {
  const root = await temp();
  try {
    await initializeProjectRepo(root, { title: "Names" });
    await writeFile(opencodeOf(root), '{\n  "model": "my/model",\n  "instructions": [".github/copilot-instructions.md"]\n}\n', "utf8");
    await upgradeProjectTooling(root, {});
    let parsed = JSON.parse(await readFile(opencodeOf(root), "utf8"));
    assert.equal(parsed.model, "my/model");
    assert.deepEqual(parsed.watcher.ignore, [GLOB]);
    await writeFile(opencodeOf(root), '{ "instructions": [".github/copilot-instructions.md"], "watcher": { "ignore": [] } }\n', "utf8");
    await upgradeProjectTooling(root, {});
    parsed = JSON.parse(await readFile(opencodeOf(root), "utf8"));
    assert.deepEqual(parsed.watcher.ignore, [GLOB]);
    await writeFile(opencodeOf(root), '{ "instructions": [".github/copilot-instructions.md"], "watcher": { "other": 1 } }\n', "utf8");
    await upgradeProjectTooling(root, {});
    parsed = JSON.parse(await readFile(opencodeOf(root), "utf8"));
    assert.deepEqual(parsed.watcher, { other: 1, ignore: [GLOB] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an opencode.jsonc that cannot be read is left exactly as it is, and the upgrade says so", async () => {
  const root = await temp();
  try {
    await initializeProjectRepo(root, { title: "Names" });
    const broken = '{ "instructions": [".github/copilot-instructions.md"], "watcher": { "ignore": [ }\n';
    await writeFile(opencodeOf(root), broken, "utf8");
    const result = await upgradeProjectTooling(root, {});
    assert.equal(await readFile(opencodeOf(root), "utf8"), broken);
    assert.equal(result.updated.includes("opencode.jsonc"), false);
    assert.ok(result.skipped.some((note) => /opencode\.jsonc/.test(note) && /conversations/.test(note)), JSON.stringify(result.skipped));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
