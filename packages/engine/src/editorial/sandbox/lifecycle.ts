import type { BookStore } from "../../book/store.js";
import { BookConflictError } from "../../book/store.js";
import { readRef } from "../../refs/refs.js";
import {
  SANDBOX_DESCRIPTION_MAX_CHARS,
  SANDBOX_LABEL_MAX_CHARS,
  SANDBOX_MANIFEST_FILE,
  SANDBOX_SCHEMA_VERSION,
  SANDBOX_SCOPE_MAX_REFS,
  SANDBOX_TITLE_MAX_CHARS,
  compareText,
  isSandboxId,
  newSandboxId,
  readSandboxManifest,
  sandboxDirectory,
  sandboxFilesPrefix,
  sandboxFolders,
  sandboxManifestChange,
  sandboxManifestPath,
  sandboxOverlayPath,
  withSandboxHistory,
  type SandboxActor,
  type SandboxManifest,
  type SandboxScope,
  type SandboxStatus,
} from "./manifest.js";
import { actorOf, checkSandboxId, loadSandbox, readFiles, requireSandbox } from "./shared.js";
import { SandboxError, sandboxText } from "./texts.js";

/**
 * The life of a sandbox: created (or copied from another), worked on, archived, discarded or restored, and deleted only by an explicit cleanup.
 * Every act reads the manifest strictly and commits in one commit that expects the manifest as it was read; an act on a sandbox whose manifest
 * cannot be read is refused, except its cleanup, which is how a broken sandbox goes away.
 */

/** What a new sandbox is: its title, what it explores, who opens it, when. */
export interface CreateSandboxInput {
  title: string;
  description?: string;
  scope?: { refs?: readonly string[]; label?: string };
  createdBy?: SandboxActor;
  now: Date;
  /** A given id (`sb-…`); absent: a new one. */
  id?: string;
  /** The language of the refusals. */
  language?: string;
}

/** When and by whom an act on a sandbox is done, and the language of its refusals. */
export interface SandboxActOptions {
  now: Date;
  by?: SandboxActor;
  language?: string;
}

/** A copy of a sandbox: its title (absent: the original's, said to be a copy), its description, its id (absent: a new one). */
export interface DuplicateSandboxOptions extends SandboxActOptions {
  title?: string;
  description?: string;
  id?: string;
}

/** A sandbox as the book lists it: its manifest (`null` when it cannot be read at all), what cannot be read of it, and the files of its overlay. */
export interface SandboxListing {
  id: string;
  manifest: SandboxManifest | null;
  /** In English. A sandbox with problems is refused by every act but its cleanup. */
  problems: string[];
  /** The files under its folder besides the manifest: its overlay. */
  files: number;
}

function cleanTitle(value: unknown, language?: string): string {
  const title = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!title) throw new SandboxError("invalid", sandboxText("title_empty", language));
  if (title.length > SANDBOX_TITLE_MAX_CHARS) throw new SandboxError("invalid", sandboxText("title_long", language, SANDBOX_TITLE_MAX_CHARS));
  return title;
}

function cleanDescription(value: unknown, language?: string): string | undefined {
  const description = typeof value === "string" ? value.trim() : "";
  if (description.length > SANDBOX_DESCRIPTION_MAX_CHARS) throw new SandboxError("invalid", sandboxText("description_long", language, SANDBOX_DESCRIPTION_MAX_CHARS));
  return description || undefined;
}

function cleanScope(value: CreateSandboxInput["scope"], language?: string): SandboxScope | undefined {
  if (!value) return undefined;
  const refs = [...new Set((value.refs ?? []).map((ref) => (typeof ref === "string" ? ref.trim() : String(ref))))];
  if (refs.length > SANDBOX_SCOPE_MAX_REFS) throw new SandboxError("invalid", sandboxText("scope_too_many", language, SANDBOX_SCOPE_MAX_REFS));
  const wrong = refs.find((ref) => !readRef(ref).ref);
  if (wrong !== undefined) throw new SandboxError("invalid", sandboxText("scope_ref", language, wrong));
  const label = typeof value.label === "string" ? value.label.replace(/\s+/g, " ").trim() : "";
  if (label.length > SANDBOX_LABEL_MAX_CHARS) throw new SandboxError("invalid", sandboxText("label_long", language, SANDBOX_LABEL_MAX_CHARS));
  if (!refs.length && !label) return undefined;
  return { refs, ...(label ? { label } : {}) };
}

/** A given id must be free: no manifest and no file of a sandbox under its folder. */
async function assertFree(store: BookStore, id: string, language?: string): Promise<void> {
  const folder = `${sandboxDirectory(id)}/`;
  if ((await store.list()).some((entry) => entry.path.startsWith(folder))) throw new SandboxError("exists", sandboxText("exists", language, id));
}

/** Opens a sandbox: its manifest, in one commit (an id already taken is refused). Returns the manifest. */
export async function createSandbox(store: BookStore, input: CreateSandboxInput): Promise<SandboxManifest> {
  const language = input.language;
  const title = cleanTitle(input.title, language);
  const description = cleanDescription(input.description, language);
  const scope = cleanScope(input.scope, language);
  const by = actorOf(input.createdBy, language);
  let id = newSandboxId();
  if (input.id !== undefined) {
    checkSandboxId(input.id, language);
    await assertFree(store, input.id, language);
    id = input.id;
  }
  const at = input.now.toISOString();
  const manifest: SandboxManifest = {
    id,
    schemaVersion: SANDBOX_SCHEMA_VERSION,
    title,
    ...(description ? { description } : {}),
    ...(scope ? { scope } : {}),
    status: "active",
    createdAt: at,
    createdBy: by,
    base: new Map(),
    deleted: [],
    history: [{ action: "created", at, by }],
  };
  await store.commit([sandboxManifestChange(manifest, null)], `Sandbox ${id}: created «${title}»`);
  return manifest;
}

/** The manifest of a sandbox with its hash, `null` when there is none. A manifest that cannot be read is refused (`unreadable`), never read as an empty sandbox. */
export async function readSandbox(store: Pick<BookStore, "read">, id: string, options: { language?: string } = {}): Promise<{ manifest: SandboxManifest; hash: string } | null> {
  return loadSandbox(store, id, options.language);
}

/**
 * Copies a sandbox into a new one, active, whose `parent` is the original: the same overlay and the same fork points (the copy forked where the
 * original did), its own history from the copy on. One commit; the original is not touched.
 */
export async function duplicateSandbox(store: BookStore, id: string, options: DuplicateSandboxOptions): Promise<SandboxManifest> {
  const language = options.language;
  const { manifest, hash } = await requireSandbox(store, id, language);
  const by = actorOf(options.by, language);
  let copyId = newSandboxId();
  if (options.id !== undefined) {
    checkSandboxId(options.id, language);
    if (options.id === id) throw new SandboxError("invalid", sandboxText("same_id", language));
    await assertFree(store, options.id, language);
    copyId = options.id;
  }
  const prefix = sandboxFilesPrefix(id);
  const paths = (await store.list()).filter((entry) => entry.path.startsWith(prefix)).map((entry) => entry.path);
  const files = await readFiles(store, paths);
  // The overlay and the manifest must be of one moment: a sandbox that changed while it was read is copied again by the caller.
  if ((await store.read(sandboxManifestPath(id)))?.hash !== hash) throw new BookConflictError(`The sandbox ${id} changed while it was copied.`, sandboxManifestPath(id));
  const suffix = sandboxText("copy_suffix", language);
  const title = options.title !== undefined ? cleanTitle(options.title, language) : `${manifest.title.slice(0, Math.max(1, SANDBOX_TITLE_MAX_CHARS - suffix.length))}${suffix}`;
  const description = options.description !== undefined ? cleanDescription(options.description, language) : manifest.description;
  const at = options.now.toISOString();
  const { description: _description, historyTrimmed: _trimmed, ...rest } = manifest;
  const copy: SandboxManifest = {
    ...rest,
    id: copyId,
    title,
    ...(description ? { description } : {}),
    status: "active",
    createdAt: at,
    createdBy: by,
    parent: id,
    base: new Map(manifest.base),
    deleted: [...manifest.deleted],
    history: [{ action: "duplicated", at, by, from: id }],
  };
  const changes = [...files.values()].map((file) => ({ path: sandboxOverlayPath(copyId, file.path.slice(prefix.length)), content: file.content, expectedHash: null }));
  await store.commit([...changes, sandboxManifestChange(copy, null)], `Sandbox ${copyId}: copy of ${id}`);
  return copy;
}

/**
 * The sandboxes of the book: each folder under `editorial/sandboxes/` with its manifest and what cannot be read of it (a folder with files and no
 * manifest, or a manifest with problems, is listed with them, never hidden), the readable ones in order of creation, then the others by id.
 */
export async function listSandboxes(store: BookStore): Promise<SandboxListing[]> {
  const entries = await store.list();
  const files = new Map<string, number>();
  const manifests = new Set<string>();
  for (const entry of entries) {
    const match = /^editorial\/sandboxes\/([^/]+)\/(.+)$/.exec(entry.path);
    if (!match) continue;
    files.set(match[1], (files.get(match[1]) ?? 0) + (match[2] === SANDBOX_MANIFEST_FILE ? 0 : 1));
    if (match[2] === SANDBOX_MANIFEST_FILE && isSandboxId(match[1])) manifests.add(entry.path);
  }
  const folders = sandboxFolders(entries.map((entry) => entry.path));
  const read = await readFiles(store, [...manifests]);
  const listings = folders.map((id): SandboxListing => {
    const count = files.get(id) ?? 0;
    if (!isSandboxId(id)) return { id, manifest: null, problems: [`${id} is not the id of a sandbox`], files: count };
    const file = read.get(sandboxManifestPath(id));
    if (!file) return { id, manifest: null, problems: [manifests.has(sandboxManifestPath(id)) ? `${SANDBOX_MANIFEST_FILE} could not be read` : `the sandbox has files but no ${SANDBOX_MANIFEST_FILE}`], files: count };
    const reading = readSandboxManifest(file.content, file.path);
    return { id, manifest: reading.value, problems: reading.problems, files: count };
  });
  const created = (listing: SandboxListing) => (listing.manifest && !listing.problems.length ? listing.manifest.createdAt : "");
  return listings.sort((left, right) => {
    const a = created(left);
    const b = created(right);
    if (Boolean(a) !== Boolean(b)) return a ? -1 : 1;
    return compareText(a, b) || compareText(left.id, right.id);
  });
}

async function changeStatus(store: BookStore, id: string, status: SandboxStatus, action: "archived" | "restored" | "discarded", options: SandboxActOptions): Promise<SandboxManifest> {
  const language = options.language;
  const { manifest, hash } = await requireSandbox(store, id, language);
  const by = actorOf(options.by, language);
  if (manifest.status === status) return manifest;
  const next = withSandboxHistory({ ...manifest, status }, { action, at: options.now.toISOString(), by, from: manifest.status });
  await store.commit([sandboxManifestChange(next, { hash })], `Sandbox ${id}: ${action}`);
  return next;
}

/** Sets a sandbox aside, kept for reference: read-only until restored. One commit; an archived sandbox is returned as it is. */
export async function archiveSandbox(store: BookStore, id: string, options: SandboxActOptions): Promise<SandboxManifest> {
  return changeStatus(store, id, "archived", "archived", options);
}

/** Brings a sandbox set aside (archived, discarded, promoted) back to work. One commit; an active sandbox is returned as it is. */
export async function restoreSandbox(store: BookStore, id: string, options: SandboxActOptions): Promise<SandboxManifest> {
  return changeStatus(store, id, "active", "restored", options);
}

/** Marks an alternative as rejected: its files are kept (the history of the discarded alternatives) until an explicit cleanup. One commit. */
export async function discardSandbox(store: BookStore, id: string, options: SandboxActOptions): Promise<SandboxManifest> {
  return changeStatus(store, id, "discarded", "discarded", options);
}

/**
 * Deletes a sandbox for good: its overlay and its manifest, every file under its folder, in one commit that expects each as listed. Refused
 * without `confirm: true` (`confirm_required`); works on a sandbox whose manifest cannot be read, which is how a broken one goes away.
 */
export async function cleanupSandbox(store: BookStore, id: string, options: { confirm?: boolean; language?: string } = {}): Promise<{ deleted: string[] }> {
  const language = options.language;
  checkSandboxId(id, language);
  if (options.confirm !== true) {
    let title = id;
    try {
      title = (await loadSandbox(store, id, language))?.manifest.title ?? id;
    } catch {
      // A manifest that cannot be read is named by its id.
    }
    throw new SandboxError("confirm_required", sandboxText("confirm_required", language, title));
  }
  const folder = `${sandboxDirectory(id)}/`;
  const entries = (await store.list()).filter((entry) => entry.path.startsWith(folder));
  if (!entries.length) throw new SandboxError("not_found", sandboxText("not_found", language, id));
  await store.commit(entries.map((entry) => ({ path: entry.path, content: null, expectedHash: entry.hash })), `Sandbox ${id}: cleaned up`);
  return { deleted: entries.map((entry) => entry.path).sort(compareText) };
}
