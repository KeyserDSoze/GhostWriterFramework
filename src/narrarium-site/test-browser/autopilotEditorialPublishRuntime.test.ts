import { cleanup } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBookStore, seedBookFiles } from "narrarium-engine/testing";
import { createEditorialRun, type AiPort, type AiRequest, type AiResponse, type AutopilotEvent } from "narrarium-engine";

const mocks = vi.hoisted(() => ({ local: null as unknown, ai: null as unknown, publish: vi.fn(async (..._args: unknown[]) => ({ committed: 1, pulled: 0 })) }));

vi.mock("@/autopilot/browserStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserStore")>()),
  createBrowserBookStore: () => mocks.local,
}));
vi.mock("@/autopilot/browserAi", () => ({ createBrowserAi: () => mocks.ai }));
vi.mock("@/repository/repositoryService", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/repository/repositoryService")>()),
  syncFullRepository: (...args: unknown[]) => mocks.publish(...args),
}));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { BrowserAutopilotRuntime } from "@/autopilot/runtime";
import { emptyView, useAutopilotStore } from "@/autopilot/store";
import { useAuthStore } from "@/store/authStore";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import { FakeLockRegistry, installNavigatorLocks } from "./helpers/fakeWebLocks";

useAuthStore.setState({ user: { provider: "google", providerAccountId: "sub-writer", name: "Writer", email: "writer@example.com", picture: "" } });

// An editorial run in this browser (the Studio's review of the Synopsis) leaves its proposals in the working copy of the device. A book kept on GitHub must not keep them only
// there: the author opens it on another device and they are not there. The run publishes them when it ends (the default, after every chapter, closes no chapter in a review),
// after every step when the book is published by step, and never when the author turned publishing off; when it cannot, the author is told why in the run's own activity.

const GITHUB_BOOK: BookEntry = { id: "book-1", owner: "acme", repo: "glass-harbor", name: "The Glass Harbor", tokenIndex: null, storageMode: "github", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z" };
const NOW = () => new Date("2026-12-03T10:00:00.000Z");

let runtime: BrowserAutopilotRuntime;
let local: MemoryBookStore;

/** The room of the review answers as the engine's tests do: a version of the Synopsis, ideas, and the Director's approval. */
function editorialAi(): AiPort {
  return {
    async complete(request: AiRequest): Promise<AiResponse> {
      const round = Number(/Round (\d+) of/.exec(request.user)?.[1] ?? "1");
      const json = {
        editorial_version: { unchanged: false, rationale: `Round ${round}.`, version: { chapters: [1].map((number) => ({ number, title: `Chapter ${number}`, text: `Round ${round}: chapter ${number} turns.` })) } },
        editorial_ideas: { ideas: [{ title: "A twist", idea: "The keeper lies.", why: "Tension.", impact: "Chapter 1." }] },
        editorial_decision: { verdict: "approve", score: 9, summary: `Round ${round} decided.`, decisions: [], instructions: [], preserve: [] },
      }[request.json?.name as string];
      if (!json) throw new Error(`unexpected ${request.json?.name}`);
      return { text: "", json, usage: { inputTokens: 50, outputTokens: 20, cachedInputTokens: 0 }, usageKnown: true, cost: 0.002, costKnown: true, currency: "USD" } as AiResponse;
    },
  };
}

const feed = () => useAutopilotStore.getState().feed.map((entry) => entry.event);
const syncEvents = () => feed().filter((event): event is Extract<AutopilotEvent, { type: "sync" }> => event.type === "sync");
const stopped = () => vi.waitFor(() => expect(runtime.isRunningHere(GITHUB_BOOK.id)).toBe(false), { timeout: 20_000 });

function useBook(patch: Record<string, unknown> = {}) {
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [GITHUB_BOOK], aiIntegrations: [{ id: "ai-1" } as never], defaultGitHubToken: "ghp_token", ...patch } });
}

async function runReview(options?: Record<string, unknown>): Promise<void> {
  const created = await createEditorialRun({ store: local, now: NOW }, {
    preset: "synopsis",
    scope: { kind: "book", ref: "book:self", label: "The Synopsis" },
    rounds: { count: 1, mode: "exact" },
    participants: { provocateurs: ["devils-advocate"], guardians: [], readers: [], auditors: [] },
  }, { createdBy: "author" });
  expect(created.problems).toEqual([]);
  await runtime.start(GITHUB_BOOK.id, { editorial: { runs: [created.state!.config.runId] }, ...(options ? { options } : {}) });
  await stopped();
}

beforeAll(async () => {
  await loadAutopilotTranslations();
  await i18n.changeLanguage("en");
});

beforeEach(() => {
  localStorage.clear();
  local = new MemoryBookStore(seedBookFiles({ chapters: 1 }));
  mocks.local = local;
  mocks.ai = editorialAi();
  mocks.publish.mockReset();
  mocks.publish.mockResolvedValue({ committed: 1, pulled: 0 });
  const locks = new FakeLockRegistry().forTab("this-tab") as never;
  installNavigatorLocks(locks);
  runtime = new BrowserAutopilotRuntime({ locks: () => locks, channel: () => null });
  useBook();
  useAutopilotStore.setState({ views: { [GITHUB_BOOK.id]: emptyView(GITHUB_BOOK.id) }, summaries: {}, live: {}, feed: [], server: { status: "disabled", info: null, message: null, books: [], updates: null, connection: null } });
});

afterEach(async () => {
  cleanup();
  await runtime.pause(GITHUB_BOOK.id, "now").catch(() => undefined);
  await vi.waitFor(() => expect(runtime.isRunningHere(GITHUB_BOOK.id)).toBe(false), { timeout: 20_000 }).catch(() => undefined);
  delete (navigator as { locks?: unknown }).locks;
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  useAutopilotStore.setState({ views: {}, summaries: {}, live: {}, feed: [], server: { status: "disabled", info: null, message: null, books: [], updates: null, connection: null } });
});

describe("the proposals of an editorial run, in a book kept on GitHub", () => {
  it("are published once when the run ends, with the book as the run left it, whatever the default of this browser says", async () => {
    await runReview();
    expect(mocks.publish).toHaveBeenCalledTimes(1);
    expect(mocks.publish.mock.calls[0][0]).toMatchObject({ bookId: GITHUB_BOOK.id, owner: "acme", repo: "glass-harbor", branch: "main", token: "ghp_token" });
    expect(JSON.parse(local.files.get("autopilot/state.json") ?? "null").status).toBe("paused");
    expect(syncEvents().filter((event) => event.tone === "warning")).toEqual([]);
  });

  it("are published after every step when the author chose that, and the end of the run has nothing left to publish", async () => {
    await runReview({ publishEvery: "step" });
    const steps = feed().filter((event) => event.type === "task-finished").length;
    expect(steps).toBeGreaterThanOrEqual(3);
    expect(mocks.publish).toHaveBeenCalledTimes(steps);
  });

  it("are not published when the author turned publishing off", async () => {
    await runReview({ publishEvery: "off" });
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("stay on this device, and the activity says why, when this browser has no GitHub credential for the book", async () => {
    useBook({ defaultGitHubToken: "" });
    await runReview();
    expect(mocks.publish).not.toHaveBeenCalled();
    const told = syncEvents().find((event) => event.code === "publishFailed");
    expect(told?.title).toBe("Publishing the proposals failed.");
    expect(told?.detail).toBe(i18n.t("autopilot.publish.noCredential"));
    expect(i18n.t("autopilot.publish.noCredential")).toMatch(/GitHub/);
  });

  it("stay on this device, and the activity says so, when GitHub cannot be reached; the run still ends and what it saved is kept", async () => {
    mocks.publish.mockRejectedValue(new Error("GitHub is down"));
    await runReview();
    expect(mocks.publish).toHaveBeenCalledTimes(1);
    const told = syncEvents().find((event) => event.code === "publishFailed");
    expect(told?.detail).toMatch(/GitHub is down/);
    expect(JSON.parse(local.files.get("autopilot/state.json") ?? "null").status).toBe("paused");
    expect([...local.files.keys()].filter((path) => path.startsWith("editorial/")).length).toBeGreaterThan(0);
  });
});
