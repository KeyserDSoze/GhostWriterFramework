import { FIXTURE_BOOK_UID, projectTreeOf } from "narrarium-engine/testing";

/** Where the book of a test project is, and its uid: what a library entry of it says (`root`, `bookUid`). */
export const BOOK_ROOT = "books/book_001";
export const BOOK_UID = FIXTURE_BOOK_UID;
export const BOOK_ENTRY_FIELDS = { root: BOOK_ROOT, bookUid: BOOK_UID } as const;

/** The files of a book (book-relative paths) laid into a project: `project.md`, and the book in `books/book_001`. */
export function projectFilesOf(files: Record<string, string>): Record<string, string> {
  return projectTreeOf({ name: "test", files }).files;
}

/** The repository path of a book path. */
export const inBookRoot = (path: string): string => `${BOOK_ROOT}/${path}`;

/** The mock of a GitHub tree answer for these files, and a blob answer for the blob of a path (the sha of a blob is `blob:<path>`). */
export function githubTreeOf(files: Record<string, string>, size = 10): Array<{ type: "blob"; path: string; sha: string; size: number }> {
  return Object.keys(files).map((path) => ({ type: "blob" as const, path, sha: `blob:${path}`, size }));
}

/** The `project.md` of a project with one book at `BOOK_ROOT`, as a mocked GitHub repository serves it beside the files a clone test is about. */
export const PROJECT_MD = projectFilesOf({ "book.md": "---\ntitle: Test\n---\n" })["project.md"];
export const PROJECT_BLOB_SHA = "project-blob";
export const PROJECT_TREE_ENTRY = { type: "blob" as const, path: "project.md", sha: PROJECT_BLOB_SHA, size: PROJECT_MD.length };
const blobOf = (content: string) => ({ data: { encoding: "base64", content: btoa(content) } });
/** `getBlob` answering `project.md` by its sha and every other blob with `content`. */
export const blobsWithProject = (content = "book") => async ({ file_sha }: { file_sha: string }) => blobOf(file_sha === PROJECT_BLOB_SHA ? PROJECT_MD : content);
/** `getBlob` answering `project.md` at once and every other blob when `held` settles. */
export const blobsHeldBut = <T>(held: Promise<T>) => ({ file_sha }: { file_sha: string }) => (file_sha === PROJECT_BLOB_SHA ? Promise.resolve(blobOf(PROJECT_MD)) : held);
