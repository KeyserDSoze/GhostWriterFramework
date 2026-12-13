import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBookStore } from "narrarium-engine/testing";
import { parseDirector } from "narrarium-engine";

// The director profiles with the Copilot: creating, duplicating, choosing and deleting a profile are reviewed proposals (the choice is an edit of book.md),
// a broken file is never proposed over, and autonomy «full» is proposed only when the author asked for it, with a warning.

const files = vi.hoisted(() => ({ store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore> }));
vi.mock("@/github/githubClient", async (importOriginal) => {
  const { RepositoryError } = await import("@/repository/repositoryError");
  return {
    ...(await importOriginal<typeof import("@/github/githubClient")>()),
    readFileWithSha: vi.fn(async (_token: string, _owner: string, _repo: string, _branch: string, path: string) => {
      const file = await files.store.read(path);
      if (!file) throw new RepositoryError(`${path} was not found.`, "not-found", "read", 404);
      return { content: file.content, sha: file.hash };
    }),
  };
});

import { parseAppRoute, type LoadedWriterContext } from "@/assistant/context";
import { isValidAssistantActionShape } from "@/assistant/actionValidation";
import { asksForFullAutonomy, directorPage, resolveDirector, selectedDirectorBook, selectedDirectorId } from "@/assistant/pages/director";
import { teamHubPage } from "@/assistant/pages/teamHub";
import type { PageEnv } from "@/assistant/pages/types";
import type { BookStructure } from "@/types/book";
import { DEFAULT_SETTINGS, type AppSettings, type BookEntry } from "@/types/settings";

const BOOK = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, addedAt: "now" } as BookEntry;
const SETTINGS = { ...DEFAULT_SETTINGS, ui: { ...DEFAULT_SETTINGS.ui, language: "en" } } as AppSettings;

const MARTA = "---\ntype: director\nid: director:custom:marta\nname: Marta\nlanguage: en\npersona: Exacting.\nautonomy: ask-always\nstrictness: 9\napproval_score: 8\nmax_review_rounds: 2\n---\n\nShe wants tension.\n";
const BOOK_MD = "---\ntype: book\ntitle: The Glass Harbor\nghostwriter: noir\n# kept\nlanguage: en\n---\n\nA harbor novel.\n";

function structure(patch: Partial<BookStructure> = {}): BookStructure {
  return {
    title: "The Glass Harbor",
    language: "en",
    directorProfileId: "director:main",
    directorProfiles: [{ id: "director:custom:marta", slug: "marta", path: "directors/marta.md", name: "Marta" }],
    chapters: [],
    ghostwriters: [],
    readerPersonas: [],
    ...patch,
  } as unknown as BookStructure;
}

function env(patch: Partial<PageEnv> = {}, shape: Partial<BookStructure> = {}): PageEnv {
  const loaded = { route: parseAppRoute("/app/books/book-1/director"), book: BOOK, structure: structure(shape), chapter: null, paragraph: null, title: "Page", summary: "", availableFiles: [], relevantFiles: [], loadedFilePaths: [], noteTargetPath: null, branch: "main", branchReady: true } as unknown as LoadedWriterContext;
  return { settings: SETTINGS, book: BOOK, branch: "main", token: "local", structure: loaded.structure!, context: loaded, prompt: "x", italian: false, view: null, accountScope: null, ...patch };
}

type Proposal = { kind: string; text: string; message: { text: string; action: { updates: Array<{ path: string; content: string | null }>; sourceRevisions: Record<string, string | null>; review: { rows: Array<{ id: string; name: string; change: string; from?: string; to?: string; fields?: string[] }> } } } };
const tool = (id: string) => directorPage.tools.find((entry) => entry.id === id)!;
const run = async (id: string, args: unknown, patch: Partial<PageEnv> = {}, shape: Partial<BookStructure> = {}) => (await tool(id).run(args as never, env(patch, shape))) as unknown as Proposal;

beforeEach(() => {
  files.store = new MemoryBookStore({
    "book.md": BOOK_MD,
    "director.md": "---\ntype: director\nid: director:main\nname: Chief\nlanguage: en\nautonomy: ask-on-critical\nstrictness: 6\napproval_score: 7\n---\n\nVision.\n",
    "directors/marta.md": MARTA,
  });
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("the director profiles of a book", () => {
  it("lists the default and the book's own profiles and says which one the book uses", () => {
    const e = env();
    expect(selectedDirectorId(e)).toBe("director:main");
    expect(resolveDirector(e)?.path).toBe("director.md");
    expect(resolveDirector(e, "Marta")?.id).toBe("director:custom:marta");
    expect(resolveDirector(e, "marta")?.path).toBe("directors/marta.md");
    expect(resolveDirector(e, "default")?.path).toBe("director.md");
    expect(resolveDirector(e, "Nobody")).toBeNull();
    expect(selectedDirectorId(env({}, { directorProfileId: "director:custom:marta" }))).toBe("director:custom:marta");
    expect(selectedDirectorId(env({}, { directorProfileId: "director:custom:gone" }))).toBe("director:main");
  });

  it("reads every profile and the one asked for", async () => {
    const state = await directorPage.state(env());
    expect(state).toContain("Directors of the book: 2; the book uses Default director.");
    expect(state).toContain("Marta · director:custom:marta · autonomy ask-always · strictness 9/10");
    const read = (await tool("read_director").run({ profile: "Marta" } as never, env())) as { kind: string; text: string };
    expect(read.kind).toBe("data");
    expect(read.text).toContain("Director: Marta; autonomy ask-always; strictness 9/10");
    expect(await tool("read_director").run({ profile: "Nobody" } as never, env())).toMatchObject({ kind: "refused" });
  });

  it("edits the fields of the profile asked for, in its own file", async () => {
    const outcome = await run("propose_director_changes", { profile: "Marta", set: { strictness: 5 } });
    expect(outcome.message.action.updates.map((update) => update.path)).toEqual(["directors/marta.md"]);
    expect(parseDirector(outcome.message.action.updates[0].content!, "en", { path: "directors/marta.md", id: "director:custom:marta" })).toMatchObject({ name: "Marta", strictness: 5 });
  });

  it("creates a profile from scratch, writes only its file and leaves book.md alone", async () => {
    const outcome = await run("propose_director_profile", { create: [{ name: "Ilaria", set: { strictness: 9, approvalScore: 8 } }] });
    const { updates, review, sourceRevisions } = outcome.message.action;
    expect(updates.map((update) => update.path)).toEqual(["directors/ilaria.md"]);
    expect(sourceRevisions["directors/ilaria.md"]).toBeNull();
    expect(parseDirector(updates[0].content!, "en", { path: "directors/ilaria.md", id: "director:custom:ilaria" })).toMatchObject({ name: "Ilaria", strictness: 9, approvalScore: 8, id: "director:custom:ilaria" });
    expect(review.rows).toEqual([expect.objectContaining({ id: "director:custom:ilaria", name: "Ilaria", change: "created" })]);
    expect(isValidAssistantActionShape(outcome.message.action as never)).toBe(true);
  });

  it("duplicates a profile with the fields that differ, and refuses a name the book already has or a source it has not", async () => {
    const outcome = await run("propose_director_profile", { create: [{ name: "Marta II", from: "Marta", set: { strictness: 4 } }, { name: "Marta", from: "default" }, { name: "Ghost", from: "Nobody" }] });
    const { updates, review } = outcome.message.action;
    expect(updates.map((update) => update.path)).toEqual(["directors/marta-ii.md"]);
    const copy = parseDirector(updates[0].content!, "en", { path: "directors/marta-ii.md", id: "director:custom:marta-ii" });
    expect(copy).toMatchObject({ name: "Marta II", strictness: 4, approvalScore: 8, persona: "Exacting.", autonomy: "ask-always" });
    expect(review.rows[0].fields).toEqual(["Name", "Strictness"]);
    expect(outcome.message.text).toContain("already has a director with that name");
    expect(outcome.message.text).toContain("no director «Nobody» to copy");
  });

  it("chooses the profile the book uses as a reviewed edit of book.md that keeps the rest of the file", async () => {
    const outcome = await run("propose_director_profile", { select: "Marta" });
    const { updates, review } = outcome.message.action;
    expect(updates.map((update) => update.path)).toEqual(["book.md"]);
    expect(updates[0].content).toContain("director_profile: director:custom:marta");
    expect(updates[0].content).toContain("# kept");
    expect(updates[0].content).toContain("title: The Glass Harbor");
    expect(updates[0].content).toContain("A harbor novel.");
    expect(review.rows).toEqual([expect.objectContaining({ id: "director_profile", change: "edited", from: "Default director", to: "Marta" })]);
    expect(await run("propose_director_profile", { select: "default" })).toMatchObject({ kind: "refused" });
    expect(await run("propose_director_profile", { select: "Nobody" })).toMatchObject({ kind: "refused" });
  });

  it("creates and chooses in one proposal: the new file and book.md, in that order", async () => {
    const outcome = await run("propose_director_profile", { create: [{ name: "Ilaria" }], select: "Ilaria" });
    expect(outcome.message.action.updates.map((update) => update.path)).toEqual(["directors/ilaria.md", "book.md"]);
    expect(outcome.message.action.updates[1].content).toContain("director_profile: director:custom:ilaria");
  });

  it("writes a book.md without front matter with the choice only", () => {
    expect(selectedDirectorBook("A harbor novel.\n", "director:custom:marta")).toBe("---\ndirector_profile: director:custom:marta\n---\n\nA harbor novel.\n");
  });

  it("deletes a profile of the author's own, alone, as a removed row with the file set to null", async () => {
    const outcome = await run("propose_director_profile", { remove: ["Marta"] });
    expect(outcome.message.action.updates).toEqual([expect.objectContaining({ path: "directors/marta.md", content: null })]);
    expect(outcome.message.action.review.rows).toEqual([expect.objectContaining({ id: "director:custom:marta", change: "removed" })]);
    expect(isValidAssistantActionShape(outcome.message.action as never)).toBe(true);
  });

  it("never deletes the default, the profile the book uses or a profile it has not, and never together with a creation or a choice", async () => {
    expect(await run("propose_director_profile", { remove: ["default"] })).toMatchObject({ kind: "refused", text: expect.stringContaining("default director") });
    expect(await run("propose_director_profile", { remove: ["Marta"] }, {}, { directorProfileId: "director:custom:marta" })).toMatchObject({ kind: "refused", text: expect.stringContaining("the book uses") });
    expect(await run("propose_director_profile", { remove: ["Nobody"] })).toMatchObject({ kind: "refused" });
    expect(await run("propose_director_profile", { remove: ["Marta"], select: "default" })).toMatchObject({ kind: "refused", text: expect.stringContaining("alone") });
    expect(await run("propose_director_profile", { remove: ["Marta"], create: [{ name: "X" }] })).toMatchObject({ kind: "refused" });
    expect(await run("propose_director_profile", {})).toMatchObject({ kind: "refused" });
  });

  it("refuses to propose over a broken file", async () => {
    files.store = new MemoryBookStore({ "book.md": BOOK_MD, "director.md": "---\nstrictness: [1\n---\n", "directors/marta.md": "---\ntype: director\nid: director:custom:marta\nname: Marta\nautonomy: sometimes\n---\n\nx\n" });
    const edit = await run("propose_director_changes", { profile: "Marta", set: { strictness: 3 } });
    expect(edit).toMatchObject({ kind: "refused", text: expect.stringContaining("has problems the page shows") });
    expect(await run("propose_director_profile", { select: "Marta" })).toMatchObject({ kind: "refused", text: expect.stringContaining("has problems") });
    expect(await run("propose_director_profile", { create: [{ name: "Copy", from: "Marta" }] })).toMatchObject({ kind: "refused" });
  });

  it("rejects arguments the schema does not take, and respects the switch «Change This Page»", async () => {
    const schema = tool("propose_director_profile").schema as unknown as { safeParse(value: unknown): { success: boolean } };
    expect(schema.safeParse({ create: [{ name: "A", set: { directorMayApprove: true } }] }).success).toBe(false);
    expect(schema.safeParse({ create: [{ name: "" }] }).success).toBe(false);
    expect(schema.safeParse({ select: "Marta", extra: 1 }).success).toBe(false);
    expect(schema.safeParse({ create: [{ name: "A", from: "Marta", set: { strictness: 11 } }] }).success).toBe(false);
    const off = { ...SETTINGS, copilotTools: { ...SETTINGS.copilotTools, toolOverrides: { "edit-page": { enabled: false } } } } as unknown as AppSettings;
    expect(await run("propose_director_profile", { select: "Marta" }, { settings: off })).toMatchObject({ kind: "refused", text: expect.stringContaining("turned off") });
    expect(await run("propose_director_changes", { set: { strictness: 3 } }, { settings: off })).toMatchObject({ kind: "refused" });
  });

  it("proposes autonomy «full» only when the author asked for it, with a warning", async () => {
    expect(asksForFullAutonomy("make the director fully autonomous")).toBe(true);
    expect(asksForFullAutonomy("rendi il direttore autonomo, decide da solo")).toBe(true);
    expect(asksForFullAutonomy("make the director stricter")).toBe(false);
    expect(await run("propose_director_changes", { set: { autonomy: "full" } }, { prompt: "make the director stricter" })).toMatchObject({ kind: "refused", text: expect.stringContaining("only when the author asks") });
    expect(await run("propose_director_profile", { create: [{ name: "Solo", set: { autonomy: "full" } }] }, { prompt: "create a director called Solo" })).toMatchObject({ kind: "refused" });
    const asked = await run("propose_director_changes", { set: { autonomy: "full" } }, { prompt: "let the director decide alone, fully autonomous" });
    expect(asked.message.text).toContain("Warning: autonomy «full» lets the director decide alone");
    expect(asked.message.action.review.rows.find((row) => row.id === "autonomy")?.to).toContain("⚠");
    const italian = await run("propose_director_profile", { create: [{ name: "Solo", set: { autonomy: "full" } }] }, { prompt: "crea un direttore Solo che decide da solo", italian: true });
    expect(italian.message.text).toContain("Attenzione: l'autonomia «full»");
    expect(italian.message.action.review.rows[0].to).toContain("⚠");
  });
});

describe("the Team page", () => {
  it("is read only: one tool that reads, none that proposes", () => {
    expect(teamHubPage.tools.map((entry) => entry.id)).toEqual(["read_team_overview"]);
    expect(teamHubPage.proposeToolId).toBeUndefined();
    expect(teamHubPage.prompt).toMatch(/you change nothing on this page/);
  });
});
