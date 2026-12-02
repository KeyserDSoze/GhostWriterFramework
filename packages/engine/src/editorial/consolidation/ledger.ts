import { Document, isMap, parseDocument } from "yaml";
import { readRef } from "../../refs/refs.js";
import type { BookStore } from "../../book/store.js";
import {
  CONSOLIDATION_ACTORS,
  CONSOLIDATION_BASELINES_DIRECTORY,
  CONSOLIDATION_DIRECTORY,
  CONSOLIDATION_HISTORY_MAX,
  CONSOLIDATION_LABEL_MAX_CHARS,
  CONSOLIDATION_NOTE_MAX_CHARS,
  CONSOLIDATION_STATUSES,
  isConsolidationLevel,
  type ConsolidationActor,
  type ConsolidationBaseline,
  type ConsolidationDependency,
  type ConsolidationEvent,
  type ConsolidationLedger,
  type ConsolidationLevel,
  type ConsolidationRecord,
  type ConsolidationStatus,
} from "./types.js";

/**
 * The file of the records of one environment, `editorial/consolidation/<level>.yml`: read softly (a record that is not one is said and left out, a
 * key the format does not know is kept), written whole by the engine. A file that cannot be parsed as YAML is UNREADABLE: it is reported, read as no
 * record, and never written over (`loadConsolidationLedger` says so, and every operation refuses).
 */

const FINGERPRINT = /^[0-9a-z]{6,64}$/;
const VIA = /^[\p{L}\p{N}][\p{L}\p{N}._:#-]{0,119}$/u;
const RECORD_KEYS = new Set(["ref", "status", "fingerprint", "dependencies", "baseline", "label", "number", "at", "by", "via", "note", "revision", "history"]);
const LEDGER_KEYS = new Set(["version", "level", "records"]);

/** The file of the records of an environment. */
export function consolidationLedgerPath(level: ConsolidationLevel): string {
  return `${CONSOLIDATION_DIRECTORY}/${level}.yml`;
}

/** The file of the baseline of a unit: the ref made a file name (`chapter:ch-k3v9` → `chapter_ch-k3v9.md`). */
export function consolidationBaselinePath(level: ConsolidationLevel, ref: string): string {
  const name = ref.normalize("NFC").replace(/[^\p{L}\p{N}._-]+/gu, "_").replace(/^_+|_+$/g, "").slice(0, 160) || "unit";
  return `${CONSOLIDATION_BASELINES_DIRECTORY}/${level}/${name}.md`;
}

export function emptyConsolidationLedger(level: ConsolidationLevel): ConsolidationLedger {
  return { version: 1, level, records: [] };
}

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function line(value: unknown, max: number): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const text = String(value).replace(/\s+/g, " ").trim();
  if (!text) return undefined;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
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

function fingerprintOf(value: unknown): string | undefined {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  return FINGERPRINT.test(text) ? text : undefined;
}

function refOf(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  return readRef(text).ref ? text : undefined;
}

function readDependency(value: unknown): ConsolidationDependency | null {
  if (!isRecordObject(value)) return null;
  const level = typeof value.level === "string" && isConsolidationLevel(value.level.trim()) ? (value.level.trim() as ConsolidationLevel) : undefined;
  const ref = refOf(value.ref);
  const fingerprint = fingerprintOf(value.fingerprint);
  return level && ref && fingerprint ? { level, ref, fingerprint } : null;
}

function readBaseline(value: unknown, level: ConsolidationLevel): ConsolidationBaseline | undefined {
  if (!isRecordObject(value)) return undefined;
  const path = typeof value.path === "string" ? value.path.trim() : "";
  const fingerprint = fingerprintOf(value.fingerprint);
  // A baseline is a file of this environment's baselines, never any other file of the book.
  if (!fingerprint || !path.startsWith(`${CONSOLIDATION_BASELINES_DIRECTORY}/${level}/`) || path.includes("..")) return undefined;
  return { path, fingerprint };
}

function readEvent(value: unknown): ConsolidationEvent | null {
  if (!isRecordObject(value)) return null;
  const status = oneOf(value.status, CONSOLIDATION_STATUSES);
  const at = moment(value.at);
  if (!status || !at) return null;
  const by = oneOf(value.by, CONSOLIDATION_ACTORS) ?? "author";
  const via = typeof value.via === "string" && VIA.test(value.via.trim()) ? value.via.trim() : undefined;
  const fingerprint = fingerprintOf(value.fingerprint);
  const note = line(value.note, CONSOLIDATION_NOTE_MAX_CHARS);
  return { status, at, by, ...(via ? { via } : {}), ...(fingerprint ? { fingerprint } : {}), ...(note ? { note } : {}) };
}

function readRecord(value: unknown, level: ConsolidationLevel, problems: string[], index: number): ConsolidationRecord | null {
  if (!isRecordObject(value)) {
    problems.push(`records[${index}] is not a mapping: it is not read`);
    return null;
  }
  const ref = refOf(value.ref);
  const status = oneOf(value.status, CONSOLIDATION_STATUSES);
  const fingerprint = fingerprintOf(value.fingerprint);
  const at = moment(value.at);
  if (!ref || !status || !fingerprint || !at) {
    const missing = [!ref && "a valid ref", !status && "a status (consolidated or reopened)", !fingerprint && "a fingerprint", !at && "a time (at)"].filter(Boolean).join(", ");
    problems.push(`records[${index}]${typeof value.ref === "string" ? ` (${value.ref.slice(0, 80)})` : ""} has no ${missing}: it is not read`);
    return null;
  }
  const dependencies = Array.isArray(value.dependencies) ? value.dependencies.map(readDependency).filter((dependency): dependency is ConsolidationDependency => Boolean(dependency)) : [];
  const baseline = readBaseline(value.baseline, level);
  const label = line(value.label, CONSOLIDATION_LABEL_MAX_CHARS);
  const number = typeof value.number === "number" && Number.isSafeInteger(value.number) && value.number > 0 ? value.number : undefined;
  const by = oneOf(value.by, CONSOLIDATION_ACTORS) ?? "author";
  const via = typeof value.via === "string" && VIA.test(value.via.trim()) ? value.via.trim() : "manual";
  const note = line(value.note, CONSOLIDATION_NOTE_MAX_CHARS);
  const revision = typeof value.revision === "number" && Number.isSafeInteger(value.revision) && value.revision > 0 ? value.revision : 1;
  const history = Array.isArray(value.history) ? value.history.map(readEvent).filter((event): event is ConsolidationEvent => Boolean(event)).slice(-CONSOLIDATION_HISTORY_MAX) : [];
  const extra = Object.fromEntries(Object.entries(value).filter(([key]) => !RECORD_KEYS.has(key)));
  return {
    ref,
    status,
    fingerprint,
    dependencies,
    ...(baseline ? { baseline } : {}),
    ...(label ? { label } : {}),
    ...(number !== undefined ? { number } : {}),
    at,
    by,
    via,
    ...(note ? { note } : {}),
    revision,
    history,
    ...(Object.keys(extra).length ? { extra } : {}),
  };
}

export interface ConsolidationLedgerReading {
  value: ConsolidationLedger;
  /** What could not be read, in English. */
  problems: string[];
  /** The file is not YAML (or not a mapping): read as no record, and never written over. */
  unreadable: boolean;
}

/** The records of a file (empty when there is none), what could not be read of it, and whether it can be written at all. */
export function readConsolidationLedger(content: string | null | undefined, level: ConsolidationLevel): ConsolidationLedgerReading {
  const empty = emptyConsolidationLedger(level);
  if (!content || !content.trim()) return { value: empty, problems: [], unreadable: false };
  const document = parseDocument(content, { prettyErrors: false });
  if (document.errors.length) return { value: empty, problems: [`the file is not valid YAML: ${document.errors[0]?.message ?? "unknown error"}`], unreadable: true };
  if (document.contents !== null && !isMap(document.contents)) return { value: empty, problems: ["the file is not a mapping of records"], unreadable: true };
  const source = (document.toJS() ?? {}) as Record<string, unknown>;
  const problems: string[] = [];
  const declared = typeof source.level === "string" ? source.level.trim() : undefined;
  if (declared && declared !== level) problems.push(`the file says it is the ledger of ${declared}, it is read as the one of ${level}`);
  if (source.records !== undefined && source.records !== null && !Array.isArray(source.records)) {
    return { value: empty, problems: ["records must be a list"], unreadable: true };
  }
  const records: ConsolidationRecord[] = [];
  const seen = new Set<string>();
  (Array.isArray(source.records) ? source.records : []).forEach((item, index) => {
    const record = readRecord(item, level, problems, index);
    if (!record) return;
    if (seen.has(record.ref)) {
      problems.push(`${record.ref} has two records: the second is not read`);
      return;
    }
    seen.add(record.ref);
    records.push(record);
  });
  const extra = Object.fromEntries(Object.entries(source).filter(([key]) => !LEDGER_KEYS.has(key)));
  return { value: { version: 1, level, records, ...(Object.keys(extra).length ? { extra } : {}) }, problems, unreadable: false };
}

function eventMapping(event: ConsolidationEvent): Record<string, unknown> {
  return {
    status: event.status,
    at: event.at,
    by: event.by,
    ...(event.via ? { via: event.via } : {}),
    ...(event.fingerprint ? { fingerprint: event.fingerprint } : {}),
    ...(event.note ? { note: event.note } : {}),
  };
}

function recordMapping(record: ConsolidationRecord): Record<string, unknown> {
  return {
    ref: record.ref,
    status: record.status,
    fingerprint: record.fingerprint,
    ...(record.label ? { label: record.label } : {}),
    ...(record.number !== undefined ? { number: record.number } : {}),
    ...(record.dependencies.length ? { dependencies: record.dependencies.map((dependency) => ({ level: dependency.level, ref: dependency.ref, fingerprint: dependency.fingerprint })) } : {}),
    ...(record.baseline ? { baseline: { path: record.baseline.path, fingerprint: record.baseline.fingerprint } } : {}),
    at: record.at,
    by: record.by,
    via: record.via,
    ...(record.note ? { note: record.note } : {}),
    revision: record.revision,
    ...(record.history.length ? { history: record.history.slice(-CONSOLIDATION_HISTORY_MAX).map(eventMapping) } : {}),
    ...(record.extra ?? {}),
  };
}

/** The file of a ledger: its own keys first, the records in the order they have, the keys it does not manage kept. */
export function serializeConsolidationLedger(ledger: ConsolidationLedger): string {
  return new Document({
    version: 1,
    level: ledger.level,
    ...(ledger.extra ?? {}),
    records: ledger.records.map(recordMapping),
  }).toString({ lineWidth: 0 });
}

/** The record of a unit, when the ledger has one. */
export function consolidationRecord(ledger: Pick<ConsolidationLedger, "records">, ref: string): ConsolidationRecord | undefined {
  return ledger.records.find((record) => record.ref === ref);
}

export interface LoadedConsolidationLedger extends ConsolidationLedgerReading {
  ledger: ConsolidationLedger;
  /** The hash of the file as it was read (`null`: there is none): what a commit expects. */
  hash: string | null;
  path: string;
}

/** The ledger of an environment as the store has it. */
export async function loadConsolidationLedger(store: Pick<BookStore, "read">, level: ConsolidationLevel): Promise<LoadedConsolidationLedger> {
  const path = consolidationLedgerPath(level);
  const file = await store.read(path);
  const reading = readConsolidationLedger(file?.content, level);
  return { ...reading, ledger: reading.value, hash: file?.hash ?? null, path };
}

/** A record as a transition leaves it: the event added to its history, the oldest dropped. */
export function withConsolidationEvent(record: Omit<ConsolidationRecord, "history" | "revision"> & Partial<Pick<ConsolidationRecord, "history" | "revision">>, event: ConsolidationEvent): ConsolidationRecord {
  return {
    ...record,
    revision: (record.revision ?? 0) + 1,
    history: [...(record.history ?? []), event].slice(-CONSOLIDATION_HISTORY_MAX),
  } as ConsolidationRecord;
}

/** Whether a value is an actor of a consolidation. */
export function isConsolidationActor(value: unknown): value is ConsolidationActor {
  return typeof value === "string" && (CONSOLIDATION_ACTORS as readonly string[]).includes(value);
}

/** Whether a value is a status a record stores. */
export function isConsolidationStatus(value: unknown): value is ConsolidationStatus {
  return typeof value === "string" && (CONSOLIDATION_STATUSES as readonly string[]).includes(value);
}
