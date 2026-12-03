import { contrast, formatTriplet, hexToRgb, normalizeHex, over, rgbToHex, rgbToHsl, tripletToRgb, type Hsl, type Rgb } from "./colour.ts";

/**
 * The colours an author chooses for the app (Settings › Appearance): a primary colour (buttons, links, the focus ring) and a secondary colour (the accent: what is selected,
 * hovered or highlighted). The author picks any colour; this module turns it into the tokens of `src/index.css` for the light and for the dark theme, moving only the
 * lightness of the colour, and as little as it must, until everything the app draws with it keeps the contrast `test/themeContrast.test.mjs` asks of the default colours.
 * What a theme cannot show as chosen (a pale yellow as text on a pale page) is shown darker, or lighter in the dark theme, and said so (`adjusted`).
 */
export type PaletteTheme = "light" | "dark";

/** What is stored: `#rrggbb` as the author chose it. A palette with no colour at all is no palette. */
export interface StoredPalette { primary?: string; secondary?: string }

export const PALETTE_TOKENS = ["primary", "primary-foreground", "ring", "accent", "accent-foreground"] as const;
export type PaletteToken = (typeof PALETTE_TOKENS)[number];
export type PaletteTokens = Partial<Record<PaletteToken, string>>;

/**
 * The default colours that the derivation reads (the surfaces a colour must stay readable on, and the tokens it replaces), as `src/index.css` writes them: a test keeps the two in step.
 */
export const BASE_TOKENS: Record<PaletteTheme, Record<string, string>> = {
  light: {
    background: "40 33% 95%",
    foreground: "120 4% 12%",
    card: "0 0% 100%",
    popover: "0 0% 100%",
    primary: "174 76% 24%",
    "primary-foreground": "0 0% 98%",
    secondary: "120 4% 90%",
    muted: "120 4% 92%",
    "muted-foreground": "120 4% 38%",
    accent: "174 76% 90%",
    "accent-foreground": "174 76% 18%",
    ring: "174 76% 24%",
    border: "120 4% 85%",
    field: "120 4% 50%",
  },
  dark: {
    background: "186 18% 8%",
    foreground: "150 20% 92%",
    card: "186 14% 11%",
    popover: "186 14% 10%",
    primary: "174 55% 60%",
    "primary-foreground": "174 76% 12%",
    secondary: "186 10% 18%",
    muted: "186 10% 16%",
    "muted-foreground": "150 10% 64%",
    accent: "186 10% 20%",
    "accent-foreground": "174 55% 65%",
    ring: "174 55% 60%",
    border: "186 10% 20%",
    field: "186 10% 44%",
  },
};

const PAGE_SURFACES = ["background", "card", "popover", "muted", "secondary"] as const;
/** The surfaces a tint of the primary colour (`bg-primary/10 text-primary`) is painted over. */
const TINT_SURFACES = ["background", "card", "popover", "muted"] as const;
const LABEL_RATIO = 4.5;
/**
 * Text in the primary colour over a tint of itself (a badge, a pill): the tint the app paints is 5 or 10 % for text (4.5:1, as the default colour keeps), and up to 20 % for what is
 * hovered or is an icon (3.5:1, a little under what the default colour has).
 */
const TINTS: ReadonlyArray<readonly [alpha: number, ratio: number]> = [[0.05, LABEL_RATIO], [0.1, LABEL_RATIO], [0.2, 3.5]];
const STEP = 0.5;
/** A colour shown this many points of lightness away from the one chosen is said to be adjusted: a smaller step is not noticed, and not worth a sentence. */
const NOTICEABLE = 4;

const base = (theme: PaletteTheme, token: string): Rgb => tripletToRgb(BASE_TOKENS[theme][token]);
const rounded = (value: number) => Math.round(value * 100) / 100;

/** A colour at the lightness asked for, its hue and saturation rounded as the tokens are written (what is checked is what the browser paints). */
function withLightness(hsl: Hsl, lightness: number): { triplet: string; rgb: Rgb } {
  const triplet = formatTriplet({ h: rounded(hsl.h), s: rounded(hsl.s), l: lightness });
  return { triplet, rgb: tripletToRgb(triplet) };
}

/**
 * Moves the lightness of `hsl` from where the author left it, away from the page (darker in the light theme, lighter in the dark one), until `holds` accepts the colour; the
 * colour as chosen is used when it already holds. Always ends: the extremes are black and white, which hold against any page this app has.
 */
function settle(hsl: Hsl, theme: PaletteTheme, holds: (rgb: Rgb) => boolean): { triplet: string; rgb: Rgb; moved: boolean } {
  const chosen = withLightness(hsl, hsl.l);
  if (holds(chosen.rgb)) return { ...chosen, moved: false };
  const direction = theme === "light" ? -1 : 1;
  const first = direction < 0 ? Math.floor(hsl.l / STEP) * STEP : Math.ceil(hsl.l / STEP) * STEP;
  for (let lightness = first; lightness >= 0 && lightness <= 100; lightness += direction * STEP) {
    const candidate = withLightness(hsl, lightness);
    if (holds(candidate.rgb)) return { ...candidate, moved: true };
  }
  const extreme = withLightness(hsl, theme === "light" ? 0 : 100);
  return { ...extreme, moved: true };
}

function hslOf(hex: string): Hsl {
  return rgbToHsl(hexToRgb(hex));
}

export interface DerivedColour {
  /** The colour as the theme shows it (the one chosen, or the one the theme needed instead). */
  hex: string;
  /** The theme could not show the colour as chosen and moved its lightness to keep the text readable. */
  adjusted: boolean;
}

export interface DerivedPalette {
  tokens: PaletteTokens;
  primary?: DerivedColour;
  secondary?: DerivedColour;
}

/** The accent: its soft background and the text drawn in the colour (the secondary colour), for one theme. */
function deriveAccent(secondary: string, theme: PaletteTheme): { tokens: PaletteTokens; colour: DerivedColour; surface: Rgb } {
  const chosen = hslOf(secondary);
  const muted = base(theme, "muted-foreground");
  const foreground = base(theme, "foreground");
  // The soft background: a pale tint of the hue in the light theme, a dark one in the dark theme, kept where the usual text (7:1) and the muted text (4.5:1) are still readable on it.
  const saturation = theme === "light" ? Math.min(chosen.s, 85) : Math.min(chosen.s * 0.5, 35);
  let surface = withLightness({ ...chosen, s: saturation }, theme === "light" ? 90 : 20);
  for (let lightness = theme === "light" ? 90 : 20; lightness >= 8 && lightness <= 97; lightness += theme === "light" ? STEP : -STEP) {
    surface = withLightness({ ...chosen, s: saturation }, lightness);
    if (contrast(foreground, surface.rgb) >= 7 && contrast(muted, surface.rgb) >= LABEL_RATIO) break;
  }
  const pages = PAGE_SURFACES.map((token) => base(theme, token));
  const text = settle({ ...chosen, l: theme === "light" ? Math.min(chosen.l, 45) : Math.max(chosen.l, 55) }, theme, (rgb) =>
    contrast(rgb, surface.rgb) >= LABEL_RATIO && pages.every((page) => contrast(rgb, page) >= LABEL_RATIO));
  return {
    tokens: { accent: surface.triplet, "accent-foreground": text.triplet },
    colour: { hex: rgbToHex(text.rgb), adjusted: Math.abs(hslOf(rgbToHex(text.rgb)).l - chosen.l) >= NOTICEABLE },
    surface: surface.rgb,
  };
}

/** The primary colour: fills, links and the focus ring, with the label that sits on a fill and everything the components paint with it. */
function derivePrimary(primary: string, theme: PaletteTheme, accent: Rgb): { tokens: PaletteTokens; colour: DerivedColour } {
  const chosen = hslOf(primary);
  const surfaces = [...PAGE_SURFACES.map((token) => base(theme, token)), accent];
  const under = [base(theme, "background"), base(theme, "card")];
  const tints = TINT_SURFACES.map((token) => base(theme, token));
  const light: Rgb = tripletToRgb("0 0% 98%");
  const dark = (hsl: Hsl): { triplet: string; rgb: Rgb } => withLightness({ h: hsl.h, s: Math.min(hsl.s, 80), l: 0 }, theme === "light" ? 6 : 8);
  const labelOn = (rgb: Rgb) => {
    const night = dark(chosen);
    return contrast(light, rgb) >= contrast(night.rgb, rgb) ? { triplet: "0 0% 98%", rgb: light } : night;
  };
  const holds = (rgb: Rgb): boolean => {
    for (const surface of surfaces) if (contrast(rgb, surface) < LABEL_RATIO) return false;
    for (const surface of tints) for (const [alpha, ratio] of TINTS) if (contrast(rgb, over(rgb, alpha, surface)) < ratio) return false;
    const label = labelOn(rgb);
    if (contrast(label.rgb, rgb) < LABEL_RATIO) return false;
    return under.every((surface) => contrast(label.rgb, over(rgb, 0.9, surface)) >= LABEL_RATIO);
  };
  const settled = settle(chosen, theme, holds);
  const label = labelOn(settled.rgb);
  return {
    tokens: { primary: settled.triplet, "primary-foreground": label.triplet, ring: settled.triplet },
    colour: { hex: rgbToHex(settled.rgb), adjusted: Math.abs(hslOf(rgbToHex(settled.rgb)).l - chosen.l) >= NOTICEABLE },
  };
}

/** What `palette` makes of the tokens of one theme. Only the tokens of the colours that were chosen are present: the others stay as `src/index.css` has them. */
export function derivePalette(palette: StoredPalette, theme: PaletteTheme): DerivedPalette {
  const tokens: PaletteTokens = {};
  const result: DerivedPalette = { tokens };
  let accent = base(theme, "accent");
  const secondary = normalizeHex(palette.secondary);
  if (secondary) {
    const derived = deriveAccent(secondary, theme);
    Object.assign(tokens, derived.tokens);
    accent = derived.surface;
    result.secondary = derived.colour;
  }
  const primary = normalizeHex(palette.primary);
  if (primary) {
    const derived = derivePrimary(primary, theme, accent);
    Object.assign(tokens, derived.tokens);
    result.primary = derived.colour;
  }
  return result;
}

/** A stored value of any origin (the account's settings, the device, another client) reduced to what can be used: valid colours only, in `#rrggbb`; `undefined` when none is left. */
export function sanitizePalette(value: unknown): StoredPalette | undefined {
  if (!value || typeof value !== "object") return undefined;
  const source = value as Record<string, unknown>;
  const primary = normalizeHex(source.primary);
  const secondary = normalizeHex(source.secondary);
  if (!primary && !secondary) return undefined;
  return { ...(primary ? { primary } : {}), ...(secondary ? { secondary } : {}) };
}

export function samePalette(left: StoredPalette | undefined | null, right: StoredPalette | undefined | null): boolean {
  const a = sanitizePalette(left);
  const b = sanitizePalette(right);
  return (a?.primary ?? null) === (b?.primary ?? null) && (a?.secondary ?? null) === (b?.secondary ?? null);
}

/**
 * What the first paint needs (`index.html` reads it before the app starts, from `localStorage`): the tokens of both themes, so that the page does not show the default colours
 * for a moment. Version 1.
 */
export interface PaletteMirror { v: 1; light: PaletteTokens; dark: PaletteTokens }

export function paletteMirror(palette: StoredPalette): PaletteMirror {
  return { v: 1, light: derivePalette(palette, "light").tokens, dark: derivePalette(palette, "dark").tokens };
}

const TRIPLET = /^\d{1,3}(\.\d{1,2})? \d{1,3}(\.\d{1,2})?% \d{1,3}(\.\d{1,2})?%$/;

/** A mirror read from storage, reduced to what is safe to write into a style sheet (only the five tokens, only values of the form `H S% L%`); null when there is none worth using. */
export function readPaletteMirror(raw: unknown): PaletteMirror | null {
  if (!raw || typeof raw !== "object" || (raw as { v?: unknown }).v !== 1) return null;
  const clean = (value: unknown): PaletteTokens => {
    const tokens: PaletteTokens = {};
    if (!value || typeof value !== "object") return tokens;
    for (const token of PALETTE_TOKENS) {
      const entry = (value as Record<string, unknown>)[token];
      if (typeof entry === "string" && TRIPLET.test(entry)) tokens[token] = entry;
    }
    return tokens;
  };
  const mirror = { v: 1 as const, light: clean((raw as PaletteMirror).light), dark: clean((raw as PaletteMirror).dark) };
  return Object.keys(mirror.light).length + Object.keys(mirror.dark).length > 0 ? mirror : null;
}

/**
 * The style sheet of a palette. Its selectors are more specific than the default tokens of `src/index.css` (`html:root` over `:root`, `html:root.dark` over `.dark`), so that it wins whatever
 * the order of the style sheets, and the dark rule is more specific than the light one. The screen of the first opening (`boot/splash.css`) takes the same primary colour.
 */
export function paletteCss(mirror: PaletteMirror): string {
  const declarations = (tokens: PaletteTokens) => PALETTE_TOKENS.filter((token) => tokens[token]).map((token) => `--${token}:${tokens[token]}`).join(";");
  const boot = (tokens: PaletteTokens) => [tokens.primary ? `--boot-primary:${tokens.primary}` : "", tokens["primary-foreground"] ? `--boot-primary-fg:${tokens["primary-foreground"]}` : ""].filter(Boolean).join(";");
  const rules: string[] = [];
  if (declarations(mirror.light)) rules.push(`html:root{${declarations(mirror.light)}}`);
  if (declarations(mirror.dark)) rules.push(`html:root.dark{${declarations(mirror.dark)}}`);
  if (boot(mirror.light)) rules.push(`html #boot-splash{${boot(mirror.light)}}`);
  if (boot(mirror.dark)) rules.push(`html:root.dark #boot-splash{${boot(mirror.dark)}}`);
  return rules.join("");
}

export const PALETTE_MIRROR_KEY = "narrarium-palette-css";
export const DEVICE_PALETTE_KEY = "narrarium-palette-device";
export const PALETTE_STYLE_ID = "narrarium-palette";

