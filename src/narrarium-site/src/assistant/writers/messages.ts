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

/** `text` is the writer's own (`copilotWriters.noAi`, in the language of the request): the English one is for a caller that has no request. */
export function noAiMessage(text = "No AI integration is configured yet. Add an Azure OpenAI or OpenAI-compatible provider in Settings -> AI integrations."): AssistantMessage {
  return makeAssistantMessage("assistant", text);
}

const ITALIAN_WORDS = /(?<![\p{L}\p{N}_])(?:capitol[oi]|sinossi|scalett[ae]|scen[ae]|paragraf[oi]|aggiungi|aggiorna(?:re)?|sposta|elimina|riscrivi|cambia|crea(?:re)?|scrivi|scrivere|salva(?:re)?|valuta(?:re)?|non|senza|evita|trama|riassunto|appunto|personaggio|nel|nella|della|dopo|prima|che|cosa|come|il|la|una?)(?![\p{L}\p{N}_])/giu;
const ENGLISH_WORDS = /(?<![\p{L}\p{N}_])(?:chapters?|synopsis|outline|plot|resume|paragraphs?|the|move|add|delete|rewrite|change|create|update|write|save|evaluate|don't|not|without|avoid|after|before|what|how|in)(?![\p{L}\p{N}_])/giu;

/** Whether a request is written in Italian, for the words of the Copilot that are not the model's: the language it shows, and the app's when it shows none. */
export function promptIsItalian(prompt: string, settings: AppSettings): boolean {
  const normalized = prompt.replace(/[’‘]/g, "'");
  const italian = normalized.match(ITALIAN_WORDS)?.length ?? 0;
  const english = normalized.match(ENGLISH_WORDS)?.length ?? 0;
  if (italian !== english) return italian > english;
  return settings.ui.language === "it";
}
