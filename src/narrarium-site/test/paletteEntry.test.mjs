import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// The colours of the app are put on the page by code that is part of what the page starts with (App.tsx → `useAppliedPalette`). The settings store is a large module that the app
// loads after its first screen: importing it from the start-up code pulls it, and everything it imports, into the first download (the entry went from 270 KB to 455 KB, over its
// budget, the first time this was written that way). So the start-up code of the colours imports nothing but React and its own small modules, and the store tells it what it holds.

const FILES = ["paletteStore.ts", "accountPalette.ts", "palette.ts", "colour.ts"];
const ALLOWED = /^(react|\.\/colour\.ts|\.\/palette\.ts|@\/theme\/(palette|accountPalette))$/;

for (const file of FILES) {
  test(`${file} imports only React and the small modules of the colours`, async () => {
    const source = await readFile(new URL(`../src/theme/${file}`, import.meta.url), "utf8");
    const imports = [...source.matchAll(/(?:^|\n)\s*(?:import|export)[^;]*?from\s+"([^"]+)"/g)].map((match) => match[1]);
    for (const specifier of imports) assert.match(specifier, ALLOWED, `${file} imports ${specifier}`);
  });
}

test("the settings store tells the small module what it holds of the colours, when it loads and when it changes", async () => {
  const store = await readFile(new URL("../src/store/settingsStore.ts", import.meta.url), "utf8");
  assert.match(store, /from "@\/theme\/accountPalette"/);
  assert.match(store, /publishAccountPalette\(useSettingsStore\.getState\(\)\.settings\.ui\?\.palette, useSettingsStore\.getState\(\)\.cloudLoaded\)/);
  assert.match(store, /useSettingsStore\.subscribe\(\(state\) => publishAccountPalette\(state\.settings\.ui\?\.palette, state\.cloudLoaded\)\)/);
});

test("App.tsx reaches the colours through the hook of the small module and never imports a store of the settings itself", async () => {
  const app = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(app, /from "@\/theme\/paletteStore"/);
  assert.doesNotMatch(app, /@\/store\/settingsStore/);
});
