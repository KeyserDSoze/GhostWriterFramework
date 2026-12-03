import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PALETTE_MIRROR_KEY, PALETTE_STYLE_ID, paletteCss, paletteMirror } from "@/theme/palette";
import { applyPalette } from "@/theme/paletteStore";

// The colours the author chose are on the page before the first paint: `index.html` reads what the app kept (`narrarium-palette-css`) and writes one style sheet from it, the same the
// app writes later, taking only the five tokens and only values of the form "H S% L%".

const html = readFileSync(resolve(process.cwd(), "index.html"), "utf8");
const SCRIPT = /<script id="narrarium-palette-script">([\s\S]*?)<\/script>/.exec(html)![1];
const sheet = () => document.getElementById(PALETTE_STYLE_ID)?.textContent ?? null;
const boot = () => (0, eval)(SCRIPT);

beforeEach(() => { localStorage.clear(); document.head.innerHTML = ""; });
afterEach(() => { localStorage.clear(); document.head.innerHTML = ""; });

describe("the script of the first paint", () => {
  it("writes the very style sheet the app writes, from what the app kept", () => {
    const mirror = paletteMirror({ primary: "#6d28d9", secondary: "#db2777" });
    localStorage.setItem(PALETTE_MIRROR_KEY, JSON.stringify(mirror));
    boot();
    expect(sheet()).toBe(paletteCss(mirror));
    expect(document.querySelectorAll(`#${PALETTE_STYLE_ID}`)).toHaveLength(1);
    expect(sheet()).toMatch(/^html:root\{--primary:/);
  });

  it("does nothing when nothing is kept, or what is kept is not a palette", () => {
    boot();
    expect(sheet()).toBeNull();
    for (const bad of ["{", "null", "3", '"x"', JSON.stringify({ v: 2, light: { primary: "1 2% 3%" } }), JSON.stringify({ v: 1, light: {}, dark: {} }), JSON.stringify({ v: 1, light: { primary: "red" } })]) {
      localStorage.setItem(PALETTE_MIRROR_KEY, bad);
      boot();
      expect(sheet(), bad).toBeNull();
    }
  });

  it("takes only the five tokens and only values of the form H S% L%: nothing else reaches the style sheet", () => {
    localStorage.setItem(PALETTE_MIRROR_KEY, JSON.stringify({ v: 1, light: { primary: "1 2% 3%; } body { display: none } :root { --x: 1", ring: "10 20% 30%", "--evil": "1 2% 3%", background: "0 0% 0%" }, dark: { accent: "200 40% 20%", "accent-foreground": "url(x)" } }));
    boot();
    expect(sheet()).toBe("html:root{--ring:10 20% 30%}html:root.dark{--accent:200 40% 20%}");
  });

  it("is what the app does later: applying a palette writes the same sheet and keeps the mirror, and the default takes both away", () => {
    applyPalette({ primary: "#0f766e", secondary: "#ea580c" });
    const written = sheet();
    expect(written).toBe(paletteCss(paletteMirror({ primary: "#0f766e", secondary: "#ea580c" })));
    expect(JSON.parse(localStorage.getItem(PALETTE_MIRROR_KEY)!)).toEqual(paletteMirror({ primary: "#0f766e", secondary: "#ea580c" }));
    applyPalette({ primary: "#0f766e", secondary: "#ea580c" });
    expect(document.querySelectorAll(`#${PALETTE_STYLE_ID}`)).toHaveLength(1);
    expect(sheet()).toBe(written);
    applyPalette(null);
    expect(sheet()).toBeNull();
    expect(localStorage.getItem(PALETTE_MIRROR_KEY)).toBeNull();
    applyPalette({ primary: "not a colour" } as never);
    expect(sheet()).toBeNull();
  });
});
