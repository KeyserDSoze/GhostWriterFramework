import { describe, expect, it } from "vitest";
import { OUTLINE_BOOK_FILE, listSynopsisCandidates, outlineChapterPath, readOutlineChapter, serializeOutlineBook, serializeOutlineChapter, synopsisCandidatePath, writeSynopsisCandidate, type SynopsisCandidateOrigin } from "narrarium-engine";
import { MemoryBookStore, seedBookFiles } from "narrarium-engine/testing";
import { loadSynopsisDrafts } from "@/compare/synopsisCompareModel";
import { draftWaits, waitingSynopsisDrafts } from "@/environment/designReadiness";
import { storeOutlineSource } from "@/outline/outlineSource";
import { studioNavigationItems } from "@/outline/studioChapterNavigation";

// «Which drafts wait for the author» is ONE rule (`draftWaits`): the Synopsis, the card that approves the entries and the hubs of Scripting ask `waitingSynopsisDrafts` over the drafts as the
// book has them; the Studio's group badges, counts and navigator ask the same rule over the drafts it loaded. The two must never disagree, whatever state the drafts are in.

const T0 = new Date("2026-12-01T09:00:00.000Z");
const files = (chapters = 6): Record<string, string> => ({
  ...seedBookFiles(),
  [OUTLINE_BOOK_FILE]: serializeOutlineBook({ title: "Glass", body: "A harbour town built on glass hides a lie.", origin: "author" }),
  ...Object.fromEntries(Array.from({ length: chapters }, (_, index) => [outlineChapterPath(index + 1), serializeOutlineChapter({ number: index + 1, title: `Chapter ${index + 1}`, body: `Mira, step ${index + 1}.`, origin: "author" })])),
});

async function addDraft(store: MemoryBookStore, id: string, number: number, options: { origin?: SynopsisCandidateOrigin; status?: string; at?: Date } = {}): Promise<void> {
  const path = outlineChapterPath(number);
  const file = (await store.read(path))!;
  const { entry } = await readOutlineChapter(path, number, file.content, file.hash);
  const change = writeSynopsisCandidate({ id, target: { kind: "entry", number }, op: "update", active: { hash: entry.hash!, contentDigest: entry.contentDigest }, origin: options.origin ?? "editorial", run: "run-7", round: 1, now: options.at ?? T0, title: `Chapter ${number}, again`, body: `The draft ${id} of chapter ${number}.`, note: "Sharper." });
  const content = options.status ? change.content!.replace(/^status: .*$/m, `status: ${options.status}`) : change.content!;
  store.write(change.path, content);
}

async function editEntry(store: MemoryBookStore, number: number): Promise<void> {
  store.write(outlineChapterPath(number), serializeOutlineChapter({ number, title: `Chapter ${number}`, body: `The author rewrote step ${number}.`, origin: "author" }));
}

async function both(store: MemoryBookStore) {
  const view = await loadSynopsisDrafts(storeOutlineSource(store), "en");
  const waiting = waitingSynopsisDrafts(view.items.map((item) => item.candidate), view.outline.chapters);
  const studio = new Map(studioNavigationItems(view).filter((item) => item.number !== undefined).map((item) => [item.number!, item]));
  return { view, waiting, studio };
}

describe("the drafts that wait are the same for the Synopsis and for the Studio", () => {
  it("agrees on every state a draft can be in, and counts only the proposals still to choose", async () => {
    const store = new MemoryBookStore(files(10));
    await addDraft(store, "d-pending", 1);
    await addDraft(store, "d-stale", 2);
    await editEntry(store, 2);
    await addDraft(store, "d-recorded-stale", 3, { status: "stale" });
    await addDraft(store, "d-adopted", 4, { status: "adopted" });
    await addDraft(store, "d-applied", 5, { status: "applied" });
    await addDraft(store, "d-kept", 6, { status: "kept_current" });
    await addDraft(store, "d-discarded", 7, { status: "discarded" });
    await addDraft(store, "d-superseded", 8, { status: "superseded" });
    await addDraft(store, "d-previous", 9, { origin: "previous" });
    await addDraft(store, "d-pending-10", 10);
    await addDraft(store, "d-orphan", 10, { at: new Date("2026-11-30T09:00:00.000Z"), status: "discarded" });
    await addDraft(store, "d-pending-10b", 10, { at: new Date("2026-12-02T09:00:00.000Z") });
    const { waiting, studio } = await both(store);

    expect(Object.fromEntries(waiting)).toEqual({ 1: 1, 10: 2 });
    for (const [number, item] of studio) {
      expect(item.drafts, `chapter ${number}`).toBe(waiting.get(number) ?? 0);
      expect(item.unresolved, `chapter ${number}`).toBe(waiting.has(number));
    }
    // A draft whose chapter no longer exists (its target number is gone) is no entry's: nobody's approval waits for it.
    expect(waiting.has(11)).toBe(false);
    expect(studio.get(2)?.state).toBe("decided");
    expect(studio.get(4)?.state).toBe("decided");
  });

  it("a stale draft never holds the approval: the Studio says decided and so does the Synopsis (the bug of the real book)", async () => {
    const store = new MemoryBookStore(files(3));
    await addDraft(store, "d-1", 1);
    await editEntry(store, 1);
    const { waiting, studio, view } = await both(store);
    expect(view.items[0]!.state).toBe("stale");
    expect(waiting.has(1)).toBe(false);
    expect(studio.get(1)?.state).toBe("decided");
  });

  it("37 previous versions wait for nobody", async () => {
    const store = new MemoryBookStore(files(5));
    for (let index = 0; index < 37; index += 1) await addDraft(store, `d-prev-${index}`, (index % 5) + 1, { origin: "previous", at: new Date(T0.getTime() + index * 1000) });
    const { waiting, studio } = await both(store);
    expect(waiting.size).toBe(0);
    for (const item of studio.values()) expect(item.unresolved).toBe(false);
  });

  it("candidates changed on disk are read as they are: deciding a draft moves both answers together", async () => {
    const store = new MemoryBookStore(files(3));
    await addDraft(store, "d-1", 1);
    expect((await both(store)).waiting.get(1)).toBe(1);
    const path = synopsisCandidatePath("d-1");
    store.write(path, (await store.read(path))!.content.replace(/^status: .*$/m, "status: kept_current"));
    const { waiting, studio } = await both(store);
    expect(waiting.has(1)).toBe(false);
    expect(studio.get(1)?.state).toBe("decided");
  });

  it("draftWaits is the rule: only pending, never previous or superseded", async () => {
    const store = new MemoryBookStore(files(2));
    await addDraft(store, "d-1", 1);
    const candidate = listSynopsisCandidates([{ path: synopsisCandidatePath("d-1"), content: (await store.read(synopsisCandidatePath("d-1")))!.content }]).candidates[0]!;
    expect(draftWaits(candidate, "pending")).toBe(true);
    for (const state of ["stale", "identical", "applied", "kept_current", "discarded"] as const) expect(draftWaits(candidate, state)).toBe(false);
    expect(draftWaits({ ...candidate, origin: "previous" }, "pending")).toBe(false);
    expect(draftWaits({ ...candidate, status: "superseded" }, "pending")).toBe(false);
  });
});
