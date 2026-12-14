// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import template from "@/narrarium/bookTemplate.generated.json";
import { buildInitialBookFiles } from "@/narrarium/bookScaffold";
import { isSiteOwnedPath, packageNameForTitle, templateFilesMissingFrom, type BookTemplate } from "@/narrarium/bookTemplate";
import { planNewProject } from "@/project/projectModel";
import { isWorkflowPath, PAGES_WORKFLOW_PATH } from "@/github/bookRepository";

// GOLDEN PARITY: what the site writes into a new GitHub repository (a project of schema 2 with one book, `planNewProject`) is what the real scaffolder
// (`create-narrarium-book`) writes for the same title and language, file by file, except for the changes of the template (see `scripts/generate-book-template.mjs`)
// and the files the site owns (`project.md`, `README.md`, the book's `book.md`, ghostwriter and readers).
// The scaffolder is run here, into a temporary folder: if it changed, this fails and says how to regenerate the template.

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, "../../..");
const CLI = path.join(REPOSITORY_ROOT, "packages/create-narrarium-book/dist/index.js");
const bundle = template as unknown as BookTemplate;
const temp = mkdtempSync(path.join(tmpdir(), "narrarium-parity-"));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

function walk(directory: string, base = directory, out: string[] = []): string[] {
  for (const entry of readdirSync(directory)) {
    const full = path.join(directory, entry);
    if (statSync(full).isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out.sort();
}

/** The files the CLI writes, then the three changes the template makes, written here once more and independently. */
function cliFiles(name: string, title: string, language: string, author?: string): Map<string, string> {
  execFileSync(process.execPath, [CLI, name, "--title", title, "--language", language, ...(author ? ["--author", author] : []), "--no-install"], { cwd: temp, stdio: "pipe", env: { ...process.env, NODE_OPTIONS: "" } });
  const root = path.join(temp, name);
  const files = new Map(walk(root).map((file) => [file, readFileSync(path.join(root, file), "utf8")]));
  const core = JSON.parse(readFileSync(path.join(REPOSITORY_ROOT, "packages/core/package.json"), "utf8")) as { version: string };
  const reader = files.get("reader/package.json")!;
  files.set("reader/package.json", reader.replace(/"narrarium": "file:[^"]*"/, `"narrarium": "^${core.version}"`));
  const workflow = files.get(PAGES_WORKFLOW_PATH)!;
  files.set(PAGES_WORKFLOW_PATH, workflow.replace("          cache: npm\n          cache-dependency-path: reader/package-lock.json\n", ""));
  return files;
}

const BOOK = "books/book_001/";
/** The files the site writes itself in a project: its manifest and README, and the book's own identity, ghostwriter and readers. */
const siteOwned = (file: string) => file === "project.md" || file === "README.md" || (file.startsWith(BOOK) && isSiteOwnedPath(file.slice(BOOK.length)));
const NOW = new Date("2026-12-14T10:00:00.000Z");
const compose = (title: string, language: string, author?: string, files?: Array<{ path: string; content: string }>) =>
  planNewProject(bundle, { title, language, books: [{ title, author, startFiles: files }] }, NOW);

const cases = [
  { title: "The Glass Harbor", language: "en", author: "Ada Byron" },
  { title: "Il Giardino dell'Èra", language: "it", author: undefined },
  { title: "Le Jardin d'Été", language: "fr", author: undefined },
  { title: "日本の庭", language: "en", author: undefined },
];

describe("the files of a new repository equal what the scaffolder writes", () => {
  it.each(cases)("for «$title» in $language", ({ title, language, author }) => {
    const expected = cliFiles(`book-${cases.findIndex((entry) => entry.title === title)}`, title, language, author);
    const plan = compose(title, language, author);
    expect(plan.problems).toEqual([]);
    const composed = new Map(plan.files.map((file) => [file.path, file.content]));
    const site = new Map(buildInitialBookFiles({ title, language, author }).map((file) => [`${BOOK}${file.path}`, file.content]));

    // Every file the scaffolder writes that the site does not own is the same, byte for byte.
    const differing = [...expected].filter(([file, content]) => !siteOwned(file) && composed.get(file) !== content).map(([file]) => file);
    expect(differing).toEqual([]);
    // The files the site owns in the book are the site's.
    for (const [file, content] of composed) {
      if (file.startsWith(BOOK) && isSiteOwnedPath(file.slice(BOOK.length)) && file !== `${BOOK}README.md`) expect(content.replace(/^uid: .*\n/m, ""), file).toBe(site.get(file));
      else if (!siteOwned(file)) expect(expected.has(file) || site.has(file), `${file} is in neither`).toBe(true);
    }
    // Nothing the scaffolder writes is lost but what the site replaces with its own.
    expect([...expected.keys()].filter((file) => !composed.has(file) && !siteOwned(file))).toEqual([]);
    // Nothing is in the repository that the scaffolder does not write, but what the site owns.
    expect([...composed.keys()].filter((file) => !expected.has(file) && !siteOwned(file))).toEqual([]);
    // A project: the manifest of schema 2 with one book, the book's identity in its book.md, the tooling once at the root, the manuscript config in the book.
    expect(composed.get("project.md")).toMatch(/^schema_version: 2$/m);
    expect(composed.get(`${BOOK}book.md`)).toContain(`uid: ${plan.entities[0].uid}`);
    expect(composed.has("book.md") || composed.has("manuscript.yaml")).toBe(false);
    expect(composed.has(`${BOOK}manuscript.yaml`)).toBe(true);
    expect(composed.get("package.json")).toContain(`"name": "${packageNameForTitle(title)}"`);
    expect(composed.get("reader/package.json")).toContain(`"name": "${packageNameForTitle(title)}-reader"`);
    expect(composed.get(PAGES_WORKFLOW_PATH)).not.toMatch(/cache/);
    expect(composed.get("reader/.env")).toMatch(/^NARRARIUM_BOOK_ROOT=\.\.\/books\/book_001$/m);
  });

  it("owns only the project's manifest and README, and in the book the identity, the title and the language, the personas and the ghostwriter of the app", () => {
    const expected = cliFiles("book-owned", "Owned", "en");
    expect([...expected.keys()].filter(siteOwned)).toEqual(["README.md", `${BOOK}book.md`, `${BOOK}ghostwriters/default.md`, ...["casual-reader", "empathetic-reader", "genre-fan", "impatient-skimmer", "literary-critic"].map((name) => `${BOOK}personas/${name}.md`), "project.md"].sort());
    const siteOnly = buildInitialBookFiles({ title: "Owned", language: "en" }).map((file) => `${BOOK}${file.path}`).filter((file) => !expected.has(file) && file !== `${BOOK}README.md`);
    expect(siteOnly.filter((file) => !siteOwned(file))).toEqual([]);
  });

  it("carries every file of the template into the repository unless the site owns its path", () => {
    const composed = new Set(compose("Any", "en").files.map((file) => file.path));
    for (const file of Object.keys(bundle.files)) expect(composed.has(file) || siteOwned(file), file).toBe(true);
    expect(composed.size).toBeGreaterThan(130);
    expect([...composed].filter(isWorkflowPath).sort()).toEqual([PAGES_WORKFLOW_PATH, "reader/.github/workflows/deploy-pages.yml"].sort());
  });

  it("puts the outline of the chosen size over everything else in the book's folder, and sorts by path", () => {
    const files = compose("Any", "en", undefined, [{ path: "outline/_brief.md", content: "brief" }, { path: "plot.md", content: "mine" }]).files;
    expect(files.find((file) => file.path === `${BOOK}outline/_brief.md`)).toMatchObject({ content: "brief" });
    expect(files.find((file) => file.path === `${BOOK}plot.md`)).toMatchObject({ content: "mine" });
    const paths = files.map((file) => file.path);
    expect(paths).toEqual([...paths].sort());
  });

  it("adds to a project that lives on this device only the tooling it lacks, never replacing a file and never adding the template's own book", () => {
    const missing = templateFilesMissingFrom(bundle, ["project.md", "books/book_001/book.md", "books/book_001/context.md", "package.json"], "Any");
    const paths = missing.map((file) => file.path);
    expect(paths).not.toContain("package.json");
    expect(paths.some((path) => path.startsWith("books/"))).toBe(false);
    expect(paths).toContain("reader/package.json");
    expect(paths).toContain(PAGES_WORKFLOW_PATH);
  });
});
