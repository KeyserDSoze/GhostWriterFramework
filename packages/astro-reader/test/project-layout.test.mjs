import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import YAML from "yaml";
import { initializeProjectRepo } from "narrarium";
import { PAGES_WORKFLOW_PATH, buildPagesWorkflow, planPagesWorkflowUpgrade } from "../cli-dist/pages-workflow.js";
import { scaffoldReaderSite } from "../cli-dist/scaffold.js";
import { MARKERS, buildReaderSite } from "./helpers/reader-site.mjs";
import { createChapter, createParagraph } from "narrarium";

/**
 * Layout 2: the repository is a project and the book is `books/book_001`, one level below the repository root and two below the reader's own
 * folder (`reader/`). The reader reads any book folder; these tests pin the configuration the scaffolders write for it and a real build from it.
 */

const PROJECT_BOOK_ROOT = "../books/book_001";

test("a reader scaffolded for a project points at ../books/book_001, in its config, its .env and its README", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "narrarium-reader-project-"));
  try {
    const project = path.join(root, "repo");
    const { bookRootPath } = await initializeProjectRepo(project, { title: "Names", createSkills: false });
    const readerDir = path.join(project, "reader");
    const result = await scaffoldReaderSite(readerDir, { bookRoot: path.relative(readerDir, bookRootPath), packageName: "names-reader", coreDependency: "^0.1.0" });
    assert.equal(result.bookRoot, PROJECT_BOOK_ROOT);
    assert.equal(await readFile(path.join(readerDir, "scripts", "book-config.mjs"), "utf8"), `export const defaultBookRoot = "${PROJECT_BOOK_ROOT}";\n`);
    assert.equal(await readFile(path.join(readerDir, "src", "lib", "book-config.ts"), "utf8"), `export const defaultBookRoot = "${PROJECT_BOOK_ROOT}";\n`);
    assert.match(await readFile(path.join(readerDir, ".env"), "utf8"), /^NARRARIUM_BOOK_ROOT=\.\.\/books\/book_001$/m);
    assert.match(await readFile(path.join(readerDir, ".env.example"), "utf8"), /^NARRARIUM_BOOK_ROOT=\.\.\/books\/book_001$/m);
    assert.match(await readFile(path.join(readerDir, "README.md"), "utf8"), /NARRARIUM_BOOK_ROOT=\.\.\/books\/book_001/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an existing reader .env that points at the project root (no book.md there) is repointed at the book folder", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "narrarium-reader-project-env-"));
  try {
    const project = path.join(root, "repo");
    const { bookRootPath } = await initializeProjectRepo(project, { title: "Names", createSkills: false });
    const readerDir = path.join(project, "reader");
    await mkdir(readerDir, { recursive: true });
    await writeFile(path.join(readerDir, ".env"), "NARRARIUM_BOOK_ROOT=..\nEPUBCHECK_CMD=epubcheck\n");
    await scaffoldReaderSite(readerDir, { bookRoot: path.relative(readerDir, bookRootPath), packageName: "names-reader", coreDependency: "^0.1.0" });
    const env = await readFile(path.join(readerDir, ".env"), "utf8");
    assert.match(env, /^NARRARIUM_BOOK_ROOT=\.\.\/books\/book_001$/m);
    assert.match(env, /^EPUBCHECK_CMD=epubcheck$/m, "the author's other lines are kept");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the Pages workflow of a project builds the reader with the book folder, and an upgrade keeps it", () => {
  const text = buildPagesWorkflow({ readerDir: "reader", bookRoot: PROJECT_BOOK_ROOT });
  const build = YAML.parse(text).jobs.build.steps.find((step) => step.name === "Build reader site");
  assert.equal(build.env.NARRARIUM_BOOK_ROOT, PROJECT_BOOK_ROOT);
  assert.equal(YAML.parse(text).jobs.build.steps.at(-1).with.path, "reader/dist");

  const plan = planPagesWorkflowUpgrade(text, { readerDir: "reader" });
  assert.equal(plan.status, "current");
  assert.equal(plan.settings.bookRoot, PROJECT_BOOK_ROOT);
  assert.equal(plan.path, PAGES_WORKFLOW_PATH);

  // a workflow of an older version of a project's reader keeps its book folder when it is brought up to date
  const older = text.replace(/\n {10}READER_PASSWORD_\d{3}: .*/g, "");
  const upgraded = planPagesWorkflowUpgrade(older, { readerDir: "reader" });
  assert.match(upgraded.text, /NARRARIUM_BOOK_ROOT: \.\.\/books\/book_001/);

  // layout 1 is unchanged: the default book folder is the one written before
  assert.match(buildPagesWorkflow({ readerDir: "reader" }), /NARRARIUM_BOOK_ROOT: \.\n/);
  assert.equal(planPagesWorkflowUpgrade(buildPagesWorkflow({ readerDir: "reader" }), { readerDir: "reader" }).settings.bookRoot, undefined);
  assert.throws(() => buildPagesWorkflow({ readerDir: "reader", bookRoot: "../books/book 001; rm -rf /" }), /not a relative folder/);
});

test("the reader builds a book that is not at the repository root: the book folder of a project", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "narrarium-reader-project-build-"));
  let build;
  try {
    const project = path.join(root, "repo");
    const { bookRootPath } = await initializeProjectRepo(project, { title: "The Glass Harbor", language: "en", createSkills: false });
    await createChapter(bookRootPath, { number: 1, title: MARKERS.chapterTitles[0] });
    await createParagraph(bookRootPath, { chapter: "001-lanterns-over-water", number: 1, title: MARKERS.sceneTitles[0], body: MARKERS.firstScene });
    build = await buildReaderSite({ bookRoot: bookRootPath, name: "project-book" });
    assert.equal(build.code, 0, build.output);
    const shell = await readFile(path.join(build.outDir, "index.html"), "utf8");
    assert.ok(shell.includes("The Glass Harbor"), "the title of the book is the shell's");
    const version = JSON.parse(await readFile(path.join(build.outDir, "version.json"), "utf8"));
    assert.ok((await readFile(path.join(build.outDir, version.bundle.path), "utf8")).includes("QUAYMARKER"), "the chapter of books/book_001 is in the bundle");
  } finally {
    if (build) await rm(build.outDir, { recursive: true, force: true });
    await rm(root, { recursive: true, force: true });
  }
});
