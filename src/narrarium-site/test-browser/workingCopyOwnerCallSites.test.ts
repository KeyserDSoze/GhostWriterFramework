import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A working copy is recorded under the id of the entry that owns it (`workingCopyOwnerId(book)`: the `projectId` of a book of a project, its own `id` otherwise).
 * The functions below take that id; handing them `book.id` works for the owner of a project and for every book at the root of its repository, and fails for the
 * other books of the project (nothing found, or TARGET_MISMATCH). The call sites cannot be told by their types (both are strings), so this scan does.
 */
const SRC = join(import.meta.dirname, "..", "src");

/** `positional`: the id is the first argument; `object`: it is the `bookId` of the object that is the first argument. */
const FUNCTIONS: Record<string, "positional" | "object"> = {
  getExistingLocalBookStructure: "positional",
  latestCompleteLocalBookStructure: "positional",
  listLocalRepositoriesByBook: "positional",
  ensureLocalBookStructure: "object",
  recloneLocalWorkingCopy: "object",
  forceRecloneLocalWorkingCopy: "object",
  syncFullRepository: "object",
  restoreLocalFilesToBase: "object",
  removeLocalWorkingCopy: "object",
  lookupRepositoryMaintenanceTarget: "object",
  restoreRepositoryRecovery: "object",
  createBranchFromWorkingCopy: "object",
  publishLocalBranch: "object",
  autoSyncBranch: "object",
};
const EXEMPT = [/^repository\/repositoryService\.ts$/];

function walk(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? walk(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

function firstArgument(source: string, from: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let index = from; index < source.length; index += 1) {
    const char = source[index];
    if (quote) { if (char === "\\") index += 1; else if (char === quote) quote = null; continue; }
    if (char === "\"" || char === "'" || char === "`") quote = char;
    else if ("([{".includes(char)) depth += 1;
    else if (")]}".includes(char)) { if (depth === 0) return source.slice(from, index); depth -= 1; }
    else if (char === "," && depth === 0) return source.slice(from, index);
  }
  return source.slice(from);
}

describe("the call sites of the working copy of a book", () => {
  it("hand it the id of its owner, never the id of the entry", () => {
    const call = new RegExp(`\\b(${Object.keys(FUNCTIONS).join("|")})\\(`, "g");
    const offenders: string[] = [];
    let scanned = 0;
    for (const file of walk(SRC)) {
      const name = relative(SRC, file).replace(/\\/g, "/");
      if (EXEMPT.some((pattern) => pattern.test(name))) continue;
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(call)) {
        if (/(function|import)\s*[^;(]*$/.test(source.slice(Math.max(0, match.index - 40), match.index))) continue;
        const first = firstArgument(source, match.index + match[0].length);
        scanned += 1;
        const bad = FUNCTIONS[match[1]] === "positional" ? /^[\w.]+\.id$/.test(first.trim()) : /\bbookId:\s*[\w.]+\.id\b/.test(first);
        if (bad) offenders.push(`${name}:${source.slice(0, match.index).split("\n").length} ${match[1]}(${first.trim().slice(0, 70)})`);
      }
    }
    expect(scanned).toBeGreaterThan(15);
    expect(offenders).toEqual([]);
  });
});
