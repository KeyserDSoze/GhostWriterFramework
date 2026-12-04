import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBookStore } from "narrarium-engine/testing";
import { createAutopilotState, serializeOutlineChapter, type AutopilotState } from "narrarium-engine";

const mocks = vi.hoisted(() => ({ store: null as unknown, reads: 0 }));

vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/autopilot/browserStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserStore")>()),
  createBrowserBookStore: () => {
    mocks.reads += 1;
    return mocks.store;
  },
}));

import i18n from "@/i18n";
import { ProgressPanel } from "@/components/autopilot/progress/ProgressPanel";
import { emptyView, useAutopilotStore } from "@/autopilot/store";
import { PROGRESS_REREAD_MS } from "@/autopilot/useProgressUnits";
import { chapter, planOf, scene } from "./helpers/autopilotFixtures";
import { LOCAL_BOOK } from "./helpers/quickCommands";

const T0 = "2026-11-22T09:00:00.000Z";
const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const GATE = "001-gate";

function files(): Record<string, string> {
  return {
    [`chapters/${GATE}/chapter.md`]: `---\ntype: chapter\nid: chapter:${GATE}\nnumber: 1\ntitle: The Gate\nuid: ch-gate00000001\n---\n\n# The Gate\n`,
    [`chapters/${GATE}/001-arrival.md`]: `---\ntype: paragraph\nid: paragraph:${GATE}:001-arrival\nchapter: chapter:${GATE}\nnumber: 1\ntitle: Arrival\nuid: sc-arrival0001\n---\n\nMira walks to the gate.\n`,
    [`scripts/${GATE}/001-arrival.md`]: "---\ntype: script\nscene_uid: sc-arrival0001\n---\n\n[action] Mira walks.\n",
    "outline/chapters/001.md": serializeOutlineChapter({ number: 1, title: "The Gate", body: "Mira reaches the gate." }),
    "outline/chapters/002.md": serializeOutlineChapter({ number: 2, title: "The Flood", body: "The water rises." }),
  };
}

function seed(state: AutopilotState) {
  useAutopilotStore.setState({ views: { [LOCAL_BOOK.id]: { ...emptyView(LOCAL_BOOK.id), snapshot: { state, activities: [] } as never } }, live: {}, feed: [] });
}

const stateOf = (): AutopilotState => ({
  ...createAutopilotState(new Date(T0)),
  status: "paused",
  phase: "write",
  plan: planOf([chapter(1, "done", { scenes: [scene(1, "reviewed")] }), chapter(2, "planned", { scenes: [scene(1, "planned")] })]),
});

const show = (book = LOCAL_BOOK) => render(<MemoryRouter><ProgressPanel book={book} status="paused" slugs={new Map([[1, GATE]])} /></MemoryRouter>);

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.store = new MemoryBookStore(files());
  mocks.reads = 0;
});
afterEach(() => {
  cleanup();
  useAutopilotStore.setState({ views: {}, live: {}, feed: [] });
});

describe("the dots on the page of the autopilot", () => {
  it("draws the writing from the state at once, and the scripting from the ledgers of this device when they are read", async () => {
    seed(stateOf());
    show();
    expect(screen.getByRole("heading", { name: t("progressDots.title") })).toBeInTheDocument();
    expect(document.querySelector("[data-progress-dots=writing]")).not.toBeNull();
    expect(document.querySelector("[data-dot-object=writing][data-dot-number='1']")).toHaveAttribute("data-dot-state", "approved");
    expect(document.querySelector("[data-dot-object=writing][data-dot-number='1']")).toHaveAttribute("href", `/app/books/${LOCAL_BOOK.id}/writing/${GATE}`);
    await waitFor(() => expect(mocks.reads).toBeGreaterThan(0));
    const button = await screen.findByRole("button", { name: /Scripting/ });
    act(() => button.click());
    await waitFor(() => expect(document.querySelector("[data-dots-unknown]")).toBeNull());
    expect(document.querySelector("[data-dot-object=scripting][data-dot-number='1']")).toHaveAttribute("data-dot-state", "script-ready");
    expect(document.querySelector("[data-dot-object=scripting][data-dot-number='2']")).toHaveAttribute("data-dot-state", "no-script");
    expect(within(document.querySelector("[data-dot-object=scripting][data-dot-number='1']") as HTMLElement).queryAllByText(/./)).not.toHaveLength(0);
  });

  it("does not read the working copy of a book that lives on the server, and says the Scripts are not here", async () => {
    seed(stateOf());
    show({ ...LOCAL_BOOK, autopilotHost: "server" });
    const button = await screen.findByRole("button", { name: /Scripting/ });
    act(() => button.click());
    expect(document.querySelector("[data-dots-unknown]")).not.toBeNull();
    expect(mocks.reads).toBe(0);
  });

  it("is not there for a book whose autopilot never started", () => {
    useAutopilotStore.setState({ views: { [LOCAL_BOOK.id]: { ...emptyView(LOCAL_BOOK.id), snapshot: { state: null, activities: [] } as never } } });
    const { container } = show({ ...LOCAL_BOOK, autopilotHost: "server" });
    expect(container).toBeEmptyDOMElement();
  });

  it("reads the ledgers again when the state is saved again, not oftener than the least wait", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      seed(stateOf());
      show();
      await vi.advanceTimersByTimeAsync(10);
      await waitFor(() => expect(mocks.reads).toBe(1));
      seed({ ...stateOf(), version: 2 });
      await vi.advanceTimersByTimeAsync(100);
      expect(mocks.reads).toBe(1);
      await vi.advanceTimersByTimeAsync(PROGRESS_REREAD_MS);
      await waitFor(() => expect(mocks.reads).toBe(2));
    } finally {
      vi.useRealTimers();
    }
  });
});
