import { describe, expect, it } from "vitest";
import { newProjectManifest, readProjectManifest, serializeProjectManifest } from "narrarium-engine";
import { ProjectConnectError, connectToLibrary, entriesForRepository } from "@/project/projectConnect";

// Connecting a repository the person picked: what its project.md says decides what is added; a project.md that cannot be used is never a book at the root.

const options = () => { let n = 0; return { newId: () => `id-${++n}`, now: new Date("2026-12-14T10:00:00.000Z") }; };
const base = { owner: "ada", repo: "names", tokenIndex: null };

describe("entriesForRepository", () => {
  it("a repository without project.md is the one entry of the old layout", () => {
    expect(entriesForRepository({ manifest: null, problems: [] }, { name: "names" }, base, options())).toMatchObject([{ id: "id-1", name: "names", owner: "ada", repo: "names" }]);
  });

  it("a project connects every book it lists, sharing the repository", () => {
    const manifest = readProjectManifest(serializeProjectManifest({ ...newProjectManifest({ title: "Names", language: "en" }), books: [{ uid: "bk-aaaaaaaa", folder: "book_001", title: "Alessandro", addedAt: "2026-12-01T00:00:00.000Z" }] })).manifest!;
    const entries = entriesForRepository({ manifest, problems: [] }, { name: "names" }, base, options());
    expect(entries).toMatchObject([{ name: "Alessandro", root: "books/book_001", projectId: "id-1", bookUid: "bk-aaaaaaaa" }]);
  });

  it("a project.md that cannot be used (a newer schema, unreadable) is refused, not connected as a book at the root", () => {
    expect(() => entriesForRepository({ manifest: null, problems: ["project.md has a newer schema"] }, { name: "names" }, base, options())).toThrow(ProjectConnectError);
  });

  it("a project that lists nothing has nothing to connect", () => {
    const manifest = newProjectManifest({ title: "Names", language: "en" });
    expect(() => entriesForRepository({ manifest, problems: [] }, { name: "names" }, base, options())).toThrow(ProjectConnectError);
  });
});

describe("connectToLibrary", () => {
  const entry = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id, owner: "Ada", repo: "Names", tokenIndex: null, addedAt: "2026-12-01T00:00:00.000Z", ...extra }) as never;

  it("a repository that is not in the library adds every entry as it is", () => {
    const entries = [entry("n1", { root: "books/book_001", bookUid: "bk-aaaaaaaa" })];
    expect(connectToLibrary([entry("other", { repo: "Other" })], entries)).toEqual({ added: entries, existing: [] });
  });

  it("a repository the library has adds only the book it lacks, into the project that owns the working copy", () => {
    const library = [entry("a", { root: "books/book_001", bookUid: "bk-aaaaaaaa", tokenIndex: 2 })];
    const found = [entry("n1", { owner: "ada", repo: "names", root: "books/book_001", bookUid: "bk-aaaaaaaa" }), entry("n2", { owner: "ada", repo: "names", root: "books/book_002", bookUid: "bk-bbbbbbbb" })];
    const result = connectToLibrary(library, found);
    expect(result.existing.map((book) => book.id)).toEqual(["a"]);
    expect(result.added).toMatchObject([{ id: "n2", bookUid: "bk-bbbbbbbb", projectId: "a", tokenIndex: 2, owner: "Ada", repo: "Names" }]);
  });

  it("a repository of the old layout that the library has adds nothing", () => {
    expect(connectToLibrary([entry("a")], [entry("n1")]).added).toEqual([]);
  });
});
