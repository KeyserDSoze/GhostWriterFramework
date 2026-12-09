import { isBookConflictError, type BookStore } from "../book/store.js";
import { EditorialVersionError, SYNOPSIS_CANDIDATES_DIRECTORY, isPreviousVersion, listSynopsisCandidates } from "../editorial/versions/synopsis.js";
import { chooseSynopsisDraft } from "../editorial/versions/synopsis-choice.js";
import { listScriptCandidates, promoteScriptCandidate, SCRIPT_CANDIDATES_DIRECTORY } from "../script/candidates.js";
import { isScriptLedgerValidationError } from "../script/mutation.js";
import { isItalian } from "../util/text.js";
import type { PilotFillOutcome, PilotUnitPlan } from "./pilot-types.js";

/**
 * The fill of a create run (docs-internal/autopilot-squads-spec.md §2.1) for design and Scripts: a create run always ends with `apply: "ask"`, a proposal that never touches an
 * approved unit. Then, if the unit was EMPTY when the run began and is still empty (the proposal was made on the unit as it is: same hash), the created version is
 * applied as the unit's working text — never consolidated, `origin: autopilot` — because there is nothing to protect and the next unit builds on it. A unit that already
 * had content stays a proposal beside it. The fill uses the promotion functions that exist (`chooseSynopsisDraft`, `promoteScriptCandidate`), so every check of the
 * author's own choice applies (locks, stale, frozen); a refused fill leaves the proposal and says why. The prose's fill is `pilot-writing.ts`.
 */

export interface FillPorts {
  store: BookStore;
  now: () => Date;
  language: string;
}

const REFUSAL_MAX = 400;

async function readAll(store: BookStore, prefix: string): Promise<Array<{ path: string; content: string; hash: string }>> {
  const paths = (await store.list()).map((entry) => entry.path).filter((path) => path.startsWith(`${prefix}/`) && path.endsWith(".md"));
  if (!paths.length) return [];
  return store.readMany ? store.readMany(paths) : (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
}

/** The fill of a design unit: the draft the run made, used as the entry (or the description) when the unit was empty. */
export async function fillDesignUnit(ports: FillPorts, unit: Pick<PilotUnitPlan, "action" | "ref">, run: { runId: string }): Promise<PilotFillOutcome> {
  const italian = isItalian(ports.language);
  const say = (en: string, it: string) => (italian ? it : en);
  const files = await readAll(ports.store, SYNOPSIS_CANDIDATES_DIRECTORY);
  const made = listSynopsisCandidates(files).candidates.filter((candidate) => candidate.run === run.runId && !isPreviousVersion(candidate));
  const proposed = made.filter((candidate) => candidate.status === "proposed").sort((left, right) => (left.created_at < right.created_at ? 1 : -1))[0];
  if (!proposed) return { status: "refused", reason: say("The run made no version to use.", "Il giro non ha fatto nessuna versione da usare.") };
  if (unit.action !== "create") return { status: "proposal", reason: say("The unit already had content: the version stays a proposal beside it.", "L'unità aveva già del contenuto: la versione resta una proposta accanto.") };
  try {
    const result = await chooseSynopsisDraft(
      { store: ports.store, now: ports.now, language: ports.language },
      { candidateId: proposed.id, action: "use", decidedBy: "director", journalBy: "autopilot", rationale: say("The first version of an empty entry: it is the working text.", "La prima versione di una voce vuota: è il testo di lavoro.") },
    );
    if (result.status === "applied") return { status: "filled" };
    if (result.status === "refused") {
      if (result.refusal.kind === "applied") return { status: "filled" };
      if (result.refusal.kind === "stale") return { status: "proposal", reason: say("The unit changed while the run worked: the version stays a proposal.", "L'unità è cambiata mentre il giro lavorava: la versione resta una proposta.") };
      return { status: "refused", reason: result.refusal.message.slice(0, REFUSAL_MAX) };
    }
    return { status: "proposal" };
  } catch (error) {
    if (error instanceof EditorialVersionError || isBookConflictError(error)) return { status: "refused", reason: (error instanceof Error ? error.message : String(error)).slice(0, REFUSAL_MAX) };
    throw error;
  }
}

/** The fill of a chapter's Scripts: the candidate the run made, used (scene by scene, as the author's own use does) when the chapter had no Scripts. */
export async function fillScriptUnit(ports: FillPorts, unit: Pick<PilotUnitPlan, "action" | "ref">, run: { runId: string }): Promise<PilotFillOutcome> {
  const italian = isItalian(ports.language);
  const say = (en: string, it: string) => (italian ? it : en);
  const files = await readAll(ports.store, SCRIPT_CANDIDATES_DIRECTORY);
  const made = listScriptCandidates(files).candidates.filter((candidate) => candidate.run === run.runId);
  const proposed = made.filter((candidate) => candidate.status === "proposed").sort((left, right) => (left.created_at < right.created_at ? 1 : -1))[0];
  if (!proposed) {
    const applied = made.find((candidate) => candidate.status === "applied" || candidate.status === "partially_applied");
    return applied ? { status: "filled" } : { status: "refused", reason: say("The run made no Scripts to use.", "Il giro non ha fatto Script da usare.") };
  }
  if (unit.action !== "create") return { status: "proposal", reason: say("The chapter already had Scripts: the version stays a proposal beside them.", "Il capitolo aveva già degli Script: la versione resta una proposta accanto.") };
  try {
    const promotion = await promoteScriptCandidate({ store: ports.store, candidateId: proposed.id, now: ports.now(), by: "director", rationale: say("The first Scripts of a chapter that had none: they are the working text.", "I primi Script di un capitolo che non ne aveva: sono il testo di lavoro.") });
    await ports.store.commit(promotion.changes, `Scripts: ${promotion.chapter} takes the candidate ${promotion.candidate}`);
    return { status: "filled" };
  } catch (error) {
    if (error instanceof EditorialVersionError) {
      if (error.code === "stale") return { status: "proposal", reason: say("The Scripts changed while the run worked: the version stays a proposal.", "Gli Script sono cambiati mentre il giro lavorava: la versione resta una proposta.") };
      return { status: "refused", reason: error.message.slice(0, REFUSAL_MAX) };
    }
    if (isScriptLedgerValidationError(error)) return { status: "refused", reason: error.checks.map((check) => check.message).join("; ").slice(0, REFUSAL_MAX) };
    if (isBookConflictError(error)) return { status: "refused", reason: error.message.slice(0, REFUSAL_MAX) };
    throw error;
  }
}
