import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  IDEAS_JOURNAL_FILE,
  brainstormCandidatePath,
  createEditorialRun,
  driveEditorialRun,
  ideaStatusOf,
  mergeVersions,
  parseIdeasJournal,
  parseMarkdown,
  readBrainstormCandidate,
  readVersionComparison,
  readVersionProvenance,
  serializeInstructions,
  type AiPort,
  type AiRequest,
  type EditorialRunState,
} from "narrarium-engine";
import { createFakeAutopilotAi } from "narrarium-engine/testing";

// B28 in the web app: the alternatives of a Brainstorming run are compared where the run is shown (its detail in the Studio), with the universal
// comparison's bar — two versions side by side, the readers (blind), the Director (a real call that reads the author's instructions), «Regenerate with a
// prompt» and «Merge with a prompt» (C saved as a proposal of the run's own, with its parents) — and adopted as the level allows: the proposals of the
// alternative become accepted ideas of the book's memory, nothing of the Synopsis or the prose changes; a proposal made here can be set aside, and stays.
// An operation that stopped half-way is listed with «Continue», which never asks again what it saved. The engine's client is the engine's fake provider
// (the Director's call reaches it through the app's router); the book is a real working copy on this device.

const mocks = vi.hoisted(() => ({ ai: null as unknown as AiPort & { calls: AiRequest[] } }));
vi.mock("@/autopilot/browserAi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserAi")>()),
  createBrowserAi: () => mocks.ai,
}));

import i18n from "@/i18n";
import "@/i18n/versionActions";
import { EditorialRunView } from "@/components/editorial/EditorialRunView";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { setAiOperationAccountScope } from "@/assistant/accountScopedOperation";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";
import { compatible } from "./helpers/aiFixtures";
import { resetStores, routeOf } from "./helpers/copilotHarness";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const NOW = new Date("2026-12-01T09:00:00.000Z");
const DECISIONS = "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions: []\n---\n";
const ONE = { title: "The keeper's lie", summary: "The keeper lies about the boats.", proposals: [{ target: "chapter 3", change: "The keeper says the boats sank.", why: "A lie to uncover." }] };
const TWO = { title: "The tide speaks", summary: "The tide tells what happened.", proposals: [{ target: "chapter 4", change: "The tide brings back an oar.", why: "A clue." }] };
const PROMPT = "Keep the lie of A and the oar of B.";

const versionAnswer = (round: number) => ({ unchanged: false, rationale: `Round ${round}.`, version: round === 1 ? ONE : TWO });

function answer(request: AiRequest): unknown {
  switch (request.json?.name) {
    case "merge_director_instructions":
      return { verdict: "merge", summary: "The lie and the oar.", keep_from_a: ["the lie"], keep_from_b: ["the oar"], instructions: ["Let the oar prove the lie."], constraints: [], conflicts: [], rationale: "Both." };
    case "merge_version":
      return { rationale: "As instructed.", version: { title: "The oar and the lie", summary: "The oar the tide brings back proves the keeper lied.", proposals: [{ target: "chapter 4", change: "The oar proves the keeper's lie.", why: "Both ideas at once." }] } };
    case "merge_validation":
      return { valid: true, problems: [], repair: [], fix_parts: [], rationale: "It keeps both." };
    case "regenerated_version":
      return { rationale: "Darker.", version: { title: "The drowned tide", summary: "The tide brings back a body.", proposals: [{ target: "chapter 4", change: "A body comes back with the tide.", why: "Dread." }] } };
    case "director_version_choice":
      return { choice: "B", rationale: "B gives the story more to find.", strengths: { A: [], B: ["a clue"] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: true };
    case "version_reader_judgement":
      return { preferred: "1", scores: [{ criterion: "interest", version_1: 8, version_2: 6 }], reasons: "The first pulls me in.", evidence: [] };
    default:
      return undefined;
  }
}
const answers = (options: Parameters<typeof createFakeAutopilotAi>[0] = {}) => createFakeAutopilotAi({ ...options, answer });

let local: LocalFirstBook;
const store = () => createBrowserBookStore(local.book, local.branch);

/** A Brainstorming run of two rounds, each with its own alternative, made by the engine on the book's working copy. */
async function brainstormRun(files: Array<{ path: string; content: string }> = []): Promise<EditorialRunState> {
  local = await createLocalOnlyBook("The Glass Harbor", [{ path: "bible/decisions.md", content: DECISIONS }, ...files]);
  const created = await createEditorialRun({ store: store(), now: () => NOW }, { preset: "brainstorm", mode: "create", scope: { kind: "book", ref: "book:self", label: "The book" }, rounds: { count: 2, mode: "exact" }, participants: { provocateurs: [], guardians: [], readers: [], auditors: [] } }, { createdBy: "author" });
  let round = 0;
  const ai = createFakeAutopilotAi({ reviewVerdict: () => "revise", answer: (request) => (request.json?.name === "editorial_version" ? versionAnswer((round += 1)) : undefined) });
  return driveEditorialRun({ store: store(), ai: (request) => ai.complete(request), now: () => NOW }, created.state.config.runId);
}

function open(state: EditorialRunState) {
  render(<MemoryRouter><EditorialRunView book={local.book} branch={local.branch} state={state} /></MemoryRouter>);
}

const present = <T extends Element>(find: () => T | null | undefined, timeout = 10_000) => waitFor(() => {
  const element = find();
  if (!element) throw new Error("the element is not there yet");
  return element;
}, { timeout });
const panel = () => present(() => document.querySelector<HTMLElement>("[data-brainstorm-compare]"));
const pick = (side: "a" | "b") => document.querySelector<HTMLSelectElement>(`[data-brainstorm-pick='${side}']`)!;
const column = (side: "a" | "b") => document.querySelector<HTMLElement>(`[data-version='${side}']`)!;
const bar = (root: HTMLElement) => within(root).getByRole("toolbar");
const outcome = () => document.querySelector<HTMLElement>("[data-brainstorm-outcome]");
const brainstormFiles = async () => (await store().list()).map((entry) => entry.path).filter((path) => path.startsWith("editorial/candidates/brainstorm/"));

beforeEach(async () => {
  resetStores();
  await resetLocalWorkspace();
  await i18n.changeLanguage("en");
  mocks.ai = answers();
  setAiOperationAccountScope(localWorkspaceScope());
});
afterEach(() => {
  cleanup();
  setAiOperationAccountScope(null);
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
});

describe("the alternatives of a Brainstorming run in the Studio (B28)", () => {
  it("merges two alternatives with a prompt: Director, Ghostwriter, Director; C is a proposal of the run's own, next to A, with its parents; the run is untouched", async () => {
    const state = await brainstormRun();
    const runId = state.config.runId;
    const runBefore = Object.fromEntries((await store().readMany!((await store().list()).map((entry) => entry.path).filter((path) => path.startsWith(`editorial/runs/${runId}/`)))).map((file) => [file.path, file.content]));
    open(state);
    const root = await panel();
    // Two versions side by side: round 1 on the left (A), the last one on the right (B).
    await waitFor(() => expect(pick("a").value).toBe(`run:${runId}/cand-r1`));
    expect(pick("b").value).toBe(`run:${runId}/cand-r2`);
    expect(column("a")).toHaveTextContent(ONE.proposals[0].change);
    expect(column("b")).toHaveTextContent(TWO.proposals[0].change);

    fireEvent.click(within(bar(root)).getByRole("button", { name: t("versionActions.actions.merge") }));
    const form = await present(() => root.querySelector<HTMLElement>("[data-version-form='merge']"));
    fireEvent.change(within(form).getByRole("textbox", { name: t("versionActions.merge.promptLabel") }), { target: { value: PROMPT } });
    fireEvent.click(within(form).getByRole("button", { name: t("versionActions.merge.submit") }));
    await waitFor(() => expect(outcome()).toHaveTextContent(t("versionActions.outcome.merged")), { timeout: 10_000 });
    expect(mocks.ai.calls.map((call) => [call.capability, call.json?.name])).toEqual([["director", "merge_director_instructions"], ["merge", "merge_version"], ["director", "merge_validation"]]);
    expect(mocks.ai.calls[0].user).toContain(ONE.proposals[0].change);
    expect(mocks.ai.calls[0].user).toContain(TWO.proposals[0].change);
    expect(mocks.ai.calls[0].user).toContain(PROMPT);

    // C is the new B, next to A; it says where it comes from.
    const [cPath] = await brainstormFiles();
    const cId = /([^/]+)\.md$/.exec(cPath)![1];
    await waitFor(() => expect(pick("b").value).toBe(`candidate:${cId}`));
    expect(pick("a").value).toBe(`run:${runId}/cand-r1`);
    expect(column("b")).toHaveTextContent("The oar proves the keeper's lie.");
    const provenance = await present(() => root.querySelector<HTMLElement>("[data-version-provenance='merge']"));
    expect(provenance.querySelector("[data-provenance-prompt]")).toHaveTextContent(PROMPT);
    const c = readBrainstormCandidate((await store().read(cPath))!.content, cPath)!;
    expect(c.origin).toBe("merge");
    expect(c.parents).toEqual([`${runId}/cand-r1`, `${runId}/cand-r2`]);
    expect(readVersionProvenance(parseMarkdown((await store().read(cPath))!.content).frontmatter.version_op)!.prompt).toBe(PROMPT);
    for (const [path, content] of Object.entries(runBefore)) expect((await store().read(path))?.content).toBe(content);
  });

  it("asks the readers blind, makes B again with a prompt, adopts it into the memory and sets aside a proposal made here; a version of the run is never set aside", async () => {
    const state = await brainstormRun();
    const runId = state.config.runId;
    open(state);
    const root = await panel();
    await waitFor(() => expect(pick("b").value).toBe(`run:${runId}/cand-r2`));

    // The readers: one call each, blind (nothing says which version is which, nor where it comes from); their opinions stay with the run.
    fireEvent.click(within(bar(root)).getByRole("button", { name: t("versionActions.actions.readers") }));
    await waitFor(() => expect(outcome()).toHaveTextContent(t("versionActions.outcome.readers")), { timeout: 10_000 });
    const readerCalls = mocks.ai.calls.filter((call) => call.capability === "reader-evaluation");
    expect(readerCalls.length).toBe(3);
    for (const call of readerCalls) expect(call.user).not.toMatch(/cand-r|run-|editorial/);
    expect(root.querySelector("[data-version-readers]")).not.toBeNull();

    // A version of the run stays in the run: «Set B aside» is off, and says why.
    const setAside = within(bar(root)).getByRole("button", { name: t("versionActions.brainstorm.setAside") });
    expect(setAside).toBeDisabled();
    expect(root).toHaveTextContent(t("versionActions.brainstorm.reason.runStays"));

    // Made again with a prompt: the Brainstormer, once; the new proposal becomes B.
    fireEvent.click(within(bar(root)).getByRole("button", { name: t("versionActions.actions.regenerate") }));
    const form = await present(() => root.querySelector<HTMLElement>("[data-version-form='regenerate']"));
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "Darker." } });
    fireEvent.click(within(form).getByRole("button", { name: t("versionActions.regenerate.submit") }));
    await waitFor(() => expect(outcome()).toHaveTextContent(t("versionActions.outcome.regenerated")), { timeout: 10_000 });
    expect(mocks.ai.calls[mocks.ai.calls.length - 1].capability).toBe("brainstormer");
    const [regenPath] = await brainstormFiles();
    const regenId = /([^/]+)\.md$/.exec(regenPath)![1];
    await waitFor(() => expect(pick("b").value).toBe(`candidate:${regenId}`));
    expect(column("b")).toHaveTextContent("A body comes back with the tide.");

    // Adopted: its proposals are accepted ideas of the memory, by the author; nothing else of the book changes; adopting it again is off.
    const calls = mocks.ai.calls.length;
    fireEvent.click(within(bar(root)).getByRole("button", { name: t("versionActions.brainstorm.adopt") }));
    await waitFor(() => expect(outcome()).toHaveTextContent(t("versionActions.brainstorm.outcome.adopted", { count: 1 })), { timeout: 10_000 });
    const journal = parseIdeasJournal((await store().read(IDEAS_JOURNAL_FILE))!.content);
    const entry = journal.entries.find((item) => item.id.startsWith(`adopt:${runId}:`))!;
    expect(entry.ideas.map((idea) => [idea.idea, ideaStatusOf(idea)])).toEqual([["A body comes back with the tide.", "accepted"]]);
    expect(readBrainstormCandidate((await store().read(regenPath))!.content, regenPath)!.status).toBe("adopted");
    await waitFor(() => expect(within(bar(root)).getByRole("button", { name: t("versionActions.brainstorm.adopt") })).toBeDisabled());
    expect(mocks.ai.calls.length).toBe(calls);

    // Set aside: it stays, readable, and says so.
    fireEvent.click(within(bar(root)).getByRole("button", { name: t("versionActions.brainstorm.setAside") }));
    await waitFor(() => expect(outcome()).toHaveTextContent(t("versionActions.brainstorm.outcome.setAside")), { timeout: 10_000 });
    expect(readBrainstormCandidate((await store().read(regenPath))!.content, regenPath)!.status).toBe("discarded");
    expect(column("b")).toHaveTextContent("A body comes back with the tide.");
  });

  it("«Let the Director choose» reads the author's instructions with both alternatives; the choice is kept, and adopting it is the author's click", async () => {
    const instructions = serializeInstructions({ instructions: [{ id: "in-001", scope: "synopsis", text: "Every idea keeps the harbour at its centre. SYNOPSIS-RULE", status: "active", by: "author", created: NOW.toISOString(), updated: NOW.toISOString(), rev: 1, history: [] }], notes: "" } as never);
    const state = await brainstormRun([{ path: "editorial/instructions.md", content: instructions }]);
    const runId = state.config.runId;
    useSettingsStore.setState({ settings: routeOf("director", [compatible("director")]) });
    open(state);
    const root = await panel();
    await waitFor(() => expect(pick("b").value).toBe(`run:${runId}/cand-r2`));
    fireEvent.click(within(bar(root)).getByRole("button", { name: t("versionActions.actions.director") }));
    const choice = await present(() => root.querySelector<HTMLElement>("[data-brainstorm-director='ready']"));
    // One real call of the Director's task, through the app's router: the instructions of the unit, and both alternatives.
    const asked = mocks.ai.calls.filter((call) => call.json?.name === "director_version_choice");
    expect(asked).toHaveLength(1);
    const sent = JSON.stringify(asked[0]);
    for (const text of ["SYNOPSIS-RULE", ONE.proposals[0].change, TWO.proposals[0].change]) expect(sent).toContain(text);
    // Kept with the run, whatever the author does; nothing adopted yet.
    const [path] = (await store().list()).map((entry) => entry.path).filter((entry) => entry.startsWith("editorial/comparisons/"));
    const record = readVersionComparison((await store().read(path))!.content)!;
    expect(record.judge).toBe("director");
    expect(await store().read(IDEAS_JOURNAL_FILE)).toBeNull();
    const chosen = record.director!.choice === "a" ? { id: "cand-r1", change: ONE.proposals[0].change } : { id: "cand-r2", change: TWO.proposals[0].change };
    const adoptChoice = within(choice).getByRole("button", { name: t("versionActions.brainstorm.director.adopt") });
    await waitFor(() => expect(adoptChoice).toBeEnabled());
    fireEvent.click(adoptChoice);
    await waitFor(() => expect(outcome()).toHaveTextContent(t("versionActions.brainstorm.outcome.adopted", { count: 1 })), { timeout: 10_000 });
    const entry = parseIdeasJournal((await store().read(IDEAS_JOURNAL_FILE))!.content).entries.find((item) => item.id === `adopt:${runId}:r:${chosen.id}`)!;
    expect(entry.ideas.map((idea) => idea.idea)).toEqual([chosen.change]);
  });

  it("a merge of the alternatives that stopped is listed with «Continue», which goes on from its next step without asking the Director's instructions again", async () => {
    const state = await brainstormRun();
    const runId = state.config.runId;
    const failing = answers({ failOn: { call: 2, error: new Error("The provider is down.") } });
    const stopped = await mergeVersions({ store: store(), ai: (request) => failing.complete(request), now: () => NOW, language: "en" }, { unit: { level: "brainstorming", run: runId }, a: { kind: "run", run: runId, candidate: "cand-r1" }, b: { kind: "run", run: runId, candidate: "cand-r2" }, prompt: PROMPT });
    expect(stopped.status).toBe("failed");
    open(state);
    const root = await panel();
    const pending = await present(() => root.querySelector<HTMLElement>(`[data-version-pending='${stopped.id}']`));
    expect(pending).toHaveTextContent(PROMPT);
    fireEvent.click(within(pending).getByRole("button", { name: t("versionActions.pending.continue") }));
    await waitFor(() => expect(outcome()).toHaveTextContent(t("versionActions.outcome.merged")), { timeout: 10_000 });
    expect(mocks.ai.calls.map((call) => call.json?.name)).toEqual(["merge_version", "merge_validation"]);
    await waitFor(() => expect(root.querySelector(`[data-version-pending='${stopped.id}']`)).toBeNull());
    expect(await brainstormFiles()).toHaveLength(1);
    expect(brainstormCandidatePath(/([^/]+)\.md$/.exec((await brainstormFiles())[0])![1])).toMatch(/^editorial\/candidates\/brainstorm\//);
  });
});
