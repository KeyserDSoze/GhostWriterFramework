import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import entryEn from "../src/i18n/locales/en.ts";
import entryIt from "../src/i18n/locales/it.ts";

// The texts of the pages of the app travel with them (mandate 2, F-B1: the entry of the app was over its budget, and it carried the texts of every page
// in two languages to every route, the public home included). Each namespace below is the set of the texts of one feature, in `locales/<name>.en.ts` and
// `locales/<name>.it.ts`, registered by `src/i18n/<name>.ts`, which every module that uses one of its keys imports: a key used before its namespace is
// registered shows the raw key. The entry (`en.ts`, `it.ts`) keeps what the shell draws: the menus, the top bar, the sign-in, the errors, common words.
const NAMESPACES = [
  "assistant", "copilotTools", "repoStatus", "feedbackRewrite", "settings", "audit", "bookSettings", "bookExport", "evaluationStyle", "reader",
  "accountSync", "createDialogs", "dashboard", "readerEvaluations", "readerPersonas", "customActions", "addBook", "bookStructureError", "ghostwriters", "migration",
  "script", "appearance", "progressDots", "voice", "project",
];

const SITE = new URL("../", import.meta.url);
const PLURAL = /_(zero|one|two|few|many|other)$/;
const leaves = (tree, prefix = "") => Object.entries(tree).flatMap(([key, child]) => (child && typeof child === "object" ? leaves(child, `${prefix}${key}.`) : [[`${prefix}${key}`, child]]));
const lookup = (tree, path) => path.split(".").reduce((node, key) => (node && typeof node === "object" ? node[key] : undefined), tree);
const catalogues = Object.fromEntries(await Promise.all(NAMESPACES.map(async (name) => [name, {
  en: (await import(`../src/i18n/locales/${name}.en.ts`)).default,
  it: (await import(`../src/i18n/locales/${name}.it.ts`)).default,
}])));

/** Every source file of the app, by its path from the site folder, with its text. */
async function sources() {
  const found = [];
  for (const entry of await readdir(new URL("src/", SITE), { recursive: true })) {
    const path = `src/${entry.split("\\").join("/")}`;
    if (!/\.(ts|tsx)$/.test(path) || path.startsWith("src/i18n/locales/") || path.startsWith("src/lib/generated-")) continue;
    found.push({ path, text: await readFile(new URL(path, SITE), "utf8") });
  }
  return found;
}

/** The keys of `keys` that a source names: as a whole key (a plural by its base), as the start of a group of keys, or as a template. */
function namedKeys(text, keys, sections) {
  const named = new Set();
  for (const match of text.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)) {
    const literal = match[1] ?? match[2] ?? match[3];
    if (!literal || !sections.has(literal.split(/[.$]/)[0]) || !literal.includes(".")) continue;
    if (match[3] !== undefined && literal.includes("${")) {
      const pattern = new RegExp(`^${literal.split(/\$\{[^}]*\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\w.-]+")}(?:$|\\.|_)`);
      for (const key of keys) if (pattern.test(key)) named.add(key);
      continue;
    }
    for (const key of keys) if (key === literal || key.replace(PLURAL, "") === literal || key.startsWith(literal.endsWith(".") ? literal : `${literal}.`)) named.add(key);
  }
  return named;
}

/** The modules a source imports statically (not with `import()`), resolved to paths of the site. */
function staticImports(path, text) {
  const found = [];
  for (const match of text.matchAll(/^\s*(?:import|export)\s+(?:type\s+)?(?:[^"'`;]*?\s+from\s+)?["']([^"']+)["']/gm)) {
    if (/^\s*(?:import|export)\s+type\s/.test(match[0])) continue;
    const specifier = match[1];
    let base;
    if (specifier.startsWith("@/")) base = `src/${specifier.slice(2)}`;
    else if (specifier.startsWith(".")) base = new URL(specifier, new URL(path, SITE)).pathname.slice(new URL(SITE).pathname.length);
    else continue;
    const file = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((candidate) => /\.(ts|tsx)$/.test(candidate) && existsSync(new URL(candidate, SITE)));
    if (file) found.push(file);
  }
  return found;
}

// The Copilot's tools say their name, what they do and what they give back in English in their own code (`src/assistant/tools`): the catalogue has only
// the Italian of the tools that have it, and an English text where the screen words a tool differently (`localizeCopilotToolText`).
const ITALIAN_ONLY = /^copilotTools\.tools\./;

test("each namespace has the same keys in English and in Italian, none of them empty, and its module registers both", async () => {
  for (const name of NAMESPACES) {
    const { en, it } = catalogues[name];
    const bases = (tree) => [...new Set(leaves(tree).map(([key]) => key.replace(PLURAL, "")))].sort();
    const english = bases(en);
    const italian = bases(it);
    assert.deepEqual(english.filter((key) => !italian.includes(key)), [], `${name}: every English text has its Italian`);
    assert.deepEqual(italian.filter((key) => !english.includes(key) && !ITALIAN_ONLY.test(key)), [], `${name}: every Italian text has its English`);
    for (const [key, text] of [...leaves(en), ...leaves(it)]) assert.ok(typeof text === "string" && text.trim(), `${name}: ${key} has a text`);
    const module = await readFile(new URL(`src/i18n/${name}.ts`, SITE), "utf8");
    assert.match(module, new RegExp(`registerTranslations\\(${name}En, ${name}It\\)`), `${name}: src/i18n/${name}.ts registers its two catalogues`);
    assert.match(module, new RegExp(`from "@/i18n/locales/${name}\\.en"`));
    assert.match(module, new RegExp(`from "@/i18n/locales/${name}\\.it"`));
  }
});

test("no text of a namespace is also in the entry: i18next keeps the entry's and the namespace's would be dead weight", () => {
  for (const name of NAMESPACES) {
    for (const [language, entry, catalogue] of [["en", entryEn, catalogues[name].en], ["it", entryIt, catalogues[name].it]]) {
      const twice = leaves(catalogue).map(([key]) => key).filter((key) => lookup(entry, key) !== undefined);
      assert.deepEqual(twice, [], `${name} (${language})`);
    }
  }
});

test("the entry has no Italian text without its English one, which no view of the shell could need", () => {
  const english = new Set(leaves(entryEn).map(([key]) => key.replace(PLURAL, "")));
  assert.deepEqual(leaves(entryIt).map(([key]) => key.replace(PLURAL, "")).filter((key) => !english.has(key)), []);
});

test("every module that names a key of a namespace imports the namespace, so that no view shows a raw key", async () => {
  const files = await sources();
  const missing = [];
  let named = 0;
  for (const name of NAMESPACES) {
    const keys = leaves(catalogues[name].en).map(([key]) => key);
    const sections = new Set(keys.map((key) => key.split(".")[0]));
    const registration = new RegExp(`^import\\s+["']@/i18n/${name}["'];?\\s*$`, "m");
    for (const { path, text } of files) {
      if (path === `src/i18n/${name}.ts`) continue;
      const used = namedKeys(text, keys, sections);
      if (!used.size) continue;
      named += 1;
      if (!registration.test(text)) missing.push(`${path} uses ${[...used].slice(0, 3).join(", ")} without import "@/i18n/${name}"`);
    }
  }
  assert.ok(named >= NAMESPACES.length, `the check sees the modules that use the texts (${named})`);
  assert.deepEqual(missing, []);
});

test("the entry and the shell of the app do not import the namespaces of the pages", async () => {
  const files = new Map((await sources()).map(({ path, text }) => [path, text]));
  const closure = (roots) => {
    const seen = new Set();
    const stack = [...roots];
    while (stack.length) {
      const path = stack.pop();
      if (seen.has(path) || !files.has(path)) continue;
      seen.add(path);
      stack.push(...staticImports(path, files.get(path)));
    }
    return seen;
  };
  const roots = ["src/main.tsx", "src/routes/AppShellRoute.tsx", "src/pages/BooksPage.tsx", "src/pages/public/PublicBasics.tsx", "src/pages/public/PublicDocs.tsx", "src/pages/public/McpPage.tsx", "src/components/auth/LoginScreen.tsx", "src/pages/GitHubOAuthCallbackPage.tsx"];
  for (const root of roots) assert.ok(files.has(root), root);
  const reached = closure(roots);
  assert.ok(reached.has("src/components/layout/Shell.tsx") && reached.has("src/components/layout/Topbar.tsx"), "the closure follows the shell's imports");
  assert.deepEqual(NAMESPACES.filter((name) => reached.has(`src/i18n/${name}.ts`)), []);
});
