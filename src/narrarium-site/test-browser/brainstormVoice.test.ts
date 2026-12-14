import { beforeEach, describe, expect, it, vi } from "vitest";
import { serializeOutlineBook, serializeOutlineChapter } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";

const mocks = vi.hoisted(() => ({ store: null as unknown, complete: vi.fn() }));

vi.mock("@/outline/outlineSource", async (original) => {
  const module = await original<typeof import("@/outline/outlineSource")>();
  return { ...module, browserOutlineSource: () => module.storeOutlineSource(mocks.store as never) };
});
vi.mock("@/assistant/router", () => ({ completeTextRouted: mocks.complete }));

import { brainstormSystemPrompt } from "@/assistant/brainstorm/prompts";
import { runBrainstormPrompt } from "@/assistant/brainstorm/runner";
import { DECISION_MARKER, VOICE_LOOP_INSTRUCTION } from "@/assistant/spokenTurn";
import type { AssistantMessage } from "@/assistant/store";
import type { BookStructure } from "@/types/book";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";

// Voice in Brainstorming (WP-V6): the runner takes the `voice` flag and `onSpoken` / `onToolCall` as the Copilot's loop does; the answer carries `spoken` first only in a voice turn;
// the tools and the isolation of the mode are untouched.

const BOOK: BookEntry = { id: "book", owner: "", repo: "", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", localRepositoryId: "repo", activeBranch: "local:repo", addedAt: "2026-11-21T00:00:00.000Z" };
const structure = { title: "The Glass Harbor", description: "A harbor town built on glass hides a lie.", language: "en", owner: "", repo: "", defaultBranch: "main", loadedBranch: "main", chapters: [], characters: [], locations: [], factions: [], items: [], timelines: [], secrets: [], ghostwriters: [], readerPersonas: [], readerEvaluationFiles: [], operationManifestFiles: [], auditFiles: [], researchFiles: [] } as unknown as BookStructure;
const settings = { ...DEFAULT_SETTINGS, ui: { ...DEFAULT_SETTINGS.ui, language: "en" as const } };

beforeEach(() => {
  mocks.store = new MemoryBookStore({
    "outline/book.md": serializeOutlineBook({ body: "Mira finds the lie under the harbor.", origin: "author" }),
    "outline/chapters/001.md": serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira arrives at the glass harbor.", origin: "author" }),
    "outline/chapters/002.md": serializeOutlineChapter({ number: 2, title: "The key", body: "", origin: "author" }),
  });
  mocks.complete.mockReset();
});

const ask = (prompt: string, extra: Record<string, unknown> = {}, history: AssistantMessage[] = []) => runBrainstormPrompt({ prompt, settings, book: BOOK, branch: "main", structure, history, accountScope: "workspace:test", ...extra });
const systemOf = (call: number) => (mocks.complete.mock.calls[call][1] as Array<{ role: string; content: string }>)[0].content;

describe("Brainstorming's answer in a text turn", () => {
  it("is asked exactly as ever: no `spoken` in its shape, no voice block, no marker", async () => {
    mocks.complete.mockResolvedValueOnce(JSON.stringify({ reply: "Start from Mira's want.", calls: [] }));
    const message = await ask("Where do I start?");
    expect(systemOf(0).startsWith(brainstormSystemPrompt("en", []))).toBe(true);
    expect(systemOf(0)).not.toContain("spoken");
    expect(systemOf(0)).not.toContain("VOICE MODE");
    expect(message).not.toHaveProperty("via");
    expect(message).not.toHaveProperty("spoken");
  });
});

describe("Brainstorming's answer in a voice turn", () => {
  it("has `spoken` first in the shape it asks for, and the voice block", () => {
    const prompt = brainstormSystemPrompt("en", [], { voice: true });
    expect(prompt).toContain('{"spoken":"what the author hears","reply":');
    expect(prompt.indexOf('"spoken"')).toBeLessThan(prompt.indexOf('"reply"'));
    expect(prompt).toContain(VOICE_LOOP_INSTRUCTION);
    expect(brainstormSystemPrompt("en", [])).not.toContain("spoken");
    expect(brainstormSystemPrompt("it", [], { voice: true })).toContain('{"spoken"');
  });

  it("says the gist, keeps the written reply, and records how it was said", async () => {
    mocks.complete.mockResolvedValueOnce(JSON.stringify({ spoken: "Start from what Mira wants.", reply: "**Start** from Mira's want, then the lie, with every consequence for the harbor.", calls: [] }));
    const said: Array<[string, boolean]> = [];
    const message = await ask("Where do I start?", { voice: true, onSpoken: (delta: string, done: boolean) => said.push([delta, done]) });
    expect(systemOf(0)).toContain("VOICE MODE");
    expect(said.map(([delta]) => delta).join("")).toBe("Start from what Mira wants.");
    expect(said[said.length - 1][1]).toBe(true);
    expect(message.text).toContain("every consequence");
    expect(message).toMatchObject({ via: "voice", spoken: "Start from what Mira wants." });
    expect(message).not.toHaveProperty("awaiting");
  });

  it("streams `spoken` as the JSON grows, before the written reply is done", async () => {
    const json = JSON.stringify({ spoken: "First the want, then the lie.", reply: "A long written reply.", calls: [] });
    mocks.complete.mockImplementationOnce(async (_settings: unknown, _messages: unknown, _capability: unknown, options: { onText?: (text: string) => void }) => {
      options.onText?.(json.slice(0, json.indexOf("then")));
      options.onText?.(json.slice(0, json.indexOf('"reply"') + 9));
      options.onText?.(json);
      return json;
    });
    const said: Array<[string, boolean]> = [];
    await ask("Where do I start?", { voice: true, onSpoken: (delta: string, done: boolean) => said.push([delta, done]) });
    expect(said.map(([delta]) => delta).join("")).toBe("First the want, then the lie.");
    expect(said.filter(([, done]) => done)).toHaveLength(1);
    expect(said.length).toBeGreaterThanOrEqual(2);
  });

  it("narrates the round that calls a tool, tells the voice the tool runs, and says the answer of the last round", async () => {
    mocks.complete
      .mockResolvedValueOnce(JSON.stringify({ spoken: "Let me read chapter one.", reply: "Reading it.", calls: [{ tool: "read_synopsis_entry", args: { number: 1 } }] }))
      .mockResolvedValueOnce(JSON.stringify({ spoken: "It opens on the arrival.", reply: "Chapter one: Mira arrives.", calls: [] }));
    const events: string[] = [];
    const message = await ask("What happens in chapter one?", { voice: true, onSpoken: (delta: string, done: boolean) => events.push(`say:${delta}${done ? "|" : ""}`), onToolCall: (tool: string, narrated: boolean) => events.push(`tool:${tool}:${narrated}`) });
    expect(events).toEqual(["say:Let me read chapter one.|", "tool:read_synopsis_entry:true", "say:It opens on the arrival.|"]);
    expect(message.spoken).toBe("It opens on the arrival.");
  });

  it("falls back to the first sentences of the written text when the model gave no `spoken`, said as the last segment", async () => {
    mocks.complete.mockResolvedValueOnce(JSON.stringify({ reply: "Start from Mira's want. Then the lie. Then the cost to the harbor. More details follow below.", calls: [] }));
    const said: Array<[string, boolean]> = [];
    const message = await ask("Where do I start?", { voice: true, onSpoken: (delta: string, done: boolean) => said.push([delta, done]) });
    expect(said).toHaveLength(1);
    expect(said[0][1]).toBe(true);
    expect(message.spoken).toBe(said[0][0]);
    expect(message.spoken).toContain("Start from Mira's want.");
    expect(message).not.toHaveProperty("awaiting");
  });

  it("asks the author to choose, and reads the next request as the choice", async () => {
    mocks.complete.mockResolvedValueOnce(JSON.stringify({ spoken: "Two ways: first, open on the quay; second, open on the vault. Which one?", reply: "1. The quay\n2. The vault", calls: [] }));
    const first = await ask("How should it open?", { voice: true });
    expect(first.awaiting).toBe("choice");
    mocks.complete.mockResolvedValueOnce(JSON.stringify({ spoken: "The vault, then. Shall I propose it?", reply: "Open on the vault.", calls: [] }));
    await ask("the second", { voice: true }, [{ id: "u1", role: "user", text: "How should it open?" }, first]);
    expect(systemOf(1)).toContain(DECISION_MARKER);
    expect(systemOf(1)).toContain("option 2 of 2: «open on the vault»");
  });

  it("keeps its isolation: a tool of the Copilot's catalogue (the commands of the live reading included) is refused and never run", async () => {
    mocks.complete
      .mockResolvedValueOnce(JSON.stringify({ spoken: "Reading it.", reply: "Reading.", calls: [{ tool: "read-aloud", args: {} }, { tool: "rewrite-strofe", args: {} }] }))
      .mockResolvedValueOnce(JSON.stringify({ spoken: "I cannot do that here.", reply: "I cannot do that here.", calls: [] }));
    const message = await ask("Read chapter one aloud", { voice: true });
    expect(message.action).toBeUndefined();
    expect(message.text).toContain("Brainstorming has no «read-aloud», «rewrite-strofe»");
  });
});
