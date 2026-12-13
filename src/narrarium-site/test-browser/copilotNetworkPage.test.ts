import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBookStore } from "narrarium-engine/testing";
import { NARRATIVE_THREADS_FILE, newNarrativeThread, newThreadPoint, readNarrativeThreads, serializeNarrativeThreads } from "narrarium-engine";

// The Network with the Copilot: it reads the threads of the book with their points and proposes one reviewed batch of changes to the POINTS — approve or abandon one, say where
// the prose stands, change what it must do, its role, its place or its evidence, add a point. Nothing is written before the author applies the proposal; it never marks a point
// «verified», never writes a thread's own fields, and never carries a key or a token.

const files = vi.hoisted(() => ({ store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore> }));
vi.mock("@/github/githubClient", async (importOriginal) => {
  const { RepositoryError } = await import("@/repository/repositoryError");
  return {
    ...(await importOriginal<typeof import("@/github/githubClient")>()),
    readFileWithSha: vi.fn(async (_token: string, _owner: string, _repo: string, _branch: string, path: string) => {
      const file = await files.store.read(path);
      if (!file) throw new RepositoryError(`${path} was not found.`, "not-found", "read", 404);
      return { content: file.content, sha: file.hash };
    }),
  };
});

import { parseAppRoute, type LoadedWriterContext } from "@/assistant/context";
import { isValidAssistantActionShape } from "@/assistant/actionValidation";
import { loadPageCapability, packsNamedBy, pageIdForPrompt, pageIds } from "@/assistant/pages/registry";
import { networkPage, planThreadPoints, threadPointsSchema, threadsStateText } from "@/assistant/pages/network";
import type { AssistantAction } from "@/assistant/store";
import type { PageEnv } from "@/assistant/pages/types";
import type { BookStructure } from "@/types/book";
import { DEFAULT_SETTINGS, type AppSettings, type BookEntry } from "@/types/settings";

const SECRET = "ZZ-SECRET-MARKER";
const BOOK = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: 2, bookToken: `ghp_${SECRET}`, addedAt: "now" } as BookEntry;
const SETTINGS = { ...DEFAULT_SETTINGS, defaultGitHubToken: `ghp_${SECRET}`, ui: { ...DEFAULT_SETTINGS.ui, language: "en" } } as AppSettings;

const SETUP = newThreadPoint({ id: "p-setup0001", role: "setup", target: "chapter:ch-gate0000001", instruction: "Show the lamp unlit." });
const PAYOFF = newThreadPoint({ id: "p-payoff001", role: "payoff", target: "chapter:ch-storm000002", instruction: "Light the lamp." });
const THREADS = [
  newNarrativeThread({ title: "The unlit lamp", kind: "mystery", points: [SETUP, PAYOFF] }, []),
  newNarrativeThread({ title: "The ledger", kind: "promise" }, [{ id: "t-001" }]),
];
const FILE = serializeNarrativeThreads({ threads: THREADS, notes: "Notes of the author." });
const CHAPTERS: Record<number, string> = { 1: "chapter:ch-gate0000001", 2: "chapter:ch-storm000002", 3: "chapter:ch-tide00000003" };
const chapterRef = (number: number) => CHAPTERS[number] ?? null;

function env(): PageEnv {
  const structure = { title: "The Glass Harbor", language: "en", chapters: [], researchFiles: [], characters: [], locations: [], factions: [], items: [], secrets: [], timelines: [], readerPersonas: [], readerEvaluationFiles: [] } as unknown as BookStructure;
  const context = { route: parseAppRoute("/app/books/book-1/planning/network"), book: BOOK, structure, chapter: null, paragraph: null, title: "Network", summary: "", availableFiles: [], relevantFiles: [], loadedFilePaths: [], noteTargetPath: null, branch: "main", branchReady: true } as unknown as LoadedWriterContext;
  return { settings: SETTINGS, book: BOOK, branch: "main", token: `ghp_${SECRET}`, structure, context, prompt: "x", italian: false, view: null, accountScope: null };
}

const run = (id: string, args: unknown, over: Partial<PageEnv> = {}) => networkPage.tools.find((entry) => entry.id === id)!.run(args as never, { ...env(), ...over }) as Promise<{ kind: string; text: string; message?: { text: string; action: Extract<AssistantAction, { kind: "apply-file-updates" }> } }>;
const pointsOf = (content: string, thread: string) => readNarrativeThreads(content).value.threads.find((entry) => entry.id === thread)!.points;

beforeEach(() => {
  files.store = new MemoryBookStore({ [NARRATIVE_THREADS_FILE]: FILE });
});

describe("the Network page's contract with the Copilot", () => {
  it("is a pack with a loader whose tools are one read and one proposal, found by the words of the author", async () => {
    expect(pageIds()).toContain("network");
    const loaded = await loadPageCapability("network");
    expect(loaded.id).toBe("network");
    expect(networkPage.tools.map((entry) => [entry.id, Boolean(entry.writes)])).toEqual([["read_threads", false], ["propose_thread_points", true]]);
    expect(pageIdForPrompt("abandon the second point of the thread about the lamp")).toBe("network");
    expect(pageIdForPrompt("change the profile of the director")).not.toBe("network");
    expect(pageIdForPrompt("approve the thread points of the ledger")).toBe("network");
    expect(packsNamedBy("mark the points of the narrative threads as approved")).toContain("network");
  });

  it("shows the threads with their points, and no key or token", async () => {
    const text = (await run("read_threads", {})).text;
    expect(text).toContain("t-001 · The unlit lamp");
    expect(text).toContain("p-setup0001 · setup · chapter:ch-gate0000001 · design approved · prose not_written");
    expect(text).toContain("Show the lamp unlit.");
    expect(text).not.toContain(SECRET);
    expect((await run("read_threads", { thread: "The ledger" })).text).toContain("t-002 · The ledger");
    expect((await run("read_threads", { thread: "nothing" })).kind).toBe("refused");
    expect(threadsStateText("not: [valid")).toContain("cannot be read whole");
  });
});

describe("a reviewed batch of changes to the points of the threads", () => {
  it("proposes to abandon one point and approve another: a row for each as it is now and as it would be, the file as it should be written, and nothing written before it is applied", async () => {
    const outcome = await run("propose_thread_points", { edit: [{ thread: "t-001", point: "p-setup0001", set: { designStatus: "abandoned" } }, { thread: "The unlit lamp", point: "p-payoff001", set: { designStatus: "proposed", instruction: "Light the lamp at dawn." } }] });
    expect(outcome.kind, outcome.text).toBe("proposal");
    const action = outcome.message!.action;
    expect(isValidAssistantActionShape(action)).toBe(true);
    expect(action.review?.page).toBe("network");
    expect(action.review?.rows.map((row) => [row.id, row.change, row.fields])).toEqual([["p-setup0001", "edited", ["designStatus"]], ["p-payoff001", "edited", ["designStatus", "instruction"]]]);
    expect(action.review?.rows[0]).toMatchObject({ from: expect.stringContaining("design approved"), to: expect.stringContaining("design abandoned") });
    expect(action.updates.map((update) => update.path)).toEqual([NARRATIVE_THREADS_FILE]);
    const content = action.updates[0].content!;
    expect(pointsOf(content, "t-001").map((point) => [point.id, point.designStatus, point.instruction])).toEqual([["p-setup0001", "abandoned", "Show the lamp unlit."], ["p-payoff001", "proposed", "Light the lamp at dawn."]]);
    // The thread's own fields and the author's notes stay as they were.
    const thread = readNarrativeThreads(content).value.threads[0];
    expect(thread).toMatchObject({ id: "t-001", title: "The unlit lamp", kind: "mystery", status: "open" });
    expect(readNarrativeThreads(content).value.notes).toContain("Notes of the author.");
    expect((await files.store.read(NARRATIVE_THREADS_FILE))?.content).toBe(FILE);
    expect(JSON.stringify(action)).not.toContain(SECRET);
  });

  it("never marks a point verified, never writes a thread's own fields, and takes no key, id or consent", () => {
    expect(threadPointsSchema.safeParse({ edit: [{ thread: "t-001", point: "p-setup0001", set: { proseStatus: "verified" } }] }).success).toBe(false);
    expect(threadPointsSchema.safeParse({ edit: [{ thread: "t-001", point: "p-setup0001", set: { proseStatus: "to_verify" } }] }).success).toBe(true);
    for (const set of [{ title: "New" }, { status: "resolved" }, { id: "p-new" }, { threads: ["t-002"] }, {}]) expect(threadPointsSchema.safeParse({ edit: [{ thread: "t-001", point: "p-setup0001", set }] }).success, JSON.stringify(set)).toBe(false);
    expect(threadPointsSchema.safeParse({ edit: [], upgrade: true }).success).toBe(false);
  });

  it("moves a point to another chapter, sets its evidence (a changed quote loses the old fingerprint) and adds a point, by the chapters the book has", () => {
    const withEvidence = serializeNarrativeThreads({ threads: [{ ...THREADS[0], points: [{ ...SETUP, evidence: { quote: "The lamp was dark.", ref: SETUP.target, textHash: "abc", verifiedAt: "2026-11-01T10:00:00.000Z" } }, PAYOFF] }, THREADS[1]], notes: "" });
    const plan = planThreadPoints({ raw: withEvidence, args: { edit: [{ thread: "t-001", point: "p-setup0001", set: { chapter: 3, quote: "The lamp stood dark." } }], add: [{ thread: "t-002", role: "clue", chapter: 2, instruction: "The ledger is mentioned." }] }, chapterRef, italian: false });
    expect(plan.problems).toEqual([]);
    expect(plan.rows.map((row) => [row.change, row.fields])).toEqual([["edited", ["target", "evidence"]], ["created", ["role", "target", "instruction"]]]);
    const moved = pointsOf(plan.content!, "t-001")[0];
    expect(moved.target).toBe("chapter:ch-tide00000003");
    expect(moved.evidence).toMatchObject({ quote: "The lamp stood dark.", ref: "chapter:ch-tide00000003" });
    expect(moved.evidence?.textHash).toBeUndefined();
    expect(moved.evidence?.verifiedAt).toBeUndefined();
    const added = pointsOf(plan.content!, "t-002");
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ role: "clue", target: "chapter:ch-storm000002", designStatus: "approved", proseStatus: "not_written", instruction: "The ledger is mentioned." });
    // An empty quote takes the evidence away.
    expect(pointsOf(planThreadPoints({ raw: withEvidence, args: { edit: [{ thread: "t-001", point: "p-setup0001", set: { quote: "" } }] }, chapterRef, italian: false }).content!, "t-001")[0].evidence).toBeUndefined();
  });

  it("says what it could not do (an unknown thread, point or chapter) in the language of the author, and proposes nothing when nothing changes", () => {
    const plan = planThreadPoints({ raw: FILE, args: { edit: [{ thread: "nope", point: "p-1", set: { designStatus: "approved" } }, { thread: "t-001", point: "p-none", set: { designStatus: "approved" } }, { thread: "t-001", point: "p-setup0001", set: { chapter: 99 } }, { thread: "t-001", point: "p-setup0001", set: { designStatus: "approved" } }] }, chapterRef, italian: true });
    expect(plan.content).toBeNull();
    expect(plan.rows).toEqual([]);
    expect(plan.problems).toEqual(["Nessun filo unico si chiama «nope».", "Il filo t-001 non ha il punto p-none.", "Il libro non ha il capitolo 99."]);
  });

  it("is refused, in code, when the threads file cannot be read whole: it is never written over", async () => {
    files.store = new MemoryBookStore({ [NARRATIVE_THREADS_FILE]: "---\nthreads: [broken\n---\n" });
    const outcome = await run("propose_thread_points", { edit: [{ thread: "t-001", point: "p-setup0001", set: { designStatus: "abandoned" } }] });
    expect(outcome.kind).toBe("refused");
    expect(outcome.text).toContain("cannot be read whole");
  });

  it("is refused when the author turned «Change This Page» off for the Copilot", async () => {
    const off = { ...SETTINGS, copilotTools: { ...SETTINGS.copilotTools, toolOverrides: { "edit-page": { enabled: false } } } } as AppSettings;
    const outcome = await run("propose_thread_points", { edit: [{ thread: "t-001", point: "p-setup0001", set: { designStatus: "abandoned" } }] }, { settings: off });
    expect(outcome.kind).toBe("refused");
  });
});
