import { describe, expect, it } from "vitest";
import {
  BIBLE_DECISIONS_FILE,
  OUTLINE_BOOK_FILE,
  outlineChapterPath,
  parseMarkdown,
  readOutlineBook,
  readOutlineChapter,
  readSynopsisCandidate,
  requireChangeSet,
  serializeOutlineBook,
  serializeOutlineChapter,
  synopsisCandidatePath,
  undoChangeSet,
  writeSynopsisCandidate,
  type SynopsisCandidate,
} from "narrarium-engine";
import { MemoryBookStore, seedBookFiles } from "narrarium-engine/testing";
import { combinedChange, draftAdoption, draftsInMode, groupDrafts, loadSynopsisDrafts, pickDraft, planBulk, shelfCounts, shelfOf, type SynopsisDraftItem, type SynopsisDraftsView } from "@/compare/synopsisCompareModel";
import { studioNavigationItems, studioProgress } from "@/outline/studioChapterNavigation";
import { useDraftCommit } from "@/compare/synopsisActions";
import { storeOutlineSource } from "@/outline/outlineSource";

// «Use draft» keeps what it replaced: the entry (or the description of the book) as it was becomes a draft of its own, origin «previous», saved in the same commit that writes the new one — so
// the list shows the new active version and, beside it, the previous one, which can be compared, merged and used again. It is a draft the author can use by hand; it is never counted among the
// drafts that wait for a choice. Everything is read back through the model the panel uses, from a real book in a memory store.

const T0 = new Date("2026-12-01T09:00:00.000Z");
const T1 = new Date("2026-12-02T09:00:00.000Z");
const T2 = new Date("2026-12-03T09:00:00.000Z");
const OLD = "Mira arrives at the glass harbour.";
const NEW = "Mira arrives at the glass harbour at night, and the tide is already wrong.";
const BOOK_BODY = "A harbour town built on glass hides a lie.";

function files(extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...seedBookFiles(),
    [OUTLINE_BOOK_FILE]: serializeOutlineBook({ title: "Glass", body: BOOK_BODY, origin: "author" }),
    [outlineChapterPath(1)]: serializeOutlineChapter({ number: 1, title: "Arrival", body: OLD, origin: "author", ghostwriter: "classic", frontmatter: { uid: "ch-arrival-01", mood: "grey" }, design: { goal: "Bring Mira home.", pov: ["Mira Vale"] } }),
    [outlineChapterPath(2)]: serializeOutlineChapter({ number: 2, title: "The key", body: "Mira finds the key.", origin: "author", frontmatter: { uid: "ch-key-02" } }),
    [BIBLE_DECISIONS_FILE]: "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions: []\n---\n",
    ...extra,
  };
}

async function addDraft(store: MemoryBookStore, id: string, number: number, body: string, extra: { title?: string; design?: Record<string, unknown>; at?: Date; book?: boolean } = {}): Promise<void> {
  const path = extra.book ? OUTLINE_BOOK_FILE : outlineChapterPath(number);
  const file = (await store.read(path))!;
  const active = extra.book ? (await readOutlineBook(file.content, file.hash)).book : (await readOutlineChapter(path, number, file.content, file.hash)).entry;
  const change = writeSynopsisCandidate({
    id,
    target: extra.book ? { kind: "book" } : { kind: "entry", number, uid: `ch-${number}` },
    op: "update",
    active: { hash: active.hash!, contentDigest: active.contentDigest },
    origin: "editorial",
    run: "run-7",
    round: 1,
    now: extra.at ?? T0,
    title: extra.title ?? (extra.book ? "Glass, sharper" : "Arrival by night"),
    body,
    ...(extra.design ? { design: extra.design } : {}),
    note: "Sharper stakes.",
  });
  store.write(change.path, change.content!);
}

const load = (store: MemoryBookStore) => loadSynopsisDrafts(storeOutlineSource(store), "en");
const read = (store: MemoryBookStore, id: string): SynopsisCandidate => readSynopsisCandidate(store.files.get(synopsisCandidatePath(id)), synopsisCandidatePath(id)).value!;
const previousOf = (view: SynopsisDraftsView, group = "1") => view.items.filter((item) => item.group === group && item.candidate.origin === "previous");
const itemOf = (view: SynopsisDraftsView, id: string): SynopsisDraftItem => view.items.find((item) => item.candidate.id === id)!;

async function use(store: MemoryBookStore, id: string, now = T1) {
  const view = await load(store);
  const result = await useDraftCommit(storeOutlineSource(store), view, itemOf(view, id), { language: "en", now });
  expect(result.kind).toBe("used");
  return load(store);
}

describe("using a draft keeps the version it replaced as a draft", () => {
  it("saves the entry as it was in the same commit; the list then has the new version and, to the side, the previous one, usable at once", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, "cand-one", 1, NEW, { design: { goal: "Bring Mira home, too late." } });
    const commits = store.commits.length;
    const view = await use(store, "cand-one");
    expect(store.commits).toHaveLength(commits + 1);
    const [previous] = previousOf(view);
    expect(previous).toBeDefined();
    expect(store.commits[store.commits.length - 1].paths).toContain(synopsisCandidatePath(previous.candidate.id));
    // The whole version as it was: its title, text, ghostwriter and full design.
    expect(previous.candidate).toMatchObject({ origin: "previous", op: "update", status: "proposed", title: "Arrival", body: OLD, ghostwriter: "classic", design: { goal: "Bring Mira home.", pov: ["Mira Vale"] } });
    expect(previous.candidate.target).toEqual({ kind: "entry", number: 1, uid: "ch-1" });
    // Compared with the new active version: the new one is the first column, the previous the second.
    expect(previous.state).toBe("pending");
    expect(previous.shown).toBe("previous_version");
    expect(previous.texts.current).toContain("night");
    expect(previous.texts.draft).toContain(OLD);
    expect(previous.actions).toEqual(["keep_current", "use_draft", "director", "merge", "show_diff", "history"]);
    expect(previous.locks).toEqual([]);
    expect(itemOf(view, "cand-one").state).toBe("applied");
  });

  it("the description of the book is kept the same way", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, "cand-book", 0, "A harbour of glass that remembers.", { book: true });
    const view = await use(store, "cand-book");
    const [previous] = previousOf(view, "book");
    expect(previous.candidate).toMatchObject({ origin: "previous", status: "proposed", title: "Glass", body: BOOK_BODY, target: { kind: "book" } });
    expect(previous.state).toBe("pending");
    expect(previous.texts.current).toContain("remembers");
    expect(previous.texts.draft).toContain(BOOK_BODY);
  });

  it("using the previous version swaps back: the entry is as it was and the draft that replaced it becomes the new previous version", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, "cand-one", 1, NEW, { design: { goal: "Bring Mira home, too late." } });
    const first = previousOf(await use(store, "cand-one"))[0];
    const view = await use(store, first.candidate.id, T2);
    const entry = parseMarkdown(store.files.get(outlineChapterPath(1))!);
    expect(entry.body).toBe(OLD);
    expect(entry.frontmatter).toMatchObject({ title: "Arrival", ghostwriter: "classic", uid: "ch-arrival-01", mood: "grey", design: { goal: "Bring Mira home.", pov: ["Mira Vale"] } });
    const previous = previousOf(view);
    expect(previous).toHaveLength(2);
    expect(itemOf(view, first.candidate.id).state).toBe("applied");
    const second = previous.find((item) => item.candidate.id !== first.candidate.id)!;
    expect(second.state).toBe("pending");
    expect(second.candidate).toMatchObject({ title: "Arrival by night", body: NEW, design: { goal: "Bring Mira home, too late." } });
  });

  it("a version made from the two (the author's «Edit / combine») replaces the entry, and the entry as it was before the merge is the previous version", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, "cand-one", 1, NEW);
    const loaded = await load(store);
    const combined = combinedChange(itemOf(loaded, "cand-one"), { title: "Arrival, combined", body: "Mira arrives at dusk; the tide is wrong.", note: "Both." }, T1);
    store.write(combined.path, combined.content!);
    const third = (await load(store)).items.find((item) => item.candidate.origin === "merge")!;
    const view = await use(store, third.candidate.id);
    expect(parseMarkdown(store.files.get(outlineChapterPath(1))!).body).toBe("Mira arrives at dusk; the tide is wrong.");
    const [previous] = previousOf(view);
    expect(previous.candidate).toMatchObject({ title: "Arrival", body: OLD, design: { goal: "Bring Mira home.", pov: ["Mira Vale"] } });
    expect(previous.state).toBe("pending");
  });

  it("the Director's choice applied from the panel keeps it as well, from the same place", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, "cand-one", 1, NEW);
    const view = await load(store);
    const adoption = await draftAdoption(itemOf(view, "cand-one"), view, { by: "director", now: T1, language: "en", rationale: "Sharper." });
    const written = adoption.changes.filter((change) => change.path.startsWith("editorial/candidates/synopsis/") && change.expectedHash === null);
    expect(written).toHaveLength(1);
    expect(readSynopsisCandidate(written[0].content).value).toMatchObject({ origin: "previous", body: OLD });
  });

  it("writes no second copy when the same version already waits on the entry as the use writes it, and keeps nothing for a new entry (nothing is replaced)", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, "cand-one", 1, NEW);
    const view = await load(store);
    const item = itemOf(view, "cand-one");
    const first = await draftAdoption(item, view, { by: "author", now: T1, language: "en" });
    const copies = (changes: readonly { path: string; content: string | null; expectedHash?: string | null }[]) => changes.filter((change) => change.path.startsWith("editorial/candidates/synopsis/") && change.expectedHash === null);
    expect(copies(first.changes)).toHaveLength(1);
    // The copy is already there (waiting on the file this use writes: the use was undone and is made again): the same use writes no second one.
    store.write(copies(first.changes)[0].path, copies(first.changes)[0].content!);
    const again = await draftAdoption(item, await load(store), { by: "author", now: T1, language: "en" });
    expect(copies(again.changes)).toHaveLength(0);
    // Out of the engine's reach for a new entry: nothing replaced, nothing kept.
    const blank = new MemoryBookStore(files());
    const path = synopsisCandidatePath("cand-new");
    const change = writeSynopsisCandidate({ id: "cand-new", target: { kind: "new-entry", number: 3 }, op: "create", active: null, origin: "editorial", now: T0, title: "The vault", body: "Mira opens the vault." });
    blank.write(path, change.content!);
    const created = await load(blank);
    expect(copies((await draftAdoption(itemOf(created, "cand-new"), created, { by: "author", now: T1, language: "en" })).changes)).toHaveLength(0);
  });
});

describe("the previous versions are not proposals to decide", () => {
  it("counts unique targets to decide separately from their candidate documents", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, "cand-template", 1, NEW);
    const template = (await load(store)).items[0];
    const proposals = Array.from({ length: 71 }, (_, index): SynopsisDraftItem => ({
      ...template,
      group: String(index % 37 + 1),
      candidate: { ...template.candidate, id: `candidate-${index}` },
    }));
    const excluded: SynopsisDraftItem[] = [
      { ...template, state: "applied", candidate: { ...template.candidate, id: "adopted" } },
      { ...template, candidate: { ...template.candidate, id: "previous", origin: "previous" } },
      { ...template, candidate: { ...template.candidate, id: "superseded", status: "superseded" } },
    ];
    const view = await load(store);
    // What the Studio counts is what the navigator says of the chapters: 37 chapters wait, with their 71 proposals; the draft used, the previous version and the one replaced are not counted.
    const counted = (items: SynopsisDraftItem[]) => studioProgress(studioNavigationItems({ ...view, items, groups: groupDrafts(items) }));
    expect(counted([...proposals, ...excluded])).toMatchObject({ toDecide: 37, drafts: 71 });
    expect(shelfCounts([...proposals, ...excluded])).toEqual({ previous: 1, adopted: 1, kept: 0, stale: 0 });

    const bookProposal = { ...template, group: "book", candidate: { ...template.candidate, id: "book-description", target: { kind: "book" as const } } };
    expect(counted([...proposals, bookProposal])).toMatchObject({ toDecide: 38, drafts: 72 });
  });

  it("are left out of the counts of the drafts that wait and of the drafts out of date; they have a count of their own", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, "cand-one", 1, NEW);
    await addDraft(store, "cand-two", 2, "Mira steals the key.", { title: "The key, stolen" });
    let view = await use(store, "cand-one");
    expect(previousOf(view)).toHaveLength(1);
    // One real proposal waits (chapter 2); the previous version of chapter 1 does not count.
    expect(studioProgress(studioNavigationItems(view))).toMatchObject({ toDecide: 1, drafts: 1, decided: 1, total: 2 });
    expect(shelfOf(previousOf(view)[0])).toBe("previous");
    expect(view.items.map(shelfOf).sort()).toEqual(["adopted", "pending", "previous"]);
    expect(shelfCounts(view.items)).toEqual({ previous: 1, adopted: 1, kept: 0, stale: 0 });
    // The entry is edited by hand: the previous version is out of date, which is not a thing to be told either.
    store.write(outlineChapterPath(1), serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira arrived long ago.", origin: "author", frontmatter: { uid: "ch-arrival-01" } }));
    view = await load(store);
    expect(previousOf(view)[0].state).toBe("stale");
    expect(studioProgress(studioNavigationItems(view))).toMatchObject({ toDecide: 1, drafts: 1 });
    expect(shelfCounts(view.items)).toEqual({ previous: 1, adopted: 1, kept: 0, stale: 0 });
    expect(shelfOf(previousOf(view)[0])).toBe("previous");
  });

  it("a previous version that was used is shown with the drafts in use, like any other", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, "cand-one", 1, NEW);
    const view = await use(store, "cand-one");
    const first = previousOf(view)[0];
    const used = await use(store, first.candidate.id, T2);
    expect(shelfOf(itemOf(used, first.candidate.id))).toBe("adopted");
    expect(shelfOf(itemOf(used, "cand-one"))).toBe("adopted");
  });

  it("can be chosen by hand in a bulk choice the author selected them for, and a draft of the previous kind is never skipped for what it is", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, "cand-one", 1, NEW);
    const view = await use(store, "cand-one");
    const previous = previousOf(view);
    const plan = planBulk("use", previous, view.decisions.readable);
    expect(plan.run.map((item) => item.candidate.id)).toEqual(previous.map((item) => item.candidate.id));
    expect(plan.skipped).toEqual([]);
    expect(planBulk("keep", previous, true).run).toHaveLength(1);
  });
});

describe("the three-version comparison model", () => {
  it("ends adoption in active plus one previous, with no pending review draft", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, "cand-one", 1, NEW);
    const view = await use(store, "cand-one");
    const chapter = view.groups.find((group) => group.key === "1")!.items;
    expect(draftsInMode(chapter, "pending")).toEqual([]);
    expect(draftsInMode(chapter, "previous").map((item) => item.candidate.body)).toEqual([OLD]);
    expect(pickDraft(draftsInMode(chapter, "adopted"))?.candidate.id).toBe("cand-one");
  });

  it("opens new reviews one at a time and defaults multiple proposals to the newest", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, "cand-old", 1, "An older proposal.");
    await addDraft(store, "cand-new", 1, NEW);
    store.write(synopsisCandidatePath("cand-new"), store.files.get(synopsisCandidatePath("cand-new"))!.replace("2026-12-01T09:00:00.000Z", "2026-12-02T09:00:00.000Z"));
    const view = await load(store);
    const chapter = view.groups.find((group) => group.key === "1")!.items;
    expect(draftsInMode(chapter, "pending").map((item) => item.candidate.id)).toEqual(["cand-new", "cand-old"]);
    expect(pickDraft(draftsInMode(chapter, "pending"))?.candidate.id).toBe("cand-new");
    expect(pickDraft(draftsInMode(chapter, "pending"), "cand-old")?.candidate.id).toBe("cand-old");
    // A pick that is not among the drafts listed falls back to the newest.
    expect(pickDraft(draftsInMode(chapter, "pending"), "cand-gone")?.candidate.id).toBe("cand-new");
  });
});

describe("undoing a use", () => {
  it("restores the entry; the previous version, made on the file the use wrote, goes out of date and stays readable (it is not removed)", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, "cand-one", 1, NEW);
    const before = store.files.get(outlineChapterPath(1));
    const view = await use(store, "cand-one");
    const previous = previousOf(view)[0];
    const record = [...store.files.keys()].find((path) => path.startsWith("editorial/changes/") && !path.includes("archive"))!;
    const changeset = requireChangeSet(store.files.get(record)!);
    expect(changeset.items.map((item) => item.path)).toEqual([outlineChapterPath(1)]);
    const undone = await undoChangeSet(store, changeset, { now: T2, by: "author" });
    expect(undone.status).toBe("undone");
    expect(store.files.get(outlineChapterPath(1))).toBe(before);
    const after = await load(store);
    expect(itemOf(after, previous.candidate.id).state).toBe("stale");
    expect(itemOf(after, previous.candidate.id).candidate.body).toBe(OLD);
    expect(read(store, previous.candidate.id).status).toBe("proposed");
    expect(studioProgress(studioNavigationItems(after))).toMatchObject({ toDecide: 0, drafts: 0 });
  });
});
