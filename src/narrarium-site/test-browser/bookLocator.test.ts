import { describe, expect, it } from "vitest";
import { bookCacheKey, bookLocatorOf, bookPathOf, bookPathsOf, bookRoot, inBook, isInBookFolder, inBookDir, inProject, inRoot, serverLayoutOf } from "@/repository/bookLocator";

describe("the book locator", () => {
  it("is the identity for a book at the root of its repository, whatever the path", () => {
    for (const book of [{}, { root: "" }, undefined, null]) {
      expect(inBook(book, "chapters/001-a/chapter.md")).toBe("chapters/001-a/chapter.md");
      expect(inBook(book, "chapters/001-a/")).toBe("chapters/001-a/");
      expect(inBook(book, "")).toBe("");
      expect(inBookDir(book, "chapters/")).toBe("chapters/");
      expect(bookRoot(book)).toBe("");
    }
    expect(bookPathOf({}, "audit/book.md")).toBe("audit/book.md");
    expect(bookPathsOf({ root: "" }, ["a.md", "b/c.md"])).toEqual(["a.md", "b/c.md"]);
    expect(bookCacheKey({ owner: "o", repo: "r" })).toBe("o/r");
    expect(bookLocatorOf({ owner: "o", repo: "r" }, "main")).toEqual({ owner: "o", repo: "r", branch: "main", root: "" });
  });

  it("maps a book path under the root and back, and keeps two books of one repository apart", () => {
    const one = { owner: "o", repo: "r", root: "books/book_001" };
    const two = { owner: "o", repo: "r", root: "books/book_002" };
    expect(inBook(one, "chapters/001-a/chapter.md")).toBe("books/book_001/chapters/001-a/chapter.md");
    expect(inBookDir(one, "chapters/")).toBe("books/book_001/chapters/");
    expect(inRoot("sagas/saga_001", "saga.md")).toBe("sagas/saga_001/saga.md");
    expect(bookPathOf(one, "books/book_001/book.md")).toBe("book.md");
    expect(bookPathOf(one, "books/book_0011/book.md")).toBeNull();
    expect(bookPathOf(one, "project.md")).toBeNull();
    expect(bookPathsOf(one, ["project.md", "books/book_001/book.md", "books/book_002/book.md", "books/book_001/chapters/x/chapter.md"])).toEqual(["book.md", "chapters/x/chapter.md"]);
    expect(bookCacheKey(one)).not.toBe(bookCacheKey(two));
    expect(bookCacheKey(one)).toBe("o/r#books/book_001");
    expect(bookLocatorOf(one, "main")).toEqual({ owner: "o", repo: "r", branch: "main", root: "books/book_001" });
  });

  it("refuses a path that could leave the root, and a root that is not a safe folder", () => {
    const book = { root: "books/book_001" };
    expect(() => inBook(book, "../book_002/book.md")).toThrow();
    expect(() => inBook(book, "/etc/passwd")).toThrow();
    expect(() => inBook(book, ".git/config")).toThrow();
    expect(() => inBook({ root: "../x" }, "book.md")).toThrow();
    expect(() => inBook({ root: "books/book_001/" }, "book.md")).toThrow();
  });

  it("leaves the files of the project itself where they are", () => {
    expect(inProject("project.md")).toBe("project.md");
    expect(inProject("sagas/saga_001/saga.md")).toBe("sagas/saga_001/saga.md");
  });

  it("tells the server where a book lives, and nothing for a book at the root", () => {
    expect(serverLayoutOf({ id: "a" })).toEqual({});
    expect(serverLayoutOf({ id: "a", root: "", projectId: "a" })).toEqual({});
    expect(serverLayoutOf({ id: "b", root: "books/book_002", projectId: "a", bookUid: "bk-b" })).toEqual({ root: "books/book_002", projectId: "a", bookUid: "bk-b" });
    expect(serverLayoutOf({ id: "a", root: "books/book_001", projectId: "a" })).toEqual({ root: "books/book_001" });
  });
});

describe("a folder of the book among the paths of a repository", () => {
  it("is looked for under the book's root, and a sibling's folder is not the book's", () => {
    const book = { root: "books/book_001" };
    expect(isInBookFolder(book, "books/book_001/drafts/001/a.md", "drafts/")).toBe(true);
    expect(isInBookFolder(book, "books/book_002/drafts/001/a.md", "drafts/")).toBe(false);
    expect(isInBookFolder(book, "drafts/001/a.md", "drafts/")).toBe(false);
    expect(isInBookFolder({}, "drafts/001/a.md", "drafts/")).toBe(true);
  });
});
