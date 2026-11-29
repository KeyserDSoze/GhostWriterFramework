import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutopilotState, OutlineChapterEntry } from "narrarium-engine";

const mocks = vi.hoisted(() => ({
  runtime: {
    chooseDesignPitch: null as unknown as ReturnType<typeof import("vitest").vi.fn>,
    decideDesignFinding: null as unknown as ReturnType<typeof import("vitest").vi.fn>,
    start: null as unknown as ReturnType<typeof import("vitest").vi.fn>,
    describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  },
}));

vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));

import i18n from "@/i18n";
import "@/i18n/design";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { useAutopilotStore } from "@/autopilot/store";
import StudioReviews, { FINDINGS_SOLUTIONS_SERVER_VERSION } from "@/components/outline/studio/StudioReviews";
import type { BookEntry } from "@/types/settings";
import { AT, finding, stateOf } from "./helpers/designReviewFixtures";

// #134, Phase 1 in the Studio: every finding shows the solution that stands (the analysis' own, the Brainstormer's, or the author's), another one is asked of the
// Brainstormer, every solution so far is shown the newest first to choose the one that stands, and the author writes her own. The runtime is a stub.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const ENTRIES = [1, 2, 3].map((number): OutlineChapterEntry => ({ number, title: `Chapter title ${number}`, body: "", design: undefined } as never));

const FERRY = "a-00000001";
const ORRIN = "c-00000002";
const BARE = "a-00000003";
const S1 = "s-00000011";
const S2 = "s-00000012";

function state(patch: (value: AutopilotState) => void = () => undefined): AutopilotState {
  return stateOf({
    coherence: {
      sig: "abc12345",
      round: 1,
      at: AT,
      summary: "Two things.",
      findings: [
        finding({ id: FERRY, text: "The ferry runs on a closed day.", proposal: "Move it a day.", chapters: [2, 3], requires: [3] }),
        finding({ id: ORRIN, source: "check", severity: "minor", text: "Orrin is kind for no reason.", chapters: [2], requires: [2], solving: { solutions: [{ id: S1, text: "Give Orrin a debt to Mira's father.", chapters: [2], by: "ai", at: AT }, { id: S2, text: "Let Orrin want the key for himself.", chapters: [2, 3], by: "ai", at: "2026-11-28T10:00:00.000Z" }] } }),
        finding({ id: BARE, text: "An old finding without a solution.", chapters: [1], requires: [1] }),
      ],
    },
  }, patch);
}

function show(value: AutopilotState) {
  return render(<StudioReviews book={BOOK} state={value} entries={ENTRIES} running={false} designing={false} serverWithoutReview={false} designBlock={null} />);
}

const card = (id: string) => document.querySelector<HTMLElement>(`[data-finding='${id}']`)!;

beforeAll(async () => {
  await i18n.changeLanguage("en");
  await loadAutopilotTranslations();
});

beforeEach(() => {
  mocks.runtime.chooseDesignPitch = vi.fn(async () => undefined);
  mocks.runtime.decideDesignFinding = vi.fn(async () => undefined);
  mocks.runtime.start = vi.fn(async () => undefined);
  useAutopilotStore.setState((value) => ({ views: {}, summaries: {}, server: { ...value.server, info: null } }));
});

afterEach(() => cleanup());

describe("the solutions of the findings", () => {
  it("show the solution that stands for every finding: the analysis' own, else the newest of the Brainstormer's, with the chapters it changes", () => {
    show(state());
    const ferry = card(FERRY).querySelector<HTMLElement>("[data-finding-solutions]")!;
    expect(ferry.querySelector("[data-finding-solution]")).toHaveAttribute("data-finding-solution-by", "analysis");
    expect(ferry).toHaveTextContent("Move it a day.");
    expect(ferry).toHaveTextContent(t("designReview.findings.solution.chapter", { chapters: "3" }));
    const orrin = card(ORRIN).querySelector<HTMLElement>("[data-finding-solutions]")!;
    expect(orrin.querySelector("[data-finding-solution]")).toHaveAttribute("data-finding-solution", S2);
    expect(orrin).toHaveTextContent("Let Orrin want the key for himself.");
    expect(within(orrin).getByText(t("designReview.findings.solution.all", { count: 2 }))).toBeInTheDocument();
    // The ones before are one click away, the newest first, with the one that stands checked.
    const options = [...orrin.querySelectorAll<HTMLElement>("[data-finding-solution-option]")].map((option) => option.getAttribute("data-finding-solution-option"));
    expect(options).toEqual([S2, S1]);
    expect(within(orrin).getByRole("radio", { name: /Let Orrin want the key/ })).toBeChecked();
    expect(within(orrin).getByRole("group", { name: t("designReview.findings.solution.legend") })).toBeInTheDocument();
  });

  it("ask another solution of the Brainstormer, or a first one for a finding that has none, in a run of their own", async () => {
    show(state());
    fireEvent.click(within(card(ORRIN)).getByRole("button", { name: t("designReview.findings.solution.another") }));
    await waitFor(() => expect(mocks.runtime.start).toHaveBeenCalledWith("book-1", { solutions: { findings: [ORRIN] } }));
    expect(within(card(BARE)).getByText(t("designReview.findings.solution.none"))).toBeInTheDocument();
    fireEvent.click(within(card(BARE)).getByRole("button", { name: t("designReview.findings.solution.first") }));
    await waitFor(() => expect(mocks.runtime.start).toHaveBeenCalledWith("book-1", { solutions: { findings: [BARE] } }));
  });

  it("let the author choose the solution that stands, or write her own, saved at once", async () => {
    show(state());
    const orrin = card(ORRIN);
    fireEvent.click(within(orrin).getByRole("radio", { name: /Give Orrin a debt/ }));
    await waitFor(() => expect(mocks.runtime.decideDesignFinding).toHaveBeenCalledWith("book-1", { id: ORRIN, action: "choose", solution: S1 }));
    const own = within(orrin).getByLabelText(t("designReview.findings.solution.ownLabel"));
    const save = within(orrin).getByRole("button", { name: t("designReview.findings.solution.ownSave") });
    expect(save).toBeDisabled();
    fireEvent.change(own, { target: { value: "Orrin owes Mira's father his boat." } });
    fireEvent.click(save);
    await waitFor(() => expect(mocks.runtime.decideDesignFinding).toHaveBeenCalledWith("book-1", { id: ORRIN, action: "choose", text: "Orrin owes Mira's father his boat." }));
    await waitFor(() => expect(own).toHaveValue(""));
  });

  it("say the Brainstormer is writing while a run of solutions asks one, and wait", () => {
    show(state((value) => { value.design!.solving = { findings: [ORRIN], done: [], startedAt: AT }; }));
    const orrin = card(ORRIN);
    expect(orrin.querySelector("[data-finding-solution-asking]")).toHaveTextContent(t("designReview.findings.solution.asking"));
    expect(within(orrin).getByRole("button", { name: t("designReview.findings.solution.another") })).toBeDisabled();
    expect(card(FERRY).querySelector("[data-finding-solution-asking]")).toBeNull();
  });

  it("are not asked nor chosen on a personal server that does not keep them, and it says from which release", () => {
    useAutopilotStore.setState((value) => ({ server: { ...value.server, info: { name: "narrarium-server", apiVersion: 1, serverVersion: "0.1.35", engineVersion: "0.1.43", serverId: "s", label: "Test", git: true, features: ["autopilot", "autopilot-design", "autopilot-design-review"], publicKey: "k", fingerprint: "f", supervised: false } } }));
    render(<StudioReviews book={{ ...BOOK, autopilotHost: "server" }} state={state()} entries={ENTRIES} running={false} designing={false} serverWithoutReview={false} designBlock={null} />);
    const orrin = card(ORRIN);
    expect(within(orrin).getByRole("button", { name: t("designReview.findings.solution.another") })).toBeDisabled();
    expect(orrin).toHaveTextContent(t("designReview.findings.solution.serverWithout", { version: FINDINGS_SOLUTIONS_SERVER_VERSION }));
    expect(within(orrin).getByRole("radio", { name: /Give Orrin a debt/ })).toBeDisabled();
  });
});
