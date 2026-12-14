import { type AssistantMessage } from "@/assistant/store";
import { type AppSettings } from "@/types/settings";

export function makeAssistantMessage(role: "assistant" | "system", text: string): AssistantMessage {
  return { id: crypto.randomUUID(), role, text };
}

export function mutationMessage(text: string, changedPaths: string[]): AssistantMessage {
  return {
    ...makeAssistantMessage("assistant", text),
    mutation: {
      changedPaths: [...new Set(changedPaths)].sort(),
      refresh: "book-structure-and-context",
    },
  };
}

export function noAiMessage(): AssistantMessage {
  return makeAssistantMessage("assistant", "No AI integration is configured yet. Add an Azure OpenAI or OpenAI-compatible provider in Settings -> AI integrations.");
}

/** Whether a request is written in Italian, for the words of the Copilot that are not the model's. */
export function promptIsItalian(prompt: string, settings: AppSettings): boolean {
  if (/(?<![\p{L}])(?:capitol[oi]|sinossi|scalett[ae]|scen[ae]|aggiungi|sposta|elimina|riscrivi|cambia|nel|nella|della|dopo|prima|che|cosa|il|la|una?)(?![\p{L}])/iu.test(prompt)) return true;
  if (/(?<![\p{L}])(?:chapter|synopsis|outline|the|move|add|delete|rewrite|change|after|before|what|in)(?![\p{L}])/iu.test(prompt)) return false;
  return settings.ui.language === "it";
}
