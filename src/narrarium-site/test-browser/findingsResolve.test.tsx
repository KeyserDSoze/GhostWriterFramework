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
import StudioReviews from "@/components/outline/studio/StudioReviews";
import { FINDINGS_RESOLVE_SERVER_VERSION } from "@/outline/findingsResolveModel";
import type { BookEntry } from "@/types/settings";
import { AT, finding, stateOf } from "./helpers/designReviewFixtures";

// #134, Phase 2 in the Studio: the problems the autopilot can fix get a checkbox; «Select all» takes them all; «Resolve together» opens a confirmation that says what each
// one will use, the vote, the reviews, the room of the wildcards, the money cap of the book and what the run costs, and starts one design run. The runtime is a stub.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const ENTRIES = [1, 2, 3].map((number): OutlineChapterEntry => ({ number, path: `outline/chapters/00${number}.md`, title: `Chapter title ${number}`, body: `What happens in chapter ${number}.`, origin: number === 1 ? "author" : "autopilot", intact: number !== 1, contentDigest: `d${number}`, frontmatter: {} }));

const FERRY = "a-00000001";
const ORRIN = "c-00000002";
const HERS = "a-00000003";
const DONE = "a-00000004";
const S1 = "s-00000011";

function state(patch: (value: AutopilotState) => void = () => undefined): AutopilotState {
  return stateOf({
    review: { maxRounds: 4 },
    coherence: {
      sig: "abc12345",
      round: 1,
      at: AT,
      summary: "Some things.",
      findings: [
        finding({ id: FERRY, text: "The ferry runs on a closed day.", proposal: "Move it a day.", chapters: [2, 3], requires: [3] }),
        finding({ id: ORRIN, source: "check", severity: "minor", text: "Orrin is kind for no reason.", chapters: [2], requires: [2], status: "mine", decision: { by: "author", at: AT } }),
        finding({ id: HERS, text: "Chapter 1 ends twice.", chapters: [1], requires: [1], owner: "author" }),
        finding({ id: DONE, text: "The key is found twice.", chapters: [3], requires: [3], status: "fixed", solving: { solutions: [{ id: S1, text: "Keep only the second finding of the key.", chapters: [3], by: "author", at: AT }], chosen: S1, applied: { run: "2026-11-28T10:00:00.000Z", at: "2026-11-28T10:00:00.000Z", solution: S1 } } }),
      ],
    },
  }, (value) => {
    value.options.budgetLimit = 3;
    patch(value);
  });
}

function show(value: AutopilotState, book: BookEntry = BOOK, designBlock: "written" | null = null) {
  return render(<StudioReviews book={book} state={value} entries={ENTRIES} running={false} designing={false} serverWithoutReview={false} designBlock={designBlock} />);
}

const card = (id: string) => document.querySelector<HTMLElement>(`[data-finding='${id}']`)!;
const bar = () => document.querySelector<HTMLElement>("[data-findings-resolve]")!;
const confirmation = () => document.querySelector<HTMLElement>("[data-findings-resolve-confirm]");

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

describe("resolving problems together", () => {
  it("offers a checkbox only on the problems the autopilot can fix, and «Select all» takes them all", () => {
    show(state());
    expect(card(FERRY).querySelector("[data-finding-select]")).not.toBeNull();
    expect(card(ORRIN).querySelector("[data-finding-select]")).not.toBeNull();
    expect(card(HERS).querySelector("[data-finding-select]"), "the author's entries only: proposals, never rewritten").toBeNull();
    expect(card(DONE).querySelector("[data-finding-select]")).toBeNull();
    const open = within(bar()).getByRole("button", { name: t("designReview.findings.resolve.openNone") });
    expect(open).toBeDisabled();
    fireEvent.click(within(card(FERRY)).getByRole("checkbox", { name: /Select: The ferry runs/ }));
    expect(within(bar()).getByRole("button", { name: t("designReview.findings.resolve.open", { count: 1 }) })).toBeEnabled();
    const all = within(bar()).getByRole("checkbox", { name: t("designReview.findings.resolve.selectAll", { count: 2 }) }) as HTMLInputElement;
    expect(all.indeterminate).toBe(true);
    fireEvent.click(all);
    expect(all).toBeChecked();
    expect(within(card(ORRIN)).getByRole("checkbox", { name: /Select: Orrin is kind/ })).toBeChecked();
    expect(within(bar()).getByRole("button", { name: t("designReview.findings.resolve.open", { count: 2 }) })).toBeEnabled();
    fireEvent.click(all);
    expect(within(card(FERRY)).getByRole("checkbox", { name: /Select: The ferry runs/ })).not.toBeChecked();
  });

  it("confirms what each one will use, the vote, the reviews, the money cap and the cost, then starts one design run and says so", async () => {
    show(state());
    fireEvent.click(within(bar()).getByRole("checkbox", { name: t("designReview.findings.resolve.selectAll", { count: 2 }) }));
    fireEvent.click(within(bar()).getByRole("button", { name: t("designReview.findings.resolve.open", { count: 2 }) }));
    const confirm = confirmation()!;
    const heading = within(confirm).getByRole("heading", { name: t("designReview.findings.resolve.confirmTitle", { count: 2 }) });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(confirm.querySelector(`[data-findings-resolve-item='${FERRY}']`)).toHaveTextContent(t("designReview.findings.resolve.with", { text: "Move it a day." }));
    expect(confirm.querySelector(`[data-findings-resolve-item='${ORRIN}']`)).toHaveTextContent(t("designReview.findings.resolve.without"));
    expect(within(confirm).getByLabelText(t("designReview.findings.resolve.target"))).toHaveValue("");
    expect(within(confirm).getByRole("option", { name: t("designReview.findings.resolve.targetDirector") })).toBeInTheDocument();
    expect(within(confirm).getByLabelText(t("designReview.findings.resolve.rounds"))).toHaveValue("4");
    expect(within(confirm).getByLabelText(/Money cap of the book/)).toHaveValue("3");
    expect(confirm.querySelector("[data-findings-resolve-estimate]")?.textContent).toMatch(/^This run: about \d+–\d+ calls · /);
    expect(within(confirm).getByRole("checkbox", { name: t("designReview.findings.resolve.room") })).not.toBeChecked();
    fireEvent.click(within(confirm).getByRole("button", { name: t("designReview.findings.resolve.start", { count: 2 }) }));
    await waitFor(() => expect(mocks.runtime.start).toHaveBeenCalledWith("book-1", { resolve: { findings: [FERRY, ORRIN], review: { maxRounds: 4 } }, options: { budgetLimit: 3 } }));
    await waitFor(() => expect(confirmation()).toBeNull());
    expect(screen.getByText(t("designReview.findings.resolve.started", { count: 2 }))).toBeInTheDocument();
    expect(within(card(FERRY)).getByRole("checkbox", { name: /Select: The ferry runs/ }), "the selection is let go").not.toBeChecked();
  });

  it("takes the vote, the reviews, the room of the wildcards and the money cap the author gives, and refuses a cap that is not an amount", async () => {
    show(state());
    fireEvent.click(within(card(FERRY)).getByRole("checkbox", { name: /Select: The ferry runs/ }));
    fireEvent.click(within(bar()).getByRole("button", { name: t("designReview.findings.resolve.open", { count: 1 }) }));
    const confirm = confirmation()!;
    fireEvent.change(within(confirm).getByLabelText(t("designReview.findings.resolve.target")), { target: { value: "8.5" } });
    fireEvent.change(within(confirm).getByLabelText(t("designReview.findings.resolve.rounds")), { target: { value: "2" } });
    fireEvent.click(within(confirm).getByRole("checkbox", { name: t("designReview.findings.resolve.room") }));
    const cap = within(confirm).getByLabelText(/Money cap of the book/);
    fireEvent.change(cap, { target: { value: "abc" } });
    const start = within(confirm).getByRole("button", { name: t("designReview.findings.resolve.start", { count: 1 }) });
    expect(start).toBeDisabled();
    expect(cap).toHaveAttribute("aria-invalid", "true");
    expect(confirm).toHaveTextContent(t("designReview.findings.resolve.moneyProblem"));
    fireEvent.change(cap, { target: { value: "2,5" } });
    expect(start).toBeEnabled();
    fireEvent.click(start);
    await waitFor(() => expect(mocks.runtime.start).toHaveBeenCalledWith("book-1", { resolve: { findings: [FERRY], review: { targetScore: 8.5, maxRounds: 2 } }, options: { budgetLimit: 2.5, review: { wildcards: { design: true } } } }));
  });

  it("is cancelled without starting anything, the focus back on the button that opened it", async () => {
    show(state());
    fireEvent.click(within(card(FERRY)).getByRole("checkbox", { name: /Select: The ferry runs/ }));
    const open = within(bar()).getByRole("button", { name: t("designReview.findings.resolve.open", { count: 1 }) });
    fireEvent.click(open);
    expect(open).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(within(confirmation()!).getByRole("button", { name: t("common.cancel") }));
    expect(confirmation()).toBeNull();
    expect(open).toHaveFocus();
    expect(mocks.runtime.start).not.toHaveBeenCalled();
  });

  it("is not offered on a personal server that predates it, nor where a design cannot be made again, and says why", () => {
    useAutopilotStore.setState((value) => ({ server: { ...value.server, info: { name: "narrarium-server", apiVersion: 1, serverVersion: "0.1.35", engineVersion: "0.1.43", serverId: "s", label: "Test", git: true, features: ["autopilot", "autopilot-design", "autopilot-design-review", "autopilot-design-findings-solutions"], publicKey: "k", fingerprint: "f", supervised: false } } }));
    show(state(), { ...BOOK, autopilotHost: "server" });
    fireEvent.click(within(card(FERRY)).getByRole("checkbox", { name: /Select: The ferry runs/ }));
    expect(within(bar()).getByRole("button", { name: t("designReview.findings.resolve.open", { count: 1 }) })).toBeDisabled();
    expect(bar()).toHaveTextContent(t("designReview.findings.resolve.serverWithout", { version: FINDINGS_RESOLVE_SERVER_VERSION }));
    cleanup();
    useAutopilotStore.setState((value) => ({ server: { ...value.server, info: null } }));
    show(state(), BOOK, "written");
    fireEvent.click(within(card(FERRY)).getByRole("checkbox", { name: /Select: The ferry runs/ }));
    expect(within(bar()).getByRole("button", { name: t("designReview.findings.resolve.open", { count: 1 }) })).toBeDisabled();
    expect(bar()).toHaveTextContent(t("design.studio.blocked.written"));
  });

  it("keeps the history of a problem resolved: the run that applied it, the solution it used, and what was proposed", () => {
    show(state());
    const done = card(DONE);
    const applied = done.querySelector("[data-finding-applied]");
    expect(applied).toHaveAttribute("data-finding-applied", S1);
    expect(applied?.textContent).toContain("Resolved by the design run begun on");
    expect(applied?.textContent).toContain(t("designReview.findings.history.with", { text: "Keep only the second finding of the key.", by: t("designReview.findings.solution.by.author") }));
    expect(within(done).getByText(t("designReview.findings.history.proposed", { count: 1 }))).toBeInTheDocument();
    expect(done.querySelector(`[data-finding-history-solution='${S1}']`)).toHaveTextContent(t("designReview.findings.history.appliedMark"));
  });
});
