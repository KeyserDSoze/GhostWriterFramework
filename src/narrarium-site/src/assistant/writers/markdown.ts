import { type EntityKind } from "@/narrarium/canon";
import { parseDocument, stringify } from "yaml";

export function chapterDraftNoteFrontmatter(path: string, title: string) {
  const match = /^drafts\/([^/]+)\/notes\.md$/.exec(path);
  const chapterSlug = match?.[1] ?? "unknown";
  return { type: "note", id: `note:chapter-draft:notes:${chapterSlug}`, title, scope: "chapter-draft", bucket: "notes", chapter: `chapter:${chapterSlug}`, entries: [] };
}

export function defaultNoteTitle(path: string): string {
  if (path === "notes.md") return "Book Notes";
  const match = /^drafts\/([^/]+)\/notes\.md$/.exec(path);
  return `Chapter Draft Notes ${match?.[1] ?? "unknown"}`;
}

export function parseMarkdown(raw: string): { frontmatter: Record<string, unknown>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!match) return { frontmatter: {}, body: raw };
  const doc = parseDocument(match[1]);
  return { frontmatter: (doc.toJSON() as Record<string, unknown>) ?? {}, body: match[2] };
}

export function renderMarkdown(frontmatter: Record<string, unknown>, body: string): string {
  return `---\n${stringify(frontmatter).trimEnd()}\n---\n\n${body.replace(/^\n+/, "")}`;
}

export function detectEntityKind(prompt: string): EntityKind | null {
  const lowered = prompt.toLowerCase();
  if (/(character|personaggio)/.test(lowered)) return "character";
  if (/(location|luogo)/.test(lowered)) return "location";
  if (/(faction|fazione)/.test(lowered)) return "faction";
  if (/(item|oggetto)/.test(lowered)) return "item";
  if (/(secret|segreto)/.test(lowered)) return "secret";
  if (/(timeline|event|evento)/.test(lowered)) return "timeline-event";
  return null;
}
