import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDEAS_JOURNAL_FILE, applyChangeSet, createChangeSet, designSnapshotChange, parseIdeasJournal, readEditorialRun, recordContributionIdeas, type EditorialChangeSet } from "narrarium-engine";

// The Studio, the Memory view and the Design history from the chat (WP-E): the buttons of the run list (cancel, continue, resume), the restore of a version of the Synopsis and
// the Bible, and the forget / promote / undo of the memory. Each tool only PROPOSES a card with what changes (as it is now and as it will be) and, where it spends money,
// the calls and the amount; nothing is written or called before the author confirms; once confirmed it goes through the page's own functions and the engine. The book is a
// real local working copy.

const mocks = vi.hoisted(() => ({
  runtime: {
    start: vi.fn(async (_bookId: string, _options: unknown) => undefined),
    assertEditorialStartReady: vi.fn(async () => undefined),
    describeError: (error: unknown) => String(error),
  },
}));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));

import i18n from "@/i18n";
import { ENVIRONMENT_TOOLS } from "@/assistant/environment/registry";
import { executeEnvironmentAction, type EnvironmentAction } from "@/assistant/environment/execute";
import { isEnvironmentActionShape } from "@/assistant/environment/ids";
import { controlRunSchema, controlRunTool } from "@/assistant/environment/runControl";
import { memoryChangeSchema, memoryChangeTool } from "@/assistant/environment/memoryChange";
import { restoreDesignSchema } from "@/assistant/environment/designRestore";
import { designEnvironmentTools } from "@/assistant/brainstorm/environment";
import { BRAINSTORM_CATALOGUE } from "@/assistant/scopes/defs/planning";
import { bookEnv } from "@/assistant/pages/registry";
import type { LoadedWriterContext } from "@/assistant/context";
import type { PageEnv } from "@/assistant/pages/types";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { DEFAULT_SETTINGS, type AppSettings } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

const API_KEY = "sk-fake-0123456789abcdef";
const settings = {
  ...DEFAULT_SETTINGS,
  ui: { ...DEFAULT_SETTINGS.ui, language: "en" },
  aiIntegrations: [{ id: "fake", name: "Fake", provider: "openai", endpoint: "https://fake.test/v1", apiKey: API_KEY, streamMode: "off", chatModels: [{ id: "fake-model", name: "fake-model", capabilities: ["default", "copilot", "director", "autopilot", "ghostwriter"], supportsToolCalls: true }] }],
  taskRouting: {
    copilot: { primary: { integrationId: "fake", model: "fake-model" }, fallbacks: [] },
    director: { primary: { integrationId: "fake", model: "fake-model" }, fallbacks: [] },
    autopilot: { primary: { integrationId: "fake", model: "fake-model" }, fallbacks: [] },
    ghostwriter: { primary: { integrationId: "fake", model: "fake-model" }, fallbacks: [] },
  },
} as AppSettings;

const SLUG = "001-gate";
const UID1 = "ch-gate0000001";
const OUTLINE_1 = `---\nuid: ${UID1}\ntitle: The Gate\n---\n\nMira comes home and finds the gate shut.\n`;
const OUTLINE_1_LATER = `---\nuid: ${UID1}\ntitle: The Gate\n---\n\nMira never comes home.\n`;
const BIBLE_THEMES = "---\ntype: bible\n---\n\nThemes: home and tide.\n";
const MIRA = "---\ntype: character\nid: character:mira\nname: Mira\n---\n\nA glassmaker.\n";
const MIRA_AFTER = "---\ntype: character\nid: character:mira\nname: Mira\n---\n\nA glassblower.\n";
const FILES = [
  { path: "outline/chapters/001.md", content: OUTLINE_1 },
  { path: "bible/themes.md", content: BIBLE_THEMES },
  { path: `chapters/${SLUG}/chapter.md`, content: `---\ntype: chapter\nid: chapter:${SLUG}\nnumber: 1\ntitle: The Gate\nuid: ${UID1}\n---\n\n# The Gate\n` },
  { path: `chapters/${SLUG}/001-arrival.md`, content: `---\ntype: paragraph\nid: paragraph:${SLUG}:001-arrival\nchapter: chapter:${SLUG}\nnumber: 1\ntitle: Arrival\nsummary: Mira arrives.\n---\n\nMira walks to the gate.\n` },
  { path: "characters/mira.md", content: MIRA },
];

let book: LocalFirstBook;
const store = () => createBrowserBookStore(book.book, book.branch);
const read = async (path: string) => (await store().read(path))?.content ?? null;
const paths = async () => (await store().list()).map((entry) => entry.path).sort();

function env(prompt = "do it"): PageEnv {
  const context = { route: { kind: "book-outline", bookId: book.book.id, view: "studio" }, book: book.book, structure: book.structure, chapter: null, paragraph: null, title: "Studio", summary: "", availableFiles: [], relevantFiles: [], loadedFilePaths: [], noteTargetPath: "notes.md", branch: book.branch, branchReady: true } as unknown as LoadedWriterContext;
  return bookEnv({ context, settings, book: book.book, branch: book.branch, token: book.token, prompt, accountScope: localWorkspaceScope() })!;
}

const tool = (id: string) => ENVIRONMENT_TOOLS.find((entry) => entry.id === id)!;
type Outcome = Awaited<ReturnType<(typeof ENVIRONMENT_TOOLS)[number]["run"]>>;
const proposal = (outcome: Outcome): EnvironmentAction => {
  expect(outcome.kind, outcome.text).toBe("proposal");
  const action = (outcome as { message: { action?: EnvironmentAction } }).message.action!;
  expect(action.kind).toBe("confirm-environment-action");
  expect(isEnvironmentActionShape(action)).toBe(true);
  return action;
};
const confirm = (action: EnvironmentAction) => executeEnvironmentAction({ action, book: book.book, branch: book.branch, settings, accountScope: localWorkspaceScope(), italian: false });
const cardText = (action: EnvironmentAction) => [action.preview.title, ...action.preview.lines, ...(action.preview.warnings ?? []), ...(action.preview.changes ?? []).flatMap((change) => [change.label, change.before, change.after])].join("\n");

/** A run of the Studio made as the Copilot makes one: proposed, confirmed, in the book and queued (the runtime is a double that starts nothing). */
async function startedRun(args: Record<string, unknown> = { preset: "chapter-design", chapters: [1], rounds: 1, objective: "Sharpen the ending." }): Promise<string> {
  const before = new Set(await paths());
  const done = await confirm(proposal(await tool("start-editorial-run").run(args as never, env())));
  expect(done.outcome.status, done.outcome.text).toBe("done");
  const added = (await paths()).filter((path) => !before.has(path) && /^editorial\/runs\/[^/]+\/run\.json$/.test(path));
  expect(added).toHaveLength(1);
  mocks.runtime.start.mockClear();
  return /^editorial\/runs\/([^/]+)\//.exec(added[0])![1];
}

/** Rewrites the status of a run in the book, as another tab or the autopilot would have left it. */
async function setStatus(runId: string, status: string) {
  const path = `editorial/runs/${runId}/run.json`;
  const file = (await store().read(path))!;
  const state = JSON.parse(file.content);
  state.status = status;
  await store().commit([{ path, content: `${JSON.stringify(state, null, 2)}\n`, expectedHash: file.hash }], "Another tab");
}

const statusOf = async (runId: string) => readEditorialRun((await read(`editorial/runs/${runId}/run.json`))!, `editorial/runs/${runId}/run.json`).status;

beforeEach(async () => {
  await resetLocalWorkspace();
  await i18n.changeLanguage("en");
  book = await createLocalOnlyBook("The Glass Harbor", FILES);
  mocks.runtime.start.mockClear();
});

afterEach(() => vi.unstubAllGlobals());

describe("controlling a Studio run from the chat", () => {
  it("proposes to cancel a run with the run as it is now and as it will be, writes nothing before the author confirms, and cancels it once confirmed", async () => {
    const runId = await startedRun();
    const before = await read(`editorial/runs/${runId}/run.json`);
    const action = proposal(await tool("control-run").run({ run: runId, action: "cancel" } as never, env()));
    expect(action.tool).toBe("control-run");
    expect(action.preview.changes).toEqual([{ label: "Status of the run", before: "Waiting to start", after: expect.stringContaining("cancelled") }]);
    expect(cardText(action)).toContain("what it made so far stays in the book");
    // Cancelling spends nothing: no calls and no money on the card.
    expect(cardText(action)).not.toMatch(/AI calls|AI credits/);
    expect(await read(`editorial/runs/${runId}/run.json`)).toBe(before);
    expect(await statusOf(runId)).toBe("queued");

    const done = await confirm(action);
    expect(done.outcome.status, done.outcome.text).toBe("done");
    expect(await statusOf(runId)).toBe("cancelled");
    expect(done.changedPaths).toEqual([`editorial/runs/${runId}/run.json`]);
    // The chapters, the Synopsis and the canon were not touched.
    expect(await read("outline/chapters/001.md")).toBe(OUTLINE_1);
  });

  it("proposes to carry a run on with the calls and the money of the run at the most, and hands it to the autopilot only once confirmed", async () => {
    const runId = await startedRun();
    const action = proposal(await tool("control-run").run({ run: runId, action: "continue" } as never, env()));
    const text = cardText(action);
    expect(text).toMatch(/About \d+–\d+ AI calls for the whole run/);
    expect(text).toMatch(/AI credits|cannot be estimated/);
    expect(text).toContain("the book is not written over");
    expect(text).not.toContain(API_KEY);
    expect(mocks.runtime.start).not.toHaveBeenCalled();

    const done = await confirm(action);
    expect(done.outcome.status, done.outcome.text).toBe("done");
    expect(mocks.runtime.assertEditorialStartReady).toHaveBeenCalled();
    expect(mocks.runtime.start).toHaveBeenCalledTimes(1);
    expect(mocks.runtime.start.mock.calls[0]?.[1]).toEqual({ editorial: { runs: [runId] } });
  });

  it("resumes a paused run: the status goes back to queued and the autopilot is asked to go on, only after the confirmation", async () => {
    const runId = await startedRun();
    await setStatus(runId, "paused");
    const action = proposal(await tool("control-run").run({ run: runId, action: "resume" } as never, env()));
    expect(action.preview.changes?.[0]).toMatchObject({ before: "Paused", after: expect.stringContaining("resumed") });
    expect(await statusOf(runId)).toBe("paused");
    expect(mocks.runtime.start).not.toHaveBeenCalled();
    const done = await confirm(action);
    expect(done.outcome.status, done.outcome.text).toBe("done");
    expect(await statusOf(runId)).not.toBe("paused");
    expect(mocks.runtime.start).toHaveBeenCalledTimes(1);
  });

  it("refuses what the run cannot be asked: an unknown run, an ended run, a run that is not paused", async () => {
    const runId = await startedRun();
    expect((await tool("control-run").run({ run: "run-nothere1", action: "cancel" } as never, env())).kind).toBe("refused");
    const notPaused = await tool("control-run").run({ run: runId, action: "resume" } as never, env());
    expect(notPaused.kind).toBe("refused");
    expect(notPaused.text).toContain("cannot be resumed");
    await setStatus(runId, "cancelled");
    for (const action of ["cancel", "continue", "resume"]) {
      const outcome = await tool("control-run").run({ run: runId, action } as never, env());
      expect(outcome.kind, action).toBe("refused");
      expect(outcome.text).toContain("Cancelled");
    }
  });

  it("refuses again when the run moved on between the proposal and the confirmation, and writes nothing", async () => {
    const runId = await startedRun();
    const action = proposal(await tool("control-run").run({ run: runId, action: "continue" } as never, env()));
    await setStatus(runId, "failed");
    const done = await confirm(action);
    expect(done.outcome.status).toBe("refused");
    expect(mocks.runtime.start).not.toHaveBeenCalled();
  });

  it("does not run when the tool is turned off in Settings", async () => {
    const runId = await startedRun();
    const off = { ...settings, copilotTools: { ...settings.copilotTools, toolOverrides: { "control-run": { enabled: false } } } } as unknown as AppSettings;
    const outcome = await tool("control-run").run({ run: runId, action: "cancel" } as never, { ...env(), settings: off });
    expect(outcome.kind).toBe("refused");
    expect(outcome.text).toContain("turned off");
  });

  it("is checked strictly: no extra field, a known action, a plain run id; and has no field for the author's consent", () => {
    expect(controlRunSchema.safeParse({ run: "run-abc12345", action: "cancel" }).success).toBe(true);
    for (const bad of [{ run: "run-abc12345", action: "delete" }, { run: "../x", action: "cancel" }, { run: "run-abc12345", action: "cancel", apply: "delegate" }, { run: "run-abc12345", action: "continue", directorMayApprove: true }]) expect(controlRunSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    expect(JSON.stringify(Object.keys(controlRunSchema.shape))).not.toMatch(/apply|consent|approve|delegate/i);
  });

  it("in Brainstorm controls only the runs of the design: a run that makes prose is refused there, and offered by the Copilot", async () => {
    const proseRun = await startedRun({ preset: "chapter-writing", chapters: [1], rounds: 1 });
    const designRun = await startedRun();
    expect((await controlRunTool(true).run({ run: proseRun, action: "cancel" } as never, env())).text).toContain("Brainstorm controls only runs of the design");
    expect((await controlRunTool(true).run({ run: proseRun, action: "cancel" } as never, env())).kind).toBe("refused");
    expect((await controlRunTool(true).run({ run: designRun, action: "cancel" } as never, env())).kind).toBe("proposal");
    expect((await controlRunTool(false).run({ run: proseRun, action: "cancel" } as never, env())).kind).toBe("proposal");
    const provided = designEnvironmentTools(BRAINSTORM_CATALOGUE, settings).find((entry) => entry.id === "control-run")!;
    expect((await provided.run({ run: proseRun, action: "cancel" } as never, env())).kind).toBe("refused");
  });
});

describe("restoring a version of the Design history from the chat", () => {
  async function saveVersion(at: string) {
    const files = await Promise.all(["outline/chapters/001.md", "bible/themes.md"].map(async (path) => ({ path, content: (await read(path))! })));
    const change = designSnapshotChange(files, { at, reason: "request" })!;
    await store().commit([change], "Save a version");
    return change.path;
  }

  it("says there is no version yet, then lists the versions to name one", async () => {
    expect((await tool("restore-design-version").run({} as never, env())).text).toContain("no version yet");
    await saveVersion("2026-11-02T10:15:00.000Z");
    const listed = await tool("restore-design-version").run({} as never, env());
    expect(listed.kind).toBe("data");
    expect(listed.text).toContain("2026-11-02T10:15:00.000Z");
    expect(listed.text).toContain("saved on request");
  });

  it("proposes every file that would change as it is now and as the version has it, writes nothing before the confirmation, and restores it in one commit that keeps the present first", async () => {
    await saveVersion("2026-11-02T10:15:00.000Z");
    const file = (await store().read("outline/chapters/001.md"))!;
    await store().commit([{ path: "outline/chapters/001.md", content: OUTLINE_1_LATER, expectedHash: file.hash }], "The author rewrites the entry");
    const beforePaths = await paths();
    const action = proposal(await tool("restore-design-version").run({ version: "2026-11-02T10:15:00.000Z" } as never, env()));
    expect(action.preview.lines).toEqual(["outline/chapters/001.md: goes back to the version's text"]);
    expect(action.preview.changes).toEqual([{ label: "outline/chapters/001.md", before: expect.stringContaining("Mira never comes home."), after: expect.stringContaining("Mira comes home and finds the gate shut.") }]);
    expect(cardText(action)).toContain("kept as a version of their own");
    expect(cardText(action)).toContain("No AI is called");
    expect(await read("outline/chapters/001.md")).toBe(OUTLINE_1_LATER);
    expect(await paths()).toEqual(beforePaths);

    const done = await confirm(action);
    expect(done.outcome.status, done.outcome.text).toBe("done");
    expect(await read("outline/chapters/001.md")).toBe(OUTLINE_1);
    // The files as they were before the restore are a version of their own, so the restore can be taken back; the chapters of the book are untouched.
    const kept = (await paths()).filter((path) => path.startsWith("history/design/") && path.endsWith("-restore.json"));
    expect(kept).toHaveLength(1);
    expect(JSON.parse((await read(kept[0]))!).files["outline/chapters/001.md"]).toBe(OUTLINE_1_LATER);
    expect(await read(`chapters/${SLUG}/chapter.md`)).toContain("# The Gate");
  });

  it("refuses a version that is not there and a version the files already are, and has no field but the version", async () => {
    await saveVersion("2026-11-02T10:15:00.000Z");
    expect((await tool("restore-design-version").run({ version: "2020-01-01T00:00:00.000Z" } as never, env())).kind).toBe("refused");
    const same = await tool("restore-design-version").run({ version: "2026-11-02T10:15:00.000Z" } as never, env());
    expect(same.kind).toBe("refused");
    expect(same.text).toContain("nothing to restore");
    expect(restoreDesignSchema.safeParse({ version: "x", force: true }).success).toBe(false);
  });
});

describe("changing the editorial memory from the chat", () => {
  const ENTRY = { id: "c-ledger", run: "run-abc123def456" };
  async function seedJournal(): Promise<{ lighthouse: string; ledger: string }> {
    const text = recordContributionIdeas(null, {
      run: ENTRY.run,
      round: 1,
      by: "editorial",
      target: { kind: "chapter", label: "Chapter 1: The Gate", chapter: 1 },
      ideas: [
        { role: "brainstormer", title: "Lighthouse", idea: "Move the lighthouse to the cape.", why: "It frees the harbor." },
        { role: "brainstormer", title: "Ledger", idea: "Mira finds the ledger under the floor." },
      ],
    }, new Date("2026-11-20T10:00:00.000Z"));
    await store().commit([{ path: IDEAS_JOURNAL_FILE, content: text, expectedHash: null }], "Seed the memory");
    const ideas = parseIdeasJournal(text).entries.flatMap((entry) => entry.ideas);
    return { lighthouse: ideas.find((idea) => idea.title === "Lighthouse")!.id, ledger: ideas.find((idea) => idea.title === "Ledger")!.id };
  }
  const ideasNow = async () => parseIdeasJournal((await read(IDEAS_JOURNAL_FILE)) ?? "").entries.flatMap((entry) => entry.ideas.map((idea) => idea.title));

  it("proposes to forget a record with its text and why, writes nothing before the confirmation, and forgets only that record through the engine, never touching the book memory", async () => {
    const { lighthouse } = await seedJournal();
    const beforePaths = await paths();
    const action = proposal(await tool("propose-memory-change").run({ action: "forget", ids: [lighthouse] } as never, env()));
    const text = cardText(action);
    expect(text).toContain("Move the lighthouse to the cape.");
    expect(text).toContain("Why: It frees the harbor.");
    expect(action.preview.changes?.[0]?.after).toBe("forgotten");
    expect(await ideasNow()).toEqual(["Lighthouse", "Ledger"]);
    expect(await paths()).toEqual(beforePaths);

    const done = await confirm(action);
    expect(done.outcome.status, done.outcome.text).toBe("done");
    expect(await ideasNow()).toEqual(["Ledger"]);
    // The engine's own files of the idea memory only: never memory/ (the machine-kept book memory).
    expect(done.changedPaths.length).toBeGreaterThan(0);
    for (const path of done.changedPaths) expect(path.startsWith("memory/"), path).toBe(false);
    expect((await paths()).filter((path) => path.startsWith("memory/"))).toEqual([]);
  });

  it("refuses a record that is not in the memory, and a request that names the wrong things", async () => {
    await seedJournal();
    expect((await tool("propose-memory-change").run({ action: "forget", ids: ["no-such-idea"] } as never, env())).kind).toBe("refused");
    for (const bad of [{ action: "forget" }, { action: "undo-change-set" }, { action: "promote", ids: ["a", "b"] }, { action: "forget", ids: ["a"], changeSet: "cs-1" }, { action: "undo-change-set", changeSet: "cs-1", ids: ["a"] }, { action: "wipe", ids: ["a"] }, { action: "forget", ids: ["a"], path: "memory/book.md" }]) {
      expect(memoryChangeSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("promotes a record to an editorial run: the card is the run's, with its calls and its money, and nothing is created before the confirmation", async () => {
    const { lighthouse } = await seedJournal();
    const beforePaths = await paths();
    const action = proposal(await tool("propose-memory-change").run({ action: "promote", ids: [lighthouse] } as never, env()));
    expect(action.tool).toBe("start-editorial-run");
    const text = cardText(action);
    expect(text).toContain("From the memory:");
    expect(text).toContain("Move the lighthouse to the cape.");
    expect(text).toMatch(/AI calls/);
    expect(text).toMatch(/AI credits|cannot be estimated/);
    expect(await paths()).toEqual(beforePaths);
    expect(mocks.runtime.start).not.toHaveBeenCalled();
  });

  async function appliedChangeSet(): Promise<EditorialChangeSet> {
    const file = (await store().read("characters/mira.md"))!;
    const cs = createChangeSet({ title: "Mira's trade", reason: "The Director's decision.", source: { runId: ENTRY.run, round: 1 }, items: [{ path: "characters/mira.md", before_hash: file.hash, after: MIRA_AFTER, kind: "canon", refs: ["character:mira"] }] });
    const result = await applyChangeSet(store(), cs, { now: new Date("2026-11-28T08:00:00.000Z"), by: "author" });
    if (result.status !== "applied") throw new Error(`The fixture was not applied: ${result.status}`);
    return cs;
  }

  it("proposes to undo an applied change-set with what comes back, and undoes it through the engine only once confirmed", async () => {
    const cs = await appliedChangeSet();
    const action = proposal(await tool("propose-memory-change").run({ action: "undo-change-set", changeSet: cs.id } as never, env()));
    expect(action.preview.changes).toEqual([{ label: "characters/mira.md", before: "changed by the change-set", after: "back as it was before" }]);
    expect(cardText(action)).toContain("a file changed since is never overwritten");
    expect(await read("characters/mira.md")).toBe(MIRA_AFTER);
    const done = await confirm(action);
    expect(done.outcome.status, done.outcome.text).toBe("done");
    expect(await read("characters/mira.md")).toBe(MIRA);
    // A second undo of the same change-set is refused: it is no longer applied.
    expect((await tool("propose-memory-change").run({ action: "undo-change-set", changeSet: cs.id } as never, env())).kind).toBe("refused");
  });

  it("refuses to undo a change-set whose files changed since, naming the file, and writes nothing", async () => {
    const cs = await appliedChangeSet();
    const file = (await store().read("characters/mira.md"))!;
    await store().commit([{ path: "characters/mira.md", content: "---\ntype: character\nid: character:mira\nname: Mira\n---\n\nEdited by the author.\n", expectedHash: file.hash }], "The author edits");
    const outcome = await tool("propose-memory-change").run({ action: "undo-change-set", changeSet: cs.id } as never, env());
    expect(outcome.kind).toBe("refused");
    expect(outcome.text).toContain("characters/mira.md");
    expect((await tool("propose-memory-change").run({ action: "undo-change-set", changeSet: "cs-unknown" } as never, env())).kind).toBe("refused");
  });

  it("in Brainstorm undoes only a change-set of the Synopsis and the Bible: one that changed canon is refused there", async () => {
    const cs = await appliedChangeSet();
    const outcome = await memoryChangeTool(true).run({ action: "undo-change-set", changeSet: cs.id } as never, env());
    expect(outcome.kind).toBe("refused");
    expect(outcome.text).toContain("Brainstorm does not undo it");
    expect((await memoryChangeTool(false).run({ action: "undo-change-set", changeSet: cs.id } as never, env())).kind).toBe("proposal");
  });
});

describe("the three tools of the Studio, the Memory and the Design history", () => {
  it("are tools of the environments that write only through a confirmed card, listed with the others and offered to Brainstorm", () => {
    for (const id of ["control-run", "restore-design-version", "propose-memory-change"]) {
      expect(ENVIRONMENT_TOOLS.some((entry) => entry.id === id), id).toBe(true);
      expect(BRAINSTORM_CATALOGUE, id).toContain(id);
      expect(designEnvironmentTools(BRAINSTORM_CATALOGUE, settings).some((entry) => entry.id === id), id).toBe(true);
    }
  });

  it("show a card that a session keeps (its shape is valid) and never carry a key, a token or the book's credentials", async () => {
    const runId = await startedRun();
    const actions = [
      proposal(await tool("control-run").run({ run: runId, action: "continue" } as never, env())),
    ];
    for (const action of actions) {
      expect(isEnvironmentActionShape(action)).toBe(true);
      const json = JSON.stringify(action);
      expect(json).not.toContain(API_KEY);
      expect(json).not.toContain(book.token);
    }
  });
});
