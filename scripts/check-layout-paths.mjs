// A ratchet against literal book paths. In a schema-2 repository (a project) the book lives under `books/book_001/`, so code that writes `"chapters/…"`, `"book.md"`,
// `` `outline/${n}` `` … against the repository root silently breaks there. The layout module (packages/engine/src/layout) and the site's locator are where such paths
// belong; anywhere else a literal book path is a candidate bug. This check counts, per file, the string literals that START with a name of the engine's classification
// table (packages/engine/src/layout/classify.ts: `BOOK_LEVEL_FILES` and `BOOK_LEVEL_FOLDERS`) in src/narrarium-site/src, packages/engine/src (outside layout/ and testing/) and
// packages/server/src, and compares them with the baseline of what is there today (scripts/layout-paths.baseline.json). It fails when a count INCREASES or a file that is not
// in the baseline has any (comments are not counted: they document a path, they do not write one); a count that goes down is welcome (`--update` lowers the baseline). Regex over text, no TypeScript: it runs in a second.
//   node scripts/check-layout-paths.mjs             check against the baseline (exit 1 on a new literal path)
//   node scripts/check-layout-paths.mjs --update    rewrite the baseline with the current counts
//   node scripts/check-layout-paths.mjs --list      print the current counts per file
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
export const BASELINE_PATH = "scripts/layout-paths.baseline.json";
export const CLASSIFY_PATH = "packages/engine/src/layout/classify.ts";

/** The scanned trees; a file is skipped when a `skip` pattern matches its path. */
export const SCOPES = [
  { prefix: "src/narrarium-site/src/", skip: [/\/i18n\//, /\/content\//] },
  { prefix: "packages/engine/src/", skip: [/^packages\/engine\/src\/layout\//, /^packages\/engine\/src\/testing\//] },
  { prefix: "packages/server/src/", skip: [] },
];
const SOURCE = /\.(?:ts|tsx|mts|js|mjs)$/;
const TEST = /(?:\.test\.|\.spec\.|\/__tests__\/|\/test-browser\/|\/testing\/|\.d\.ts$)/;

/** The names of the classification table, read from the engine's source (so that the check follows the table). */
export function classificationNames(source) {
  const read = (array) => {
    const match = new RegExp(`${array}\\s*:[^=]*=\\s*Object\\.freeze\\(\\[([\\s\\S]*?)\\]\\)`).exec(source);
    if (!match) throw new Error(`${array} was not found in ${CLASSIFY_PATH}: the check cannot read the classification table.`);
    return [...match[1].matchAll(/"([^"]+)"/g)].map((literal) => literal[1]);
  };
  const files = read("BOOK_LEVEL_FILES");
  const folders = read("BOOK_LEVEL_FOLDERS");
  if (!files.length || !folders.length) throw new Error(`The classification table of ${CLASSIFY_PATH} is empty.`);
  return { files: files.sort(), folders: folders.sort() };
}

const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The pattern of a literal that starts with a book path: a quote, then `folder/`, or a book-level file name that ends the literal (`"book.md"`). A bare folder name
 * (`"state"`, `"notes"`) is not a path and is not counted.
 */
export function pathPattern({ files, folders }) {
  const file = files.map(escape).join("|");
  const folder = folders.map(escape).join("|");
  return new RegExp(`(["'\`])(?:(?:${folder})/|(?:${file})\\1)`, "g");
}

/**
 * The code of a source file without its comments (they keep their line breaks): a comment that names `saga.md` or `outline/` in backticks is documentation, not a path
 * the code writes. Strings are walked so that a `//` inside one (a URL) is not taken for a comment; a quote closes at the end of its line, a template at its backtick.
 */
export function stripComments(text) {
  let out = "";
  let index = 0;
  let quote = null;
  while (index < text.length) {
    const char = text[index];
    const next = text[index + 1];
    if (quote === null) {
      if (char === "/" && next === "/") {
        while (index < text.length && text[index] !== "\n") index += 1;
        continue;
      }
      if (char === "/" && next === "*") {
        const end = text.indexOf("*/", index + 2);
        const stop = end < 0 ? text.length : end + 2;
        out += text.slice(index, stop).replace(/[^\n]/g, " ");
        index = stop;
        continue;
      }
      if (char === '"' || char === "'" || char === "`") quote = char;
    } else if (char === "\\") {
      out += char + (next ?? "");
      index += 2;
      continue;
    } else if (char === quote || (char === "\n" && quote !== "`")) {
      quote = null;
    }
    out += char;
    index += 1;
  }
  return out;
}

/** How many literals of `text` start with a book path. */
export function countOccurrences(text, pattern) {
  return [...text.matchAll(pattern)].length;
}

export function inScope(path) {
  if (!SOURCE.test(path) || TEST.test(path)) return false;
  const scope = SCOPES.find((entry) => path.startsWith(entry.prefix));
  return Boolean(scope) && !scope.skip.some((pattern) => pattern.test(path));
}

/** `{ path: count }` of the files with at least one occurrence. `read` returns the text of a path. */
export function scan(paths, read, pattern) {
  const counts = {};
  for (const path of [...paths].filter(inScope).sort()) {
    const count = countOccurrences(stripComments(read(path)), pattern);
    if (count > 0) counts[path] = count;
  }
  return counts;
}

/** The files that got more literals than the baseline allows, and the ones that got fewer. */
export function compare(baseline, current) {
  const increased = [];
  const decreased = [];
  for (const [path, count] of Object.entries(current)) {
    const allowed = baseline[path] ?? 0;
    if (count > allowed) increased.push({ path, allowed, count, isNew: !(path in baseline) });
  }
  for (const [path, allowed] of Object.entries(baseline)) {
    const count = current[path] ?? 0;
    if (count < allowed) decreased.push({ path, allowed, count });
  }
  return { increased, decreased };
}

export function trackedFiles() {
  const out = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "--", ...SCOPES.map((scope) => scope.prefix)], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return out.split("\n").filter(Boolean);
}

export function currentCounts() {
  const pattern = pathPattern(classificationNames(readFileSync(new URL(`../${CLASSIFY_PATH}`, import.meta.url), "utf8")));
  return scan(trackedFiles().filter((path) => existsSync(new URL(`../${path}`, import.meta.url))), (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), pattern);
}

export function serializeBaseline(counts) {
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  return `${JSON.stringify({ _about: "Literal book paths per file today (scripts/check-layout-paths.mjs): a ratchet, it may only go down. `node scripts/check-layout-paths.mjs --update` rewrites it.", total, files: counts }, null, 2)}\n`;
}

export function readBaseline() {
  return JSON.parse(readFileSync(new URL(`../${BASELINE_PATH}`, import.meta.url), "utf8")).files ?? {};
}

function main(args) {
  const counts = currentCounts();
  if (args.includes("--list")) {
    for (const [path, count] of Object.entries(counts)) console.log(`${String(count).padStart(4)}  ${path}`);
    console.log(`${Object.values(counts).reduce((a, b) => a + b, 0)} literal book paths in ${Object.keys(counts).length} files`);
    return 0;
  }
  if (args.includes("--update")) {
    writeFileSync(new URL(`../${BASELINE_PATH}`, import.meta.url), serializeBaseline(counts));
    console.log(`${BASELINE_PATH} rewritten: ${Object.values(counts).reduce((a, b) => a + b, 0)} literal book paths in ${Object.keys(counts).length} files.`);
    return 0;
  }
  const { increased, decreased } = compare(readBaseline(), counts);
  if (increased.length) {
    console.error("New literal book paths (a path of the book written against the repository root breaks in a layout-2 project):");
    for (const entry of increased) console.error(`  ${entry.path}: ${entry.count} (allowed ${entry.allowed})${entry.isNew ? " — a new file" : ""}`);
    console.error("Build the path through the layout (the book's root / the locator) instead of a literal. If the literal is a book-relative path that a rooted store resolves, run `node scripts/check-layout-paths.mjs --update` and say why in the commit.");
    return 1;
  }
  if (decreased.length) console.log(`${decreased.length} file(s) have fewer literal book paths than the baseline: run \`node scripts/check-layout-paths.mjs --update\` to lower the ratchet.`);
  console.log(`Layout paths ok: ${Object.values(counts).reduce((a, b) => a + b, 0)} literal book paths in ${Object.keys(counts).length} files, none new.`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(main(process.argv.slice(2)));
