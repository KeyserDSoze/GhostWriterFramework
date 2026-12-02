import { bookEnv, type BookEnvInput } from "@/assistant/pages/registry";
import { runScopedTool, type ScopedToolOutcome } from "@/assistant/scopedTools";
import type { AssistantMessage } from "@/assistant/store";
import { environmentArgsFromPrompt } from "@/assistant/environment/fromPrompt";
import type { EnvironmentToolId } from "@/assistant/environment/ids";
import { ENVIRONMENT_TOOLS } from "@/assistant/environment/registry";
import { translator, type EnvironmentTool } from "@/assistant/environment/shared";

/**
 * A tool of the environments chosen by the keyword rules (a model that cannot call tools): its arguments read from the author's words, the same tool as in
 * the loop, and what it gave as the Copilot's answer — what it read, the change it proposes (the card to confirm), or why it did nothing.
 */

const REGISTRY: ReadonlyMap<string, EnvironmentTool> = new Map(ENVIRONMENT_TOOLS.map((tool) => [tool.id, tool]));

/** What a tool gave, as a message of the chat. */
export function environmentOutcomeMessage(outcome: ScopedToolOutcome): AssistantMessage {
  if (outcome.kind === "proposal") return outcome.message;
  return { id: crypto.randomUUID(), role: "assistant", text: outcome.text };
}

export async function runEnvironmentFromPrompt(id: EnvironmentToolId, input: BookEnvInput): Promise<AssistantMessage> {
  const env = bookEnv(input);
  const t = translator({ italian: Boolean(env?.italian ?? input.settings.ui.language === "it") });
  if (!env) return { id: crypto.randomUUID(), role: "assistant", text: t("environmentCopilot.refusal.noBook") };
  const tool = REGISTRY.get(id);
  if (!tool) return { id: crypto.randomUUID(), role: "assistant", text: t("environmentCopilot.refusal.notYet", { tool: id }) };
  const args = environmentArgsFromPrompt(id, input.prompt, input.context);
  // What the words do not say (the chapter, the text of an instruction) is asked of the author, never guessed.
  if (!tool.schema.safeParse(args).success) return { id: crypto.randomUUID(), role: "assistant", text: t("environmentCopilot.refusal.unclear") };
  return environmentOutcomeMessage(await runScopedTool(REGISTRY, { tool: id, args }, env, () => t("environmentCopilot.refusal.notYet", { tool: id })));
}
