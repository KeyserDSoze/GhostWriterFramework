import { describe, expect, it } from "vitest";
import { PLAN_BATCH_CHAPTERS, createAutopilotState, pendingPlanningGate, type AutopilotState, type EnvironmentSelection, type EnvironmentSelectionUnit } from "narrarium-engine";
import { DOT_MARKS, OBJECT_STATES, PLAN_BATCH, isQuiet, markOfState, progressDots, runOutcomeMark, sceneMarks, type DotsInput, type DotsObject, type UnitRow } from "@/autopilot/progressDots";
import { approvedPlanningOf, chapter, longPlan, planOf, scene, waitingPlanningOf } from "./helpers/autopilotFixtures";
import { cpuMs } from "./helpers/cpuTime";

const T0 = "2026-11-22T09:00:00.000Z";
const base = (patch: Partial<AutopilotState> = {}): AutopilotState => ({ ...createAutopilotState(new Date(T0)), status: "paused", phase: "write", ...patch });

type Family = "design" | "scripting" | "writing";

/** A selection of the pilot (version 2): the stages that are on, the chapters, and the units it keeps (a run of each, or a unit held back). */
function selectionOf(chapters: number[], families: Family[], patch: Partial<EnvironmentSelection> = {}): EnvironmentSelection {
  return { version: 2, input: { stages: families.map((family) => `${family}-create`), chapters, validate: "end", language: "en" }, next: [], units: [], ...patch } as EnvironmentSelection;
}

/** The unit of a chapter's run in a stage of a family (`create`), as the autopilot keeps it. */
const unitOf = (family: Family, chapter: number, runId?: string, status: EnvironmentSelectionUnit["status"] = "created"): EnvironmentSelectionUnit => ({ stage: `${family}-create`, ref: `chapter:${chapter}`, chapter, label: `Chapter ${chapter}`, action: "create", status, ...(runId ? { runIds: [runId] } : {}) });

function editorialOf(selection: EnvironmentSelection, patch: Partial<NonNullable<AutopilotState["editorial"]>> = {}): NonNullable<AutopilotState["editorial"]> {
  return { runs: [], done: [], purpose: "run", startedAt: T0, cursor: 0, selection, ...patch };
}

const mark = (input: DotsInput, object: DotsObject, number: number) => progressDots(input).objects[object].items.find((item) => item.number === number)!;
const requestedNumbers = (input: DotsInput, object: DotsObject) => progressDots(input).objects[object].items.filter((item) => item.requested).map((item) => item.number);

describe("the states of the three objects", () => {
  it("has its own real states for each object, and each is one of the seven marks", () => {
    expect(OBJECT_STATES.plan).toEqual(["todo", "drafted", "working", "review", "waiting-author", "done", "error"]);
    expect(OBJECT_STATES.scripting).toEqual(["no-script", "script-ready", "working", "review", "waiting-author", "consolidated", "error"]);
    expect(OBJECT_STATES.writing).toEqual(["not-written", "written", "working", "review", "waiting-author", "approved", "error"]);
    for (const object of ["plan", "scripting", "writing"] as const) {
      expect(OBJECT_STATES[object].map((state) => markOfState(object, state)).sort()).toEqual([...DOT_MARKS].sort());
    }
  });

  it("reads the outcome of an editorial run as a failure, a wait for the author or an approval", () => {
    expect(["failed", "budget_exhausted", "incomplete"].map((status) => runOutcomeMark(status as never))).toEqual(["error", "error", "error"]);
    expect(["needs_human", "awaiting_human", "completed_proposed"].map((status) => runOutcomeMark(status as never))).toEqual(["waiting", "waiting", "waiting"]);
    expect(["approved", "applied", "verified"].map((status) => runOutcomeMark(status as never))).toEqual(["done", "done", "done"]);
    expect(["queued", "running", "paused", "cancelled", "superseded"].map((status) => runOutcomeMark(status as never))).toEqual([null, null, null, null, null]);
  });

  it("copies two rules of the engine and holds them equal", () => {
    expect(PLAN_BATCH).toBe(PLAN_BATCH_CHAPTERS);
    const cases = [
      { plan: planOf([]), planning: waitingPlanningOf() },
      { plan: { ...planOf([]), approved: false }, planning: waitingPlanningOf() },
      { plan: planOf([]), planning: approvedPlanningOf() },
      { plan: planOf([]), planning: undefined },
      { plan: null, planning: undefined },
    ];
    for (const state of cases) {
      const dots = progressDots({ state: base({ plan: state.plan, planning: state.planning }), status: "waiting-author" });
      const waiting = Boolean(pendingPlanningGate({ plan: state.plan, planning: state.planning }));
      expect(dots.objects.plan.items.length).toBe(0);
      // With a chapter in the plan the gate shows as a wait for the author on every chapter of it, and only then.
      const withChapter = progressDots({ state: base({ plan: state.plan ? { ...state.plan, chapters: [chapter(1, "planned")] } : null, planning: state.planning }), status: "waiting-author" });
      expect((withChapter.objects.plan.items[0]?.mark === "waiting")).toBe(waiting || Boolean(state.plan && !state.plan.approved));
    }
  });
});

describe("the plan", () => {
  it("is done for an approved plan, and shows a plan that waits for the author on each of its chapters", () => {
    const chapters = longPlan(4, 4);
    const approved = progressDots({ state: base({ plan: planOf(chapters), planning: approvedPlanningOf(), status: "completed", phase: "completed" }) });
    expect(approved.objects.plan.items.map((item) => item.state)).toEqual(["done", "done", "done", "done"]);
    expect(approved.objects.plan.focus).toBe(false);
    const waiting = progressDots({ state: base({ status: "waiting-author", phase: "plan", plan: planOf(chapters), planning: waitingPlanningOf() }) });
    expect(waiting.objects.plan.items.map((item) => item.state)).toEqual(Array(4).fill("waiting-author"));
    expect(waiting.objects.plan.items.every((item) => item.requested)).toBe(true);
    expect(waiting.active).toBe("plan");
  });

  it("is drafted while the plan is not approved, working while it is made and in review while the readers read it", () => {
    const state = base({ status: "running", phase: "plan", plan: { ...planOf(longPlan(3, 0)), approved: false } });
    expect(progressDots({ state }).objects.plan.items.map((item) => item.state)).toEqual(["drafted", "drafted", "drafted"]);
    const working = progressDots({ state, live: { task: "plan-review" } });
    expect(working.objects.plan.items.map((item) => item.state)).toEqual(["working", "working", "working"]);
    expect(working.active).toBe("plan");
  });

  it("regenerates only the batches the revision asks for", () => {
    const chapters = longPlan(45, 0);
    const state = base({ status: "running", phase: "plan", plan: { ...planOf(chapters), approved: false, revisionNotes: ["x"], revisionBatches: [21] } });
    const items = progressDots({ state, live: { task: "replan" } }).objects.plan.items;
    expect(items.filter((item) => item.state === "working").map((item) => item.number)).toEqual(Array.from({ length: 20 }, (_, index) => 21 + index));
  });

  it("follows the Design ledger for a book with no plan: consolidated, reopened, waiting for a decision, drafted, empty", () => {
    const rows: UnitRow[] = [
      { chapter: 1, phase: "consolidated" },
      { chapter: 2, phase: "reopened" },
      { chapter: 3, phase: "decision" },
      { chapter: 4, phase: "working" },
      { chapter: 5, phase: "todo" },
      { chapter: 6, phase: "consolidated", attention: true },
      { chapter: 7, phase: "review" },
    ];
    const dots = progressDots({ state: null, units: { design: rows } });
    expect(dots.objects.plan.items.map((item) => item.state)).toEqual(["done", "review", "waiting-author", "drafted", "todo", "review", "working"]);
    expect(dots.objects.plan.known).toBe(true);
    expect(dots.objects.plan.focus).toBe(false);
  });

  it("shows a failed run of the Design as an error on its chapter, and a proposal that waits as a wait for the author", () => {
    const selection = selectionOf([1, 2, 3], ["design"], { units: [unitOf("design", 1, "run-a"), unitOf("design", 2, "run-b"), unitOf("design", 3, "run-c")] });
    const state = base({ editorial: editorialOf(selection, { done: [{ runId: "run-a", status: "failed", at: T0 }, { runId: "run-b", status: "completed_proposed", at: T0 }, { runId: "run-c", status: "approved", at: T0 }] }) });
    const items = progressDots({ state }).objects.plan.items;
    expect(items.map((item) => item.state)).toEqual(["error", "waiting-author", "done"]);
    const withLedger = progressDots({ state, units: { design: [{ chapter: 3, phase: "working" }] } }).objects.plan.items;
    expect(withLedger[2].state).toBe("drafted");
  });
});

describe("the selection of chapters", () => {
  const selection = selectionOf([3, 7, 12, 40], ["writing"]);
  const input = (extra: Partial<DotsInput> = {}): DotsInput => ({ state: base({ editorial: editorialOf(selection, { runs: ["run-1"] }), plan: planOf(longPlan(50, 20)) }), ...extra });

  it("asks only for the chapters of a selection that is not in a row, and leaves the others still", () => {
    expect(requestedNumbers(input(), "writing")).toEqual([3, 7, 12, 40]);
    expect(requestedNumbers(input(), "plan")).toEqual([]);
    expect(requestedNumbers(input(), "scripting")).toEqual([]);
    const view = progressDots(input()).objects.writing;
    expect(view.focus).toBe(true);
    expect(view.counts).toMatchObject({ total: 50, requested: 4, untouched: 46 });
    expect(view.counts.byMark.done).toBe(3);
    expect(view.counts.byMark.todo).toBe(1);
    expect(isQuiet(view, view.items[0])).toBe(true);
    expect(isQuiet(view, view.items[2])).toBe(false);
  });

  it("asks for the plan, the scripting and the writing of a selection that holds the three phases", () => {
    const all = selectionOf([2, 4], ["design", "scripting", "writing"]);
    const state = base({ editorial: editorialOf(all), plan: planOf(longPlan(6, 6)) });
    for (const object of ["plan", "scripting", "writing"] as const) expect(requestedNumbers({ state }, object)).toEqual([2, 4]);
  });

  it("does not ask for a chapter that the planner held back", () => {
    const held = selectionOf([1, 2, 3], ["writing"], { units: [unitOf("writing", 2, undefined, "held")] });
    expect(requestedNumbers({ state: base({ editorial: editorialOf(held) }) }, "writing")).toEqual([1, 3]);
  });

  it("works out where the queue is: the run in progress is working, the ones behind it wait, the ones that ended have their outcome", () => {
    const runs = [3, 7, 12, 40].map((number) => unitOf("writing", number, `run-${number}`));
    const state = base({ status: "running", phase: "write", plan: planOf(longPlan(50, 50)), editorial: editorialOf(selection, { runs: ["run-12", "run-40"], done: [{ runId: "run-3", status: "approved", at: T0 }, { runId: "run-7", status: "failed", at: T0 }] }) });
    const dots = progressDots({ state: { ...state, editorial: { ...state.editorial!, selection: { ...selection, units: runs } } }, status: "running", live: { task: "editorial", chapterNumber: 12 } });
    const writing = dots.objects.writing;
    expect(writing.items.find((item) => item.number === 12)).toMatchObject({ state: "working", current: true, requested: true });
    expect(writing.items.find((item) => item.number === 7)).toMatchObject({ state: "error" });
    expect(writing.items.find((item) => item.number === 3)).toMatchObject({ state: "approved" });
    expect(writing.items.find((item) => item.number === 40)).toMatchObject({ state: "approved", current: false });
    expect(dots.active).toBe("writing");
  });

  describe("a queue of runs with no selection (the launcher's), placed by the structured fields", () => {
    const at = T0;
    const queue = Array.from({ length: 37 }, (_, index) => ({ runId: `run-${index + 1}`, kind: "chapter" as const, chapter: index + 1, preset: "chapter-design", label: `Chapter ${index + 1}: T` }));
    const finished = (count: number) => queue.slice(0, count).map((unit, index) => ({ runId: unit.runId, status: (index === 3 ? "needs_human" : index === 5 ? "failed" : "approved") as "approved", at, scope: unit.label, preset: "chapter-design", chapter: unit.chapter }));
    const state = base({ status: "running", phase: "write", plan: planOf(longPlan(37, 0)), editorial: { runs: queue.slice(26).map((unit) => unit.runId), done: finished(26), queue, purpose: "run", startedAt: at, cursor: 0 } });

    it("tells 26 done in this run, the 27th working, the 10 left queued, one by one", () => {
      const dots = progressDots({ state, status: "running", live: { task: "editorial" } });
      const plan = dots.objects.plan;
      expect(plan.items.filter((item) => item.mark === "done")).toHaveLength(24);
      expect(plan.items[3]).toMatchObject({ number: 4, state: "waiting-author" });
      expect(plan.items[5]).toMatchObject({ number: 6, state: "error" });
      expect(plan.items[26]).toMatchObject({ number: 27, state: "working", current: true, requested: true });
      expect(plan.items.slice(27).every((item) => item.requested && item.mark !== "working" && item.mark !== "done")).toBe(true);
      expect(plan.items.slice(27)).toHaveLength(10);
      expect(plan.counts.requested).toBe(37);
      expect(dots.active).toBe("plan");
    });

    it("leaves the chapters that are not in the queue quiet", () => {
      const partial = base({ status: "running", phase: "write", plan: planOf(longPlan(40, 0)), editorial: { ...state.editorial!, runs: ["run-37"], done: finished(36) } });
      const plan = progressDots({ state: partial, status: "running" }).objects.plan;
      expect(plan.items.filter((item) => item.requested)).toHaveLength(37);
      expect(plan.items.slice(37).every((item) => !item.requested)).toBe(true);
    });

    it("marks the scene dot of a scene run, in the object its preset works on", () => {
      const sceneQueue = [{ runId: "run-1", kind: "scene" as const, chapter: 2, scene: "1", preset: "scene-scripting" }, { runId: "run-2", kind: "scene" as const, chapter: 2, scene: "2", preset: "scene-scripting" }];
      const scenes = base({ status: "running", plan: planOf([chapter(2, "planned", { scenes: [scene(1, "planned"), scene(2, "planned")] })]), editorial: { runs: ["run-2"], done: [{ runId: "run-1", status: "approved", at, preset: "scene-scripting", chapter: 2, scene: "1" }], queue: sceneQueue, purpose: "run", startedAt: at, cursor: 0 } });
      const item = progressDots({ state: scenes, status: "running", live: { task: "editorial" } }).objects.scripting.items.find((entry) => entry.number === 2)!;
      expect(item.state).toBe("working");
      expect(item.scenes?.map((entry) => [entry.number, entry.mark])).toEqual([[1, "done"], [2, "working"]]);
    });
  });

  it("works on the phase of the selection that is in progress, and says which object the autopilot is on", () => {
    const sel = selectionOf([1, 2], ["design", "scripting"], { stage: "scripting-create", next: [] });
    const units = [unitOf("scripting", 1, "run-1")];
    const state = base({ status: "running", editorial: editorialOf({ ...sel, units }, { runs: ["run-1"] }) });
    const dots = progressDots({ state, live: { task: "editorial" } });
    expect(dots.active).toBe("scripting");
    expect(dots.objects.scripting.items[0]).toMatchObject({ state: "working", current: true });
    expect(dots.objects.scripting.items[1]).toMatchObject({ state: "no-script", requested: true, current: false });
    expect(progressDots({ state: base({ editorial: editorialOf(selectionOf([1], ["design", "writing"], { next: ["design-create", "writing-create"] })) }) }).active).toBe("plan");
  });

  it("asks nothing when there is nothing to do, so that nothing is quiet", () => {
    const idle = progressDots({ state: base({ status: "idle", phase: "plan", plan: planOf(longPlan(3, 1)) }) });
    expect(idle.objects.writing.focus).toBe(false);
    expect(idle.objects.writing.counts.untouched).toBe(0);
    expect(idle.objects.writing.counts.byMark).toMatchObject({ done: 1, ready: 1, todo: 1 });
  });
});

describe("the scripting", () => {
  const rows: UnitRow[] = [
    { chapter: 1, phase: "consolidated" },
    { chapter: 1, scene: 1, phase: "consolidated" },
    { chapter: 1, scene: 2, phase: "consolidated" },
    { chapter: 2, phase: "working" },
    { chapter: 2, scene: 1, phase: "working" },
    { chapter: 2, scene: 2, phase: "todo" },
    { chapter: 3, phase: "decision" },
    { chapter: 3, scene: 1, phase: "decision" },
    { chapter: 4, phase: "reopened" },
    { chapter: 4, scene: 1, phase: "reopened" },
    { chapter: 5, phase: "todo" },
    { chapter: 6, phase: "review" },
  ];

  it("has a state for each chapter and for each of its scenes, from the ledger", () => {
    const dots = progressDots({ state: null, units: { scripting: rows } });
    const view = dots.objects.scripting;
    expect(view.known).toBe(true);
    expect(view.items.map((item) => item.state)).toEqual(["consolidated", "script-ready", "waiting-author", "review", "no-script", "working"]);
    expect(view.items[0].scenes!.map((entry) => entry.state)).toEqual(["consolidated", "consolidated"]);
    expect(view.items[1].scenes!.map((entry) => entry.state)).toEqual(["script-ready", "no-script"]);
    expect(sceneMarks(view.items[1])).toMatchObject({ ready: 1, todo: 1 });
  });

  it("is unknown without the ledger, with the chapters of the plan as to do", () => {
    const view = progressDots({ state: base({ plan: planOf(longPlan(3, 0)) }) }).objects.scripting;
    expect(view.known).toBe(false);
    expect(view.items.map((item) => item.state)).toEqual(["no-script", "no-script", "no-script"]);
    expect(view.items[0].scenes!.map((entry) => entry.number)).toEqual([1, 2]);
  });

  it("marks the scene that is being scripted now", () => {
    const sel = selectionOf([2], ["scripting"], { stage: "scripting-create", units: [unitOf("scripting", 2, "run-s")] });
    const state = base({ status: "running", editorial: editorialOf(sel, { runs: ["run-s"] }) });
    const item = mark({ state, units: { scripting: rows }, live: { task: "editorial", chapterNumber: 2, sceneNumber: 2 } }, "scripting", 2);
    expect(item.state).toBe("working");
    expect(item.scenes!.map((entry) => entry.state)).toEqual(["script-ready", "working"]);
  });

  it("is consolidated when every scene is and the chapter has no record of its own", () => {
    const item = progressDots({ state: null, units: { scripting: [{ chapter: 1, scene: 1, phase: "consolidated" }, { chapter: 1, scene: 2, phase: "consolidated" }, { chapter: 2, scene: 1, phase: "consolidated" }, { chapter: 2, scene: 2, phase: "todo" }] } }).objects.scripting.items;
    expect(item.map((entry) => entry.state)).toEqual(["consolidated", "script-ready"]);
  });
});

describe("the writing", () => {
  it("reads the plan of the autopilot: approved, in review, written, to write, with its scenes", () => {
    const chapters = [
      chapter(1, "done", { scenes: [scene(1, "reviewed"), scene(2, "reviewed")] }),
      chapter(2, "review", { scenes: [scene(1, "written"), scene(2, "written")] }),
      chapter(3, "writing", { scenes: [scene(1, "written"), scene(2, "planned")] }),
      chapter(4, "planned", { scenes: [scene(1, "planned")] }),
    ];
    const items = progressDots({ state: base({ status: "paused", plan: planOf(chapters) }) }).objects.writing.items;
    expect(items.map((item) => item.state)).toEqual(["approved", "review", "written", "not-written"]);
    expect(items.map((item) => item.scenes!.map((entry) => entry.state))).toEqual([["approved", "approved"], ["review", "review"], ["written", "not-written"], ["not-written"]]);
  });

  it("marks the chapter and the scene that are written now, and the scenes the director sent back", () => {
    const chapters = [chapter(1, "done", { scenes: [scene(1, "reviewed")] }), chapter(2, "writing", { scenes: [scene(1, "written"), scene(2, "planned"), scene(3, "planned")] }), chapter(3, "planned", { scenes: [scene(1, "planned")] })];
    const state = base({ status: "running", plan: planOf(chapters) });
    const item = mark({ state, live: { task: "write", chapterNumber: 2, sceneNumber: 2 } }, "writing", 2);
    expect(item).toMatchObject({ state: "working", current: true, requested: true });
    expect(item.scenes!.map((entry) => entry.state)).toEqual(["written", "working", "not-written"]);
    expect(progressDots({ state, live: { task: "write", chapterNumber: 2 } }).active).toBe("writing");
    // Between two steps the chapter in progress is the one that works.
    expect(mark({ state }, "writing", 2).state).toBe("working");
    expect(mark({ state: { ...state, status: "paused" } }, "writing", 2).state).toBe("written");
  });

  it("reads the review in progress and a revision of the book: the scenes to rewrite are in review and requested", () => {
    const chapters = longPlan(4, 4);
    const state = base({
      status: "paused",
      plan: planOf(chapters),
      revision: { id: "r", instruction: "x", createdAt: T0, targets: [{ chapterNumber: 2, sceneNumber: 2, instruction: "y" }], cursor: 0 } as AutopilotState["revision"],
    });
    const writing = progressDots({ state }).objects.writing;
    expect(writing.items.map((item) => item.state)).toEqual(["approved", "review", "approved", "approved"]);
    expect(writing.items[1].scenes!.map((entry) => entry.state)).toEqual(["approved", "review"]);
    expect(requestedNumbers({ state }, "writing")).toEqual([2]);
    expect(writing.counts).toMatchObject({ requested: 1, untouched: 3 });
  });

  it("brings a chapter back to review when it is asked again after it was approved, and leaves the rest of the book still", () => {
    const state = base({
      status: "running",
      plan: planOf(longPlan(6, 6)),
      campaign: { id: "c", reason: "outline-change", createdAt: T0, chapters: [
        { number: 2, mode: "follow", status: "working" },
        { number: 3, mode: "follow", status: "waiting" },
        { number: 4, mode: "follow", status: "done" },
        { number: 5, mode: "keep", status: "waiting" },
        { number: 6, mode: "follow", status: "skipped" },
      ] },
    });
    const dots = progressDots({ state, live: { task: "revise", chapterNumber: 2 } });
    const writing = dots.objects.writing;
    expect(writing.items.map((item) => item.state)).toEqual(["approved", "working", "review", "approved", "approved", "approved"]);
    expect(writing.items.map((item) => item.requested)).toEqual([false, true, true, true, false, false]);
    expect(writing.counts.byMark).toMatchObject({ working: 1, review: 1, done: 1 });
    expect(writing.counts.untouched).toBe(3);
    // The chapter under review again, after it was approved.
    const reviewed = progressDots({ state: base({ status: "running", plan: planOf(longPlan(3, 3)), review: { chapterNumber: 1, round: 2, repairQueue: [] } as unknown as AutopilotState["review"] }) });
    expect(reviewed.objects.writing.items.map((item) => item.state)).toEqual(["review", "approved", "approved"]);
  });

  it("shows a failed step as an error on the chapter it was on, and a wait for the author on a ledger decision", () => {
    const state = base({ status: "error", plan: planOf(longPlan(3, 1)) });
    const dots = progressDots({ state, units: { writing: [{ chapter: 3, phase: "decision" }] }, live: null });
    expect(dots.objects.writing.items.map((item) => item.state)).toEqual(["approved", "error", "waiting-author"]);
  });

  it("follows the ledger of the Writing for a book without a plan: consolidated, reopened, prose not approved, nothing written", () => {
    const rows: UnitRow[] = [
      { chapter: 1, phase: "consolidated" }, { chapter: 1, scene: 1, phase: "consolidated" },
      { chapter: 2, phase: "reopened" }, { chapter: 2, scene: 1, phase: "reopened" },
      { chapter: 3, phase: "working" }, { chapter: 3, scene: 1, phase: "working" }, { chapter: 3, scene: 2, phase: "todo" },
      { chapter: 4, phase: "todo" },
    ];
    const items = progressDots({ state: null, units: { writing: rows } }).objects.writing.items;
    expect(items.map((item) => item.state)).toEqual(["approved", "review", "written", "not-written"]);
    expect(items[2].scenes!.map((entry) => entry.state)).toEqual(["written", "not-written"]);
  });

  it("takes the chapters of the book from the Synopsis when the plan has fewer, and orders them", () => {
    const dots = progressDots({ state: base({ plan: planOf(longPlan(2, 1)) }), chapters: [{ number: 5, title: "Five" }, { number: 1 }, { number: 3 }] });
    expect(dots.objects.writing.items.map((item) => item.number)).toEqual([1, 2, 3, 5]);
    expect(dots.objects.writing.items.find((item) => item.number === 5)?.title).toBe("Five");
    expect(dots.objects.writing.items.find((item) => item.number === 1)?.title).toBe("Title 1");
  });
});

describe("a large book", () => {
  it("works out 200 chapters of 12 scenes, with a queue of 37, in a few milliseconds", () => {
    const chapters = Array.from({ length: 200 }, (_, index) => chapter(index + 1, index < 120 ? "done" : "planned", { scenes: Array.from({ length: 12 }, (_, offset) => scene(offset + 1, index < 120 ? "reviewed" : "planned")) }));
    const queued = Array.from({ length: 37 }, (_, index) => 100 + index * 2);
    const sel = selectionOf(queued, ["scripting", "writing"], { units: queued.map((number) => unitOf("writing", number, `run-${number}`)) });
    const rows = (level: number): UnitRow[] => chapters.flatMap((entry) => [{ chapter: entry.number, phase: "consolidated" as const }, ...Array.from({ length: 12 }, (_, offset) => ({ chapter: entry.number, scene: offset + 1, phase: (level + offset) % 3 === 0 ? ("todo" as const) : ("working" as const) }))]);
    const input: DotsInput = { state: base({ status: "running", plan: planOf(chapters), editorial: editorialOf(sel, { runs: queued.map((number) => `run-${number}`) }) }), units: { design: rows(0), scripting: rows(1), writing: rows(2) }, live: { task: "editorial", chapterNumber: 100 } };
    let dots = progressDots(input);
    const time = cpuMs(() => { dots = progressDots(input); });
    expect(dots.objects.writing.items).toHaveLength(200);
    expect(dots.objects.writing.items[0].scenes).toHaveLength(12);
    expect(dots.objects.writing.counts.requested).toBe(37);
    expect(dots.objects.writing.counts.untouched).toBe(163);
    expect(time).toBeLessThan(250);
  });
});
