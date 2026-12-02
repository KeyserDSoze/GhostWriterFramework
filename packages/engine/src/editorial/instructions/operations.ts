import { BIBLE_DECISIONS_FILE, readBibleDecisions } from "../../book/bible.js";
import type { BookStore } from "../../book/store.js";
import { INSTRUCTION_HISTORY_MAX, INSTRUCTION_LABEL_MAX_CHARS, INSTRUCTIONS_FILE, InstructionsError, TARGETED_INSTRUCTION_SCOPES, isInstructionScope, type InstructionAuthor, type InstructionScope, type InstructionSet, type InstructionStatus, type UnitInstruction } from "./types.js";
import { instructionTargetProblem, instructionText, nextInstructionId, readInstructions, serializeInstructions } from "./format.js";
import { instructionConflicts, instructionsBlock, instructionsFor, instructionTargetOfRun, type InstructionConflict } from "./resolve.js";
import type { EditorialRunConfig } from "../types.js";

/**
 * Saving the author's instructions: each save is one commit of `editorial/instructions.md` alone, expecting the file as it was read (a change made
 * meanwhile is never overwritten); a version is kept in the history of the instruction; an instruction that meets a lock is not saved until the
 * author confirms it (`confirmLocks`), and the locks confirmed are kept with it. A file that cannot be read is never written (`InstructionsError`
 * `unreadable`).
 */

export interface LoadedInstructions {
  set: InstructionSet;
  /** The hash of the file as it was read (`null`: there is none). */
  hash: string | null;
  problems: string[];
  unreadable: boolean;
  /** The text of the file as it was read. */
  content: string | null;
}

export async function loadInstructions(store: Pick<BookStore, "read">): Promise<LoadedInstructions> {
  const file = await store.read(INSTRUCTIONS_FILE);
  const reading = readInstructions(file?.content);
  return { set: reading.value, hash: file?.hash ?? null, problems: reading.problems, unreadable: reading.unreadable, content: file?.content ?? null };
}

/**
 * The instructions of the work of an editorial run as its agents receive them (`instructionsBlock`), for a call outside its steps (the Director's choice
 * between the active version and the run's): read leniently, a file that cannot be read gives none (the run's own material refused it already).
 */
export async function editorialRunInstructions(store: Pick<BookStore, "read">, config: Pick<EditorialRunConfig, "preset" | "scope">): Promise<string> {
  const loaded = await loadInstructions(store).catch(() => null);
  if (!loaded || loaded.unreadable || !loaded.set.instructions.length) return "";
  return instructionsBlock(instructionsFor(loaded.set, instructionTargetOfRun(config)));
}

async function writable(store: Pick<BookStore, "read">): Promise<LoadedInstructions> {
  const loaded = await loadInstructions(store);
  if (loaded.unreadable) throw new InstructionsError("unreadable", `${INSTRUCTIONS_FILE} cannot be read (${loaded.problems.join("; ")}): nothing was saved, so that the file is never written over. Correct it first.`);
  return loaded;
}

function moment(now: Date | string): string {
  const time = now instanceof Date ? now.getTime() : Date.parse(now);
  if (!Number.isFinite(time)) throw new InstructionsError("invalid_input", "The time of the change is not a time.");
  return new Date(time).toISOString();
}

export interface SaveInstructionInput {
  /** The instruction to change; absent: a new one. */
  id?: string;
  scope: InstructionScope;
  target?: string;
  label?: string;
  text: string;
  /** Who saves it (the author by default). */
  by?: InstructionAuthor;
  source?: string;
  /** A new instruction is active unless said otherwise. */
  status?: InstructionStatus;
  /** The locked decisions the author confirmed it against (their ids): what `instructionConflicts` found must all be here, or nothing is saved. */
  confirmLocks?: readonly string[];
  /** The number of the chapter the target names by uid, so that the locks scoped to chapters are checked. */
  chapterNumber?: number;
  now: Date | string;
}

export type SaveInstructionResult =
  | { status: "saved"; instruction: UnitInstruction }
  | { status: "unchanged"; instruction: UnitInstruction }
  /** Nothing saved: the instruction meets locks the author has not confirmed it against. */
  | { status: "conflict"; conflicts: InstructionConflict[] };

/**
 * Adds or changes an instruction, in one commit. A change keeps the version before in the history (`rev` + 1). The text is the author's: it is kept as
 * written (line endings made one, within `INSTRUCTION_TEXT_MAX_CHARS`). A scope that names a unit needs its `target`.
 */
export async function saveInstruction(store: Pick<BookStore, "read" | "commit">, input: SaveInstructionInput): Promise<SaveInstructionResult> {
  if (!isInstructionScope(input.scope)) throw new InstructionsError("invalid_input", `${String(input.scope)} is not a scope of an instruction.`);
  const text = instructionText(input.text);
  if (!text) throw new InstructionsError("invalid_input", "The instruction is empty.");
  const target = (TARGETED_INSTRUCTION_SCOPES as readonly string[]).includes(input.scope) ? input.target?.trim() : undefined;
  const problem = instructionTargetProblem(input.scope, target);
  if (problem) throw new InstructionsError("invalid_input", `The instruction cannot be saved: ${problem}.`);
  const loaded = await writable(store);
  const at = moment(input.now);
  const by = input.by ?? "author";
  const items = loaded.set.instructions;
  const current = input.id ? items.find((item) => item.id === input.id) : undefined;
  if (input.id && !current) throw new InstructionsError("not_found", `There is no instruction ${input.id}.`);

  // The locks, checked on what the instruction says now: the ones the author confirmed before (or now) are not asked again.
  const decisions = readBibleDecisions((await store.read(BIBLE_DECISIONS_FILE))?.content).value;
  const confirmed = new Set([...(current?.acknowledgedLocks ?? []), ...(input.confirmLocks ?? [])]);
  const conflicts = instructionConflicts({ scope: input.scope, target, text }, decisions, input.chapterNumber !== undefined ? { chapterNumber: input.chapterNumber } : {});
  const unconfirmed = conflicts.filter((conflict) => !confirmed.has(conflict.decision.id));
  if (unconfirmed.length) return { status: "conflict", conflicts: unconfirmed };
  const acknowledgedLocks = [...new Set(conflicts.map((conflict) => conflict.decision.id))].sort();
  const label = input.label?.replace(/\s+/g, " ").trim().slice(0, INSTRUCTION_LABEL_MAX_CHARS) || current?.label;
  const status = input.status ?? current?.status ?? "active";

  let next: UnitInstruction;
  if (current) {
    const same = current.text === text && current.scope === input.scope && (current.target ?? "") === (target ?? "") && current.status === status && (current.label ?? "") === (label ?? "")
      && (current.acknowledgedLocks ?? []).join(",") === acknowledgedLocks.join(",");
    if (same) return { status: "unchanged", instruction: current };
    next = {
      ...current,
      scope: input.scope,
      ...(target ? { target } : {}),
      ...(label ? { label } : {}),
      text,
      status,
      updated: at,
      rev: current.rev + 1,
      history: [...current.history, { rev: current.rev, at: current.updated, by: current.by, text: current.text, status: current.status }].slice(-INSTRUCTION_HISTORY_MAX),
      by,
      ...(input.source ? { source: input.source } : {}),
      ...(acknowledgedLocks.length ? { acknowledgedLocks } : {}),
    };
    if (!target) delete next.target;
    if (!acknowledgedLocks.length) delete next.acknowledgedLocks;
  } else {
    next = {
      id: nextInstructionId(items),
      scope: input.scope,
      ...(target ? { target } : {}),
      ...(label ? { label } : {}),
      text,
      status,
      by,
      ...(input.source ? { source: input.source } : {}),
      created: at,
      updated: at,
      rev: 1,
      history: [],
      ...(acknowledgedLocks.length ? { acknowledgedLocks } : {}),
    };
  }
  const instructions = current ? items.map((item) => (item.id === current.id ? next : item)) : [...items, next];
  await store.commit([{ path: INSTRUCTIONS_FILE, content: serializeInstructions({ ...loaded.set, instructions }, loaded.content), expectedHash: loaded.hash }], `${current ? "Update" : "Add"} instruction ${next.id} (${next.scope}${next.target ? ` ${next.target}` : ""})`);
  return { status: "saved", instruction: next };
}

/** Enables or disables an instruction (§10 «modifica/disattivazione»), in one commit; the version before is kept. */
export async function setInstructionStatus(store: Pick<BookStore, "read" | "commit">, input: { id: string; status: InstructionStatus; by?: InstructionAuthor; now: Date | string }): Promise<UnitInstruction> {
  const loaded = await writable(store);
  const current = loaded.set.instructions.find((item) => item.id === input.id);
  if (!current) throw new InstructionsError("not_found", `There is no instruction ${input.id}.`);
  if (current.status === input.status) return current;
  const at = moment(input.now);
  const next: UnitInstruction = {
    ...current,
    status: input.status,
    updated: at,
    by: input.by ?? "author",
    rev: current.rev + 1,
    history: [...current.history, { rev: current.rev, at: current.updated, by: current.by, text: current.text, status: current.status }].slice(-INSTRUCTION_HISTORY_MAX),
  };
  const instructions = loaded.set.instructions.map((item) => (item.id === current.id ? next : item));
  await store.commit([{ path: INSTRUCTIONS_FILE, content: serializeInstructions({ ...loaded.set, instructions }, loaded.content), expectedHash: loaded.hash }], `${input.status === "active" ? "Enable" : "Disable"} instruction ${current.id}`);
  return next;
}
