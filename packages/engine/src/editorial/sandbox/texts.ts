import { isItalian } from "../../util/text.js";

/** Why an act on a sandbox was refused (the code a host branches on; the message is for the author). */
export type SandboxErrorCode =
  | "invalid"
  | "not_found"
  | "unreadable"
  | "exists"
  | "not_active"
  | "reserved_path"
  | "unsafe_path"
  | "too_many_files"
  | "not_in_sandbox"
  | "confirm_required";

/** A refusal of a sandbox: its manifest cannot be read, it is not there, it is set aside, or the act is not one it allows. The message is in the language asked. */
export class SandboxError extends Error {
  constructor(readonly code: SandboxErrorCode, message: string, readonly path?: string) {
    super(message);
    this.name = "SandboxError";
  }
}

/** Whether an error is a refusal of a sandbox (also across bundles, by name). */
export function isSandboxError(error: unknown): error is SandboxError {
  return error instanceof SandboxError || (typeof error === "object" && error !== null && (error as { name?: unknown }).name === "SandboxError");
}

const TEXTS = {
  invalid_id: ["«%s» is not the id of a sandbox (sb- followed by 6 to 32 lowercase letters or digits).", "«%s» non è l'id di una sandbox (sb- seguito da 6 a 32 lettere minuscole o cifre)."],
  title_empty: ["A sandbox needs a title.", "Una sandbox ha bisogno di un titolo."],
  title_long: ["The title of a sandbox has at most %s characters.", "Il titolo di una sandbox ha al massimo %s caratteri."],
  description_long: ["The description of a sandbox has at most %s characters.", "La descrizione di una sandbox ha al massimo %s caratteri."],
  label_long: ["The label of the scope of a sandbox has at most %s characters.", "L'etichetta dell'ambito di una sandbox ha al massimo %s caratteri."],
  scope_too_many: ["The scope of a sandbox names at most %s references.", "L'ambito di una sandbox nomina al massimo %s riferimenti."],
  scope_ref: ["«%s» is not a reference (such as chapter:7 or scene:sc-…).", "«%s» non è un riferimento (come chapter:7 o scene:sc-…)."],
  actor: ["«%s» cannot act on a sandbox: only the author, the autopilot or an MCP client.", "«%s» non può agire su una sandbox: solo l'autore, l'autopilota o un client MCP."],
  same_id: ["A copy needs an id of its own.", "Una copia ha bisogno di un id suo."],
  exists: ["The sandbox %s already exists.", "La sandbox %s esiste già."],
  not_found: ["There is no sandbox %s.", "Non esiste nessuna sandbox %s."],
  unreadable: ["The sandbox %s cannot be read (%s): nothing is done with it until its sandbox.json is corrected, or the sandbox is cleaned up.", "La sandbox %s non si legge (%s): non ci si fa nulla finché il suo sandbox.json non è corretto, o la sandbox non viene eliminata."],
  not_active: ["The sandbox «%s» is %s: restore it before working in it.", "La sandbox «%s» è %s: ripristinala prima di lavorarci."],
  reserved_path: ["%s belongs to the sandboxes themselves: a sandbox never writes there.", "%s appartiene alle sandbox stesse: una sandbox non ci scrive mai."],
  unsafe_path: ["%s is not a safe path of the book.", "%s non è un percorso sicuro del libro."],
  too_many_files: ["The sandbox would hold more than %s files: clean it up, or start another one.", "La sandbox conterrebbe più di %s file: ripuliscila, o aprine un'altra."],
  confirm_required: ["Cleaning up the sandbox «%s» deletes its files for good: confirm it to go on.", "Eliminare la sandbox «%s» ne cancella i file per sempre: conferma per procedere."],
  not_in_sandbox: ["The sandbox does not hold %s: there is nothing to rebase.", "La sandbox non contiene %s: non c'è niente da riallineare."],
  no_paths: ["Choose at least one file to promote.", "Scegli almeno un file da promuovere."],
  too_many_paths: ["At most %s files are promoted at once.", "Si promuovono al massimo %s file alla volta."],
  reserved_editorial: ["%s is the sandbox's own work (its runs, versions and machinery): it is never promoted.", "%s è il lavoro della sandbox stessa (i suoi giri, le sue versioni e i suoi meccanismi): non si promuove mai."],
  reserved_memory: ["%s is the sandbox's own editorial memory: it is never promoted; import its ideas one by one instead.", "%s è la memoria editoriale della sandbox: non si promuove mai; importane invece le idee una per una."],
  reserved_history: ["%s is the sandbox's archive of its own versions: it is never promoted.", "%s è l'archivio delle versioni della sandbox stessa: non si promuove mai."],
  reserved_machinery: ["%s belongs to the autopilot of the sandbox: it is never promoted.", "%s appartiene all'autopilota della sandbox: non si promuove mai."],
  no_difference: ["%s is the same in the sandbox and in the book: there is nothing to promote.", "%s è uguale nella sandbox e nel libro: non c'è niente da promuovere."],
  conflict: ["%s changed in the book since the sandbox took it: confirm the sandbox's version over it (rebase) before promoting it.", "%s è cambiato nel libro da quando la sandbox l'ha preso: conferma la versione della sandbox sopra di esso (riallinea) prima di promuoverlo."],
  promotion_refused: ["Nothing was promoted: %s of the chosen files cannot be.", "Non è stato promosso nulla: %s dei file scelti non si possono promuovere."],
  promotion_conflict: ["The book or the sandbox changed while promoting: nothing was written, try again.", "Il libro o la sandbox sono cambiati durante la promozione: non è stato scritto nulla, riprova."],
  promotion_failed: ["The promotion could not be written (%s): nothing was changed.", "La promozione non è stata scritta (%s): non è cambiato nulla."],
  changeset_title: ["Promotion from the sandbox «%s»", "Promozione dalla sandbox «%s»"],
  changeset_reason: ["The author promoted %s file(s) of the sandbox %s.", "L'autore ha promosso %s file della sandbox %s."],
  no_ideas: ["Choose at least one idea to import.", "Scegli almeno un'idea da importare."],
  too_many_ideas: ["At most %s ideas are imported at once.", "Si importano al massimo %s idee alla volta."],
  idea_not_found: ["There is no idea %s in the sandbox's memory.", "Non c'è nessuna idea %s nella memoria della sandbox."],
  idea_in_book: ["The idea %s is already in the book's memory.", "L'idea %s è già nella memoria del libro."],
  book_memory_unreadable: ["The book's memory cannot be read (%s): nothing was imported, nothing was written over.", "La memoria del libro non si legge (%s): non è stato importato nulla, non è stato sovrascritto nulla."],
  sandbox_memory_unreadable: ["The sandbox's memory cannot be read (%s): nothing was imported.", "La memoria della sandbox non si legge (%s): non è stato importato nulla."],
  import_lost: ["The book's memory could not keep %s: nothing was imported.", "La memoria del libro non ha potuto tenere %s: non è stato importato nulla."],
  copy_suffix: [" (copy)", " (copia)"],
  status_active: ["active", "attiva"],
  status_archived: ["archived", "archiviata"],
  status_promoted: ["promoted", "promossa"],
  status_discarded: ["discarded", "scartata"],
} as const;

/** A sentence of the sandbox in the language asked, each `%s` replaced by the next value. Not part of the public API. */
export function sandboxText(key: keyof typeof TEXTS, language: string | undefined, ...values: Array<string | number>): string {
  let index = 0;
  return TEXTS[key][isItalian(language) ? 1 : 0].replace(/%s/g, () => String(values[index++] ?? ""));
}
