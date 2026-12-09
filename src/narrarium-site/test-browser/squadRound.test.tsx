import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinSquads, duplicateSquad, type PilotPlan } from "narrarium-engine";
import { roster } from "./helpers/squadsRoster";
import { accessibilityProblems } from "./helpers/a11y";

// WP6: the squad round of the Scripting and Writing launchers: the plan it builds (one family, create and optionally validate, a stop after the last), what it adds to a plan that runs, the
// two-click dialog (the default squad is chosen, the round is explained, Start), and the badges of the readers' vote.

const mocks = vi.hoisted(() => ({
  squads: null as unknown,
  state: null as unknown,
  start: vi.fn(),
  add: vi.fn(),
}));

vi.mock("@/hooks/useBookStructure", () => ({ useBookStructure: () => ({ book: { id: "book-1", owner: "local", repo: "book-1", name: "Book", tokenIndex: null, storageMode: "local-only", addedAt: "2026-12-01T00:00:00.000Z" }, structure: { language: "en" }, loading: false, error: undefined, reload: vi.fn() }) }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true }) }));
vi.mock("@/squads/useSquads", () => ({ useSquads: () => ({ loaded: mocks.squads, error: null, reload: vi.fn(), save: vi.fn(), remove: vi.fn(), setDefault: vi.fn() }) }));
vi.mock("@/squads/roster", () => ({ useSquadRoster: () => ({ roster: (globalThis as { __roster?: unknown }).__roster ?? null, error: null, reload: vi.fn() }) }));
vi.mock("@/autopilot/hooks", () => ({ useBookAutopilotView: () => ({ snapshot: mocks.state ? { state: mocks.state } : null }) }));
vi.mock("@/components/squads/RoundExplainer", () => ({ RoundExplainer: ({ stage, squadId, units }: { stage: string; squadId: string; units: number }) => <section data-explainer={stage} data-squad={squadId} data-units={units}>explainer {stage}</section> }));
vi.mock("@/narrarium/squadRound", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/narrarium/squadRound")>()), startSquadRound: mocks.start, addToRunningPilot: mocks.add }));

import i18n from "@/i18n";
import "@/i18n/squadRound";
import { SquadRoundDialog } from "@/components/squads/SquadRoundDialog";
import { ScriptScoreBadge } from "@/components/script/ScriptScoreBadge";
import { squadRoundEdit, squadRoundPlan, runningPilot } from "@/narrarium/squadRound";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const people = roster();
const builtins = builtinSquads("en");
const loaded = (extra: ReturnType<typeof duplicateSquad>[] = []) => ({ squads: [...builtins, ...extra], defaults: { design: "builtin-design-complete", scripting: "builtin-scripting-complete", writing: "builtin-writing-complete" }, problems: [], hashes: {}, defaultsHash: null });

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.squads = loaded();
  mocks.state = null;
  mocks.start.mockReset().mockResolvedValue({ status: "started" });
  mocks.add.mockReset().mockResolvedValue({ status: "added", stages: ["scripting-create"] });
  (globalThis as { __roster?: unknown }).__roster = people;
});
afterEach(() => cleanup());

const input = { family: "scripting" as const, chapters: [3, 1, 3], squadId: "builtin-scripting-light", roster: people, squads: builtins, validate: true, prompt: " colder ", assumeUpstream: false };

describe("the plan of a squad round", () => {
  it("is one family: create and validate on, the squad of the family on both, every other stage off, a stop after the last", () => {
    const plan = squadRoundPlan(input);
    expect(Object.entries(plan.stages).filter(([, stage]) => stage.on).map(([name]) => name)).toEqual(["scripting-create", "scripting-validate"]);
    expect(plan.stages["scripting-create"].squad).toBe("builtin-scripting-light");
    expect(plan.stages["scripting-validate"].squad).toBe("builtin-scripting-light");
    expect(plan.stages["writing-create"].squad).toBe("builtin-writing-complete");
    expect(plan.stopAfter).toBe("scripting-validate");
    expect(plan.chapters).toEqual([1, 3]);
    expect(plan.book).toBe(false);
    expect(plan.confirmEach).toBe(false);
    expect(plan.prompt).toBe("colder");
    expect(plan.gating).toBe("require-upstream");
    expect(plan.existing).toMatchObject({ script: "draft", prose: "draft" });
    expect(plan.directorMayApprove).toBe(true);
    expect(plan.resolved["scripting-create"]?.squadId).toBe("builtin-scripting-light");
  });

  it("without the validate check stops after the create and never takes the consent; going on from an upstream that is not approved is a gating of the plan", () => {
    const plan = squadRoundPlan({ ...input, validate: false, assumeUpstream: true, family: "writing", squadId: "builtin-writing-minimal" });
    expect(Object.entries(plan.stages).filter(([, stage]) => stage.on).map(([name]) => name)).toEqual(["writing-create"]);
    expect(plan.stopAfter).toBe("writing-create");
    expect(plan.directorMayApprove).toBe(false);
    expect(plan.gating).toBe("allow-assumed");
  });

  it("adds chapters and the stages it lacks to the plan that runs, and leaves its squads alone", () => {
    const running = squadRoundPlan({ ...input, validate: false });
    expect(squadRoundEdit(running, { ...input, chapters: [1, 5], validate: true })).toEqual({ stages: { "scripting-validate": { on: true, squad: "builtin-scripting-light" } }, chapters: [1, 3, 5] });
    expect(squadRoundEdit(running, { ...input, chapters: [1], validate: false })).toEqual({});
    expect(squadRoundEdit({ ...running, chapters: "all" }, { ...input, validate: false }).chapters).toBeUndefined();
  });

  it("is a running pilot only while the autopilot runs with a plan", () => {
    const plan = squadRoundPlan(input) as PilotPlan;
    expect(runningPilot({ status: "running", options: { pilot: plan } } as never)).toBe(plan);
    expect(runningPilot({ status: "paused", options: { pilot: plan } } as never)).toBeNull();
    expect(runningPilot({ status: "running", options: {} } as never)).toBeNull();
    expect(runningPilot(null)).toBeNull();
  });
});

function open(props: Partial<Parameters<typeof SquadRoundDialog>[0]> = {}) {
  const onStarted = vi.fn();
  const view = render(
    <MemoryRouter>
      <SquadRoundDialog open onOpenChange={vi.fn()} bookId="book-1" family="scripting" chapters={[{ number: 1, title: "Arrival", hasContent: false, upstreamApproved: true }]} onStarted={onStarted} {...props} />
    </MemoryRouter>,
  );
  return { ...view, onStarted };
}

describe.each(["en", "it"] as const)("the squad round dialog (%s)", (language) => {
  beforeEach(async () => { await i18n.changeLanguage(language); });

  it("opens on the default squad with the round explained and starts in one more click", async () => {
    const { onStarted } = open();
    const dialog = await screen.findByRole("dialog", { name: t("squadRound.title.scripting") });
    expect(within(dialog).getByLabelText(t("squadRound.squad.label"))).toHaveValue("builtin-scripting-complete");
    expect(dialog.querySelector("[data-explainer='scripting-create']")).toHaveAttribute("data-squad", "builtin-scripting-complete");
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: t("squadRound.start") })); });
    expect(mocks.start).toHaveBeenCalledTimes(1);
    const plan = mocks.start.mock.calls[0][0].plan as PilotPlan;
    expect(plan.chapters).toEqual([1]);
    expect(plan.stages["scripting-create"]).toEqual({ on: true, squad: "builtin-scripting-complete" });
    expect(plan.stages["scripting-validate"].on).toBe(false);
    await waitFor(() => expect(onStarted).toHaveBeenCalledWith({ status: "started" }));
  });

  it("changing the squad redraws the round; the validate check shows the validate round and asks for the consent in the plan", async () => {
    const mine = { ...duplicateSquad(builtins.find((entry) => entry.id === "builtin-scripting-minimal")!, { id: "sq-0000aaaa", name: "Scripts — easy" }) };
    mocks.squads = loaded([mine]);
    open();
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(t("squadRound.squad.label")), { target: { value: "sq-0000aaaa" } });
    expect(dialog.querySelector("[data-explainer='scripting-create']")).toHaveAttribute("data-squad", "sq-0000aaaa");
    expect(dialog.querySelector("[data-explainer='scripting-validate']")).toBeNull();
    fireEvent.click(within(dialog).getByRole("checkbox", { name: t("squadRound.validate.label") }));
    expect(dialog.querySelector("[data-explainer='scripting-validate']")).not.toBeNull();
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: t("squadRound.start") })); });
    const plan = mocks.start.mock.calls[0][0].plan as PilotPlan;
    expect(plan.stages["scripting-validate"]).toEqual({ on: true, squad: "sq-0000aaaa" });
    expect(plan.directorMayApprove).toBe(true);
    expect(plan.stopAfter).toBe("scripting-validate");
  });

  it("with no approved upstream it cannot start until the author says to go on from what is there", async () => {
    open({ chapters: [{ number: 1, title: "Arrival", upstreamApproved: false }] });
    const dialog = await screen.findByRole("dialog");
    const start = within(dialog).getByRole("button", { name: t("squadRound.start") });
    expect(start).toBeDisabled();
    expect(dialog).toHaveTextContent(t("squadRound.gating.blocked"));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: t("squadRound.gating.label") }));
    expect(start).toBeEnabled();
    await act(async () => { fireEvent.click(start); });
    expect((mocks.start.mock.calls[0][0].plan as PilotPlan).gating).toBe("allow-assumed");
  });

  it("with several chapters lets the author choose which, says how many, and starts none when none is chosen", async () => {
    open({ chapters: [{ number: 1, title: "A", hasContent: true, upstreamApproved: true }, { number: 2, title: "B", upstreamApproved: true }], initial: [2] });
    const dialog = await screen.findByRole("dialog");
    expect(dialog.querySelector("[data-squad-round-count]")).toHaveAttribute("data-squad-round-count", "1");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: new RegExp(t("squadRound.scope.one", { number: 1, title: "A" })) }));
    expect(dialog.querySelector("[data-squad-round-count]")).toHaveAttribute("data-squad-round-count", "2");
    expect(dialog).toHaveTextContent(t("squadRound.scope.withContent", { count: 1, what: t("squadRound.scope.whatScripting") }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: new RegExp(t("squadRound.scope.one", { number: 1, title: "A" })) }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: new RegExp(t("squadRound.scope.one", { number: 2, title: "B" })) }));
    expect(within(dialog).getByRole("button", { name: t("squadRound.start") })).toBeDisabled();
  });

  it("adds the chapters to the plan of a pilot that runs, and says so", async () => {
    mocks.state = { status: "running", options: { pilot: squadRoundPlan({ ...input, validate: false }) } };
    const { onStarted } = open({ chapters: [{ number: 2, title: "Storm", upstreamApproved: true }] });
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(t("squadRound.running"));
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: t("squadRound.startRunning") })); });
    expect(mocks.start).not.toHaveBeenCalled();
    expect(mocks.add).toHaveBeenCalledWith("book-1", expect.objectContaining({ chapters: [1, 2, 3] }));
    await waitFor(() => expect(onStarted).toHaveBeenCalledWith({ status: "added", stages: ["scripting-create"] }));
  });

  it("says why a start did not work, and stays open", async () => {
    mocks.start.mockResolvedValue({ status: "problems", problems: ["Nothing to do."] });
    const { onStarted } = open();
    const dialog = await screen.findByRole("dialog");
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: t("squadRound.start") })); });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(t("squadRound.problems", { problems: "Nothing to do." }));
    expect(onStarted).not.toHaveBeenCalled();
    expect(accessibilityProblems()).toEqual([]);
  });
});

describe.each(["en", "it"] as const)("the readers' vote badge (%s)", (language) => {
  beforeEach(async () => { await i18n.changeLanguage(language); });

  it("says the readers' average, the votes and the Director's score, and names a miss in words", () => {
    const { container } = render(<ScriptScoreBadge score={{ readers: { average: 8.7, votes: 3, target: 9, round: 2 }, director: 8.5 }} />);
    const badge = container.querySelector("[data-script-score='vote']")!;
    expect(badge).toHaveAttribute("role", "group");
    expect(badge.getAttribute("aria-label")).toContain(language === "en" ? "Readers 8.7" : "Lettori 8,7");
    expect(badge.textContent).toContain(t("scriptScore.belowTarget"));
    expect(badge.textContent).toContain(t("scriptScore.director", { score: language === "en" ? "8.5" : "8,5" }));
  });

  it("says there is no vote, and why, never an empty badge", () => {
    const { container, rerender } = render(<ScriptScoreBadge score={null} alone />);
    expect(container.querySelector("[data-script-score='none']")).toHaveTextContent(t("scriptScore.noneAlone"));
    rerender(<ScriptScoreBadge score={null} />);
    expect(container.querySelector("[data-script-score='none']")).toHaveTextContent(t("scriptScore.noneHand"));
    rerender(<ScriptScoreBadge score={{ readers: null, director: 9 }} />);
    expect(container.querySelector("[data-script-score='vote']")).toHaveTextContent(t("scriptScore.noReaders"));
  });
});
