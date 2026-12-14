import { type LiveReadingState } from "@/assistant/liveStrofe";
import { type AppSettings, type ChatCapability } from "@/types/settings";
import { type AssistantAttachment, type AssistantMessage } from "@/assistant/store";
import { type AttachmentImportTarget } from "@/assistant/attachmentImport";
import { type CatalogueArgs } from "@/assistant/catalogueArgs";
import { type LlmMessage } from "@/assistant/llm";
import { type LoadedPage } from "@/assistant/pages/types";
import { type LoadedWriterContext } from "@/assistant/context";
import { NoCompletionCandidatesError, completeTextRouted } from "@/assistant/router";
import { StructuredOutputError, parseStructuredOutput } from "@/assistant/structuredOutput";
import { type SpokenTurnEvents } from "@/assistant/spokenTurn";
import { type z } from "zod";

export async function completeForTask(
  settings: AppSettings,
  messages: LlmMessage[],
  capability: ChatCapability,
  options: { accountScope: string | null; signal?: AbortSignal; label?: string; onText?: (text: string) => void; validateText?: (text: string) => void },
): Promise<string | null> {
  try {
    return await completeTextRouted(settings, messages, capability, options);
  } catch (err) {
    if (err instanceof NoCompletionCandidatesError) return null;
    throw err;
  }
}

export async function completeStructuredForTask<T>(settings: AppSettings, messages: LlmMessage[], capability: ChatCapability, schema: z.ZodType<T>, options: { accountScope: string | null; signal?: AbortSignal; label: string }): Promise<T> {
  const raw = await completeForTask(settings, messages, capability, { ...options, validateText: (text) => { parseStructuredOutput(text, schema); } });
  if (!raw) throw new StructuredOutputError("No configured model returned structured output.");
  return parseStructuredOutput(raw, schema);
}

export type PromptInput = {
  prompt: string;
  context: LoadedWriterContext;
  settings: AppSettings;
  history: AssistantMessage[];
  compactSummary: string;
  compactedMessageCount: number;
  attachments: AssistantAttachment[];
  attachmentTarget?: AttachmentImportTarget;
  branch: string;
  /** A voice turn: the Copilot also says what the author hears (`spoken`), apart from what they read (see `spokenTurn`). */
  voice?: boolean;
  signal?: AbortSignal;
  onText?: (text: string) => void;
  /** The text channel of the Copilot's tool loop, which never carries a `<spoken>` block (`onText` of a voice turn filters it out for the plain route). */
  loopText?: (text: string) => void;
  onSpoken?: SpokenTurnEvents["onSpoken"];
  onToolCall?: SpokenTurnEvents["onToolCall"];
  requestOwner?: { requestId: string; sessionId: string };
  accountScope: string | null;
  /** The page the request was made on, when it has a contract with the Copilot: what the Copilot sees of it, and its tools. */
  page?: LoadedPage | null;
  /** What the author pasted with the request to be read, not obeyed (see `splitPrompt`): `prompt` is the instruction alone, and the model reads this as data. */
  material?: string;
  /** A one-turn route supplied by an explicit shell flow, such as repository recovery. */
  capability?: ChatCapability;
  /** What the model that called a tool of the catalogue said of its target and focus (see `catalogueArgs`): it only says which chapter or paragraph, never whether the tool may run. */
  toolArgs?: CatalogueArgs;
  /** What the author is listening to now (the stanzas of a reading, a rewrite waiting for their answer): the tools of the live reading exist only then. */
  liveReading?: LiveReadingState;
};
