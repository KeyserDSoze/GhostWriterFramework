import { vi } from "vitest";
import { FIXTURE_BOOK_UID, projectTreeOf } from "narrarium-engine/testing";
import { resetLocalWorkspaceIdentityForTests } from "@/account/deviceIdentity";
import { createProject, type ProjectPorts } from "@/project/projectActions";
import { loadBookTemplate } from "@/narrarium/bookTemplate";
import { createLocalOnlyProjectRepository } from "@/repository/repositoryService";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { inBook } from "@/repository/bookLocator";
import { buildLocalBookStructure, putCleanLocalFile, putLocalRepository, type LocalRepositoryMeta } from "@/repository/localRepository";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import { useAuthStore } from "@/store/authStore";
import { DEFAULT_SETTINGS, LOCAL_BOOK_TOKEN, resolveWorkingCopyToken, type BookEntry } from "@/types/settings";
import type { BookStructure } from "@/types/book";

/**
 * The network of these tests: every request is recorded and fails as a browser without a connection does (a `TypeError`), so a read that is meant to
 * come from the working copy in IndexedDB and goes to GitHub instead shows up both as a request and as an error.
 */
export function blockNetwork(): { requests: string[]; github: () => string[] } {
  const requests: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requests.push(url);
    throw new TypeError("Failed to fetch");
  }));
  return { requests, github: () => requests.filter((url) => /^https:\/\/(?:api\.)?github\.com\//.test(url)) };
}

/** A new workspace for each test: its repositories are apart from those of the tests before (an IndexedDB is never deleted under a connection still open). */
export async function resetLocalWorkspace(): Promise<void> {
  localStorage.clear();
  useAuthStore.setState({ user: null });
  resetLocalWorkspaceIdentityForTests();
}

export interface LocalFirstBook {
  book: BookEntry;
  branch: string;
  token: string;
  meta: LocalRepositoryMeta;
  structure: BookStructure;
}

/**
 * A book that lives only on this device: a project of one book (`books/book_001`, the entry has its `root`, `bookUid` and `projectId`), no owner, no repository,
 * the token every local book gets. `files` are book-relative (`chapters/001/chapter.md`): they are written in the book's folder.
 */
export async function createLocalOnlyBook(title = "Offline novel", files: Array<{ path: string; content: string }> = []): Promise<LocalFirstBook> {
  const library: BookEntry[] = [];
  let ownerRepository: { meta: LocalRepositoryMeta } | null = null;
  const ports: ProjectPorts = {
    books: () => library,
    async addBooks(entries) { library.push(...entries); },
    async updateBooks() {},
    async openProjectStore() { return null; },
    async createLocalRepository(owner, projectFiles) {
      const created = await createLocalOnlyProjectRepository({ book: owner, accountIdentity: localWorkspaceScope(), files: projectFiles });
      ownerRepository = { meta: created.meta };
    },
    loadTemplate: loadBookTemplate,
    now: () => new Date(),
    newId: () => crypto.randomUUID(),
  };
  const created = await createProject(ports, { storage: "local-only", title, language: "en", books: [{ title }] });
  const book = created.entries[0];
  const meta = (ownerRepository as { meta: LocalRepositoryMeta } | null)?.meta;
  if (!meta) throw new Error("The test project was not created.");
  const scope = captureRepositoryOperationScope();
  for (const file of files) await putCleanLocalFile({ repoId: meta.id, path: inBook(book, file.path), kind: "text", text: file.content, size: new TextEncoder().encode(file.content).byteLength }, scope);
  return { book, branch: book.activeBranch!, token: LOCAL_BOOK_TOKEN, meta, structure: await buildLocalBookStructure(meta, book) };
}

/** What a project keeps at its root, not in a book's folder: the tooling of the repository (the same list as the engine's `projectTreeOf`). */
const TOOLING = /^(?:README\.md|\.gitignore|\.gitattributes|package(?:-lock)?\.json|opencode\.jsonc|\.github\/|\.opencode\/|\.claude\/|\.vscode\/|reader\/|scripts\/[^/]+\.(?!md$)[^/]+$)/;

/**
 * A book linked to a GitHub repository, with its complete working copy already in IndexedDB (as after a clone). `files` are book-relative and are laid into a project
 * (`project.md`, the book in `books/book_001`) unless they already hold a `project.md`, then they are the repository's and `root` says where the book is.
 */
export async function createLinkedBookClone(input: { owner?: string; repo?: string; branch?: string; token?: string; files: Array<{ path: string; content: string }>; root?: string; bookUid?: string }): Promise<LocalFirstBook> {
  const owner = input.owner ?? "writer";
  const repo = input.repo ?? "novel";
  const branch = input.branch ?? "main";
  const inProject = input.files.some((file) => file.path === "project.md");
  // The book's own files are kept byte for byte (a test that hashes a file expects its text); only `project.md` is made.
  const projectMd = projectTreeOf({ name: "linked", files: Object.fromEntries(input.files.map((file) => [file.path, file.content])) }).files["project.md"];
  const laid = inProject ? input.files : [...input.files.map((file) => ({ path: TOOLING.test(file.path) ? file.path : `books/book_001/${file.path}`, content: file.content })), { path: "project.md", content: projectMd }];
  const root = input.root ?? (inProject ? undefined : "books/book_001");
  const bookUid = input.bookUid ?? (inProject ? undefined : FIXTURE_BOOK_UID);
  const book: BookEntry = { id: crypto.randomUUID(), owner, repo, name: repo, tokenIndex: null, bookToken: input.token, activeBranch: branch, addedAt: new Date().toISOString(), ...(root ? { root } : {}), ...(bookUid ? { bookUid } : {}) };
  const scope = captureRepositoryOperationScope();
  const meta = await putLocalRepository({ bookId: book.id, repositoryKind: "book", remoteKind: "github", owner, repo, branch, defaultBranch: branch, remoteHeadSha: "remote-head", clonedAt: new Date().toISOString(), cloneComplete: true, cloneStatus: "complete", expectedFileCount: laid.length }, scope);
  let index = 0;
  for (const file of laid) await putCleanLocalFile({ repoId: meta.id, path: file.path, kind: "text", text: file.content, baseSha: `blob-${index++}`, size: new TextEncoder().encode(file.content).byteLength }, scope);
  return { book, branch, token: input.token ?? "", meta, structure: await buildLocalBookStructure(meta, book) };
}

/**
 * A book linked to GitHub with its working copy on this device and no GitHub credential at all (no token, no connection): the pages give its services the
 * token of the working copy, which is the local one.
 */
export async function createLinkedBookWithoutCredential(input: { branch?: string; files: Array<{ path: string; content: string }> }): Promise<LocalFirstBook> {
  const linked = await createLinkedBookClone({ branch: input.branch, files: input.files });
  const token = resolveWorkingCopyToken(linked.book, DEFAULT_SETTINGS);
  if (token !== LOCAL_BOOK_TOKEN) throw new Error("The settings of the test have a GitHub credential.");
  return { ...linked, token };
}
