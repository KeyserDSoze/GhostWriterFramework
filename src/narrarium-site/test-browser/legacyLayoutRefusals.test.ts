import { beforeAll, describe, expect, it } from "vitest";
import { ServerRequestError } from "narrarium-engine";
import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import "@/i18n/bookStructureError";
import { BookFolderMissingError, createBrowserBookStore } from "@/autopilot/browserStore";
import { describeAutopilotError } from "@/autopilot/runtime";
import { REFUSAL_MESSAGES, RepositoryLayoutError, resolveRootOfFilesLazy } from "@/repository/repositoryLayoutError";
import type { BookEntry } from "@/types/settings";

// What the site says when a repository is not a project (a book at its root that was never migrated): the server's `legacy_layout`, the repository's refusal and an entry that no project.md has placed.

describe("a repository that is not a project is refused, in the language of the app", () => {
  beforeAll(loadAutopilotTranslations);

  it.each([["en", /book at its root and was never migrated to a project/], ["it", /libro alla radice e non è mai stato migrato a un progetto/]] as const)("maps the server's legacy_layout to a text (%s)", async (language, text) => {
    await i18n.changeLanguage(language);
    expect(describeAutopilotError(new ServerRequestError("This repository has a book at its root: it was never migrated to a project (…)", 422, "legacy_layout"))).toMatch(text);
  });

  it.each(["en", "it"] as const)("has a title and a description for the refusal of a repository without project.md (%s)", async (language) => {
    await i18n.changeLanguage(language);
    expect(i18n.t("bookStructureError.LAYOUT_NOT_A_PROJECT.title")).not.toBe("bookStructureError.LAYOUT_NOT_A_PROJECT.title");
    expect(i18n.t("bookStructureError.LAYOUT_NOT_A_PROJECT.description")).not.toBe("bookStructureError.LAYOUT_NOT_A_PROJECT.description");
  });

  it("refuses the files of a repository without project.md whatever the entry says, a book at the root and an empty repository included", async () => {
    for (const files of [[{ path: "book.md" }, { path: "chapters/001/chapter.md" }], [{ path: "README.md" }], []]) {
      for (const entry of [{}, { root: "books/book_001" }]) {
        await expect(resolveRootOfFilesLazy(files, entry)).rejects.toMatchObject({ name: "RepositoryLayoutError", code: "LAYOUT_NOT_A_PROJECT", message: REFUSAL_MESSAGES.LAYOUT_NOT_A_PROJECT });
      }
    }
    expect(new RepositoryLayoutError("LAYOUT_NOT_A_PROJECT", "x").code).toBe("LAYOUT_NOT_A_PROJECT");
  });

  it("gives an entry that no project.md has placed a store that says so, never the whole repository as the book's", async () => {
    await i18n.changeLanguage("en");
    const entry: BookEntry = { id: "b", owner: "o", repo: "r", name: "B", tokenIndex: null, addedAt: "2026-12-15T00:00:00.000Z" };
    const store = createBrowserBookStore(entry, "main");
    for (const attempt of [() => store.list(), () => store.read("book.md"), () => store.commit([{ path: "book.md", content: "x" }], "m")]) await expect(attempt()).rejects.toBeInstanceOf(BookFolderMissingError);
    expect(describeAutopilotError(new BookFolderMissingError())).toMatch(/no folder in its project yet/);
  });
});
