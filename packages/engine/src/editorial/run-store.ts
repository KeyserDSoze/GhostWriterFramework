import { isSafeBookPath } from "../book/paths.js";
import { sha256Hex } from "../util/hash.js";
import type { EditorialPayload } from "./payloads.js";
import { EDITORIAL_RUN_SCHEMA_VERSION, EDITORIAL_RUNS_DIRECTORY, EDITORIAL_STATUSES, type EditorialRunState } from "./types.js";

/**
 * Where an editorial run lives in the book and how its files are read and written: `editorial/runs/<runId>/run.json` (the state), and one file
 * per version the run made (`editorial/runs/<runId>/<candidateId>.json`, the base too). JSON, versioned, read strictly (a file of a later schema
 * is never rewritten by this version), and kind to keys it does not know (they are kept).
 */

export const RUN_ID_PATTERN = /^run-[0-9a-z]{6,32}$/;

export function isEditorialRunId(value: unknown): value is string {
  return typeof value === "string" && RUN_ID_PATTERN.test(value);
}

export function runStatePath(runId: string): string {
  if (!isEditorialRunId(runId)) throw new Error(`Invalid editorial run id: ${runId}`);
  return `${EDITORIAL_RUNS_DIRECTORY}/${runId}/run.json`;
}

/** The folder of a run: its state, its versions, and the replies its standalone driver saved (`checkpoints/`). */
export function runFolderOf(runId: string): string {
  if (!isEditorialRunId(runId)) throw new Error(`Invalid editorial run id: ${runId}`);
  return `${EDITORIAL_RUNS_DIRECTORY}/${runId}`;
}

/**
 * The id of the run a request with this idempotency key creates: the same key gives the same run, so that a request sent again (an MCP client after a
 * lost answer, a retried tool call) finds the run it created instead of starting and paying for a second one.
 */
export async function editorialRunIdOf(idempotencyKey: string): Promise<string> {
  return `run-${(await sha256Hex(`editorial-run:${idempotencyKey}`)).slice(0, 24)}`;
}

export function candidatePayloadPath(runId: string, candidateId: string): string {
  const path = `${EDITORIAL_RUNS_DIRECTORY}/${runId}/${candidateId}.json`;
  if (!isEditorialRunId(runId) || !/^[a-z0-9][a-z0-9-]{0,40}$/.test(candidateId) || !isSafeBookPath(path)) throw new Error(`Invalid candidate path: ${candidateId}`);
  return path;
}

/** The ids of the runs of a book, from the paths of its files, newest first (the ids are not ordered: the caller sorts by `createdAt`). */
export function editorialRunIds(paths: Iterable<string>): string[] {
  const ids = new Set<string>();
  for (const path of paths) {
    const match = /^editorial\/runs\/(run-[0-9a-z]{6,32})\/run\.json$/.exec(path);
    if (match) ids.add(match[1]);
  }
  return [...ids].sort();
}

export function serializeEditorialRun(state: EditorialRunState): string {
  return `${JSON.stringify({ type: "editorial-run", ...state }, null, 2)}\n`;
}

export class EditorialRunFileError extends Error {
  constructor(readonly path: string, message: string) {
    super(message);
    this.name = "EditorialRunFileError";
  }
}

/** The state of a run as saved. A file that is not a run, or of a later schema, is refused (never read as an empty run, never overwritten). */
export function readEditorialRun(content: string, path = "editorial/runs/run.json"): EditorialRunState {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch (error) {
    throw new EditorialRunFileError(path, `${path} cannot be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new EditorialRunFileError(path, `${path} is not an editorial run`);
  const record = raw as Record<string, unknown> & Partial<EditorialRunState>;
  const config = record.config as EditorialRunState["config"] | undefined;
  if (!config || typeof config !== "object") throw new EditorialRunFileError(path, `${path} has no configuration`);
  if (typeof config.schemaVersion !== "number" || config.schemaVersion > EDITORIAL_RUN_SCHEMA_VERSION) throw new EditorialRunFileError(path, `${path} was written by a newer version of Narrarium (schema ${String(config.schemaVersion)}): update to work on it`);
  if (!EDITORIAL_STATUSES.includes(record.status as EditorialRunState["status"])) throw new EditorialRunFileError(path, `${path} has an unknown status «${String(record.status)}»`);
  if (!Array.isArray(record.steps) || !Array.isArray(record.candidates) || !Array.isArray(record.rounds) || !Array.isArray(record.research)) throw new EditorialRunFileError(path, `${path} is missing a part of its state`);
  const { type: _type, ...state } = record;
  return config.schemaVersion < 2 ? migrateEditorialRunV1(state as unknown as EditorialRunState) : (state as unknown as EditorialRunState);
}

/** The roles of the schema 1 that are Guardians now: the old checking voices, and the fixed role of the creative weaving (the Guardian «Plot weaver»). */
const LEGACY_GUARDIAN_ROLES = new Set(["sentinel", "weaver"]);

function legacyStepKey(key: string): string {
  return key.replace(/^(r\d+:[a-z-]+):sentinel:/, "$1:guardian:").replace(/^(r\d+:[a-z-]+):weaver:weaver$/, "$1:guardian:weaver");
}

/**
 * A run of the schema 1 read as the schema 2 (D10, in memory: the file is written in the new schema at its next commit): the sentinels and the weaver are
 * Guardians (`participants.sentinels` and `weaver: true` → `participants.guardians`), every step and contribution of theirs says `guardian`, and the
 * keys of their steps are rewritten the same way, so that a run resumed after the upgrade never calls a finished step again. The Guardians of a migrated
 * run review beside the others, as the sentinels did (no `guardianDialogue`).
 */
export function migrateEditorialRunV1(state: EditorialRunState): EditorialRunState {
  const config = state.config as EditorialRunState["config"] & { participants: EditorialRunState["config"]["participants"] & { sentinels?: unknown; weaver?: unknown } };
  const participants = { ...config.participants } as Record<string, unknown>;
  const sentinels = Array.isArray(participants.sentinels) ? (participants.sentinels as unknown[]).filter((value): value is string => typeof value === "string") : [];
  const guardians = Array.isArray(participants.guardians) ? (participants.guardians as unknown[]).filter((value): value is string => typeof value === "string") : [];
  const weaver = participants.weaver === true;
  delete participants.sentinels;
  delete participants.weaver;
  participants.guardians = [...new Set([...guardians, ...sentinels, ...(weaver ? ["weaver"] : [])])];
  if (!Array.isArray(participants.provocateurs)) participants.provocateurs = [];
  const role = (value: unknown): EditorialRunState["steps"][number]["role"] => (typeof value === "string" && LEGACY_GUARDIAN_ROLES.has(value) ? "guardian" : value as EditorialRunState["steps"][number]["role"]);
  const ideaOf = <T extends { by?: { role?: unknown; participant?: unknown } }>(idea: T): T => (idea?.by && typeof idea.by.role === "string" && LEGACY_GUARDIAN_ROLES.has(idea.by.role) ? { ...idea, by: { ...idea.by, role: "guardian" } } : idea);
  return {
    ...state,
    config: { ...config, schemaVersion: EDITORIAL_RUN_SCHEMA_VERSION, participants: participants as unknown as EditorialRunState["config"]["participants"] },
    steps: state.steps.map((step) => (LEGACY_GUARDIAN_ROLES.has(step.role as string) ? { ...step, key: legacyStepKey(step.key), role: "guardian" as const } : { ...step, role: role(step.role) })),
    rounds: state.rounds.map((round) => ({ ...round, ideas: (round.ideas ?? []).map(ideaOf), findings: (round.findings ?? []).map(ideaOf) })),
  };
}

export interface CandidateFile {
  id: string;
  run: string;
  round: number;
  origin: "base" | "round" | "final";
  unchanged?: boolean;
  rationale?: string;
  changes?: string[];
  integrated?: string[];
  payload: EditorialPayload;
}

export function readCandidateFile(content: string, path: string): CandidateFile {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch (error) {
    throw new EditorialRunFileError(path, `${path} cannot be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  const record = raw as Partial<CandidateFile> & { type?: string };
  if (!record || record.type !== "editorial-candidate" || !record.payload || typeof record.payload !== "object") throw new EditorialRunFileError(path, `${path} is not a candidate of an editorial run`);
  return record as CandidateFile;
}

export function serializeCandidateFile(file: CandidateFile): string {
  return `${JSON.stringify({ type: "editorial-candidate", ...file }, null, 2)}\n`;
}
