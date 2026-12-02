import { FrontmatterError, parseMarkdown, renderMarkdown } from "../../markdown/frontmatter.js";
import { readRef } from "../../refs/refs.js";
import {
  INSTRUCTIONS_FILE,
  INSTRUCTIONS_MAX,
  INSTRUCTION_AUTHORS,
  INSTRUCTION_HISTORY_MAX,
  INSTRUCTION_LABEL_MAX_CHARS,
  INSTRUCTION_STATUSES,
  INSTRUCTION_TEXT_MAX_CHARS,
  TARGETED_INSTRUCTION_SCOPES,
  isInstructionScope,
  type InstructionAuthor,
  type InstructionSet,
  type InstructionStatus,
  type InstructionVersion,
  type UnitInstruction,
} from "./types.js";

/**
 * Reading and writing `editorial/instructions.md`: read softly (an item that is not an instruction is said and left out, a key the format does not
 * know is kept), written whole by the engine with the keys and the notes it does not manage kept. A frontmatter that cannot be read makes the file
 * UNREADABLE: never written over, and refused by whoever must obey it (`requireInstructions`).
 */

const ID = /^in-\d{3,6}$/;
const SOURCE = /^[\p{L}\p{N}][\p{L}\p{N}._:#/-]{0,119}$/u;
const LOCK_ID = /^d-\d{3,6}$/;
const ITEM_KEYS = new Set(["id", "scope", "target", "label", "text", "status", "by", "source", "created", "updated", "rev", "history", "acknowledged_locks"]);
const FILE_KEYS = new Set(["type", "id", "title", "instructions"]);

function isMapping(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function moment(value: unknown): string | undefined {
  const text = value instanceof Date ? value.toISOString() : typeof value === "string" ? value.trim() : "";
  if (!text) return undefined;
  const time = Date.parse(text);
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === "string" ? allowed.find((entry) => entry === value.trim().toLowerCase()) : undefined;
}

/** The text of an instruction: line endings made one, spaces at the ends trimmed, within its limit. */
export function instructionText(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  const text = String(value).replace(/\r\n?/g, "\n").trim();
  return text.length > INSTRUCTION_TEXT_MAX_CHARS ? text.slice(0, INSTRUCTION_TEXT_MAX_CHARS).trimEnd() : text;
}

function label(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.replace(/\s+/g, " ").trim();
  return text ? text.slice(0, INSTRUCTION_LABEL_MAX_CHARS) : undefined;
}

/** A target ref a scope accepts: a chapter or a scene for the unit scopes, a candidate for a proposal. */
export function instructionTargetProblem(scope: string, target: string | undefined): string | null {
  const targeted = (TARGETED_INSTRUCTION_SCOPES as readonly string[]).includes(scope);
  if (!targeted) return target ? `the scope ${scope} names no unit: it has no target` : null;
  if (!target) return `the scope ${scope} needs the unit it is about (target)`;
  const ref = readRef(target).ref;
  if (!ref || ref.scope) return `${target.slice(0, 80)} is not a reference of this book`;
  const kind = ref.segments.at(-1)?.kind;
  if (scope === "proposal") return kind === "candidate" ? null : "a proposal is named by its candidate (candidate:<id>)";
  if (scope === "scene") return kind === "scene" ? null : "a scene is named by its uid (scene:sc-…) or its key (scene:<chapter>#<scene>)";
  return kind === "chapter" || kind === "scene" ? null : "a chapter is named by its uid (chapter:ch-…) or its number (chapter:7)";
}

function readVersion(value: unknown): InstructionVersion | null {
  if (!isMapping(value)) return null;
  const rev = typeof value.rev === "number" && Number.isSafeInteger(value.rev) && value.rev > 0 ? value.rev : undefined;
  const at = moment(value.at);
  if (rev === undefined || !at) return null;
  const text = instructionText(value.text);
  const status = oneOf(value.status, INSTRUCTION_STATUSES);
  return { rev, at, by: oneOf(value.by, INSTRUCTION_AUTHORS) ?? "author", ...(text ? { text } : {}), ...(status ? { status } : {}) };
}

function readItem(value: unknown, index: number, problems: string[]): UnitInstruction | null {
  if (!isMapping(value)) {
    problems.push(`instructions[${index}] is not a mapping: it is not read`);
    return null;
  }
  const id = typeof value.id === "string" && ID.test(value.id.trim()) ? value.id.trim() : undefined;
  const scopeText = typeof value.scope === "string" ? value.scope.trim() : "";
  const scope = isInstructionScope(scopeText) ? scopeText : undefined;
  const target = typeof value.target === "string" && value.target.trim() ? value.target.trim() : undefined;
  const text = instructionText(value.text);
  const where = `instructions[${index}]${id ? ` (${id})` : ""}`;
  if (!id || !scope || !text) {
    problems.push(`${where} has no ${[!id && "id (in-001)", !scope && "valid scope", !text && "text"].filter(Boolean).join(", ")}: it is not read`);
    return null;
  }
  const targetProblem = instructionTargetProblem(scope, target);
  if (targetProblem) {
    problems.push(`${where}: ${targetProblem}; it is not read`);
    return null;
  }
  const created = moment(value.created) ?? moment(value.updated) ?? new Date(0).toISOString();
  const updated = moment(value.updated) ?? created;
  const source = typeof value.source === "string" && SOURCE.test(value.source.trim()) ? value.source.trim() : undefined;
  const history = Array.isArray(value.history) ? value.history.map(readVersion).filter((entry): entry is InstructionVersion => Boolean(entry)).slice(-INSTRUCTION_HISTORY_MAX) : [];
  const locks = Array.isArray(value.acknowledged_locks) ? [...new Set(value.acknowledged_locks.filter((entry): entry is string => typeof entry === "string" && LOCK_ID.test(entry.trim())).map((entry) => entry.trim()))] : [];
  const extra = Object.fromEntries(Object.entries(value).filter(([key]) => !ITEM_KEYS.has(key)));
  const named = label(value.label);
  return {
    id,
    scope,
    ...(target ? { target } : {}),
    ...(named ? { label: named } : {}),
    text,
    status: oneOf(value.status, INSTRUCTION_STATUSES) ?? "active",
    by: oneOf(value.by, INSTRUCTION_AUTHORS) ?? "author",
    ...(source ? { source } : {}),
    created,
    updated,
    rev: typeof value.rev === "number" && Number.isSafeInteger(value.rev) && value.rev > 0 ? value.rev : 1,
    history,
    ...(locks.length ? { acknowledgedLocks: locks } : {}),
    ...(Object.keys(extra).length ? { extra } : {}),
  };
}

export interface InstructionsReading {
  value: InstructionSet;
  problems: string[];
  /** The frontmatter cannot be read: never written over, and refused by whoever must obey it. */
  unreadable: boolean;
}

/** The instructions of the file (none when there is no file), what could not be read of it, and whether it can be written at all. */
export function readInstructions(content: string | null | undefined): InstructionsReading {
  if (!content || !content.trim()) return { value: { instructions: [], notes: "" }, problems: [], unreadable: false };
  const document = parseMarkdown(content);
  if (document.error) return { value: { instructions: [], notes: document.body }, problems: [`the frontmatter cannot be read: ${document.error}`], unreadable: true };
  const raw = document.frontmatter.instructions;
  const problems: string[] = [];
  if (raw !== undefined && raw !== null && !Array.isArray(raw)) return { value: { instructions: [], notes: document.body }, problems: ["instructions must be a list"], unreadable: true };
  const items = Array.isArray(raw) ? raw : [];
  if (items.length > INSTRUCTIONS_MAX) problems.push(`the file holds more than ${INSTRUCTIONS_MAX} instructions: the first ${INSTRUCTIONS_MAX} are read`);
  const instructions: UnitInstruction[] = [];
  const seen = new Set<string>();
  items.slice(0, INSTRUCTIONS_MAX).forEach((item, index) => {
    const instruction = readItem(item, index, problems);
    if (!instruction) return;
    if (seen.has(instruction.id)) {
      problems.push(`${instruction.id} appears twice: the second is not read`);
      return;
    }
    seen.add(instruction.id);
    instructions.push(instruction);
  });
  const extra = Object.fromEntries(Object.entries(document.frontmatter).filter(([key]) => !FILE_KEYS.has(key)));
  return { value: { instructions, notes: document.body, ...(Object.keys(extra).length ? { extra } : {}) }, problems, unreadable: false };
}

/** The instructions as a constraint an agent may trust: a file that cannot be read is a refusal, never «no instruction». */
export function requireInstructions(content: string | null | undefined, language?: string): InstructionSet {
  const reading = readInstructions(content);
  if (reading.unreadable) throw new FrontmatterError(INSTRUCTIONS_FILE, reading.problems.join("; "), undefined, language);
  return reading.value;
}

function versionMapping(version: InstructionVersion): Record<string, unknown> {
  return { rev: version.rev, at: version.at, by: version.by, ...(version.text ? { text: version.text } : {}), ...(version.status ? { status: version.status } : {}) };
}

function itemMapping(item: UnitInstruction): Record<string, unknown> {
  return {
    id: item.id,
    scope: item.scope,
    ...(item.target ? { target: item.target } : {}),
    ...(item.label ? { label: item.label } : {}),
    text: item.text,
    status: item.status,
    by: item.by,
    ...(item.source ? { source: item.source } : {}),
    created: item.created,
    updated: item.updated,
    rev: item.rev,
    ...(item.acknowledgedLocks?.length ? { acknowledged_locks: item.acknowledgedLocks } : {}),
    ...(item.history.length ? { history: item.history.slice(-INSTRUCTION_HISTORY_MAX).map(versionMapping) } : {}),
    ...(item.extra ?? {}),
  };
}

/** The file with these instructions; the keys of `existing` the format does not manage, and its notes, are kept. `existing` must be readable. */
export function serializeInstructions(value: Pick<InstructionSet, "instructions"> & Partial<Pick<InstructionSet, "notes" | "extra">>, existing?: string | null): string {
  const document = parseMarkdown(existing ?? "");
  if (existing && document.error) throw new FrontmatterError(INSTRUCTIONS_FILE, document.error, document.errorLine);
  const kept = Object.fromEntries(Object.entries(document.frontmatter).filter(([key]) => !FILE_KEYS.has(key)));
  return renderMarkdown({
    ...kept,
    ...(value.extra ?? {}),
    type: "instructions",
    id: "editorial:instructions",
    title: typeof document.frontmatter.title === "string" && document.frontmatter.title.trim() ? document.frontmatter.title : "Persistent instructions",
    instructions: value.instructions.slice(0, INSTRUCTIONS_MAX).map(itemMapping),
  }, (value.notes ?? document.body ?? "").trim());
}

/** The next id of the file: one more than the highest ever used (ids are never reused). */
export function nextInstructionId(instructions: readonly Pick<UnitInstruction, "id">[]): string {
  const highest = instructions.reduce((max, item) => Math.max(max, Number(/^in-(\d+)$/.exec(item.id)?.[1] ?? 0)), 0);
  return `in-${String(highest + 1).padStart(3, "0")}`;
}

/** Whether a value is a status of an instruction. */
export function isInstructionStatus(value: unknown): value is InstructionStatus {
  return typeof value === "string" && (INSTRUCTION_STATUSES as readonly string[]).includes(value);
}

/** Whether a value is an author of an instruction. */
export function isInstructionAuthor(value: unknown): value is InstructionAuthor {
  return typeof value === "string" && (INSTRUCTION_AUTHORS as readonly string[]).includes(value);
}
