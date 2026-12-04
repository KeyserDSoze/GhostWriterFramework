import { act, cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  candidatePayloadPath,
  newEditorialRunState,
  recordStep,
  resolveEditorialConfig,
  stepKey,
  stopRun,
  type EditorialDirectorDecision,
  type EditorialPhase,
  type EditorialRole,
  type EditorialRunRequest,
  type EditorialRunState,
  type EditorialRunStatus,
  type EditorialStep,
  type EditorialStepOutcome,
} from "narrarium-engine";
import i18n from "@/i18n";
import "@/i18n/editorial";
import { EditorialRunView } from "@/components/editorial/EditorialRunView";
import { voteText } from "@/autopilot/format";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";

// The detail of a run tells the author what the run did and did not do: how the Director's score went round by round, the rounds whose version
// came out worse (the Director kept an earlier one), the best version observed and the last one, the human input as it was given, and whether
// anything reached the book — a version approved by the Director is a proposal, never «applied».

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z" };
const RUN = "run-gggggg777";
const T = "2026-11-30T09:00:00.000Z";
const LATER = "2026-11-30T10:00:00.000Z";
const INPUTS: EditorialRunRequest["inputs"] = {
  annotations: true,
  feedback: [
    { source: "real-reader", name: "Anna, beta reader", text: "The bell scene drags.", quote: "the bell rang", protect: true },
    { source: "author", text: "Keep Mira's silence." },
  ],
};

const step = (round: number, phase: EditorialPhase, role: EditorialRole, participant: string): EditorialStep => ({ key: stepKey(round, phase, role, participant), round, phase, role, participant });
const decision = (round: number, patch: Partial<EditorialDirectorDecision>): EditorialDirectorDecision => ({ round, phase: "decide", verdict: "revise", score: null, summary: "", decisions: [], instructions: [], preserve: [], research: [], questions: [], blocking: [], ...patch });

/** Two rounds of the prose of a chapter: round 1 scored 8.5; round 2 came out worse, and the Director kept the version of round 1 without scoring the new one. */
function regressedRun(status: EditorialRunStatus = "completed_proposed", rounds = 2): EditorialRunState {
  const { config, problems } = resolveEditorialConfig({
    request: { preset: "chapter-writing", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1: The Gate" }, rounds: { count: rounds, mode: "exact" }, participants: { readers: ["standard-general"] }, inputs: INPUTS },
    runId: RUN,
    now: T,
    createdBy: "author",
  });
  if (problems.length) throw new Error(problems.join("; "));
  let state = newEditorialRunState(config, T);
  const record = (entry: EditorialStep, outcome: EditorialStepOutcome) => { state = recordStep(state, entry, outcome, T); };
  record(step(1, "materialize", "ghostwriter", "ghostwriter"), { status: "done", candidate: { id: "cand-r1", round: 1, origin: "round", path: candidatePayloadPath(RUN, "cand-r1"), hash: "h1", rationale: "A first version." } });
  record(step(1, "review", "reader", "standard-general"), { status: "done", judgement: { reader: "standard-general", name: "General Reader", kind: "reading", score: 6, reaction: "The gate felt slow to me.", notes: [] } });
  record(step(1, "decide", "director", "director:main"), { status: "done", decision: decision(1, { verdict: "revise", score: 8.5, summary: "Good, but the bell needs work." }) });
  if (rounds > 1) {
    record(step(2, "materialize", "ghostwriter", "ghostwriter"), { status: "done", candidate: { id: "cand-r2", round: 2, origin: "round", path: candidatePayloadPath(RUN, "cand-r2"), hash: "h2", rationale: "A tighter bell." } });
    record(step(2, "decide", "director", "director:main"), { status: "done", decision: decision(2, { verdict: "revise", score: null, summary: "Round 2 lost the opening image: the version of round 1 stays the best.", bestCandidate: "cand-r1" }) });
  }
  return stopRun(state, status, status, "The rounds are done: the best version is proposed.", LATER);
}

function show(state: EditorialRunState) {
  render(<MemoryRouter><EditorialRunView book={BOOK} branch="main" state={state} /></MemoryRouter>);
  return screen.getByRole("region", { name: t("editorialRuns.view.label") });
}

const cells = (row: HTMLElement) => [...row.querySelectorAll("th, td")].map((cell) => cell.textContent?.trim());

beforeEach(async () => {
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await i18n.changeLanguage("en");
});

afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the detail of a run (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("shows the Director's score round by round, with «no score» where none was given", () => {
    const view = show(regressedRun());
    const table = within(view).getByRole("table", { name: t("editorialRuns.view.trend") });
    const [head, ...rows] = within(table).getAllByRole("row");
    expect(cells(head)).toEqual([t("editorialRuns.view.trendRound"), t("editorialRuns.view.trendVersion"), t("editorialRuns.view.trendScore"), t("editorialRuns.view.trendDecision")]);
    expect(rows.map(cells)).toEqual([
      ["1", "cand-r1", voteText(8.5), t("editorialRuns.verdict.revise")],
      ["2", "cand-r2", t("editorialRuns.view.noScore"), t("editorialRuns.verdict.revise")],
    ]);
  });

  it("says which steps read a smaller prompt and why, and that the thinking was lowered: a plain extended prompt says nothing", () => {
    let state = regressedRun();
    const poet = step(1, "provoke", "provocateur", "poet");
    const naive = step(1, "provoke", "provocateur", "naive");
    state = recordStep(state, poet, { status: "done", context: { tier: "compact", why: "escalated", reduced: true, cut: 1, model: "m" } }, T);
    state = recordStep(state, naive, { status: "done", context: { tier: "extended", why: "default", reduced: false, cut: 0, model: "m" } }, T);
    const view = show(state);
    const items = [...view.querySelectorAll("[data-editorial-context]")] as HTMLElement[];
    expect(items).toHaveLength(1);
    expect(items[0].dataset.editorialContext).toBe("compact");
    expect(items[0]).toHaveTextContent(t("editorialRuns.view.contextWhy.escalated", { tier: t("editorialRuns.view.contextTier.compact"), count: 1 }));
    expect(items[0]).toHaveTextContent(t("editorialRuns.view.contextReduced"));
    expect(view).toHaveTextContent(t("editorialRuns.view.context"));
  });

  it("shows a regression: the version set aside, the one preferred, the scores given — never one that was not — and why", () => {
    const view = show(regressedRun());
    const regressions = within(view).getByRole("region", { name: t("editorialRuns.view.regressions") });
    expect(regressions).toHaveTextContent(t("editorialRuns.view.regressionsNote"));
    expect(regressions).toHaveTextContent(t("editorialRuns.view.regression", { round: 2, candidate: "cand-r2", candidateScore: t("editorialRuns.view.noScore"), preferred: "cand-r1", preferredScore: voteText(8.5) }));
    expect(regressions).toHaveTextContent("Round 2 lost the opening image: the version of round 1 stays the best.");
    // A run without regressions says nothing of them.
    cleanup();
    expect(within(show(regressedRun("completed_proposed", 1))).queryByRole("region", { name: t("editorialRuns.view.regressions") })).toBeNull();
  });

  it("tells the best version observed from the last version, and says when they are the same", () => {
    const versions = within(show(regressedRun())).getByRole("region", { name: t("editorialRuns.view.versions") });
    expect(versions).toHaveTextContent(t("editorialRuns.view.bestObserved", { id: "cand-r1", score: voteText(8.5) }));
    expect(versions).toHaveTextContent(t("editorialRuns.view.lastVersion", { id: "cand-r2", score: t("editorialRuns.view.noScore") }));
    cleanup();
    const one = within(show(regressedRun("completed_proposed", 1))).getByRole("region", { name: t("editorialRuns.view.versions") });
    expect(one).toHaveTextContent(t("editorialRuns.view.bestObserved", { id: "cand-r1", score: voteText(8.5) }));
    expect(one).toHaveTextContent(t("editorialRuns.view.sameVersion"));
  });

  it("shows the author's notes and the real readers' feedback as they were given, with their source, apart from the simulated readers", () => {
    const view = show(regressedRun());
    const human = within(view).getByRole("region", { name: t("editorialRuns.view.inputs") });
    expect(human).toHaveTextContent(t("editorialRuns.view.inputsNote"));
    expect(human).toHaveTextContent(t("editorialRuns.view.inputsAnnotations"));
    expect(human).toHaveTextContent(t("editorialRuns.view.inputReaderNamed", { name: "Anna, beta reader" }));
    expect(human).toHaveTextContent("The bell scene drags.");
    expect(human).toHaveTextContent(t("editorialRuns.view.inputQuote", { quote: "the bell rang" }));
    expect(human).toHaveTextContent(t("editorialRuns.view.inputProtected"));
    expect(human).toHaveTextContent(t("editorialRuns.view.inputAuthor"));
    expect(human).toHaveTextContent("Keep Mira's silence.");
    expect(human).not.toHaveTextContent("The gate felt slow to me.");
    // The simulated readers are said to be simulated, and do not carry the real ones' words.
    const round1 = view.querySelector<HTMLElement>('[data-editorial-round="1"]')!;
    const readers = within(round1).getByRole("region", { name: t("editorialRuns.view.readers") });
    expect(readers).toHaveTextContent("The gate felt slow to me.");
    expect(readers).not.toHaveTextContent("The bell scene drags.");
  });

  it("says that a version approved by the Director is a proposal, and that only an applied one reached the book", () => {
    const approved = show(regressedRun("approved"));
    expect(approved).toHaveTextContent(t("editorialRuns.view.outcomeApproved"));
    expect(approved).not.toHaveTextContent(t("editorialRuns.view.outcomeApplied"));
    cleanup();
    const proposed = show(regressedRun("completed_proposed"));
    expect(proposed).toHaveTextContent(t("editorialRuns.view.outcomeProposed"));
    expect(proposed).not.toHaveTextContent(t("editorialRuns.view.outcomeApplied"));
    cleanup();
    const applied = show(regressedRun("applied"));
    expect(applied).toHaveTextContent(t("editorialRuns.view.outcomeApplied"));
    expect(applied).toHaveTextContent(t("editorialRuns.status.applied"));
    expect(applied).not.toHaveTextContent(t("editorialRuns.view.outcomeApproved"));
  });
});
