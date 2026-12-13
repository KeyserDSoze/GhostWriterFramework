import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { capabilitiesOf, scopeById, scopeForRoute } from "../src/assistant/scopes/index.ts";
import bookEn from "../src/i18n/locales/copilotScopes.book.en.ts";
import bookIt from "../src/i18n/locales/copilotScopes.book.it.ts";

// The scopes of the book work package: canon entries, secrets, timeline, chapter, scene, Scripting and Writing.

/** @type {import("../src/assistant/scopes/types.ts").ScopeId[]} */
const OWN = ["canon-entity", "secrets", "timeline", "chapter", "paragraph", "scripting", "writing"];
const lookup = (tree, key) => key.split(".").reduce((node, part) => (node && typeof node === "object" ? node[part] : undefined), tree);
const leaves = (tree, prefix = "") => Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
const keysOf = (scope) => [scope.title, scope.summary, ...scope.capabilities.flatMap((capability) => [capability.text, ...(capability.example ? [capability.example] : [])]), ...scope.starters.flatMap((starter) => [starter.label, starter.prompt]), ...scope.context.filter((key) => key.startsWith("copilotScopes.scopes."))];

test("every text of the book scopes is in English and in Italian, and none is left over", () => {
  const used = new Set();
  for (const id of OWN) {
    const scope = scopeById(id);
    assert.ok(scope, id);
    for (const key of keysOf(scope)) {
      if (!key.startsWith("copilotScopes.scopes.")) continue;
      used.add(key);
      for (const [language, tree] of [["en", bookEn], ["it", bookIt]]) assert.equal(typeof lookup(tree, key), "string", `${language}: ${key}`);
      if (lookup(bookEn, key).split(/\s+/).length > 3) assert.notEqual(lookup(bookIt, key), lookup(bookEn, key), `${key}: the Italian is copied`);
    }
  }
  assert.deepEqual(leaves(bookEn).map(([key]) => key).filter((key) => !used.has(key)), [], "a text that no scope uses");
  assert.deepEqual(leaves(bookIt).map(([key]) => key).sort(), leaves(bookEn).map(([key]) => key).sort());
});

test("secrets and the timeline only read, open and explain; they never propose or run", () => {
  for (const id of /** @type {import("../src/assistant/scopes/types.ts").ScopeId[]} */ (["secrets", "timeline"])) {
    const kinds = new Set(capabilitiesOf(scopeById(id)).map((capability) => capability.kind));
    assert.deepEqual([...kinds].filter((kind) => kind === "propose" || kind === "run"), [], id);
    assert.equal(scopeById(id).pack, null, `${id} has no pack: no tool of its own can write`);
  }
  assert.equal(scopeForRoute({ kind: "canon", bookId: "b", section: "secrets", slug: "x" })?.id, "secrets");
  assert.equal(scopeForRoute({ kind: "canon", bookId: "b", section: "timeline", slug: "x" })?.id, "timeline");
});

test("the chapter, the scene and the environments are served by their packs, and the scene has the chapter's capabilities too", () => {
  assert.equal(scopeById("chapter").pack, "chapter");
  assert.equal(scopeById("paragraph").pack, "chapter");
  assert.equal(scopeById("scripting").pack, "environments");
  assert.equal(scopeById("writing").pack, "environments");
  const own = capabilitiesOf(/** @type {any} */ (scopeById("paragraph"))).flatMap((capability) => capability.tools);
  for (const tool of ["propose_chapter_changes", "read_chapter", "read_paragraph_context", "rewrite-current-paragraph"]) assert.ok(own.includes(tool), tool);
});

test("the pages publish what they are to the Copilot", () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  assert.match(read("src/pages/ChapterPage.tsx"), /data-copilot-page="chapter"/);
  assert.match(read("src/pages/ParagraphPage.tsx"), /data-copilot-page="chapter"/);
  assert.match(read("src/pages/CanonEntityPage.tsx"), /data-copilot-page=\{.*"canon"/);
});
