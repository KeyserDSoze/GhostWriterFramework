import { isCopilotToolIdEnabled } from "@/assistant/tools/registry";
import { ensureBuiltinCopilotToolsRegistered } from "@/assistant/tools/builtinTools";
import { PAGE_TOOL } from "@/assistant/pages/registry";
import { isCreateSagaShape, type SagaCreationOutcome } from "@/assistant/settingsActions";
import { useAssistantStore, type AssistantAction, type AssistantMessage } from "@/assistant/store";
import { useSettingsStore } from "@/store/settingsStore";
import type { AppSettings, BookEntry } from "@/types/settings";

export type CreateSagaAction = Extract<AssistantAction, { kind: "confirm-create-saga" }>;

const say = (italian: boolean, en: string, it: string): string => (italian ? it : en);

/** What the confirmation needs of the app: the settings, and the creation the «New saga» form runs (`createSagaProject`, with the browser's ports). A test gives its own. */
export interface CreateSagaDeps {
  settings: AppSettings;
  create(input: { title: string; language: string; description: string }): Promise<{ entry: BookEntry }>;
  now?: () => Date;
}

export async function liveCreateSagaDeps(): Promise<CreateSagaDeps> {
  const [{ browserSagaPorts, createSagaProject }, { saveSettingsNow }] = await Promise.all([import("@/saga/sagaActions"), import("@/drive/useSettings")]);
  return { settings: useSettingsStore.getState().settings, create: (input) => createSagaProject(browserSagaPorts({ save: saveSettingsNow }), input) };
}

/**
 * Creates the saga a confirmed card describes, with the SAME function as the «New saga» form (`createSagaProject`: one local repository with `saga.md`, `book.md`, the Bible and
 * a README, and the entry in the library): checked again first (the shape, and the switch «Change This Page» that the tool that proposed it follows), so a forged or stale card
 * creates nothing. It costs nothing and calls no AI. What it did, or why it did not, is the outcome.
 */
export async function executeCreateSaga(action: CreateSagaAction, deps: CreateSagaDeps): Promise<SagaCreationOutcome> {
  const italian = action.language === "it";
  const at = (deps.now?.() ?? new Date()).toISOString();
  ensureBuiltinCopilotToolsRegistered();
  if (!isCreateSagaShape(action)) return { status: "refused", text: say(italian, "This is not a valid proposal of a saga: nothing was created.", "Questa non è una proposta di saga valida: non è stato creato nulla."), at };
  if (!isCopilotToolIdEnabled(deps.settings, PAGE_TOOL)) return { status: "refused", text: say(italian, "Creating a saga from the Copilot is turned off (Settings > Tools for Copilot, «Change This Page»): nothing was created.", "Creare una saga dal Copilot è disattivato (Impostazioni > Strumenti del Copilot, «Modifica questa pagina»): non è stato creato nulla."), at };
  try {
    const { entry } = await deps.create({ title: action.title, language: action.language, description: action.description });
    const { sagaPageHref, newBookInSagaHref } = await import("@/saga/sagaCatalog");
    return {
      status: "done",
      at,
      sagaId: entry.id,
      text: say(italian,
        `The saga «${action.title}» is created and kept on this device. Next: create its first volume from its page (the book is made there, with its own repository), then ask me for the deep research of each volume when you want it (it uses AI credits, so I never start it on my own).`,
        `La saga «${action.title}» è creata e conservata su questo dispositivo. Ora: crea il suo primo volume dalla sua pagina (il libro si crea lì, con un repository tutto suo); poi chiedimi la ricerca approfondita di ogni volume quando la vuoi (usa crediti AI, quindi non la avvio mai da sola).`),
      links: [
        { label: say(italian, "Open the saga", "Apri la saga"), to: sagaPageHref(entry.id) },
        { label: say(italian, "Create the first volume", "Crea il primo volume"), to: newBookInSagaHref(entry.id) },
      ],
    };
  } catch (error) {
    return { status: "failed", text: say(italian, `The saga was not created: ${error instanceof Error ? error.message : String(error)}`, `La saga non è stata creata: ${error instanceof Error ? error.message : String(error)}`), at };
  }
}

/** What the confirm button of the saga card does, and what a spoken «yes» does: ONE function. The outcome is written on the message. */
export async function confirmCreateSaga(message: AssistantMessage & { action: CreateSagaAction }): Promise<SagaCreationOutcome> {
  const { action } = message;
  if (action.outcome) return action.outcome;
  const record = (outcome: SagaCreationOutcome) => {
    useAssistantStore.getState().updateMessage(message.id, { action: { ...action, outcome } as CreateSagaAction, text: `${message.text}\n\n${outcome.text}` });
    return outcome;
  };
  try {
    return record(await executeCreateSaga(action, await liveCreateSagaDeps()));
  } catch (error) {
    return record({ status: "failed", text: error instanceof Error ? error.message : String(error), at: new Date().toISOString() });
  }
}
