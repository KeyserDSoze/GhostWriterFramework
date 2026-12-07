import { describe, expect, it } from "vitest";
import { consolidateUnits, designUnits, listSynopsisCandidates, outlineChapterPath, parseOutline, readConsolidationLedger, serializeOutlineChapter, writeSynopsisCandidate, type SynopsisCandidate } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { approvedAsItIs, designReadiness, waitingSynopsisDrafts } from "@/environment/designReadiness";

// Which entries of the Synopsis can be approved now, and what holds the others: the rules the card «Approve the Synopsis entries» shows, wherever it is.

async function book() {
  const store = new MemoryBookStore({
    [outlineChapterPath(1)]: serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira reaches the harbour.", frontmatter: { uid: "ch-111111111111" } }),
    [outlineChapterPath(2)]: serializeOutlineChapter({ number: 2, title: "The Storm", body: "The sea wall breaks.", frontmatter: { uid: "ch-222222222222" } }),
    [outlineChapterPath(3)]: serializeOutlineChapter({ number: 3, title: "The Vault", body: "The vault opens." }),
    [outlineChapterPath(4)]: serializeOutlineChapter({ number: 4, origin: "autopilot" }),
    [outlineChapterPath(5)]: serializeOutlineChapter({ number: 5, title: "The Return", body: "Mira comes back." }),
  });
  const outline = async () => parseOutline(await store.readMany([...store.files.keys()].filter((path) => path.startsWith("outline/"))));
  return { store, outline };
}

async function draft(store: MemoryBookStore, entry: { number: number; hash?: string; contentDigest: string; title: string; body: string }, origin: SynopsisCandidate["origin"] = "editorial") {
  await store.commit([writeSynopsisCandidate({ target: { kind: "entry", number: entry.number }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin, now: new Date("2026-12-03T10:00:00.000Z"), title: entry.title, body: `${entry.body} Again.` })], "draft");
}

const candidates = (store: MemoryBookStore) => listSynopsisCandidates([...store.files].map(([path, content]) => ({ path, content }))).candidates;

describe("the drafts of the Synopsis that hold an entry", () => {
  it("counts only the drafts that really wait for a choice — a pending one — and not the version a use replaced, nor a draft the entry changed under (out of date: it can no longer be used, the Studio calls it decided)", async () => {
    const { store, outline } = await book();
    const entries = (await outline()).chapters;
    await draft(store, entries[0]);
    await draft(store, entries[1], "previous");
    await draft(store, entries[2]);
    // Chapter 3 changes after its draft was made: the draft is out of date and no longer holds the approval (the Studio agrees).
    store.write(outlineChapterPath(3), serializeOutlineChapter({ number: 3, title: "The Vault", body: "The vault opens at dawn." }));
    const waiting = waitingSynopsisDrafts(candidates(store), (await outline()).chapters);
    expect([...waiting].sort((left, right) => left[0] - right[0])).toEqual([[1, 1]]);
  });
});

describe("what can be approved now", () => {
  it("sorts the entries: approved as they are, ready, held by a draft or by unsaved changes, empty; an entry changed since it was approved is ready again", async () => {
    const { store, outline } = await book();
    await consolidateUnits(store, { level: "design", units: designUnits(await outline()).filter((unit) => unit.chapter === 1 || unit.chapter === 5), now: new Date("2026-12-02T10:00:00.000Z") });
    // Chapter 5 changes after it was approved: it is approved again as it is now.
    store.write(outlineChapterPath(5), serializeOutlineChapter({ number: 5, title: "The Return", body: "Mira comes back, older." }));
    const entries = (await outline()).chapters;
    const ledger = readConsolidationLedger(store.files.get("editorial/consolidation/design.yml"), "design").value;
    const readiness = designReadiness({ entries, ledger, waiting: new Map([[2, 1]]), unsaved: new Set([3]) });
    expect(readiness.entries.map((row) => [row.entry.number, row.status, row.again])).toEqual([[1, "consolidated", false], [2, "drafts", false], [3, "unsaved", false], [4, "empty", false], [5, "ready", true]]);
    expect([readiness.total, readiness.consolidated, readiness.ready.length]).toEqual([5, 1, 1]);
    expect(readiness.entries[1].state.phase, "a draft that waits is the engine's «awaiting a decision»").toBe("decision");
    expect(approvedAsItIs(readiness.entries[0].state)).toBe(true);
    expect(approvedAsItIs(readiness.entries[4].state), "changed since it was approved").toBe(false);
  });
});
