import i18n from "@/i18n";
import "@/i18n/copilotWriters";
import { type AppSettings } from "@/types/settings";
import { promptIsItalian } from "./messages";

export type WriterTextInput = { prompt: string; settings: AppSettings };
export type WriterText = (key: string, vars?: Record<string, unknown>) => string;

/** The words of an immediate writer (`copilotWriters.*`), in the language of the author's request and, when the request does not show one, the app's. */
export function writerText(input: WriterTextInput): WriterText {
  const t = i18n.getFixedT(promptIsItalian(input.prompt, input.settings) ? "it" : "en");
  return (key, vars) => t(`copilotWriters.${key}`, vars ?? {}) as string;
}
