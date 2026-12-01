import { isBookConflictError, type BookStore } from "../../book/store.js";
import { sha256Hex } from "../../util/hash.js";
import { isItalian } from "../../util/text.js";
import { changeSetItemChanges, changeSetUndoChanges, readChangeSetArchive, storedChangeSet } from "./apply.js";
import {
  changeSetArchivePath,
  changeSetJournalPath,
  changeSetPath,
  hasBlockingValidation,
  serializeChangeSet,
  type ChangeSetValidation,
  type EditorialChangeSet,
} from "./changeset.js";
import { validateChangeSet } from "./validate.js";

/**
 * A ChangeSet across repositories (the books of a saga and the saga itself). There is no commit across repositories, and this never claims one:
 * every repository is checked first (its items, their hashes, the locks and freezes of that repository, the authorization to change it), and
 * any failure applies nothing anywhere; then the repositories are applied one at a time, each in one commit with the archive of what it
 * replaced, and the state of each step is kept in a journal (`editorial/changes/<id>.journal.json`, in `journalStore`) after every step. A
 * failure in the middle leaves the ChangeSet `partially_applied`, with the exact state of every repository, and blocks every other promotion of
 * it: it is resumed (`resumeMultiRepo`, idempotent: a repository already applied, as its hashes say, is skipped) or compensated
 * (`compensateMultiRepo`: what was applied is undone where nothing changed since, and the rest is reported).
 */

export const MULTI_REPO_STEP_STATUSES = ["pending", "applied", "failed", "compensated"] as const;
export type MultiRepoStepStatus = (typeof MULTI_REPO_STEP_STATUSES)[number];

/** The state of one repository of the ChangeSet. */
export interface MultiRepoStep {
  repo: string;
  status: MultiRepoStepStatus;
  /** The revision of the commit that applied (or compensated) it. */
  revision?: string;
  /** Why it failed, in the words of the store. */
  error?: string;
  at?: string;
}

/** The journal of a ChangeSet across repositories: the state of each repository, in the order they are applied. */
export interface MultiRepoJournal {
  changeset: string;
  steps: MultiRepoStep[];
  updated_at: string;
}

/** The repositories, the store that keeps the record and the journal, the ChangeSet, and who may change what. */
export interface MultiRepoInput {
  /** The store of each repository, by its reference (`self`, `book:<uid>`, `saga:<uid>`). */
  stores: ReadonlyMap<string, BookStore>;
  /** Where the record of the ChangeSet and its journal are kept. */
  journalStore: BookStore;
  cs: EditorialChangeSet;
  /** Whether the caller may change a repository other than `self`. */
  authorize: (repo: string) => boolean;
  now: Date;
  by?: "author" | "director";
  language?: string;
}

/** A file that changed after the ChangeSet wrote it, in a repository: never restored over. */
export interface MultiRepoConflict {
  repo: string;
  path: string;
  expected: string | null;
  actual: string | null;
}

/** Where a ChangeSet across repositories stands after a call, with the journal, what held it back and what could not be restored. */
export interface MultiRepoResult {
  status: "applied" | "partially_applied" | "failed" | "refused" | "undone";
  changeset: EditorialChangeSet;
  journal: MultiRepoJournal;
  validations: ChangeSetValidation[];
  conflicts: MultiRepoConflict[];
}

/** The journal of a ChangeSet across repositories as its file says it; `value` is `null` when it is not one. */
export function readMultiRepoJournal(content: string | null | undefined): { value: MultiRepoJournal | null; problems: string[] } {
  let data: unknown;
  try {
    data = JSON.parse(content ?? "");
  } catch {
    return { value: null, problems: ["the journal is not JSON"] };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return { value: null, problems: ["the journal is not a JSON object"] };
  const record = data as Record<string, unknown>;
  if (typeof record.changeset !== "string" || !Array.isArray(record.steps)) return { value: null, problems: ["the journal names no ChangeSet or no steps"] };
  const problems: string[] = [];
  const steps: MultiRepoStep[] = [];
  for (const value of record.steps) {
    const step = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
    const status = MULTI_REPO_STEP_STATUSES.find((entry) => entry === step.status);
    if (typeof step.repo !== "string" || !status) {
      problems.push("a step of the journal cannot be read");
      continue;
    }
    steps.push({ repo: step.repo, status, ...(typeof step.revision === "string" ? { revision: step.revision } : {}), ...(typeof step.error === "string" ? { error: step.error } : {}), ...(typeof step.at === "string" ? { at: step.at } : {}) });
  }
  return { value: { changeset: record.changeset, steps, updated_at: typeof record.updated_at === "string" ? record.updated_at : "" }, problems };
}

/** The JSON text of the journal of a ChangeSet across repositories. */
export function serializeMultiRepoJournal(journal: MultiRepoJournal): string {
  return `${JSON.stringify({ changeset: journal.changeset, steps: journal.steps, updated_at: journal.updated_at }, null, 2)}\n`;
}

/** The repositories of a ChangeSet in the order they are applied: those of its scope first, in its order, then any other its items name. */
function repositoriesOf(cs: EditorialChangeSet): string[] {
  const used = new Set(cs.items.map((item) => item.repo));
  const ordered = cs.scope.repositories.filter((repo) => used.has(repo));
  return [...ordered, ...[...used].filter((repo) => !ordered.includes(repo)).sort()];
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The record and the journal kept in the journal store, written together or one at a time, each expecting what was there. */
class JournalWriter {
  private recordHash: string | null;
  private journalHash: string | null;

  constructor(private readonly store: BookStore, private readonly id: string, recordHash: string | null, journalHash: string | null) {
    this.recordHash = recordHash;
    this.journalHash = journalHash;
  }

  async write(journal: MultiRepoJournal | null, record: EditorialChangeSet | null, message: string): Promise<void> {
    const changes = [];
    const journalText = journal ? serializeMultiRepoJournal(journal) : null;
    const recordText = record ? serializeChangeSet(record) : null;
    if (journalText !== null) changes.push({ path: changeSetJournalPath(this.id), content: journalText, expectedHash: this.journalHash });
    if (recordText !== null) changes.push({ path: changeSetPath(this.id), content: recordText, expectedHash: this.recordHash });
    if (!changes.length) return;
    await this.store.commit(changes, message);
    if (journalText !== null) this.journalHash = await sha256Hex(journalText);
    if (recordText !== null) this.recordHash = await sha256Hex(recordText);
  }
}

/** Whether every item of a repository already has what the ChangeSet writes (its content, or no file). */
async function alreadyApplied(store: BookStore, cs: EditorialChangeSet, repo: string): Promise<boolean> {
  for (const item of cs.items.filter((entry) => entry.repo === repo)) {
    const file = await store.read(item.path);
    const wanted = item.after === null ? null : await sha256Hex(item.after);
    if ((file?.hash ?? null) !== wanted) return false;
  }
  return true;
}

/** The checks of one repository before anything of it is written. */
async function preflight(input: MultiRepoInput, repo: string): Promise<ChangeSetValidation[]> {
  const it = isItalian(input.language);
  const store = input.stores.get(repo);
  if (!store) return [{ code: "repo_unavailable", severity: "blocking", message: it ? `Il repository ${repo} non è raggiungibile.` : `The repository ${repo} cannot be reached.`, repo }];
  const items = input.cs.items.filter((item) => item.repo === repo);
  const subject: EditorialChangeSet = { ...input.cs, items, status: "proposed" };
  return validateChangeSet(store, subject, { repo, authorize: input.authorize, language: input.language });
}

async function finish(input: MultiRepoInput, writer: JournalWriter, journal: MultiRepoJournal, stored: EditorialChangeSet, validations: ChangeSetValidation[], conflicts: MultiRepoConflict[]): Promise<MultiRepoResult> {
  const applied = journal.steps.filter((step) => step.status === "applied").length;
  const all = applied === journal.steps.length;
  const status: EditorialChangeSet["status"] = all ? "applied" : applied ? "partially_applied" : "failed";
  const at = input.now.toISOString();
  const record: EditorialChangeSet = { ...stored, status, ...(all ? { applied: { at, archive: changeSetArchivePath(stored.id) } } : {}) };
  const next = { ...journal, updated_at: at };
  try {
    await writer.write(next, record, `Changeset ${stored.id}: ${status}`);
  } catch (error) {
    // The repositories are what they are; the record says `applying` until a resume reads their hashes again.
    return { status: applied ? "partially_applied" : "failed", changeset: record, journal: next, validations: [...validations, { code: "journal_not_saved", severity: "blocking", message: errorText(error) }], conflicts };
  }
  return { status, changeset: record, journal: next, validations, conflicts };
}

/** Applies the steps of the journal that are not applied yet, in order, keeping the journal after each; stops at the first that fails. */
async function runSteps(input: MultiRepoInput, writer: JournalWriter, journal: MultiRepoJournal, checkFirst: boolean): Promise<{ journal: MultiRepoJournal; validations: ChangeSetValidation[] }> {
  let steps = [...journal.steps];
  const validations: ChangeSetValidation[] = [];
  /** Keeps the step in the journal; `false` when the journal could not be saved (then nothing more is applied). */
  const save = async (index: number, step: MultiRepoStep): Promise<boolean> => {
    steps = steps.map((entry, position) => (position === index ? step : entry));
    try {
      await writer.write({ ...journal, steps, updated_at: input.now.toISOString() }, null, `Changeset ${input.cs.id}: ${step.repo} ${step.status}`);
      return true;
    } catch (error) {
      validations.push({ code: "journal_not_saved", severity: "blocking", message: errorText(error) });
      return false;
    }
  };
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    if (step.status === "applied" || step.status === "compensated") continue;
    const store = input.stores.get(step.repo);
    if (store && (await alreadyApplied(store, input.cs, step.repo))) {
      if (!(await save(index, { repo: step.repo, status: "applied", at: input.now.toISOString() }))) break;
      continue;
    }
    if (checkFirst) {
      const found = await preflight(input, step.repo);
      validations.push(...found);
      if (hasBlockingValidation(found)) break;
    }
    if (!store) break;
    try {
      const { changes } = await changeSetItemChanges(store, input.cs, input.cs.items.filter((item) => item.repo === step.repo), input.now, input.by ?? "author");
      const result = await store.commit(changes, `Apply changeset ${input.cs.id} (${step.repo}): ${input.cs.title}`);
      if (!(await save(index, { repo: step.repo, status: "applied", ...(result.revision ? { revision: result.revision } : {}), at: input.now.toISOString() }))) break;
    } catch (error) {
      await save(index, { repo: step.repo, status: "failed", error: `${isBookConflictError(error) ? "conflict: " : ""}${errorText(error)}`, at: input.now.toISOString() });
      break;
    }
  }
  return { journal: { ...journal, steps }, validations };
}

/**
 * Applies a ChangeSet across repositories (see the module): every repository checked first (nothing anywhere when one fails), then one commit
 * per repository, the journal kept after each. `applied` when every repository is, `partially_applied` when some are (and the ChangeSet is then
 * blocked until it is resumed or compensated), `failed` when none is, `refused` when a check failed.
 */
export async function applyMultiRepoChangeSet(input: MultiRepoInput): Promise<MultiRepoResult> {
  const it = isItalian(input.language);
  const { record, stored } = await storedChangeSet(input.journalStore, input.cs);
  const journalFile = await input.journalStore.read(changeSetJournalPath(input.cs.id));
  const status = stored?.status ?? input.cs.status;
  const empty: MultiRepoJournal = { changeset: input.cs.id, steps: [], updated_at: input.now.toISOString() };
  const validations: ChangeSetValidation[] = [];
  if (record && !stored) validations.push({ code: "record_unreadable", severity: "blocking", message: it ? `Il registro ${changeSetPath(input.cs.id)} non si legge.` : `The record ${changeSetPath(input.cs.id)} cannot be read.` });
  if (status === "partially_applied") validations.push({ code: "partially_applied", severity: "blocking", message: it ? "Questo ChangeSet è stato applicato solo in parte: riprendilo o annullalo." : "This ChangeSet was applied only in part: resume it or compensate it." });
  else if (["applying", "applied", "undone", "superseded"].includes(status)) validations.push({ code: "not_applicable", severity: "blocking", message: it ? `Questo ChangeSet è ${status}.` : `This ChangeSet is ${status}.` });
  if (input.by === "director" && input.cs.mode !== "delegated") validations.push({ code: "not_delegated", severity: "blocking", message: it ? "Il Director applica solo un ChangeSet che gli è stato delegato." : "The Director applies only a ChangeSet that was delegated to it." });
  const repos = repositoriesOf(input.cs);
  if (!hasBlockingValidation(validations)) for (const repo of repos) validations.push(...(await preflight(input, repo)));
  if (hasBlockingValidation(validations)) return { status: "refused", changeset: stored ?? input.cs, journal: empty, validations, conflicts: [] };

  const writer = new JournalWriter(input.journalStore, input.cs.id, record?.hash ?? null, journalFile?.hash ?? null);
  const journal: MultiRepoJournal = { changeset: input.cs.id, steps: repos.map((repo) => ({ repo, status: "pending" })), updated_at: input.now.toISOString() };
  const applying: EditorialChangeSet = { ...input.cs, status: "applying", validations };
  try {
    await writer.write(journal, applying, `Changeset ${input.cs.id}: applying across ${repos.length} repositories`);
  } catch (error) {
    return { status: "failed", changeset: input.cs, journal, validations: [...validations, { code: "journal_not_saved", severity: "blocking", message: errorText(error) }], conflicts: [] };
  }
  const ran = await runSteps(input, writer, journal, false);
  return finish(input, writer, ran.journal, applying, validations, []);
}

async function loadJournal(input: Omit<MultiRepoInput, "authorize"> & { authorize?: MultiRepoInput["authorize"] }): Promise<{ writer: JournalWriter; journal: MultiRepoJournal; stored: EditorialChangeSet } | { refused: string }> {
  const it = isItalian(input.language);
  const { record, stored } = await storedChangeSet(input.journalStore, input.cs);
  const file = await input.journalStore.read(changeSetJournalPath(input.cs.id));
  const journal = readMultiRepoJournal(file?.content).value;
  if (!record || !stored || !file || !journal) return { refused: it ? `Il ChangeSet ${input.cs.id} non ha un diario fra repository.` : `The ChangeSet ${input.cs.id} has no journal across repositories.` };
  return { writer: new JournalWriter(input.journalStore, input.cs.id, record.hash, file.hash), journal, stored };
}

/**
 * Resumes a ChangeSet applied in part: every repository not applied yet is checked and applied, in order, the journal kept after each; a
 * repository that already has what the ChangeSet writes (its hashes say so: the commit went through but its answer was lost) is marked applied
 * without a new commit. Idempotent: a ChangeSet already applied writes nothing.
 */
export async function resumeMultiRepo(input: MultiRepoInput): Promise<MultiRepoResult> {
  const loaded = await loadJournal(input);
  if ("refused" in loaded) return { status: "refused", changeset: input.cs, journal: { changeset: input.cs.id, steps: [], updated_at: input.now.toISOString() }, validations: [{ code: "no_journal", severity: "blocking", message: loaded.refused }], conflicts: [] };
  const { writer, journal, stored } = loaded;
  if (stored.status === "applied") return { status: "applied", changeset: stored, journal, validations: [], conflicts: [] };
  if (!["applying", "partially_applied", "failed"].includes(stored.status)) return { status: "refused", changeset: stored, journal, validations: [{ code: "not_applicable", severity: "blocking", message: `The ChangeSet ${stored.id} is ${stored.status}.` }], conflicts: [] };
  const ran = await runSteps(input, writer, journal, true);
  return finish(input, writer, ran.journal, stored, ran.validations, []);
}

/**
 * Compensates a ChangeSet applied in part (or whole): every repository applied is restored from its archive, the last applied first, where
 * every file is still what the ChangeSet wrote; a repository where something changed since is left as it is and reported (`conflicts`), never
 * restored over. `undone` when no repository remains applied.
 */
export async function compensateMultiRepo(input: Omit<MultiRepoInput, "authorize"> & { authorize?: MultiRepoInput["authorize"] }): Promise<MultiRepoResult> {
  const loaded = await loadJournal(input);
  if ("refused" in loaded) return { status: "refused", changeset: input.cs, journal: { changeset: input.cs.id, steps: [], updated_at: input.now.toISOString() }, validations: [{ code: "no_journal", severity: "blocking", message: loaded.refused }], conflicts: [] };
  const { writer, journal, stored } = loaded;
  if (!["applied", "partially_applied", "failed"].includes(stored.status)) return { status: "refused", changeset: stored, journal, validations: [{ code: "not_applicable", severity: "blocking", message: `The ChangeSet ${stored.id} is ${stored.status}.` }], conflicts: [] };
  let steps = [...journal.steps];
  const conflicts: MultiRepoConflict[] = [];
  const validations: ChangeSetValidation[] = [];
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    const step = steps[index];
    if (step.status !== "applied") continue;
    const store = input.stores.get(step.repo);
    if (!store) {
      validations.push({ code: "repo_unavailable", severity: "blocking", message: `The repository ${step.repo} cannot be reached.`, repo: step.repo });
      continue;
    }
    const archive = readChangeSetArchive((await store.read(changeSetArchivePath(stored.id)))?.content);
    if (!archive) {
      conflicts.push({ repo: step.repo, path: changeSetArchivePath(stored.id), expected: null, actual: null });
      continue;
    }
    const undo = await changeSetUndoChanges(store, archive);
    if (undo.conflicts.length) {
      conflicts.push(...undo.conflicts.map((conflict) => ({ repo: step.repo, ...conflict })));
      continue;
    }
    try {
      const result = await store.commit(undo.changes, `Compensate changeset ${stored.id} (${step.repo}): ${stored.title}`);
      steps = steps.map((entry, position) => (position === index ? { repo: step.repo, status: "compensated" as const, ...(result.revision ? { revision: result.revision } : {}), at: input.now.toISOString() } : entry));
    } catch (error) {
      conflicts.push({ repo: step.repo, path: isBookConflictError(error) ? error.path ?? "" : "", expected: null, actual: null });
      continue;
    }
    try {
      await writer.write({ ...journal, steps, updated_at: input.now.toISOString() }, null, `Changeset ${stored.id}: ${step.repo} compensated`);
    } catch (error) {
      validations.push({ code: "journal_not_saved", severity: "blocking", message: errorText(error) });
      break;
    }
  }
  const remaining = steps.some((step) => step.status === "applied");
  const at = input.now.toISOString();
  const next: MultiRepoJournal = { ...journal, steps, updated_at: at };
  const status = remaining ? "partially_applied" : "undone";
  const record: EditorialChangeSet = remaining ? { ...stored, status: "partially_applied" } : { ...stored, status: "undone", undone: { at } };
  try {
    await writer.write(next, record, `Changeset ${stored.id}: ${status}`);
  } catch (error) {
    validations.push({ code: "journal_not_saved", severity: "blocking", message: errorText(error) });
  }
  return { status, changeset: record, journal: next, validations, conflicts };
}
