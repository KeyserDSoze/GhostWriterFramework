import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BIBLE_DECISIONS_FILE,
  askReadersAboutVersions,
  mergeVersions,
  serializeInstructions,
  versionMergePath,
  OUTLINE_BOOK_FILE,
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
} from "narrarium-engine";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "narrarium-engine/testing";

// The universal comparison in the Synopsis (mandate 2 §8, B28, A23, A27, A63, B31): the shared action bar on each draft — «Merge with a prompt» runs the
// engine's protocol (the Director instructs, the Ghostwriter writes C, the Director validates: three calls through their tasks of the router) and C appears
// as a new draft of the chapter next to the entry (A) and the draft (B), with where it comes from; nothing changes in the Synopsis until the author uses
// C. «Regenerate with a prompt» makes a new draft and keeps the previous one (replaced); «Ask the readers» judges the two blind and keeps the judgement in
// the book. A merged draft whose parent changed since is used only after it is compared again. The engine's client is the engine's fake provider.

const mocks = vi.hoisted(() => ({ ai: null as unknown as AiPort & { calls: AiRequest[] } }));
vi.mock("@/autopilot/browserAi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserAi")>()),
  createBrowserAi: () => mocks.ai,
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
import { compatible } from "./helpers/aiFixtures";
import { resetStores, routeOf } from "./helpers/copilotHarness";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const NOW = new Date("2026-12-01T09:00:00.000Z");
const ENTRY_BODY = "Mira reaches the harbour at dawn and finds the boats gone.";
const B_BODY = "Mira reaches the harbour at night: the lamp is out and the tide is wrong.";
const C_BODY = "Mira reaches the harbour at night and finds the boats gone; the tide is wrong.";
const PROMPT = "Keep the night of B and the missing boats of A.";

function files(): Record<string, string> {
  return {
    ...seedBookFiles(),
    [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: "A harbour town built on glass hides a lie.", origin: "author" }),
    [outlineChapterPath(1)]: serializeOutlineChapter({ number: 1, title: "The Harbour", body: ENTRY_BODY, origin: "author", frontmatter: { uid: "ch-harbour0001" }, design: { goal: "Reach the harbour." } }),
    [outlineChapterPath(2)]: serializeOutlineChapter({ number: 2, title: "The Key", body: "Mira finds the key.", origin: "author" }),
    [BIBLE_DECISIONS_FILE]: "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions: []\n---\n",
  };
}

async function bookWithDraft(): Promise<MemoryBookStore> {
  const store = new MemoryBookStore(files());
  const file = (await store.read(outlineChapterPath(1)))!;
  const { entry } = await readOutlineChapter(file.path, 1, file.content, file.hash);
  const change = writeSynopsisCandidate({ id: "cand-bbbbbbbbbbbb", target: { kind: "entry", number: 1 }, op: "update", active: { hash: entry.hash!, contentDigest: entry.contentDigest }, origin: "editorial", run: "run-7", round: 2, now: NOW, title: "The Harbour at Night", body: B_BODY, note: "Night raises the stakes." });
  store.write(change.path, change.content!);
  return store;
}

function answers(extra: Record<string, (request: AiRequest) => unknown> = {}) {
  return createFakeAutopilotAi({
    answer: (request) => {
      const own = extra[request.json?.name ?? ""];
      if (own) return own(request);
      switch (request.json?.name) {
        case "merge_director_instructions":
          return { verdict: "merge", summary: "The night of B, the boats of A.", keep_from_a: ["the boats are gone"], keep_from_b: ["the night"], instructions: ["Set it at night.", "Keep the boats gone."], constraints: ["A plan, not prose."], conflicts: [], rationale: "Both raise the stakes." };
        case "merge_version":
          return { rationale: "As instructed.", version: { title: "The Harbour at Night", text: C_BODY, design: { goal: "Reach the harbour unseen.", events: ["Mira arrives at night."], ending: "She hides." } } };
        case "merge_validation":
          return { valid: true, problems: [], repair: [], fix_parts: [], rationale: "It follows the instructions." };
        case "regenerated_version":
          return { rationale: "Darker.", version: { title: "The Black Harbour", text: "Mira reaches the black harbour and hears no bell.", design: { goal: "Reach it unseen.", events: ["She arrives."], ending: "Silence." } } };
        case "version_reader_judgement": {
          const first = /VERSION 1:\n([\s\S]*?)\n\nVERSION 2:/.exec(request.user)?.[1] ?? "";
          const night = first.includes("at night") ? "1" : "2";
          return { preferred: night, scores: [{ criterion: "interest", version_1: night === "1" ? 9 : 5, version_2: night === "2" ? 9 : 5 }], reasons: "The night pulls me in.", evidence: [] };
        }
        default:
          return undefined;
      }
    },
  });
}

function open(store: MemoryBookStore) {
  const onChanged = vi.fn();
  render(<MemoryRouter><SynopsisDraftsCompare book={BOOK} branch="main" source={storeOutlineSource(store)} refreshKey="1" language="en" onChanged={onChanged} /></MemoryRouter>);
  return { onChanged };
}

const present = <T extends Element>(find: () => T | null | undefined, timeout = 10_000) => waitFor(() => {
  const element = find();
  if (!element) throw new Error("the element is not there yet");
  return element;
}, { timeout });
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
const showDraftCard = async (id: string) => present(() => revealDraftCard(id));
const cards = () => [...document.querySelectorAll<HTMLElement>("[data-drafts-group='1'] [data-draft-candidate]")];
const candidateIds = (store: MemoryBookStore) => [...store.files.keys()].filter((path) => path.startsWith("editorial/candidates/synopsis/")).map((path) => /([^/]+)\.md$/.exec(path)![1]);

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.ai = answers();
});
afterEach(() => cleanup());

describe("«Merge with a prompt» in the Synopsis (B28, A27)", () => {
  it("runs Director → Ghostwriter → Director and shows C as a new draft next to A and B, with where it comes from; nothing applied until the author uses it", async () => {
    const store = await bookWithDraft();
    const entryBefore = store.files.get(outlineChapterPath(1))!;
    const draftBefore = store.files.get(synopsisCandidatePath("cand-bbbbbbbbbbbb"))!;
    open(store);
    const b = await present(() => card("cand-bbbbbbbbbbbb"));
    // The shared bar: one toolbar with the six actions and the card's own controls.
    const bar = within(b).getByRole("toolbar");
    for (const action of ["keep", "use", "director", "readers", "regenerate", "merge", "combine", "diff", "history"]) expect(bar.querySelector(`[data-draft-action='${action}']`)).not.toBeNull();
    fireEvent.click(within(bar).getByRole("button", { name: t("versionActions.actions.merge") }));
    const form = await present(() => b.querySelector<HTMLElement>("[data-version-form='merge']"));
    fireEvent.change(within(form).getByLabelText(t("versionActions.merge.promptLabel")), { target: { value: PROMPT } });
    fireEvent.click(within(form).getByRole("button", { name: t("versionActions.merge.submit") }));
    await present(() => card("cand-bbbbbbbbbbbb")?.querySelector("[data-draft-outcome='merged']"));
    expect(card("cand-bbbbbbbbbbbb")!.querySelector("[data-draft-outcome='merged']")).toHaveTextContent(t("versionActions.outcome.merged"));
    // Three real calls, each through its agent's task; the Director read both versions and the prompt.
    expect(mocks.ai.calls.map((call) => [call.capability, call.json?.name])).toEqual([["director", "merge_director_instructions"], ["merge", "merge_version"], ["director", "merge_validation"]]);
    expect(mocks.ai.calls[0].user).toContain(ENTRY_BODY);
    expect(mocks.ai.calls[0].user).toContain(B_BODY);
    expect(mocks.ai.calls[0].user).toContain(PROMPT);
    // C is a new draft of the chapter, next to the entry and to B; A and B are as they were.
    const cId = candidateIds(store).find((id) => id !== "cand-bbbbbbbbbbbb")!;
    const c = await present(() => card(cId));
    const select = document.querySelector<HTMLSelectElement>("[data-draft-select='1']");
    if (select && select.value !== cId) fireEvent.change(select, { target: { value: cId } });
    expect(cards().length).toBe(2);
    expect(c).toHaveAttribute("data-draft-shown", "merge_proposed");
    const [left, right] = [...c.querySelector<HTMLElement>("[data-draft-columns]")!.children] as HTMLElement[];
    expect(left).toHaveTextContent(ENTRY_BODY);
    expect(right).toHaveTextContent(C_BODY);
    const provenance = c.querySelector<HTMLElement>("[data-version-provenance='merge']")!;
    expect(provenance.querySelector("[data-provenance-prompt]")).toHaveTextContent(PROMPT);
    expect(provenance.querySelector("[data-provenance-parents]")).toHaveTextContent("cand-bbbbbbbbbbbb");
    expect(provenance.querySelector("[data-provenance-validation='valid']")).not.toBeNull();
    expect(provenance).toHaveTextContent("Set it at night.");
    expect(store.files.get(outlineChapterPath(1))).toBe(entryBefore);
    expect(store.files.get(synopsisCandidatePath("cand-bbbbbbbbbbbb"))).toBe(draftBefore);
    expect(readVersionProvenance(readSynopsisCandidate(store.files.get(synopsisCandidatePath(cId))).value!.extra!.version_op)!.parents.map((parent) => parent.ref)).toEqual([{ kind: "current" }, { kind: "candidate", id: "cand-bbbbbbbbbbbb" }]);
    // Using C is the author's click, with no AI call: the entry takes C.
    fireEvent.click(within(c).getByRole("button", { name: t("compare.actions.use") }));
    await waitFor(() => expect(readSynopsisCandidate(store.files.get(synopsisCandidatePath(cId))).value!.status).toBe("applied"));
    expect(parseMarkdown(store.files.get(outlineChapterPath(1))!).body).toBe(C_BODY);
    expect(mocks.ai.calls).toHaveLength(3);
  });

  it("«Keep current» asks no AI (A23); «Regenerate with a prompt» makes a new draft and keeps the previous one, replaced", async () => {
    const store = await bookWithDraft();
    open(store);
    const b = await present(() => card("cand-bbbbbbbbbbbb"));
    fireEvent.click(within(b).getByRole("button", { name: t("versionActions.actions.regenerate") }));
    const form = await present(() => b.querySelector<HTMLElement>("[data-version-form='regenerate']"));
    fireEvent.change(within(form).getByLabelText(t("versionActions.regenerate.label")), { target: { value: "Darker." } });
    fireEvent.click(within(form).getByRole("button", { name: t("versionActions.regenerate.submit") }));
    await present(() => card("cand-bbbbbbbbbbbb")?.querySelector("[data-draft-outcome='regenerated']"));
    expect(mocks.ai.calls.map((call) => [call.capability, call.json?.name])).toEqual([["brainstormer", "regenerated_version"]]);
    expect(readSynopsisCandidate(store.files.get(synopsisCandidatePath("cand-bbbbbbbbbbbb"))).value!.status).toBe("superseded");
    const fresh = candidateIds(store).find((id) => id !== "cand-bbbbbbbbbbbb")!;
    const next = await showDraftCard(fresh);
    expect(next).toHaveAttribute("data-draft-shown", "draft_ready");
    expect(next.querySelector("[data-version-provenance='regenerate']")).toHaveTextContent("Darker.");
    expect(readSynopsisCandidate(store.files.get(synopsisCandidatePath("cand-bbbbbbbbbbbb"))).value!.body).toBe(B_BODY);
    const calls = mocks.ai.calls.length;
    fireEvent.click(within(next).getByRole("button", { name: t("compare.actions.keep") }));
    await waitFor(() => expect(card(fresh)).toHaveAttribute("data-draft-state", "kept_current"));
    expect(mocks.ai.calls).toHaveLength(calls);
  });
});

describe("«Ask the readers» in the Synopsis (A63)", () => {
  it("asks each reader blind, shows the scores of A and B side by side, changes nothing but the kept comparison, and shows it again after a reload", async () => {
    const store = await bookWithDraft();
    const before = store.toObject();
    open(store);
    const b = await present(() => card("cand-bbbbbbbbbbbb"));
    fireEvent.click(within(b).getByRole("button", { name: t("versionActions.actions.readers") }));
    const panel = await present(() => card("cand-bbbbbbbbbbbb")?.querySelector<HTMLElement>("[data-version-readers]"));
    expect(mocks.ai.calls).toHaveLength(3);
    for (const call of mocks.ai.calls) {
      expect(call.capability).toBe("reader-evaluation");
      expect(call.user).not.toMatch(/current version|proposal|draft|editorial|run-7/i);
    }
    expect(panel.querySelector("[data-readers-criterion='interest']")).toHaveTextContent(/9/);
    expect(panel.querySelector("[data-readers-best='b']")).toHaveTextContent(t("versionActions.readers.best", { version: "B" }));
    const changed = Object.keys(store.toObject()).filter((path) => before[path] !== store.toObject()[path]);
    expect(changed.length).toBe(1);
    expect(changed[0]).toMatch(/^editorial\/comparisons\/cmp-[0-9a-z]+\.json$/);
    cleanup();
    open(store);
    await present(() => card("cand-bbbbbbbbbbbb")?.querySelector("[data-version-readers]"));
  });
});

describe("a merged draft whose inputs changed (B31)", () => {
  it("is used only after it is compared again; comparing again records the inputs as they are now", async () => {
    const store = await bookWithDraft();
    open(store);
    const b = await present(() => card("cand-bbbbbbbbbbbb"));
    fireEvent.click(within(b).getByRole("button", { name: t("versionActions.actions.merge") }));
    const form = await present(() => b.querySelector<HTMLElement>("[data-version-form='merge']"));
    fireEvent.click(within(form).getByLabelText(t("versionActions.merge.creative")));
    fireEvent.click(within(form).getByRole("button", { name: t("versionActions.merge.submit") }));
    await present(() => card("cand-bbbbbbbbbbbb")?.querySelector("[data-draft-outcome='merged']"));
    const cId = candidateIds(store).find((id) => id !== "cand-bbbbbbbbbbbb")!;
    // B changes after the merge (the author edits the draft's file).
    const bPath = synopsisCandidatePath("cand-bbbbbbbbbbbb");
    store.write(bPath, store.files.get(bPath)!.replace(B_BODY, `${B_BODY} A storm.`));
    cleanup();
    open(store);
    const c = await present(() => card(cId));
    await waitFor(() => expect(c.querySelector("[data-draft-reason='inputs']")).not.toBeNull());
    expect(c.querySelector("[data-provenance-changed]")).toHaveTextContent(t("versionActions.provenance.inputs.b"));
    expect(within(c).getByRole("button", { name: t("compare.actions.use") })).toBeDisabled();
    fireEvent.click(within(c).getByRole("button", { name: t("compare.actions.again") }));
    await waitFor(() => expect(readSynopsisCandidate(store.files.get(synopsisCandidatePath(cId))).value!.status).toBe("superseded"));
    const again = candidateIds(store).find((id) => id !== "cand-bbbbbbbbbbbb" && id !== cId)!;
    const fresh = await showDraftCard(again);
    expect(fresh).toHaveAttribute("data-draft-shown", "merge_proposed");
    await waitFor(() => expect(within(fresh).getByRole("button", { name: t("compare.actions.use") })).toBeEnabled());
    const provenance = readVersionProvenance(readSynopsisCandidate(store.files.get(synopsisCandidatePath(again))).value!.extra!.version_op)!;
    expect(provenance.details?.reexamined_at).toBeTruthy();
  });
});

describe("in Italian", () => {
  it("names the actions of the bar in Italian", async () => {
    await i18n.changeLanguage("it");
    const store = await bookWithDraft();
    open(store);
    const b = await present(() => card("cand-bbbbbbbbbbbb"));
    for (const action of ["readers", "regenerate", "merge"]) expect(within(b).getByRole("button", { name: t(`versionActions.actions.${action}`) })).toBeInTheDocument();
    expect(t("versionActions.actions.merge")).toBe("Unisci con un prompt");
  });
});

describe("«Continue» an operation that stopped (wave 3)", () => {
  const ports = (store: MemoryBookStore, ai: AiPort, extra: Record<string, unknown> = {}) => ({ store, ai: (request: AiRequest) => ai.complete(request), now: () => NOW, language: "en", ...extra });

  it("a merge that stopped is listed on its draft with «Continue», which goes on from its next step: the Director's instructions are not asked again", async () => {
    const store = await bookWithDraft();
    // A merge stopped after the Director's instructions (the provider failed on the Ghostwriter's call).
    const failing = createFakeAutopilotAi({ failOn: { call: 2, error: new Error("The provider is down.") }, answer: (request) => (request.json?.name === "merge_director_instructions" ? { verdict: "merge", summary: "Night and boats.", keep_from_a: ["the boats"], keep_from_b: ["the night"], instructions: ["Set it at night."], constraints: [], conflicts: [], rationale: "Both." } : undefined) });
    const half = await mergeVersions(ports(store, failing), { unit: { level: "design", target: "entry", number: 1 }, a: { kind: "current" }, b: { kind: "candidate", id: "cand-bbbbbbbbbbbb" }, prompt: PROMPT });
    expect(half.status).toBe("failed");
    open(store);
    const b = await present(() => card("cand-bbbbbbbbbbbb"));
    const pending = await present(() => b.querySelector<HTMLElement>(`[data-version-pending='${half.id}']`));
    expect(pending).toHaveTextContent(PROMPT);
    expect(pending).toHaveTextContent("The provider is down.");
    fireEvent.click(within(pending).getByRole("button", { name: t("versionActions.pending.continue") }));
    await present(() => card("cand-bbbbbbbbbbbb")?.querySelector("[data-draft-outcome='merged']"));
    expect(mocks.ai.calls.map((call) => call.json?.name)).toEqual(["merge_version", "merge_validation"]);
    await waitFor(() => expect(card("cand-bbbbbbbbbbbb")!.querySelector(`[data-version-pending='${half.id}']`)).toBeNull());
  });

  it("a reading by the readers that stopped goes on with the readers who have not judged: a judgement kept is never asked again", async () => {
    const store = await bookWithDraft();
    const controller = new AbortController();
    const stopped = await askReadersAboutVersions(ports(store, answers() as AiPort, { signal: controller.signal, onReader: (event: { status: string }) => { if (event.status === "done") controller.abort(); } }), { unit: { level: "design", target: "entry", number: 1 }, a: { kind: "current" }, b: { kind: "candidate", id: "cand-bbbbbbbbbbbb" } });
    expect(stopped.status).toBe("running");
    open(store);
    const b = await present(() => card("cand-bbbbbbbbbbbb"));
    const pending = await present(() => b.querySelector<HTMLElement>(`[data-version-pending='${stopped.id}']`));
    fireEvent.click(within(pending).getByRole("button", { name: t("versionActions.pending.continue") }));
    await present(() => card("cand-bbbbbbbbbbbb")?.querySelector("[data-draft-outcome='readers']"));
    expect(mocks.ai.calls).toHaveLength(2);
    for (const call of mocks.ai.calls) expect(call.label).not.toMatch(new RegExp(`${stopped.judgements[0].reader}$`));
    const panel = await present(() => card("cand-bbbbbbbbbbbb")?.querySelector<HTMLElement>(`[data-version-readers='${stopped.id}']`));
    expect(panel.querySelectorAll("[data-readers-judgement]")).toHaveLength(3);
  });

  it("an operation saved moments ago may still be running elsewhere: «Continue» is off, and says why", async () => {
    const store = await bookWithDraft();
    const failing = createFakeAutopilotAi({ failOn: { call: 2, error: new Error("The provider is down.") }, answer: (request) => (request.json?.name === "merge_director_instructions" ? { verdict: "merge", summary: "Both.", keep_from_a: [], keep_from_b: [], instructions: ["Both."], constraints: [], conflicts: [], rationale: "Both." } : undefined) });
    const half = await mergeVersions(ports(store, failing), { unit: { level: "design", target: "entry", number: 1 }, a: { kind: "current" }, b: { kind: "candidate", id: "cand-bbbbbbbbbbbb" }, prompt: PROMPT });
    // As a tab that is still working leaves it: the next step, no error, saved just now.
    const record = JSON.parse(store.files.get(versionMergePath(half.id))!);
    store.write(versionMergePath(half.id), `${JSON.stringify({ ...record, status: "materializing", error: undefined, updated_at: new Date().toISOString() }, null, 2)}\n`);
    open(store);
    const b = await present(() => card("cand-bbbbbbbbbbbb"));
    const pending = await present(() => b.querySelector<HTMLElement>(`[data-version-pending='${half.id}']`));
    expect(within(pending).getByRole("button", { name: t("versionActions.pending.continue") })).toBeDisabled();
    expect(pending).toHaveTextContent(t("versionActions.pending.busy"));
    expect(mocks.ai.calls).toHaveLength(0);
  });
});

describe("«Let the Director choose» from the bar reads the author's instructions (B32)", () => {
  afterEach(() => {
    useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
    setAiOperationAccountScope(null);
  });

  it("sends the instructions of the entry with A and B, through the app's router, to the Director's task", async () => {
    resetStores();
    setAiOperationAccountScope(localWorkspaceScope());
    const store = await bookWithDraft();
    store.write("editorial/instructions.md", serializeInstructions({ instructions: [{ id: "in-001", scope: "synopsis", text: "Every entry ends on a question. SYNOPSIS-RULE", status: "active", by: "author", created: NOW.toISOString(), updated: NOW.toISOString(), rev: 1, history: [] }], notes: "" } as never));
    useSettingsStore.setState({ settings: routeOf("director", [compatible("director")]) });
    open(store);
    const b = await present(() => card("cand-bbbbbbbbbbbb"));
    fireEvent.click(within(within(b).getByRole("toolbar")).getByRole("button", { name: t("compare.actions.director") }));
    await present(() => card("cand-bbbbbbbbbbbb")?.querySelector("[data-director-panel='ready']"));
    const asked = mocks.ai.calls.filter((call) => call.json?.name === "director_version_choice");
    expect(asked).toHaveLength(1);
    const sent = JSON.stringify(asked[0]);
    expect(sent).toContain("SYNOPSIS-RULE");
    expect(sent).toContain(ENTRY_BODY);
    expect(sent).toContain(B_BODY);
  });
});
