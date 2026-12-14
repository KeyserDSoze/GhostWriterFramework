import { type BookEntry } from "@/types/settings";

/**
 * Where the Outline page reads and saves the outline (the book's working copy: one local commit, published with the book), for a proposal of the
 * Copilot for it. Loaded with the first such proposal the author applies, undoes or compares, not with the panel.
 */
export async function outlineWorkingCopy(book: BookEntry, branch: string, journal: { by: "author" | "brainstorming"; language?: string }) {
  const [{ browserOutlineSource, outlineFilesAt }, { commitWithJournal }] = await Promise.all([import("@/outline/outlineSource"), import("@/outline/outlineJournal")]);
  const source = browserOutlineSource(book, branch);
  // A proposal applied, or taken back, is a series of the journal of the Synopsis too, in the same commit: the author's, or Brainstorming's.
  return { read: (paths: readonly string[]) => outlineFilesAt(source, paths), readOther: async (path: string) => (await source.readFiles([path]))[0]?.content ?? null, commit: (changes: Parameters<typeof commitWithJournal>[1], message: string) => commitWithJournal(source, changes, message, journal) };
}

/** Story Bible proposals use the same local working copy as the Synopsis, but do not add an outline journal entry. */
export async function bibleWorkingCopy(book: BookEntry, branch: string) {
  const { browserOutlineSource } = await import("@/outline/outlineSource");
  const source = browserOutlineSource(book, branch);
  return {
    read: async (paths: readonly string[]) => {
      const files = new Map((await source.readFiles([...paths])).map((file) => [file.path, { content: file.content, sha: file.hash }]));
      return paths.map((path) => files.get(path) ?? null);
    },
    readOther: async (path: string) => (await source.readFiles([path]))[0]?.content ?? null,
    commit: (changes: Parameters<typeof source.commit>[0], message: string) => source.commit(changes, message),
  };
}
