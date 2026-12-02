import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseDocument } from "yaml";

// Switching a scene's draft and final (the page of the scene, the workspace of the draft): each file keeps every key of its frontmatter (its uid, its
// summary, the author's own keys) besides the canonical ones the switch sets, and a scene with no draft yet gets one where the drafts are now kept
// (drafts/<chapter>/<NNN-slug>.md), never in the old chapters/<chapter>/drafts/.

const mocks = vi.hoisted(() => ({
  files: new Map<string, string>(),
  writes: [] as Array<{ message: string; mutations: Array<{ path: string; content: string | null; expectedCurrentHash?: string | null }> }>,
}));

vi.mock("@/github/githubClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/github/githubClient")>()),
  readFileWithSha: async (_token: string, _owner: string, _repo: string, _branch: string, path: string) => {
    const content = mocks.files.get(path);
    if (content === undefined) throw Object.assign(new Error(`${path} is not in the local working copy.`), { status: 404 });
    return { content, sha: `sha-${path}` };
  },
  mutateTextFilesAtomically: async (_token: string, _owner: string, _repo: string, _branch: string, mutations: Array<{ path: string; content: string | null; expectedCurrentHash?: string | null }>, message: string) => {
    mocks.writes.push({ message, mutations });
    for (const mutation of mutations) {
      if (mutation.content === null) mocks.files.delete(mutation.path);
      else mocks.files.set(mutation.path, mutation.content);
    }
  },
}));

import { switchDraftAndFinal, type DraftFinalContext } from "@/narrarium/switchDraftFinal";

const CHAPTER = "001-the-gate";
const FINAL = `chapters/${CHAPTER}/002-the-key.md`;
const DRAFT = `drafts/${CHAPTER}/002-the-key.md`;

const context = (extra: Partial<DraftFinalContext> = {}): DraftFinalContext => ({ token: "token", owner: "writer", repo: "novel", branch: "main", chapterSlug: CHAPTER, chapterPath: `chapters/${CHAPTER}`, paragraphNumber: 2, finalPath: FINAL, title: "The key", ...extra });

function read(path: string): { frontmatter: Record<string, unknown>; body: string } {
  const text = mocks.files.get(path)!;
  const match = /^---\n([\s\S]*?)\n---\n\n([\s\S]*)$/.exec(text)!;
  return { frontmatter: parseDocument(match[1]).toJSON() as Record<string, unknown>, body: match[2].trim() };
}

const finalFile = [
  "---",
  "type: paragraph",
  "id: paragraph:001-the-gate:002-the-key",
  "chapter: chapter:001-the-gate",
  "number: 2",
  "title: The key",
  "uid: sc-key-02",
  "summary: Mira finds the key under the stone.",
  "mood: grey # the author's own key",
  "---",
  "",
  "The final text.",
  "",
].join("\n");

const draftFile = [
  "---",
  "type: paragraph-draft",
  "id: draft:paragraph:001-the-gate:002-the-key",
  "paragraph: paragraph:001-the-gate:002-the-key",
  "chapter: chapter:001-the-gate",
  "number: 2",
  "title: The salt key",
  "canon: draft",
  "candidate: cand-7",
  "scene_uid: sc-key-02",
  "note: Try it in the salt.",
  "---",
  "",
  "The draft text.",
  "",
].join("\n");

beforeEach(() => {
  mocks.files.clear();
  mocks.writes.length = 0;
});

afterEach(() => vi.restoreAllMocks());

describe("switching a scene's draft and final", () => {
  it("swaps the texts and keeps every key of each file, with the canonical keys the switch sets", async () => {
    mocks.files.set(FINAL, finalFile);
    mocks.files.set(DRAFT, draftFile);
    const outcome = await switchDraftAndFinal(context({ draftPath: DRAFT }), "toFinal");
    expect(outcome).toEqual({ action: "swapped" });
    expect(mocks.writes).toHaveLength(1);
    const final = read(FINAL);
    expect(final.body).toBe("The draft text.");
    expect(final.frontmatter).toEqual({
      type: "paragraph",
      id: "paragraph:001-the-gate:002-the-key",
      chapter: "chapter:001-the-gate",
      number: 2,
      title: "The salt key",
      uid: "sc-key-02",
      summary: "Mira finds the key under the stone.",
      mood: "grey",
    });
    // The author's comment stays with the key it was written next to.
    expect(mocks.files.get(FINAL)).toContain("mood: grey # the author's own key");
    const draft = read(DRAFT);
    expect(draft.body).toBe("The final text.");
    expect(draft.frontmatter).toMatchObject({ type: "paragraph-draft", canon: "draft", title: "The key", candidate: "cand-7", scene_uid: "sc-key-02", note: "Try it in the salt." });
  });

  it("keeps the keys of a final whose text is empty when the draft is promoted into it", async () => {
    mocks.files.set(FINAL, finalFile.replace("The final text.", ""));
    mocks.files.set(DRAFT, draftFile);
    const outcome = await switchDraftAndFinal(context({ draftPath: DRAFT }), "toFinal");
    expect(outcome).toEqual({ action: "promoted-to-final" });
    const final = read(FINAL);
    expect(final.body).toBe("The draft text.");
    expect(final.frontmatter).toMatchObject({ uid: "sc-key-02", summary: "Mira finds the key under the stone.", mood: "grey", title: "The salt key", type: "paragraph" });
    expect(final.frontmatter).not.toHaveProperty("candidate");
    expect(final.frontmatter).not.toHaveProperty("canon");
    expect(mocks.files.get(DRAFT)).toBe(draftFile);
  });

  it("writes the first draft of a scene in drafts/<chapter>/<NNN-slug>.md, the current convention", async () => {
    mocks.files.set(FINAL, finalFile);
    const outcome = await switchDraftAndFinal(context(), "toDraft");
    expect(outcome).toEqual({ action: "promoted-to-draft" });
    expect(mocks.writes[0].mutations.map((mutation) => mutation.path)).toEqual([DRAFT]);
    expect(mocks.files.has(`chapters/${CHAPTER}/drafts/002-the-key.md`)).toBe(false);
    const draft = read(DRAFT);
    expect(draft.body).toBe("The final text.");
    expect(draft.frontmatter).toEqual({
      type: "paragraph-draft",
      id: "draft:paragraph:001-the-gate:002-the-key",
      paragraph: "paragraph:001-the-gate:002-the-key",
      chapter: "chapter:001-the-gate",
      number: 2,
      title: "The key",
      canon: "draft",
    });
    expect(mocks.files.get(FINAL)).toBe(finalFile);
  });

  it("reads an existing draft where the drafts are kept when no path is given", async () => {
    mocks.files.set(FINAL, finalFile);
    mocks.files.set(DRAFT, draftFile);
    expect(await switchDraftAndFinal(context(), "toFinal")).toEqual({ action: "swapped" });
    expect(read(FINAL).body).toBe("The draft text.");
    expect(read(DRAFT).body).toBe("The final text.");
  });

  it("refuses to rewrite a file whose frontmatter cannot be read, instead of losing its keys", async () => {
    mocks.files.set(FINAL, finalFile.replace("uid: sc-key-02", "uid: [sc-key-02"));
    mocks.files.set(DRAFT, draftFile);
    await expect(switchDraftAndFinal(context({ draftPath: DRAFT }), "toFinal")).rejects.toThrow(/frontmatter/i);
    expect(mocks.writes).toHaveLength(0);
  });

  it("still does nothing when both are empty, or the source is", async () => {
    expect(await switchDraftAndFinal(context(), "toFinal")).toEqual({ action: "noop", reason: "both-empty" });
    mocks.files.set(FINAL, finalFile);
    expect(await switchDraftAndFinal(context(), "toFinal")).toEqual({ action: "noop", reason: "source-empty" });
    expect(mocks.writes).toHaveLength(0);
  });
});
