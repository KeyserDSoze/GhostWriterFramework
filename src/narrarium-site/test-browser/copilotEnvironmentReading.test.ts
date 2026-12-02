import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { captureDecision } from "narrarium-engine";
import i18n from "@/i18n";
import { chaptersInPrompt, environmentArgsFromPrompt, levelInPrompt, quotedText, routeChapter } from "@/assistant/environment/fromPrompt";
import { ENVIRONMENT_TOOL_IDS } from "@/assistant/environment/ids";
import { queryMemory, queryNetwork } from "@/assistant/environment/queries";
import { ENVIRONMENT_TOOLS, environmentTool } from "@/assistant/environment/registry";
import type { EnvironmentEnv } from "@/assistant/environment/shared";
import type { LoadedWriterContext } from "@/assistant/context";
import { DEFAULT_SETTINGS, type AppSettings, type BookEntry } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

// The Copilot's tools of the environments that only READ (mandate 2 §10: «interrogare rete e memoria»), the arguments the keyword rules read from the
// author's words for a model that cannot call tools, and the one list of the tools: on a real local working copy, no AI and no write. The network is read
// as an agent at the last written chapter knows it (A77: no secret before its reveal), the memory ranked for a chapter with the locked decision first.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const NOW = new Date("2026-12-02T10:00:00.000Z");
const md = (frontmatter: string, body: string) => `---\n${frontmatter}\n---\n\n${body}\n`;
const outline = (n: number, uid: string, title: string) => ({ path: `outline/chapters/00${n}.md`, content: md(`uid: ${uid}\ntitle: ${title}`, `What happens in chapter ${n}.`) });
const chapter = (folder: string, n: number, uid: string, title: string, text: string) => [
  { path: `chapters/${folder}/chapter.md`, content: md(`type: chapter\nid: chapter:${folder}\nnumber: ${n}\ntitle: ${title}\nuid: ${uid}`, `# ${title}`) },
  { path: `chapters/${folder}/001-scene.md`, content: md(`type: paragraph\nid: paragraph:${folder}:001-scene\nchapter: chapter:${folder}\nnumber: 1\ntitle: Scene\nuid: sc-${uid.slice(3)}`, text) },
];
const THREADS = md([
  "type: bible",
  "id: bible:threads",
  "title: Setups and payoffs",
  "schema_version: 2",
  "threads:",
  "  - id: t-001",
  "    title: The keeper's watch",
  "    kind: setup",
  "    priority: important",
  "    status: open",
  "    points:",
  "      - { id: p-watch00001, role: setup, target: \"chapter:1\", design_status: approved, prose_status: to_verify, instruction: The watch stops at midnight. }",
  "      - { id: p-watch00002, role: payoff, target: \"chapter:3\", design_status: approved, prose_status: planned, instruction: The watch is found on the wreck. }",
].join("\n"), "Notes.");
const SECRET_TRUTH = "The keeper drowned the first lighthouse man";
const FILES = [
  outline(1, "ch-arrival0001", "Arrival"),
  outline(2, "ch-storm000002", "The storm"),
  outline(3, "ch-wreck000003", "The wreck"),
  ...chapter("001-arrival", 1, "ch-arrival0001", "Arrival", "Mira hears the watch stop at midnight."),
  ...chapter("002-storm", 2, "ch-storm000002", "The storm", "The storm takes the harbor."),
  { path: "bible/threads.md", content: THREADS },
  { path: "secrets/the-keeper.md", content: md("type: secret\nid: secret:the-keeper\ntitle: What the keeper did\nreveal_in: chapter:3\nholders: [character:keeper]", `${SECRET_TRUTH}.`) },
];

let local: LocalFirstBook;

function envOf(extra: Partial<EnvironmentEnv> = {}, settings: AppSettings = DEFAULT_SETTINGS): EnvironmentEnv {
  return { settings, book: local.book, branch: local.branch, token: local.token, structure: local.structure, context: {} as LoadedWriterContext, prompt: "", italian: false, view: null, accountScope: null, ...extra };
}

const turnedOff = (id: string): AppSettings => ({ ...DEFAULT_SETTINGS, copilotTools: { schemaVersion: 1, toolOverrides: { [id]: { enabled: false } } } } as AppSettings);

beforeEach(async () => {
  await resetLocalWorkspace();
  await i18n.changeLanguage("en");
});

afterEach(async () => {
  await i18n.changeLanguage("en");
});

describe("the network read from the chat (read only)", () => {
  it("reads around a chapter what leads to it, what it plants and what depends on it, as an agent at the last written chapter: the secret revealed later is not in it", async () => {
    local = await createLocalOnlyBook("The Glass Harbor", FILES);
    const outcome = await queryNetwork.run({ chapter: 1 } as never, envOf());
    expect(outcome.kind).toBe("data");
    const text = outcome.text;
    expect(text.startsWith(t("environmentCopilot.network.threshold"))).toBe(true);
    for (const line of [t("environmentCopilot.network.incoming", { number: 1 }), t("environmentCopilot.network.here", { number: 1 }), t("environmentCopilot.network.outgoing", { number: 1 })]) expect(text).toContain(line);
    expect(text).toContain("The keeper's watch");
    expect(text).not.toContain(SECRET_TRUTH);

    const around = await queryNetwork.run({ focus: "thread:t-001" } as never, envOf());
    expect(around.kind).toBe("data");
    expect(around.text).toContain(t("environmentCopilot.network.around", { ref: "thread:t-001" }));
    expect(around.text).toMatch(/The keeper's watch —\w+/);

    const whole = await queryNetwork.run({} as never, envOf());
    expect(whole.kind).toBe("data");
    expect(whole.text).toContain("The keeper's watch");
    expect(whole.text).not.toContain(SECRET_TRUTH);
  });

  it("refuses, in the author's language, a reference that is not one, a chapter the book does not have, and a tool turned off in Settings", async () => {
    local = await createLocalOnlyBook("The Glass Harbor", FILES);
    const bad = await queryNetwork.run({ focus: "the keeper" } as never, envOf());
    expect(bad).toMatchObject({ kind: "refused", text: t("environmentCopilot.network.badFocus", { focus: "the keeper" }) });
    const missing = await queryNetwork.run({ chapter: 9 } as never, envOf({ italian: true }));
    expect(missing).toMatchObject({ kind: "refused", text: i18n.getFixedT("it")("environmentCopilot.network.noChapter", { number: 9 }) });
    for (const tool of [queryNetwork, queryMemory]) {
      const off = await tool.run({} as never, envOf({}, turnedOff(tool.id)));
      expect(off.kind, tool.id).toBe("refused");
      expect(off.text, tool.id).toMatch(/Settings > Tools for Copilot/);
    }
  });

  it("says that the working copy is not on this device instead of reading the book from elsewhere", async () => {
    local = await createLocalOnlyBook("The Glass Harbor", FILES);
    const elsewhere: BookEntry = { id: crypto.randomUUID(), owner: "writer", repo: "not-cloned", name: "Not here", tokenIndex: null, activeBranch: "main", addedAt: NOW.toISOString() };
    for (const tool of [queryNetwork, queryMemory]) {
      const outcome = await tool.run({} as never, envOf({ book: elsewhere, branch: "main" }));
      expect(outcome.kind, tool.id).toBe("refused");
      expect([t("environmentCopilot.refusal.workingCopy"), expect.stringMatching(/^The book could not be read: /)]).toContainEqual(outcome.text);
    }
  });
});

describe("the memory read from the chat (read only)", () => {
  it("reads the records ranked for a chapter, the locked decision first; keeps only the records with every word asked; says when nothing matches", async () => {
    const locked = captureDecision(null, { decision: "The watch is never explained by magic.", by: "author", status: "locked", chapters: [1] }, NOW) as { content: string };
    const open = captureDecision(locked.content, { decision: "The storm may take a second ship.", by: "author", status: "open", chapters: [2] }, NOW) as { content: string };
    local = await createLocalOnlyBook("The Glass Harbor", [...FILES, { path: "bible/decisions.md", content: open.content }]);

    // Each record as every agent reads it (the engine's line, as the MCP's read_memory gives it): what it says, where it stands, who decided and why.
    const forOne = await queryMemory.run({ chapter: 1 } as never, envOf());
    expect(forOne.kind).toBe("data");
    expect(forOne.text.split("\n")).toEqual([
      t("environmentCopilot.memory.title", { count: 1 }),
      expect.stringMatching(/^- \[locked decision\] «d-001»: The watch is never explained by magic\. \(author, 2026-12-02\) \[chapter 1\]$/),
    ]);
    const inItalian = await queryMemory.run({ chapter: 1 } as never, envOf({ italian: true }));
    expect(inItalian.text).toMatch(/^- \[decisione bloccata\] «d-001»: The watch is never explained by magic\./m);

    const words = await queryMemory.run({ query: "second ship" } as never, envOf());
    expect(words.text.split("\n").slice(1)).toEqual([expect.stringMatching(/^- \[open decision\] «d-002»: The storm may take a second ship\./)]);

    const nothing = await queryMemory.run({ query: "a dragon" } as never, envOf());
    expect(nothing.text).toBe([t("environmentCopilot.memory.title", { count: 0 }), t("environmentCopilot.memory.none")].join("\n"));
  });
});

describe("the arguments read from the author's words, for a model that cannot call tools", () => {
  const chapterPage = { route: { kind: "chapter", bookId: "b", chapterId: "003-the-wreck" }, chapter: { slug: "003-the-wreck" } } as unknown as Pick<LoadedWriterContext, "chapter" | "route">;
  const synopsisPage = { route: { kind: "book-outline", bookId: "b" }, chapter: null } as unknown as Pick<LoadedWriterContext, "chapter" | "route">;
  const scriptingPage = { route: { kind: "book-scripting", bookId: "b", chapterNumber: 5 }, chapter: null } as unknown as Pick<LoadedWriterContext, "chapter" | "route">;

  it("finds the chapters a request names, in both languages, ranges included, once each and never a chapter 0", () => {
    expect(chaptersInPrompt("Consolidate chapters 3, 8 and 11")).toEqual([3, 8, 11]);
    expect(chaptersInPrompt("riapri i capitoli 3-5 e 7")).toEqual([3, 4, 5, 7]);
    expect(chaptersInPrompt("cap. 2 ed 2, chapter 0")).toEqual([2]);
    expect(chaptersInPrompt("chapters 1–500")).toHaveLength(201);
    expect(chaptersInPrompt("the whole book")).toEqual([]);
  });

  it("knows the chapter and the environment of the page, and the environment a request names", () => {
    expect(routeChapter(chapterPage)).toBe(3);
    expect(routeChapter(scriptingPage)).toBe(5);
    expect(routeChapter(synopsisPage)).toBeUndefined();
    expect(levelInPrompt("consolida la sinossi", chapterPage)).toBe("design");
    expect(levelInPrompt("regenerate the scripts", synopsisPage)).toBe("scripting");
    expect(levelInPrompt("migliora la prosa", synopsisPage)).toBe("writing");
    expect(levelInPrompt("do it", synopsisPage)).toBe("design");
    expect(levelInPrompt("do it", scriptingPage)).toBe("scripting");
    expect(levelInPrompt("do it", chapterPage)).toBe("writing");
    expect(quotedText("Add: «Mira never shouts»")).toBe("Mira never shouts");
    expect(quotedText("Add an instruction: Mira never shouts")).toBe("Mira never shouts");
    expect(quotedText("Add an instruction")).toBeUndefined();
  });

  it("makes the arguments of each tool, and leaves out what the words do not say", () => {
    expect(environmentArgsFromPrompt("unit-status", "where are the scripts of chapters 2 and 4?", synopsisPage)).toEqual({ level: "scripting", chapters: [2, 4] });
    expect(environmentArgsFromPrompt("consolidate-units", "consolidate it", chapterPage)).toEqual({ level: "writing", chapters: [3] });
    expect(environmentArgsFromPrompt("reopen-units", "reopen the description of the book in the synopsis", synopsisPage)).toEqual({ level: "design", book: true });
    expect(environmentArgsFromPrompt("set-instruction", "for chapter 4 add: «Mira never shouts»", synopsisPage)).toEqual({ scope: "chapter", chapter: 4, text: "Mira never shouts" });
    expect(environmentArgsFromPrompt("set-instruction", "disable in-002", synopsisPage)).toEqual({ id: "in-002", status: "disabled" });
    expect(environmentArgsFromPrompt("set-instruction", "riattiva in-0007", synopsisPage)).toEqual({ id: "in-0007", status: "active" });
    expect(environmentArgsFromPrompt("set-instruction", "per la bozza: «frasi brevi»", synopsisPage)).toMatchObject({ scope: "draft", text: "frasi brevi" });
    expect(environmentArgsFromPrompt("start-editorial-run", "brainstorm chapter 2, exactly 3 rounds", synopsisPage)).toMatchObject({ preset: "brainstorm", chapters: [2], rounds: 3, exact: true });
    expect(environmentArgsFromPrompt("start-editorial-run", "riscrivi la prosa del capitolo 6 in 40 giri", synopsisPage)).toMatchObject({ preset: "chapter-writing", chapters: [6], mode: "rewrite" });
    expect(environmentArgsFromPrompt("start-editorial-run", "riscrivi la prosa del capitolo 6 in 40 giri", synopsisPage)).not.toHaveProperty("rounds");
    expect(environmentArgsFromPrompt("start-editorial-run", "review the book", synopsisPage)).toMatchObject({ preset: "book-review", mode: "review" });
    expect(environmentArgsFromPrompt("start-editorial-run", "plan the scenes of the synopsis", synopsisPage)).toMatchObject({ preset: "scene-design" });
    expect(environmentArgsFromPrompt("start-editorial-run", "progetta le scene della sinossi", synopsisPage)).toMatchObject({ preset: "scene-design" });
    expect(environmentArgsFromPrompt("start-editorial-run", "evaluate the synopsis", synopsisPage)).toMatchObject({ preset: "synopsis", mode: "evaluate" });
    expect(environmentArgsFromPrompt("generate-prose-proposal", "write chapter 2 from the script as a draft", synopsisPage)).toMatchObject({ chapter: 2, source: "script", target: "draft" });
    expect(environmentArgsFromPrompt("generate-prose-proposal", "the consolidated from my draft", chapterPage)).toMatchObject({ chapter: 3, source: "draft", target: "final" });
    expect(environmentArgsFromPrompt("generate-script-proposal", "scripts please", scriptingPage)).toMatchObject({ chapter: 5, prompt: "scripts please" });
    expect(environmentArgsFromPrompt("query-network", "what leads to chapter 7?", chapterPage)).toEqual({ chapter: 7 });
    expect(environmentArgsFromPrompt("query-memory", "what was decided about «the watch»?", chapterPage)).toEqual({ chapter: 3, query: "the watch" });
    expect(environmentArgsFromPrompt("decide-proposal", "use cand-abc123def of chapter 2", synopsisPage)).toEqual({ kind: "synopsis", proposal: "cand-abc123def", chapter: 2, decision: "use" });
    expect(environmentArgsFromPrompt("merge-versions", "merge the scripts: «keep the storm»", scriptingPage)).toMatchObject({ kind: "script", chapter: 5, prompt: "keep the storm" });
  });
});

describe("the tools of the environments", () => {
  it("are listed once each, every one the Copilot knows, in the order the model reads them: what reads first", () => {
    const ids = ENVIRONMENT_TOOLS.map((tool) => tool.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual([...ENVIRONMENT_TOOL_IDS].sort());
    expect(ids.slice(0, 4)).toEqual(["unit-status", "compare-versions", "query-network", "query-memory"]);
    for (const tool of ENVIRONMENT_TOOLS) expect(environmentTool(tool.id)).toBe(tool);
    expect(environmentTool("write-anything")).toBeUndefined();
  });
});
