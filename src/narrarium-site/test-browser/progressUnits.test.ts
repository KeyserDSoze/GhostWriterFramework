import { describe, expect, it } from "vitest";
import { MemoryBookStore } from "narrarium-engine/testing";
import { consolidateWriting, serializeOutlineChapter, writingSceneRef, listWritingUnits } from "narrarium-engine";
import { loadProgressUnits } from "@/autopilot/progressUnits";
import { progressDots } from "@/autopilot/progressDots";

const GATE = "001-gate";
const FLOOD = "002-the-flood";
const files = (): Record<string, string> => ({
  [`chapters/${GATE}/chapter.md`]: `---\ntype: chapter\nid: chapter:${GATE}\nnumber: 1\ntitle: The Gate\nuid: ch-gate00000001\n---\n\n# The Gate\n`,
  [`chapters/${GATE}/001-arrival.md`]: `---\ntype: paragraph\nid: paragraph:${GATE}:001-arrival\nchapter: chapter:${GATE}\nnumber: 1\ntitle: Arrival\nuid: sc-arrival0001\n---\n\nMira walks to the gate.\n`,
  [`chapters/${GATE}/002-bell.md`]: `---\ntype: paragraph\nid: paragraph:${GATE}:002-bell\nchapter: chapter:${GATE}\nnumber: 2\ntitle: Bell\nuid: sc-bell0000001\n---\n\nThe bell rang.\n`,
  [`scripts/${GATE}/002-bell.md`]: "---\ntype: script\nscene_uid: sc-bell0000001\n---\n\n[action] The bell rings twice.\n",
  [`drafts/${FLOOD}/chapter.md`]: "---\ntype: chapter-draft\nnumber: 2\ntitle: The Flood\ncanon: draft\n---\n\nnotes\n",
  "outline/chapters/001.md": serializeOutlineChapter({ number: 1, title: "The Gate", body: "Mira reaches the gate." }),
  "outline/chapters/003.md": serializeOutlineChapter({ number: 3, title: "The Lighthouse", body: "Mira climbs the lighthouse." }),
  "outline/chapters/004.md": serializeOutlineChapter({ number: 4, title: "", body: "" }),
});

describe("the rows of the ledgers for the dots", () => {
  it("reads the Design, the Scripting and the Writing of a book: a row for each chapter and each scene", async () => {
    const store = new MemoryBookStore(files());
    const before = await loadProgressUnits(store);
    expect(before.chapters.map((entry) => entry.number)).toEqual([1, 3, 4]);
    expect(before.design!.filter((row) => row.scene === undefined).map((row) => [row.chapter, row.phase])).toEqual([[1, "working"], [3, "working"], [4, "todo"]]);
    expect(before.writing!.filter((row) => row.chapter === 1).map((row) => [row.scene ?? 0, row.phase])).toEqual([[0, "working"], [1, "working"], [2, "working"]]);
    expect(before.scripting!.filter((row) => row.chapter === 1).map((row) => [row.scene ?? 0, row.phase])).toEqual([[0, "working"], [1, "todo"], [2, "working"]]);
    const dots = progressDots({ state: null, units: before, chapters: before.chapters });
    expect(dots.objects.writing.items.find((item) => item.number === 1)).toMatchObject({ state: "written" });
    expect(dots.objects.scripting.items.find((item) => item.number === 1)?.scenes?.map((scene) => scene.state)).toEqual(["no-script", "script-ready"]);
    // The chapter of the drafts (2) has no entry in the Synopsis: nothing is planned for it.
    expect(dots.objects.plan.items.map((item) => [item.number, item.state])).toEqual([[1, "drafted"], [2, "todo"], [3, "drafted"], [4, "todo"]]);
  });

  it("follows a consolidation: the scene the author approved is approved, and the one that changed since is to look at again", async () => {
    const store = new MemoryBookStore(files());
    const chapters = await listWritingUnits(store);
    const gate = chapters.find((chapter) => chapter.slug === GATE)!;
    await consolidateWriting(store, { refs: [writingSceneRef(GATE, gate.scenes[0])], now: new Date("2026-11-22T09:00:00.000Z") });
    let rows = await loadProgressUnits(store);
    expect(rows.writing!.find((row) => row.chapter === 1 && row.scene === 1)).toMatchObject({ phase: "consolidated" });
    expect(rows.writing!.find((row) => row.chapter === 1 && row.scene === 1)?.attention).toBeUndefined();
    await store.commit([{ path: `chapters/${GATE}/001-arrival.md`, content: `---\ntype: paragraph\nid: paragraph:${GATE}:001-arrival\nchapter: chapter:${GATE}\nnumber: 1\ntitle: Arrival\nuid: sc-arrival0001\n---\n\nMira runs to the gate.\n`, expectedHash: (await store.read(`chapters/${GATE}/001-arrival.md`))!.hash }], "change");
    rows = await loadProgressUnits(store);
    expect(rows.writing!.find((row) => row.chapter === 1 && row.scene === 1)).toMatchObject({ phase: "consolidated", attention: true });
    const dots = progressDots({ state: null, units: rows });
    expect(dots.objects.writing.items[0].scenes!.map((scene) => scene.state)).toEqual(["review", "written"]);
  });
});
