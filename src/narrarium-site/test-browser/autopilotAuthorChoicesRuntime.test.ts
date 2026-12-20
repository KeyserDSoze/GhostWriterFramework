import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBookStore, seedBookFiles } from "narrarium-engine/testing";
import { AUTOPILOT_STATE_FILE, ServerRequestError, type AuthorChoiceSet, type AuthorChoicesAnswer, createAutopilotState, summarizeAutopilotState, type AutopilotSnapshot, type NarrariumServerClient, type ServerInfo } from "narrarium-engine";

const mocks = vi.hoisted(() => ({ local: null as unknown }));

vi.mock("@/autopilot/browserStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserStore")>()),
  createBrowserBookStore: () => mocks.local,
}));
vi.mock("@/autopilot/browserAi", () => ({ createBrowserAi: () => ({ complete: async () => { throw new Error("no AI in this test"); } }) }));

import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { BrowserAutopilotRuntime } from "@/autopilot/runtime";
import { emptyView, useAutopilotStore } from "@/autopilot/store";
import { useAuthStore } from "@/store/authStore";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import { SERVER_INFO, PIN } from "./helpers/fakeBookServer";
import { FakeLockRegistry, installNavigatorLocks } from "./helpers/fakeWebLocks";

useAuthStore.setState({ user: { provider: "google", providerAccountId: "sub-writer", name: "Writer", email: "writer@example.com", picture: "" } });

const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z" };
const SERVER_BOOK: BookEntry = { ...BOOK, autopilotHost: "server" };
const CONNECTION = { url: "http://127.0.0.1:24242", token: "nrs_token", fingerprint: PIN };
/** The personal server as it presents itself: what it announces changes nothing here. */
const CURRENT_INFO = { ...SERVER_INFO, features: [] } as ServerInfo;

let local: MemoryBookStore;

const SET: AuthorChoiceSet = {
  id: "choices-1",
  stage: "writing",
  trigger: "loop",
  checkpoint: "writing:loop:run-k3x9a1b2c3d4:2",
  runId: "run-k3x9a1b2c3d4",
  unit: "The prose of chapter 3: The harbour",
  chapterNumber: 3,
  round: 2,
  askedAt: "2026-11-21T10:00:00.000Z",
  questions: [{ id: "q1", question: "Does Mira trust Orrin?", context: "", options: [
    { id: "o1", label: "She does not", kind: "recommended" },
    { id: "o2", label: "She does", kind: "valid" },
    { id: "o3", label: "She tells him everything", kind: "bold" },
  ] }],
};

function waitingState() {
  return { ...createAutopilotState(new Date("2026-11-21T10:00:00.000Z")), status: "waiting-author" as const, authorChoices: SET };
}

const saved = () => JSON.parse(local.files.get(AUTOPILOT_STATE_FILE) ?? "null");

/** A personal server that answers the choices as the real one does: it closes the set, and refuses a set that is not the one that waits. */
function serverWith(info: ServerInfo = CURRENT_INFO) {
  const calls: Array<[string, ...unknown[]]> = [];
  let open: AuthorChoiceSet | null = SET;
  const snapshot = (): AutopilotSnapshot => {
    const state = { ...waitingState(), status: open ? ("waiting-author" as const) : ("paused" as const), authorChoices: open };
    return { bookId: BOOK.id, state, summary: summarizeAutopilotState(state), activities: [], live: null, running: false, host: null };
  };
  const client = {
    async answerChoices(bookId: string, answers: AuthorChoicesAnswer) {
      calls.push(["answerChoices", bookId, answers]);
      if (!open || open.id !== answers.setId) throw new ServerRequestError("These choices are no longer open.", 409, "choices_closed");
      open = null;
      return snapshot();
    },
    async autopilot() {
      calls.push(["autopilot"]);
      return snapshot();
    },
  } as unknown as NarrariumServerClient;
  return { calls, connect: async () => ({ client, info, fingerprint: PIN }) };
}

beforeAll(async () => {
  await loadAutopilotTranslations();
  await i18n.changeLanguage("en");
});

beforeEach(() => {
  localStorage.clear();
  local = new MemoryBookStore({ ...seedBookFiles(), [AUTOPILOT_STATE_FILE]: JSON.stringify(waitingState()) });
  mocks.local = local;
  installNavigatorLocks(new FakeLockRegistry().forTab("this-tab") as never);
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [BOOK], aiIntegrations: [{ id: "ai-1" } as never], personalServer: CONNECTION } });
  useAutopilotStore.setState({ views: { [BOOK.id]: emptyView(BOOK.id) }, summaries: {}, live: {}, feed: [] });
});

afterEach(() => {
  delete (navigator as { locks?: unknown }).locks;
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  useAutopilotStore.setState({ views: {}, summaries: {}, live: {}, feed: [], server: { status: "disabled", info: null, message: null, books: [], updates: null, connection: null } });
});

describe("the answer to the choices of the director", () => {
  const runtime = () => new BrowserAutopilotRuntime({ channel: () => null });
  const ANSWER: AuthorChoicesAnswer = { setId: SET.id, answers: [{ questionId: "q1", optionId: "o3" }] };

  it("is given to the session of a book that runs in this browser: the questions close, the choice is in the history, and the page sees it", async () => {
    await runtime().answerChoices(BOOK.id, ANSWER);
    expect(saved().authorChoices ?? null).toBeNull();
    expect(saved().status).toBe("paused");
    expect(saved().authorChoiceHistory).toEqual([expect.objectContaining({ setId: SET.id, stage: "writing", answers: [expect.objectContaining({ questionId: "q1", chosen: "She tells him everything", kind: "bold" })] })]);
    expect(useAutopilotStore.getState().views[BOOK.id].snapshot?.state?.authorChoices ?? null).toBeNull();
  });

  it("is refused, in words, when the questions are no longer the ones that wait", async () => {
    const error = await runtime().answerChoices(BOOK.id, { ...ANSWER, setId: "choices-old" }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/no longer open/i);
    expect(saved().authorChoices?.id).toBe(SET.id);
  });

  it("is refused for an option the question does not have", async () => {
    await expect(runtime().answerChoices(BOOK.id, { setId: SET.id, answers: [{ questionId: "q1", optionId: "o9" }] })).rejects.toThrow();
    expect(saved().authorChoices?.id).toBe(SET.id);
  });
});

describe("the answer to the choices of a book that runs on the personal server", () => {
  beforeEach(() => {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [SERVER_BOOK], aiIntegrations: [{ id: "ai-1" } as never], personalServer: CONNECTION } });
  });

  it("goes through the typed client, and the page has the snapshot the server answers", async () => {
    const server = serverWith();
    const runtime = new BrowserAutopilotRuntime({ channel: () => null, connect: server.connect as never });
    const answer: AuthorChoicesAnswer = { setId: SET.id, answers: [{ questionId: "q1", text: "Nobody knows." }] };
    await runtime.answerChoices(BOOK.id, answer);
    expect(server.calls).toContainEqual(["answerChoices", BOOK.id, answer]);
    expect(useAutopilotStore.getState().views[BOOK.id].snapshot?.state?.authorChoices ?? null).toBeNull();
    expect(useAutopilotStore.getState().views[BOOK.id].snapshot?.state?.status).toBe("paused");
  });

  it("keeps the code of the server when the set is closed (409 choices_closed)", async () => {
    const server = serverWith();
    const runtime = new BrowserAutopilotRuntime({ channel: () => null, connect: server.connect as never });
    const error = await runtime.answerChoices(BOOK.id, { setId: "choices-old", answers: [] }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ServerRequestError);
    expect((error as ServerRequestError).code).toBe("choices_closed");
  });
});
