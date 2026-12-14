import { addBookToProject, addSagaToProject, newProjectManifest, serializeProjectManifest } from "narrarium-engine";
import { FIXTURE_BOOK_UID, FIXTURE_NOW, FIXTURE_SAGA_UID, sagaTree, templateTree } from "narrarium-engine/testing";
import { putCleanLocalFile, putLocalRepository, type LocalRepositoryMeta } from "@/repository/localRepository";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import type { BookEntry } from "@/types/settings";

export const SECOND_BOOK_UID = "bk-7g8h9i0j1k2l";
export const BOOK_ONE = "books/book_001";
export const BOOK_TWO = "books/book_002";
export const SAGA_ONE = "sagas/saga_001";

const prefix = (root: string, files: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(files).map(([path, text]) => [`${root}/${path}`, text]));

/**
 * A schema-2 repository built by hand (what WP6 will make): `project.md`, the tooling of the repository, two books and a saga folder. The two books have a
 * chapter of the same slug on purpose: whatever touches one must not touch the other.
 */
export function layoutProjectFiles(): Record<string, string> {
  const template = templateTree().files;
  const bookOne: Record<string, string> = {};
  for (const [path, text] of Object.entries(template)) {
    if (/^(README\.md|\.gitignore|package\.json|manuscript\.yaml|opencode\.jsonc|\.opencode\/|\.claude\/|\.vscode\/|\.github\/|reader\/|scripts\/(?!.*\.md$))/.test(path)) continue;
    bookOne[path] = path === "book.md" ? text.replace("title: Alessandro", `title: Alessandro\nuid: ${FIXTURE_BOOK_UID}`) : text;
  }
  bookOne["chapters/002-second/chapter.md"] = "---\ntitle: The second name\nnumber: 2\nuid: ch-bbbbbbbbbbbb\n---\n\nAnother chapter.\n";
  bookOne["chapters/002-second/001-arrival.md"] = "---\ntitle: Arrival\n---\n\nShe arrived. See chapters/001-first/001-opening.md and chapter:001-first.\n";
  const bookTwo: Record<string, string> = {
    "book.md": `---\ntitle: Marta\nlanguage: it\nuid: ${SECOND_BOOK_UID}\n---\n\nThe second book.\n`,
    "chapters/001-first/chapter.md": "---\ntitle: Marta's first\nnumber: 1\n---\n\nMarta.\n",
    "chapters/001-first/001-opening.md": "---\ntitle: Marta opens\n---\n\nShe woke. See chapters/001-first/001-opening.md and chapter:001-first.\n",
    "characters/marta.md": "---\nname: Marta\n---\n\nThe second girl.\n",
  };
  const saga = Object.fromEntries(Object.entries(sagaTree().files).filter(([path]) => !/^(README\.md|\.github\/)/.test(path)));

  let manifest = newProjectManifest({ title: "La storia dei nomi", language: "it" });
  manifest = addBookToProject(manifest, { title: "Alessandro", uid: FIXTURE_BOOK_UID }, FIXTURE_NOW).manifest;
  manifest = addBookToProject(manifest, { title: "Marta", uid: SECOND_BOOK_UID }, FIXTURE_NOW).manifest;
  manifest = addSagaToProject(manifest, { title: "La storia dei nomi", uid: FIXTURE_SAGA_UID }, FIXTURE_NOW).manifest;

  return {
    "project.md": serializeProjectManifest(manifest),
    "README.md": "# La storia dei nomi\n",
    ".github/workflows/ci.yml": "name: ci\n",
    "reader/.env": "NARRARIUM_BOOK_ROOT=../books/book_001\n",
    "package.json": '{ "name": "names" }\n',
    ...prefix(BOOK_ONE, bookOne),
    ...prefix(BOOK_TWO, bookTwo),
    ...prefix(SAGA_ONE, saga),
  };
}

export interface LayoutProject {
  owner: string;
  repo: string;
  branch: string;
  token: string;
  meta: LocalRepositoryMeta;
  /** The first book owns the working copy; the second book and the saga share it through `projectId`. */
  one: BookEntry;
  two: BookEntry;
  saga: BookEntry;
}

/** The project as a working copy on this device (as after a clone), with the three library entries that point into it. */
export async function createLayoutProjectClone(input: { files?: Record<string, string>; owner?: string; repo?: string; branch?: string; token?: string } = {}): Promise<LayoutProject> {
  const owner = input.owner ?? "writer";
  const repo = input.repo ?? "names";
  const branch = input.branch ?? "main";
  const token = input.token ?? "ghp_real_token";
  const files = input.files ?? layoutProjectFiles();
  const entry = (patch: Partial<BookEntry> & Pick<BookEntry, "name">): BookEntry => ({ id: crypto.randomUUID(), owner, repo, tokenIndex: null, bookToken: token, activeBranch: branch, addedAt: new Date().toISOString(), ...patch });
  const one = entry({ name: "Alessandro", root: BOOK_ONE, bookUid: FIXTURE_BOOK_UID });
  const two = entry({ name: "Marta", root: BOOK_TWO, bookUid: SECOND_BOOK_UID, projectId: one.id });
  const saga = entry({ name: "La storia dei nomi", root: SAGA_ONE, kind: "saga", bookUid: FIXTURE_SAGA_UID, projectId: one.id });
  const scope = captureRepositoryOperationScope();
  const meta = await putLocalRepository({ bookId: one.id, repositoryKind: "book", remoteKind: "github", owner, repo, branch, defaultBranch: branch, remoteHeadSha: "remote-head", clonedAt: new Date().toISOString(), cloneComplete: true, cloneStatus: "complete", expectedFileCount: Object.keys(files).length }, scope);
  let index = 0;
  for (const [path, text] of Object.entries(files)) await putCleanLocalFile({ repoId: meta.id, path, kind: "text", text, baseSha: `blob-${index++}`, size: new TextEncoder().encode(text).byteLength }, scope);
  return { owner, repo, branch, token, meta, one, two, saga };
}
