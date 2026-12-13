import { describe, expect, it } from "vitest";
import { designEnvironmentTools } from "@/assistant/brainstorm/environment";
import { BRAINSTORM_CATALOGUE } from "@/assistant/scopes/defs/planning";
import { scopeById } from "@/assistant/scopes";
import { toolsOfScope } from "@/assistant/scopes/describe";
import { DEFAULT_SETTINGS } from "@/types/settings";

// The Design tools of the Studio inside Brainstorm: the ones the scope names, for the design only. Whatever the model writes, Scripts, prose and chapters are refused in code.

const tools = designEnvironmentTools(toolsOfScope(scopeById("planning-studio")!).catalogue, DEFAULT_SETTINGS);
const tool = (id: string) => tools.find((entry) => entry.id === id)!;
const run = (id: string, args: unknown) => tool(id).run(args as never, {} as never);

describe("the Design tools of Brainstorm", () => {
  it("are the environment tools of the scope's allowlist, and never a tool that writes prose or Scripts", () => {
    const ids = tools.map((entry) => entry.id);
    expect(ids).toEqual(expect.arrayContaining(["unit-status", "start-editorial-run", "consolidate-units", "compare-versions", "ask-director"]));
    for (const id of ids) expect(BRAINSTORM_CATALOGUE).toContain(id);
    for (const id of ["generate-prose-proposal", "generate-script-proposal"]) expect(ids).not.toContain(id);
  });

  it("refuse a level, a kind, a preset or an instruction that is not of the design, before anything runs", async () => {
    for (const [id, args] of [
      ["unit-status", { level: "writing" }],
      ["consolidate-units", { level: "scripting", chapters: [1] }],
      ["compare-versions", { kind: "prose", chapter: 2 }],
      ["decide-proposal", { kind: "script", proposal: "p", decision: "use" }],
      ["start-editorial-run", { preset: "scene-writing", chapters: [1] }],
      ["start-editorial-run", { preset: "chapter-design", chapters: [1], apply: "delegate" }],
      ["start-editorial-run", { preset: "chapter-design", chapters: [1], apply: "replace" }],
      ["set-instruction", { scope: "prose", text: "Shorter sentences." }],
    ] as const) {
      const outcome = await run(id, args);
      expect(outcome.kind, id).toBe("refused");
      expect((outcome as { text: string }).text, id).toMatch(/design of the book only|author's to give/);
    }
  });
});
