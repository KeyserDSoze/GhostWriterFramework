import { stringify } from "yaml";
import { inRoot } from "@/repository/bookLocator";
import { slugifyAny } from "narrarium/slug";
import { createFile } from "@/github/githubClient";

/** A note title in a script with no Latin reading gets `note` and a stable code, so two such notes never share a file. */
export function slugifyNote(value: string): string {
  return slugifyAny(value, "note", true).slice(0, 60);
}

function renderMarkdown(frontmatter: Record<string, unknown>, body: string): string {
  return `---\n${stringify(frontmatter).trimEnd()}\n---\n\n${body.replace(/^\n+/, "").trimEnd()}\n`;
}

export interface CreateNoteInput {
  title: string;
  body: string;
}

export interface CreatedNote {
  path: string;
  slug: string;
  title: string;
}

/** Create a quick personal note as notes/<slug>.md. */
export async function createNote(
  token: string,
  owner: string,
  repo: string,
  branch: string,
  input: CreateNoteInput & { root?: string },
): Promise<CreatedNote> {
  const title = input.title.trim() || "Untitled note";
  const base = slugifyNote(title);
  const now = new Date().toISOString();
  const slug = `${now.slice(0, 10)}-${base}`;
  const path = `notes/${slug}.md`;
  const frontmatter = {
    type: "note",
    id: `note:${slug}`,
    title,
    createdAt: now,
    updatedAt: now,
  };
  await createFile(token, owner, repo, branch, inRoot(input.root ?? "", path), renderMarkdown(frontmatter, input.body), `Add note: ${title}`);
  return { path, slug, title };
}

export function renderNoteMarkdown(frontmatterRaw: string, body: string): string {
  return frontmatterRaw.trim() ? `---\n${frontmatterRaw.trim()}\n---\n\n${body.replace(/^\n+/, "")}` : body;
}

export function updateNoteFrontmatterField(frontmatterRaw: string, field: string, value: string): string {
  if (!frontmatterRaw.trim()) return frontmatterRaw;
  const regex = new RegExp(`^${field}:.*$`, "m");
  const escaped = JSON.stringify(value);
  if (regex.test(frontmatterRaw)) return frontmatterRaw.replace(regex, `${field}: ${escaped}`);
  return `${frontmatterRaw.trim()}\n${field}: ${escaped}`;
}
