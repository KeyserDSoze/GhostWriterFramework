import { parseDocument } from "yaml";

/** A markdown file with a YAML frontmatter, taken apart without losing the frontmatter's comments or the keys a page does not know: the pages that edit one field of a file use it. */
export interface MarkdownDoc {
  frontmatter: Record<string, unknown>;
  body: string;
  /** The frontmatter is there and cannot be read: the file is never rewritten over it. */
  unreadable: boolean;
}

export function splitMarkdown(raw: string): { header: string | null; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  return match ? { header: match[1], body: match[2].replace(/^\s*\n/, "") } : { header: null, body: raw };
}

export function readMarkdownDoc(raw: string | null): MarkdownDoc {
  if (raw === null) return { frontmatter: {}, body: "", unreadable: false };
  const { header, body } = splitMarkdown(raw);
  if (header === null) return { frontmatter: {}, body, unreadable: false };
  const doc = parseDocument(header);
  if (doc.errors.length) return { frontmatter: {}, body, unreadable: true };
  const value = doc.toJSON() as unknown;
  return { frontmatter: value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}, body, unreadable: false };
}

/** The file with `set` written into its frontmatter (a key with `null` is removed) and `body` as its body; the other keys and the comments stay as they are. */
export function writeMarkdownDoc(raw: string | null, set: Record<string, string | null>, body: string): string {
  const header = raw === null ? null : splitMarkdown(raw).header;
  const doc = parseDocument(header ?? "");
  for (const [key, value] of Object.entries(set)) {
    if (value === null) doc.delete(key);
    else doc.set(key, value);
  }
  const head = doc.toString({ lineWidth: 0 }).trimEnd();
  return `---\n${head}\n---\n\n${body.trim()}\n`;
}
