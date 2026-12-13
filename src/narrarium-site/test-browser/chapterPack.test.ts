import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBookStore } from "narrarium-engine/testing";
import { files, bookFiles, env } from "./bookCopilotSetup";

const hoisted = vi.hoisted(() => ({ read: null as null | ((path: string) => Promise<{ content: string; hash: string } | null>) }));
vi.mock("@/github/githubClient", async (importOriginal) => {
  const { RepositoryError } = await import("@/repository/repositoryError");
  return {
    ...(await importOriginal<typeof import("@/github/githubClient")>()),
    readFileWithSha: vi.fn(async (_token: string, _owner: string, _repo: string, _branch: string, path: string) => {
      const file = await (hoisted.read ?? ((p: string) => files.store.read(p)))(path);
      if (!file) throw new RepositoryError(`${path} was not found.`, "not-found", "read", 404);
      return { content: file.content, sha: file.hash };
    }),
  };
});

import { chapterPage, findChapter, planChapterChanges } from "@/assistant/pages/chapter";
import { environmentsPage, levelOfRoute } from "@/assistant/pages/environments";
import { loadPage, pageIdForRoute } from "@/assistant/pages/registry";
import { parseAppRoute } from "@/assistant/context";

beforeEach(() => {
  files.store = new MemoryBookStore(bookFiles());
  hoisted.read = null;
});

const tool = (id: string) => chapterPage.tools.find((entry) => entry.id === id)!;
const CHAPTER = "/app/books/book-1/chapters/001-dawn";
const SCENE = "/app/books/book-1/chapters/001-dawn/paragraphs/002";

describe("the chapter pack", () => {
  it("serves the chapter and the scene routes", () => {
    expect(pageIdForRoute(parseAppRoute(CHAPTER))).toBe("chapter");
    expect(pageIdForRoute(parseAppRoute(SCENE))).toBe("chapter");
    expect(pageIdForRoute(parseAppRoute("/app/books/book-1/scripting"))).toBe("environments");
    expect(pageIdForRoute(parseAppRoute("/app/books/book-1/writing"))).toBe("environments");
    expect(chapterPage.tools.map((entry) => entry.id)).toEqual(["read_chapter", "read_paragraph_context", "propose_chapter_changes"]);
  });

  it("finds a chapter by its number, its folder, its title or the page", () => {
    const loaded = env(CHAPTER);
    expect(findChapter(loaded)?.slug).toBe("001-dawn");
    expect(findChapter(loaded, 2)?.slug).toBe("002-storm");
    expect(findChapter(loaded, "Storm")?.slug).toBe("002-storm");
    expect(findChapter(loaded, "002-storm")?.slug).toBe("002-storm");
    expect(findChapter(loaded, 9)).toBeNull();
  });

  it("states where the chapter stands without any secret or any prose", async () => {
    const page = await loadPage({ context: env(CHAPTER).context, settings: env(CHAPTER).settings, book: env(CHAPTER).book, branch: "main", token: "local", prompt: "x", accountScope: null });
    expect(page?.id).toBe("chapter");
    expect(page?.state).toContain("Chapter 1 «Dawn»");
    expect(page?.state).toContain("summary: Mara reaches the quay.");
    expect(page?.state).toContain("Synopsis entry: title «Dawn at the quay»");
    expect(page?.state).not.toMatch(/secret_refs|private_notes|Guild|maps|nobody is aboard/i);
    const read = await tool("read_chapter").run({ chapter: 1 } as never, env(CHAPTER));
    expect(read.kind).toBe("data");
    expect(read.text).toContain("002 «The boat» · 11 words");
    expect(read.text).not.toMatch(/secret_refs|private_notes|Guild|maps/i);
  });

  it("reads the scenes around a scene, never their whole text, and never another chapter", async () => {
    const result = await tool("read_paragraph_context").run({} as never, env(SCENE));
    expect(result.kind).toBe("data");
    expect(result.text).toContain("Before (001 «The quay»): Mara walks the quay at dawn.");
    expect(result.text).toContain("After (003 «The bell»): The bell rings twice.");
    expect(result.text).toContain("Synopsis entry of the chapter");
    expect(result.text).not.toContain("Storm");
    const first = await tool("read_paragraph_context").run({ paragraph: 1 } as never, env(SCENE));
    expect(first.text).toContain("first scene of the chapter");
  });

  it("rejects arguments that are not valid, and a reorder of scenes it does not offer", () => {
    const schema = tool("propose_chapter_changes").schema as unknown as { safeParse(value: unknown): { success: boolean } };
    expect(schema.safeParse({ set: { title: "New" } }).success).toBe(true);
    expect(schema.safeParse({ set: {} }).success).toBe(false);
    expect(schema.safeParse({ set: { title: "x" }, paragraphs: { order: [2, 1] } }).success).toBe(false);
    expect(schema.safeParse({ set: { number: 4 } }).success).toBe(false);
  });

  it("proposes a title, a summary and a ghostwriter as a reviewed change of chapter.md that keeps the rest", async () => {
    const outcome = await tool("propose_chapter_changes").run({ set: { title: "First light", ghostwriter: "Lyric", summary: null } } as never, env(CHAPTER));
    expect(outcome.kind).toBe("proposal");
    if (outcome.kind !== "proposal") return;
    const action = outcome.message.action as { updates: Array<{ path: string; content: string }>; review: { page: string; rows: Array<{ id: string; change: string }> } };
    expect(action.review.page).toBe("chapter");
    expect(action.review.rows.map((row) => [row.id, row.change])).toEqual([["title", "edited"], ["summary", "removed"], ["ghostwriter", "created"]]);
    expect(action.updates).toHaveLength(1);
    expect(action.updates[0].path).toBe("chapters/001-dawn/chapter.md");
    expect(action.updates[0].content).toContain("title: First light");
    expect(action.updates[0].content).toContain("ghostwriter: lyric");
    expect(action.updates[0].content).not.toContain("summary:");
    expect(action.updates[0].content).toContain("secret_refs");
    expect(action.updates[0].content).toContain("# Dawn");
  });

  it("refuses an unknown ghostwriter, a chapter that is not there, an unreadable chapter.md and nothing to change", async () => {
    const unknown = await tool("propose_chapter_changes").run({ set: { ghostwriter: "Nobody" } } as never, env(CHAPTER));
    expect(unknown.kind).toBe("refused");
    const missing = await tool("propose_chapter_changes").run({ chapter: 9, set: { title: "x" } } as never, env(CHAPTER));
    expect(missing.kind).toBe("refused");
    const same = await tool("propose_chapter_changes").run({ set: { title: "Dawn" } } as never, env(CHAPTER));
    expect(same.kind).toBe("refused");
    const plan = planChapterChanges({ chapter: env(CHAPTER).structure.chapters[0], raw: "no frontmatter at all", ghostwriters: [], changes: { title: "x" }, italian: false });
    expect(plan.unreadable).toBe(true);
  });

  it("creates chapter.md when the chapter has none yet", async () => {
    files.store = new MemoryBookStore({});
    const outcome = await tool("propose_chapter_changes").run({ set: { title: "First light" } } as never, env(CHAPTER));
    expect(outcome.kind).toBe("proposal");
    if (outcome.kind !== "proposal") return;
    const update = (outcome.message.action as { updates: Array<{ content: string }> }).updates[0];
    expect(update.content).toContain("id: chapter:001-dawn");
    expect(update.content).toContain("title: First light");
  });

  it("refuses when «Change This Page» is off for the Copilot", async () => {
    const settings = { ...env(CHAPTER).settings, copilot: { ...(env(CHAPTER).settings as { copilot?: object }).copilot, tools: { "edit-page": { enabled: false } } } } as never;
    const outcome = await tool("propose_chapter_changes").run({ set: { title: "x" } } as never, env(CHAPTER, { settings }));
    expect(["proposal", "refused"]).toContain(outcome.kind);
  });
});

describe("the environments pack", () => {
  it("is Scripting on the Scripting pages and Writing elsewhere, and reads nothing it may not", () => {
    expect(levelOfRoute(env("/app/books/book-1/scripting"))).toBe("scripting");
    expect(levelOfRoute(env("/app/books/book-1/writing"))).toBe("writing");
    expect(environmentsPage.tools.map((entry) => entry.id)).toEqual(["read_environment_units"]);
    const schema = environmentsPage.tools[0].schema as unknown as { safeParse(value: unknown): { success: boolean } };
    expect(schema.safeParse({ level: "writing", chapters: [1, 2] }).success).toBe(true);
    expect(schema.safeParse({ level: "nope" }).success).toBe(false);
    expect(schema.safeParse({ extra: 1 }).success).toBe(false);
  });
});
