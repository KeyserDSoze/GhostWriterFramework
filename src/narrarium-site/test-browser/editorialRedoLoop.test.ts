import { describe, expect, it } from "vitest";
import { builtinReaderPersonas, builtinTeamProfiles, createEditorialRun, editorialPreset, outlineChapterPath, resolveEditorialConfig, serializeOutlineBook, serializeOutlineChapter, OUTLINE_BOOK_FILE, type EditorialRunRequest } from "narrarium-engine";
import { MemoryBookStore, seedBookFiles } from "narrarium-engine/testing";
import { requestOf, teamRef, type EditorialFormContext, type ScopeLabeler } from "@/editorial/form";
import { lastLoopOf, redoForm, redoPresetOf, redoRequests, redoTargetOf, summarizeLastLoop } from "@/editorial/redoLoop";

// «Redo the loop» of a draft of the Synopsis: which loop made it (its run keeps its whole configuration), what the quick loop asks (one round, the same room, the same vote), and the
// request it makes for each chapter. The draft that was not made by a loop (the author, Brainstorming) has none: the quick loop then asks what a loop asks by default.

const NOW = new Date("2026-12-01T09:00:00.000Z");
const TEAM = builtinTeamProfiles("en");
const READERS = builtinReaderPersonas("en");
const entry = (number: number, title: string) => ({ number, path: outlineChapterPath(number), title, body: "What happens.", origin: "author", contentDigest: `d${number}` }) as never;
const CONTEXT: EditorialFormContext = { entries: [entry(1, "The Gate"), entry(2, "The Harbour"), entry(3, "The Vault")], chapters: [], team: TEAM, readers: READERS, language: "en" };
const LABELS: ScopeLabeler = { saga: () => "The saga", book: () => "The Synopsis", chapter: (number, title) => `Chapter ${number}: ${title}`, scene: (number, title) => `Scene ${number}: ${title}` };
const provocateurs = TEAM.filter((profile) => profile.family === "provocateur" && profile.builtin).slice(0, 2).map(teamRef);
const guardians = TEAM.filter((profile) => profile.family === "guardian" && profile.builtin).slice(0, 1).map(teamRef);
const readers = READERS.slice(0, 2).map((reader) => reader.slug);

async function bookWithLoop(preset: "synopsis" | "chapter-design" = "synopsis"): Promise<{ store: MemoryBookStore; runId: string }> {
  const store = new MemoryBookStore({
    ...seedBookFiles(),
    [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: "A harbour town built on glass hides a lie.", origin: "author" }),
    [outlineChapterPath(1)]: serializeOutlineChapter({ number: 1, title: "The Gate", body: "Mira arrives.", origin: "author" }),
    [outlineChapterPath(2)]: serializeOutlineChapter({ number: 2, title: "The Harbour", body: "The boats are gone.", origin: "author" }),
  });
  const request: EditorialRunRequest = {
    preset,
    scope: preset === "synopsis" ? { kind: "book", ref: "book:self", label: "The Synopsis" } : { kind: "chapter", ref: "chapter:2", label: "Chapter 2" },
    objective: "Sharper stakes from the first page.",
    rounds: { count: 3, mode: "up-to", readerRounds: 2 },
    participants: { provocateurs, guardians, readers, readerIdeaReview: false, researcher: false },
    targets: { score: 9 },
    apply: "replace",
    limits: { maxCalls: 150 },
  };
  const created = await createEditorialRun({ store, now: () => NOW }, request, { createdBy: "author" });
  expect(created.problems).toEqual([]);
  return { store, runId: created.state!.config.runId };
}

describe("the loop that made a draft", () => {
  it("is read from the run the draft names, with its whole configuration; a draft with no run, or whose run is gone, has none", async () => {
    const { store, runId } = await bookWithLoop();
    const last = await lastLoopOf(store, { run: runId });
    expect(last?.runId).toBe(runId);
    expect(last?.config.rounds).toMatchObject({ count: 3, mode: "up-to", readerRounds: 2 });
    expect(last?.createdAt).toBe(NOW.toISOString());
    expect(await lastLoopOf(store, {})).toBeNull();
    expect(await lastLoopOf(store, { run: "run-does-not-exist" })).toBeNull();
  });

  it("is said in a few facts for the top of the dialog: the preset, the rounds, who took part, the vote, what happens to the result", async () => {
    const { store, runId } = await bookWithLoop();
    const summary = summarizeLastLoop((await lastLoopOf(store, { run: runId }))!.config);
    expect(summary).toMatchObject({ preset: "synopsis", rounds: 3, roundMode: "up-to", provocateurs: 2, guardians: 1, readers: 2, readerRounds: 2, score: 9, apply: "replace", researcher: false });
    expect(summary.objective).toBe("Sharper stakes from the first page.");
  });
});

describe("what a draft can be redone as", () => {
  it("an entry of the Synopsis is redone as the design of its chapter, the description of the book as the overview; a draft for an entry that does not exist yet cannot be redone", () => {
    expect(redoTargetOf({ target: { kind: "entry", number: 2 } })).toEqual({ kind: "entry", number: 2 });
    expect(redoTargetOf({ target: { kind: "book" } })).toEqual({ kind: "book" });
    expect(redoTargetOf({ target: { kind: "new-entry", number: 9 } })).toBeNull();
    expect(redoPresetOf({ kind: "entry", number: 2 })).toBe("chapter-design");
    expect(redoPresetOf({ kind: "book" })).toBe("book-overview");
  });
});

describe("the quick loop", () => {
  it("asks one round exactly, with the room, the vote and the notes of the last loop, and leaves the result as a draft beside the others", async () => {
    const { store, runId } = await bookWithLoop();
    const last = await lastLoopOf(store, { run: runId });
    const form = redoForm(last, CONTEXT, { kind: "entry", number: 2 });
    expect(form.preset).toBe("chapter-design");
    expect([form.rounds, form.roundMode]).toEqual(["1", "exact"]);
    expect(form.readerRounds).toBe("");
    expect([form.scopeKind, form.chapter]).toEqual(["chapter", "2"]);
    expect(form.provocateurs.sort()).toEqual([...provocateurs].sort());
    expect(form.guardians).toEqual(guardians);
    expect(form.readers.sort()).toEqual([...readers].sort());
    expect(form.targetScore).toBe("9");
    expect(form.objective).toBe("Sharper stakes from the first page.");
    expect(form.apply, "a quick loop is there to give another draft to choose from: it never replaces by itself").toBe("never");
    expect(editorialPreset(form.preset).modes).toContain(form.mode);
  });

  it("has the standard loop's settings, with one round, when no loop made the draft", () => {
    const form = redoForm(null, CONTEXT, { kind: "entry", number: 3 });
    expect(form.preset).toBe("chapter-design");
    expect([form.rounds, form.roundMode, form.apply]).toEqual(["1", "exact", "never"]);
    expect([form.scopeKind, form.chapter]).toEqual(["chapter", "3"]);
    expect(form.provocateurs.length).toBeGreaterThan(0);
  });

  it("makes one request for each chapter, each on its own chapter and valid for the engine, the same settings in all", async () => {
    const { store, runId } = await bookWithLoop();
    const form = redoForm(await lastLoopOf(store, { run: runId }), CONTEXT, { kind: "entry", number: 1 });
    const requests = redoRequests(form, [{ kind: "entry", number: 1 }, { kind: "entry", number: 3 }], CONTEXT, LABELS);
    expect(requests).toHaveLength(2);
    expect(requests.map((request) => request.scope.ref)).toEqual(["chapter:1", "chapter:3"]);
    expect(requests.map((request) => request.scope.label)).toEqual(["Chapter 1: The Gate", "Chapter 3: The Vault"]);
    for (const request of requests) {
      const resolved = resolveEditorialConfig({ request, runId: "run-cccccccc", now: NOW.toISOString(), createdBy: "author" });
      expect(resolved.problems).toEqual([]);
      expect(resolved.config.rounds).toMatchObject({ count: 1, mode: "exact" });
      expect(resolved.config.apply).toBe("never");
    }
    expect(requests[0].participants).toEqual(requests[1].participants);
    expect(requests[0].objective).toBe(requests[1].objective);
    expect(requestOf({ ...form, chapter: "1" }, CONTEXT, LABELS).scope.ref).toBe("chapter:1");
  });

  it("is one request for the description of the book, with the overview preset", async () => {
    const { store, runId } = await bookWithLoop();
    const form = redoForm(await lastLoopOf(store, { run: runId }), CONTEXT, { kind: "book" });
    expect(form.preset).toBe("book-overview");
    const [request] = redoRequests(form, [{ kind: "book" }], CONTEXT, LABELS);
    expect(request.scope).toMatchObject({ kind: "book", ref: "book:self" });
    expect(resolveEditorialConfig({ request, runId: "run-dddddddd", now: NOW.toISOString(), createdBy: "author" }).problems).toEqual([]);
  });
});
