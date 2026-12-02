import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { serializeInstructions } from "narrarium-engine";
import { assertProvidersClean } from "./helpers/fakeProvider";
import { compatible } from "./helpers/aiFixtures";
import { provide, resetStores, routeOf, speak } from "./helpers/copilotHarness";

// B32 in the web app's own actions (the editor's «Script → draft», «Improve», «Draft → Script»…): the author's persistent instructions of the chapter and
// its scene reach the Ghostwriter with the other context, at the level of the work (Writing for prose, Scripting for a Script), and the instructions of
// another chapter, or disabled ones, do not. The request is the one the provider receives (a fake provider at the boundary, the real router).

const files = vi.hoisted(() => new Map<string, string>());

vi.mock("@/github/githubClient", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/github/githubClient")>();
  return {
    ...original,
    loadFileContent: vi.fn(async (_token: string, _owner: string, _repo: string, path: string) => {
      const text = files.get(path);
      if (text === undefined) throw new Error(`not found: ${path}`);
      return text;
    }),
  };
});

import { improveProse, proseToScript, scriptToProse, type PipelineSource } from "@/narrarium/pipeline";

const AT = "2026-12-02T10:00:00.000Z";
const instruction = (id: string, scope: string, text: string, extra: Record<string, unknown> = {}) => ({ id, scope, text, status: "active", by: "author", created: AT, updated: AT, rev: 1, history: [], ...extra });

const structure = {
  language: "en",
  ghostwriters: [],
  chapters: [
    { slug: "002-stairs", path: "chapters/002-stairs", title: "Stairs", uid: "ch-222222222222", paragraphs: [{ slug: "001-the-climb", path: "chapters/002-stairs/001-the-climb.md", title: "The climb", uid: "sc-aaaaaaaaaaaa" }], hasResume: false, hasEvaluation: false },
    { slug: "003-lamp", path: "chapters/003-lamp", title: "Lamp", paragraphs: [], hasResume: false, hasEvaluation: false },
  ],
  secrets: [], characters: [], locations: [], items: [], factions: [], timelines: [],
} as unknown as PipelineSource["structure"];

describe("the author's persistent instructions in the editor's actions (B32)", () => {
  beforeEach(() => {
    resetStores();
    files.clear();
    files.set("editorial/instructions.md", serializeInstructions({
      instructions: [
        instruction("in-001", "chapter", "Mira never raises her voice. CHAPTER-RULE", { target: "chapter:ch-222222222222" }),
        instruction("in-002", "prose", "Present tense. PROSE-RULE", { target: "chapter:2" }),
        instruction("in-003", "scene", "The climb is slow. SCENE-RULE", { target: "scene:sc-aaaaaaaaaaaa" }),
        instruction("in-004", "script", "Every Script names the light. SCRIPT-RULE", { target: "chapter:ch-222222222222" }),
        instruction("in-005", "chapter", "Only for the lamp. OTHER-RULE", { target: "chapter:3" }),
        instruction("in-006", "chapter", "An old wish. DISABLED-RULE", { target: "chapter:2", status: "disabled" }),
        instruction("in-007", "book", "No flashbacks. BOOK-RULE"),
      ],
      notes: "",
    } as never));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    assertProvidersClean();
  });

  const source = (settings: PipelineSource["settings"]): PipelineSource => ({ token: "", owner: "o", repo: "r", branch: "main", accountScope: null, settings, structure, chapter: structure.chapters[0], paragraph: structure.chapters[0].paragraphs[0] });

  it("«Script → draft» and «Improve» send the Writing's instructions of the chapter and its scene, never another chapter's or a disabled one", async () => {
    const ai = compatible("writer");
    const provider = provide([ai], speak("Mira climbed the stairs."));
    await scriptToProse(source(routeOf("default", [ai])), "[action] Mira climbs the stairs.");
    await improveProse(source(routeOf("default", [ai])), "Mira climbed.", null);
    for (const call of provider.calls) {
      for (const mark of ["PERSISTENT INSTRUCTIONS OF THE AUTHOR", "CHAPTER-RULE", "PROSE-RULE", "SCENE-RULE", "BOOK-RULE"]) expect(call.rawBody).toContain(mark);
      for (const mark of ["OTHER-RULE", "DISABLED-RULE", "SCRIPT-RULE"]) expect(call.rawBody).not.toContain(mark);
    }
    expect(provider.calls.length).toBe(2);
  });

  it("«Draft → Script» sends the Scripting's instructions, not the prose's", async () => {
    const ai = compatible("writer");
    const provider = provide([ai], speak("[action] Mira climbs."));
    await proseToScript(source(routeOf("default", [ai])), "Mira climbed the stairs.");
    const sent = provider.calls.map((call) => call.rawBody).join("\n");
    for (const mark of ["CHAPTER-RULE", "SCRIPT-RULE", "SCENE-RULE", "BOOK-RULE"]) expect(sent).toContain(mark);
    expect(sent).not.toContain("PROSE-RULE");
  });

  it("a book without instructions is asked what it always was", async () => {
    files.clear();
    const ai = compatible("writer");
    const provider = provide([ai], speak("Mira climbed the stairs."));
    await scriptToProse(source(routeOf("default", [ai])), "[action] Mira climbs the stairs.");
    expect(provider.calls[0].rawBody).not.toContain("PERSISTENT INSTRUCTIONS");
  });
});
