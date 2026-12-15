import { readProjectManifest, type ProjectManifest } from "narrarium-engine";
import { createTrackedGitHubClient } from "@/repository/githubRequest";
import type { BookEntry } from "@/types/settings";
import { entriesForPlan, entryBaseOf, type ProjectEntryBase } from "@/project/projectActions";
import { projectKeyOf, projectOwnerEntry } from "@/project/projectCatalog";
import { entitiesOfManifest } from "@/project/projectLibrary";

/**
 * Connecting a repository that is a Narrarium project to the library (what the page that adds a book does for «an existing repository»): its `project.md` is read
 * on GitHub, and every book and saga it lists gets an entry that shares the repository. A repository with no `project.md` is a repository of the old layout (a book
 * at its root) and is connected as the single entry it always was.
 */

/** `project.md` of the repository's branch, read whole; `null` when it has none (404) or it cannot be used (`problems`). */
export async function fetchRepositoryProject(input: { token: string; owner: string; repo: string; branch: string; signal?: AbortSignal }): Promise<{ manifest: ProjectManifest | null; problems: string[] }> {
  const octokit = createTrackedGitHubClient(input.token);
  try {
    const { data } = await octokit.rest.repos.getContent({ owner: input.owner, repo: input.repo, path: "project.md", ref: input.branch, mediaType: { format: "raw" }, request: { signal: input.signal } });
    const text = typeof data === "string" ? data : data instanceof ArrayBuffer ? new TextDecoder().decode(data) : null;
    const reading = readProjectManifest(text);
    return { manifest: reading.manifest, problems: reading.problems };
  } catch (error) {
    if ((error as { status?: number }).status === 404) return { manifest: null, problems: [] };
    throw error;
  }
}

/** The entries of every book and saga a manifest lists, for a repository connected to the library: the first entry owns the working copy. */
export function entriesForConnectedProject(manifest: ProjectManifest, base: ProjectEntryBase, options: { newId: () => string; now: Date }): BookEntry[] {
  return entriesForPlan(entitiesOfManifest(manifest), base, { projectTitle: manifest.title, newId: options.newId, now: options.now });
}

/** A repository that cannot be connected as it is: its `project.md` cannot be used (unreadable, a newer schema) or lists nothing. `problems` are in English. */
export class ProjectConnectError extends Error {
  constructor(readonly problems: string[]) {
    super(`This repository cannot be connected: ${problems.join("; ")}.`);
    this.name = "ProjectConnectError";
  }
}

/**
 * The entries of a repository picked to be connected, from what `fetchRepositoryProject` read: a project's books and sagas, or (no `project.md`) the one entry of the
 * old layout. A `project.md` that cannot be used is never taken for a book at the root, and a project that lists nothing has nothing to connect.
 */
export function entriesForRepository(found: { manifest: ProjectManifest | null; problems: string[] }, repository: { name: string }, base: ProjectEntryBase, options: { newId: () => string; now: Date }): BookEntry[] {
  if (!found.manifest && found.problems.length) throw new ProjectConnectError(found.problems);
  if (!found.manifest) return [{ ...base, id: options.newId(), name: repository.name, addedAt: options.now.toISOString() } as BookEntry];
  const entries = entriesForConnectedProject(found.manifest, base, options);
  if (!entries.length) throw new ProjectConnectError(["project.md lists no book and no saga"]);
  return entries;
}

const sameRepository = (left: { owner: string; repo: string }, right: { owner: string; repo: string }) => Boolean(left.owner && left.repo) && left.owner.toLowerCase() === right.owner.toLowerCase() && left.repo.toLowerCase() === right.repo.toLowerCase();

/**
 * What a repository that the library already has adds to it: only the books and sagas it lacks, as entries of the project that already owns the working copy
 * (one repository is one working copy: connecting it again never makes a second one). `existing` are the library's entries of that repository, `added` the new ones;
 * a repository that is not in the library yet adds every entry as it is.
 */
export function connectToLibrary(books: readonly BookEntry[], entries: readonly BookEntry[]): { added: BookEntry[]; existing: BookEntry[] } {
  const existing = books.filter((book) => entries.some((entry) => sameRepository(book, entry)));
  if (!existing.length) return { added: [...entries], existing: [] };
  const owner = projectOwnerEntry(existing, projectKeyOf(existing[0])) ?? existing[0];
  const known = (entry: BookEntry) => existing.some((book) => (book.kind === "saga") === (entry.kind === "saga") && (entry.bookUid && book.bookUid ? book.bookUid === entry.bookUid : (book.root ?? "") === (entry.root ?? "")));
  const added = entries.filter((entry) => !known(entry)).map((entry) => ({ ...entry, ...entryBaseOf(owner), projectId: projectKeyOf(owner) }) as BookEntry);
  return { added, existing };
}
