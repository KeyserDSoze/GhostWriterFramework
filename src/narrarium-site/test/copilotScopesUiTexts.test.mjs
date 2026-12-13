import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import uiEn from "../src/i18n/locales/copilotScopes.ui.en.ts";
import uiIt from "../src/i18n/locales/copilotScopes.ui.it.ts";
import coreEn from "../src/i18n/locales/copilotScopes.core.en.ts";
import coreIt from "../src/i18n/locales/copilotScopes.core.it.ts";

const leaves = (node, prefix = "") => Object.entries(node).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
const merged = (...trees) => new Map(trees.flatMap((tree) => leaves(tree)));
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the panel's texts of the scopes exist in English and Italian, the same keys, and the Italian is not a copy", () => {
  const en = new Map(leaves(uiEn));
  const it = new Map(leaves(uiIt));
  assert.ok(en.size > 8);
  assert.deepEqual([...it.keys()].sort(), [...en.keys()].sort());
  for (const [key, text] of en) {
    assert.ok(typeof text === "string" && text.length > 0, key);
    if (text.split(/\s+/).length > 3) assert.notEqual(it.get(key), text, `${key} is not translated`);
  }
});

test("every key the scope components and the launcher use is defined in both languages", () => {
  const en = merged(coreEn, uiEn);
  const it = merged(coreIt, uiIt);
  const files = [...readdirSync(new URL("../src/components/assistant/scope", import.meta.url)).map((name) => `src/components/assistant/scope/${name}`), "src/components/assistant/AssistantLauncher.tsx"];
  const used = new Set();
  for (const file of files) for (const match of read(file).matchAll(/\bt\("(copilotScopes\.[A-Za-z0-9_.]+)"/g)) used.add(match[1]);
  assert.ok(used.size >= 10);
  for (const key of used) {
    assert.ok(en.has(key), `${key} missing in English`);
    assert.ok(it.has(key), `${key} missing in Italian`);
  }
  for (const key of ["copilotScopes.help.kind.read", "copilotScopes.help.kind.navigate"]) assert.ok(en.has(key) && it.has(key));
});

test("the info button and the header are touch-sized, named, and drawn as a raised layer with a border", () => {
  const info = read("src/components/assistant/scope/ScopeInfo.tsx");
  assert.match(info, /h-11 w-11 sm:h-8 sm:w-8/);
  assert.match(info, /aria-haspopup="dialog"/);
  assert.match(info, /aria-expanded=\{open\}/);
  assert.match(info, /border border-layer bg-popover/);
  assert.match(info, /copilotScopes\.info\.label/);
  assert.doesNotMatch(info, /text-\[(?:[0-9]|1[01])px\]/);
  const header = read("src/components/assistant/scope/ScopeHeader.tsx");
  assert.match(header, /HEADER_BUTTON = "h-11 w-11 sm:h-8 sm:w-8"/);
  assert.doesNotMatch(info + header, /animate-(?!pulse|spin)|(?<!motion-safe:)animate-/);
});
