import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBookStore } from "narrarium-engine/testing";
import { freezeChapterChanges, loadBookSnapshot } from "narrarium-engine";
import { files, bookFiles, env } from "./bookCopilotSetup";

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

import { withFrozenNotice } from "@/assistant/pages/proposal";
import { chapterPage } from "@/assistant/pages/chapter";

async function freeze(slug: string, state?: string) {
  const store = new MemoryBookStore({ ...bookFiles(), ...(state ? { "autopilot/state.json": state } : {}) });
  await store.commit(freezeChapterChanges(await loadBookSnapshot(store), slug, "author", "2026-12-01T10:00:00.000Z"), "freeze");
  files.store = store;
}

beforeEach(() => { files.store = new MemoryBookStore(bookFiles()); });

const CHAPTER = "/app/books/book-1/chapters/001-dawn";
const propose = chapterPage.tools.find((entry) => entry.id === "propose_chapter_changes")!;

describe("a change of a frozen chapter", () => {
  it("says nothing for a chapter that is not frozen", async () => {
    const result = await withFrozenNotice(env(CHAPTER), [{ path: "chapters/001-dawn/001-the-quay.md", content: "---\ntype: paragraph\n---\n\nNew text.\n" }]);
    expect(result.text).toBe("");
    expect(result.notices).toEqual([]);
  });

  it("tells, in the author's frozen-edits mode, that a change of its text will be noticed", async () => {
    for (const [mode, words] of [["ask", "you will be asked"], ["auto", "the autopilot will review it"], ["notify", "only report it"]] as const) {
      await freeze("001-dawn", JSON.stringify({ options: { frozenEdits: mode } }));
      const result = await withFrozenNotice(env(CHAPTER), [{ path: "chapters/001-dawn/001-the-quay.md", content: "---\ntype: paragraph\n---\n\nA different text.\n" }]);
      expect(result.mode).toBe(mode);
      expect(result.notices).toEqual([{ slug: "001-dawn", number: 1, kind: "changed" }]);
      expect(result.text).toContain("Chapter 1 is frozen");
      expect(result.text).toContain(words);
    }
  });

  it("answers in Italian for an Italian request", async () => {
    await freeze("001-dawn");
    const result = await withFrozenNotice(env(CHAPTER, { italian: true }), [{ path: "chapters/001-dawn/001-the-quay.md", content: "---\ntype: paragraph\n---\n\nUn altro testo.\n" }]);
    expect(result.text).toContain("congelato");
  });

  it("keeps the freeze record in chapter.md, and never lets a proposal take it away unnoticed", async () => {
    await freeze("001-dawn");
    const current = (await files.store.read("chapters/001-dawn/chapter.md"))!.content;
    expect(current).toMatch(/^frozen:/m);
    const result = await withFrozenNotice(env(CHAPTER), [{ path: "chapters/001-dawn/chapter.md", content: current.replace(/^frozen:[\s\S]*?(?=^[a-z_]+:|^---)/m, "") }]);
    expect(result.updates[0].content).toMatch(/^frozen:/m);
  });

  it("a title or ghostwriter change of a frozen chapter shows the frozen notice, applies over chapter.md and keeps its freeze", async () => {
    await freeze("001-dawn", JSON.stringify({ options: { frozenEdits: "ask" } }));
    const outcome = await propose.run({ set: { title: "First light", ghostwriter: "Lyric" } } as never, env(CHAPTER));
    expect(outcome.kind).toBe("proposal");
    if (outcome.kind !== "proposal") return;
    expect(outcome.message.text).toContain("Chapter 1 is frozen");
    expect(outcome.message.text).toContain("does not track");
    const update = (outcome.message.action as { updates: Array<{ content: string }> }).updates[0];
    expect(update.content).toContain("title: First light");
    expect(update.content).toMatch(/^frozen:/m);
  });

  it("does not touch a chapter that is not the one frozen", async () => {
    await freeze("002-storm");
    const result = await withFrozenNotice(env(CHAPTER), [{ path: "chapters/001-dawn/001-the-quay.md", content: "---\ntype: paragraph\n---\n\nChanged.\n" }]);
    expect(result.text).toBe("");
  });
});
