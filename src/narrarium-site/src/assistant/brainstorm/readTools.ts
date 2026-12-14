import { z } from "zod";
import { readCatalogueArgs, catalogueArgsLine } from "@/assistant/catalogueArgs";
import { SECRET_CANON_KEYS } from "@/assistant/pages/canon";
import { compactToolLines, toolData, toolRefused } from "@/assistant/scopedTools";
import { ensureBuiltinCopilotToolsRegistered } from "@/assistant/tools/builtinTools";
import { copilotToolRegistry, isCopilotToolIdEnabled } from "@/assistant/tools/registry";
import type { PageEnv } from "@/assistant/pages/types";
import type { ToolLoopOutcome } from "@/assistant/toolLoop";
import type { PromptInput } from "@/assistant/writers/promptInput";
import type { AppSettings } from "@/types/settings";

/**
 * The tools of the Copilot's catalogue that only READ the book (or open a page) and that Brainstorm runs: a search of the book, the reads of a chapter, a scene or a
 * canon entry, and the opening of a page. They are the Copilot's own handlers, called with the book of the request; none of them writes, and nothing else of the catalogue
 * is reachable from here (`BRAINSTORM_CATALOGUE` is the allowlist, and this list is what of it the runner executes besides the Design tools of the Studio). The secrets and the
 * timeline are not among them: Brainstorm sees no secret, and the Copilot's `get-secret` answers by the story position, which a page of the design does not have.
 */
export const BRAINSTORM_READ_TOOL_IDS = ["search-book", "get-book", "get-chapter", "get-paragraph", "get-character", "get-location", "get-faction", "get-item", "navigate-app"] as const;
export type BrainstormReadToolId = (typeof BRAINSTORM_READ_TOOL_IDS)[number];

const ARGS: Record<BrainstormReadToolId, string> = {
  "search-book": '{"query":"search terms"}',
  "get-book": "{}",
  "get-chapter": '{"chapter"?:number|"title"|"last"}',
  "get-paragraph": '{"chapter"?:number|"title","paragraph"?:number|"title"|"last"}',
  "get-character": '{"name":"the character"}',
  "get-location": '{"name":"the location"}',
  "get-faction": '{"name":"the faction"}',
  "get-item": '{"name":"the item"}',
  "navigate-app": '{"target":"where to go, e.g. chapter 3, research, reader"}',
};
const reference = z.union([z.number().int().min(1).max(9_999), z.string().trim().min(1).max(160)]);
const SCHEMA = z.object({ query: z.string().trim().min(1).max(300).optional(), name: z.string().trim().min(1).max(160).optional(), target: z.string().trim().min(1).max(160).optional(), chapter: reference.optional(), paragraph: reference.optional() }).strict();
const SECRET_LINE = new RegExp(`^- (?:${[...SECRET_CANON_KEYS].join("|")}):`);

export const isBrainstormReadToolId = (id: string): id is BrainstormReadToolId => (BRAINSTORM_READ_TOOL_IDS as readonly string[]).includes(id);

/** The read tools a scope's allowlist names that the author left on in Settings. */
export function brainstormReadTools(allowed: "all" | readonly string[], settings: AppSettings): BrainstormReadToolId[] {
  if (allowed === "all") return [];
  ensureBuiltinCopilotToolsRegistered();
  return BRAINSTORM_READ_TOOL_IDS.filter((id) => allowed.includes(id) && isCopilotToolIdEnabled(settings, id));
}

/** The tools as the model reads them in Brainstorm's instructions. */
export function brainstormReadToolLines(ids: readonly BrainstormReadToolId[]): string[] {
  ensureBuiltinCopilotToolsRegistered();
  return compactToolLines(ids.map((id) => ({ id, args: ARGS[id], description: copilotToolRegistry.get(id)?.description ?? id })));
}

/** What a call to one of them gives: the text it read (for the next round), or the page it opens (which ends the turn with its message). */
export async function runBrainstormReadTool(call: { tool: string; args?: unknown }, env: PageEnv, allowed: readonly BrainstormReadToolId[]): Promise<ToolLoopOutcome> {
  const id = call.tool;
  if (!isBrainstormReadToolId(id) || !allowed.includes(id)) return toolRefused(id, `There is no tool «${id}».`, true);
  ensureBuiltinCopilotToolsRegistered();
  const descriptor = copilotToolRegistry.get(id);
  // Whatever the registry says, a tool that changes data is never run from here.
  if (!descriptor || descriptor.mutatesData) return toolRefused(id, `${id} is not a tool that Brainstorm runs.`);
  const given = SCHEMA.safeParse(call.args ?? {});
  if (!given.success) return toolRefused(id, `${id}: the arguments are not valid (${given.error.issues.map((issue) => `${issue.path.join(".") || "args"}: ${issue.message}`).join("; ")}), so nothing was run. It takes ${ARGS[id]}.`);
  const typed = catalogueArgsLine(id) ? readCatalogueArgs(id, { ...(given.data.chapter !== undefined ? { chapter: given.data.chapter } : {}), ...(given.data.paragraph !== undefined ? { paragraph: given.data.paragraph } : {}) }) : null;
  if (typed && typed.ok === false) return toolRefused(id, typed.error);
  // The words the handler reads: what the model asked for, else the author's own.
  const words = id === "navigate-app" && given.data.target ? `open ${given.data.target}` : given.data.query ?? given.data.target ?? given.data.name ?? env.prompt;
  const input: PromptInput & { book: PageEnv["book"]; branch: string; token: string } = {
    prompt: words, context: env.context, settings: env.settings, history: [], compactSummary: "", compactedMessageCount: 0, attachments: [], branch: env.branch,
    accountScope: env.accountScope, book: env.book, token: env.token, ...(env.signal ? { signal: env.signal } : {}), ...(typed?.ok ? { toolArgs: typed.value } : {}),
  };
  try {
    const message = await run(id, input);
    if (message.action) return { tool: id, kind: "answer", message };
    return toolData(id, message.text.split("\n").filter((line) => !SECRET_LINE.test(line)).join("\n"));
  } catch (error) {
    return toolRefused(id, `${id} could not be run: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function run(id: BrainstormReadToolId, input: PromptInput & { book: PageEnv["book"]; branch: string; token: string }) {
  const [info, notes, repository] = await Promise.all([import("@/assistant/writers/info"), import("@/assistant/writers/notes"), import("@/assistant/writers/repository")]);
  switch (id) {
    case "search-book": return notes.searchCurrentBook(input);
    case "get-book": return info.getBookInfo(input);
    case "get-chapter": return info.getChapterInfo(input);
    case "get-paragraph": return info.getParagraphInfo(input);
    case "get-character": return info.getCanonEntityInfo("characters", input);
    case "get-location": return info.getCanonEntityInfo("locations", input);
    case "get-faction": return info.getCanonEntityInfo("factions", input);
    case "get-item": return info.getCanonEntityInfo("items", input);
    case "navigate-app": return repository.navigateFromPrompt(input);
  }
}
