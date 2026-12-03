import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { contrast, formatTriplet, hexToRgb, hslToRgb, normalizeHex, over, rgbToHex, rgbToHsl, tripletToRgb } from "../src/theme/colour.ts";
import { BASE_TOKENS, PALETTE_TOKENS, derivePalette, paletteCss, paletteMirror, readPaletteMirror, samePalette, sanitizePalette } from "../src/theme/palette.ts";

// The colours an author chooses (Settings › Appearance) are turned into the tokens of the light and of the dark theme. The author may choose any colour; whatever the app draws with
// it must keep what test/themeContrast.test.mjs asks of the default colours. These tests do not trust the derivation: they check its output from outside, against every surface, for
// colours all around the wheel.

const css = (await readFile(new URL("../src/index.css", import.meta.url), "utf8")).replace(/\/\*[\s\S]*?\*\//g, "");

function tokensOf(selector) {
  const result = {};
  for (const match of css.matchAll(new RegExp(`(?:^|[}\\s])${selector}\\s*\\{([^}]*)\\}`, "g"))) {
    for (const declaration of match[1].matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) result[declaration[1]] = declaration[2].trim();
  }
  return result;
}

test("the colour helpers agree with the published WCAG reference values and round-trip", () => {
  assert.equal(Math.round(contrast([255, 255, 255], [0, 0, 0]) * 100) / 100, 21);
  assert.equal(Math.round(contrast(hexToRgb("#767676"), [255, 255, 255]) * 100) / 100, 4.54);
  assert.equal(Math.round(contrast(hexToRgb("#777777"), [255, 255, 255]) * 100) / 100, 4.48);
  assert.deepEqual(hslToRgb(0, 0, 100), [255, 255, 255]);
  assert.deepEqual(hslToRgb(0, 100, 50), [255, 0, 0]);
  assert.deepEqual(tripletToRgb("120 4% 40%"), [98, 106, 98]);
  assert.deepEqual(over([255, 0, 0], 0.5, [0, 0, 0]), [128, 0, 0]);
  assert.equal(formatTriplet({ h: 174, s: 76, l: 24 }), "174 76% 24%");
  assert.equal(formatTriplet({ h: 174.004, s: 75.956, l: 24.5 }), "174 75.96% 24.5%");
  for (const hex of ["#0f766e", "#ff0000", "#123456", "#ffffff", "#000000", "#c026d3"]) {
    const hsl = rgbToHsl(hexToRgb(hex));
    assert.equal(rgbToHex(hslToRgb(hsl.h, hsl.s, hsl.l)), hex, hex);
  }
});

test("a colour is typed in several ways and stored in one: #rrggbb in lowercase; anything else is no colour", () => {
  assert.equal(normalizeHex("#ABCDEF"), "#abcdef");
  assert.equal(normalizeHex("  #0F8 "), "#00ff88");
  for (const bad of ["red", "#12345", "#1234567", "123456", "", null, undefined, 5, {}, "#gggggg", "rgb(1,2,3)"]) assert.equal(normalizeHex(bad), null, String(bad));
  assert.throws(() => hexToRgb("red"));
});

for (const theme of ["light", "dark"]) {
  test(`the default tokens the derivation reads are the ones of src/index.css (${theme})`, () => {
    const actual = theme === "light" ? tokensOf(":root") : { ...tokensOf(":root"), ...tokensOf("\\.dark") };
    for (const [name, value] of Object.entries(BASE_TOKENS[theme])) assert.equal(actual[name], value, `--${name} of the ${theme} theme`);
  });
}

/** Every check the components rely on, from the outside: the failures of one theme of one palette. */
function failuresOf(palette, theme) {
  const derived = derivePalette(palette, theme);
  const tokens = { ...BASE_TOKENS[theme], ...derived.tokens };
  const rgb = (name) => tripletToRgb(tokens[name]);
  const failures = [];
  const need = (label, value, minimum) => { if (value < minimum) failures.push(`${label} ${value.toFixed(2)} < ${minimum}`); };
  /** @type {Array<[string, import("../src/theme/colour.ts").Rgb]>} */
  const pages = ["background", "card", "popover", "muted", "secondary"].map((name) => [name, rgb(name)]);
  /** @type {Array<[string, import("../src/theme/colour.ts").Rgb]>} */
  const surfaces = [...pages, ["accent", rgb("accent")]];
  if (palette.primary) {
    const primary = rgb("primary");
    need("label on the primary fill", contrast(rgb("primary-foreground"), primary), 4.5);
    for (const [name, surface] of surfaces) need(`primary as text on ${name}`, contrast(primary, surface), 4.5);
    // A badge or a pill in the colour (bg-primary/5, /10), and what is hovered or an icon (/20): as the default colour keeps them.
    for (const [name, surface] of pages.filter(([page]) => page !== "secondary")) for (const [alpha, minimum] of [[0.05, 4.5], [0.1, 4.5], [0.2, 3.5]]) need(`primary as text on its ${alpha} tint over ${name}`, contrast(primary, over(primary, alpha, surface)), minimum);
    for (const name of ["background", "card", "popover"]) need(`focus ring on ${name}`, contrast(rgb("ring"), rgb(name)), 3);
    for (const name of ["background", "card"]) need(`label on hover:bg-primary/90 over ${name}`, contrast(rgb("primary-foreground"), over(primary, 0.9, rgb(name))), 4.5);
    if (tokens.ring !== tokens.primary) failures.push("the ring is not the primary");
  }
  if (palette.secondary) {
    need("accent-foreground on accent", contrast(rgb("accent-foreground"), rgb("accent")), 4.5);
    for (const [name, surface] of pages) need(`accent-foreground as text on ${name}`, contrast(rgb("accent-foreground"), surface), 4.5);
    need("foreground on accent", contrast(rgb("foreground"), rgb("accent")), 7);
    need("muted-foreground on accent", contrast(rgb("muted-foreground"), rgb("accent")), 4.5);
  }
  return failures;
}

const HUES = Array.from({ length: 24 }, (_unused, index) => index * 15);
const SATURATIONS = [0, 15, 40, 65, 85, 100];
const LIGHTNESS = [4, 14, 26, 38, 50, 62, 74, 86, 96];
const hexOf = (h, s, l) => rgbToHex(hslToRgb(h, s, l));

test("any primary colour, whatever its hue, saturation and lightness, keeps every contrast the components rely on in both themes", () => {
  const failures = [];
  for (const h of HUES) for (const s of SATURATIONS) for (const l of LIGHTNESS) {
    const palette = { primary: hexOf(h, s, l) };
    for (const theme of ["light", "dark"]) for (const failure of failuresOf(palette, theme)) failures.push(`${palette.primary} ${theme}: ${failure}`);
  }
  assert.deepEqual(failures.slice(0, 12), []);
});

test("any secondary colour keeps the accent readable in both themes, and a primary chosen with it stays readable on that accent", () => {
  const failures = [];
  for (const h of HUES) for (const s of SATURATIONS) for (const l of LIGHTNESS) {
    const secondary = hexOf(h, s, l);
    for (const theme of ["light", "dark"]) {
      for (const failure of failuresOf({ secondary }, theme)) failures.push(`${secondary} ${theme}: ${failure}`);
      // The primary of a palette is judged against the accent that goes with it, not the default one.
      const primary = hexOf((h + 120) % 360, 70, 40);
      for (const failure of failuresOf({ primary, secondary }, theme)) failures.push(`${primary}+${secondary} ${theme}: ${failure}`);
    }
  }
  assert.deepEqual(failures.slice(0, 12), []);
});

test("a primary colour that is already readable is used exactly as chosen; one that is not is moved only in lightness, away from the page", () => {
  const teal = hexOf(174, 76, 24);
  const light = derivePalette({ primary: teal }, "light");
  assert.deepEqual(tripletToRgb(light.tokens.primary), hexToRgb(teal), "the very colour that was chosen, to the pixel");
  assert.equal(light.primary.adjusted, false);
  assert.equal(light.primary.hex, teal);

  const yellow = "#ffeb3b";
  const inLight = derivePalette({ primary: yellow }, "light");
  assert.equal(inLight.primary.adjusted, true);
  const before = rgbToHsl(hexToRgb(yellow));
  const after = rgbToHsl(hexToRgb(inLight.primary.hex));
  assert.ok(after.l < before.l - 20, `darker in the light theme (${before.l} → ${after.l})`);
  assert.ok(Math.abs(after.h - before.h) < 3, "the hue stays");
  const inDark = derivePalette({ primary: yellow }, "dark");
  assert.equal(inDark.primary.adjusted, false, "the same yellow is readable on the dark page as it is");

  // A step too small to be seen is not called an adjustment: a teal a hair too light for the page is used as it is (to within two points of lightness).
  const nearly = derivePalette({ primary: "#0f766e" }, "light");
  assert.equal(nearly.primary.adjusted, false);
  assert.ok(Math.abs(rgbToHsl(hexToRgb(nearly.primary.hex)).l - rgbToHsl(hexToRgb("#0f766e")).l) < 4);

  const navy = "#1a237e";
  assert.equal(derivePalette({ primary: navy }, "light").primary.adjusted, false);
  const lightened = derivePalette({ primary: navy }, "dark");
  assert.equal(lightened.primary.adjusted, true);
  assert.ok(rgbToHsl(hexToRgb(lightened.primary.hex)).l > rgbToHsl(hexToRgb(navy)).l + 20, "lighter in the dark theme");
});

test("only the tokens of the colours that were chosen are produced, and the label and the ring follow the primary", () => {
  assert.deepEqual(Object.keys(derivePalette({ primary: "#6d28d9" }, "light").tokens).sort(), ["primary", "primary-foreground", "ring"]);
  assert.deepEqual(Object.keys(derivePalette({ secondary: "#db2777" }, "dark").tokens).sort(), ["accent", "accent-foreground"]);
  assert.deepEqual(Object.keys(derivePalette({ primary: "#6d28d9", secondary: "#db2777" }, "light").tokens).sort(), [...PALETTE_TOKENS].sort());
  assert.deepEqual(derivePalette({}, "light").tokens, {});
  const tokens = derivePalette({ primary: "#6d28d9" }, "dark").tokens;
  assert.equal(tokens.ring, tokens.primary);
  assert.deepEqual(derivePalette({ primary: "#6d28d9" }, "dark"), derivePalette({ primary: "#6D28D9" }, "dark"), "the same colour, the same result");
});

test("what is stored is reduced to valid colours: a bad value is dropped, the good one kept, and nothing at all is no palette", () => {
  assert.deepEqual(sanitizePalette({ primary: "#ABCDEF", secondary: "nope", extra: 1 }), { primary: "#abcdef" });
  assert.deepEqual(sanitizePalette({ secondary: "#0F8" }), { secondary: "#00ff88" });
  for (const nothing of [undefined, null, "#fff", 5, [], {}, { primary: "red" }, { primary: 3, secondary: null }]) assert.equal(sanitizePalette(nothing), undefined, JSON.stringify(nothing));
  assert.equal(samePalette({ primary: "#ABCDEF" }, { primary: "#abcdef" }), true);
  assert.equal(samePalette({ primary: "#abcdef" }, { primary: "#abcdee" }), false);
  assert.equal(samePalette(undefined, {}), true);
  assert.equal(samePalette({ primary: "#abcdef" }, undefined), false);
});

test("the mirror of the first paint is a style sheet the page can trust: only the five tokens, only values of the form H S% L%", () => {
  const mirror = paletteMirror({ primary: "#6d28d9", secondary: "#db2777" });
  assert.equal(mirror.v, 1);
  const sheet = paletteCss(mirror);
  assert.match(sheet, /^html:root\{--primary:[\d. %]+;--primary-foreground:[\d. %]+;--ring:[\d. %]+;--accent:[\d. %]+;--accent-foreground:[\d. %]+\}html:root\.dark\{/);
  assert.match(sheet, /html #boot-splash\{--boot-primary:[\d. %]+;--boot-primary-fg:[\d. %]+\}/);
  assert.match(sheet, /html:root\.dark #boot-splash\{--boot-primary:/);
  assert.deepEqual(readPaletteMirror(JSON.parse(JSON.stringify(mirror))), mirror);

  const hostile = readPaletteMirror({ v: 1, light: { primary: "1 2% 3%; } body { display: none } :root { --x: 1", "--evil": "1 2% 3%", ring: "red", accent: "10 20% 30%" }, dark: "no" });
  assert.deepEqual(hostile, { v: 1, light: { accent: "10 20% 30%" }, dark: {} });
  for (const nothing of [null, undefined, 3, "x", { v: 2, light: { primary: "1 2% 3%" } }, { v: 1 }, { v: 1, light: {}, dark: {} }]) assert.equal(readPaletteMirror(nothing), null, JSON.stringify(nothing));
  assert.equal(paletteCss({ v: 1, light: {}, dark: {} }), "");
});

test("the derivation is fast enough to run on every colour the author drags the picker over", () => {
  const started = performance.now();
  for (let step = 0; step < 300; step += 1) derivePalette({ primary: hexOf((step * 7) % 360, 70, 50), secondary: hexOf((step * 13) % 360, 60, 60) }, step % 2 ? "light" : "dark");
  assert.ok(performance.now() - started < 1500, `${(performance.now() - started).toFixed(0)} ms for 300 derivations`);
});
