import { createProject, addBookToProject, addSagaToProject, browserProjectPorts, type ProjectOutcome, type ProjectPorts } from "@/project/projectActions";
import { renameBookInProject } from "@/project/projectRename";
import { entriesOfProject, projectPageHref, projectKeyOf, projectOwnerEntry } from "@/project/projectCatalog";
import { addExistingBookToSaga, removeVolumeFromSaga, renameSaga, openSagaProject, type SagaOutcome } from "@/saga/sagaActions";
import { browserSagaPorts, type SagaPorts } from "@/saga/sagaPorts";
import { isSagaEntry, sagaPageHref } from "@/saga/sagaCatalog";
import { isCopilotToolIdEnabled } from "@/assistant/tools/registry";
import { ensureBuiltinCopilotToolsRegistered } from "@/assistant/tools/builtinTools";
import { PAGE_TOOL } from "@/assistant/pages/registry";
import { isProjectActionShape, type ProjectActionOutcome, type ProjectOp } from "@/assistant/settingsActions";
import { useAssistantStore, type AssistantAction, type AssistantMessage } from "@/assistant/store";
import { useSettingsStore } from "@/store/settingsStore";
import type { AppSettings, BookEntry } from "@/types/settings";

export type ProjectAction = Extract<AssistantAction, { kind: "confirm-project-action" }>;

const say = (italian: boolean, en: string, it: string): string => (italian ? it : en);

/** What the confirmation needs of the app: the settings (the switch «Change This Page»), and the ports of the library and the working copies the pages use. A test gives its own. */
export interface ProjectActionDeps {
  settings: AppSettings;
  projectPorts: ProjectPorts;
  sagaPorts: SagaPorts;
  now?: () => Date;
}

export async function liveProjectActionDeps(): Promise<ProjectActionDeps> {
  const { saveSettingsNow } = await import("@/drive/useSettings");
  return { settings: useSettingsStore.getState().settings, projectPorts: browserProjectPorts({ save: saveSettingsNow }), sagaPorts: browserSagaPorts({ save: saveSettingsNow }) };
}

const link = (italian: boolean, en: string, it: string, to: string) => ({ label: say(italian, en, it), to });
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** What a project outcome says in the author's words. `conflict` is a file changed after the card was made: nothing was written. */
function projectOutcome(outcome: ProjectOutcome, italian: boolean, at: string, done: { text: string; entryIds?: (entries: BookEntry[]) => string[]; links?: (entries: BookEntry[]) => ProjectActionOutcome["links"] }): ProjectActionOutcome {
  switch (outcome.status) {
    case "done": {
      const warning = outcome.warning ? say(italian, ` The library could not be saved (${outcome.warning}): it is saved with the next change, and the project's page adds what is missing.`, ` La libreria non si è potuta salvare (${outcome.warning}): si salva col prossimo cambiamento, e la pagina del progetto aggiunge quello che manca.`) : "";
      return { status: "done", at, text: `${done.text}${warning}`, entryIds: outcome.entries.map((entry) => entry.id), ...(done.links ? { links: done.links(outcome.entries) } : {}) };
    }
    case "conflict": return { status: "refused", at, text: say(italian, "A file of the project changed after this proposal was made: nothing was written. Ask me again.", "Un file del progetto è cambiato dopo questa proposta: non è stato scritto nulla. Chiedimelo di nuovo.") };
    case "refused": return { status: "refused", at, text: outcome.reason === "working-copy-missing" ? say(italian, "The project's working copy is not on this device: nothing was changed.", "La copia di lavoro del progetto non è su questo dispositivo: non è stato cambiato nulla.") : say(italian, `Not done: ${outcome.detail ?? outcome.reason}. Nothing was changed.`, `Non fatto: ${outcome.detail ?? outcome.reason}. Non è stato cambiato nulla.`) };
    case "failed": return { status: "failed", at, text: say(italian, `It was not done: ${outcome.detail}`, `Non è stato fatto: ${outcome.detail}`) };
  }
}

function sagaOutcome(outcome: SagaOutcome, italian: boolean, at: string, doneText: string, entryIds: string[], links: ProjectActionOutcome["links"]): ProjectActionOutcome {
  switch (outcome.status) {
    case "done": return { status: "done", at, text: outcome.warning ? `${doneText} ${say(italian, `The library could not be saved (${outcome.warning}).`, `La libreria non si è potuta salvare (${outcome.warning}).`)}` : doneText, entryIds, links };
    case "half-done": return { status: "done", at, text: `${doneText} ${say(italian, `The library's cache of it could not be saved (${outcome.detail}); the saga's page repairs it.`, `La cache della libreria non si è potuta salvare (${outcome.detail}); la pagina della saga la ripara.`)}`, entryIds, links };
    case "conflict": return { status: "refused", at, text: say(italian, "A file changed after this proposal was made: nothing was written. Ask me again.", "Un file è cambiato dopo questa proposta: non è stato scritto nulla. Chiedimelo di nuovo.") };
    case "refused": {
      const refusal = outcome.refusal;
      const detail = "detail" in refusal ? refusal.detail : refusal.reason;
      const words: Record<string, [string, string]> = {
        already: ["it is a volume of this saga already", "è già un volume di questa saga"],
        "other-saga": ["it belongs to another saga", "appartiene a un'altra saga"],
        "other-repository": ["it is in another repository", "è in un altro repository"],
        "book-not-here": ["its working copy is not on this device", "la sua copia di lavoro non è su questo dispositivo"],
        "no-manifest": ["the saga has no saga.md", "la saga non ha saga.md"],
        "is-saga": ["a saga cannot be a volume", "una saga non può essere un volume"],
        "no-title": ["a title is needed", "serve un titolo"],
      };
      const known = words[refusal.reason];
      return { status: "refused", at, text: say(italian, `Not done: ${known ? known[0] : detail}. Nothing was changed.`, `Non fatto: ${known ? known[1] : detail}. Non è stato cambiato nulla.`) };
    }
    case "failed": return { status: "failed", at, text: say(italian, `It was not done: ${outcome.detail}`, `Non è stato fatto: ${outcome.detail}`) };
  }
}

/**
 * Runs the operation a confirmed card describes, with the SAME functions the pages run (`createProject`, `addBookToProject`, `addSagaToProject`, `addExistingBookToSaga`,
 * `removeVolumeFromSaga`, `renameSaga`, `renameBookInProject`): checked again first (the shape, the switch «Change This Page» that the tool which proposed it follows, and that
 * what it names is still in the library), so a forged, stale or switched-off card writes nothing. It costs nothing and calls no AI. What it did, or why it did not, is the outcome.
 */
export async function executeProjectAction(action: ProjectAction, deps: ProjectActionDeps): Promise<ProjectActionOutcome> {
  const italian = action.language === "it";
  const at = (deps.now?.() ?? new Date()).toISOString();
  ensureBuiltinCopilotToolsRegistered();
  if (!isProjectActionShape(action)) return { status: "refused", text: say(italian, "This is not a valid proposal: nothing was changed.", "Questa non è una proposta valida: non è stato cambiato nulla."), at };
  if (!isCopilotToolIdEnabled(deps.settings, PAGE_TOOL)) return { status: "refused", text: say(italian, "Changing projects from the Copilot is turned off (Settings > Tools for Copilot, «Change This Page»): nothing was changed.", "Cambiare i progetti dal Copilot è disattivato (Impostazioni > Strumenti del Copilot, «Modifica questa pagina»): non è stato cambiato nulla."), at };
  const { projectPorts, sagaPorts } = deps;
  const op: ProjectOp = action.op;
  const library = () => sagaPorts.books();
  const entryOf = (id: string) => library().find((entry) => entry.id === id);
  const gone = (what: string): ProjectActionOutcome => ({ status: "refused", at, text: say(italian, `«${what}» is not in the library any more: nothing was changed.`, `«${what}» non è più nella libreria: non è stato cambiato nulla.`) });
  try {
    switch (op.type) {
      case "create-project": {
        const created = await createProject(projectPorts, { storage: "local-only", title: op.title, language: op.language, description: op.description || undefined, saga: op.saga ? { title: op.saga.title, description: op.saga.description || undefined } : null, books: op.books.map((book) => ({ title: book.title })) });
        const saga = created.entries.find((entry) => entry.kind === "saga");
        const books = created.entries.filter((entry) => entry.kind !== "saga");
        const parts = [saga ? say(italian, `a saga «${saga.name}»`, `una saga «${saga.name}»`) : "", ...(books.length ? [books.map((book) => `«${book.name}»`).join(", ")] : [])].filter(Boolean).join(say(italian, " and its book(s) ", " e il/i suo/i libro/i "));
        return {
          status: "done",
          at,
          entryIds: created.entries.map((entry) => entry.id),
          text: say(italian, `The project «${op.title}» is created and kept on this device${parts ? `, with ${parts}` : ""}.${saga && !books.length ? " Next: ask me to add its first volume." : " Next: open the book and start from its Synopsis; ask me for the deep research of each volume when you want it (it uses AI credits, so I never start it on my own)."}${created.warning ? ` The library could not be saved (${created.warning}): it is saved with the next change.` : ""}`,
            `Il progetto «${op.title}» è creato e conservato su questo dispositivo${parts ? `, con ${parts}` : ""}.${saga && !books.length ? " Ora: chiedimi di aggiungere il suo primo volume." : " Ora: apri il libro e parti dalla Sinossi; chiedimi la ricerca approfondita di ogni volume quando la vuoi (usa crediti AI, quindi non la avvio mai da sola)."}${created.warning ? ` La libreria non si è potuta salvare (${created.warning}): si salva col prossimo cambiamento.` : ""}`),
          links: [
            ...(saga ? [link(italian, "Open the saga", "Apri la saga", sagaPageHref(saga.id))] : []),
            ...(books[0] ? [link(italian, `Open «${books[0].name}»`, `Apri «${books[0].name}»`, `/app/books/${books[0].id}`)] : []),
            link(italian, "Open the project", "Apri il progetto", projectPageHref(created.projectId)),
          ].slice(0, 4),
        };
      }
      case "add-book": {
        const entry = entryOf(op.projectId);
        if (!entry) return gone(op.title);
        const saga = op.sagaId ? entryOf(op.sagaId) : undefined;
        if (op.sagaId && !saga?.bookUid) return gone(op.title);
        const owner = projectOwnerEntry(entriesOfProject(library(), projectKeyOf(entry)), projectKeyOf(entry)) ?? entry;
        const outcome = await addBookToProject(projectPorts, owner, { title: op.title, ...(saga?.bookUid ? { sagaUid: saga.bookUid } : {}) });
        return projectOutcome(outcome, italian, at, {
          text: saga ? say(italian, `«${op.title}» is added as a volume of the saga «${saga.name}», in one change.`, `«${op.title}» è aggiunto come volume della saga «${saga.name}», in un solo cambiamento.`) : say(italian, `The book «${op.title}» is added to the project.`, `Il libro «${op.title}» è aggiunto al progetto.`),
          links: (entries) => [link(italian, `Open «${op.title}»`, `Apri «${op.title}»`, `/app/books/${entries[0]?.id}`), ...(saga ? [link(italian, "Open the saga", "Apri la saga", sagaPageHref(saga.id))] : [])],
        });
      }
      case "add-saga": {
        const entry = entryOf(op.projectId);
        if (!entry) return gone(op.title);
        const owner = projectOwnerEntry(entriesOfProject(library(), projectKeyOf(entry)), projectKeyOf(entry)) ?? entry;
        const outcome = await addSagaToProject(projectPorts, owner, { title: op.title, description: op.description || undefined });
        return projectOutcome(outcome, italian, at, { text: say(italian, `The saga «${op.title}» is added to the project. Next: ask me to add its first volume.`, `La saga «${op.title}» è aggiunta al progetto. Ora: chiedimi di aggiungere il suo primo volume.`), links: (entries) => [link(italian, "Open the saga", "Apri la saga", sagaPageHref(entries[0]?.id))] });
      }
      case "add-volume": {
        const saga = entryOf(op.sagaId);
        const book = entryOf(op.bookId);
        if (!saga || !isSagaEntry(saga)) return gone(op.sagaId);
        if (!book) return gone(op.bookId);
        const project = await openSagaProject(sagaPorts, saga);
        const outcome = await addExistingBookToSaga(sagaPorts, project, book);
        return sagaOutcome(outcome, italian, at, say(italian, `«${book.name}» is now a volume of the saga «${saga.name}».`, `«${book.name}» è ora un volume della saga «${saga.name}».`), [book.id], [link(italian, "Open the saga", "Apri la saga", sagaPageHref(saga.id))]);
      }
      case "remove-volume": {
        const saga = entryOf(op.sagaId);
        if (!saga || !isSagaEntry(saga)) return gone(op.sagaId);
        const uid = op.ref.replace(/^book:/, "");
        const book = library().find((entry) => entry.bookUid === uid && entry.kind !== "saga");
        const project = await openSagaProject(sagaPorts, saga);
        const outcome = await removeVolumeFromSaga(sagaPorts, project, { ref: op.ref, ...(book ? { book } : {}), title: op.title });
        return sagaOutcome(outcome, italian, at, say(italian, `«${op.title}» is out of the saga «${saga.name}». The book and its files are still there.`, `«${op.title}» è uscito dalla saga «${saga.name}». Il libro e i suoi file ci sono ancora.`), book ? [book.id] : [], [link(italian, "Open the saga", "Apri la saga", sagaPageHref(saga.id))]);
      }
      case "rename": {
        const entry = entryOf(op.entryId);
        if (!entry) return gone(op.title);
        if (isSagaEntry(entry)) {
          const project = await openSagaProject(sagaPorts, entry);
          const outcome = await renameSaga(sagaPorts, project, { title: op.title, description: project.manifest?.description ?? "" });
          return sagaOutcome(outcome, italian, at, say(italian, `The saga is now called «${op.title}».`, `La saga ora si chiama «${op.title}».`), [entry.id], [link(italian, "Open the saga", "Apri la saga", sagaPageHref(entry.id))]);
        }
        const outcome = await renameBookInProject(projectPorts, entry, op.title);
        if (outcome.status === "done" || outcome.status === "unchanged") return { status: "done", at, text: say(italian, `The book is now called «${op.title}».${outcome.status === "done" && outcome.warning ? ` The library could not be saved (${outcome.warning}).` : ""}`, `Il libro ora si chiama «${op.title}».${outcome.status === "done" && outcome.warning ? ` La libreria non si è potuta salvare (${outcome.warning}).` : ""}`), entryIds: [entry.id], links: [link(italian, `Open «${op.title}»`, `Apri «${op.title}»`, `/app/books/${entry.id}`)] };
        if (outcome.status === "conflict") return { status: "refused", at, text: say(italian, "A file changed after this proposal was made: nothing was written. Ask me again.", "Un file è cambiato dopo questa proposta: non è stato scritto nulla. Chiedimelo di nuovo.") };
        if (outcome.status === "refused") return { status: "refused", at, text: say(italian, `Not done: ${outcome.detail}. Nothing was changed.`, `Non fatto: ${outcome.detail}. Non è stato cambiato nulla.`) };
        return { status: "failed", at, text: say(italian, `It was not done: ${outcome.detail}`, `Non è stato fatto: ${outcome.detail}`) };
      }
    }
  } catch (error) {
    return { status: "failed", at, text: say(italian, `It was not done: ${reasonOf(error)}`, `Non è stato fatto: ${reasonOf(error)}`) };
  }
}

const running = new Map<string, Promise<ProjectActionOutcome>>();

/** What the confirm button of the project card does, and what a spoken «yes» does: ONE function. The outcome is written on the message. */
export async function confirmProjectAction(message: AssistantMessage & { action: ProjectAction }): Promise<ProjectActionOutcome> {
  const { action } = message;
  if (action.outcome) return action.outcome;
  // The button and a spoken «yes» are one operation: a second call while it runs waits for the first.
  const inflight = running.get(message.id);
  if (inflight) return inflight;
  const done = confirmOnce(message);
  running.set(message.id, done);
  try { return await done; } finally { running.delete(message.id); }
}

async function confirmOnce(message: AssistantMessage & { action: ProjectAction }): Promise<ProjectActionOutcome> {
  const { action } = message;
  const record = (outcome: ProjectActionOutcome) => {
    useAssistantStore.getState().updateMessage(message.id, { action: { ...action, outcome } as ProjectAction, text: `${message.text}\n\n${outcome.text}` });
    return outcome;
  };
  try {
    return record(await executeProjectAction(action, await liveProjectActionDeps()));
  } catch (error) {
    return record({ status: "failed", text: reasonOf(error), at: new Date().toISOString() });
  }
}
