import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { consolidateUnits, consolidationBaselinePath, designUnits, parseOutline, readConsolidationLedger, readInstructions } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import i18n from "@/i18n";
import { runAssistantPrompt } from "@/assistant/service";
import { sourceRevisionFromFiles, validateAssistantAction } from "@/assistant/actionValidation";
import { assistantActionToolId } from "@/assistant/toolPolicy";
import { isCopilotToolIdEnabled } from "@/assistant/tools/registry";
import { executeEnvironmentAction, type EnvironmentAction } from "@/assistant/environment/execute";
import { fileRevisions } from "@/assistant/environment/book";
import type { LoadedWriterContext } from "@/assistant/context";
import type { AssistantMessage } from "@/assistant/store";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { DEFAULT_SETTINGS, type AppSettings, type ChatModel } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

// The Copilot's tools of the three environments (mandate 2 §10, B32): on a real local working copy, with a fake provider behind the real AI router. A tool
// that writes only PROPOSES (a card to confirm, nothing written), is bound to its switch in Settings and to the versions of the files it was made on, and
// once confirmed runs through the engine's own services (the same as the pages). Each reads the persistent instructions of its units.

type Turn = { reply?: string; calls?: Array<{ tool: string; args?: unknown }> };
const provider = { turns: [] as Turn[], requests: [] as Array<{ tool?: string; enum?: string[]; system: string; user: string }> };

function stubProvider(): void {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { messages: Array<{ role: string; content: unknown }>; tools?: Array<{ function: { name: string; parameters: { properties: { calls?: { items: { properties: { tool: { enum: string[] } } } } } } } }> };
    const text = (content: unknown) => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (part as { text?: string }).text ?? "").join("") : "");
    const tool = body.tools?.[0]?.function;
    provider.requests.push({ tool: tool?.name, enum: tool?.parameters.properties.calls?.items.properties.tool.enum, system: text(body.messages.find((message) => message.role === "system")?.content), user: text([...body.messages].reverse().find((message) => message.role === "user")?.content) });
    const turn = provider.turns.shift() ?? { reply: "", calls: [] };
    const message = tool
      ? { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: tool.name, arguments: JSON.stringify({ reply: turn.reply ?? "", calls: turn.calls ?? [] }) } }] }
      : { role: "assistant", content: turn.reply ?? "" };
    return new Response(JSON.stringify({ id: "x", object: "chat.completion", model: "fake-model", usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }, choices: [{ index: 0, finish_reason: tool ? "tool_calls" : "stop", message }] }), { status: 200, headers: { "content-type": "application/json" } });
  }));
}

function settingsWith(model: Partial<ChatModel> = {}, overrides: Record<string, { enabled: boolean }> = {}): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    ui: { ...DEFAULT_SETTINGS.ui, language: "en" },
    copilotTools: { schemaVersion: 1, toolOverrides: overrides },
    aiIntegrations: [{ id: "fake", name: "Fake", provider: "openai", endpoint: "https://fake.test/v1", apiKey: "sk-fake-0123456789abcdef", streamMode: "off", chatModels: [{ id: "fake-model", name: "fake-model", capabilities: ["default", "copilot"], supportsToolCalls: true, ...model }] }],
    taskRouting: { copilot: { primary: { integrationId: "fake", model: "fake-model" }, fallbacks: [] } },
  } as AppSettings;
}

const UID1 = "ch-arrival00001";
const UID2 = "ch-storm000002";
const entry = (uid: string, title: string, body: string) => `---\nuid: ${uid}\ntitle: ${title}\n---\n\n${body}\n`;
const INSTRUCTIONS = [
  "---",
  "type: instructions",
  "id: editorial:instructions",
  "title: Persistent instructions",
  "instructions:",
  "  - id: in-001",
  "    scope: chapter",
  `    target: chapter:${UID1}`,
  "    label: Chapter 1 — Arrival",
  "    text: Mira never raises her voice.",
  "    status: active",
  "    by: author",
  "    created: 2026-12-01T10:00:00.000Z",
  "    updated: 2026-12-01T10:00:00.000Z",
  "    rev: 1",
  "  - id: in-002",
  "    scope: chapter",
  `    target: chapter:${UID2}`,
  "    label: Chapter 2 — The Storm",
  "    text: The storm is told in the present tense.",
  "    status: active",
  "    by: author",
  "    created: 2026-12-01T10:00:00.000Z",
  "    updated: 2026-12-01T10:00:00.000Z",
  "    rev: 1",
  "---",
  "",
].join("\n");
const FILES = [
  { path: "outline/book.md", content: "---\ntitle: The Glass Harbor\n---\n\nA harbor town built on glass.\n" },
  { path: "outline/chapters/001.md", content: entry(UID1, "Arrival", "Mira comes home to the harbor.") },
  { path: "outline/chapters/002.md", content: entry(UID2, "The Storm", "The harbor takes a wave.") },
  { path: "editorial/instructions.md", content: INSTRUCTIONS },
];

let book: LocalFirstBook;
const store = () => createBrowserBookStore(book.book, book.branch);
const read = async (path: string) => (await store().read(path))?.content ?? null;

function contextOf(route: LoadedWriterContext["route"] = { kind: "book-outline", bookId: book.book.id, view: "studio" }): LoadedWriterContext {
  return { route, book: book.book, structure: book.structure, chapter: null, paragraph: null, title: "Synopsis", summary: "The Synopsis of the book.", availableFiles: [], relevantFiles: [], loadedFilePaths: [], noteTargetPath: "notes.md", branch: book.branch, branchReady: true };
}

function ask(prompt: string, settings = settingsWith()): Promise<AssistantMessage> {
  return runAssistantPrompt({ prompt, context: contextOf(), settings, book: book.book, branch: book.branch, token: book.token, history: [], compactSummary: "", compactedMessageCount: 0, attachments: [], accountScope: null });
}

function actionOf(message: AssistantMessage): EnvironmentAction {
  expect(message.action?.kind).toBe("confirm-environment-action");
  return message.action as EnvironmentAction;
}

beforeEach(async () => {
  await resetLocalWorkspace();
  await i18n.changeLanguage("en");
  book = await createLocalOnlyBook("The Glass Harbor", FILES);
  provider.turns = [];
  provider.requests = [];
  stubProvider();
});

afterEach(() => vi.unstubAllGlobals());

describe("consolidating from the chat (§10, B03)", () => {
  it("proposes the change with the units and the instructions of the chapter, and writes nothing", async () => {
    provider.turns = [{ reply: "Here is what consolidating chapter 1 does.", calls: [{ tool: "consolidate-units", args: { level: "design", chapters: [1] } }] }];
    const message = await ask("Consolidate chapter 1 of the Synopsis");
    // On the Studio the tool is listed for the model, with its arguments, among the tools of the environments that the page names; the others are found with tools_of.
    expect(provider.requests[0].system).toContain("of the book's environments");
    expect(provider.requests[0].system).toMatch(/- consolidate-units \{"level"/);
    const action = actionOf(message);
    expect(action).toMatchObject({ tool: "consolidate-units", toolId: "consolidate-units", bookId: book.book.id, args: { level: "design", chapters: [1] } });
    expect(action.preview.lines).toEqual(["Chapter 1 — Arrival: will be consolidated"]);
    // B32: the card reads the persistent instructions of ITS unit, not those of the others.
    expect(action.preview.instructions).toEqual(["[in-001 · Chapter 1 — Arrival] Mira never raises her voice."]);
    // The versions it was made on: the ledger (absent) and the entry.
    expect(Object.keys(action.sourceRevisions!).sort()).toEqual(["editorial/consolidation/design.yml", "outline/chapters/001.md"]);
    expect(action.sourceRevisions!["editorial/consolidation/design.yml"]).toBeNull();
    // Nothing is written before the author confirms.
    expect(await read("editorial/consolidation/design.yml")).toBeNull();
    expect(message.text).toContain("Nothing is written until you confirm.");
  });

  it("once confirmed, consolidates through the engine as the Synopsis page does: the record, the baseline, one commit", async () => {
    provider.turns = [{ reply: "Proposed.", calls: [{ tool: "consolidate-units", args: { level: "design", chapters: [1] } }] }];
    const action = actionOf(await ask("Consolidate chapter 1"));
    const done = await executeEnvironmentAction({ action, book: book.book, branch: book.branch, settings: settingsWith(), accountScope: null, italian: false, now: () => new Date("2026-12-02T12:00:00.000Z") });
    expect(done.outcome).toMatchObject({ status: "done", text: "Chapter 1 — Arrival: consolidated" });
    expect(done.changedPaths).toEqual([consolidationBaselinePath("design", `chapter:${UID1}`), "editorial/consolidation/design.yml"].sort());
    const ledger = readConsolidationLedger(await read("editorial/consolidation/design.yml"), "design").value;
    expect(ledger.records).toHaveLength(1);
    expect(ledger.records[0]).toMatchObject({ ref: `chapter:${UID1}`, status: "consolidated", by: "copilot", via: "copilot" });
    // A72: the same input on the engine's own path (the Synopsis page's) gives the same record, but for who did it.
    const reference = new MemoryBookStore(Object.fromEntries(FILES.map((file) => [file.path, file.content])));
    const outline = await parseOutline(FILES.map((file) => ({ path: file.path, content: file.content })));
    const direct = await consolidateUnits(reference, { level: "design", units: designUnits(outline).filter((unit) => unit.chapter === 1), now: "2026-12-02T12:00:00.000Z" });
    const { by: _by, via: _via, history: _history, ...mine } = ledger.records[0];
    const { by: _rby, via: _rvia, history: _rhistory, ...theirs } = direct.ledger.records[0];
    expect(mine).toEqual(theirs);
    expect(await read(ledger.records[0].baseline!.path)).toBe(FILES[1].content);
  });

  it("is refused at confirmation when the entry changed since it was proposed (a stale version)", async () => {
    provider.turns = [{ reply: "Proposed.", calls: [{ tool: "consolidate-units", args: { level: "design", chapters: [1] } }] }];
    const action = actionOf(await ask("Consolidate chapter 1"));
    const valid = async () => validateAssistantAction({ action, owner: book.book.owner, repo: book.book.repo, branch: book.branch, expectedToolId: assistantActionToolId(action), toolEnabled: true, sourceRevision: sourceRevisionFromFiles(await fileRevisions(store(), Object.keys(action.sourceRevisions!))) });
    expect(await valid()).toBeNull();
    const current = await store().read("outline/chapters/001.md");
    await store().commit([{ path: "outline/chapters/001.md", content: entry(UID1, "Arrival", "Mira comes home, and the harbor has changed."), expectedHash: current!.hash }], "The author edits the entry");
    expect(await valid()).toBe("source-revision-mismatch");
    // And the engine itself never consolidates what the author did not see: a unit changed since the proposal is left as it is.
    const done = await executeEnvironmentAction({ action, book: book.book, branch: book.branch, settings: settingsWith(), accountScope: null, italian: false });
    expect(done.outcome.status).toBe("refused");
    expect(done.outcome.text).toContain("it changed since you saw it");
    expect(await read("editorial/consolidation/design.yml")).toBeNull();
  });

  it("reopens what was consolidated: the baseline is kept and nothing else of the book changes", async () => {
    provider.turns = [{ reply: "Proposed.", calls: [{ tool: "consolidate-units", args: { level: "design", chapters: [1, 2] } }] }];
    await executeEnvironmentAction({ action: actionOf(await ask("Consolidate chapters 1 and 2")), book: book.book, branch: book.branch, settings: settingsWith(), accountScope: null, italian: false });
    const before = new Map((await store().list()).map((file) => [file.path, file.hash]));
    provider.turns = [{ reply: "Proposed.", calls: [{ tool: "reopen-units", args: { level: "design", chapters: [2] } }] }];
    const action = actionOf(await ask("Reopen chapter 2"));
    expect(action.preview.lines).toEqual(["Chapter 2 — The Storm: will be reopened (its baseline is kept)"]);
    expect(action.preview.instructions).toEqual(["[in-002 · Chapter 2 — The Storm] The storm is told in the present tense."]);
    const done = await executeEnvironmentAction({ action, book: book.book, branch: book.branch, settings: settingsWith(), accountScope: null, italian: false });
    expect(done.outcome).toMatchObject({ status: "done", text: "Chapter 2 — The Storm: reopened" });
    const ledger = readConsolidationLedger(await read("editorial/consolidation/design.yml"), "design").value;
    expect(ledger.records.map((record) => [record.ref, record.status])).toEqual([[`chapter:${UID1}`, "consolidated"], [`chapter:${UID2}`, "reopened"]]);
    expect(ledger.records[1].baseline).toBeTruthy();
    const after = new Map((await store().list()).map((file) => [file.path, file.hash]));
    for (const [path, hash] of after) if (path !== "editorial/consolidation/design.yml") expect(before.get(path), path).toBe(hash);
  });
});

describe("the switch of a tool in Settings", () => {
  it("leaves a turned-off tool out of the loop, refuses it if called, and refuses its pending change", async () => {
    provider.turns = [{ reply: "Proposed.", calls: [{ tool: "consolidate-units", args: { level: "design", chapters: [1] } }] }];
    const action = actionOf(await ask("Consolidate chapter 1"));
    const off = settingsWith({}, { "consolidate-units": { enabled: false } });
    provider.turns = [{ reply: "Consolidating.", calls: [{ tool: "consolidate-units", args: { level: "design", chapters: [1] } }] }];
    const message = await ask("Consolidate chapter 1", off);
    expect(provider.requests[provider.requests.length - 1]?.system).not.toContain("consolidate-units");
    expect(message.action).toBeUndefined();
    expect(message.text).toContain("There is no «consolidate-units»: nothing of it was run.");
    // A change proposed before it was turned off is refused when the author confirms it.
    const revisions = sourceRevisionFromFiles(await fileRevisions(store(), Object.keys(action.sourceRevisions!)));
    expect(validateAssistantAction({ action, owner: book.book.owner, repo: book.book.repo, branch: book.branch, expectedToolId: assistantActionToolId(action), toolEnabled: isCopilotToolIdEnabled(off, "consolidate-units"), sourceRevision: revisions })).toBe("tool-disabled");
    expect(await read("editorial/consolidation/design.yml")).toBeNull();
  });

  it("answers a model that cannot call tools with the same proposal, from the author's words, and says when the tool is off", async () => {
    const words = settingsWith({ supportsToolCalls: false });
    const action = actionOf(await ask("Consolida i capitoli 1 e 2 della sinossi", words));
    expect(action.args).toMatchObject({ level: "design", chapters: [1, 2] });
    expect(provider.requests.filter((request) => request.tool === "copilot_turn")).toEqual([]);
    const off = settingsWith({ supportsToolCalls: false }, { "consolidate-units": { enabled: false } });
    const refused = await ask("Consolida il capitolo 1 della sinossi", off);
    expect(refused.action).toBeUndefined();
    expect(refused.text).toContain("consolidate-units");
    expect(refused.text).toMatch(/disabled|turned off/);
  });
});

describe("persistent instructions from the chat (B32, B33)", () => {
  it("proposes an instruction for a chapter, shows those that already apply, and saves it as the Copilot's once confirmed", async () => {
    provider.turns = [{ reply: "Proposed.", calls: [{ tool: "set-instruction", args: { scope: "chapter", chapter: 1, text: "End every scene on the sea." } }] }];
    const action = actionOf(await ask("Keep this for chapter 1: end on the sea"));
    expect(action.preview.title).toBe("Add a persistent instruction for Chapter 1 — Arrival");
    expect(action.preview.instructions).toEqual(["[in-001 · Chapter 1 — Arrival] Mira never raises her voice."]);
    expect(readInstructions(await read("editorial/instructions.md")).value.instructions).toHaveLength(2);
    const done = await executeEnvironmentAction({ action, book: book.book, branch: book.branch, settings: settingsWith(), accountScope: null, italian: false, sessionId: "s-1" });
    expect(done.outcome).toMatchObject({ status: "done" });
    const saved = readInstructions(await read("editorial/instructions.md")).value.instructions.find((item) => item.text === "End every scene on the sea.");
    expect(saved).toMatchObject({ id: "in-003", scope: "chapter", target: `chapter:${UID1}`, by: "copilot", source: "chat:s-1", status: "active" });
  });

  it("disables an instruction, and a disabled one is no longer read by the tools", async () => {
    provider.turns = [{ reply: "Proposed.", calls: [{ tool: "set-instruction", args: { id: "in-001", status: "disabled" } }] }];
    const action = actionOf(await ask("Disable the instruction in-001"));
    expect(action.preview.title).toBe("Disable the instruction in-001 (Chapter 1 — Arrival)");
    await executeEnvironmentAction({ action, book: book.book, branch: book.branch, settings: settingsWith(), accountScope: null, italian: false });
    expect(readInstructions(await read("editorial/instructions.md")).value.instructions[0]).toMatchObject({ id: "in-001", status: "disabled", by: "copilot", rev: 2 });
    provider.turns = [{ reply: "Proposed.", calls: [{ tool: "consolidate-units", args: { level: "design", chapters: [1] } }] }];
    expect(actionOf(await ask("Consolidate chapter 1")).preview.instructions ?? []).toEqual([]);
  });

  it("shows a conflict with a locked decision before saving, and the lock still wins", async () => {
    const decisions = "---\ntype: bible\nid: bible:decisions\ndecisions:\n  - id: d-001\n    date: 2026-11-30\n    decision: There is no flashback in this book.\n    reason: The author wants it.\n    by: author\n    status: locked\n    avoid: [a flashback]\n---\n";
    await store().commit([{ path: "bible/decisions.md", content: decisions, expectedHash: null }], "A lock");
    provider.turns = [{ reply: "Proposed.", calls: [{ tool: "set-instruction", args: { scope: "chapter", chapter: 2, text: "Open with a flashback of the wreck." } }] }];
    const action = actionOf(await ask("Keep for chapter 2: open with a flashback"));
    expect(action.preview.warnings?.join("\n")).toContain("d-001");
    expect(action.preview.confirm).toBe("Save it anyway (the lock still wins)");
    expect(action.args).toMatchObject({ confirmLocks: ["d-001"] });
    // A lock added after the proposal is never confirmed by it: nothing is saved.
    const tighter = decisions.replace("avoid: [a flashback]", "avoid: [a flashback, the wreck]").replace("---\n", "---\n").replace("  - id: d-001", "  - id: d-002\n    date: 2026-12-01\n    decision: The wreck is never shown.\n    reason: Mystery.\n    by: author\n    status: locked\n    avoid: [the wreck]\n  - id: d-001");
    const current = await store().read("bible/decisions.md");
    await store().commit([{ path: "bible/decisions.md", content: tighter, expectedHash: current!.hash }], "Another lock");
    const refused = await executeEnvironmentAction({ action, book: book.book, branch: book.branch, settings: settingsWith(), accountScope: null, italian: false });
    expect(refused.outcome.status).toBe("refused");
    expect(refused.outcome.text).toContain("d-002");
    expect(readInstructions(await read("editorial/instructions.md")).value.instructions).toHaveLength(2);
  });
});
