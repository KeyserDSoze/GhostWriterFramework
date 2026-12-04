import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseMarkdown, readOutlineChapter, readSynopsisCandidate, writeSynopsisCandidate, type AiPort, type AiRequest } from "narrarium-engine";
import { createFakeAutopilotAi } from "narrarium-engine/testing";

// The Copilot's tools that make a new version or judge two (§8, §10, B32): a Script proposal from the Synopsis, keep/use of a Script proposal (consolidated
// Scripts shown and confirmed first), «Merge with a prompt», «Regenerate with a prompt», «Ask the readers» and «Let the Director choose». Each proposes a
// card; once confirmed it calls the SAME service as the page (the Scripting's `generateSceneScriptsHere`/`useScriptProposal`, the universal comparison's
// merge, regeneration and readers), here over a real local working copy and the engine's fake provider: the calls are counted, and the book's text is never
// written over by what only proposes.

const mocks = vi.hoisted(() => ({ ai: null as unknown as AiPort & { calls: AiRequest[] } }));
vi.mock("@/autopilot/browserAi", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/autopilot/browserAi")>()), createBrowserAi: () => mocks.ai }));

import i18n from "@/i18n";
import { runAssistantPrompt } from "@/assistant/service";
import { openEnvironmentBook } from "@/assistant/environment/book";
import { executeEnvironmentAction, type EnvironmentAction } from "@/assistant/environment/execute";
import { findProposal } from "@/assistant/environment/proposals";
import { setAiOperationAccountScope } from "@/assistant/accountScopedOperation";
import type { LoadedWriterContext } from "@/assistant/context";
import type { AssistantMessage } from "@/assistant/store";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { DEFAULT_SETTINGS, type AppSettings } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

type Turn = { reply?: string; calls?: Array<{ tool: string; args?: unknown }> };
const provider = { turns: [] as Turn[] };

const SLUG = "001-the-harbour";
const UID = "ch-chapter0001";
const DOOR_SCRIPT = `scripts/${SLUG}/001-the-door.md`;
const ENTRY_PATH = "outline/chapters/001.md";
const ENTRY = `---\ntype: outline-chapter\nid: outline-chapter:001\nnumber: 1\ntitle: The Harbour\nuid: ${UID}\norigin: author\n---\n\nMira returns to the harbour at dawn and finds the boats gone.\n`;
const B_BODY = "Mira returns to the harbour at night: the lamp is out and the tide is wrong.";
const C_BODY = "Mira returns at night and finds the boats gone; the tide is wrong.";
const SCRIPT_OF = (title: string) => `{section title="${title}" id=b-${title.toLowerCase().replace(/\s+/g, "-")}\n  [action] Mira moves through ${title.toLowerCase()}.\n  [emotion] cold\n}`;
const instruction = (id: string, scope: string, text: string, target = true) => [`  - id: ${id}`, `    scope: ${scope}`, ...(target ? [`    target: chapter:${UID}`, "    label: Chapter 1 — The Harbour"] : []), `    text: ${text}`, "    status: active", "    by: author", "    created: 2026-12-01T10:00:00.000Z", "    updated: 2026-12-01T10:00:00.000Z", "    rev: 1"].join("\n");
const FILES = [
  { path: ENTRY_PATH, content: ENTRY },
  { path: "bible/decisions.md", content: "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions: []\n---\n" },
  { path: `chapters/${SLUG}/chapter.md`, content: `---\ntype: chapter\nid: chapter:${SLUG}\nnumber: 1\ntitle: The Harbour\nuid: ${UID}\n---\n\n# The Harbour\n` },
  { path: `chapters/${SLUG}/001-the-door.md`, content: `---\ntype: paragraph\nid: paragraph:${SLUG}:001-the-door\nchapter: chapter:${SLUG}\nnumber: 1\ntitle: The door\nuid: sc-door000001\n---\n\nThe door creaked.\n` },
  { path: `chapters/${SLUG}/002-the-stairs.md`, content: `---\ntype: paragraph\nid: paragraph:${SLUG}:002-the-stairs\nchapter: chapter:${SLUG}\nnumber: 2\ntitle: The stairs\nuid: sc-stairs00001\n---\n\nShe climbed.\n` },
  { path: DOOR_SCRIPT, content: `---\ntype: script\nid: script:${SLUG}:001-the-door\nchapter: chapter:${SLUG}\nparagraph: paragraph:${SLUG}:001-the-door\nnumber: 1\ntitle: The door\nscene_uid: sc-door000001\n---\n\n[action id=b-open] Mira opens the door.\n` },
  { path: "editorial/instructions.md", content: ["---", "type: instructions", "id: editorial:instructions", "instructions:", instruction("in-001", "script", "SCRIPT-RULE Keep every scene cold and quiet."), instruction("in-002", "synopsis", "SYNOPSIS-RULE The harbour is never named.", false), "---", ""].join("\n") },
];

/** The engine's fake provider answers every call by its function: the Copilot's turn, the Scripting's request, the merge, the readers, the regeneration, the Director. */
function fakeAi() {
  return createFakeAutopilotAi({
    answer: (request) => {
      switch (request.json?.name) {
        case "copilot_turn": {
          const turn = provider.turns.shift() ?? { reply: "", calls: [] };
          return { reply: turn.reply ?? "", calls: turn.calls ?? [] };
        }
        case "script_scenes": {
          const asked = [...request.user.matchAll(/^- \[([^\]]+)\] scene (\d+): ([^\n(]+?)(?: \(|$)/gm)].map((match) => ({ key: match[1], number: Number(match[2]), title: match[3].trim() }));
          return { rationale: "The harbour, cold.", scenes: asked.map((scene) => ({ key: scene.key, number: scene.number, title: scene.title, mode: "rewrite", script: SCRIPT_OF(scene.title) })) };
        }
        case "merge_director_instructions":
          return { verdict: "merge", summary: "The night of B, the boats of A.", keep_from_a: ["the boats are gone"], keep_from_b: ["the night"], instructions: ["Set it at night.", "Keep the boats gone."], constraints: [], conflicts: [], rationale: "Both together." };
        case "merge_version":
          return { rationale: "As instructed.", kept_from_a: ["the boats"], kept_from_b: ["the night"], version: { title: "The Harbour at Night", text: C_BODY, design: { goal: "Reach the harbour unseen." } } };
        case "merge_validation":
          return { valid: true, problems: [], repair: [], fix_parts: [], rationale: "It keeps both." };
        case "regenerated_version":
          return { rationale: "Darker, as asked.", version: { title: "The Harbour, Black", text: "Mira returns to the black harbour and hears no bell.", design: { goal: "Reach it unseen." } } };
        case "version_reader_judgement": {
          const night = (/VERSION 1:\n([\s\S]*?)\n\nVERSION 2:/.exec(request.user)?.[1] ?? "").includes("at night") ? "1" : "2";
          return { preferred: night, scores: ["interest", "stakes", "coherence", "clarity", "originality", "emotion"].map((criterion) => ({ criterion, version_1: night === "1" ? 9 : 5, version_2: night === "2" ? 9 : 5, why: "The night." })), reasons: "The night version pulls me in.", evidence: [] };
        }
        case "director_version_choice":
          return { choice: "needs_author", rationale: "Both are cold; the author must choose the pace.", strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: false };
        default:
          return undefined;
      }
    },
  });
}

const settings = {
  ...DEFAULT_SETTINGS,
  ui: { ...DEFAULT_SETTINGS.ui, language: "en" },
  aiIntegrations: [{ id: "fake", name: "Fake", provider: "openai", endpoint: "https://fake.test/v1", apiKey: "sk-fake-0123456789abcdef", streamMode: "off", chatModels: [{ id: "fake-model", name: "fake-model", capabilities: ["default", "copilot", "director"], supportsToolCalls: true }] }],
  taskRouting: { copilot: { primary: { integrationId: "fake", model: "fake-model" }, fallbacks: [] }, director: { primary: { integrationId: "fake", model: "fake-model" }, fallbacks: [] } },
} as AppSettings;

let book: LocalFirstBook;
const store = () => createBrowserBookStore(book.book, book.branch);
const read = async (path: string) => (await store().read(path))?.content ?? null;
const paths = async () => (await store().list()).map((entry) => entry.path);
const calls = (name: string) => mocks.ai.calls.filter((call) => call.json?.name === name);
const snapshot = async () => new Map((await store().list()).map((entry) => [entry.path, entry.hash]));

function ask(prompt: string): Promise<AssistantMessage> {
  const context = { route: { kind: "book-writing", bookId: book.book.id }, book: book.book, structure: book.structure, chapter: book.structure.chapters[0] ?? null, paragraph: null, title: "Writing", summary: "", availableFiles: [], relevantFiles: [], loadedFilePaths: [], noteTargetPath: "notes.md", branch: book.branch, branchReady: true } as LoadedWriterContext;
  return runAssistantPrompt({ prompt, context, settings, book: book.book, branch: book.branch, token: book.token, history: [], compactSummary: "", compactedMessageCount: 0, attachments: [], accountScope: localWorkspaceScope() });
}

async function propose(tool: string, args: unknown): Promise<EnvironmentAction> {
  provider.turns = [{ reply: "Here is the proposal.", calls: [{ tool, args }] }];
  const message = await ask("Do it");
  expect(message.action?.kind, message.text).toBe("confirm-environment-action");
  return message.action as EnvironmentAction;
}

const confirm = (action: EnvironmentAction) => executeEnvironmentAction({ action, book: book.book, branch: book.branch, settings, accountScope: localWorkspaceScope(), italian: false });

/** A proposal of the Synopsis for chapter 1, as an editorial run writes it. */
async function synopsisProposal(): Promise<string> {
  const file = (await store().read(ENTRY_PATH))!;
  const { entry } = await readOutlineChapter(file.path, 1, file.content, file.hash);
  const change = writeSynopsisCandidate({ id: "cand-bbbbbbbbbbbb", target: { kind: "entry", number: 1, uid: UID }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", run: "run-abcdef123456", now: new Date("2026-12-02T09:00:00.000Z"), title: "The Harbour at Night", body: B_BODY, design: { goal: "Reach the harbour unseen." }, note: "Night raises the stakes." });
  await store().commit([change], "a draft of the Synopsis");
  return "cand-bbbbbbbbbbbb";
}

beforeEach(async () => {
  await resetLocalWorkspace();
  await i18n.changeLanguage("en");
  book = await createLocalOnlyBook("The Glass Harbor", FILES);
  setAiOperationAccountScope(localWorkspaceScope());
  provider.turns = [];
  mocks.ai = fakeAi();
});

afterEach(() => vi.unstubAllGlobals());

describe("the Scripting from the chat", () => {
  it("proposes the Scripts of the scenes that have none, with the chapter's Scripting instructions; once confirmed, one request of the Scripting writes a proposal and no Script", async () => {
    const action = await propose("generate-script-proposal", { chapter: 1 });
    // Only the scene without a Script (the default), and the persistent instruction of the chapter's Scripts (B32).
    expect(action.preview.lines).toEqual(["Scene 2: The stairs"]);
    expect(action.preview.instructions).toEqual(["[in-001 · Chapter 1 — The Harbour] SCRIPT-RULE Keep every scene cold and quiet."]);
    expect(calls("script_scenes")).toHaveLength(0);
    const before = await snapshot();
    const done = await confirm(action);
    expect(done.outcome.status, done.outcome.text).toBe("done");
    // The real service: ONE request of the router's `script` task, which reads the instruction.
    expect(calls("script_scenes")).toHaveLength(1);
    expect(calls("script_scenes")[0].capability).toBe("script");
    expect(`${calls("script_scenes")[0].system}\n${calls("script_scenes")[0].user}`).toContain("SCRIPT-RULE");
    // A proposal, never a Script or prose written.
    const after = await snapshot();
    for (const [path, hash] of before) expect(after.get(path), path).toBe(hash);
    expect([...after.keys()].filter((path) => !before.has(path)).every((path) => path.startsWith("editorial/candidates/script/"))).toBe(true);
  });

  it("compares a Script proposal, and uses it only after the consolidated Scripts it replaces are shown and confirmed; one consolidated after the card is refused", async () => {
    await confirm(await propose("generate-script-proposal", { chapter: 1, mode: "all" }));
    const id = (await paths()).find((path) => path.startsWith("editorial/candidates/script/") && path.endsWith("/candidate.md"))!.split("/")[3];
    provider.turns = [{ reply: "Comparing.", calls: [{ tool: "compare-versions", args: { kind: "script", chapter: 1 } }] }, { reply: "Both scenes are rewritten.", calls: [] }];
    expect((await ask("Compare the Scripts of chapter 1")).text).toBe("Both scenes are rewritten.");
    const turns = calls("copilot_turn");
    expect(JSON.stringify(turns[turns.length - 1])).toContain(`The proposal ${id} next to the current version`);

    // The card made before the consolidation does not name it: confirmed after it, it is refused and nothing changes.
    const early = await propose("decide-proposal", { kind: "script", proposal: id, decision: "use" });
    expect(early.preview.warnings?.join("\n")).not.toContain("consolidated");
    await confirm(await propose("consolidate-units", { level: "scripting", scenes: ["scene:sc-door000001"] }));
    const scriptBefore = await read(DOOR_SCRIPT);
    const refused = await confirm(early);
    expect(refused.outcome.status).toBe("refused");
    expect(refused.outcome.text).toContain("001-the-door");
    expect(await read(DOOR_SCRIPT)).toBe(scriptBefore);

    // Asked again, the card says which consolidated Script it replaces; confirmed, the Scripts take the proposal (no AI).
    const use = await propose("decide-proposal", { kind: "script", proposal: id, decision: "use" });
    expect(use.preview.warnings?.join("\n")).toContain("The Scripts of 001-the-door are consolidated");
    expect(use.args).toMatchObject({ replaces: ["001-the-door"] });
    const scripted = calls("script_scenes").length;
    const done = await confirm(use);
    expect(done.outcome.status, done.outcome.text).toBe("done");
    expect(parseMarkdown((await read(DOOR_SCRIPT))!).body).toContain("Mira moves through the door.");
    expect(await read(`scripts/${SLUG}/002-the-stairs.md`)).toContain("Mira moves through the stairs.");
    expect(calls("script_scenes")).toHaveLength(scripted);
  });

  it("lets the Director choose between the current Scripts and a proposal: one call, blind, the choice kept with the comparison, the Scripts untouched", async () => {
    await confirm(await propose("generate-script-proposal", { chapter: 1, mode: "all" }));
    const id = (await paths()).find((path) => path.startsWith("editorial/candidates/script/") && path.endsWith("/candidate.md"))!.split("/")[3];
    const script = await read(DOOR_SCRIPT);
    const done = await confirm(await propose("ask-director", { kind: "script", proposal: id }));
    expect(done.outcome).toMatchObject({ status: "done", text: expect.stringContaining("The Director leaves the choice to you") });
    expect(calls("director_version_choice")).toHaveLength(1);
    expect(JSON.stringify(calls("director_version_choice")[0])).toContain("Mira opens the door.");
    expect(done.changedPaths.some((path) => path.startsWith("editorial/comparisons/"))).toBe(true);
    expect(await read(DOOR_SCRIPT)).toBe(script);
  });
});

describe("the universal comparison from the chat (§8)", () => {
  it("«Merge with a prompt»: the Director instructs, the Ghostwriter writes, the Director validates; the merge is a new proposal and the entry is untouched", async () => {
    const id = await synopsisProposal();
    const action = await propose("merge-versions", { kind: "synopsis", proposal: id, prompt: "Keep the night of B and the boats of A." });
    expect(action.preview.lines[0]).toBe("What to keep: Keep the night of B and the boats of A.");
    expect(action.preview.instructions).toEqual(["[in-002 · synopsis] SYNOPSIS-RULE The harbour is never named."]);
    expect(calls("merge_director_instructions")).toHaveLength(0);
    const done = await confirm(action);
    expect(done.outcome.status, done.outcome.text).toBe("done");
    expect(mocks.ai.calls.filter((call) => call.json?.name !== "copilot_turn").map((call) => [call.capability, call.json?.name])).toEqual([["director", "merge_director_instructions"], ["merge", "merge_version"], ["director", "merge_validation"]]);
    expect(calls("merge_director_instructions")[0].user).toContain("Keep the night of B and the boats of A.");
    expect(await read(ENTRY_PATH)).toBe(ENTRY);
    const merged = done.changedPaths.find((path) => path.startsWith("editorial/candidates/synopsis/"))!;
    const candidate = readSynopsisCandidate((await read(merged))!, merged).value;
    expect(candidate).toMatchObject({ origin: "merge", body: C_BODY });
  });

  it("«Regenerate with a prompt»: one call makes the proposal again, the previous one kept as superseded", async () => {
    const id = await synopsisProposal();
    const done = await confirm(await propose("regenerate-with-prompt", { kind: "synopsis", proposal: id, prompt: "Darker." }));
    expect(done.outcome.status, done.outcome.text).toBe("done");
    expect(calls("regenerated_version")).toHaveLength(1);
    expect(calls("regenerated_version")[0].capability).toBe("brainstormer");
    expect(await read(ENTRY_PATH)).toBe(ENTRY);
    const previous = (await paths()).find((path) => path.includes(id))!;
    expect(readSynopsisCandidate((await read(previous))!, previous).value?.status).toBe("superseded");
  });

  it("without a draft named, the Copilot never takes the version a use replaced for the proposal to look at; named, it is found like any draft", async () => {
    const file = (await store().read(ENTRY_PATH))!;
    const { entry } = await readOutlineChapter(file.path, 1, file.content, file.hash);
    const change = writeSynopsisCandidate({ id: "cand-pppppppppppp", target: { kind: "entry", number: 1, uid: UID }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "previous", now: new Date("2026-12-02T09:00:00.000Z"), title: "The Harbour before", body: "Mira reaches the harbour before the night.", note: "The version before the draft cand-bbbbbbbbbbbb was used." });
    await store().commit([change], "a previous version");
    const opened = await openEnvironmentBook(book.book, book.branch);
    expect(await findProposal(opened, book.book, book.branch, { kind: "synopsis", chapter: 1 })).toBeNull();
    expect(await findProposal(opened, book.book, book.branch, { kind: "synopsis" })).toBeNull();
    expect((await findProposal(opened, book.book, book.branch, { kind: "synopsis", proposal: "cand-pppppppppppp" }))?.id).toBe("cand-pppppppppppp");
    const real = await synopsisProposal();
    const found = await findProposal(await openEnvironmentBook(book.book, book.branch), book.book, book.branch, { kind: "synopsis", chapter: 1 });
    expect(found?.id).toBe(real);
  });

  it("«Ask the readers»: the card names the readers, one blind call each, the judgements kept and nothing of the book changed", async () => {
    const id = await synopsisProposal();
    const action = await propose("ask-readers", { kind: "synopsis", proposal: id });
    expect(action.preview.lines[0]).toMatch(/^Readers: /);
    const asked = (action.args as { readers: string[] }).readers;
    expect(asked.length).toBeGreaterThan(0);
    const before = await snapshot();
    const done = await confirm(action);
    expect(done.outcome.status, done.outcome.text).toBe("done");
    expect(calls("version_reader_judgement")).toHaveLength(asked.length);
    expect(calls("version_reader_judgement").every((call) => call.capability === "reader-evaluation")).toBe(true);
    expect(done.outcome.text).toContain(`preferred the current version, ${asked.length} the proposal`);
    const after = await snapshot();
    for (const [path, hash] of before) expect(after.get(path), path).toBe(hash);
    expect([...after.keys()].filter((path) => !before.has(path)).every((path) => path.startsWith("editorial/comparisons/"))).toBe(true);
  });
});
