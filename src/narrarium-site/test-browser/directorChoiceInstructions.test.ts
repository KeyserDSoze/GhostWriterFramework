import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { serializeInstructions } from "narrarium-engine";
import { askDirectorVersionChoice } from "@/compare/directorChoice";
import { versionUnitInstructions } from "@/narrarium/unitInstructions";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { setAiOperationAccountScope } from "@/assistant/accountScopedOperation";
import { assertProvidersClean } from "./helpers/fakeProvider";
import { compatible } from "./helpers/aiFixtures";
import { provide, resetStores, routeOf, speakCall } from "./helpers/copilotHarness";

// B32: «Let the Director choose» in the app reads the author's persistent instructions of the unit the two versions are about, with the constraints of the
// book: what neither version may break. The request is the one the provider receives (a fake provider at the boundary, the real router).

describe("the Director's choice and the author's instructions (B32)", () => {
  beforeEach(() => {
    resetStores();
    // A browser that is not signed in: its AI calls are the local workspace's.
    setAiOperationAccountScope(localWorkspaceScope());
  });
  afterEach(() => {
    setAiOperationAccountScope(null);
    vi.unstubAllGlobals();
    assertProvidersClean();
  });

  it("sends the instructions of the unit with the constraints, and nothing more when there are none", async () => {
    const ai = compatible("director");
    const reply = { choice: "A", rationale: "A keeps the voice.", strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: true };
    const provider = provide([ai], speakCall(reply));
    const settings = routeOf("director", [ai]);
    const asked = await askDirectorVersionChoice({ settings, current: "Mira waits.", draft: "Mira shouts.", language: "en", seed: "cand-1", constraints: "LOCKED: Elio never dies.", instructions: "PERSISTENT INSTRUCTIONS OF THE AUTHOR\n- [in-001] Mira never raises her voice. CHAPTER-RULE" });
    expect(asked.status).toBe("ready");
    const sent = provider.calls[0].rawBody;
    expect(sent).toContain("LOCKED: Elio never dies.");
    expect(sent).toContain("CHAPTER-RULE");
    await askDirectorVersionChoice({ settings, current: "Mira waits.", draft: "Mira shouts.", language: "en", seed: "cand-1" });
    expect(provider.calls[1].rawBody).not.toContain("WHAT THE TEXT MUST RESPECT");
  });
});

describe("the instructions of a unit of the comparisons (B32)", () => {
  const AT = "2026-12-02T10:00:00.000Z";
  const instruction = (id: string, scope: string, text: string, target?: string) => ({ id, scope, text, status: "active", by: "author", created: AT, updated: AT, rev: 1, history: [], ...(target ? { target } : {}) });
  const files = new Map<string, string>([
    ["editorial/instructions.md", serializeInstructions({ instructions: [
      instruction("in-001", "chapter", "By the uid of the chapter. CHAPTER-RULE", "chapter:ch-222222222222"),
      instruction("in-002", "script", "Scripts of chapter 2. SCRIPT-RULE", "chapter:2"),
      instruction("in-003", "scene", "The quay scene. SCENE-RULE", "scene:sc-aaaaaaaaaaaa"),
      instruction("in-004", "prose", "Prose of chapter 2. PROSE-RULE", "chapter:2"),
      instruction("in-005", "synopsis", "Short entries. SYNOPSIS-RULE"),
    ], notes: "" } as never)],
    ["outline/chapters/002.md", "---\ntype: outline-chapter\nnumber: 2\ntitle: Pier\nuid: ch-222222222222\n---\n\nMira waits.\n"],
    ["chapters/002-pier/chapter.md", "---\ntype: chapter\nnumber: 2\ntitle: Pier\nuid: ch-222222222222\n---\n"],
    ["chapters/002-pier/001-quay.md", "---\ntype: paragraph\nnumber: 1\ntitle: Quay\nuid: sc-aaaaaaaaaaaa\n---\n\nMira waits.\n"],
  ]);
  const read = async (path: string) => files.get(path) ?? null;

  it("reads them for an entry, the Scripts of scenes and the prose of a chapter, finding the chapter and the scenes by their uids", async () => {
    const design = await versionUnitInstructions(read, { level: "design", target: "entry", number: 2 });
    for (const mark of ["CHAPTER-RULE", "SYNOPSIS-RULE"]) expect(design).toContain(mark);
    for (const mark of ["SCRIPT-RULE", "PROSE-RULE"]) expect(design).not.toContain(mark);
    const scripting = await versionUnitInstructions(read, { level: "scripting", chapter: "002-pier", scenes: ["001-quay"] });
    for (const mark of ["CHAPTER-RULE", "SCRIPT-RULE", "SCENE-RULE"]) expect(scripting).toContain(mark);
    expect(scripting).not.toContain("PROSE-RULE");
    const writing = await versionUnitInstructions(read, { level: "writing", chapter: "002-pier" }, ["001-quay"]);
    for (const mark of ["CHAPTER-RULE", "PROSE-RULE", "SCENE-RULE"]) expect(writing).toContain(mark);
    expect(await versionUnitInstructions(async () => null, { level: "design", target: "book" })).toBe("");
  });
});
