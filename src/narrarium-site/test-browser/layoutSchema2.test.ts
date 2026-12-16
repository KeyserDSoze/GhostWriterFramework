import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { detectStoreLayout, entityRoots } from "narrarium-engine";
import { createBrowserBookStore, createRepositoryBookStore } from "@/autopilot/browserStore";
import { readFileWithSha, reorderChaptersInBook, reorderParagraphsInChapter, renameParagraphWithCompanions, updateFile } from "@/github/githubClient";
import { buildLocalBookStructure, getLocalFile, listLocalFiles } from "@/repository/localRepository";
import { inBook } from "@/repository/bookLocator";
import { RepositoryLayoutError } from "@/repository/repositoryLayoutError";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import { resetLocalWorkspace } from "./helpers/localFirst";
import { BOOK_ONE, BOOK_TWO, createLayoutProjectClone, layoutProjectFiles, SAGA_ONE, SECOND_BOOK_UID, type LayoutProject } from "./helpers/layoutProject";

beforeEach(resetLocalWorkspace);

const repoPaths = async (project: LayoutProject) => (await listLocalFiles(project.meta.id)).map((file) => file.path).sort();
const textAt = async (project: LayoutProject, path: string) => (await getLocalFile(project.meta.id, path, captureRepositoryOperationScope()))?.text;

describe("a book that lives in a folder of a project (schema 2)", () => {
  it("is recognised from project.md, and each entry opens its own folder with book-relative paths", async () => {
    const project = await createLayoutProjectClone();

    const store = createRepositoryBookStore(project.one, project.branch);
    const layout = await detectStoreLayout(store);
    expect(layout.schema).toBe(2);
    expect(entityRoots(layout).map((entity) => [entity.kind, entity.root])).toEqual([["saga", SAGA_ONE], ["book", BOOK_ONE], ["book", BOOK_TWO]]);

    const first = await buildLocalBookStructure(project.meta, project.one);
    expect(first.title).toBe("Alessandro");
    expect(first.chapters.map((chapter) => [chapter.slug, chapter.path])).toEqual([["001-first", "chapters/001-first"], ["002-second", "chapters/002-second"]]);
    expect(first.chapters[0].paragraphs.map((paragraph) => paragraph.path)).toEqual(["chapters/001-first/001-opening.md"]);
    expect(first.characters.map((file) => file.path)).toEqual(["characters/alessandro.md"]);
    expect(first.rootFiles.map((file) => file.path)).not.toContain("project.md");
    expect(first.rootFiles.map((file) => file.path)).not.toContain("README.md");

    const second = await buildLocalBookStructure(project.meta, project.two);
    expect(second.title).toBe("Marta");
    expect(second.chapters.map((chapter) => chapter.path)).toEqual(["chapters/001-first"]);
    expect(second.characters.map((file) => file.path)).toEqual(["characters/marta.md"]);

    const saga = await buildLocalBookStructure(project.meta, project.saga);
    expect(saga.title).toBe("La storia dei nomi");
    expect(saga.characters.map((file) => file.path)).toEqual(["characters/marta.md"]);
  });

  it("refuses a layout it cannot read or an entry the project does not list, and writes nothing", async () => {
    const files = layoutProjectFiles();
    const newer = await createLayoutProjectClone({ files: { ...files, "project.md": files["project.md"].replace("schema_version: 2", "schema_version: 3") }, repo: "newer" });
    const before = await repoPaths(newer);
    await expect(buildLocalBookStructure(newer.meta, newer.one)).rejects.toMatchObject({ name: "RepositoryLayoutError", code: "LAYOUT_NEWER_SCHEMA" });
    expect(await repoPaths(newer)).toEqual(before);

    const broken = await createLayoutProjectClone({ files: { ...files, "project.md": "---\ntype: project\nbooks: [unclosed\n---\n" }, repo: "broken" });
    await expect(buildLocalBookStructure(broken.meta, broken.one)).rejects.toMatchObject({ code: "LAYOUT_UNREADABLE" });

    const project = await createLayoutProjectClone({ repo: "plain" });
    await expect(buildLocalBookStructure(project.meta, { root: "books/book_009" })).rejects.toBeInstanceOf(RepositoryLayoutError);
    await expect(buildLocalBookStructure(project.meta, {})).rejects.toMatchObject({ code: "LAYOUT_ROOT_UNKNOWN" });
    // A root the project does not list is not guessed; a stale root with the book's uid is corrected to where the project says the book is.
    await expect(buildLocalBookStructure(project.meta, { root: "books/book_009", bookUid: SECOND_BOOK_UID })).rejects.toMatchObject({ code: "LAYOUT_ROOT_UNKNOWN", healed: { root: BOOK_TWO, bookUid: SECOND_BOOK_UID } });

    const flat = await createLayoutProjectClone({ files: { "book.md": "---\ntitle: Flat\n---\n" }, repo: "flat" });
    await expect(buildLocalBookStructure(flat.meta, { root: BOOK_ONE })).rejects.toMatchObject({ code: "LAYOUT_NOT_A_PROJECT" });
    // A book at the root of a repository (never migrated) is not a project: it is refused whatever the entry says, and nothing is read as its book.
    await expect(buildLocalBookStructure(flat.meta, {})).rejects.toMatchObject({ code: "LAYOUT_NOT_A_PROJECT" });
  });

  it("edits a paragraph inside its book and nowhere else", async () => {
    const project = await createLayoutProjectClone();
    const structure = await buildLocalBookStructure(project.meta, project.one);
    const paragraph = structure.chapters[0].paragraphs[0];
    const files = await repoPaths(project);

    const read = await readFileWithSha(project.token, project.owner, project.repo, project.branch, inBook(project.one, paragraph.path));
    expect(read.content).toContain("He woke.");
    await updateFile(project.token, project.owner, project.repo, project.branch, inBook(project.one, paragraph.path), read.sha, read.content.replace("He woke.", "He woke late."), "Edit");

    expect(await textAt(project, `${BOOK_ONE}/${paragraph.path}`)).toContain("He woke late.");
    expect(await textAt(project, `${BOOK_TWO}/chapters/001-first/001-opening.md`)).toContain("She woke.");
    expect(await repoPaths(project)).toEqual(files);
  });

  it("reorders the chapters of one book, moves their companions, and leaves the other book and the project alone", async () => {
    const project = await createLayoutProjectClone();
    const otherBefore = await textAt(project, `${BOOK_TWO}/chapters/001-first/001-opening.md`);

    const outcome = await reorderChaptersInBook(project.token, project.owner, project.repo, project.branch, [{ slug: "002-second" }, { slug: "001-first" }], "Reorder chapters", { root: BOOK_ONE });
    expect(Object.fromEntries(outcome.remap)).toEqual({ "001-first": "002-first", "002-second": "001-second" });

    const files = await repoPaths(project);
    expect(files).toContain(`${BOOK_ONE}/chapters/001-second/chapter.md`);
    expect(files).toContain(`${BOOK_ONE}/chapters/002-first/001-opening.md`);
    expect(files).toContain(`${BOOK_ONE}/scripts/002-first/001-opening.md`);
    expect(files).not.toContain(`${BOOK_ONE}/chapters/001-first/chapter.md`);
    expect(files.some((path) => path.startsWith("chapters/") || path.startsWith("scripts/"))).toBe(false);
    // Same slug in the other book: untouched, with its own references.
    expect(files).toContain(`${BOOK_TWO}/chapters/001-first/001-opening.md`);
    expect(await textAt(project, `${BOOK_TWO}/chapters/001-first/001-opening.md`)).toBe(otherBefore);
    // References inside the moved book follow the move.
    expect(await textAt(project, `${BOOK_ONE}/chapters/001-second/001-arrival.md`)).toContain("chapters/002-first/001-opening.md and chapter:002-first");
    expect(await textAt(project, `${BOOK_ONE}/chapters/001-second/chapter.md`)).toContain("number: 1");

    const structure = await buildLocalBookStructure(project.meta, project.one);
    expect(structure.chapters.map((chapter) => chapter.slug)).toEqual(["001-second", "002-first"]);
  });

  it("reorders and renames the paragraphs of a chapter of a book under its root", async () => {
    const files = layoutProjectFiles();
    files[`${BOOK_ONE}/chapters/001-first/002-second-scene.md`] = "---\ntitle: Second scene\n---\n\nLater.\n";
    const project = await createLayoutProjectClone({ files });
    const chapter = (await buildLocalBookStructure(project.meta, project.one)).chapters[0];
    expect(chapter.paragraphs.map((paragraph) => paragraph.path)).toEqual(["chapters/001-first/001-opening.md", "chapters/001-first/002-second-scene.md"]);

    const reordered = await reorderParagraphsInChapter(project.token, project.owner, project.repo, project.branch, chapter.path, chapter.paragraphs, [chapter.paragraphs[1], chapter.paragraphs[0]], "Reorder", { root: BOOK_ONE });
    expect(reordered.paragraphs.map((paragraph) => paragraph.path)).toEqual(["chapters/001-first/001-second-scene.md", "chapters/001-first/002-opening.md"]);
    const paths = await repoPaths(project);
    expect(paths).toContain(`${BOOK_ONE}/chapters/001-first/001-second-scene.md`);
    expect(paths).toContain(`${BOOK_ONE}/scripts/001-first/002-opening.md`);
    expect(paths).toContain(`${BOOK_TWO}/chapters/001-first/001-opening.md`);

    const moved = (await buildLocalBookStructure(project.meta, project.one)).chapters[0].paragraphs[1];
    const content = (await readFileWithSha(project.token, project.owner, project.repo, project.branch, inBook(project.one, moved.path))).content;
    const renamed = await renameParagraphWithCompanions(project.token, project.owner, project.repo, project.branch, chapter.path, moved, "chapters/001-first/002-the-opening.md", content, "Rename", { root: BOOK_ONE });
    expect(renamed.paragraph.path).toBe("chapters/001-first/002-the-opening.md");
    const after = await repoPaths(project);
    expect(after).toContain(`${BOOK_ONE}/chapters/001-first/002-the-opening.md`);
    expect(after).toContain(`${BOOK_ONE}/scripts/001-first/002-the-opening.md`);
    expect(after).not.toContain(`${BOOK_ONE}/chapters/001-first/002-opening.md`);
    expect(await textAt(project, `${BOOK_TWO}/chapters/001-first/001-opening.md`)).toContain("She woke.");
  });

  it("gives the engine a store of the book alone: relative paths, writes under the root, nothing of the project", async () => {
    const project = await createLayoutProjectClone();
    const store = createBrowserBookStore(project.one, project.branch);

    const listed = (await store.list()).map((entry) => entry.path);
    expect(listed).toContain("book.md");
    expect(listed).toContain("chapters/001-first/chapter.md");
    expect(listed.some((path) => path.startsWith("books/") || path === "project.md" || path.startsWith("sagas/"))).toBe(false);
    expect((await store.read("book.md"))?.content).toContain("title: Alessandro");
    expect(await store.read("project.md")).toBeNull();
    await expect(store.read("../book_002/book.md")).rejects.toMatchObject({ code: "path_escape" });

    const note = await store.commit([{ path: "notes/first.md", content: "# First\n" }, { path: "plot.md", content: "# New plot\n", expectedHash: (await store.read("plot.md"))?.hash }], "Add a note");
    expect(note.revision).toBeTruthy();
    expect(await textAt(project, `${BOOK_ONE}/notes/first.md`)).toBe("# First\n");
    expect(await textAt(project, `${BOOK_ONE}/plot.md`)).toBe("# New plot\n");
    expect(await textAt(project, "notes/first.md")).toBeUndefined();

    const other = createBrowserBookStore(project.two, project.branch);
    expect((await other.list()).map((entry) => entry.path)).not.toContain("notes/first.md");
    const saga = createBrowserBookStore(project.saga, project.branch);
    expect((await saga.read("saga.md"))?.content).toContain("type: saga");
  });
});

describe("the entry of a book in a project", () => {
  it("is the cache of project.md: the uid wins over a folder, and an entry without either is healed only when the book is the only one", async () => {
    const { resolveEntryLayout } = await import("@/repository/repositoryLayout");
    const project = await createLayoutProjectClone();
    const layout = await detectStoreLayout(createRepositoryBookStore(project.one, project.branch));
    expect(resolveEntryLayout(layout, project.one)).toMatchObject({ ok: true, root: BOOK_ONE });
    expect(resolveEntryLayout(layout, { root: BOOK_TWO, bookUid: SECOND_BOOK_UID })).toMatchObject({ ok: true, root: BOOK_TWO });
    expect(resolveEntryLayout(layout, { root: BOOK_ONE, bookUid: SECOND_BOOK_UID })).toMatchObject({ ok: false, code: "LAYOUT_ROOT_UNKNOWN", healed: { root: BOOK_TWO } });
    expect(resolveEntryLayout(layout, { root: BOOK_ONE, bookUid: "bk-000000000000" })).toMatchObject({ ok: false, code: "LAYOUT_ROOT_UNKNOWN" });
    expect(resolveEntryLayout(layout, {})).toMatchObject({ ok: false, code: "LAYOUT_ROOT_UNKNOWN" });
    expect(resolveEntryLayout(layout, { kind: "saga" })).toMatchObject({ ok: false, healed: { root: SAGA_ONE } });
    for (const reason of ["legacy_layout", "not_a_project", "empty"] as const) expect(resolveEntryLayout({ schema: "unsupported", reason, problems: [] }, {})).toMatchObject({ ok: false, code: "LAYOUT_NOT_A_PROJECT" });
  });
});
