import { rgbToHex, tripletToRgb } from "./colour.ts";
import { BASE_TOKENS } from "./palette.ts";

/**
 * The ready-made colours the picker of Settings › Appearance offers, as `#rrggbb`: deep enough to be read as text on the light page as they are (the dark theme shows them lighter),
 * far enough apart on the colour wheel to be told apart. Their names are words (`appearance.presets.<id>`): a colour is never only its colour.
 */
export const COLOUR_PRESETS = [
  { id: "teal", hex: "#0f766e" },
  { id: "sky", hex: "#0369a1" },
  { id: "blue", hex: "#1d4ed8" },
  { id: "indigo", hex: "#4338ca" },
  { id: "violet", hex: "#6d28d9" },
  { id: "pink", hex: "#be185d" },
  { id: "red", hex: "#b91c1c" },
  { id: "orange", hex: "#c2410c" },
  { id: "amber", hex: "#b45309" },
  { id: "green", hex: "#15803d" },
  { id: "lime", hex: "#4d7c0f" },
  { id: "slate", hex: "#475569" },
] as const;

export type ColourPresetId = (typeof COLOUR_PRESETS)[number]["id"];

/** What the swatch of a colour that is not chosen shows: the default colour of the light theme (the primary colour, and the colour of what is highlighted). */
export const DEFAULT_PRIMARY_HEX = rgbToHex(tripletToRgb(BASE_TOKENS.light.primary));
export const DEFAULT_SECONDARY_HEX = rgbToHex(tripletToRgb(BASE_TOKENS.light["accent-foreground"]));
