import { describe, expect, it } from "vitest";
import {
  BIBLE_DECISIONS_FILE,
  OUTLINE_BOOK_FILE,
  captureDecision,
  outlineChapterPath,
  readOutlineChapter,
  readSynopsisCandidate,
  serializeOutlineBook,
  serializeOutlineChapter,
  synopsisCandidatePath,
  writeSynopsisCandidate,
  keepCurrentChanges,
  setAsideChanges,
  type SynopsisCandidateInput,
  type VersionProvenance,
} from "narrarium-engine";
import { MemoryBookStore, seedBookFiles } from "narrarium-engine/testing";
import {
  CURRENT_REF,
  asideInFavourOf,
  canSetAside,
  comparableDrafts,
  draftRef,
  jobPair,
  keepOneChanges,
  mergedDecisions,
  mergedDraftsOf,
  neitherChanges,
  neitherPlan,
  offersPair,
  pairDecided,
  pairDecisions,
  pairDefaults,
  pairOptions,
  pairRefKey,
  pairSideOf,
  pairStatus,
  readyDraftOf,
  redoChapterStates,
  redoTargetKey,
  setAsideOneChanges,
  type PairRef,
} from "@/compare/draftPair";
import { loadSynopsisDrafts, type SynopsisDraftItem } from "@/compare/synopsisCompareModel";
import { storeOutlineSource } from "@/outline/outlineSource";

// Two drafts of one chapter, side by side: which drafts can be compared, which two the popup opens on, what each decision of the author is allowed to do for them (and why one is off), where a
// chapter stands once the author decided (read back from the drafts, never kept apart), what a decision writes (only candidates: the Synopsis does not change), and which chapters of a redo
// are ready. Everything here is read from a real book (the engine's candidates in a memory store), through the model the panel uses.

const T0 = new Date("2026-12-01T09:00:00.000Z");
const T1 = new Date("2026-12-01T10:00:00.000Z");
const T2 = new Date("2026-12-01T11:00:00.000Z");
const T3 = new Date("2026-12-01T12:00:00.000Z");
const LATER = new Date("2026-12-02T09:00:00.000Z");

function files(extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...seedBookFiles(),
    [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: "A harbour town built on glass hides a lie.", origin: "author" }),
    [outlineChapterPath(1)]: serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira arrives at the glass harbour.", origin: "author", frontmatter: { uid: "ch-arrival-01" } }),
    [outlineChapterPath(2)]: serializeOutlineChapter({ number: 2, title: "The key", body: "Mira finds the key.", origin: "author", frontmatter: { uid: "ch-key-02" } }),
    [BIBLE_DECISIONS_FILE]: "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions: []\n---\n",
    ...extra,
  };
}

type Spec = Partial<Omit<SynopsisCandidateInput, "now" | "target">> & { id: string; number?: number; at: Date; body?: string; title?: string; book?: boolean; newEntry?: boolean };

async function addDraft(store: MemoryBookStore, spec: Spec): Promise<void> {
  const number = spec.number ?? 1;
  const path = outlineChapterPath(number);
  const file = await store.read(path);
  const active = file && !spec.book && !spec.newEntry ? (await readOutlineChapter(path, number, file.content, file.hash)).entry : null;
  const change = writeSynopsisCandidate({
    id: spec.id,
    target: spec.book ? { kind: "book" } : active ? { kind: "entry", number } : { kind: "new-entry", number },
    op: spec.op ?? (active || spec.book ? "update" : "create"),
    active: active ? { hash: active.hash!, contentDigest: active.contentDigest } : null,
    origin: spec.origin ?? "editorial",
    ...(spec.run ? { run: spec.run, round: spec.round ?? 1 } : {}),
    now: spec.at,
    title: spec.title ?? `Draft ${spec.id}`,
    body: spec.body ?? `Chapter ${number}, as ${spec.id} says it.`,
    note: "A proposal.",
    ...(spec.extra ? { extra: spec.extra } : {}),
  });
  store.write(change.path, change.content!);
}

const read = (store: MemoryBookStore, id: string) => readSynopsisCandidate(store.files.get(synopsisCandidatePath(id)), synopsisCandidatePath(id)).value!;
const load = async (store: MemoryBookStore, language = "en") => loadSynopsisDrafts(storeOutlineSource(store), language);
const itemsOf = (view: Awaited<ReturnType<typeof load>>, group = "1") => view.groups.find((entry) => entry.key === group)!.items;
const ids = (items: readonly SynopsisDraftItem[]) => items.map((item) => item.candidate.id);
const side = (items: readonly SynopsisDraftItem[], ref: PairRef) => pairSideOf(items, ref)!;
const mergeOf = (parents: PairRef[], valid = true): { version_op: VersionProvenance } => ({
  version_op: { origin: "merge", operation: "mrg-aaaaaaaa", by: "author", at: T3.toISOString(), parents: parents.map((ref) => ({ ref, fingerprint: "f".repeat(16) })), details: { validation: { valid } } },
});

async function twoDrafts(): Promise<MemoryBookStore> {
  const store = new MemoryBookStore(files());
  await addDraft(store, { id: "cand-old", at: T0, run: "run-1" });
  await addDraft(store, { id: "cand-new", at: T2, run: "run-2" });
  return store;
}

describe("which drafts of a chapter can be compared", () => {
  it("are those that propose a text and wait for a choice or were kept: not a deletion, a move, a draft already in use or one set aside; the oldest first", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, { id: "cand-b", at: T2 });
    await addDraft(store, { id: "cand-a", at: T0 });
    await addDraft(store, { id: "cand-gone", at: T1, op: "delete" });
    await addDraft(store, { id: "cand-aside", at: T1 });
    await addDraft(store, { id: "cand-elsewhere", at: T1, number: 2 });
    await store.commit(setAsideChanges(read(store, "cand-aside"), "superseded", "author", LATER), "aside");
    const view = await load(store);
    expect(ids(comparableDrafts(itemsOf(view)))).toEqual(["cand-a", "cand-b"]);
    expect(offersPair(itemsOf(view))).toBe(true);
    expect(offersPair(itemsOf(view, "2"))).toBe(false);
  });

  it("a draft kept against the current entry stays comparable; one applied does not", async () => {
    const store = await twoDrafts();
    await store.commit(keepCurrentChanges(read(store, "cand-old"), "author", LATER), "keep");
    expect(ids(comparableDrafts(itemsOf(await load(store))))).toEqual(["cand-old", "cand-new"]);
    const applied = new MemoryBookStore(files());
    await addDraft(applied, { id: "cand-x", at: T0 });
    await addDraft(applied, { id: "cand-y", at: T1 });
    const raw = read(applied, "cand-x");
    applied.write(raw.path, applied.files.get(raw.path)!.replace("status: proposed", "status: applied"));
    expect(ids(comparableDrafts(itemsOf(await load(applied))))).toEqual(["cand-y"]);
  });
});

describe("the two versions a chapter opens on", () => {
  it("are the newest draft on the right and, on the left, the draft the loop was redone from; else the second newest", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, { id: "cand-1", at: T0 });
    await addDraft(store, { id: "cand-2", at: T1 });
    await addDraft(store, { id: "cand-3", at: T2 });
    const items = itemsOf(await load(store));
    expect(pairDefaults(items)).toEqual({ a: draftRef("cand-2"), b: draftRef("cand-3") });
    expect(pairDefaults(items, "cand-1")).toEqual({ a: draftRef("cand-1"), b: draftRef("cand-3") });
    // The draft it started from is the newest itself, or is not there: the second newest.
    expect(pairDefaults(items, "cand-3")).toEqual({ a: draftRef("cand-2"), b: draftRef("cand-3") });
    expect(pairDefaults(items, "cand-gone")).toEqual({ a: draftRef("cand-2"), b: draftRef("cand-3") });
  });

  it("put the entry beside a single draft, and open on nothing when there is no entry to compare or no draft", async () => {
    const one = new MemoryBookStore(files());
    await addDraft(one, { id: "cand-1", at: T0 });
    expect(pairDefaults(itemsOf(await load(one)))).toEqual({ a: CURRENT_REF, b: draftRef("cand-1") });
    const fresh = new MemoryBookStore(files());
    await addDraft(fresh, { id: "cand-n", at: T0, number: 5, newEntry: true });
    expect(pairDefaults(itemsOf(await load(fresh), "5"))).toBeNull();
    expect(pairDefaults([])).toBeNull();
  });

  it("a redo keeps the pair it started from whatever became of its drafts: the draft it was redone from and the one it made", async () => {
    const store = await twoDrafts();
    const items = itemsOf(await load(store));
    expect(jobPair(items, "cand-old", "cand-new")).toEqual({ a: draftRef("cand-old"), b: draftRef("cand-new") });
    expect(jobPair(items, undefined, "cand-new")).toEqual({ a: draftRef("cand-old"), b: draftRef("cand-new") });
    expect(jobPair(items, "cand-gone", "cand-new")).toEqual({ a: draftRef("cand-old"), b: draftRef("cand-new") });
    expect(jobPair(items.filter((item) => item.candidate.id === "cand-new"), undefined, "cand-new")).toEqual({ a: CURRENT_REF, b: draftRef("cand-new") });
  });

  it("a pane can show the entry or any draft but the one the other pane shows, and always its own", async () => {
    const store = await twoDrafts();
    await addDraft(store, { id: "cand-mid", at: T1 });
    const items = itemsOf(await load(store));
    expect(pairOptions(items, draftRef("cand-old"), draftRef("cand-new")).map(pairRefKey)).toEqual(["current", "candidate:cand-old", "candidate:cand-mid"]);
    expect(pairOptions(items, draftRef("cand-new"), CURRENT_REF).map(pairRefKey)).toEqual(["candidate:cand-old", "candidate:cand-mid", "candidate:cand-new"]);
    // A draft set aside by a decision is still the one the pane shows.
    expect(pairOptions(items, draftRef("cand-gone"), draftRef("cand-new")).map(pairRefKey)).toContain("candidate:cand-gone");
  });

  it("a side is read from the drafts: its version, with the design the entry gives, and the text the Director reads", async () => {
    const store = await twoDrafts();
    const items = itemsOf(await load(store));
    expect(side(items, CURRENT_REF)).toMatchObject({ item: null, version: { title: "Arrival" } });
    expect(side(items, draftRef("cand-new"))).toMatchObject({ version: { title: "Draft cand-new", body: "Chapter 1, as cand-new says it." } });
    expect(side(items, draftRef("cand-new")).text).toContain("cand-new says it");
    expect(pairSideOf(items, draftRef("cand-missing"))).toBeNull();
    expect(pairSideOf([], CURRENT_REF)).toBeNull();
  });
});

describe("what the author may decide for two drafts", () => {
  it("allows every decision for two drafts that wait, and says nothing against any", async () => {
    const items = itemsOf(await load(await twoDrafts()));
    const decisions = pairDecisions(side(items, draftRef("cand-old")), side(items, draftRef("cand-new")), { decisionsReadable: true });
    for (const [name, decision] of Object.entries(decisions)) expect([name, decision.allowed, decision.reason]).toEqual([name, true, null]);
  });

  it("with the entry on one side: nothing to keep over it, but the draft can be used and the entry kept", async () => {
    const items = itemsOf(await load(await twoDrafts()));
    const decisions = pairDecisions(side(items, CURRENT_REF), side(items, draftRef("cand-new")), { decisionsReadable: true });
    expect([decisions.keepA.allowed, decisions.keepB.allowed]).toEqual([false, false]);
    expect([decisions.useA.allowed, decisions.useB.allowed]).toEqual([false, true]);
    expect([decisions.neither.allowed, decisions.merge.allowed, decisions.readers.allowed, decisions.director.allowed]).toEqual([true, true, true, true]);
  });

  it("does not use a draft that is out of date, nor one a locked decision covers, nor when the decisions cannot be read; and says why", async () => {
    const locked = captureDecision(null, { decision: "Chapter 1 stays as the author wrote it.", by: "author", status: "locked", chapters: [1] }, T0) as { content: string };
    const store = new MemoryBookStore(files({ [BIBLE_DECISIONS_FILE]: locked.content }));
    await addDraft(store, { id: "cand-old", at: T0 });
    await addDraft(store, { id: "cand-new", at: T2 });
    const items = itemsOf(await load(store));
    const a = side(items, draftRef("cand-old"));
    const b = side(items, draftRef("cand-new"));
    expect(pairDecisions(a, b, { decisionsReadable: true }).useB).toEqual({ allowed: false, reason: "locked" });
    expect(pairDecisions(a, b, { decisionsReadable: false }).useA).toEqual({ allowed: false, reason: "decisions" });
    // The entry changed after the drafts were made: they are out of date.
    const stale = await twoDrafts();
    stale.write(outlineChapterPath(1), serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira arrived long ago.", origin: "author", frontmatter: { uid: "ch-arrival-01" } }));
    const old = itemsOf(await load(stale));
    const decisions = pairDecisions(side(old, draftRef("cand-old")), side(old, draftRef("cand-new")), { decisionsReadable: true });
    expect(decisions.useA).toEqual({ allowed: false, reason: "stale" });
    expect(decisions.useB).toEqual({ allowed: false, reason: "stale" });
    expect(decisions.merge).toEqual({ allowed: false, reason: "mergeState" });
    expect(decisions.neither).toEqual({ allowed: false, reason: "stale" });
    // Out of date drafts are still read by the readers and the Director.
    expect([decisions.readers.allowed, decisions.director.allowed]).toEqual([true, true]);
  });

  it("keeps one only while the other can be set aside: not one that was chosen already, nor one that is already set aside; and not a draft that is itself decided", async () => {
    const store = await twoDrafts();
    await store.commit(keepCurrentChanges(read(store, "cand-old"), "author", LATER), "keep");
    let items = itemsOf(await load(store));
    let decisions = pairDecisions(side(items, draftRef("cand-old")), side(items, draftRef("cand-new")), { decisionsReadable: true });
    // «Keep the new one» would set the kept draft aside: the engine refuses a draft that was chosen.
    expect(decisions.keepB).toEqual({ allowed: false, reason: "otherChosen" });
    expect(decisions.keepA.allowed).toBe(true);
    // The kept draft can still be used, and the newer one is the one that keeps the entry.
    expect(decisions.useA.allowed).toBe(true);
    await store.commit(setAsideChanges(read(store, "cand-new"), "superseded", "author", LATER), "aside");
    items = itemsOf(await load(store));
    decisions = pairDecisions(side(items, draftRef("cand-old")), side(items, draftRef("cand-new")), { decisionsReadable: true });
    expect(decisions.keepA).toEqual({ allowed: false, reason: "alreadyAside" });
    expect(decisions.keepB).toEqual({ allowed: false, reason: "discarded" });
    expect(decisions.merge).toEqual({ allowed: false, reason: "discarded" });
    expect([decisions.readers.reason, decisions.director.reason]).toEqual(["discarded", "discarded"]);
  });

  it("reads, merges and asks nothing about two versions that say the same", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, { id: "cand-old", at: T0, title: "Night", body: "Mira reaches the harbour at night." });
    await addDraft(store, { id: "cand-new", at: T2, title: "Night", body: "Mira reaches the harbour at night." });
    const items = itemsOf(await load(store));
    const decisions = pairDecisions(side(items, draftRef("cand-old")), side(items, draftRef("cand-new")), { decisionsReadable: true });
    for (const name of ["merge", "readers", "director"] as const) expect([name, decisions[name]]).toEqual([name, { allowed: false, reason: "sameText" }]);
  });

  it("«Neither» keeps the current entry against the newer draft and sets the older aside when it can; it needs the newer draft to wait for a choice", async () => {
    const store = await twoDrafts();
    let items = itemsOf(await load(store));
    let plan = neitherPlan(side(items, draftRef("cand-old")), side(items, draftRef("cand-new")));
    expect([plan.keep?.candidate.id, ids(plan.aside), plan.blocked]).toEqual(["cand-new", ["cand-old"], null]);
    // The pair in the other order is the same plan: the newer is the newer, whichever pane it is in.
    plan = neitherPlan(side(items, draftRef("cand-new")), side(items, draftRef("cand-old")));
    expect([plan.keep?.candidate.id, ids(plan.aside)]).toEqual(["cand-new", ["cand-old"]]);
    // With the entry on one side, the draft keeps it and nothing else is set aside.
    plan = neitherPlan(side(items, CURRENT_REF), side(items, draftRef("cand-new")));
    expect([plan.keep?.candidate.id, plan.aside.length]).toEqual(["cand-new", 0]);
    // The older one was chosen already: it is left as it is.
    await store.commit(keepCurrentChanges(read(store, "cand-old"), "author", LATER), "keep");
    items = itemsOf(await load(store));
    plan = neitherPlan(side(items, draftRef("cand-old")), side(items, draftRef("cand-new")));
    expect([plan.keep?.candidate.id, plan.aside.length]).toEqual(["cand-new", 0]);
    // The newer one was kept already: there is nothing to decide.
    await store.commit(keepCurrentChanges(read(store, "cand-new"), "author", LATER), "keep");
    items = itemsOf(await load(store));
    plan = neitherPlan(side(items, draftRef("cand-old")), side(items, draftRef("cand-new")));
    expect([plan.keep, plan.blocked]).toEqual([null, "kept"]);
    expect(pairDecisions(side(items, draftRef("cand-old")), side(items, draftRef("cand-new")), { decisionsReadable: true }).neither).toEqual({ allowed: false, reason: "kept" });
    expect(neitherPlan(side(items, CURRENT_REF), side(items, CURRENT_REF)).blocked).toBe("alreadyAside");
  });
});

describe("where a chapter stands after the author decided (read back from the drafts)", () => {
  const status = async (store: MemoryBookStore, a: PairRef, b: PairRef) => pairStatus(itemsOf(await load(store)), a, b);
  const A = draftRef("cand-old");
  const B = draftRef("cand-new");

  it("is to decide while both drafts wait", async () => {
    const store = await twoDrafts();
    expect(await status(store, A, B)).toBe("toDecide");
    expect(pairDecided("toDecide")).toBe(false);
    expect(pairDecided("mergedWaits")).toBe(false);
    expect(pairDecided("usedB")).toBe(true);
  });

  it("says which one was kept: the other is set aside", async () => {
    const store = await twoDrafts();
    await store.commit(keepOneChanges(side(itemsOf(await load(store)), B).item!, side(itemsOf(await load(store)), A).item!, LATER), "keep B");
    expect(await status(store, A, B)).toBe("keptB");
    const other = await twoDrafts();
    const items = itemsOf(await load(other));
    await other.commit(keepOneChanges(side(items, A).item!, side(items, B).item!, LATER), "keep A");
    expect(await status(other, A, B)).toBe("keptA");
  });

  it("says the current entry was kept, with the older draft set aside or not", async () => {
    const store = await twoDrafts();
    const items = itemsOf(await load(store));
    await store.commit(neitherChanges(neitherPlan(side(items, A), side(items, B)), LATER), "neither");
    expect(await status(store, A, B)).toBe("keptCurrent");
    const alone = await twoDrafts();
    await alone.commit(keepCurrentChanges(read(alone, "cand-new"), "author", LATER), "keep");
    expect(await status(alone, CURRENT_REF, B)).toBe("keptCurrent");
  });

  it("says which one was used, and that the loser was set aside along with it", async () => {
    const store = await twoDrafts();
    const items = itemsOf(await load(store));
    store.write(read(store, "cand-new").path, store.files.get(synopsisCandidatePath("cand-new"))!.replace("status: proposed", "status: applied"));
    expect(await status(store, A, B)).toBe("usedB");
    store.write(read(store, "cand-old").path, store.files.get(synopsisCandidatePath("cand-old"))!.replace("status: proposed", "status: applied"));
    expect(await status(store, A, B)).toBe("usedA");
    expect(items.length).toBe(2);
  });

  it("says both drafts were set aside, or the single draft was", async () => {
    const store = await twoDrafts();
    const items = itemsOf(await load(store));
    await store.commit([...setAsideOneChanges(side(items, A).item!, LATER), ...setAsideOneChanges(side(items, B).item!, LATER)], "aside both");
    expect(await status(store, A, B)).toBe("setAside");
    expect(await status(store, CURRENT_REF, B)).toBe("setAside");
  });

  it("follows the merged draft the two made: it waits, or it was kept (the two set aside), used, or kept against the entry", async () => {
    const store = await twoDrafts();
    await addDraft(store, { id: "cand-merged", at: T3, origin: "merge", extra: mergeOf([A, B]) });
    let items = itemsOf(await load(store));
    expect(ids(mergedDraftsOf(items, A, B))).toEqual(["cand-merged"]);
    // Another merge, of other versions, or the same parents in the other order.
    expect(ids(mergedDraftsOf(items, B, A))).toEqual(["cand-merged"]);
    expect(mergedDraftsOf(items, CURRENT_REF, B)).toEqual([]);
    expect(await status(store, A, B)).toBe("mergedWaits");
    const merged = side(items, draftRef("cand-merged")).item!;
    await store.commit(asideInFavourOf(merged, [side(items, A).item!, side(items, B).item!], LATER), "keep merged");
    expect(await status(store, A, B)).toBe("keptMerged");
    items = itemsOf(await load(store));
    expect(mergedDecisions(side(items, draftRef("cand-merged")).item!, [side(items, A).item!, side(items, B).item!], { decisionsReadable: true }).keep).toEqual({ allowed: false, reason: "alreadyAside" });
    store.write(read(store, "cand-merged").path, store.files.get(synopsisCandidatePath("cand-merged"))!.replace("status: proposed", "status: applied"));
    expect(await status(store, A, B)).toBe("usedMerged");
    const kept = await twoDrafts();
    await addDraft(kept, { id: "cand-merged", at: T3, origin: "merge", extra: mergeOf([A, B]) });
    await kept.commit(keepCurrentChanges(read(kept, "cand-merged"), "author", LATER), "keep");
    expect(await status(kept, A, B)).toBe("keptCurrent");
  });

  it("a merged draft that was set aside is not the merged draft any more; the merge of the entry and a draft is found by its parents", async () => {
    const store = await twoDrafts();
    await addDraft(store, { id: "cand-m1", at: T3, origin: "merge", extra: mergeOf([CURRENT_REF, B]) });
    let items = itemsOf(await load(store));
    expect(ids(mergedDraftsOf(items, CURRENT_REF, B))).toEqual(["cand-m1"]);
    await store.commit(setAsideOneChanges(side(items, draftRef("cand-m1")).item!, LATER), "aside");
    items = itemsOf(await load(store));
    expect(mergedDraftsOf(items, CURRENT_REF, B)).toEqual([]);
  });

  it("offers the merged draft its own choices: use it, keep it over the two (when one can be set aside) and set it aside", async () => {
    const store = await twoDrafts();
    await addDraft(store, { id: "cand-merged", at: T3, origin: "merge", extra: mergeOf([A, B]) });
    const items = itemsOf(await load(store));
    const merged = side(items, draftRef("cand-merged")).item!;
    const decisions = mergedDecisions(merged, [side(items, A).item!, side(items, B).item!], { decisionsReadable: true });
    expect([decisions.use.allowed, decisions.keep.allowed, decisions.setAside.allowed]).toEqual([true, true, true]);
    expect(mergedDecisions(merged, [side(items, A).item!, side(items, B).item!], { decisionsReadable: false }).use).toEqual({ allowed: false, reason: "decisions" });
  });
});

describe("what a decision writes", () => {
  it("«Keep this one» changes only the other draft: set aside, replaced by this one, with the reason; the Synopsis and this draft are not written", async () => {
    const store = await twoDrafts();
    const before = { ...store.toObject() };
    const items = itemsOf(await load(store));
    const changes = keepOneChanges(side(items, draftRef("cand-new")).item!, side(items, draftRef("cand-old")).item!, LATER);
    expect(changes.map((change) => change.path)).toEqual([synopsisCandidatePath("cand-old")]);
    expect(changes[0].expectedHash).toBe(side(items, draftRef("cand-old")).item!.candidate.hash);
    await store.commit(changes, "keep");
    const aside = read(store, "cand-old");
    expect([aside.status, aside.choice?.action, aside.choice?.by, aside.choice?.rationale]).toEqual(["superseded", "set_aside", "author", "In favour of cand-new."]);
    expect(Object.keys(store.toObject()).filter((path) => before[path] !== store.toObject()[path])).toEqual([synopsisCandidatePath("cand-old")]);
    const custom = keepOneChanges(side(items, draftRef("cand-new")).item!, side(items, draftRef("cand-old")).item!, LATER, { rationale: "Preferisco la nuova." });
    expect(custom[0].content).toContain("Preferisco la nuova.");
  });

  it("«Neither» keeps the entry against the newer draft and sets the older aside, in two files of candidates only", async () => {
    const store = await twoDrafts();
    const items = itemsOf(await load(store));
    const plan = neitherPlan(side(items, draftRef("cand-old")), side(items, draftRef("cand-new")));
    const changes = neitherChanges(plan, LATER);
    expect(changes.map((change) => change.path).sort()).toEqual([synopsisCandidatePath("cand-new"), synopsisCandidatePath("cand-old")]);
    await store.commit(changes, "neither");
    expect([read(store, "cand-new").status, read(store, "cand-old").status]).toEqual(["kept_current", "superseded"]);
    expect(neitherChanges({ keep: null, aside: [] }, LATER)).toEqual([]);
  });

  it("a draft chosen over others sets aside those that can be, never the one chosen, and leaves alone one already chosen", async () => {
    const store = await twoDrafts();
    await addDraft(store, { id: "cand-third", at: T1 });
    await store.commit(keepCurrentChanges(read(store, "cand-third"), "author", LATER), "keep");
    const items = itemsOf(await load(store));
    const new_ = side(items, draftRef("cand-new")).item!;
    expect(canSetAside(side(items, draftRef("cand-third")).item!)).toBe(false);
    const changes = asideInFavourOf(new_, items, LATER);
    expect(changes.map((change) => change.path)).toEqual([synopsisCandidatePath("cand-old")]);
    expect(asideInFavourOf(new_, [], LATER)).toEqual([]);
  });
});

describe("the chapters of a redo", () => {
  const job = (previous: Record<string, string>, runIds = ["run-new"]) => ({ targets: [{ kind: "entry" as const, number: 1 }, { kind: "entry" as const, number: 2 }, { kind: "book" as const }], runIds, previous });

  it("says for each target whether its new draft is there: a draft whose run is one of the job's, on that chapter", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, { id: "cand-1-old", at: T0, run: "run-old" });
    await addDraft(store, { id: "cand-2-old", at: T0, number: 2, run: "run-old" });
    await addDraft(store, { id: "cand-1-new", at: T2, run: "run-new" });
    const view = await load(store);
    expect(redoTargetKey({ kind: "book" })).toBe("book");
    expect(readyDraftOf(view.items, job({}), { kind: "entry", number: 1 })?.candidate.id).toBe("cand-1-new");
    expect(readyDraftOf(view.items, job({}), { kind: "entry", number: 2 })).toBeNull();
    const states = redoChapterStates(view.items, job({ "1": "cand-1-old", "2": "cand-2-old" }));
    expect(states.map((state) => [state.key, state.state])).toEqual([["1", "ready"], ["2", "waiting"], ["book", "waiting"]]);
    expect(states[0]).toMatchObject({ pair: { a: draftRef("cand-1-old"), b: draftRef("cand-1-new") }, status: "toDecide" });
    expect(states[1]).toMatchObject({ pair: null, status: null });
  });

  it("takes the newest of several drafts a run made, and counts a draft of a deletion or a move for nothing", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, { id: "cand-a", at: T0, run: "run-new" });
    await addDraft(store, { id: "cand-b", at: T1, run: "run-new" });
    await addDraft(store, { id: "cand-c", at: T2, run: "run-new", op: "delete" });
    const view = await load(store);
    expect(readyDraftOf(view.items, { runIds: ["run-new"] }, { kind: "entry", number: 1 })?.candidate.id).toBe("cand-b");
    expect(readyDraftOf(view.items, { runIds: [] }, { kind: "entry", number: 1 })).toBeNull();
  });

  it("is decided once the author chose between the two, and stays so whatever the drafts became", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, { id: "cand-1-old", at: T0, run: "run-old" });
    await addDraft(store, { id: "cand-1-new", at: T2, run: "run-new" });
    const items = itemsOf(await load(store));
    await store.commit(keepOneChanges(side(items, draftRef("cand-1-new")).item!, side(items, draftRef("cand-1-old")).item!, LATER), "keep");
    const states = redoChapterStates((await load(store)).items, job({ "1": "cand-1-old" }));
    expect(states[0]).toMatchObject({ key: "1", state: "decided", status: "keptB" });
  });
});
