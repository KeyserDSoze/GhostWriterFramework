import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BIBLE_DECISIONS_FILE,
  OUTLINE_BOOK_FILE,
  OUTLINE_CHANGES_FILE,
  captureDecision,
  keepCurrentChanges,
  outlineChapterPath,
  parseMarkdown,
  readOutlineChapter,
  readSynopsisCandidate,
  readVersionProvenance,
  serializeOutlineBook,
  serializeOutlineChapter,
  synopsisCandidatePath,
  writeSynopsisCandidate,
  type AiPort,
  type AiRequest,
  type SynopsisCandidateInput,
} from "narrarium-engine";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "narrarium-engine/testing";

// The popup that puts two drafts of a chapter side by side — the older (A) and the newer (B), each with who made it, where it stands and what it says — and lets the author decide:
// keep one (the other is set aside), use one directly, keep the current entry, have the Director merge them into a third draft, ask the readers or let the Director choose. Nothing is written
// before a click, each decision writes only what it says, the Synopsis changes only when a draft is used, a refusal is said in words, and what was decided is read back from the drafts: with the
// chapters of a redo it steps through them and moves on to the next that still waits. The AI is the engine's fake provider; the book is a memory store.

const mocks = vi.hoisted(() => ({ ai: null as unknown as AiPort & { calls: AiRequest[] }, host: [] as Array<Record<string, unknown>> }));
vi.mock("@/autopilot/browserAi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserAi")>()),
  createBrowserAi: () => mocks.ai,
}));
vi.mock("@/components/compare/RedoLoopHost", () => ({
  default: (props: { open: boolean; targets: unknown[]; onOpenChange: (open: boolean) => void; onStarted: (info: { runIds: string[]; targets: unknown[] }) => void }) => {
    mocks.host.push(props as never);
    return props.open ? (
      <div data-redo-host="">
        <button type="button" data-redo-start="" onClick={() => { props.onStarted({ runIds: ["run-r1", "run-r2"], targets: props.targets }); props.onOpenChange(false); }}>start</button>
      </div>
    ) : null;
  },
}));

import i18n from "@/i18n";
import "@/i18n/compare";
import "@/i18n/versionActions";
import SynopsisDraftsCompare from "@/components/compare/SynopsisDraftsCompare";
import { storeOutlineSource } from "@/outline/outlineSource";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import { useSettingsStore } from "@/store/settingsStore";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { setAiOperationAccountScope } from "@/assistant/accountScopedOperation";
import { accessibilityProblems } from "./helpers/a11y";
import { compatible } from "./helpers/aiFixtures";
import { resetStores, routeOf } from "./helpers/copilotHarness";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
/** What a request says to the model: the router sends a conversation, the engine's own calls a system and a user text. */
const said = (request: AiRequest): string => (request.messages?.length ? request.messages.map((message) => (typeof message.content === "string" ? message.content : message.content.map((part) => ("text" in part ? String(part.text) : "")).join(""))).join("\n") : request.user);
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const T0 = new Date("2026-12-01T09:00:00.000Z");
const T2 = new Date("2026-12-01T11:00:00.000Z");
const T3 = new Date("2026-12-01T12:00:00.000Z");
const ENTRY_BODY = "Mira arrives at the glass harbor.";
const OLD_BODY = "Mira arrives at dusk, and the harbor is calm.";
const NEW_BODY = "Mira arrives at night, and the tide is already wrong.";
const MERGED_BODY = "Mira arrives at night in a calm harbor; the tide is wrong.";
const TWO_OLD = "Mira finds the key in the drawer.";
const TWO_NEW = "Mira finds the key in the lamp.";

function files(extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...seedBookFiles(),
    [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: "A harbour town built on glass hides a lie.", origin: "author" }),
    [outlineChapterPath(1)]: serializeOutlineChapter({ number: 1, title: "Arrival", body: ENTRY_BODY, origin: "author", frontmatter: { uid: "ch-arrival-01", summary: "The arrival, as the author wrote it." }, design: { goal: "Bring Mira home." } }),
    [outlineChapterPath(2)]: serializeOutlineChapter({ number: 2, title: "The key", body: "Mira finds the key.", origin: "author", frontmatter: { uid: "ch-key-02" } }),
    [outlineChapterPath(3)]: serializeOutlineChapter({ number: 3, title: "The vault", body: "Mira opens the vault.", origin: "author" }),
    [BIBLE_DECISIONS_FILE]: "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions: []\n---\n",
    ...extra,
  };
}

type Spec = Partial<Omit<SynopsisCandidateInput, "now" | "target">> & { id: string; number: number; at: Date; title: string; body: string };

async function addDraft(store: MemoryBookStore, spec: Spec): Promise<void> {
  const path = outlineChapterPath(spec.number);
  const file = await store.read(path);
  const active = file ? (await readOutlineChapter(path, spec.number, file.content, file.hash)).entry : null;
  const change = writeSynopsisCandidate({
    id: spec.id,
    target: active ? { kind: "entry", number: spec.number } : { kind: "new-entry", number: spec.number },
    op: spec.op ?? (active ? "update" : "create"),
    active: active ? { hash: active.hash!, contentDigest: active.contentDigest } : null,
    origin: spec.origin ?? "editorial",
    ...(spec.run ? { run: spec.run, round: spec.round ?? 1 } : {}),
    now: spec.at,
    title: spec.title,
    body: spec.body,
    ...(spec.design ? { design: spec.design } : {}),
    note: spec.note ?? "A proposal.",
  });
  store.write(change.path, change.content!);
}

/** Chapter 1 with an older and a newer draft; chapter 2 with an older one by the author and a newer one of a loop. */
async function book(extra: Record<string, string> = {}): Promise<MemoryBookStore> {
  const store = new MemoryBookStore(files(extra));
  await addDraft(store, { id: "cand-old", number: 1, at: T0, run: "run-7", round: 1, title: "Arrival by dusk", body: OLD_BODY, design: { goal: "Bring Mira home, slowly." } });
  await addDraft(store, { id: "cand-new", number: 1, at: T2, run: "run-8", round: 2, title: "Arrival by night", body: NEW_BODY, design: { goal: "Bring Mira home, too late." } });
  return store;
}

async function twoChapters(): Promise<MemoryBookStore> {
  const store = await book();
  await addDraft(store, { id: "two-old", number: 2, at: T0, origin: "author", title: "The key, in a drawer", body: TWO_OLD });
  await addDraft(store, { id: "two-new", number: 2, at: T2, run: "run-9", title: "The key, in a lamp", body: TWO_NEW });
  return store;
}

function answers(extra: Record<string, (request: AiRequest) => unknown> = {}, delayMs = 0) {
  return createFakeAutopilotAi({
    ...(delayMs ? { delayMs } : {}),
    answer: (request) => {
      const own = extra[request.json?.name ?? ""];
      if (own) return own(request);
      switch (request.json?.name) {
        case "merge_director_instructions":
          return { verdict: "merge", summary: "The night of B, the calm of A.", keep_from_a: ["the calm harbor"], keep_from_b: ["the night"], instructions: ["Set it at night.", "Keep the harbor calm."], constraints: [], conflicts: [], rationale: "Both raise the stakes." };
        case "merge_version":
          return { rationale: "As instructed.", version: { title: "Arrival, at night in a calm harbor", text: MERGED_BODY, design: { goal: "Bring Mira home unseen.", events: ["Mira arrives at night."], ending: "She hides." } } };
        case "merge_validation":
          return { valid: true, problems: [], repair: [], fix_parts: [], rationale: "It follows the instructions." };
        case "version_reader_judgement": {
          const first = /VERSION 1:\n([\s\S]*?)\n\nVERSION 2:/.exec(request.user)?.[1] ?? "";
          const night = first.includes("night") ? "1" : "2";
          return { preferred: night, scores: [{ criterion: "interest", version_1: night === "1" ? 9 : 5, version_2: night === "2" ? 9 : 5 }], reasons: "The night pulls me in.", evidence: [] };
        }
        default:
          return undefined;
      }
    },
  });
}

function open(store: MemoryBookStore, refreshKey = "1") {
  const onChanged = vi.fn();
  const element = (key: string) => <MemoryRouter><SynopsisDraftsCompare book={BOOK} branch="main" source={storeOutlineSource(store)} refreshKey={key} language="en" onChanged={onChanged} /></MemoryRouter>;
  const rendered = render(element(refreshKey));
  return { onChanged, again: (key: string) => rendered.rerender(element(key)) };
}

const present = <T extends Element>(find: () => T | null | undefined, timeout = 15_000) => waitFor(() => {
  const element = find();
  if (!element) throw new Error("the element is not there yet");
  return element;
}, { timeout });
const dialog = () => document.querySelector<HTMLElement>("[data-pair-dialog]");
const pane = (side: "a" | "b") => dialog()!.querySelector<HTMLElement>(`[data-pair-pane='${side}']`)!;
const action = (name: string) => dialog()!.querySelector<HTMLButtonElement>(`[data-pair-action='${name}']`)!;
const shownCard = (id: string) => document.querySelector<HTMLElement>(`li[data-draft-candidate='${id}']`);
const revealDraftCard = (id: string) => {
  const shown = shownCard(id);
  if (shown) return shown;
  const toggle = document.querySelector<HTMLInputElement>("[data-show-drafts]");
  if (!toggle) return null;
  if (!toggle.checked) fireEvent.click(toggle);
  const marker = document.querySelector<HTMLElement>(`[data-drafts-group] [data-draft-candidate='${id}']`);
  const select = marker?.closest<HTMLElement>("[data-drafts-group]")?.querySelector<HTMLSelectElement>("[data-draft-select]");
  if (select && select.value !== id) fireEvent.change(select, { target: { value: id } });
  return shownCard(id);
};
const card = (id: string) => revealDraftCard(id);
const candidate = (store: MemoryBookStore, id: string) => readSynopsisCandidate(store.files.get(synopsisCandidatePath(id))).value!;
const synopsisFiles = (store: MemoryBookStore) => Object.fromEntries(Object.entries(store.toObject()).filter(([path]) => path.startsWith("outline/")));
const changedPaths = (before: Record<string, string>, after: Record<string, string>) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((path) => before[path] !== after[path]).sort();
const candidateIds = (store: MemoryBookStore) => [...store.files.keys()].filter((path) => path.startsWith("editorial/candidates/synopsis/")).map((path) => /([^/]+)\.md$/.exec(path)![1]);

async function openChapter(store: MemoryBookStore, key = "1") {
  const harness = open(store);
  const button = await present(() => document.querySelector<HTMLButtonElement>(`[data-pair-open='${key}']`));
  fireEvent.click(button);
  await present(dialog);
  return harness;
}

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.ai = answers();
  mocks.host.length = 0;
});
afterEach(() => cleanup());

describe("where the popup opens", () => {
  it("is a button of each chapter that has two drafts to compare, and of no other; it writes and asks nothing by itself", async () => {
    const store = await book();
    await addDraft(store, { id: "cand-single", number: 3, at: T2, title: "The vault, opened", body: "Mira opens the vault at dawn." });
    await addDraft(store, { id: "cand-gone", number: 2, at: T0, op: "delete", title: "", body: "" });
    await addDraft(store, { id: "cand-gone-2", number: 2, at: T2, op: "delete", title: "", body: "" });
    const before = store.toObject();
    open(store);
    await present(() => card("cand-old"));
    expect(document.querySelector("[data-pair-open='1']")).toHaveTextContent(t("compare.pair.open"));
    expect(document.querySelector("[data-pair-open='2']")).toBeNull();
    expect(document.querySelector("[data-pair-open='3']")).toBeNull();
    expect(dialog()).toBeNull();
    expect(store.toObject()).toEqual(before);
    expect(mocks.ai.calls).toEqual([]);
  });

  it("opens a dialog named by the chapter, with the older draft as A and the newer as B, each saying who made it, when, where it stands and what it says", async () => {
    const store = await book();
    const before = store.toObject();
    await openChapter(store);
    const root = dialog()!;
    expect(root.getAttribute("role")).toBe("dialog");
    expect(document.getElementById(root.getAttribute("aria-labelledby")!)).toHaveTextContent(t("compare.pair.title", { what: `${t("compare.synopsis.chapter", { number: 1 })} · Arrival` }));
    const [a, b] = [pane("a"), pane("b")];
    expect(a.getAttribute("data-pair-ref")).toBe("candidate:cand-old");
    expect(b.getAttribute("data-pair-ref")).toBe("candidate:cand-new");
    expect(a).toHaveTextContent(OLD_BODY);
    expect(b).toHaveTextContent(NEW_BODY);
    expect(a).toHaveTextContent("Arrival by dusk");
    expect(a.querySelector("[data-pair-meta]")).toHaveTextContent(`${t("compare.origin.editorial")} · ${t("compare.meta.run", { run: "run-7" })} · ${t("compare.meta.round", { round: 1 })}`);
    expect(b.querySelector("[data-pair-meta]")).toHaveTextContent(t("compare.meta.run", { run: "run-8" }));
    expect(b.querySelector("[data-pair-meta]")).toHaveTextContent(t("compare.meta.round", { round: 2 }));
    expect(a.querySelector("[data-pair-badge]")).toHaveTextContent(t("compare.state.draft_ready"));
    // The design of each, as the cards show it.
    expect(a.querySelector("[data-design-field='goal'] dd")).toHaveTextContent("Bring Mira home, slowly.");
    expect(b.querySelector("[data-design-field='goal'] dd")).toHaveTextContent("Bring Mira home, too late.");
    // Side by side on a wide screen, one above the other on a phone.
    const classes = root.querySelector<HTMLElement>("[data-pair-panes]")!.className.split(/\s+/);
    expect(classes).toContain("md:grid-cols-2");
    expect(classes).not.toContain("grid-cols-2");
    for (const column of [a, b]) expect(column.className.split(/\s+/)).toContain("min-w-0");
    // Nothing was written by opening it, and the chapter is still to decide.
    expect(store.toObject()).toEqual(before);
    expect(root.querySelector("[data-pair-status]")).toHaveAttribute("data-pair-status", "toDecide");
    expect(root.querySelector("[data-pair-steps]")).toBeNull();
  });

  it("says «you» for a draft the author wrote, and shows what a draft set aside was told", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, { id: "mine", number: 1, at: T0, origin: "author", title: "Mine", body: "Mira arrives, and says nothing." });
    await addDraft(store, { id: "theirs", number: 1, at: T2, run: "run-8", title: "Theirs", body: NEW_BODY });
    await openChapter(store);
    expect(pane("a").querySelector("[data-pair-meta]")).toHaveTextContent(t("compare.meta.origin", { origin: t("compare.origin.author") }));
    expect(pane("a").querySelector("[data-pair-meta]")).not.toHaveTextContent("run-");
  });
});

describe("what each pane shows", () => {
  it("can show the entry as it is, or another draft, but never the one the other pane shows; the other lists change with it", async () => {
    const store = await book();
    await addDraft(store, { id: "cand-mid", number: 1, at: new Date("2026-12-01T10:00:00.000Z"), run: "run-7", round: 2, title: "Arrival at the turn", body: "Mira arrives at the turn of the tide." });
    await openChapter(store);
    const values = (side: "a" | "b") => [...pane(side).querySelectorAll<HTMLOptionElement>("option")].map((option) => option.value);
    // A is the second newest by default (no redo told which draft it started from).
    expect(pane("a").getAttribute("data-pair-ref")).toBe("candidate:cand-mid");
    expect(values("a")).toEqual(["current", "candidate:cand-old", "candidate:cand-mid"]);
    expect(values("b")).toEqual(["current", "candidate:cand-old", "candidate:cand-new"]);
    fireEvent.change(pane("a").querySelector("select")!, { target: { value: "current" } });
    await waitFor(() => expect(pane("a").getAttribute("data-pair-ref")).toBe("current"));
    expect(pane("a")).toHaveTextContent(ENTRY_BODY);
    expect(pane("a")).toHaveTextContent(t("compare.pair.pane.currentNote"));
    expect(pane("a").querySelector("[data-pair-badge]")).toBeNull();
    expect(values("b")).toEqual(["candidate:cand-old", "candidate:cand-mid", "candidate:cand-new"]);
    // With the entry beside a draft there is nothing to keep one over: only using the draft, and keeping the entry.
    expect(pane("a").querySelector("[data-pair-action]")).toBeNull();
    expect(pane("b").querySelector("[data-pair-action='keep-b']")).toBeNull();
    expect(pane("b").querySelector("[data-pair-action='use-b']")).toBeEnabled();
    fireEvent.change(pane("b").querySelector("select")!, { target: { value: "candidate:cand-old" } });
    await waitFor(() => expect(pane("b")).toHaveTextContent(OLD_BODY));
  });

  it("shows the differences between the two on request, and hides them again", async () => {
    await openChapter(await book());
    expect(dialog()!.querySelector("[data-pair-diff]")).toBeNull();
    fireEvent.click(within(dialog()!).getByRole("button", { name: t("compare.actions.diff") }));
    const diff = await present(() => dialog()!.querySelector<HTMLElement>("[data-pair-diff]"));
    expect(diff).toHaveTextContent(t("compare.pair.diff.legend"));
    expect(diff.querySelector("[data-diff-field='body']")).toHaveTextContent("dusk");
    expect(diff.querySelector("[data-diff-field='body']")).toHaveTextContent("night");
    expect(diff.querySelector("[data-diff-field='goal']")).not.toBeNull();
    fireEvent.click(within(dialog()!).getByRole("button", { name: t("compare.actions.hideDiff") }));
    await waitFor(() => expect(dialog()!.querySelector("[data-pair-diff]")).toBeNull());
  });
});

describe("«Keep this one»", () => {
  it("keeps B and sets A aside: only the older draft's file is written, the Synopsis is byte for byte as it was, and the window says so", async () => {
    const store = await book();
    const { onChanged } = await openChapter(store);
    const [synopsis, before] = [synopsisFiles(store), store.toObject()];
    fireEvent.click(within(pane("b")).getByRole("button", { name: t("compare.pair.decide.keep") }));
    await present(() => dialog()?.querySelector("[data-pair-outcome='keptOne']"));
    expect(changedPaths(before, store.toObject())).toEqual([synopsisCandidatePath("cand-old")]);
    expect(store.commits).toHaveLength(1);
    expect(synopsisFiles(store)).toEqual(synopsis);
    const aside = candidate(store, "cand-old");
    expect(aside).toMatchObject({ status: "superseded", body: OLD_BODY, choice: { action: "set_aside", by: "author", rationale: t("compare.pair.outcome.inFavour", { draft: "cand-new" }) } });
    expect(aside.history[aside.history.length - 1]).toMatchObject({ from: "proposed", to: "superseded", by: "author" });
    expect(candidate(store, "cand-new").status).toBe("proposed");
    expect(dialog()!.querySelector("[data-pair-outcome]")).toHaveTextContent(t("compare.pair.outcome.keptOne", { side: t("compare.pair.sides.b") }));
    expect(mocks.ai.calls).toEqual([]);
    expect(onChanged).toHaveBeenCalled();
    // The window shows what the book says now: the older one set aside, nothing left to decide between the two; the panel behind it shows the same.
    await waitFor(() => expect(pane("a").querySelector("[data-pair-badge]")).toHaveTextContent(t("compare.state.superseded")));
    expect(dialog()!.querySelector("[data-pair-status]")).toHaveAttribute("data-pair-status", "keptB");
    expect(pane("a").querySelector("[data-pair-choice='set_aside']")).toHaveTextContent(t("compare.pair.outcome.inFavour", { draft: "cand-new" }));
    expect(within(pane("b")).getByRole("button", { name: t("compare.pair.decide.keep") })).toBeDisabled();
    expect(pane("b").querySelector("[data-pair-reason='alreadyAside']")).toHaveTextContent(t("compare.pair.block.alreadyAside"));
    expect(candidate(store, "cand-old")).toMatchObject({ status: "superseded" });
    expect(candidate(store, "cand-new")).toMatchObject({ status: "proposed" });
  });

  it("keeps A and sets B aside; closing the window loses nothing, and the group offers no comparison once there is one draft left", async () => {
    const store = await book();
    await openChapter(store);
    fireEvent.click(within(pane("a")).getByRole("button", { name: t("compare.pair.decide.keep") }));
    await present(() => dialog()?.querySelector("[data-pair-outcome='keptOne']"));
    expect(candidate(store, "cand-new").status).toBe("superseded");
    expect(candidate(store, "cand-old").status).toBe("proposed");
    expect(dialog()!.querySelector("[data-pair-status]")).toHaveAttribute("data-pair-status", "keptA");
    fireEvent.keyDown(dialog()!, { key: "Escape" });
    await waitFor(() => expect(dialog()).toBeNull());
    await waitFor(() => expect(document.querySelector("[data-pair-open='1']")).toBeNull());
    expect(candidate(store, "cand-old")).toMatchObject({ status: "proposed" });
  });

  it("says in words that the book changed while the author was choosing, and writes nothing", async () => {
    const store = await book();
    await openChapter(store);
    const path = synopsisCandidatePath("cand-old");
    store.write(path, store.files.get(path)!.replace("A proposal.", "A proposal, edited by hand."));
    const before = store.toObject();
    fireEvent.click(within(pane("b")).getByRole("button", { name: t("compare.pair.decide.keep") }));
    const outcome = await present(() => dialog()?.querySelector<HTMLElement>("[data-pair-outcome='conflict']"));
    expect(outcome).toHaveTextContent(t("compare.outcome.conflict"));
    expect(store.toObject()).toEqual(before);
    expect(candidate(store, "cand-old").status).toBe("proposed");
  });

  it("is off, with the reason, for the draft that was chosen already: the other cannot be set aside, but can still be used", async () => {
    const store = await book();
    await store.commit(keepCurrentChanges(candidate(store, "cand-old"), "author", T3), "kept");
    await openChapter(store);
    const keepNew = within(pane("b")).getByRole("button", { name: t("compare.pair.decide.keep") });
    expect(keepNew).toBeDisabled();
    expect(pane("b").querySelector("[data-pair-reason='otherChosen']")).toHaveTextContent(t("compare.pair.block.otherChosen"));
    expect(within(pane("a")).getByRole("button", { name: t("compare.pair.decide.keep") })).toBeEnabled();
    expect(within(pane("a")).getByRole("button", { name: t("compare.pair.decide.use") })).toBeEnabled();
  });
});

describe("«Use this one directly»", () => {
  it("is the card's use: the entry takes the draft with its keys kept, the Synopsis and the Bible are kept first as a version, the choice is a ChangeSet, and the other draft is set aside in the same commit", async () => {
    const store = await book();
    const { onChanged } = await openChapter(store);
    const old = store.files.get(outlineChapterPath(1))!;
    const before = store.toObject();
    fireEvent.click(within(pane("b")).getByRole("button", { name: t("compare.pair.decide.use") }));
    await present(() => dialog()?.querySelector("[data-pair-outcome='usedAside']"));
    const changed = changedPaths(before, store.toObject());
    const version = changed.find((entry) => /^history\/design\/.*-restore\.json$/.test(entry))!;
    const record = changed.find((entry) => entry.startsWith("editorial/changes/"))!;
    const archive = changed.find((entry) => entry.startsWith("history/changesets/"))!;
    // The entry it replaced is kept, in the same commit, as a draft of its own: it is not the draft set aside.
    const previous = changed.find((entry) => entry.startsWith("editorial/candidates/synopsis/") && ![synopsisCandidatePath("cand-new"), synopsisCandidatePath("cand-old")].includes(entry))!;
    expect(previous).toBeDefined();
    expect(changed).toEqual([OUTLINE_CHANGES_FILE, outlineChapterPath(1), synopsisCandidatePath("cand-new"), synopsisCandidatePath("cand-old"), previous, version, record, archive].sort());
    expect(store.commits).toHaveLength(1);
    expect(readSynopsisCandidate(store.files.get(previous)).value).toMatchObject({ origin: "previous", status: "proposed", title: "Arrival", body: ENTRY_BODY, design: { goal: "Bring Mira home." } });
    const entry = parseMarkdown(store.files.get(outlineChapterPath(1))!);
    expect(entry.body).toBe(NEW_BODY);
    expect(entry.frontmatter).toMatchObject({ title: "Arrival by night", uid: "ch-arrival-01", summary: "The arrival, as the author wrote it.", origin: "author" });
    expect(store.files.get(version)).toContain(old.split("\n")[0]);
    expect(candidate(store, "cand-new")).toMatchObject({ status: "applied", choice: { action: "use_draft", by: "author" } });
    expect(candidate(store, "cand-old")).toMatchObject({ status: "superseded", choice: { action: "set_aside" } });
    expect(dialog()!.querySelector("[data-pair-outcome]")).toHaveTextContent(t("compare.pair.outcome.usedAside"));
    expect(mocks.ai.calls).toEqual([]);
    expect(onChanged).toHaveBeenCalled();
    await waitFor(() => expect(dialog()!.querySelector("[data-pair-status]")).toHaveAttribute("data-pair-status", "usedB"));
    expect(candidate(store, "cand-new")).toMatchObject({ status: "applied" });
    // The version it replaced is not set aside with the other draft: it is a draft of the chapter to compare and use again, and either pane can show it.
    expect(candidate(store, previous.replace(/^editorial\/candidates\/synopsis\/|\.md$/g, "")).status).toBe("proposed");
    const labels = [...pane("a").querySelectorAll("option")].map((option) => option.textContent ?? "");
    expect(labels.filter((label) => label.includes(t("compare.origin.previous")))).toHaveLength(1);
  });

  it("uses a draft against the entry itself, and a draft against the kept entry — without setting anything else aside", async () => {
    const store = new MemoryBookStore(files());
    await addDraft(store, { id: "cand-only", number: 1, at: T2, run: "run-8", title: "Arrival by night", body: NEW_BODY });
    await addDraft(store, { id: "cand-second", number: 1, at: T3, run: "run-9", title: "Arrival at the turn", body: "Mira arrives at the turn of the tide." });
    await openChapter(store);
    fireEvent.change(pane("a").querySelector("select")!, { target: { value: "current" } });
    await waitFor(() => expect(pane("a").getAttribute("data-pair-ref")).toBe("current"));
    fireEvent.click(within(pane("b")).getByRole("button", { name: t("compare.pair.decide.use") }));
    await present(() => dialog()?.querySelector("[data-pair-outcome='used']"));
    expect(parseMarkdown(store.files.get(outlineChapterPath(1))!).body).toBe("Mira arrives at the turn of the tide.");
    expect(candidate(store, "cand-second").status).toBe("applied");
    // The other draft of the chapter is not part of this pair: it is as it was (out of date now, as every draft of the entry is).
    expect(candidate(store, "cand-only").status).toBe("proposed");
  });

  it("says in words that the entry changed while the author was choosing, and writes nothing", async () => {
    const store = await book();
    await openChapter(store);
    store.write(outlineChapterPath(1), serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira arrived long ago.", origin: "author", frontmatter: { uid: "ch-arrival-01" } }));
    const before = store.toObject();
    fireEvent.click(within(pane("b")).getByRole("button", { name: t("compare.pair.decide.use") }));
    const outcome = await present(() => dialog()?.querySelector<HTMLElement>("[data-pair-outcome='conflict']"));
    expect(outcome).toHaveTextContent(t("compare.outcome.conflict"));
    expect(store.toObject()).toEqual(before);
    // What the window shows now is what the book says: the drafts are out of date, and every choice that needs them says so.
    await waitFor(() => expect(within(pane("b")).getByRole("button", { name: t("compare.pair.decide.use") })).toBeDisabled());
    expect(pane("b").querySelector("[data-pair-reason='stale']")).toHaveTextContent(t("compare.disabled.stale"));
  });

  it("does not use a draft a locked decision covers, and says which decision; keeping and the AI are still on", async () => {
    const locked = captureDecision(null, { decision: "Chapter 1 stays as the author wrote it.", by: "author", status: "locked", chapters: [1] }, T0) as { content: string };
    await openChapter(await book({ [BIBLE_DECISIONS_FILE]: locked.content }));
    await waitFor(() => expect(within(pane("b")).getByRole("button", { name: t("compare.pair.decide.use") })).toBeDisabled());
    expect(within(pane("a")).getByRole("button", { name: t("compare.pair.decide.use") })).toBeDisabled();
    expect(pane("b").querySelector("[data-pair-reason='locked']")).toHaveTextContent("Chapter 1 stays as the author wrote it.");
    expect(within(pane("b")).getByRole("button", { name: t("compare.pair.decide.keep") })).toBeEnabled();
    expect(action("neither")).toBeEnabled();
  });

  it("does not offer a draft the entry changed under (out of date): every choice that needs it says so, and the readers can still read it", async () => {
    const store = await book();
    store.write(outlineChapterPath(1), serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira arrived long ago.", origin: "author", frontmatter: { uid: "ch-arrival-01" } }));
    await openChapter(store);
    expect(pane("a").querySelector("[data-pair-badge]")).toHaveTextContent(t("compare.state.stale"));
    for (const side of ["a", "b"] as const) expect(within(pane(side)).getByRole("button", { name: t("compare.pair.decide.use") })).toBeDisabled();
    expect(action("neither")).toBeDisabled();
    expect(dialog()!.querySelector("[data-pair-reason='neither-stale']")).toHaveTextContent(t("compare.disabled.stale"));
    expect(action("merge")).toBeDisabled();
    expect(dialog()!.querySelector("[data-version-reason]")).toHaveTextContent(t("compare.pair.block.mergeState"));
    expect(action("readers")).toBeEnabled();
  });
});

describe("«Neither: keep the current entry»", () => {
  it("keeps the entry against the newer draft and sets the older aside, in one commit of candidates only", async () => {
    const store = await book();
    await openChapter(store);
    const [synopsis, before] = [synopsisFiles(store), store.toObject()];
    fireEvent.click(action("neither"));
    await present(() => dialog()?.querySelector("[data-pair-outcome='neither']"));
    expect(store.commits).toHaveLength(1);
    expect(changedPaths(before, store.toObject())).toEqual([synopsisCandidatePath("cand-new"), synopsisCandidatePath("cand-old")]);
    expect(synopsisFiles(store)).toEqual(synopsis);
    expect(candidate(store, "cand-new")).toMatchObject({ status: "kept_current", choice: { action: "keep_current", by: "author" } });
    expect(candidate(store, "cand-old")).toMatchObject({ status: "superseded", choice: { action: "set_aside" } });
    await waitFor(() => expect(dialog()!.querySelector("[data-pair-status]")).toHaveAttribute("data-pair-status", "keptCurrent"));
    expect(action("neither")).toBeDisabled();
    expect(dialog()!.querySelector("[data-pair-reason='neither-kept']")).toHaveTextContent(t("compare.disabled.kept"));
    expect(mocks.ai.calls).toEqual([]);
  });
});

describe("«Have the Director merge them»", () => {
  it("makes a third draft from A and B — the Director instructs, the Ghostwriter writes it, the Director checks it — shown below with where it comes from; the entry and the two drafts are not touched", async () => {
    const store = await book();
    const { onChanged } = await openChapter(store);
    const [synopsis, oldFile, newFile] = [synopsisFiles(store), store.files.get(synopsisCandidatePath("cand-old")), store.files.get(synopsisCandidatePath("cand-new"))];
    fireEvent.click(within(dialog()!.querySelector<HTMLElement>("[data-version-actions]")!).getByRole("button", { name: t("compare.pair.decide.merge") }));
    const form = await present(() => dialog()!.querySelector<HTMLElement>("[data-version-form='merge']"));
    // The system chooses, and the prompt is only a wish: it can be left empty.
    expect((form.querySelector("[data-version-merge-mode='creative']") as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(form).getByRole("button", { name: t("versionActions.merge.submit") }));
    const merged = await present(() => dialog()!.querySelector<HTMLElement>("[data-pair-merged]"));
    expect(mocks.ai.calls.map((call) => [call.capability, call.json?.name])).toEqual([["director", "merge_director_instructions"], ["merge", "merge_version"], ["director", "merge_validation"]]);
    expect(mocks.ai.calls[0].user).toContain(OLD_BODY);
    expect(mocks.ai.calls[0].user).toContain(NEW_BODY);
    const id = merged.getAttribute("data-pair-merged")!;
    expect(candidateIds(store).sort()).toEqual(["cand-new", "cand-old", id].sort());
    expect(merged).toHaveTextContent(MERGED_BODY);
    expect(merged.querySelector("[data-version-provenance='merge']")).toHaveTextContent("cand-old");
    expect(merged.querySelector("[data-version-provenance='merge']")).toHaveTextContent("cand-new");
    expect(merged.querySelector("[data-provenance-validation='valid']")).not.toBeNull();
    expect(readVersionProvenance(candidate(store, id).extra!.version_op)!.parents.map((parent) => parent.ref)).toEqual([{ kind: "candidate", id: "cand-old" }, { kind: "candidate", id: "cand-new" }]);
    expect(synopsisFiles(store)).toEqual(synopsis);
    expect(store.files.get(synopsisCandidatePath("cand-old"))).toBe(oldFile);
    expect(store.files.get(synopsisCandidatePath("cand-new"))).toBe(newFile);
    expect(dialog()!.querySelector("[data-pair-outcome='merged']")).toHaveTextContent(t("versionActions.outcome.merged"));
    expect(dialog()!.querySelector("[data-pair-status]")).toHaveAttribute("data-pair-status", "mergedWaits");
    expect(onChanged).toHaveBeenCalled();
    // The merged draft is a draft of the chapter like the others: either pane can show it.
    expect(candidate(store, id)).toMatchObject({ status: "proposed" });
    expect([...pane("a").querySelectorAll("option")].map((option) => option.getAttribute("value"))).toContain(`candidate:${id}`);
  });

  it("says what it is doing while it works, and nothing else can be decided meanwhile", async () => {
    mocks.ai = answers({}, 40);
    const store = await book();
    await openChapter(store);
    fireEvent.click(action("merge"));
    fireEvent.click(within(await present(() => dialog()!.querySelector<HTMLElement>("[data-version-form='merge']"))).getByRole("button", { name: t("versionActions.merge.submit") }));
    const progress = await present(() => dialog()!.querySelector<HTMLElement>("[data-pair-progress]"));
    expect(progress).toHaveTextContent(/Director|Ghostwriter/);
    expect(dialog()!.querySelector("[data-version-working]")).toHaveTextContent(t("versionActions.working"));
    for (const control of [action("neither"), action("readers"), action("director"), action("merge"), within(pane("b")).getByRole("button", { name: t("compare.pair.decide.keep") }), within(pane("b")).getByRole("button", { name: t("compare.pair.decide.use") })]) expect(control).toBeDisabled();
    expect(pane("a").querySelector("select")).toBeDisabled();
    fireEvent.click(within(pane("b")).getByRole("button", { name: t("compare.pair.decide.keep") }));
    await present(() => dialog()!.querySelector("[data-pair-merged]"));
    await waitFor(() => expect(dialog()!.querySelector("[data-pair-progress]")).toBeNull());
    expect([candidate(store, "cand-old").status, candidate(store, "cand-new").status]).toEqual(["proposed", "proposed"]);
    await waitFor(() => expect(action("neither")).toBeEnabled());
  });

  it("takes the author's wish when there is one, and asks the Director again for a new merge only when asked", async () => {
    const store = await book();
    await openChapter(store);
    fireEvent.click(action("merge"));
    const form = await present(() => dialog()!.querySelector<HTMLElement>("[data-version-form='merge']"));
    fireEvent.change(within(form).getByLabelText(t("versionActions.merge.wishLabel")), { target: { value: "Keep the dusk if you can." } });
    fireEvent.click(within(form).getByRole("button", { name: t("versionActions.merge.submit") }));
    await present(() => dialog()!.querySelector("[data-pair-merged]"));
    expect(mocks.ai.calls[0].user).toContain("Keep the dusk if you can.");
    expect(mocks.ai.calls).toHaveLength(3);
  });

  it("«Use the merged draft» is the card's use: the entry takes it, and the two it came from are set aside in the same commit", async () => {
    const store = await book();
    await openChapter(store);
    fireEvent.click(action("merge"));
    fireEvent.click(within(await present(() => dialog()!.querySelector<HTMLElement>("[data-version-form='merge']"))).getByRole("button", { name: t("versionActions.merge.submit") }));
    const merged = await present(() => dialog()!.querySelector<HTMLElement>("[data-pair-merged]"));
    const id = merged.getAttribute("data-pair-merged")!;
    const calls = mocks.ai.calls.length;
    const commits = store.commits.length;
    fireEvent.click(within(merged).getByRole("button", { name: t("compare.pair.merged.use") }));
    await present(() => dialog()?.querySelector("[data-pair-outcome='usedAside']"));
    expect(store.commits).toHaveLength(commits + 1);
    expect(parseMarkdown(store.files.get(outlineChapterPath(1))!).body).toBe(MERGED_BODY);
    expect(candidate(store, id).status).toBe("applied");
    expect([candidate(store, "cand-old").status, candidate(store, "cand-new").status]).toEqual(["superseded", "superseded"]);
    expect(mocks.ai.calls).toHaveLength(calls);
    await waitFor(() => expect(dialog()!.querySelector("[data-pair-status]")).toHaveAttribute("data-pair-status", "usedMerged"));
  });

  it("«Keep it and set the other two aside» leaves the merged draft to be chosen and writes nothing in the Synopsis; «Set it aside» lets it go", async () => {
    const store = await book();
    await openChapter(store);
    fireEvent.click(action("merge"));
    fireEvent.click(within(await present(() => dialog()!.querySelector<HTMLElement>("[data-version-form='merge']"))).getByRole("button", { name: t("versionActions.merge.submit") }));
    const merged = await present(() => dialog()!.querySelector<HTMLElement>("[data-pair-merged]"));
    const id = merged.getAttribute("data-pair-merged")!;
    const synopsis = synopsisFiles(store);
    fireEvent.click(within(merged).getByRole("button", { name: t("compare.pair.merged.keep") }));
    await present(() => dialog()?.querySelector("[data-pair-outcome='keptMerged']"));
    expect(synopsisFiles(store)).toEqual(synopsis);
    expect([candidate(store, "cand-old").status, candidate(store, "cand-new").status, candidate(store, id).status]).toEqual(["superseded", "superseded", "proposed"]);
    await waitFor(() => expect(dialog()!.querySelector("[data-pair-status]")).toHaveAttribute("data-pair-status", "keptMerged"));
    fireEvent.click(within(dialog()!.querySelector<HTMLElement>("[data-pair-merged]")!).getByRole("button", { name: t("compare.pair.merged.setAside") }));
    await present(() => dialog()?.querySelector("[data-pair-outcome='asideMerged']"));
    expect(candidate(store, id)).toMatchObject({ status: "discarded", choice: { action: "set_aside" } });
    await waitFor(() => expect(dialog()!.querySelector("[data-pair-merged]")).toBeNull());
    expect(synopsisFiles(store)).toEqual(synopsis);
  });

  it("asks one more click before it uses a merged draft the Director did not validate, and writes nothing until it is given", async () => {
    mocks.ai = answers({ merge_validation: () => ({ valid: false, problems: ["The ending is missing."], repair: [], fix_parts: [], rationale: "It does not follow the instructions." }) });
    const store = await book();
    await openChapter(store);
    fireEvent.click(action("merge"));
    fireEvent.click(within(await present(() => dialog()!.querySelector<HTMLElement>("[data-version-form='merge']"))).getByRole("button", { name: t("versionActions.merge.submit") }));
    const merged = await present(() => dialog()!.querySelector<HTMLElement>("[data-pair-merged]"));
    expect(merged.querySelector("[data-provenance-validation='invalid']")).not.toBeNull();
    const commits = store.commits.length;
    fireEvent.click(within(merged).getByRole("button", { name: t("compare.pair.merged.use") }));
    const confirm = await present(() => dialog()!.querySelector<HTMLElement>("[data-pair-confirm]"));
    expect(confirm).toHaveTextContent(t("versionActions.confirm.invalidMerge"));
    expect(store.commits).toHaveLength(commits);
    expect(parseMarkdown(store.files.get(outlineChapterPath(1))!).body).toBe(ENTRY_BODY);
    fireEvent.click(within(confirm).getByRole("button", { name: t("versionActions.confirm.button") }));
    await present(() => dialog()?.querySelector("[data-pair-outcome='usedAside']"));
    expect(parseMarkdown(store.files.get(outlineChapterPath(1))!).body).toBe(MERGED_BODY);
  });

  it("says in words why a merge that did not complete did not, and keeps what was done", async () => {
    mocks.ai = answers({ merge_director_instructions: () => ({ verdict: "needs_author", summary: "A locks what B changes.", keep_from_a: [], keep_from_b: [], instructions: [], constraints: [], conflicts: ["The ending is locked."], rationale: "Only the author can decide." }) });
    const store = await book();
    await openChapter(store);
    fireEvent.click(action("merge"));
    fireEvent.click(within(await present(() => dialog()!.querySelector<HTMLElement>("[data-version-form='merge']"))).getByRole("button", { name: t("versionActions.merge.submit") }));
    const outcome = await present(() => dialog()?.querySelector<HTMLElement>("[data-pair-outcome='needsAuthor']"));
    expect(outcome).toHaveTextContent(/Only the author|locked/);
    expect(dialog()!.querySelector("[data-pair-merged]")).toBeNull();
  });
});

describe("«Ask the readers» and «Let the Director choose» about the two", () => {
  afterEach(() => {
    useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
    setAiOperationAccountScope(null);
  });

  it("asks each reader blind about A and B, shows their scores side by side, and changes nothing but the kept comparison — shown again when the same two are on screen", async () => {
    const store = await book();
    const before = store.toObject();
    await openChapter(store);
    fireEvent.click(action("readers"));
    const panel = await present(() => dialog()!.querySelector<HTMLElement>("[data-version-readers]"));
    expect(mocks.ai.calls).toHaveLength(3);
    for (const call of mocks.ai.calls) {
      expect(call.capability).toBe("reader-evaluation");
      expect(call.user).not.toMatch(/older|newer|proposal|editorial|run-7|run-8/i);
    }
    expect(panel.querySelector("[data-readers-best='b']")).toHaveTextContent(t("versionActions.readers.best", { version: "B" }));
    const changed = changedPaths(before, store.toObject());
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatch(/^editorial\/comparisons\/cmp-[0-9a-z]+\.json$/);
    expect(await present(() => dialog()!.querySelector("[data-pair-outcome='readers']"))).toHaveTextContent(t("versionActions.outcome.readers"));
    fireEvent.keyDown(dialog()!, { key: "Escape" });
    await waitFor(() => expect(dialog()).toBeNull());
    fireEvent.click(document.querySelector<HTMLButtonElement>("[data-pair-open='1']")!);
    await present(() => dialog()?.querySelector("[data-version-readers]"));
  });

  it.each([
    ["en", "Decide anyway / merge the two"],
    ["it", "Decidi comunque / unisci le due"],
  ])("offers a direct creative merge in %s when the Director leaves the pair to the author", async (language, mergeLabel) => {
    await i18n.changeLanguage(language);
    resetStores();
    setAiOperationAccountScope(localWorkspaceScope());
    useSettingsStore.setState({ settings: routeOf("director", [compatible("director")]) });
    mocks.ai = answers({
      director_version_choice: () => ({ choice: "needs_author", rationale: "Both drafts protect different turning points.", strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: false }),
    });
    const store = await book();
    await openChapter(store);
    fireEvent.click(action("director"));
    const panel = await present(() => dialog()!.querySelector<HTMLElement>("[data-director-panel='ready']"));
    expect(panel).toHaveTextContent(language === "it" ? t("compare.director.needsAuthor") : t("compare.director.needsAuthor"));
    const calls = mocks.ai.calls.length;
    fireEvent.click(within(panel).getByRole("button", { name: mergeLabel }));
    await present(() => dialog()!.querySelector<HTMLElement>("[data-pair-merged]"));
    expect(mocks.ai.calls.length).toBe(calls + 3);
  });

  it("asks the Director once, blind, between A and B; its choice is only a recommendation in the words of the pair, and nothing is written until the author follows it", async () => {
    resetStores();
    setAiOperationAccountScope(localWorkspaceScope());
    useSettingsStore.setState({ settings: routeOf("director", [compatible("director")]) });
    mocks.ai = answers({
      director_version_choice: (request) => {
        const first = /VERSION A:\n([\s\S]*?)\n\nVERSION B:/.exec(said(request))?.[1] ?? "";
        const night = first.includes("at night") ? "A" : "B";
        const other = night === "A" ? "B" : "A";
        return { choice: night, rationale: "The night sets the stakes.", strengths: { [night]: ["The stakes"], [other]: ["The calm"] }, weaknesses: { [night]: [], [other]: ["Nothing happens"] }, risks: [], evidence: [], decision_applicable: true };
      },
    });
    const store = await book();
    await openChapter(store);
    const before = store.toObject();
    fireEvent.click(action("director"));
    const panel = await present(() => dialog()!.querySelector<HTMLElement>("[data-director-panel='ready']"));
    const asked = mocks.ai.calls.filter((call) => call.json?.name === "director_version_choice");
    expect(asked).toHaveLength(1);
    expect(said(asked[0])).toContain(OLD_BODY);
    expect(said(asked[0])).toContain(NEW_BODY);
    // The choice is B (the one with the night): in the words of the pair, never «the draft».
    expect(panel.querySelector("[data-director-choice]")).toHaveTextContent(t("compare.pair.director.choiceB"));
    expect(panel).toHaveTextContent(t("compare.pair.director.ofA"));
    expect(panel).not.toHaveTextContent(t("compare.director.ofDraft"));
    expect(changedPaths(before, store.toObject()).every((path) => path.startsWith("editorial/comparisons/"))).toBe(true);
    expect(candidate(store, "cand-old").status).toBe("proposed");
    // Following it is the author's click: it keeps B and sets A aside.
    fireEvent.click(within(panel).getByRole("button", { name: t("compare.pair.director.apply") }));
    await present(() => dialog()?.querySelector("[data-pair-outcome='keptOne']"));
    expect([candidate(store, "cand-old").status, candidate(store, "cand-new").status]).toEqual(["superseded", "proposed"]);
  });
});

describe("the chapters of a redo", () => {
  async function redone(store: MemoryBookStore) {
    const harness = open(store);
    await present(() => card("cand-new"));
    for (const id of ["cand-new", "two-new"]) fireEvent.click(within(card(id)!).getByRole("checkbox"));
    fireEvent.click(document.querySelector<HTMLButtonElement>("[data-bulk-action='redo']")!);
    fireEvent.click(await present(() => document.querySelector<HTMLButtonElement>("[data-bulk-summary='redo'] button:not([disabled])")));
    fireEvent.click(await present(() => document.querySelector<HTMLButtonElement>("[data-redo-start]")));
    return harness;
  }
  const chapterRows = () => [...document.querySelectorAll<HTMLElement>("[data-redo-chapter]")].map((row) => [row.getAttribute("data-redo-chapter"), row.getAttribute("data-redo-state")]);

  it("steps through the chapters whose new draft is ready, moves on to the next one that waits after each decision, and lists where each stands", async () => {
    const store = await twoChapters();
    const { again } = await redone(store);
    await present(() => document.querySelector("[data-redo-banner]"));
    expect(chapterRows()).toEqual([["1", "waiting"], ["2", "waiting"]]);
    // The loops end: the new drafts are in the book, and the panel reads it again.
    await addDraft(store, { id: "r1-draft", number: 1, at: T3, run: "run-r1", title: "Arrival, again", body: "Mira arrives, and the harbor waits." });
    await addDraft(store, { id: "r2-draft", number: 2, at: T3, run: "run-r2", title: "The key, again", body: "Mira finds the key in the bell." });
    again("2");
    await waitFor(() => expect(chapterRows()).toEqual([["1", "ready"], ["2", "ready"]]));
    fireEvent.click(document.querySelector<HTMLButtonElement>("[data-redo-compare-all]")!);
    await present(dialog);
    expect(dialog()!.querySelector("[data-pair-position]")).toHaveTextContent(t("compare.pair.step.position", { index: 1, total: 2 }));
    // A is the draft the loop was redone from, B the one it made.
    expect(pane("a").getAttribute("data-pair-ref")).toBe("candidate:cand-new");
    expect(pane("b").getAttribute("data-pair-ref")).toBe("candidate:r1-draft");
    const listed = [...dialog()!.querySelectorAll<HTMLElement>("[data-pair-chapter]")];
    expect(listed.map((row) => [row.getAttribute("data-pair-chapter"), row.querySelector("[data-pair-chapter-status]")!.textContent])).toEqual([["1", `: ${t("compare.pair.status.toDecide")}`], ["2", `: ${t("compare.pair.status.toDecide")}`]]);
    expect(listed[0].querySelector("button")).toHaveAttribute("aria-current", "step");
    expect(within(dialog()!).getByRole("button", { name: t("compare.pair.step.previous") })).toBeDisabled();
    // Deciding chapter 1 moves on to chapter 2, and says so.
    fireEvent.click(within(pane("b")).getByRole("button", { name: t("compare.pair.decide.keep") }));
    await waitFor(() => expect(dialog()!.querySelector("[data-pair-position]")).toHaveTextContent(t("compare.pair.step.position", { index: 2, total: 2 })));
    expect(dialog()!.querySelector("[data-pair-notice]")).toHaveTextContent(t("compare.pair.outcome.keptOne", { side: t("compare.pair.sides.b") }));
    expect(dialog()!.querySelector("[data-pair-notice]")).toHaveTextContent(t("compare.pair.step.moved", { from: `${t("compare.synopsis.chapter", { number: 1 })} · Arrival`, to: `${t("compare.synopsis.chapter", { number: 2 })} · The key` }));
    expect(pane("b").getAttribute("data-pair-ref")).toBe("candidate:r2-draft");
    // A (the draft the loop was redone from) is set aside, B (what it made) stays to be chosen; the older draft of the chapter is not part of this pair.
    expect([candidate(store, "cand-new").status, candidate(store, "r1-draft").status, candidate(store, "cand-old").status]).toEqual(["superseded", "proposed", "proposed"]);
    expect(dialog()!.querySelector("[data-pair-chapter='1'] [data-pair-chapter-status]")).toHaveTextContent(t("compare.pair.status.keptB"));
    // Going back shows what was decided; the stepper never loses it.
    fireEvent.click(within(dialog()!).getByRole("button", { name: t("compare.pair.step.previous") }));
    await waitFor(() => expect(pane("b").getAttribute("data-pair-ref")).toBe("candidate:r1-draft"));
    expect(dialog()!.querySelector("[data-pair-status]")).toHaveAttribute("data-pair-status", "keptB");
    fireEvent.click(within(dialog()!).getByRole("button", { name: t("compare.pair.step.next") }));
    await waitFor(() => expect(pane("b").getAttribute("data-pair-ref")).toBe("candidate:r2-draft"));
    // The last one to decide stays in place and says what happened.
    fireEvent.click(within(pane("a")).getByRole("button", { name: t("compare.pair.decide.use") }));
    await present(() => dialog()?.querySelector("[data-pair-outcome='usedAside']"));
    expect(dialog()!.querySelector("[data-pair-position]")).toHaveTextContent(t("compare.pair.step.position", { index: 2, total: 2 }));
    expect(parseMarkdown(store.files.get(outlineChapterPath(2))!).body).toBe(TWO_NEW);
    // The banner behind says what was decided, from the drafts.
    fireEvent.click(dialog()!.querySelector<HTMLButtonElement>("[data-pair-close]")!);
    await waitFor(() => expect(dialog()).toBeNull());
    await waitFor(() => expect(chapterRows()).toEqual([["1", "decided"], ["2", "decided"]]));
    expect(document.querySelector("[data-redo-chapter='1']")).toHaveTextContent(t("compare.redo.banner.decided", { status: t("compare.pair.status.keptB") }));
    expect(document.querySelector("[data-redo-chapter='2']")).toHaveTextContent(t("compare.redo.banner.decided", { status: t("compare.pair.status.usedA") }));
    expect(document.querySelector("[data-redo-compare-all]")).toBeNull();
  });
});

describe("in Italian, and for a keyboard and a screen reader", () => {
  it("speaks Italian from the button of the chapter to the decisions", async () => {
    await i18n.changeLanguage("it");
    const store = await book();
    const harness = open(store);
    expect(harness).toBeTruthy();
    const button = await present(() => document.querySelector<HTMLButtonElement>("[data-pair-open='1']"));
    expect(button).toHaveTextContent("Confronta le bozze di questo capitolo");
    fireEvent.click(button);
    await present(dialog);
    const root = dialog()!;
    expect(root).toHaveTextContent("Versione A");
    expect(root).toHaveTextContent(t("compare.pair.decide.keep"));
    expect(t("compare.pair.decide.keep")).toBe("Tieni questa");
    expect(within(pane("b")).getByRole("button", { name: "Usa questa subito" })).toBeInTheDocument();
    expect(within(root).getByRole("button", { name: "Nessuna delle due: tieni la voce attuale" })).toBeInTheDocument();
    expect(within(root).getByRole("button", { name: "Fai unire le due al Direttore" })).toBeInTheDocument();
    expect(root.textContent).not.toMatch(/compare\.pair\./);
  });

  it("has what a screen reader and a keyboard need: a labelled dialog, named fields and buttons, no dangling reference, no skipped heading; Escape closes it", async () => {
    const store = await twoChapters();
    open(store);
    fireEvent.click(await present(() => document.querySelector<HTMLButtonElement>("[data-pair-open='1']")));
    await present(dialog);
    fireEvent.click(action("diff"));
    await present(() => dialog()!.querySelector("[data-pair-diff]"));
    fireEvent.click(action("merge"));
    await present(() => dialog()!.querySelector("[data-version-form='merge']"));
    expect(accessibilityProblems(dialog()!)).toEqual([]);
    // Under a finger: the window's own buttons are 44 px high, as the panel's.
    for (const control of dialog()!.querySelectorAll<HTMLElement>("[data-pair-action], [data-pair-step], [data-pair-close], [data-pair-select], [data-pair-chapter] button")) expect(control.getAttribute("class") ?? "").toMatch(/min-h-1[01]/);
    fireEvent.keyDown(dialog()!, { key: "Escape" });
    await waitFor(() => expect(dialog()).toBeNull());
  });
});
