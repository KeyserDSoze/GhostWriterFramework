import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinSquads, duplicateSquad, pilotNext, type PilotSummary, type Squad } from "narrarium-engine";
import { PILOT_FIXTURES, pilotFixturePlan, pilotFixtureProgress, pilotFixtureRoster } from "narrarium-engine/testing";

const mocks = vi.hoisted(() => ({ updatePilot: vi.fn(), squads: [] as unknown[] }));

vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/hooks/useBookStructure", () => ({ useBookStructure: () => ({ structure: { chapters: [], language: "en" }, book: null }) }));
vi.mock("@/autopilot/useOutlineBrief", () => ({ useOutlineBriefOf: () => ({ lastChapter: 3, chapters: 3, loaded: true, readable: true, brief: {}, reload: () => undefined }) }));
vi.mock("@/squads/roster", () => ({ useSquadRoster: () => ({ roster: pilotFixtureRoster("en"), error: null, reload: () => undefined }) }));
vi.mock("@/squads/useSquads", () => ({ useSquads: () => ({ loaded: { squads: mocks.squads, defaults: { design: "builtin-design-complete", scripting: "builtin-scripting-complete", writing: "builtin-writing-complete" }, hashes: {}, defaultsHash: null, problems: [] } }) }));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => ({ updatePilot: mocks.updatePilot }) }));

import i18n from "@/i18n";
import "@/i18n/pilot";
import "@/i18n/squads";
import PilotPlanEditor from "@/components/autopilot/pilot/PilotPlanEditor";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";

const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };

function pilot(id?: string, progress = pilotFixtureProgress()): PilotSummary {
  const fixture = id ? PILOT_FIXTURES.find((entry) => entry.id === id)! : null;
  const input = fixture?.input;
  return { next: input ? pilotNext(input) : pilotNext({ plan: null, progress, autopilot: { status: "idle", editorialReady: false, question: false, error: false, planGate: null, running: false, pausedBy: null }, where: "browser" }), progress: input?.progress ?? progress, plan: input ? input.plan : null };
}

const renderEditor = (mode: "start" | "edit", summary: PilotSummary) => render(<MemoryRouter><PilotPlanEditor bookId="book-1" mode={mode} pilot={summary} onDone={() => undefined} /></MemoryRouter>);

beforeEach(async () => {
  mocks.updatePilot.mockReset();
  const complete = builtinSquads("en");
  const writing = complete.find((squad) => squad.id === "builtin-writing-complete")!;
  mocks.squads = [...complete, duplicateSquad(writing, { id: "sq-eeee0001", name: "Writing — easy" }) satisfies Squad];
  await i18n.changeLanguage("en");
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [BOOK] } });
});
afterEach(cleanup);

describe("the plan form", () => {
  it("starts from Step by step with the six stages collapsed, the first round shown and Start ready", async () => {
    const { container } = renderEditor("start", pilot());
    await waitFor(() => expect(container.querySelectorAll("[data-stage-row]")).toHaveLength(6));
    expect(container.querySelectorAll("[data-stage-expanded]")).toHaveLength(0);
    expect(container.querySelector("[data-pilot-first='design-create']")).not.toBeNull();
    expect((container.querySelector("[data-pilot-preset='step-by-step'] input") as HTMLInputElement).checked).toBe(true);
    expect((container.querySelector("[data-pilot-start]") as HTMLButtonElement).disabled).toBe(false);
  });

  it("fills the plan from a preset, and a stage of its own squad shows in the row", async () => {
    const { container } = renderEditor("start", pilot());
    await waitFor(() => expect(container.querySelectorAll("[data-stage-row]")).toHaveLength(6));
    fireEvent.click(container.querySelector("[data-pilot-preset='auto-design'] input")!);
    await waitFor(() => expect(container.querySelectorAll("[data-stage-row] [role='switch'][aria-checked='true']")).toHaveLength(2));
    const select = container.querySelector("select[data-stage-squad='writing-create']") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "sq-eeee0001" } });
    expect(select.value).toBe("sq-eeee0001");
    expect(container.querySelector("select[data-stage-squad='writing-validate']")).toHaveProperty("value", "builtin-writing-complete");
  });

  it("asks for the Director's consent before a plan that goes on by itself can start, and a preset never ticks it", async () => {
    const { container } = renderEditor("start", pilot());
    await waitFor(() => expect(container.querySelectorAll("[data-stage-row]")).toHaveLength(6));
    fireEvent.click(container.querySelector("[data-pilot-preset='auto-book'] input")!);
    await waitFor(() => expect((container.querySelector("[data-pilot-start]") as HTMLButtonElement).disabled).toBe(true));
    expect(container.querySelector("[data-pilot-consent-missing]")).not.toBeNull();
    const consent = container.querySelector("[data-pilot-consent]") as HTMLInputElement;
    expect(consent.checked).toBe(false);
    fireEvent.click(consent);
    await waitFor(() => expect((container.querySelector("[data-pilot-start]") as HTMLButtonElement).disabled).toBe(false));
  });

  it("switches validation between the end and each chapter, and opens a stage to read its round", async () => {
    const { container } = renderEditor("start", pilot());
    await waitFor(() => expect(container.querySelectorAll("[data-stage-row]")).toHaveLength(6));
    expect((container.querySelector("[data-pilot-validate='end']") as HTMLInputElement).checked).toBe(true);
    fireEvent.click(container.querySelector("[data-pilot-validate='each']")!);
    expect((container.querySelector("[data-pilot-validate='each']") as HTMLInputElement).checked).toBe(true);
    fireEvent.click(container.querySelector("[data-stage-row='scripting-validate'] button[aria-expanded]")!);
    await waitFor(() => expect(container.querySelector("[data-stage-row='scripting-validate'] [data-round-explainer]")).not.toBeNull());
  });

  it("in edit mode locks a finished stage, says the running one takes a squad from its next chapter, and saves only the change", async () => {
    mocks.updatePilot.mockResolvedValue({ plan: pilotFixturePlan(), problems: [], effect: [] });
    const summary = pilot("running");
    const progress = { ...summary.progress, "design-create": { ...summary.progress["design-create"], state: "working" as const }, "design-validate": { ...summary.progress["design-validate"], state: "done" as const, done: 37 } };
    const { container } = renderEditor("edit", { ...summary, progress, plan: pilotFixturePlan({ confirmEach: false, preset: undefined, directorMayApprove: true }) });
    await waitFor(() => expect(container.querySelectorAll("[data-stage-row]")).toHaveLength(6));
    expect((container.querySelector("select[data-stage-squad='design-validate']") as HTMLSelectElement).disabled).toBe(true);
    expect(container.querySelector("[data-stage-note='running']")?.textContent).toContain("From the next chapter");
    expect(container.querySelector("[data-pilot-preset]")).toBeNull();
    fireEvent.change(container.querySelector("select[data-stage-squad='writing-create']")!, { target: { value: "sq-eeee0001" } });
    fireEvent.click(container.querySelector("[data-pilot-save]")!);
    await waitFor(() => expect(mocks.updatePilot).toHaveBeenCalledWith("book-1", { stages: { "writing-create": { squad: "sq-eeee0001" } } }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
