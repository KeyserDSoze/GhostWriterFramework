import { BookConflictError, isResearchArchivePath, listResearchArchive, type ResearchArchive, type ResearchArchiveEntry } from "narrarium-engine";
import { inBook } from "@/repository/bookLocator";
import { captureImmediateMutation, commitImmediateMutation } from "@/assistant/immediateMutation";
import { LocalWorkingCopyMissingError, createBrowserBookStore } from "@/autopilot/browserStore";
import { isGitHubFileNotFoundError, readFileWithSha } from "@/github/githubClient";
import type { BookEntry } from "@/types/settings";

/**
 * The Deep Research archive of a book in this browser, for the engine (`ResearchArchive`): its reports are listed from the working copy (the snapshots
 * of `research/wikipedia/` included), read as the page reads them, and a new report is created only where nothing is — a commit of the working copy
 * that expects the file to be absent, so a report is never written over another (a name taken meanwhile is a conflict, and the engine takes the next).
 */
export function browserResearchArchive(input: { book: BookEntry; branch: string; token: string; remoteHeadSha?: string }): ResearchArchive {
  return {
    async list() {
      try {
        return (await createBrowserBookStore(input.book, input.branch).list()).map((entry) => entry.path).filter(isResearchArchivePath).sort();
      } catch (error) {
        // A book read straight from GitHub has no working copy to list: the create below still refuses a name that is taken.
        if (error instanceof LocalWorkingCopyMissingError) return [];
        throw error;
      }
    },
    async read(path) {
      try {
        const file = await readFileWithSha(input.token, input.book.owner, input.book.repo, input.branch, inBook(input.book, path));
        return { content: file.content, hash: file.sha };
      } catch (error) {
        if (isGitHubFileNotFoundError(error) || /not in the working copy|absent/i.test(error instanceof Error ? error.message : "")) return null;
        throw error;
      }
    },
    async create(path, content, message) {
      const snapshot = await captureImmediateMutation({ token: input.token, book: input.book, branch: input.branch, path, ...(input.remoteHeadSha ? { remoteHeadSha: input.remoteHeadSha } : {}) });
      if (snapshot.content !== null) throw new BookConflictError(`${path} already exists: a report is never written over another.`, path);
      try {
        await commitImmediateMutation({ token: input.token, book: input.book, branch: input.branch, snapshot, content, message });
      } catch (error) {
        if (error instanceof Error && /changed since it was read|already exists|conflict/i.test(error.message)) throw new BookConflictError(error.message, path);
        throw error;
      }
      return {};
    },
  };
}

/** Every report of a book's archive as the engine reads it (v2, v1 of before, the MCP's snapshots), the newest first. */
export async function loadResearchArchive(input: { book: BookEntry; branch: string; token: string }): Promise<ResearchArchiveEntry[]> {
  return listResearchArchive(browserResearchArchive(input));
}
