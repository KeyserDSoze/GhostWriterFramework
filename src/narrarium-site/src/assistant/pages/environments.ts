import { z } from "zod";
import { unitStatus } from "@/assistant/environment/tools";
import { toolData, type ScopedToolOutcome } from "@/assistant/scopedTools";
import type { PageCapability, PageEnv, PageTool } from "@/assistant/pages/types";

/**
 * The hubs of Scripting and Writing with the Copilot: it sees where the chapters of the environment stand (to do, in progress, in review, awaiting a decision,
 * consolidated or reopened, with what is stale and what waits), exactly as the environment's own tool reads it. Everything that changes something here (consolidating,
 * reopening, instructions, runs, proposals of a Script or of prose, comparing, merging, asking the readers or the Director) is a tool of the environments, each with
 * the card the author confirms and the cost it shows; this page adds no way to write.
 */

const PROMPT = [
  "The author is on the hub of Scripting (the Scripts of the chapters) or of Writing (their prose): the chapters go from to do to consolidated, one environment at a time.",
  "To know where the chapters stand call read_environment_units (the environment of this page unless you name another); to change anything use the tools of the environments (consolidate-units, reopen-units, set-instruction, generate-script-proposal, generate-prose-proposal, compare-versions, merge-versions, regenerate-with-prompt, ask-readers, ask-director): each one shows the author a card to confirm, with what it costs.",
].join(" ");

type Level = "design" | "scripting" | "writing";

/** The environment the page is: Scripting on the Scripting pages, Writing everywhere else a chapter's prose is. */
export function levelOfRoute(env: Pick<PageEnv, "context">): Level {
  const route = env.context.route;
  return route?.kind === "book-scripting" ? "scripting" : "writing";
}

const chapterList = z.array(z.number().int().min(1).max(100_000)).min(1).max(100);
export const environmentUnitsSchema = z.object({ level: z.enum(["design", "scripting", "writing"]).optional(), chapters: chapterList.optional() }).strict();

const readUnits: PageTool = {
  id: "read_environment_units",
  description: "the state of the chapters in an environment (to do, in progress, in review, awaiting a decision, consolidated or reopened, with what is stale, the proposals waiting and the persistent instructions that apply): the environment of this page (Scripting or Writing) unless \"level\" names another",
  args: '{"level"?:"design"|"scripting"|"writing","chapters"?:[number]}',
  schema: environmentUnitsSchema as never,
  async run(args: { level?: Level; chapters?: number[] }, env: PageEnv): Promise<ScopedToolOutcome> {
    const outcome = await unitStatus.run({ level: args.level ?? levelOfRoute(env), ...(args.chapters ? { chapters: args.chapters } : {}) } as never, env);
    return outcome.kind === "data" ? toolData("read_environment_units", outcome.text) : { ...outcome, tool: "read_environment_units" };
  },
};

export const environmentsPage: PageCapability = {
  id: "environments",
  prompt: PROMPT,
  async state(env) {
    const outcome = await unitStatus.run({ level: levelOfRoute(env) } as never, env);
    return outcome.kind === "data" ? outcome.text : "";
  },
  tools: [readUnits],
};
