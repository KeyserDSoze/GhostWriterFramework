import {
  BOOK_FILE,
  BookConflictError,
  FrontmatterError,
  PROJECT_FILE,
  SAGA_FILE,
  findSagaBook,
  parseMarkdown,
  projectCommit,
  projectRootOf,
  readBookSagaLink,
  readSagaManifest,
  renderMarkdown,
  sagaManifestChanges,
  serializeProjectManifest,
  updateSagaBook,
  type RootedChange,
} from "narrarium-engine";
import type { BookEntry } from "@/types/settings";
import { ProjectWorkingCopyMissingError, openProject } from "@/project/projectActions";
import type { ProjectPorts } from "@/project/projectPorts";

/**
 * The new title of a book of a project: its `book.md`, its line in `project.md` and its volume line in `saga.md` (when it is in a saga) change in ONE commit
 * (the three never disagree), then the library's name. A title that is the same changes nothing. Nothing else of the book moves: its folder is never renamed.
 */
export type RenameOutcome =
  | { status: "done"; title: string; warning?: string }
  | { status: "unchanged"; title: string }
  | { status: "refused"; title: string; detail: string }
  | { status: "conflict"; title: string }
  | { status: "failed"; title: string; detail: string };

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export async function renameBookInProject(ports: ProjectPorts, entry: BookEntry, newTitle: string): Promise<RenameOutcome> {
  const title = newTitle.trim();
  if (!title) return { status: "refused", title: entry.name, detail: "the book needs a title" };
  if (entry.kind === "saga" || !entry.root || !entry.bookUid) return { status: "refused", title, detail: "this is not a book of a project" };
  let project;
  try {
    project = await openProject(ports, entry);
  } catch (error) {
    return error instanceof ProjectWorkingCopyMissingError ? { status: "refused", title, detail: "the project's working copy is not on this device" } : { status: "failed", title, detail: reasonOf(error) };
  }
  if (!project.manifest || !project.snapshot.projectFile) return { status: "refused", title, detail: project.problems.join("; ") || "this repository is not a project" };
  const item = project.manifest.books.find((candidate) => candidate.uid === entry.bookUid);
  if (!item) return { status: "refused", title, detail: "the project does not list this book" };
  const bookRoot = entry.root;
  const bookFile = await project.store.read(`${bookRoot}/${BOOK_FILE}`);
  if (!bookFile) return { status: "refused", title, detail: `${bookRoot}/${BOOK_FILE} was not found` };
  const document = parseMarkdown(bookFile.content);
  if (document.error) return { status: "refused", title, detail: document.error };

  const changes: RootedChange[] = [];
  try {
    if (document.frontmatter.title !== title) changes.push({ root: bookRoot, change: { path: BOOK_FILE, content: renderMarkdown({ ...document.frontmatter, title }, document.body), expectedHash: bookFile.hash } });
    if (item.title !== title) {
      const next = serializeProjectManifest({ ...project.manifest, books: project.manifest.books.map((candidate) => (candidate.uid === item.uid ? { ...candidate, title } : candidate)) });
      if (next !== project.snapshot.projectFile.content) changes.push({ root: "", change: { path: PROJECT_FILE, content: next, expectedHash: project.snapshot.projectFile.hash } });
    }
    const sagaRef = readBookSagaLink(bookFile.content).value.saga;
    const sagaItem = sagaRef ? project.manifest.sagas.find((candidate) => `saga:${candidate.uid}` === sagaRef) : undefined;
    if (sagaItem) {
      const sagaRoot = projectRootOf("saga", sagaItem.folder);
      const sagaFile = await project.store.read(`${sagaRoot}/${SAGA_FILE}`);
      const reading = sagaFile ? readSagaManifest(sagaFile.content) : null;
      const volume = reading && !reading.problems.length ? findSagaBook(reading.value, entry.bookUid) : undefined;
      if (sagaFile && reading && volume && volume.title !== title) {
        const updated = updateSagaBook(reading.value, volume.ref, { title });
        if (updated.problems.length) return { status: "refused", title, detail: updated.problems.join("; ") };
        changes.push(...sagaManifestChanges(sagaFile, updated.manifest).map((change) => ({ root: sagaRoot, change })));
      }
    }
    if (changes.length) await projectCommit(project.store, changes, `Rename the book «${item.title}» to «${title}»`);
  } catch (error) {
    if (error instanceof BookConflictError) return { status: "conflict", title };
    if (error instanceof FrontmatterError) return { status: "refused", title, detail: error.message };
    return { status: "failed", title, detail: reasonOf(error) };
  }
  if (entry.name === title) return changes.length ? { status: "done", title } : { status: "unchanged", title };
  try {
    await ports.updateBooks([{ id: entry.id, set: { name: title } }]);
  } catch (error) {
    return { status: "done", title, warning: reasonOf(error) };
  }
  return { status: "done", title };
}
