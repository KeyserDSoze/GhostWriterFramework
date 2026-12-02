import { isSafeBookPath } from "../../book/paths.js";
import type { BookFileChange } from "../../book/store.js";
import { randomId } from "../../util/hash.js";
import { SandboxError, sandboxText } from "./texts.js";

/**
 * The Narrative Sandbox: an alternative of the book (a tragic ending, another chapter, another structure of a volume) explored without touching
 * the active book and without any knowledge of Git, as an overlay inside the book's own repository, so that it syncs local-first like every file:
 *
 * - `editorial/sandboxes/<id>/sandbox.json`, the manifest: its id, title, description and scope, its status (active, archived, promoted,
 *   discarded), who made it and when, the sandbox it was copied from (`parent`), where each file it holds forked from the active book (`base`:
 *   the path and the hash the active file had when the sandbox first wrote it, `null` when it did not exist), the files it deletes (`deleted`)
 *   and the history of what was done with it (created, duplicated, run, promoted, rebased, archived, restored, discarded, imported-ideas).
 * - `editorial/sandboxes/<id>/files/<path>`, the overlay: the sandbox's own version of each file it wrote.
 *
 * A sandbox is worked on through `sandboxBookStore` (every engine feature runs unchanged inside it: its runs, versions, memory and network are
 * its own), compared with the book (`sandboxDiff`), and only the files the author chooses go into the book, through a ChangeSet
 * (`promoteSandboxFiles`). The manifest is read strictly: a manifest with any problem is refused by every act but the cleanup, never taken for
 * an empty sandbox, and the keys a later version added are kept and written back.
 *
 * The acts on a sandbox (`createSandbox`, `promoteSandboxFiles`…) take the book's store and commit themselves, each in one commit that expects
 * the files as they were read, like `createEditorialRun` and `applyChangeSet`; the file writers (`sandboxManifestChange`) return changes.
 */

export const SANDBOX_SCHEMA_VERSION = 1;
/** Where the sandboxes live in the book: one folder each, with its manifest and the folder of its overlay. */
export const SANDBOXES_DIRECTORY = "editorial/sandboxes";
export const SANDBOX_MANIFEST_FILE = "sandbox.json";
export const SANDBOX_FILES_DIRECTORY = "files";

export const SANDBOX_STATUSES = ["active", "archived", "promoted", "discarded"] as const;
/** `active`: worked on; `archived`: set aside, kept for reference; `promoted`: closed with its promotion; `discarded`: an alternative the author rejected, kept until cleaned up. */
export type SandboxStatus = (typeof SANDBOX_STATUSES)[number];

export const SANDBOX_ACTORS = ["author", "autopilot", "mcp"] as const;
/** Who acts on a sandbox: the author, the autopilot, or an MCP client on the author's behalf. */
export type SandboxActor = (typeof SANDBOX_ACTORS)[number];

export const SANDBOX_ACTIONS = ["created", "duplicated", "run", "promoted", "rebased", "archived", "restored", "discarded", "imported-ideas"] as const;
/** What the history of a sandbox records (a later version may record others: they are kept). */
export type SandboxAction = (typeof SANDBOX_ACTIONS)[number];

/** The longest title, description and label of the scope of a sandbox, and the references its scope may name. */
export const SANDBOX_TITLE_MAX_CHARS = 200;
export const SANDBOX_DESCRIPTION_MAX_CHARS = 4000;
export const SANDBOX_LABEL_MAX_CHARS = 200;
export const SANDBOX_SCOPE_MAX_REFS = 40;
/** The files a sandbox may hold (written or deleted): a commit beyond it is refused. */
export const SANDBOX_MAX_FILES = 10_000;
/** The entries the history keeps: beyond it the oldest go, and how many went is counted in `historyTrimmed` (never in silence). */
export const SANDBOX_HISTORY_MAX_ENTRIES = 1000;

const SANDBOX_ID = /^sb-[0-9a-z]{6,32}$/;
const HASH = /^[0-9a-f]{64}$/;
const FOLDER = /^editorial\/sandboxes\/([^/]+)\//;
const TOP_KEYS: ReadonlySet<string> = new Set(["type", "schemaVersion", "id", "title", "description", "scope", "status", "createdAt", "createdBy", "parent", "base", "deleted", "history", "historyTrimmed"]);

/** What a sandbox is about: references of the book (`chapter:ch-…`) and how a person names it. */
export interface SandboxScope {
  refs: string[];
  label?: string;
  /** Keys a later version added, kept. */
  extra?: Record<string, unknown>;
}

/** One act of the history of a sandbox: what, when, who, and its own keys (`run`, `paths` and `changeSet`, `path`, `from`, `ideas`…), all kept. */
export interface SandboxHistoryEntry {
  action: string;
  at: string;
  by?: string;
  [key: string]: unknown;
}

/** The manifest of a sandbox as its file says it (see the module). */
export interface SandboxManifest {
  id: string;
  schemaVersion: typeof SANDBOX_SCHEMA_VERSION;
  title: string;
  description?: string;
  scope?: SandboxScope;
  status: SandboxStatus;
  createdAt: string;
  createdBy: SandboxActor;
  /** The sandbox it was duplicated from. */
  parent?: string;
  /** Path → the hash of the active file when the sandbox first wrote it (`null`: the file did not exist then): where each file forked. */
  base: Map<string, string | null>;
  /** The paths the sandbox deletes: it sees them absent, whatever the book has. */
  deleted: string[];
  history: SandboxHistoryEntry[];
  /** History entries dropped because the history was full (oldest first). */
  historyTrimmed?: number;
  /** Keys a later version added, kept. */
  extra?: Record<string, unknown>;
}

/** Whether a value is the id of a sandbox (`sb-` and 6 to 32 lowercase letters or digits): one segment of a path and of a reference. */
export function isSandboxId(value: unknown): value is string {
  return typeof value === "string" && SANDBOX_ID.test(value);
}

/** A new id of a sandbox: `sb-` and twelve base-36 characters of a random UUID, like the engine's stable uids. */
export function newSandboxId(): string {
  const hex = randomId().replace(/-/g, "");
  return `sb-${BigInt(`0x${hex.slice(0, 16)}`).toString(36).padStart(12, "0").slice(-12)}`;
}

function assertId(id: string): void {
  if (!isSandboxId(id)) throw new SandboxError("invalid", sandboxText("invalid_id", "en", String(id)));
}

/** The folder of a sandbox. */
export function sandboxDirectory(id: string): string {
  assertId(id);
  return `${SANDBOXES_DIRECTORY}/${id}`;
}

/** Where the manifest of a sandbox is kept. */
export function sandboxManifestPath(id: string): string {
  return `${sandboxDirectory(id)}/${SANDBOX_MANIFEST_FILE}`;
}

/** The folder of the overlay of a sandbox, with its final `/`. */
export function sandboxFilesPrefix(id: string): string {
  return `${sandboxDirectory(id)}/${SANDBOX_FILES_DIRECTORY}/`;
}

/** Where a sandbox keeps its own version of a file of the book. */
export function sandboxOverlayPath(id: string, path: string): string {
  return `${sandboxFilesPrefix(id)}${path}`;
}

/** Whether a path belongs to the sandboxes (their manifests and overlays): no sandbox ever sees or writes it. */
export function isSandboxPath(path: string): boolean {
  return path === SANDBOXES_DIRECTORY || path.startsWith(`${SANDBOXES_DIRECTORY}/`);
}

/** The folders of the sandboxes among the paths of a book (sorted; a folder that is not a sandbox id is listed too, for the author to see). */
export function sandboxFolders(paths: Iterable<string>): string[] {
  const folders = new Set<string>();
  for (const path of paths) {
    const match = FOLDER.exec(path);
    if (match) folders.add(match[1]);
  }
  return [...folders].sort(compareText);
}

/** Text in code-unit order: the same on every host and locale. Not part of the public API. */
export function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isMoment(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function describe(value: unknown): string {
  if (Array.isArray(value)) return "a list";
  if (isRecord(value)) return "a mapping";
  return JSON.stringify(value) ?? String(value);
}

function extraOf(source: Record<string, unknown>, known: ReadonlySet<string>): Record<string, unknown> | undefined {
  const extra = Object.fromEntries(Object.entries(source).filter(([key]) => !known.has(key)));
  return Object.keys(extra).length ? extra : undefined;
}

function readScope(value: unknown, problems: string[]): SandboxScope | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) {
    problems.push(`scope must be a mapping with refs and a label (${describe(value)} is not)`);
    return undefined;
  }
  const refs = value.refs === undefined || value.refs === null ? [] : value.refs;
  if (!Array.isArray(refs) || !refs.every((ref) => typeof ref === "string")) problems.push("scope.refs must be a list of references");
  if (value.label !== undefined && typeof value.label !== "string") problems.push("scope.label must be a text");
  const extra = extraOf(value, new Set(["refs", "label"]));
  return {
    refs: Array.isArray(refs) ? refs.filter((ref): ref is string => typeof ref === "string") : [],
    ...(typeof value.label === "string" ? { label: value.label } : {}),
    ...(extra ? { extra } : {}),
  };
}

function readBase(value: unknown, problems: string[]): Map<string, string | null> {
  const base = new Map<string, string | null>();
  if (value === undefined || value === null) return base;
  if (!isRecord(value)) {
    problems.push(`base must be a mapping of the paths to the hashes they forked from (${describe(value)} is not)`);
    return base;
  }
  for (const [path, hash] of Object.entries(value)) {
    if (!isSafeBookPath(path) || isSandboxPath(path)) problems.push(`base: «${path}» is not a path of the book a sandbox may hold`);
    else if (hash !== null && (typeof hash !== "string" || !HASH.test(hash))) problems.push(`base: the hash of ${path} must be 64 hexadecimal characters, or null for a file that did not exist`);
    else base.set(path, hash);
  }
  return base;
}

function readDeleted(value: unknown, problems: string[]): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    problems.push(`deleted must be a list of paths (${describe(value)} is not)`);
    return [];
  }
  const deleted = new Set<string>();
  for (const path of value) {
    if (typeof path !== "string" || !isSafeBookPath(path) || isSandboxPath(path)) problems.push(`deleted: ${describe(path)} is not a path of the book a sandbox may hold`);
    else deleted.add(path);
  }
  return [...deleted].sort(compareText);
}

function readHistory(value: unknown, problems: string[]): SandboxHistoryEntry[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    problems.push(`history must be a list (${describe(value)} is not)`);
    return [];
  }
  const history: SandboxHistoryEntry[] = [];
  value.forEach((entry, index) => {
    if (!isRecord(entry) || typeof entry.action !== "string" || !entry.action.trim() || !isMoment(entry.at) || (entry.by !== undefined && typeof entry.by !== "string")) {
      problems.push(`history: entry ${index + 1} needs an action, a moment (at) and, when it says one, who (by)`);
      return;
    }
    history.push({ ...entry, action: entry.action, at: entry.at });
  });
  return history;
}

/**
 * The manifest of a sandbox as its file says it, and what cannot be read of it (in English). `value` is `null` only for a text that is not a
 * manifest at all (not JSON, or no id); with any problem the manifest is refused by `requireSandboxManifest`. `path`: where it was read, so
 * that its id is checked against its folder.
 */
export function readSandboxManifest(content: string | null | undefined, path?: string): { value: SandboxManifest | null; problems: string[] } {
  let data: unknown;
  try {
    data = JSON.parse(content ?? "");
  } catch (error) {
    return { value: null, problems: [`${SANDBOX_MANIFEST_FILE} is not JSON (${error instanceof Error ? error.message : String(error)})`] };
  }
  if (!isRecord(data)) return { value: null, problems: [`${SANDBOX_MANIFEST_FILE} is not a JSON object`] };
  if (!isSandboxId(data.id)) return { value: null, problems: ["id must be sb- followed by 6 to 32 lowercase letters or digits"] };
  const problems: string[] = [];
  const folder = path ? FOLDER.exec(path)?.[1] : undefined;
  if (folder !== undefined && folder !== data.id) problems.push(`id ${data.id} is not the id of its folder (${folder})`);
  if (data.type !== "editorial-sandbox") problems.push(`type must be editorial-sandbox (${describe(data.type)} is not)`);
  if (typeof data.schemaVersion !== "number" || !Number.isInteger(data.schemaVersion) || data.schemaVersion < 1) problems.push("schemaVersion must be a whole number");
  else if (data.schemaVersion > SANDBOX_SCHEMA_VERSION) problems.push(`it was written by a newer version of Narrarium (schema ${data.schemaVersion}): update to work on it`);
  if (typeof data.title !== "string" || !data.title.trim()) problems.push("title must be a text that is not empty");
  if (data.description !== undefined && typeof data.description !== "string") problems.push("description must be a text");
  const status = SANDBOX_STATUSES.find((entry) => entry === data.status);
  if (!status) problems.push(`status must be one of ${SANDBOX_STATUSES.join(", ")} (${describe(data.status)} is not)`);
  if (!isMoment(data.createdAt)) problems.push("createdAt must be an ISO moment");
  const createdBy = SANDBOX_ACTORS.find((entry) => entry === data.createdBy);
  if (!createdBy) problems.push(`createdBy must be one of ${SANDBOX_ACTORS.join(", ")}`);
  if (data.parent !== undefined && !isSandboxId(data.parent)) problems.push("parent must be the id of a sandbox");
  const trimmed = data.historyTrimmed;
  if (trimmed !== undefined && (typeof trimmed !== "number" || !Number.isSafeInteger(trimmed) || trimmed < 0)) problems.push("historyTrimmed must be a whole number");
  const scope = readScope(data.scope, problems);
  const base = readBase(data.base, problems);
  const deleted = readDeleted(data.deleted, problems);
  const history = readHistory(data.history, problems);
  const extra = extraOf(data, TOP_KEYS);
  return {
    value: {
      id: data.id,
      schemaVersion: SANDBOX_SCHEMA_VERSION,
      title: typeof data.title === "string" ? data.title : "",
      ...(typeof data.description === "string" ? { description: data.description } : {}),
      ...(scope ? { scope } : {}),
      status: status ?? "active",
      createdAt: isMoment(data.createdAt) ? data.createdAt : "",
      createdBy: createdBy ?? "author",
      ...(isSandboxId(data.parent) ? { parent: data.parent } : {}),
      base,
      deleted,
      history,
      ...(typeof trimmed === "number" && Number.isSafeInteger(trimmed) && trimmed > 0 ? { historyTrimmed: trimmed } : {}),
      ...(extra ? { extra } : {}),
    },
    problems,
  };
}

/** The manifest of a sandbox as a constraint the engine may trust: any problem is a refusal (`SandboxError` `unreadable`), never a guess. */
export function requireSandboxManifest(content: string | null | undefined, path?: string, language?: string): SandboxManifest {
  const reading = readSandboxManifest(content, path);
  if (!reading.value || reading.problems.length) {
    const id = path ? FOLDER.exec(path)?.[1] ?? path : reading.value?.id ?? "";
    throw new SandboxError("unreadable", sandboxText("unreadable", language, id, reading.problems.join("; ")), path);
  }
  return reading.value;
}

/** The JSON text of a manifest: its keys in order (the paths sorted), then the keys a later version added. */
export function serializeSandboxManifest(manifest: SandboxManifest): string {
  const scope = manifest.scope ? { refs: manifest.scope.refs, ...(manifest.scope.label !== undefined ? { label: manifest.scope.label } : {}), ...(manifest.scope.extra ?? {}) } : undefined;
  const data = {
    type: "editorial-sandbox",
    schemaVersion: manifest.schemaVersion,
    id: manifest.id,
    title: manifest.title,
    ...(manifest.description !== undefined ? { description: manifest.description } : {}),
    ...(scope ? { scope } : {}),
    status: manifest.status,
    createdAt: manifest.createdAt,
    createdBy: manifest.createdBy,
    ...(manifest.parent ? { parent: manifest.parent } : {}),
    base: Object.fromEntries([...manifest.base.entries()].sort(([left], [right]) => compareText(left, right))),
    deleted: [...new Set(manifest.deleted)].sort(compareText),
    history: manifest.history,
    ...(manifest.historyTrimmed ? { historyTrimmed: manifest.historyTrimmed } : {}),
    ...(manifest.extra ?? {}),
  };
  return `${JSON.stringify(data, null, 2)}\n`;
}

/** The change that writes a manifest (`existing`: the file as it was read; absent: there is none yet). */
export function sandboxManifestChange(manifest: SandboxManifest, existing?: { hash: string } | null): BookFileChange {
  return { path: sandboxManifestPath(manifest.id), content: serializeSandboxManifest(manifest), expectedHash: existing?.hash ?? null };
}

/** The manifest with an act appended to its history; beyond `SANDBOX_HISTORY_MAX_ENTRIES` the oldest go, and are counted. */
export function withSandboxHistory(manifest: SandboxManifest, entry: SandboxHistoryEntry): SandboxManifest {
  const history = [...manifest.history, entry];
  const overflow = Math.max(0, history.length - SANDBOX_HISTORY_MAX_ENTRIES);
  return { ...manifest, history: history.slice(overflow), ...(overflow ? { historyTrimmed: (manifest.historyTrimmed ?? 0) + overflow } : {}) };
}
