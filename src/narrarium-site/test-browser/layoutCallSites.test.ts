import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every call of the repository functions that name a file of a book must say where the book is: `inBook(book, path)` (the repository path of a book path).
 * A call that does not would write at the root of a repository that is a project. The functions take plain strings (their callers and tests are plain), so the
 * brand cannot force it: this scan does.
 */
const SRC = join(import.meta.dirname, "..", "src");

/** The index of the path argument of each function that takes (token, owner, repo, …) and one path. `mutate…` take a list of `{ path }`. */
const PATH_ARGUMENT: Record<string, number> = {
  loadFileContent: 3,
  loadBinaryFileContent: 3,
  optionalBinaryFileContent: 3,
  loadRemoteFileContentAtRef: 3,
  readFileWithSha: 4,
  updateFile: 4,
  createFile: 4,
  deleteFile: 4,
  createOrUpdateBinaryFile: 4,
  createOrUpdateTextFile: 4,
  createFileIfAbsent: 4,
  revertFileToRef: 4,
  mutateTextFilesAtomically: 4,
  // `loadWriterContext` takes the reader as a parameter (`readFile: typeof loadFileContent`), so the call is made under another name.
  readFile: 3,
};
const WRAPPERS = ["inBook(", "inRoot(", "inProject(", "inBookItems("];
/** Repository-level code (the functions themselves, the account's own repository) and the one place that maps before it calls. */
const EXEMPT = [/^github\/githubClient\.ts$/, /^account\//, /^repository\/safeRepositoryMutation\.ts$/];

function walk(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? walk(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

function argumentsOf(source: string, from: number): string[] {
  const args: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let current = "";
  for (let index = from; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      current += char;
      if (char === "\\") { current += source[index + 1]; index += 1; } else if (char === quote) quote = null;
    } else if (char === "\"" || char === "'" || char === "`") { quote = char; current += char; }
    else if ("([{".includes(char)) { depth += 1; current += char; }
    else if (")]}".includes(char)) {
      if (depth === 0) { args.push(current.trim()); return args; }
      depth -= 1;
      current += char;
    } else if (char === "," && depth === 0) { args.push(current.trim()); current = ""; }
    else current += char;
  }
  return args;
}

describe("the repository call sites of the book", () => {
  it("name a file of a book only through its root", () => {
    const names = Object.keys(PATH_ARGUMENT).join("|");
    const call = new RegExp(`\\b(${names})\\(`, "g");
    const offenders: string[] = [];
    let scanned = 0;
    for (const file of walk(SRC)) {
      const name = relative(SRC, file).replaceAll("\\", "/");
      if (EXEMPT.some((pattern) => pattern.test(name))) continue;
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(call)) {
        if (/(function|import)\s*[^;(]*$/.test(source.slice(Math.max(0, match.index - 40), match.index))) continue;
        const args = argumentsOf(source, match.index + match[0].length);
        // A `readFile` that is not the reader of a repository (a file system, a Blob) has no owner and repository among its arguments.
        if (match[1] === "readFile" && !/\.owner$/.test(args[1] ?? "")) continue;
        const path = args[PATH_ARGUMENT[match[1]]] ?? "";
        scanned += 1;
        if (!WRAPPERS.some((wrapper) => path.startsWith(wrapper))) offenders.push(`${name}:${source.slice(0, match.index).split("\n").length} ${match[1]}(… ${path.slice(0, 60)})`);
      }
    }
    expect(scanned).toBeGreaterThan(100);
    expect(offenders).toEqual([]);
  });

  it("tell the structural rewrites where the book is", () => {
    const call = /\b(reorderChaptersInBook|reorderParagraphsInChapter|renameParagraphWithCompanions)\(/g;
    const offenders: string[] = [];
    let scanned = 0;
    for (const file of walk(SRC)) {
      const name = relative(SRC, file).replaceAll("\\", "/");
      if (EXEMPT.some((pattern) => pattern.test(name))) continue;
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(call)) {
        if (/(function|import)\s*[^;(]*$/.test(source.slice(Math.max(0, match.index - 40), match.index))) continue;
        scanned += 1;
        const text = argumentsOf(source, match.index + match[0].length).join(",");
        if (!/\broot\s*[:,]|root: book\.root/.test(text)) offenders.push(`${name}:${source.slice(0, match.index).split("\n").length} ${match[1]}`);
      }
    }
    expect(scanned).toBeGreaterThanOrEqual(5);
    expect(offenders).toEqual([]);
  });
});
