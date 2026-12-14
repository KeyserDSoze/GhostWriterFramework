import { type AssistantMessage } from "@/assistant/store";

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
