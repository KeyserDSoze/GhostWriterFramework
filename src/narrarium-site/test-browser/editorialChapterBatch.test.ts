import { describe, expect, it } from "vitest";
import { EDITORIAL_PRESETS, builtinAuditors, builtinReaderPersonas, builtinTeamProfiles, mergeAuditors, resolveEditorialConfig, type EditorialPresetId, type EditorialRunRequest, type OutlineChapterEntry } from "narrarium-engine";
import { initialRunForm, requestOf, teamRef, type EditorialFormContext, type EditorialRunForm, type ScopeLabeler } from "@/editorial/form";
import {
  chapterBatchOffered,
  chapterBatchRequests,
  chapterBatchTargets,
  chapterRange,
  chosenBatchNumbers,
  compactRanges,
  consecutiveChapters,
  isChapterBatchPreset,
  withChapterDesignForAll,
} from "@/editorial/chapterBatch";

// «One loop for each chapter»: the presets that work on one chapter can go over all the chapters of the book or over some of them, one run for each, all with the settings of the
// form. Which chapters a preset goes over (the entries of the Synopsis for a design, which lives in the entry; every chapter for prose and Scripts), the requests (one for each,
// the scope the only difference), and the switch from the loop of the whole Synopsis to the design of all the chapters.

const entry = (number: number, title: string): OutlineChapterEntry => ({ number, path: `outline/chapters/${String(number).padStart(3, "0")}.md`, title, body: "What happens.", origin: "author", contentDigest: `d${number}`, intact: false, frontmatter: {} });
const written = (number: number, title: string, scenes: string[] = ["001-arrival"]) => ({ number, title, slug: `${String(number).padStart(3, "0")}-${title.toLowerCase().replace(/\s+/g, "-")}`, scenes: scenes.map((slug) => ({ slug, title: slug })) });
const TEAM = builtinTeamProfiles("en");
const READERS = builtinReaderPersonas("en");
const AUDITORS = mergeAuditors({ builtins: builtinAuditors("en"), book: [] });
const LABELS: ScopeLabeler = { saga: () => "The saga", book: () => "The Synopsis", chapter: (number, title) => `Chapter ${number}: ${title}`, scene: (number, title) => `Scene ${number}: ${title}` };
// The Synopsis has chapters 1 to 5; chapters 1 and 2 are written, and so is a chapter 7 that the Synopsis does not have (an old chapter).
const CONTEXT: EditorialFormContext = {
  entries: [entry(1, "The Gate"), entry(2, "The Harbour"), entry(3, "The Vault"), entry(4, "The Tower"), entry(5, "The Sea")],
  chapters: [written(1, "The Gate"), written(2, "The Harbour", []), written(7, "The Lost Chapter")],
  team: TEAM,
  readers: READERS,
  auditors: AUDITORS,
  language: "en",
};
const numbersOf = (choices: ReadonlyArray<{ number: number }>) => choices.map((choice) => choice.number);

describe("which presets can go over several chapters", () => {
  it("are those that work on a chapter and on nothing else: the design, the scenes, the prose and the Scripts of a chapter", () => {
    expect(EDITORIAL_PRESETS.filter((preset) => isChapterBatchPreset(preset as EditorialPresetId)).sort()).toEqual(["chapter-design", "chapter-scripting", "chapter-writing", "scene-design"]);
  });

  it("is offered only when there are at least two chapters to go over", () => {
    expect(chapterBatchOffered("chapter-design", CONTEXT)).toBe(true);
    expect(chapterBatchOffered("synopsis", CONTEXT)).toBe(false);
    expect(chapterBatchOffered("book-review", CONTEXT)).toBe(false);
    expect(chapterBatchOffered("chapter-design", { ...CONTEXT, entries: [entry(1, "The Gate")], chapters: [] })).toBe(false);
    expect(chapterBatchOffered("chapter-design", { ...CONTEXT, entries: [], chapters: [written(1, "The Gate"), written(2, "The Harbour")] })).toBe(false);
    expect(chapterBatchOffered("chapter-writing", { ...CONTEXT, entries: [], chapters: [written(1, "The Gate"), written(2, "The Harbour")] })).toBe(true);
  });
});

describe("which chapters a preset goes over", () => {
  it.each(["chapter-design", "scene-design"] as const)("%s: the entries of the Synopsis, since the design is kept in the entry; a written chapter without one is left out, and said", (preset) => {
    const targets = chapterBatchTargets(preset, CONTEXT);
    expect(targets.kind).toBe("entries");
    expect(numbersOf(targets.chapters)).toEqual([1, 2, 3, 4, 5]);
    expect(targets.chapters.map((choice) => choice.written)).toEqual([true, true, false, false, false]);
    expect(targets.leftOut).toEqual([{ number: 7, title: "The Lost Chapter", reason: "noEntry" }]);
  });

  it.each(["chapter-writing", "chapter-scripting"] as const)("%s: every chapter of the book, planned or written, and none left out", (preset) => {
    const targets = chapterBatchTargets(preset, CONTEXT);
    expect(targets.kind).toBe("chapters");
    expect(numbersOf(targets.chapters)).toEqual([1, 2, 3, 4, 5, 7]);
    expect(targets.leftOut).toEqual([]);
  });

  it("never invents an entry: a book without a Synopsis has no chapter to design", () => {
    const targets = chapterBatchTargets("chapter-design", { ...CONTEXT, entries: [] });
    expect(targets.chapters).toEqual([]);
    expect(numbersOf(chapterBatchTargets("chapter-design", { ...CONTEXT, entries: [] }).leftOut)).toEqual([1, 2, 7]);
  });

  it("goes by the number of the chapter, in order, whatever the order the Synopsis is read in", () => {
    const shuffled = { ...CONTEXT, entries: [entry(3, "The Vault"), entry(1, "The Gate"), entry(2, "The Harbour")], chapters: [] };
    expect(numbersOf(chapterBatchTargets("chapter-design", shuffled).chapters)).toEqual([1, 2, 3]);
  });
});

describe("the chapters a choice of the author comes to", () => {
  const targets = chapterBatchTargets("chapter-design", CONTEXT);

  it("«all»: every chapter the preset goes over; «some»: those ticked that it goes over, in order; «one»: none (the single start is the launcher's own)", () => {
    expect(chosenBatchNumbers("all", [], targets)).toEqual([1, 2, 3, 4, 5]);
    expect(chosenBatchNumbers("some", [4, 2, 9, 7, 2], targets)).toEqual([2, 4]);
    expect(chosenBatchNumbers("some", [], targets)).toEqual([]);
    expect(chosenBatchNumbers("one", [1, 2], targets)).toEqual([]);
  });

  it("a range takes the chapters between two numbers, in either order, and only those the preset goes over", () => {
    expect(chapterRange(2, 4, targets)).toEqual([2, 3, 4]);
    expect(chapterRange(4, 2, targets)).toEqual([2, 3, 4]);
    expect(chapterRange(5, 5, targets)).toEqual([5]);
    expect(chapterRange(4, 9, targets)).toEqual([4, 5]);
    expect(chapterRange(6, 9, targets)).toEqual([]);
    expect(chapterRange(Number.NaN, 3, targets)).toEqual([]);
  });

  it("said as compact ranges for a reader of the screen: «1–3, 7, 9–11»", () => {
    expect(compactRanges([1, 2, 3, 7, 9, 10, 11])).toBe("1–3, 7, 9–11");
    expect(compactRanges([4])).toBe("4");
    expect(compactRanges([1, 2])).toBe("1–2");
    expect(compactRanges([5, 3, 4, 3])).toBe("3–5");
    expect(compactRanges([])).toBe("");
  });

  it("says whether the chapters follow one another (the money of a budget can then be said to run out «at about chapter N»)", () => {
    expect(consecutiveChapters([3, 4, 5])).toEqual({ first: 3, count: 3 });
    expect(consecutiveChapters([3])).toEqual({ first: 3, count: 1 });
    expect(consecutiveChapters([1, 2, 4])).toBeNull();
    expect(consecutiveChapters([])).toBeNull();
  });
});

describe("the requests of a loop for each chapter", () => {
  const readers = READERS.slice(0, 2).map((reader) => reader.slug);
  const provocateurs = TEAM.filter((profile) => profile.family === "provocateur" && profile.builtin).slice(0, 2).map(teamRef);
  const guardians = TEAM.filter((profile) => profile.family === "guardian" && profile.builtin).slice(0, 1).map(teamRef);
  const form = (patch: Partial<EditorialRunForm> = {}): EditorialRunForm => ({
    ...initialRunForm(CONTEXT, "chapter-design"),
    scopeKind: "chapter",
    objective: "Make every chapter end on a question.",
    rounds: "3",
    roundMode: "up-to",
    readers,
    provocateurs,
    guardians,
    targetScore: "8.5",
    maxCalls: "300",
    maxCost: "4",
    apply: "ask",
    ...patch,
  });
  const withoutScope = (request: EditorialRunRequest) => { const { scope: _scope, ...rest } = request; return rest; };

  it("are one for each chapter, in order, with the scope of the chapter and every other setting the same", () => {
    const requests = chapterBatchRequests(form(), [1, 3, 4], CONTEXT, LABELS);
    expect(requests.map((request) => request.scope)).toEqual([
      { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1: The Gate" },
      { kind: "chapter", ref: "chapter:3", chapter: 3, label: "Chapter 3: The Vault" },
      { kind: "chapter", ref: "chapter:4", chapter: 4, label: "Chapter 4: The Tower" },
    ]);
    expect(requests).toHaveLength(3);
    for (const request of requests) {
      expect(withoutScope(request)).toEqual(withoutScope(requests[0]));
      expect(request).toMatchObject({ preset: "chapter-design", objective: "Make every chapter end on a question.", rounds: { count: 3, mode: "up-to" }, apply: "ask", limits: { maxCalls: 300, maxCost: 4 }, targets: { score: 8.5 } });
      expect(request.participants?.readers).toEqual(readers);
      expect(request.participants?.provocateurs).toEqual(provocateurs);
      expect(request.participants?.guardians).toEqual(guardians);
    }
  });

  it("each is the request the single start makes for that chapter, and each is accepted by the engine", () => {
    for (const request of chapterBatchRequests(form(), [1, 2, 3, 4, 5], CONTEXT, LABELS)) {
      expect(request).toEqual(requestOf(form({ chapter: String(request.scope.chapter) }), CONTEXT, LABELS));
      expect(resolveEditorialConfig({ request, runId: "run-preview0", now: "2026-12-01T09:00:00.000Z", createdBy: "author" }).problems).toEqual([]);
    }
  });

  it("follows the preset of the form, and drops what belongs to another part of the book (the scene, the versions)", () => {
    const requests = chapterBatchRequests(form({ preset: "chapter-scripting", scene: "001-the-gate#001-arrival", versions: ["run-x/candidate:y"] }), [1, 2], CONTEXT, LABELS);
    expect(requests.map((request) => request.preset)).toEqual(["chapter-scripting", "chapter-scripting"]);
    expect(requests.map((request) => request.scope.ref)).toEqual(["chapter:1", "chapter:2"]);
  });

  it("reads the author's open notes only for the chapters that are written (a planned chapter has none)", () => {
    const requests = chapterBatchRequests(form({ annotations: true }), [1, 3], CONTEXT, LABELS);
    expect(requests[0].inputs?.annotations).toBe(true);
    expect(requests[1].inputs?.annotations ?? false).toBe(false);
  });

  it("makes none for no chapter", () => {
    expect(chapterBatchRequests(form(), [], CONTEXT, LABELS)).toEqual([]);
  });
});

describe("from the loop of the whole Synopsis to the design of every chapter", () => {
  const readers = READERS.slice(0, 2).map((reader) => reader.slug);
  const synopsis = (patch: Partial<EditorialRunForm> = {}): EditorialRunForm => ({ ...initialRunForm(CONTEXT, "synopsis"), rounds: "4", roundMode: "exact", readers, objective: "A tighter middle.", maxCalls: "400", ...patch });

  it("takes the design of a chapter for a chapter, and keeps what the author already set: the rounds, the readers, the objective, the limits, what happens to the result", () => {
    const form = withChapterDesignForAll(synopsis({ apply: "delegate", targetScore: "9", maxCost: "5" }), CONTEXT);
    expect(form.preset).toBe("chapter-design");
    expect(form.scopeKind).toBe("chapter");
    expect([form.chapter, form.scene, form.versions]).toEqual(["", "", []]);
    expect([form.rounds, form.roundMode]).toEqual(["4", "exact"]);
    expect(form.readers).toEqual(readers);
    expect(form.objective).toBe("A tighter middle.");
    expect([form.maxCalls, form.maxCost, form.targetScore, form.apply]).toEqual(["400", "5", "9", "delegate"]);
  });

  it("keeps the Provocateurs and the Guardians that the design of a chapter offers, and leaves out those it does not", () => {
    const design = chapterBatchTargets("chapter-design", CONTEXT);
    expect(design.kind).toBe("entries");
    const form = withChapterDesignForAll(synopsis({ provocateurs: [...TEAM.filter((profile) => profile.family === "provocateur" && profile.builtin).map(teamRef), "someone-who-left"], guardians: ["a-guardian-that-is-gone"], guardianDialogue: true }), CONTEXT);
    expect(form.provocateurs).not.toContain("someone-who-left");
    expect(form.provocateurs.length).toBeGreaterThan(0);
    expect(form.guardians).toEqual([]);
    expect(form.guardianDialogue).toBe(false);
  });

  it("keeps the mode when the design of a chapter has it, and the vote criteria only for its own rubric", () => {
    const form = withChapterDesignForAll(synopsis({ mode: "refine", criteriaTargets: { interest: "8", not_a_criterion_of_a_chapter: "9" } }), CONTEXT);
    expect(form.mode).toBe("refine");
    expect(Object.keys(form.criteriaTargets).every((criterion) => criterion !== "not_a_criterion_of_a_chapter")).toBe(true);
  });

  it("makes requests the engine accepts, for every chapter of the Synopsis", () => {
    const form = withChapterDesignForAll(synopsis(), CONTEXT);
    const requests = chapterBatchRequests(form, chosenBatchNumbers("all", [], chapterBatchTargets("chapter-design", CONTEXT)), CONTEXT, LABELS);
    expect(requests).toHaveLength(5);
    for (const request of requests) expect(resolveEditorialConfig({ request, runId: "run-preview0", now: "2026-12-01T09:00:00.000Z", createdBy: "author" }).problems).toEqual([]);
  });
});
