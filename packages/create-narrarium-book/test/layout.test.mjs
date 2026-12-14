import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { detectLayout, validateBook, validateProject } from "narrarium";

const cliPath = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const run = (args, cwd) => spawnSync(process.execPath, [cliPath, ...args], { encoding: "utf8", cwd });
const exists = (file) => access(file).then(() => true, () => false);
const COMMON = ["--title", "Names", "--language", "it", "--skip-install"];

test("--layout 2 writes a project: project.md, books/book_001, the tooling once at the root and a reader pointing at the book folder", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "create-narrarium-layout2-"));
  try {
    const result = run(["repo", ...COMMON, "--layout", "2", "--sample"], cwd);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const root = path.join(cwd, "repo");
    const layout = await detectLayout(root);
    assert.equal(layout.schema, 2);
    assert.equal(layout.manifest.books[0].folder, "book_001");

    assert.equal(await exists(path.join(root, "book.md")), false, "no book at the repository root");
    for (const file of ["project.md", "README.md", "package.json", "opencode.jsonc", "manuscript.yaml", ".github/workflows/deploy-reader-pages.yml", ".github/copilot-instructions.md", "scripts/run-manuscript.mjs", "scripts/sync-script-ledger.mjs", "books/book_001/book.md", "books/book_001/chapters/001-the-arrival/chapter.md", "reader/.env"]) {
      assert.ok(await exists(path.join(root, file)), `${file} exists`);
    }
    assert.equal(await exists(path.join(root, "books/book_001/.github")), false, "the tooling is not repeated in the book folder");
    assert.equal(await exists(path.join(root, "books/book_001/opencode.jsonc")), false);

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

test("--layout 1 and no --layout write the same repository: the book at the root", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "create-narrarium-layout1-"));
  try {
    for (const [name, extra] of [["default", []], ["explicit", ["--layout", "1"]]]) {
      const result = run([name, ...COMMON, ...extra, "--no-reader"], cwd);
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const root = path.join(cwd, name);
      assert.deepEqual(await detectLayout(root), { schema: 1, kind: "book" });
      assert.equal(await exists(path.join(root, "project.md")), false);
      assert.equal(await exists(path.join(root, "books")), false);
      assert.ok(await exists(path.join(root, "chapters")));
      assert.ok(await exists(path.join(root, ".github/copilot-instructions.md")));
    }
    const generic = await readFile(path.join(cwd, "default/scripts/run-manuscript.mjs"), "utf8");
    assert.match(generic, /"--book-root", "\."/);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("--layout accepts 1 or 2 only", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "create-narrarium-layout-bad-"));
  try {
    const result = run(["repo", ...COMMON, "--layout", "3"], cwd);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /--layout must be 1/);
    assert.equal(await exists(path.join(cwd, "repo")), false);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("--upgrade of a project upgrades the tooling at the root and the book in its folder, and keeps the reader on the book", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "create-narrarium-layout2-upgrade-"));
  try {
    assert.equal(run(["repo", ...COMMON, "--layout", "2"], cwd).status, 0);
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
