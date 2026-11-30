import { parseDocument, stringify } from "yaml";
import { DIRECTOR_FILE, defaultDirector, parseDirector, serializeDirector, type DirectorProfile } from "narrarium-engine";
import { mergeManagedFrontmatter } from "@/assistant/immediateMutation";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { sha256Text } from "@/repository/localRepository";
import type { BookEntry } from "@/types/settings";

/** Frontmatter keys owned by the director editor; any other key the author added is preserved. */
export const DIRECTOR_MANAGED_KEYS = [
  "type",
  "id",
  "name",
  "language",
  "persona",
  "autonomy",
  "strictness",
  "approval_score",
  "max_review_rounds",
  "priorities",
  "taste",
  "red_lines",
  "reader_weights",
] as const;

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

function frontmatterOf(raw: string | null): Record<string, unknown> {
  const match = raw ? FRONTMATTER.exec(raw) : null;
  if (!match) return {};
  const parsed = parseDocument(match[1]).toJSON() as unknown;
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
}

/**
 * The book's director (`director.md`) from the local working copy, or the defaults in the book
 * language when it is not saved yet. `hash` is the version that was read (`null` when the file does
 * not exist): hand it back to `saveDirectorProfile` as the version being edited.
 */
export async function loadDirectorProfile(input: { book: BookEntry; branch: string; language?: string; path?: string; id?: string }): Promise<{ profile: DirectorProfile; exists: boolean; hash: string | null }> {
  const path = input.path ?? DIRECTOR_FILE;
  const id = input.id ?? "director:main";
  const file = await createBrowserBookStore(input.book, input.branch).read(path);
  return file
    ? { profile: parseDirector(file.content, input.language, { path, id }), exists: true, hash: file.hash }
    : { profile: { ...defaultDirector(input.language), path, id }, exists: false, hash: null };
}

export function renderDirectorFile(profile: DirectorProfile, existing: string | null): string {
  const generated = serializeDirector(profile);
  const match = FRONTMATTER.exec(generated)!;
  const managed = frontmatterOf(generated);
  const frontmatter = mergeManagedFrontmatter(frontmatterOf(existing), managed, DIRECTOR_MANAGED_KEYS);
  return `---\n${stringify(frontmatter).trimEnd()}\n---\n\n${match[2].trim()}\n`;
}

/**
 * Save the director as one local commit, refusing to overwrite a concurrent change. `expectedHash` is
 * the version the author edited (`loadDirectorProfile`, `null` when the file did not exist): a change
 * made since then is refused with a `BookConflictError`. Without it the version read now is replaced.
 * Returns the hash of the saved version, the one to expect next.
 */
export async function saveDirectorProfile(input: { book: BookEntry; branch: string; profile: DirectorProfile; expectedHash?: string | null; path?: string }): Promise<{ hash: string | null }> {
  const store = createBrowserBookStore(input.book, input.branch);
  const path = input.path ?? DIRECTOR_FILE;
  const existing = await store.read(path);
  const content = renderDirectorFile(input.profile, existing?.content ?? null);
  if (existing?.content === content) return { hash: existing.hash };
  const expectedHash = input.expectedHash === undefined ? existing?.hash ?? null : input.expectedHash;
  await store.commit([{ path, content, expectedHash }], `${existing ? "Update" : "Add"} director`);
  return { hash: await sha256Text(content) };
}
