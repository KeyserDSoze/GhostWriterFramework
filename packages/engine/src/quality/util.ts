/**
 * Small helpers the modules of the quality engine share. Internal: `quality/index.ts` does not export them.
 */

/** cyrb53: a fast, well-mixed 53-bit hash of a string (not cryptographic), the same on every platform. */
export function cyrb53(text: string, seed = 0): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** A positive integer below 2^31 that is always the same for the same text: a version derived from content. */
export function hashNumber(text: string): number {
  return (cyrb53(text, 0x2f6b) % 2_147_483_646) + 1;
}

/** Whether a value is a mapping of keys (not a list, not null). */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Text as written (a string, or a number or a switch as text), trimmed; `""` for anything else. */
export function textOf(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return String(value);
  return "";
}

/** At most `max` characters, with an ellipsis when it was cut. */
export function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function enumKey(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_-]+/g, "_");
}

/** A value of a closed list whatever its case and separators (`Needs Context`, `verify-and-propose`), as the list writes it; `null` when it is none. */
export function enumOf<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const key = enumKey(value);
  return allowed.find((entry) => enumKey(entry) === key) ?? null;
}

/** Each value once, in the order first seen. */
export function unique<T>(values: Iterable<T>): T[] {
  return [...new Set(values)];
}

/** A list of short texts: a list of scalars, or one text with commas; `null` for what cannot be one. */
export function textList(value: unknown): string[] | null {
  if (value === undefined || value === null) return [];
  if (typeof value === "string") return value.split(",").map((entry) => entry.trim()).filter(Boolean);
  if (!Array.isArray(value)) return null;
  const list: string[] = [];
  for (const entry of value) {
    const text = textOf(entry);
    if (text) list.push(text);
  }
  return list;
}

/** A JSON text of the value with the keys of every object sorted and `undefined` left out: two values are the same when their canonical texts are. */
export function canonical(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => [key, sortKeys(value[key])]));
}

/** Words of a text for a comparison that ignores case, accents, punctuation and spacing. */
export function comparableWords(text: string): string {
  return (text ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
