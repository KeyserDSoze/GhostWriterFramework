/**
 * Colour maths the palette of the author needs, written the way `test/themeContrast.test.mjs` does it (colours are rounded to 8 bits exactly like the browser does when it
 * paints), so that a colour this module calls readable is the one that test would call readable.
 */
export type Rgb = [number, number, number];
export interface Hsl { h: number; s: number; l: number }

/** `#rrggbb` (lowercase), the only form a palette stores; `#rgb` is accepted when it is typed. Anything else gives null. */
export function normalizeHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().toLowerCase();
  const long = /^#([0-9a-f]{6})$/.exec(text);
  if (long) return `#${long[1]}`;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text);
  return short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}` : null;
}

export function hexToRgb(hex: string): Rgb {
  const normal = normalizeHex(hex);
  if (!normal) throw new Error(`"${hex}" is not a colour`);
  return [1, 3, 5].map((index) => parseInt(normal.slice(index, index + 2), 16)) as Rgb;
}

export function rgbToHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((value) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0")).join("")}`;
}

export function rgbToHsl([r, g, b]: Rgb): Hsl {
  const red = r / 255;
  const green = g / 255;
  const blue = b / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  const delta = max - min;
  if (delta === 0) return { h: 0, s: 0, l: lightness * 100 };
  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  let hue: number;
  if (max === red) hue = ((green - blue) / delta) % 6;
  else if (max === green) hue = (blue - red) / delta + 2;
  else hue = (red - green) / delta + 4;
  return { h: (hue * 60 + 360) % 360, s: saturation * 100, l: lightness * 100 };
}

export function hslToRgb(h: number, s: number, l: number): Rgb {
  const saturation = s / 100;
  const lightness = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = saturation * Math.min(lightness, 1 - lightness);
  const f = (n: number) => lightness - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)].map((value) => Math.round(value * 255)) as Rgb;
}

/** `"174 76% 24%"`, the way the tokens of `src/index.css` are written; two decimals at most, which is enough for a colour to come back as the very colour that was chosen. */
export function formatTriplet({ h, s, l }: Hsl): string {
  const number = (value: number) => String(Math.round(value * 100) / 100);
  return `${number(h)} ${number(s)}% ${number(l)}%`;
}

export function parseTriplet(value: string): Hsl | null {
  const match = /^\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%\s*$/.exec(value);
  return match ? { h: Number(match[1]), s: Number(match[2]), l: Number(match[3]) } : null;
}

export function tripletToRgb(value: string): Rgb {
  const parsed = parseTriplet(value);
  if (!parsed) throw new Error(`"${value}" is not an "H S% L%" triplet`);
  return hslToRgb(parsed.h, parsed.s, parsed.l);
}

const channel = (value: number): number => {
  const v = value / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

export const luminance = ([r, g, b]: Rgb): number => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

/** The WCAG contrast ratio of two colours. */
export function contrast(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** `top` painted at `alpha` over the opaque `bottom` (Tailwind's `bg-x/15`). */
export function over(top: Rgb, alpha: number, bottom: Rgb): Rgb {
  return top.map((value, index) => Math.round(value * alpha + bottom[index] * (1 - alpha))) as Rgb;
}
