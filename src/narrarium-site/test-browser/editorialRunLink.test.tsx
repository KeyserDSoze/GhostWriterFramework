import { act, cleanup, render, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newEditorialRunState, resolveEditorialConfig, runStatePath, serializeEditorialRun, stopRun, type EditorialRunState } from "narrarium-engine";

vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => ({ start: vi.fn(async () => undefined), assertEditorialStartReady: vi.fn(async () => undefined), describeError: vi.fn((error: unknown) => String(error)), refresh: vi.fn(async () => null) }) }));

import i18n from "@/i18n";
import "@/i18n/editorial";
import EditorialRunsSection from "@/components/editorial/EditorialRunsSection";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { editorialRunDetailHref, readEditorialRunLink } from "@/editorial/links";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace } from "./helpers/localFirst";

// A report of the research asked by the Director links to the run that asked it: the link opens that very run's detail in the Studio (§13), once —
// the parameter is then taken out of the address, as the launcher's links are.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const AT = "2026-11-30T09:00:00.000Z";

function run(runId: string, label: string): EditorialRunState {
  const { config } = resolveEditorialConfig({ request: { preset: "synopsis", scope: { kind: "book", ref: "book:self", label } }, runId, now: AT, createdBy: "author" });
  return stopRun(newEditorialRunState(config, AT), "completed_proposed", "rounds", "The rounds are done.", AT);
}

function Address() {
  const location = useLocation();
  return <output data-address>{`${location.pathname}${location.search}`}</output>;
}

beforeEach(async () => {
  await resetLocalWorkspace();
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await act(async () => { await i18n.changeLanguage("en"); });
});
afterEach(() => cleanup());

describe("the link to an editorial run", () => {
  it("is the Studio's address with the run, and only a run id is read from it", () => {
    expect(editorialRunDetailHref("b 1", "run-0123456789ab")).toBe("/app/books/b%201/planning/studio?run=run-0123456789ab#studio-editorial");
    expect(readEditorialRunLink("?run=run-0123456789ab")).toBe("run-0123456789ab");
    expect(readEditorialRunLink("?run=../../etc")).toBeNull();
    expect(readEditorialRunLink("?editorial=synopsis")).toBeNull();
  });

  it("opens that run's detail among the others, and is then taken out of the address", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    const first = run("run-aaaaaa111111", "The Synopsis");
    const second = run("run-bbbbbb222222", "The book");
    await createBrowserBookStore(book.book, book.branch).commit([first, second].map((state) => ({ path: runStatePath(state.config.runId), content: serializeEditorialRun(state), expectedHash: null })), "Editorial: fixtures");
    render(
      <MemoryRouter initialEntries={[editorialRunDetailHref(book.book.id, "run-aaaaaa111111").replace(/#.*$/, "")]}>
        <EditorialRunsSection book={book.book} branch={book.branch} entries={[]} chapters={[]} language="en" />
        <Address />
      </MemoryRouter>,
    );
    const item = () => document.querySelector<HTMLElement>('[data-editorial-run="run-aaaaaa111111"]');
    await waitFor(() => expect(item()).toBeTruthy());
    await waitFor(() => expect(within(item()!).getByRole("region", { name: t("editorialRuns.view.label") })).toBeTruthy());
    // An ended run is kept under «Ended runs»: the link opens it, so that the run is in sight.
    expect(item()!.closest("details")).toHaveAttribute("data-editorial-history");
    expect(item()!.closest<HTMLDetailsElement>("details")!.open).toBe(true);
    expect(document.querySelector('[data-editorial-run="run-bbbbbb222222"]')?.querySelector('[role="region"]'), "only the run of the link is opened").toBeNull();
    await waitFor(() => expect(document.querySelector("[data-address]")?.textContent).toBe(`/app/books/${book.book.id}/planning/studio`));
  });
});
