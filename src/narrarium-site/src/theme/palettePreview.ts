import { BASE_TOKENS, derivePalette, type DerivedPalette, type PaletteTheme, type StoredPalette } from "./palette.ts";

/**
 * What a preview of `palette` in `theme` needs: the CSS variables (`{ "--primary": "174 76% 24%", … }`: the default tokens of that theme with the ones the palette derives over them) and
 * what the derivation made of the colours. Set on an element, the variables make everything inside it draw in that theme's colours, whatever theme the page itself is in.
 */
export function previewOf(palette: StoredPalette, theme: PaletteTheme): { style: Record<string, string>; derived: DerivedPalette } {
  const derived = derivePalette(palette, theme);
  const tokens = { ...BASE_TOKENS[theme], ...derived.tokens };
  return { style: Object.fromEntries(Object.entries(tokens).map(([name, value]) => [`--${name}`, value])), derived };
}

export function previewStyle(palette: StoredPalette, theme: PaletteTheme): Record<string, string> {
  return previewOf(palette, theme).style;
}
