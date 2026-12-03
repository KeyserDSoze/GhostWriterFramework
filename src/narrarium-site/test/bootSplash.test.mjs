import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { BOOT_SCRIPT_PLACEHOLDER, BOOT_SPLASH_PLACEHOLDER, bootSplashMarkup, bootSplashScript } from "../boot/compose.ts";

// The screen of the first opening (boot/): written into index.html so that it is on screen before the app's scripts are down. It is its own piece of page (no stylesheet of the app is
// there yet), so what the app guarantees of its colours, its text and its motion is checked here for the copy the splash carries: same colours as the theme, the contrast that
// the theme keeps, no text under 12px, targets of 44px, reduced motion, both languages, and no request of its own.

const read = (name) => readFile(new URL(`../${name}`, import.meta.url), "utf8");
const [indexHtml, appCss, css, markup, script] = await Promise.all([read("index.html"), read("src/index.css"), read("boot/splash.css"), read("boot/splash.html"), read("boot/splash.js")]);

function hslToRgb(hue, saturation, lightness) {
  const s = saturation / 100;
  const l = lightness / 100;
  const k = (n) => (n + hue / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)].map((value) => Math.round(value * 255));
}
function triplet(value) {
  const match = /^\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%\s*$/.exec(value ?? "");
  if (!match) throw new Error(`"${value}" is not an "H S% L%" triplet`);
  return hslToRgb(Number(match[1]), Number(match[2]), Number(match[3]));
}
const channel = (value) => { const v = value / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const ratio = (a, b) => { const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (light + 0.05) / (dark + 0.05); };
const over = (top, alpha, bottom) => top.map((value, index) => Math.round(value * alpha + bottom[index] * (1 - alpha)));

function declarations(block) {
  const result = {};
  for (const match of block.matchAll(/--([\w-]+)\s*:\s*([^;}]+)/g)) result[match[1]] = match[2].trim();
  return result;
}
const lightBlock = declarations(/#boot-splash\{([^}]*)\}/.exec(css)[1]);
const darkBlock = declarations(/html\.dark #boot-splash\{([^}]*)\}/.exec(css)[1]);
const appTokens = (selector) => {
  const clean = appCss.replace(/\/\*[\s\S]*?\*\//g, "");
  const tokens = {};
  for (const match of clean.matchAll(new RegExp(`(?:^|[}\\s])${selector}\\s*\\{([^}]*)\\}`, "g"))) Object.assign(tokens, declarations(match[1]));
  return tokens;
};
const themes = { light: { boot: lightBlock, app: appTokens(":root") }, dark: { boot: { ...lightBlock, ...darkBlock }, app: { ...appTokens(":root"), ...appTokens("\\.dark") } } };
const MARKS = ["amber", "rose", "violet", "sky", "emerald", "orange"];
const PAIRS = [["bg", "background"], ["fg", "foreground"], ["muted", "muted-foreground"], ["primary", "primary"], ["primary-fg", "primary-foreground"], ["track", "muted"], ["field", "field"], ["border", "border"], ...MARKS.map((name) => [name, `mark-${name}`])];

test("index.html carries the screen once, before the app's root, and its script once, after it, and the build fills both in", () => {
  for (const placeholder of [BOOT_SPLASH_PLACEHOLDER, BOOT_SCRIPT_PLACEHOLDER]) assert.equal(indexHtml.split(placeholder).length - 1, 1, placeholder);
  const root = indexHtml.indexOf('<div id="root">');
  assert.ok(indexHtml.indexOf("<body>") < indexHtml.indexOf(BOOT_SPLASH_PLACEHOLDER) && indexHtml.indexOf(BOOT_SPLASH_PLACEHOLDER) < root, "the screen is in the body, before the root, which React fills in and the screen must not be inside of");
  assert.ok(root < indexHtml.indexOf(BOOT_SCRIPT_PLACEHOLDER) && indexHtml.indexOf(BOOT_SCRIPT_PLACEHOLDER) < indexHtml.indexOf('<script type="module"'), "the script needs the root to be there when it runs, and does not wait for the app's module");
  const markup = bootSplashMarkup();
  const code = bootSplashScript();
  assert.ok(markup.indexOf("<style") < markup.indexOf('id="boot-splash"'), "style, then the markup");
  assert.ok(!markup.includes("<script") && code.startsWith("<script") && code.endsWith("</script>"));
  assert.ok(!`${markup}${code}`.includes("%NARRARIUM"), "no placeholder left");
  assert.equal((code.match(/<\/script>/g) ?? []).length, 1, "the script holds no end of script");
  const size = Buffer.byteLength(markup) + Buffer.byteLength(code);
  assert.ok(size < 14 * 1024, `the screen is part of every page: ${size} bytes is too many`);
});

for (const [theme, { boot, app }] of Object.entries(themes)) {
  test(`its colours are the app's own tokens (${theme})`, () => {
    for (const [name, token] of PAIRS) assert.equal(boot[`boot-${name}`], app[token], `--boot-${name} is --${token} of the ${theme} theme`);
  });

  test(`its text and graphics keep the contrast of the theme (${theme})`, () => {
    const colour = (name) => triplet(boot[`boot-${name}`]);
    const bg = colour("bg");
    const failures = [];
    const need = (label, value, minimum) => { if (value < minimum) failures.push(`${label}: ${value.toFixed(2)} < ${minimum}`); };
    need("text on the page", ratio(colour("fg"), bg), 7);
    need("muted text on the page", ratio(colour("muted"), bg), 4.5);
    need("the label of the button on its fill", ratio(colour("primary-fg"), colour("primary")), 4.5);
    need("the fill of the bar and the ticks on the page", ratio(colour("primary"), bg), 3);
    need("the fill of the bar on its track", ratio(colour("primary"), colour("track")), 3);
    need("the edge of the bar and of the unticked marks on the page", ratio(colour("field"), bg), 3);
    for (const [index, name] of ["primary", ...MARKS].entries()) {
      const ghost = colour(name);
      need(`ghost ${index} (${name}) on its bubble`, ratio(ghost, over(ghost, 0.1, bg)), 3);
      need(`ghost ${index} (${name}) on the page`, ratio(ghost, bg), 3);
    }
    assert.deepEqual(failures, []);
  });
}

test("no text of it is under 12px, and the targets are at least 44px", () => {
  const sizes = [...css.matchAll(/font-size:\s*([\d.]+)(rem|px)/g)].map((match) => Number(match[1]) * (match[2] === "rem" ? 16 : 1));
  assert.ok(sizes.length >= 6);
  for (const size of sizes) assert.ok(size >= 12, `${size}px`);
  assert.match(css, /\.boot-ghost\{[^}]*width:6rem;height:6rem/, "the ghost is 96px");
  assert.match(css, /\.boot-retry\{[^}]*min-height:2\.75rem/, "the button is 44px");
});

test("a person who asks for less motion gets none, and a high-contrast mode still shows the bar and the ticks", () => {
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{#boot-splash,#boot-splash \*\{animation:none!important;transition:none!important\}\}/);
  assert.match(css, /@media \(forced-colors:active\)\{[^@]*\.boot-fill\{background:Highlight\}/);
});

test("it is in both languages, with the same texts, and every text of the markup has them", () => {
  const dictionary = /var TEXTS = (\{[\s\S]*?\n  \});/.exec(script)?.[1];
  assert.ok(dictionary, "the dictionary is in the script");
  const texts = vm.runInNewContext(`(${dictionary})`);
  assert.deepEqual(Object.keys(texts.it).sort(), Object.keys(texts.en).sort());
  for (const key of Object.keys(texts.en)) {
    assert.ok(texts.en[key].trim().length > 0 && texts.it[key].trim().length > 0, key);
    assert.notEqual(texts.it[key], texts.en[key], `${key} is translated`);
  }
  const used = [...markup.matchAll(/data-boot-(?:text|aria)="(\w+)"/g)].map((match) => match[1]);
  assert.ok(used.length >= 10);
  for (const key of used) assert.ok(key in texts.en, `${key} has a text`);
});

test("it asks for nothing: no request, no address, no eval, nothing written to the page's storage", () => {
  for (const forbidden of [/\bfetch\s*\(/, /XMLHttpRequest/, /sendBeacon/, /https?:\/\//, /\beval\s*\(/, /new Function/, /localStorage\.setItem/, /document\.cookie/, /innerHTML/]) assert.ok(!forbidden.test(script), String(forbidden));
});
