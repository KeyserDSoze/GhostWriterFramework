import { readProjectManifest, type ProjectManifest } from "narrarium-engine";
import { createTrackedGitHubClient } from "@/repository/githubRequest";
import type { BookEntry } from "@/types/settings";
import { entriesForPlan, type ProjectEntryBase } from "@/project/projectActions";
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
