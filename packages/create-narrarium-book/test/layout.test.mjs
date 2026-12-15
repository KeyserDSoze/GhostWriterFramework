import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { addBookToProjectRepo, detectLayout, validateBook, validateProject } from "narrarium";

const cliPath = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const run = (args, cwd) => spawnSync(process.execPath, [cliPath, ...args], { encoding: "utf8", cwd });
const exists = (file) => access(file).then(() => true, () => false);
const COMMON = ["--title", "Names", "--language", "it", "--skip-install"];

test("a new repository is a project: project.md, books/book_001, the tooling once at the root and a reader pointing at the book folder", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "create-narrarium-layout2-"));
  try {
    const result = run(["repo", ...COMMON, "--sample"], cwd);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const root = path.join(cwd, "repo");
    const layout = await detectLayout(root);
    assert.equal(layout.schema, 2);
    assert.equal(layout.manifest.books[0].folder, "book_001");

    assert.equal(await exists(path.join(root, "book.md")), false, "no book at the repository root");
    for (const file of ["project.md", "README.md", "package.json", "opencode.jsonc", "books/book_001/manuscript.yaml", ".github/workflows/deploy-reader-pages.yml", ".github/copilot-instructions.md", "scripts/run-manuscript.mjs", "scripts/sync-script-ledger.mjs", "books/book_001/book.md", "books/book_001/chapters/001-the-arrival/chapter.md", "reader/.env"]) {
      assert.ok(await exists(path.join(root, file)), `${file} exists`);
    }
    assert.equal(await exists(path.join(root, "books/book_001/.github")), false, "the tooling is not repeated in the book folder");
    assert.equal(await exists(path.join(root, "books/book_001/opencode.jsonc")), false);
    assert.equal(await exists(path.join(root, "manuscript.yaml")), false, "the manuscript config is the book's, not the repository's");

    assert.match(await readFile(path.join(root, "reader/.env"), "utf8"), /^NARRARIUM_BOOK_ROOT=\.\.\/books\/book_001$/m);
    assert.equal(await readFile(path.join(root, "reader/scripts/book-config.mjs"), "utf8"), 'export const defaultBookRoot = "../books/book_001";\n');
    const workflow = await readFile(path.join(root, ".github/workflows/deploy-reader-pages.yml"), "utf8");
    assert.match(workflow, /NARRARIUM_BOOK_ROOT: \.\.\/books\/book_001/);
    assert.match(workflow, /path: reader\/dist/);
    const ledger = await readFile(path.join(root, "scripts/sync-script-ledger.mjs"), "utf8");
    assert.match(ledger, /path\.resolve\(rootArg \?\? "books\/book_001"\)/);
    assert.equal(spawnSync(process.execPath, ["--check", path.join(root, "scripts/sync-script-ledger.mjs")]).status, 0);
    assert.equal(spawnSync(process.execPath, ["--check", path.join(root, "scripts/run-manuscript.mjs")]).status, 0);

    assert.equal((await validateProject(root)).valid, true);
    assert.equal((await validateBook(path.join(root, "books/book_001"))).valid, true);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("--layout is refused: layout 1 does not exist any more and nothing is written", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "create-narrarium-layout-bad-"));
  try {
    for (const value of ["1", "2"]) {
      const result = run(["repo", ...COMMON, "--layout", value], cwd);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /--layout was removed/);
      assert.equal(await exists(path.join(cwd, "repo")), false);
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("with no reader the project still has the tooling once at the root and no book at the root", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "create-narrarium-layout-noreader-"));
  try {
    const result = run(["repo", ...COMMON, "--no-reader"], cwd);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const root = path.join(cwd, "repo");
    assert.equal((await detectLayout(root)).schema, 2);
    assert.equal(await exists(path.join(root, "book.md")), false);
    assert.ok(await exists(path.join(root, "books/book_001/chapters")));
    assert.ok(await exists(path.join(root, ".github/copilot-instructions.md")));
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("--upgrade of a project upgrades the tooling at the root and the book in its folder, and keeps the reader on the book", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "create-narrarium-layout2-upgrade-"));
  try {
    assert.equal(run(["repo", ...COMMON], cwd).status, 0);
    const root = path.join(cwd, "repo");
    await writeFile(path.join(root, ".opencode/commands/resume-book.md"), "old");
    const result = run(["--upgrade", "repo", "--with-reader", "--skip-install"], cwd);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /project upgraded/);
    assert.notEqual(await readFile(path.join(root, ".opencode/commands/resume-book.md"), "utf8"), "old");
    assert.equal(await exists(path.join(root, "books/book_001/.opencode")), false);
    assert.equal(await exists(path.join(root, "book.md")), false);
    assert.match(await readFile(path.join(root, "reader/.env"), "utf8"), /^NARRARIUM_BOOK_ROOT=\.\.\/books\/book_001$/m);
    assert.match(await readFile(path.join(root, ".github/workflows/deploy-reader-pages.yml"), "utf8"), /NARRARIUM_BOOK_ROOT: \.\.\/books\/book_001/);
    assert.match(await readFile(path.join(root, "scripts/sync-script-ledger.mjs"), "utf8"), /"books\/book_001"/);
    assert.equal((await validateProject(root)).valid, true);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("--upgrade of a project whose reader shows its second book keeps the reader on that book", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "create-narrarium-layout2-upgrade-second-"));
  try {
    assert.equal(run(["repo", ...COMMON], cwd).status, 0);
    const root = path.join(cwd, "repo");
    await addBookToProjectRepo(root, { title: "Second" });
    for (const file of ["reader/scripts/book-config.mjs", "reader/src/lib/book-config.ts"]) {
      const target = path.join(root, file);
      await writeFile(target, (await readFile(target, "utf8")).replace("book_001", "book_002"));
    }
    const result = run(["--upgrade", "repo", "--with-reader", "--skip-install"], cwd);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(await readFile(path.join(root, "reader/scripts/book-config.mjs"), "utf8"), 'export const defaultBookRoot = "../books/book_002";\n');
    assert.equal(await readFile(path.join(root, "reader/src/lib/book-config.ts"), "utf8"), 'export const defaultBookRoot = "../books/book_002";\n');
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("--upgrade of a project adds the conversations glob to the watcher of opencode.jsonc without touching the author's other changes, and says when it cannot", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "create-narrarium-layout2-watcher-"));
  try {
    assert.equal(run(["repo", ...COMMON, "--no-reader"], cwd).status, 0);
    const root = path.join(cwd, "repo");
    const mine = '{\n  // mine\n  "model": "my/model",\n  "instructions": [".github/copilot-instructions.md"],\n  "watcher": { "ignore": ["node_modules/**"] }\n}\n';
    await writeFile(path.join(root, "opencode.jsonc"), mine, "utf8");
    const result = run(["--upgrade", "repo", "--no-reader", "--skip-install"], cwd);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(await readFile(path.join(root, "opencode.jsonc"), "utf8"), mine.replace('"node_modules/**"]', '"node_modules/**", "**/conversations/**"]'));
    assert.match(result.stdout, /Updated managed files:.*opencode\.jsonc/);

    const broken = '{ "watcher": { "ignore": [ }\n';
    await writeFile(path.join(root, "opencode.jsonc"), broken, "utf8");
    const second = run(["--upgrade", "repo", "--no-reader", "--skip-install"], cwd);
    assert.equal(second.status, 0, second.stderr || second.stdout);
    assert.equal(await readFile(path.join(root, "opencode.jsonc"), "utf8"), broken);
    assert.match(second.stdout, /opencode\.jsonc was not changed/);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("--upgrade of a repository that has a book at its root and no project.md is refused and writes nothing", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "create-narrarium-legacy-upgrade-"));
  try {
    const root = path.join(cwd, "old");
    await mkdir(root, { recursive: true });
    await writeFile(path.join(root, "book.md"), "---\ntype: book\nid: book\ntitle: Old\n---\n");
    const result = run(["--upgrade", "old", "--skip-install"], cwd);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr + result.stdout, /book at its root: it was never migrated to a project/);
    assert.equal(await exists(path.join(root, ".github")), false);
    assert.equal(await exists(path.join(root, "project.md")), false);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
