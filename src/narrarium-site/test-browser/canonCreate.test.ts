import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBookStore } from "narrarium-engine/testing";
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

import { canonEntriesSchema, canonPage, planNewEntries } from "@/assistant/pages/canon";

beforeEach(() => { files.store = new MemoryBookStore(bookFiles()); });

const create = canonPage.tools.find((entry) => entry.id === "propose_canon_entries")!;
const PAGE = "/app/books/book-1/canon/characters/mara";

describe("new canon entries by the Copilot", () => {
  it("accepts a batch of characters, locations, factions and items, and nothing else", () => {
    expect(canonEntriesSchema.safeParse({ entries: [{ kind: "character", name: "Ilan" }] }).success).toBe(true);
    expect(canonEntriesSchema.safeParse({ entries: [{ kind: "secret", name: "x" }] }).success).toBe(false);
    expect(canonEntriesSchema.safeParse({ entries: [{ kind: "timeline-event", name: "x" }] }).success).toBe(false);
    expect(canonEntriesSchema.safeParse({ entries: [] }).success).toBe(false);
    expect(canonEntriesSchema.safeParse({ entries: Array.from({ length: 9 }, (_, i) => ({ kind: "item", name: `Thing ${i}` })) }).success).toBe(false);
  });

  it("proposes a new character as a created row and a new file, with the facts of its kind and the page's own frontmatter", async () => {
    const outcome = await create.run({ entries: [{ kind: "character", name: "Ilan", description: "A fisherman who owes Mara a favor.", set: { story_role: "ally", aliases: ["The Fisher"] } }] } as never, env(PAGE));
    expect(outcome.kind).toBe("proposal");
    if (outcome.kind !== "proposal") return;
    const action = outcome.message.action as { updates: Array<{ path: string; content: string }>; sourceRevisions: Record<string, string | null>; review: { page: string; rows: Array<{ name: string; change: string }> } };
    expect(action.review.page).toBe("canon");
    expect(action.review.rows.map((row) => [row.name, row.change])).toEqual([["Ilan", "created"]]);
    expect(action.updates).toHaveLength(1);
    expect(action.updates[0].path).toMatch(/^characters\/ilan[^/]*\.md$/);
    expect(action.sourceRevisions[action.updates[0].path]).toBeNull();
    const text = action.updates[0].content;
    expect(text).toContain("type: character");
    expect(text).toContain("name: Ilan");
    expect(text).toContain("story_role: ally");
    expect(text).toContain("A fisherman who owes Mara a favor.");
    expect(await files.store.read(action.updates[0].path), "nothing is written before the author applies").toBeNull();
  });

  it("never creates what exists, sets a secret field, or a field that is not of its kind", () => {
    const existing = [{ path: "characters/mara.md", name: "Mara Vell" }];
    const plan = planNewEntries(existing, new Set(["characters/mara.md"]), { entries: [
      { kind: "character", name: "mara vell" },
      { kind: "location", name: "The Quay", set: { known_from: "chapter:003-storm", secret_refs: ["secret:x"], age: "3", atmosphere: "fog" } },
      { kind: "location", name: "The Quay" },
    ] }, false);
    expect(plan.documents.map((document) => document.name)).toEqual(["The Quay"]);
    expect(plan.documents[0].content).toContain("atmosphere: fog");
    expect(plan.documents[0].content).not.toMatch(/known_from|secret_refs|age:/);
    expect(plan.problems.join(" ")).toContain("already exists");
    expect(plan.problems.join(" ")).toContain("not set by the Copilot");
    expect(plan.problems.join(" ")).toContain("not a field of a location");
  });

  it("says its problems in Italian when the request is Italian, and refuses a batch with nothing to create", async () => {
    const plan = planNewEntries([{ path: "characters/mara.md", name: "Mara Vell" }], new Set(), { entries: [{ kind: "character", name: "Mara Vell" }] }, true);
    expect(plan.problems[0]).toContain("esiste già");
    const refused = await create.run({ entries: [{ kind: "character", name: "Mara Vell" }] } as never, env(PAGE));
    expect(refused.kind).toBe("refused");
  });

  it("does not write over a file that is there under the same name, and shows no secret in the page's state", async () => {
    files.store = new MemoryBookStore({ ...bookFiles(), "items/key.md": "---\ntype: item\nid: item:key\nname: Old key\n---\n\nx\n" });
    const outcome = await create.run({ entries: [{ kind: "item", name: "Key" }] } as never, env(PAGE));
    expect(outcome.kind === "refused" || (outcome.kind === "proposal" && !(outcome.message.action as { updates: Array<{ path: string }> }).updates.some((update) => update.path === "items/key.md"))).toBe(true);
    const state = await canonPage.state(env(PAGE));
    expect(state).not.toMatch(/Guild|secret_refs|private_notes|maps/i);
  });
});
