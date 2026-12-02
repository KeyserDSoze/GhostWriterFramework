import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scriptToProse, type PipelineSource } from "@/narrarium/pipeline";
import { scriptBriefInput } from "@/narrarium/scriptBrief";
import { assertProvidersClean } from "./helpers/fakeProvider";
import { compatible } from "./helpers/aiFixtures";
import { provide, resetStores, routeOf, speak } from "./helpers/copilotHarness";

// F-S2: «Script → draft» sends the Ghostwriter the brief of the Script, never the raw Script: the truth of a secret the reader may not know yet at
// this chapter, what a dialogue hides about it, the author's comments and notes do not leave the book; the secret is framed as a constraint. The
// request is the one the provider receives (a fake provider at the boundary, the real router).

const SCRIPT = [
  "# COMMENT-PRIVATE-1 the keeper is her father",
  "@scene_goal{Reach the lamp room}",
  "@pov{character:mira}",
  "{section title=\"The stairs\"",
  "  [action] Mira climbs the stairs.",
  "  {secret ref=secret:the-keeper mode=protect",
  "    [surface] The keeper avoids her eyes.",
  "    [truth] TRUTH-PRIVATE-2 the keeper built the lighthouse to hide a debt.",
  "    [dialogue_hidden] HIDDEN-PRIVATE-3 they speak of the debt",
  "    [forbidden] lighthouse debt",
  "  }",
  "  [note] NOTE-PRIVATE-4 check the tides",
  "}",
].join("\n");

const structure = {
  language: "en",
  ghostwriters: [],
  chapters: [{ slug: "002-stairs", path: "chapters/002-stairs", title: "Stairs", paragraphs: [], hasResume: false, hasEvaluation: false }, { slug: "005-the-debt", path: "chapters/005-the-debt", title: "The debt", paragraphs: [], hasResume: false, hasEvaluation: false }],
  secrets: [{ path: "secrets/the-keeper.md", sha: "", size: 0, name: "The Keeper's Debt", revealIn: "chapter:005-the-debt" }],
  characters: [{ path: "characters/mira.md", sha: "", size: 0, name: "Mira Vale" }],
  locations: [], items: [], factions: [], timelines: [],
} as unknown as PipelineSource["structure"];

describe("«Script → draft» and the Ghostwriter's brief", () => {
  beforeEach(resetStores);
  afterEach(() => {
    vi.unstubAllGlobals();
    assertProvidersClean();
  });

  it("sends the direction of the scene and the secret as a constraint, never its truth before the reader may know it", async () => {
    const ai = compatible("writer");
    const provider = provide([ai], speak("Mira climbed the stairs."));
    const source: PipelineSource = { token: "", owner: "", repo: "", branch: "main", accountScope: null, settings: routeOf("default", [ai]), structure, chapter: structure.chapters[0] };
    expect(await scriptToProse(source, SCRIPT)).toBe("Mira climbed the stairs.");
    const sent = provider.calls.map((call) => call.rawBody).join("\n");
    for (const marker of ["TRUTH-PRIVATE-2", "HIDDEN-PRIVATE-3", "COMMENT-PRIVATE-1", "NOTE-PRIVATE-4", "@scene_goal{", "[truth]"]) expect(sent).not.toContain(marker);
    for (const expected of ["Reach the lamp room", "Point of view: Mira Vale", "Mira climbs the stairs.", "The keeper avoids her eyes.", "HIDDEN until chapter 5", "Never write: lighthouse debt"]) expect(sent).toContain(expected);
  });

  it("gives the truth once the chapter is at or after the reader's threshold", () => {
    const later = scriptBriefInput(structure, { slug: "006-after" }, SCRIPT);
    expect(later.chapterNumber).toBe(6);
    expect(later.secrets).toEqual([{ ref: "secret:the-keeper", revealIn: "chapter:005-the-debt" }]);
    expect(later.names).toEqual({ "character:mira": "Mira Vale" });
  });
});
