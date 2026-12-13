import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseMarkdown, readEditorialRun, type AiPort, type AiRequest } from "narrarium-engine";
import { createFakeAutopilotAi } from "narrarium-engine/testing";

// The Copilot's tools of the environments that spend AI credits or choose between versions (§8, §10): each proposes a card, and once confirmed calls the
// SAME service as the page — the launcher's editorial runs (created in the book, carried out by the autopilot of the tab), the Ghostwriter's point request
// (`requestGhostwriterProposal`, one call per scene, a proposal beside the text), the comparison's keep/use (no AI), the Director's blind choice (one call).
// The book is a real local working copy; the engine's client of the app is the engine's fake provider; the Copilot's turn comes from a fake endpoint.

const mocks = vi.hoisted(() => ({
  ai: null as unknown as AiPort & { calls: AiRequest[] },
  runtime: { start: vi.fn(async (_bookId: string, _options: unknown) => undefined), describeError: (error: unknown) => String(error) },
}));
vi.mock("@/autopilot/browserAi", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/autopilot/browserAi")>()), createBrowserAi: () => mocks.ai }));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));

import i18n from "@/i18n";
import { ENVIRONMENT_TOOLS } from "@/assistant/environment/registry";
import { runAssistantPrompt } from "@/assistant/service";
import { executeEnvironmentAction, type EnvironmentAction } from "@/assistant/environment/execute";
import type { LoadedWriterContext } from "@/assistant/context";
import type { AssistantMessage } from "@/assistant/store";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { setAiOperationAccountScope } from "@/assistant/accountScopedOperation";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { DEFAULT_SETTINGS, type AppSettings } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

type Turn = { reply?: string; calls?: Array<{ tool: string; args?: unknown }> };
const provider = { turns: [] as Turn[] };

/** The engine's fake provider answers every call of the app by its function: the Copilot's turn, the Director's choice, the Ghostwriter's scene. */
function fakeAi() {
  return createFakeAutopilotAi({
    answer: (request) => {
      if (request.json?.name === "copilot_turn") {
        const turn = provider.turns.shift() ?? { reply: "", calls: [] };
        return { reply: turn.reply ?? "", calls: turn.calls ?? [] };
      }
      if (request.json?.name === "director_version_choice") return { choice: "needs_author", rationale: "Both keep the gate; the author must choose the tone.", strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: false };
      if (request.json?.name === "ghostwriter_scene") return { prose: PROSE, summary: "Mira reaches the gate before the tide; nobody opens." };
      return undefined;
    },
  });
}

const calls = (capability: string) => mocks.ai.calls.filter((call) => call.capability === capability);

const settings = {
  ...DEFAULT_SETTINGS,
  ui: { ...DEFAULT_SETTINGS.ui, language: "en" },
  aiIntegrations: [{ id: "fake", name: "Fake", provider: "openai", endpoint: "https://fake.test/v1", apiKey: "sk-fake-0123456789abcdef", streamMode: "off", chatModels: [{ id: "fake-model", name: "fake-model", capabilities: ["default", "copilot", "director", "autopilot", "ghostwriter"], supportsToolCalls: true }] }],
  taskRouting: {
    copilot: { primary: { integrationId: "fake", model: "fake-model" }, fallbacks: [] },
    director: { primary: { integrationId: "fake", model: "fake-model" }, fallbacks: [] },
    autopilot: { primary: { integrationId: "fake", model: "fake-model" }, fallbacks: [] },
    ghostwriter: { primary: { integrationId: "fake", model: "fake-model" }, fallbacks: [] },
  },
} as AppSettings;

const SLUG = "001-gate";
const UID1 = "ch-gate0000001";
const UID2 = "ch-storm000002";
const FINAL = `chapters/${SLUG}/001-arrival.md`;
const DRAFT = `drafts/${SLUG}/001-arrival.md`;
const FINAL_FILE = `---\ntype: paragraph\nid: paragraph:${SLUG}:001-arrival\nchapter: chapter:${SLUG}\nnumber: 1\ntitle: Arrival\nsummary: Mira arrives at the gate.\n---\n\nMira walks to the gate.\n`;
const DRAFT_FILE = `---\ntype: paragraph-draft\nchapter: chapter:${SLUG}\nnumber: 1\ntitle: Arrival\n---\n\nmira runs, the tide behind her, she hammers on the gate, nobody\n`;
const instruction = (id: string, uid: string, label: string, text: string) => [`  - id: ${id}`, "    scope: chapter", `    target: chapter:${uid}`, `    label: ${label}`, `    text: ${text}`, "    status: active", "    by: author", "    created: 2026-12-01T10:00:00.000Z", "    updated: 2026-12-01T10:00:00.000Z", "    rev: 1"].join("\n");
const FILES = [
  { path: "outline/chapters/001.md", content: `---\nuid: ${UID1}\ntitle: The Gate\n---\n\nMira comes home and finds the gate shut.\n` },
  { path: "outline/chapters/002.md", content: `---\nuid: ${UID2}\ntitle: The Storm\n---\n\nThe harbor takes a wave.\n` },
  { path: `chapters/${SLUG}/chapter.md`, content: `---\ntype: chapter\nid: chapter:${SLUG}\nnumber: 1\ntitle: The Gate\nuid: ${UID1}\n---\n\n# The Gate\n` },
  { path: FINAL, content: FINAL_FILE },
  { path: DRAFT, content: DRAFT_FILE },
  { path: "editorial/instructions.md", content: ["---", "type: instructions", "id: editorial:instructions", "instructions:", instruction("in-001", UID1, "Chapter 1 — The Gate", "Mira never raises her voice."), instruction("in-002", UID2, "Chapter 2 — The Storm", "The storm is told in the present tense."), "---", ""].join("\n") },
];
const PROSE = "The tide was at her heels when Mira reached the gate. She knocked, quietly. Nobody came.";

let book: LocalFirstBook;
const store = () => createBrowserBookStore(book.book, book.branch);
const read = async (path: string) => (await store().read(path))?.content ?? null;

function ask(prompt: string, route: LoadedWriterContext["route"] = { kind: "book-writing", bookId: book.book.id }): Promise<AssistantMessage> {
  const context = { route, book: book.book, structure: book.structure, chapter: book.structure.chapters[0] ?? null, paragraph: null, title: "Writing", summary: "", availableFiles: [], relevantFiles: [], loadedFilePaths: [], noteTargetPath: "notes.md", branch: book.branch, branchReady: true } as LoadedWriterContext;
  return runAssistantPrompt({ prompt, context, settings, book: book.book, branch: book.branch, token: book.token, history: [], compactSummary: "", compactedMessageCount: 0, attachments: [], accountScope: localWorkspaceScope() });
}

async function propose(call: { tool: string; args: unknown }, prompt = "Do it"): Promise<EnvironmentAction> {
  provider.turns = [{ reply: "Here is the proposal.", calls: [call] }];
  const message = await ask(prompt);
  expect(message.action?.kind, message.text).toBe("confirm-environment-action");
  return message.action as EnvironmentAction;
}

const confirm = (action: EnvironmentAction) => executeEnvironmentAction({ action, book: book.book, branch: book.branch, settings, accountScope: localWorkspaceScope(), italian: false });

beforeEach(async () => {
  await resetLocalWorkspace();
  await i18n.changeLanguage("en");
  book = await createLocalOnlyBook("The Glass Harbor", FILES);
  // The app's AI calls belong to the workspace they were made in (the panel passes it): the tests' workspace is the active one, as in the app.
  setAiOperationAccountScope(localWorkspaceScope());
  provider.turns = [];
  mocks.runtime.start.mockClear();
  mocks.ai = fakeAi();
});

afterEach(() => vi.unstubAllGlobals());

describe("a scoped editorial run from the chat", () => {
  it("proposes one run per chapter with the room of the book, and once confirmed creates them through the engine and starts them once", async () => {
    const action = await propose({ tool: "start-editorial-run", args: { preset: "chapter-design", chapters: [1, 2], mode: "refine", rounds: 1, objective: "Sharpen the ending.", provocateurs: ["devils-advocate", "nobody-here"] } });
    expect(action.preview.lines.slice(0, 2)).toEqual([expect.stringContaining("Chapter 1"), expect.stringContaining("Chapter 2")]);
    expect(action.preview.lines).toContain("Objective: Sharpen the ending.");
    expect(action.preview.warnings?.join("\n")).toMatch(/About \d+–\d+ AI calls/);
    // The money of the run is on the card too, as the Studio dialog writes it (or says it cannot be estimated), next to the calls.
    expect(action.preview.warnings?.join("\n")).toMatch(/AI credits|cannot be estimated/);
    expect(action.preview.warnings?.join("\n")).toContain("never written over");
    // What the author named that the room does not have is said, and never called.
    expect(action.preview.warnings?.join("\n")).toContain("nobody-here");
    // B32: the persistent instructions of both chapters, which every agent of the runs reads.
    expect(action.preview.instructions).toEqual(["[in-001 · Chapter 1 — The Gate] Mira never raises her voice.", "[in-002 · Chapter 2 — The Storm] The storm is told in the present tense."]);
    expect((await store().list()).some((entry) => entry.path.startsWith("editorial/runs/"))).toBe(false);
    expect(mocks.runtime.start).not.toHaveBeenCalled();

    const done = await confirm(action);
    expect(done.outcome.status).toBe("done");
    const runs = (await store().list()).map((entry) => entry.path).filter((path) => /^editorial\/runs\/[^/]+\/run\.json$/.test(path));
    expect(runs).toHaveLength(2);
    const states = await Promise.all(runs.map(async (path) => readEditorialRun((await read(path))!, path)));
    expect(states.map((state) => state.config.scope.chapter).sort()).toEqual([1, 2]);
    for (const state of states) {
      expect(state.config).toMatchObject({ preset: "chapter-design", mode: "refine", objective: "Sharpen the ending.", rounds: { count: 1 }, createdBy: "author" });
      expect(state.config.participants.provocateurs).toEqual(["devils-advocate"]);
    }
    // Started once, with both runs, by the autopilot of the tab (the launcher's own way).
    expect(mocks.runtime.start).toHaveBeenCalledTimes(1);
    expect(mocks.runtime.start.mock.calls[0]).toEqual([book.book.id, { editorial: { runs: expect.arrayContaining(states.map((state) => state.config.runId)) } }]);
    // No model was called for the proposal or the start but the Copilot's turn: the runs spend their credits when the autopilot carries them out.
    expect(mocks.ai.calls.filter((call) => call.json?.name !== "copilot_turn")).toHaveLength(0);
  });

  it("never says «never written over» for a policy that is not «never», and says the policy when it is «ask»", async () => {
    const action = await propose({ tool: "start-editorial-run", args: { preset: "chapter-design", chapters: [1], apply: "ask" } });
    const text = [action.preview.title, ...action.preview.lines, ...(action.preview.warnings ?? [])].join("\n");
    expect(text).not.toContain("never written over");
    expect(text).toContain("Apply policy «ask»");
  });

  it("cannot ask for the Director to decide alone or to replace the text: the schema rejects delegate and replace", () => {
    const tool = ENVIRONMENT_TOOLS.find((entry) => entry.id === "start-editorial-run")!;
    for (const apply of ["delegate", "replace"]) expect(tool.schema.safeParse({ preset: "chapter-design", chapters: [1], apply }).success, apply).toBe(false);
    for (const apply of ["never", "ask"]) expect(tool.schema.safeParse({ preset: "chapter-design", chapters: [1], apply }).success, apply).toBe(true);
  });

  it("refuses a run of a chapter preset without chapters, and a configuration the engine refuses, writing nothing", async () => {
    provider.turns = [{ reply: "Starting.", calls: [{ tool: "start-editorial-run", args: { preset: "chapter-design" } }] }, { reply: "It needs the chapters.", calls: [] }];
    const message = await ask("Start a run");
    expect(message.action).toBeUndefined();
    expect((await store().list()).some((entry) => entry.path.startsWith("editorial/runs/"))).toBe(false);
  });
});

describe("the Ghostwriter's proposals from the chat (B21, B25)", () => {
  it("proposes «the consolidated from the draft», and once confirmed asks the Ghostwriter alone, one call per scene, with the chapter's instructions", async () => {
    const action = await propose({ tool: "generate-prose-proposal", args: { chapter: 1, source: "draft", prompt: "Keep it tense." } });
    expect(action.preview.lines).toEqual(["Scene 1: Arrival"]);
    expect(action.preview.instructions).toEqual(["[in-001 · Chapter 1 — The Gate] Mira never raises her voice."]);
    expect(calls("ghostwriter")).toHaveLength(0);
    const done = await confirm(action);
    expect(done.outcome.status, done.outcome.text).toBe("done");
    // The real service: one call of the Ghostwriter's task per scene, from the author's draft, with her prompt and the chapter's persistent instruction (B32).
    expect(calls("ghostwriter")).toHaveLength(1);
    const [call] = calls("ghostwriter");
    expect(call.capability).toBe("ghostwriter");
    expect(call.user).toContain("mira runs, the tide behind her");
    expect(call.user).toContain("Keep it tense.");
    expect(call.user).toContain("Mira never raises her voice.");
    expect(call.user).not.toContain("present tense");
    // A proposal beside the text: neither the final nor the draft changed.
    expect(await read(FINAL)).toBe(FINAL_FILE);
    expect(await read(DRAFT)).toBe(DRAFT_FILE);
    expect((await store().list()).some((entry) => /^editorial\/candidates\/prose\/[^/]+\/candidate\.md$/.test(entry.path))).toBe(true);
  });

  it("uses the proposal only once confirmed, with no AI call, and keeps the replaced text", async () => {
    await confirm(await propose({ tool: "generate-prose-proposal", args: { chapter: 1, source: "draft" } }));
    const before = calls("ghostwriter").length + calls("director").length;
    const manifest = (await store().list()).map((entry) => entry.path).find((path) => path.endsWith("/candidate.md"))!;
    const id = manifest.split("/")[3];
    const compare = await (async () => {
      provider.turns = [{ reply: "Comparing.", calls: [{ tool: "compare-versions", args: { kind: "prose", proposal: id } }] }, { reply: "Scene 1 is rewritten.", calls: [] }];
      return ask("Compare the proposal");
    })();
    expect(compare.text).toContain("Scene 1 is rewritten.");
    const use = await propose({ tool: "decide-proposal", args: { kind: "prose", proposal: id, decision: "use" } });
    expect(use.preview.title).toBe(`Use the proposal ${id}`);
    expect(await read(FINAL)).toBe(FINAL_FILE);
    const done = await confirm(use);
    expect(done.outcome.status, done.outcome.text).toBe("done");
    expect(parseMarkdown((await read(FINAL))!).body.trim()).toBe(PROSE);
    expect(await read(DRAFT)).toBe(DRAFT_FILE);
    expect(calls("ghostwriter").length + calls("director").length).toBe(before);
    expect((await store().list()).some((entry) => entry.path.startsWith(`history/prose/${SLUG}/`))).toBe(true);
  });

  it("keeps the current text with no AI call, the proposal staying to choose later", async () => {
    await confirm(await propose({ tool: "generate-prose-proposal", args: { chapter: 1, source: "draft" } }));
    const before = calls("ghostwriter").length + calls("director").length;
    const manifest = (await store().list()).map((entry) => entry.path).find((path) => path.endsWith("/candidate.md"))!;
    const done = await confirm(await propose({ tool: "decide-proposal", args: { kind: "prose", proposal: manifest.split("/")[3], decision: "keep" } }));
    expect(done.outcome.status).toBe("done");
    expect(await read(FINAL)).toBe(FINAL_FILE);
    expect(parseMarkdown((await read(manifest))!).frontmatter).toMatchObject({ status: "kept_current" });
    expect(calls("ghostwriter").length + calls("director").length).toBe(before);
  });

  it("lets the Director choose with one real call of its route, blind, keeps the choice with the comparison and changes nothing else", async () => {
    await confirm(await propose({ tool: "generate-prose-proposal", args: { chapter: 1, source: "draft" } }));
    const manifest = (await store().list()).map((entry) => entry.path).find((path) => path.endsWith("/candidate.md"))!;
    const before = new Map((await store().list()).map((entry) => [entry.path, entry.hash]));
    const done = await confirm(await propose({ tool: "ask-director", args: { kind: "prose", proposal: manifest.split("/")[3] } }));
    expect(done.outcome).toMatchObject({ status: "done", text: expect.stringContaining("The Director leaves the choice to you: Both keep the gate") });
    expect(calls("director")).toHaveLength(1);
    // Both versions, as the Director reads them (the router's messages).
    const asked = JSON.stringify(calls("director")[0]);
    expect(asked).toContain("Mira walks to the gate.");
    expect(asked).toContain(PROSE);
    // The choice is kept with the comparison (as the page keeps it); nothing else of the book changes.
    const after = new Map((await store().list()).map((entry) => [entry.path, entry.hash]));
    expect([...after].filter(([path]) => !path.startsWith("editorial/comparisons/"))).toEqual([...before]);
    expect(done.changedPaths).toEqual([expect.stringMatching(/^editorial\/comparisons\/cmp-[^/]+\.json$/)]);
    expect(after.has(done.changedPaths[0])).toBe(true);
  });
});

describe("reading the network and the memory from the chat (read only)", () => {
  it("answers in the loop with what it read and proposes nothing", async () => {
    provider.turns = [{ reply: "Reading.", calls: [{ tool: "query-memory", args: { chapter: 1 } }, { tool: "unit-status", args: { level: "design" } }] }, { reply: "The memory is empty; chapter 1 is in progress.", calls: [] }];
    const message = await ask("What does the memory say of chapter 1, and where is the design?");
    expect(message.action).toBeUndefined();
    expect(message.text).toBe("The memory is empty; chapter 1 is in progress.");
  });
});
