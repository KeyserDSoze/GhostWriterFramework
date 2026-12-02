import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadProseCandidate, parseMarkdown, promoteWritingProposal } from "narrarium-engine";

// D11 (wave 2): the rewrite of a scene or a chapter from the readers' feedback writes a PROPOSAL — `editorial/candidates/prose/<id>/`, origin `feedback`,
// beside the current text, with where it comes from (the final it rewrites and the feedback, with their hashes) — and never the author's working draft;
// the author compares it and uses it like any other proposal. The model is replaced at the boundary (the routed completion); the book is a real local
// working copy.

const mocks = vi.hoisted(() => ({ calls: [] as Array<{ capability: string; user: string }>, body: (index: number) => `FEEDBACK-REWRITE ${index}: the rope was cut clean, and Mira saw who held the knife.` }));
vi.mock("@/assistant/router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/assistant/router")>()),
  completeToolRouted: async (_settings: unknown, messages: Array<{ role: string; content: string }>, capability: string) => {
    mocks.calls.push({ capability, user: messages.find((message) => message.role === "user")?.content ?? "" });
    return {
      output: { body: mocks.body(mocks.calls.length), feedbackApplied: ["Tighten the ending."] },
      metadata: { provider: "openai", model: "fake", inputTokens: 10, cachedInputTokens: 0, outputTokens: 20, cost: 0, durationMs: 1, routeCandidateIndex: 0, integrationId: "fake" },
    };
  },
}));

import { applyParagraphFeedbackProposal, prepareParagraphFeedbackProposal, runChapterFeedbackRewrite } from "@/narrarium/rewriteFromReaderFeedback";
import { hashReaderSource } from "@/narrarium/readerEvaluations";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

const CHAPTER = "001-the-rope";
const SCENES = [
  { slug: "001-the-bell", number: 1, title: "The Bell", body: "FINAL-ONE The bell rang twice." },
  { slug: "002-the-knife", number: 2, title: "The Knife", body: "FINAL-TWO The rope was cut." },
];
const sceneFile = (scene: (typeof SCENES)[number]) => `---\ntype: paragraph\nid: paragraph:${CHAPTER}:${scene.slug}\nchapter: chapter:${CHAPTER}\nnumber: ${scene.number}\ntitle: ${scene.title}\nuid: sc-${scene.slug.replace(/-/g, "").slice(0, 10)}0\n---\n\n${scene.body}\n`;

async function summaryFile(path: string, targetType: "paragraph" | "chapter", targetId: string, source: string) {
  return { path, content: `---\ntype: readerEvaluationSummary\nid: summary-${targetType}\ntargetType: ${targetType}\ntargetId: ${targetId}\nreaderId: summary\nreaderName: Summary\nstatus: completed\nsourceContentHash: ${await hashReaderSource(source)}\ncreatedAt: 2026-12-01T10:00:00.000Z\n---\n\nThe readers want the ending tighter.\n` };
}

let local: LocalFirstBook;
const store = () => createBrowserBookStore(local.book, local.branch);
const context = () => ({ token: local.token, book: local.book, branch: local.branch, structure: local.structure, settings: DEFAULT_SETTINGS, accountScope: localWorkspaceScope() });
const paths = async (prefix: string) => (await store().list()).map((entry) => entry.path).filter((path) => path.startsWith(prefix));

beforeEach(async () => {
  await resetLocalWorkspace();
  mocks.calls = [];
  const chapterText = SCENES.map((scene) => `## ${scene.title}\n\n${scene.body}`).join("\n\n");
  local = await createLocalOnlyBook("The Glass Harbor", [
    { path: `chapters/${CHAPTER}/chapter.md`, content: `---\ntype: chapter\nid: chapter:${CHAPTER}\nnumber: 1\ntitle: The Rope\nuid: ch-rope00000001\n---\n\n# The Rope\n` },
    ...SCENES.map((scene) => ({ path: `chapters/${CHAPTER}/${scene.slug}.md`, content: sceneFile(scene) })),
    await summaryFile(`evaluations/readers/summaries/paragraphs/${CHAPTER}/002-the-knife.md`, "paragraph", `paragraph:${CHAPTER}:002-the-knife`, SCENES[1].body),
    await summaryFile(`evaluations/readers/summaries/chapters/${CHAPTER}.md`, "chapter", `chapter:${CHAPTER}`, chapterText),
  ]);
});

describe("the rewrite from the readers' feedback writes a proposal (D11)", () => {
  it("one scene: a proposal beside the current text, the working draft never written; the author uses it like any other", async () => {
    const proposal = await prepareParagraphFeedbackProposal({ ...context(), chapterSlug: CHAPTER, paragraphSlug: "002-the-knife" });
    expect(mocks.calls).toHaveLength(1);
    expect(proposal.currentFinalBody).toBe(SCENES[1].body);
    const manifest = await applyParagraphFeedbackProposal({ ...context(), proposal });
    expect(manifest.status).toBe("completed");
    expect(await paths("drafts/"), "the working draft is the author's: never written by a rewrite").toEqual([]);
    expect((await store().read(`chapters/${CHAPTER}/002-the-knife.md`))!.content).toBe(sceneFile(SCENES[1]));
    expect(manifest.candidateId).toMatch(/^cand-/);
    expect(manifest.modifiedFiles.map((file) => file.path)).toEqual([`editorial/candidates/prose/${manifest.candidateId}/002-the-knife.md`]);
    const { candidate } = (await loadProseCandidate((path) => store().read(path), manifest.candidateId!))!;
    expect([candidate.origin, candidate.target, candidate.status]).toEqual(["feedback", "final", "proposed"]);
    expect(candidate.scenes.map((scene) => [scene.slot, scene.body])).toEqual([["002-the-knife", mocks.body(1)]]);
    expect(candidate.sources.map((source) => [source.kind, source.path])).toEqual([["final", `chapters/${CHAPTER}/002-the-knife.md`], ["feedback", `evaluations/readers/summaries/paragraphs/${CHAPTER}/002-the-knife.md`]]);

    const used = await promoteWritingProposal({ store: store(), now: () => new Date() }, { candidateId: candidate.id, by: "author" });
    expect(used.status).toBe("applied");
    expect(parseMarkdown((await store().read(`chapters/${CHAPTER}/002-the-knife.md`))!.content).body).toBe(mocks.body(1));
    expect(await paths("drafts/")).toEqual([]);
  });

  it("a chapter: one proposal with every scene, written scene by scene; the drafts stay as they are", async () => {
    const manifest = await runChapterFeedbackRewrite({ ...context(), chapterSlug: CHAPTER, confirmed: true });
    expect(manifest.status).toBe("completed");
    expect(mocks.calls).toHaveLength(2);
    expect(await paths("drafts/")).toEqual([]);
    const { candidate } = (await loadProseCandidate((path) => store().read(path), manifest.candidateId!))!;
    expect(candidate.status).toBe("proposed");
    expect(candidate.scenes.map((scene) => [scene.slot, scene.body])).toEqual([["001-the-bell", mocks.body(1)], ["002-the-knife", mocks.body(2)]]);
    for (const scene of SCENES) expect((await store().read(`chapters/${CHAPTER}/${scene.slug}.md`))!.content).toBe(sceneFile(scene));
  });
});

vi.setConfig({ testTimeout: 60_000 });
