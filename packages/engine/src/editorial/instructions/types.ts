import type { ConsolidationLevel } from "../consolidation/types.js";

/**
 * The author's persistent instructions per unit (mandate 2 §10): what an agent or a tool must keep doing every time it works on a unit — «Mira
 * never raises her voice in chapter 5», «present tense in the prose of this chapter», «every entry of the Synopsis ends on a question» — as opposed
 * to a ONE-OFF request (the objective of a run, a prompt of the context menu, a message of the chat), which lives in the provenance of what it
 * produced and never becomes an instruction by itself, and to a LOCKED constraint (a locked decision of the Bible, a locked requirement of a
 * contract), which binds above every instruction.
 *
 * They live in `editorial/instructions.md` (structured frontmatter, free notes in the body, like the files of the Bible), apart from the units they
 * are about: consolidating, reopening, regenerating or promoting a unit never touches them, and they are named by the stable refs of the units, so
 * a renumbering keeps them. Each has a scope, a target, who made it (provenance), a status (active or disabled), a version (`rev`, with the history of
 * the versions before) and the locks the author confirmed it against.
 *
 * Precedence, said to every agent in the same words (`instructionsBlock`): the Constitution of the saga and of the book and the locked decisions and
 * requirements first; then these instructions, the narrower scope before the broader one and the newer before the older within a scope; then the
 * objective of the run or the one-off request; then the agents' own suggestions. An instruction that conflicts with a lock is put to the author
 * before it is saved (`instructionConflicts`), and even then the lock wins.
 */

export const INSTRUCTIONS_FILE = "editorial/instructions.md";

/**
 * What an instruction is about: the saga, the book, the whole Synopsis, a chapter (in every environment), its Script, a scene (its Script and its
 * prose), the working draft of a chapter or scene, its consolidated prose, or one proposal (a candidate) while it is worked on.
 */
export const INSTRUCTION_SCOPES = ["saga", "book", "synopsis", "chapter", "script", "scene", "draft", "prose", "proposal"] as const;
export type InstructionScope = (typeof INSTRUCTION_SCOPES)[number];

/** The scopes that name one unit (a `target`). */
export const TARGETED_INSTRUCTION_SCOPES: readonly InstructionScope[] = ["chapter", "script", "scene", "draft", "prose", "proposal"];

export const INSTRUCTION_STATUSES = ["active", "disabled"] as const;
export type InstructionStatus = (typeof INSTRUCTION_STATUSES)[number];

/** Who made it: the author (also through the Copilot or an MCP client, which save only what the author confirmed), or an agent the author asked. */
export const INSTRUCTION_AUTHORS = ["author", "copilot", "director", "brainstorming", "mcp"] as const;
export type InstructionAuthor = (typeof INSTRUCTION_AUTHORS)[number];

/** The characters of the text of an instruction, of its label, and the instructions a file may hold. */
export const INSTRUCTION_TEXT_MAX_CHARS = 2000;
export const INSTRUCTION_LABEL_MAX_CHARS = 200;
export const INSTRUCTIONS_MAX = 1000;
export const INSTRUCTION_HISTORY_MAX = 20;

/** A version of an instruction before the current one. */
export interface InstructionVersion {
  rev: number;
  at: string;
  by: InstructionAuthor;
  text?: string;
  status?: InstructionStatus;
}

export interface UnitInstruction {
  /** `in-001`, `in-002`…: never reused. */
  id: string;
  scope: InstructionScope;
  /** The unit, for the scopes that name one: `chapter:<uid>` (or `chapter:<number>` for a chapter without uid), `scene:<uid>` (or `scene:<chapter>#<scene>`), `candidate:<id>`. */
  target?: string;
  /** How a person names the unit («Chapter 5 — The harbour»): informative. */
  label?: string;
  text: string;
  status: InstructionStatus;
  by: InstructionAuthor;
  /** Where it was made: `ui`, `chat:<session>`, `mcp`, `run:<id>`… */
  source?: string;
  created: string;
  updated: string;
  rev: number;
  history: InstructionVersion[];
  /** The locked decisions the author confirmed it against (`d-001`): asked once, not again until another lock is involved. */
  acknowledgedLocks?: string[];
  /** Keys the format does not manage: kept. */
  extra?: Record<string, unknown>;
}

export interface InstructionSet {
  instructions: UnitInstruction[];
  /** The free notes of the file. */
  notes: string;
  /** Keys of the frontmatter the format does not manage: kept. */
  extra?: Record<string, unknown>;
}

/**
 * The unit an agent works on, as the instructions see it: the environment, and the chapter (by uid and number: an instruction may name it either
 * way), the scene and the candidate when there is one. `allChapters`: a work on the whole book (a run on the Synopsis) reads every chapter's
 * instructions of its environment.
 */
export interface InstructionTarget {
  level: ConsolidationLevel;
  chapter?: { uid?: string; number?: number; slug?: string };
  /** The scenes of the work (a chapter's work reads its scenes' instructions too): refs or keys `uid` / `<chapter-slug>#<scene-slug>`. */
  scenes?: ReadonlyArray<{ uid?: string; key?: string }>;
  candidate?: string;
  allChapters?: boolean;
}

export type InstructionsErrorCode = "unreadable" | "not_found" | "invalid_input";

export class InstructionsError extends Error {
  constructor(readonly code: InstructionsErrorCode, message: string) {
    super(message);
    this.name = "InstructionsError";
  }
}

export function isInstructionScope(value: unknown): value is InstructionScope {
  return typeof value === "string" && (INSTRUCTION_SCOPES as readonly string[]).includes(value);
}
