import { executeRouteChange, liveRouteChangeDeps } from "@/assistant/pages/routeChanges";
import { executePilotEdit } from "@/assistant/pages/autopilot";
import type { SettingsActionOutcome } from "@/assistant/settingsActions";
import { type AssistantAction, type AssistantMessage, useAssistantStore } from "@/assistant/store";
import { loadAutopilotRuntime } from "@/autopilot/loader";
import { useSettingsStore } from "@/store/settingsStore";
import { resolveWorkingCopyToken } from "@/types/settings";

type SettingsAction = Extract<AssistantAction, { kind: "confirm-route-change" | "confirm-pilot-edit" }>;

/**
 * What the confirm button of a settings card does (the route of an AI router task, the autopilot's plan), and what a spoken «yes» does: ONE function. The outcome (done, or the
 * reason it was not) is written on the message; a thrown error is recorded as a failure.
 */
export async function confirmSettingsAction(message: AssistantMessage & { action: SettingsAction }, input: { branch: string }): Promise<SettingsActionOutcome> {
  const { action } = message;
  const settings = useSettingsStore.getState().settings;
  const italian = settings.ui.language === "it";
  const record = (done: SettingsActionOutcome) => {
    useAssistantStore.getState().updateMessage(message.id, { action: { ...action, outcome: done } as SettingsAction, text: `${message.text}\n\n${done.text}` });
    return done;
  };
  try {
    if (action.kind === "confirm-route-change") return record(await executeRouteChange(action, await liveRouteChangeDeps(), italian));
    const book = settings.books.find((entry) => entry.id === action.bookId);
    return record(await executePilotEdit({ action, book, branch: input.branch, token: book ? resolveWorkingCopyToken(book, settings) : "", settings, italian, runtime: await loadAutopilotRuntime() }));
  } catch (error) {
    return record({ status: "failed", text: error instanceof Error ? error.message : String(error), at: new Date().toISOString() });
  }
}
