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
  type EditorialRunState,
  type EditorialStep,
  type EditorialStepOutcome,
} from "narrarium-engine";
import i18n from "@/i18n";
import "@/i18n/editorial";
import { EditorialRunView } from "@/components/editorial/EditorialRunView";
import { voteText } from "@/autopilot/format";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";

// The detail of a run shows the rubric of its level (§3.1): each simulated reader's score of every criterion with its reason, and round by round the
// criteria against the run's targets — the readers' average, the Director's own score, the target and whether it is reached — and the targets in the
// configuration. A target the readers did not reach is said, whatever the Director approved.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z" };
const RUN = "run-rubric0001";
const T = "2026-12-02T09:00:00.000Z";

const step = (round: number, phase: EditorialPhase, role: EditorialRole, participant: string): EditorialStep => ({ key: stepKey(round, phase, role, participant), round, phase, role, participant });
const decision = (patch: Partial<EditorialDirectorDecision>): EditorialDirectorDecision => ({ round: 1, phase: "decide", verdict: "approve", score: 9, summary: "It holds.", decisions: [], instructions: [], preserve: [], research: [], questions: [], blocking: [], ...patch });
const prose = (voice: number, note: string) => ["engagement", "voice", "clarity", "rhythm", "dialogue", "show_dont_tell", "emotion", "consistency"].map((criterion) => ({ criterion, score: criterion === "voice" ? voice : 8, ...(criterion === "voice" ? { note } : {}) }));

/** One round of the prose of a chapter, two readers, the Director approving at 9 with its score of the Constitution; targets: voice 7, constitution 8. */
function run(): EditorialRunState {
  const { config, problems } = resolveEditorialConfig({
    request: { preset: "chapter-writing", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1: The Gate" }, rounds: { count: 1, mode: "exact" }, targets: { score: 8, criteria: { voice: 7, constitution: 8 } }, participants: { readers: ["standard-general", "standard-emotional"] } },
    runId: RUN,
    now: T,
    createdBy: "author",
  });
  if (problems.length) throw new Error(problems.join("; "));
  let state = newEditorialRunState(config, T);
  const record = (entry: EditorialStep, outcome: EditorialStepOutcome) => { state = recordStep(state, entry, outcome, T); };
  record(step(1, "materialize", "ghostwriter", "ghostwriter"), { status: "done", candidate: { id: "cand-r1", round: 1, origin: "round", path: candidatePayloadPath(RUN, "cand-r1"), hash: "h1", rationale: "A first version." } });
  record(step(1, "review", "reader", "standard-general"), { status: "done", judgement: { reader: "standard-general", name: "General Reader", kind: "reading", score: 7, reaction: "Clear, a little flat.", notes: [], criteria: prose(6, "The narrator sounds like everyone else.") } });
  record(step(1, "review", "reader", "standard-emotional"), { status: "done", judgement: { reader: "standard-emotional", name: "Emotional Reader", kind: "reading", score: 8, reaction: "I felt the cold.", notes: [], criteria: prose(7, "Alive in the storm, flat at the quay.") } });
  record(step(1, "decide", "director", "director:main"), { status: "done", decision: decision({ criteria: [{ criterion: "constitution", score: 8.5, evidence: "It keeps the promise of the dedication." }, { criterion: "voice", score: 9 }] }) });
  return stopRun(state, "completed_proposed", "criteria", "The Director approved the version of round 1, but it does not reach the targets of the criteria (voice 6.5 of 7): the best version is proposed.", T);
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

describe.each(["en", "it"] as const)("the rubric in the detail of a run (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("shows each reader's score of every criterion with its reason, and the criteria of the round against the targets", () => {
    const view = show(run());
    // The targets in the configuration.
    expect(view.querySelector("[data-editorial-targets]")).toHaveTextContent([
      t("editorialRuns.view.targetScore", { score: voteText(8) }),
      t("editorialRuns.view.targetCriterion", { criterion: t("editorialRuns.criterion.voice"), target: voteText(7) }),
      t("editorialRuns.view.targetCriterion", { criterion: t("editorialRuns.criterion.constitution"), target: voteText(8) }),
    ].join(", "));

    // Each reading, criterion by criterion, with the reader's reason.
    const readers = screen.getByRole("region", { name: t("editorialRuns.view.readers") });
    const general = within(readers).getByText("General Reader").closest("li")!;
    const criteria = general.querySelector("[data-editorial-reading-criteria]")!;
    expect(criteria.querySelectorAll("li")).toHaveLength(8);
    expect(criteria).toHaveTextContent(`${t("editorialRuns.criterion.voice")}: ${voteText(6)} — The narrator sounds like everyone else.`);
    expect(criteria).toHaveTextContent(`${t("editorialRuns.criterion.show_dont_tell")}: ${voteText(8)}`);

    // The round against the targets: voice measured by the readers' average (6.5, not the Director's 9) and not reached; the Constitution by the Director, reached.
    const table = screen.getByRole("table", { name: t("editorialRuns.view.criteria") });
    const voice = table.querySelector<HTMLElement>("[data-editorial-criterion=voice]")!;
    expect(voice).toHaveAttribute("data-reached", "no");
    expect(cells(voice)).toEqual([t("editorialRuns.criterion.voice"), t("editorialRuns.view.criteriaAverage", { score: voteText(6.5), count: 2 }), voteText(9), t("editorialRuns.view.criteriaShort", { target: voteText(7), score: voteText(6.5) })]);
    const constitution = table.querySelector<HTMLElement>("[data-editorial-criterion=constitution]")!;
    expect(constitution).toHaveAttribute("data-reached", "yes");
    expect(cells(constitution)).toEqual([t("editorialRuns.criterion.constitution"), t("editorialRuns.view.noScore"), voteText(8.5), t("editorialRuns.view.criteriaReached", { target: voteText(8) })]);
    const clarity = table.querySelector<HTMLElement>("[data-editorial-criterion=clarity]")!;
    expect(clarity).not.toHaveAttribute("data-reached");
    expect(cells(clarity)[3]).toBe(t("editorialRuns.view.criteriaNoTarget"));
  });
});

it("a run of a level without a rubric, or of an older version, shows no criteria and no targets row it does not have", () => {
  const state = run();
  const plain: EditorialRunState = { ...state, config: { ...state.config, targets: { score: 8 } }, rounds: state.rounds.map((round) => ({ ...round, judgements: round.judgements.map(({ criteria: _criteria, ...judgement }) => judgement), ...(round.decision ? { decision: { ...round.decision, criteria: undefined } } : {}) })) };
  const view = show(plain);
  expect(screen.queryByRole("table", { name: t("editorialRuns.view.criteria") })).toBeNull();
  expect(view.querySelector("[data-editorial-reading-criteria]")).toBeNull();
  expect(view.querySelector("[data-editorial-targets]")).toHaveTextContent(t("editorialRuns.view.targetScore", { score: voteText(8) }));
});
