import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseDocument } from "yaml";

// F-W1 (P0): «Apply to final» and «Apply to draft» of the merge wrote the merged text WITHOUT frontmatter when the page passed none for that side, so the
// reader and the core then failed on the chapter. The merge now keeps the target's frontmatter as it is written (its uid, its summary, the author's keys),
// builds the canonical one for a file that does not exist yet, never writes over a file that changed since the merge was asked, and refuses a file whose
// frontmatter cannot be read.

const mocks = vi.hoisted(() => ({
  files: new Map<string, string>(),
  writes: [] as Array<{ path: string; content: string | null; expectedCurrentHash?: string | null }>,
}));

vi.mock("@/github/githubClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/github/githubClient")>()),
  readFileWithSha: async (_token: string, _owner: string, _repo: string, _branch: string, path: string) => {
    const content = mocks.files.get(path);
    if (content === undefined) {
      const { RepositoryError } = await import("@/repository/repositoryError");
      throw new RepositoryError(`${path} is not in the local working copy.`, "not-found", "read", 404);
    }
    return { content, sha: `sha-${path}` };
  },
  mutateTextFilesAtomically: async (_token: string, _owner: string, _repo: string, _branch: string, mutations: Array<{ path: string; content: string | null; expectedCurrentHash?: string | null }>) => {
    const { sha256Text } = await import("@/repository/safeRepositoryMutation");
    for (const mutation of mutations) {
      const current = mocks.files.get(mutation.path);
      const hash = current === undefined ? null : await sha256Text(current);
      if (mutation.expectedCurrentHash !== undefined && hash !== mutation.expectedCurrentHash) throw new Error(`${mutation.path} changed since it was read.`);
    }
    for (const mutation of mutations) {
      mocks.writes.push(mutation);
      if (mutation.content === null) mocks.files.delete(mutation.path);
      else mocks.files.set(mutation.path, mutation.content);
    }
  },
}));
vi.mock("@/narrarium/pipeline", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/narrarium/pipeline")>()),
  mergeDraftAndFinal: async () => ({ text: "The merged scene, best of both.", explanation: "- Took the rhythm of the draft." }),
}));

import i18n from "@/i18n";
import { Toaster } from "@/components/ui/toaster";
import { useMergeDraftFinal, type MergeContext } from "@/components/editor/useMergeDraftFinal";
import type { PipelineSource } from "@/narrarium/pipeline";

const FINAL = "chapters/001-gate/002-key.md";
const DRAFT = "drafts/001-gate/002-key.md";
const finalFile = "---\ntype: paragraph\nid: paragraph:001-gate:002-key\nchapter: chapter:001-gate\nnumber: 2\ntitle: The key\nuid: sc-key-02\nsummary: Mira finds the key.\nmood: grey # the author's own key\n---\n\nThe final text.\n";
const draftFile = "---\ntype: paragraph-draft\nid: draft:paragraph:001-gate:002-key\nchapter: chapter:001-gate\nnumber: 2\ntitle: The key\ncanon: draft\nnote: try the salt\n---\n\nThe draft text.\n";

function Harness({ context }: { context: Partial<MergeContext> }) {
  const merge = useMergeDraftFinal({
    buildSource: () => ({ token: "t", owner: "o", repo: "r", branch: "main" } as unknown as PipelineSource),
    getDraftBody: () => "The draft text.",
    getFinalBody: () => "The final text.",
    draftPath: DRAFT,
    finalPath: FINAL,
    ...context,
  });
  return (
    <div>
      <button type="button" onClick={() => void merge.run()}>run merge</button>
      {merge.dialog}
      <Toaster />
    </div>
  );
}

const frontmatterOf = (path: string) => {
  const match = /^---\n([\s\S]*?)\n---\n\n([\s\S]*)$/.exec(mocks.files.get(path)!);
  expect(match, `${path} has a frontmatter`).not.toBeNull();
  return { frontmatter: parseDocument(match![1]).toJSON() as Record<string, unknown>, body: match![2].trim() };
};

async function mergeAndApply(context: Partial<MergeContext>, side: "draft" | "final") {
  render(<Harness context={context} />);
  fireEvent.click(screen.getByRole("button", { name: "run merge" }));
  const button = await screen.findByRole("button", { name: i18n.t(side === "draft" ? "merge.applyToDraft" : "merge.applyToFinal") as string });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
}

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.files.clear();
  mocks.writes.length = 0;
});

afterEach(() => cleanup());

describe("applying a merge keeps a valid frontmatter (F-W1)", () => {
  it("«Apply to final» from the draft workspace (which passes no frontmatter for the final) keeps every key of the final", async () => {
    mocks.files.set(FINAL, finalFile);
    mocks.files.set(DRAFT, draftFile);
    await mergeAndApply({ getDraftFrontmatter: () => "---\ntype: paragraph-draft\n---\n" }, "final");
    await waitFor(() => expect(mocks.writes).toHaveLength(1));
    const final = frontmatterOf(FINAL);
    expect(final.body).toBe("The merged scene, best of both.");
    expect(final.frontmatter).toEqual({ type: "paragraph", id: "paragraph:001-gate:002-key", chapter: "chapter:001-gate", number: 2, title: "The key", uid: "sc-key-02", summary: "Mira finds the key.", mood: "grey" });
    expect(mocks.files.get(FINAL)).toContain("mood: grey # the author's own key");
    // The other side is untouched.
    expect(mocks.files.get(DRAFT)).toBe(draftFile);
  });

  it("«Apply to draft» from the scene page (which passes no frontmatter for the draft) keeps every key of the draft", async () => {
    mocks.files.set(FINAL, finalFile);
    mocks.files.set(DRAFT, draftFile);
    await mergeAndApply({}, "draft");
    await waitFor(() => expect(mocks.writes).toHaveLength(1));
    const draft = frontmatterOf(DRAFT);
    expect(draft.body).toBe("The merged scene, best of both.");
    expect(draft.frontmatter).toMatchObject({ type: "paragraph-draft", canon: "draft", note: "try the salt", title: "The key" });
  });

  it("a draft that does not exist yet is created with the canonical keys of a draft, never without a frontmatter", async () => {
    mocks.files.set(FINAL, finalFile);
    await mergeAndApply({}, "draft");
    await waitFor(() => expect(mocks.writes).toHaveLength(1));
    expect(frontmatterOf(DRAFT).frontmatter).toEqual({ type: "paragraph-draft", id: "draft:paragraph:001-gate:002-key", paragraph: "paragraph:001-gate:002-key", chapter: "chapter:001-gate", number: 2, title: "The key", canon: "draft" });
  });

  it("a target that changed since the merge was asked, or whose frontmatter cannot be read, is never written", async () => {
    mocks.files.set(FINAL, finalFile);
    mocks.files.set(DRAFT, draftFile);
    render(<Harness context={{}} />);
    fireEvent.click(screen.getByRole("button", { name: "run merge" }));
    const apply = await screen.findByRole("button", { name: i18n.t("merge.applyToFinal") as string });
    await waitFor(() => expect(apply).toBeEnabled());
    mocks.files.set(FINAL, finalFile.replace("The final text.", "Edited meanwhile."));
    fireEvent.click(apply);
    await waitFor(() => expect(screen.getAllByText(/changed since/i).length).toBeGreaterThan(0));
    expect(mocks.writes).toHaveLength(0);
    cleanup();
    mocks.files.set(FINAL, finalFile.replace("uid: sc-key-02", "uid: [sc-key-02"));
    await mergeAndApply({}, "final");
    await waitFor(() => expect(screen.getAllByText(/frontmatter/i).length).toBeGreaterThan(0));
    expect(mocks.writes).toHaveLength(0);
  });
});
