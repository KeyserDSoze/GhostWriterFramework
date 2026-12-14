import { parseMarkdown, renderMarkdown } from "../markdown/frontmatter.js";
import { isUid, newUid } from "../refs/refs.js";

/**
 * The manifest of a project: `project.md` at the root of a repository of layout 2 (`schema_version: 2`). A project holds books (`books/book_001/…`) and
 * sagas (`sagas/saga_001/…`); the manifest is their index (uid, folder, a cache of the title), never their truth: the truth of a book is its `book.md`, of a
 * saga its `saga.md`. Folders are never renamed and never reused. Read softly, like `saga.md`: a key this version does not know is kept and written back,
 * a file that cannot be read whole gives no manifest (and so is never rewritten), a file of a newer schema is never rewritten by this version.
 */
export const PROJECT_FILE = "project.md";
export const PROJECT_SCHEMA_VERSION = 2;
export const PROJECT_BOOKS_MAX = 200;
export const PROJECT_SAGAS_MAX = 100;
export const PROJECT_REMOVED_MAX = 500;
export const PROJECT_IMPORTED_MAX = 500;
export const PROJECT_TEXT_MAX_CHARS = 1200;

/** The folder of a book (`book_001`) or of a saga (`saga_001`): the number is at least three digits. */
export const BOOK_FOLDER_PATTERN = /^book_\d{3,}$/;
export const SAGA_FOLDER_PATTERN = /^saga_\d{3,}$/;
export const BOOKS_DIRECTORY = "books";
export const SAGAS_DIRECTORY = "sagas";
/** Reserved for the canon shared by several sagas (a «universe»): not created and not read today. */
export const PROJECT_CANON_DIRECTORY = "canon";

export type ProjectEntityKind = "book" | "saga";

/** A book or a saga the project lists. */
export interface ProjectItem {
  uid: string;
  /** `book_001` / `saga_001`: a folder name under `books/` / `sagas/`. */
  folder: string;
  /** A cache of the title the entity's own file has. */
  title: string;
  /** ISO moment, `""` when the file does not say. */
  addedAt: string;
}

export interface ProjectRemoved {
  kind: ProjectEntityKind;
  uid: string;
  folder: string;
  title: string;
  removedAt: string;
  reason?: string;
}

/** The provenance of a book brought in from another repository. */
export interface ProjectImport {
  uid: string;
  /** `owner/repo`. */
  from: string;
  sha: string;
  at: string;
  how: string;
}

export interface ProjectManifest {
  /** `project:<uid>`. */
  id: `project:${string}`;
  /** `pj-…`. */
  uid: string;
  schemaVersion: number;
  title: string;
  language: string;
  books: ProjectItem[];
  sagas: ProjectItem[];
  removed: ProjectRemoved[];
  imported: ProjectImport[];
  /** The body of the file: what the author wants to remember; not read by the engine. */
  description: string;
  /** Keys of the frontmatter this version does not know, kept. */
  extra?: Record<string, unknown>;
}

export interface ProjectManifestResult {
  manifest: ProjectManifest;
  problems: string[];
}

export class ProjectManifestError extends Error {
  readonly code = "project_manifest_invalid";
  constructor(readonly problems: string[]) {
    super(`The project manifest cannot be written: ${problems.join("; ")}.`);
    this.name = "ProjectManifestError";
  }
}

const FILE_KEYS = new Set(["type", "id", "uid", "schema_version", "title", "language", "books", "sagas", "removed", "imported"]);
const ITEM_KEYS = new Set(["uid", "folder", "title", "added_at"]);

function isMapping(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function textOf(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value).replace(/\r\n?/g, "\n").trim() : "";
}

function isText(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string" || typeof value === "number";
}

function momentOf(value: unknown): string | undefined {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  if (value === undefined || value === null) return "";
  return typeof value === "string" ? value.trim() : undefined;
}

function wholeOf(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isSafeInteger(value) ? value : undefined;
  if (typeof value === "string" && /^\d{1,9}$/.test(value.trim())) return Number(value.trim());
  return undefined;
}

function newerSchemaProblem(version: number): string {
  return `the manifest was written by a newer version of Narrarium (schema ${version}): update Narrarium before changing it`;
}

function folderPattern(kind: ProjectEntityKind): RegExp {
  return kind === "book" ? BOOK_FOLDER_PATTERN : SAGA_FOLDER_PATTERN;
}

function uidKind(kind: ProjectEntityKind): "book" | "saga" {
  return kind;
}

/** `books` / `sagas`: the directory a kind's folders live in. */
export function projectDirectoryOf(kind: ProjectEntityKind): string {
  return kind === "book" ? BOOKS_DIRECTORY : SAGAS_DIRECTORY;
}

/** The root (a prefix of the repository) of a folder: `books/book_001`. */
export function projectRootOf(kind: ProjectEntityKind, folder: string): string {
  return `${projectDirectoryOf(kind)}/${folder}`;
}

function readItems(raw: unknown, kind: ProjectEntityKind, max: number, label: string, lost: string[]): ProjectItem[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    lost.push(`${label} must be a list: it is not read`);
    return [];
  }
  if (raw.length > max) lost.push(`${label} lists more than ${max} entries: those after the ${max}th are not read`);
  const items: ProjectItem[] = [];
  raw.slice(0, max).forEach((entry, index) => {
    const where = `the entry ${index + 1} of ${label}`;
    if (!isMapping(entry)) {
      lost.push(`${where} is not a mapping of fields: it is not read`);
      return;
    }
    const uid = textOf(entry.uid);
    const folder = textOf(entry.folder);
    if (!isUid(uid, uidKind(kind))) {
      lost.push(`${where} has the uid «${uid}», which is not a ${kind} uid: it is not read`);
      return;
    }
    if (!folderPattern(kind).test(folder)) {
      lost.push(`${where} has the folder «${folder}», which is not a ${kind} folder (${kind}_001): it is not read`);
      return;
    }
    if (!isText(entry.title)) lost.push(`${where} has a title that is not text: it is not read`);
    const addedAt = momentOf(entry.added_at);
    if (addedAt === undefined) lost.push(`${where} has an added_at that is not a moment: it is not read`);
    const extra = Object.keys(entry).filter((key) => !ITEM_KEYS.has(key));
    if (extra.length) lost.push(`${where} has keys this version does not know (${extra.join(", ")}): they would be lost`);
    items.push({ uid, folder, title: textOf(entry.title), addedAt: addedAt ?? "" });
  });
  return items;
}

interface Reading {
  manifest: ProjectManifest | null;
  problems: string[];
  lost: string[];
}

function read(raw: string | null | undefined): Reading {
  const lost: string[] = [];
  const text = raw ?? "";
  const document = parseMarkdown(text);
  if (!text.trim()) return { manifest: null, problems: ["the manifest is empty"], lost: ["the manifest is empty"] };
  if (!document.hasFrontmatter) return { manifest: null, problems: ["the manifest has no frontmatter"], lost: ["the manifest has no frontmatter"] };
  if (document.error) {
    const problem = `the frontmatter cannot be read: ${document.error}`;
    return { manifest: null, problems: [problem], lost: [problem] };
  }
  const frontmatter = document.frontmatter;
  const type = textOf(frontmatter.type);
  if (type !== "project") lost.push(type ? `type must be project, not «${type}»` : "type must be project: the manifest does not say it");
  if (!isText(frontmatter.uid) || !isText(frontmatter.id)) lost.push("uid and id must be text");
  const rawId = textOf(frontmatter.id);
  let uid = textOf(frontmatter.uid);
  if (!uid && rawId.startsWith("project:")) uid = rawId.slice("project:".length);
  if (!isUid(uid, "project")) lost.push(`the uid of the project must be a project uid (pj-…), not «${uid}»`);
  else if (rawId && rawId !== `project:${uid}`) lost.push(`the id of the project must be project:${uid}, not «${rawId}»`);
  let schemaVersion = PROJECT_SCHEMA_VERSION;
  const rawVersion = frontmatter.schema_version;
  if (rawVersion === undefined || rawVersion === null) lost.push("schema_version is missing (it must be 2)");
  else {
    const version = wholeOf(rawVersion);
    if (version === undefined || version < 1) lost.push("schema_version must be a whole number from 1");
    else {
      schemaVersion = version;
      if (version > PROJECT_SCHEMA_VERSION) lost.push(newerSchemaProblem(version));
      else if (version !== PROJECT_SCHEMA_VERSION) lost.push(`schema_version must be ${PROJECT_SCHEMA_VERSION}, not ${version}`);
    }
  }
  if (!isText(frontmatter.title) || !isText(frontmatter.language)) lost.push("title and language must be text");
  const books = readItems(frontmatter.books, "book", PROJECT_BOOKS_MAX, "books", lost);
  const sagas = readItems(frontmatter.sagas, "saga", PROJECT_SAGAS_MAX, "sagas", lost);

  const removed: ProjectRemoved[] = [];
  if (frontmatter.removed !== undefined && frontmatter.removed !== null && !Array.isArray(frontmatter.removed)) lost.push("removed must be a list: it is not read");
  if (Array.isArray(frontmatter.removed)) {
    if (frontmatter.removed.length > PROJECT_REMOVED_MAX) lost.push(`removed has more than ${PROJECT_REMOVED_MAX} entries: those after the ${PROJECT_REMOVED_MAX}th are not read`);
    frontmatter.removed.slice(0, PROJECT_REMOVED_MAX).forEach((entry, index) => {
      const where = `the entry ${index + 1} of removed`;
      if (!isMapping(entry)) return void lost.push(`${where} is not a mapping of fields: it is not read`);
      const kind = textOf(entry.kind);
      const folder = textOf(entry.folder);
      const entryUid = textOf(entry.uid);
      if ((kind !== "book" && kind !== "saga") || !isUid(entryUid, kind) || !folderPattern(kind).test(folder)) {
        return void lost.push(`${where} is not a removed book or saga (kind, uid and folder): it is not read`);
      }
      const removedAt = momentOf(entry.removed_at);
      if (removedAt === undefined || !isText(entry.title) || !isText(entry.reason)) lost.push(`${where} has a field that is not text: it is not read`);
      const reason = textOf(entry.reason);
      removed.push({ kind, uid: entryUid, folder, title: textOf(entry.title), removedAt: removedAt ?? "", ...(reason ? { reason } : {}) });
    });
  }
  const imported: ProjectImport[] = [];
  if (frontmatter.imported !== undefined && frontmatter.imported !== null && !Array.isArray(frontmatter.imported)) lost.push("imported must be a list: it is not read");
  if (Array.isArray(frontmatter.imported)) {
    if (frontmatter.imported.length > PROJECT_IMPORTED_MAX) lost.push(`imported has more than ${PROJECT_IMPORTED_MAX} entries: those after the ${PROJECT_IMPORTED_MAX}th are not read`);
    frontmatter.imported.slice(0, PROJECT_IMPORTED_MAX).forEach((entry, index) => {
      const where = `the entry ${index + 1} of imported`;
      if (!isMapping(entry)) return void lost.push(`${where} is not a mapping of fields: it is not read`);
      const at = momentOf(entry.at);
      const entryUid = textOf(entry.uid);
      if (!isUid(entryUid, "book") || !textOf(entry.from) || at === undefined) return void lost.push(`${where} needs a book uid, a source and a moment: it is not read`);
      imported.push({ uid: entryUid, from: textOf(entry.from), sha: textOf(entry.sha), at, how: textOf(entry.how) || "snapshot" });
    });
  }

  const extra = Object.fromEntries(Object.entries(frontmatter).filter(([key]) => !FILE_KEYS.has(key)));
  const manifest: ProjectManifest = {
    id: `project:${uid}`,
    uid,
    schemaVersion,
    title: textOf(frontmatter.title),
    language: textOf(frontmatter.language) || "en",
    books,
    sagas,
    removed,
    imported,
    description: document.body,
    ...(Object.keys(extra).length ? { extra } : {}),
  };
  const problems = [...new Set([...lost, ...projectManifestProblems(manifest).filter((problem) => !lost.includes(problem))])];
  return { manifest: lost.length ? null : manifest, problems, lost };
}

/**
 * The project of `project.md` and what cannot be read of it (in English). The manifest is `null` when the file cannot be read whole (no frontmatter, a
 * wrong type or uid, an entry that would be dropped, a newer schema): such a file is never an empty project and is never rewritten.
 */
export function readProjectManifest(raw: string | null | undefined): { manifest: ProjectManifest | null; problems: string[] } {
  const { manifest, problems } = read(raw);
  return { manifest, problems };
}

/** Whether the problems of a reading are those of a newer schema, as opposed to a file that is broken. */
export function isNewerProjectSchema(raw: string | null | undefined): number | null {
  const frontmatter = parseMarkdown(raw ?? "").frontmatter;
  const version = wholeOf(frontmatter.schema_version);
  return version !== undefined && version > PROJECT_SCHEMA_VERSION ? version : null;
}

/** What keeps a manifest from being written as it is (in English). */
export function projectManifestProblems(manifest: ProjectManifest): string[] {
  const problems: string[] = [];
  if (!isUid(manifest.uid, "project")) problems.push(`the uid of the project must be a project uid (pj-…), not «${manifest.uid}»`);
  else if (manifest.id !== `project:${manifest.uid}`) problems.push(`the id of the project must be project:${manifest.uid}, not «${manifest.id}»`);
  if (manifest.schemaVersion > PROJECT_SCHEMA_VERSION) problems.push(newerSchemaProblem(manifest.schemaVersion));
  else if (manifest.schemaVersion !== PROJECT_SCHEMA_VERSION) problems.push(`schema_version must be ${PROJECT_SCHEMA_VERSION}, not ${manifest.schemaVersion}`);
  if (!manifest.title.trim()) problems.push("the project has no title");
  else if (manifest.title.length > PROJECT_TEXT_MAX_CHARS) problems.push(`the title of the project is longer than ${PROJECT_TEXT_MAX_CHARS} characters`);
  if (manifest.books.length > PROJECT_BOOKS_MAX) problems.push(`the project lists more than ${PROJECT_BOOKS_MAX} books`);
  if (manifest.sagas.length > PROJECT_SAGAS_MAX) problems.push(`the project lists more than ${PROJECT_SAGAS_MAX} sagas`);
  if (manifest.removed.length > PROJECT_REMOVED_MAX) problems.push(`the history of the removed has more than ${PROJECT_REMOVED_MAX} entries`);
  const uids = new Set<string>();
  const folders = new Set<string>();
  const check = (kind: ProjectEntityKind, uid: string, folder: string) => {
    if (!isUid(uid, uidKind(kind))) problems.push(`«${uid}» is not a ${kind} uid`);
    if (!folderPattern(kind).test(folder)) problems.push(`«${folder}» is not a ${kind} folder (${kind}_001)`);
    if (uids.has(uid)) problems.push(`${uid} is listed twice`);
    uids.add(uid);
    const key = `${kind}/${folder}`;
    if (folders.has(key)) problems.push(`the folder ${folder} is used twice`);
    folders.add(key);
  };
  for (const item of manifest.books) check("book", item.uid, item.folder);
  for (const item of manifest.sagas) check("saga", item.uid, item.folder);
  for (const entry of manifest.removed) {
    const key = `${entry.kind}/${entry.folder}`;
    if (folders.has(key)) problems.push(`the folder ${entry.folder} is both listed and removed: a folder is never reused`);
    folders.add(key);
    if (uids.has(entry.uid)) problems.push(`${entry.uid} is both listed and removed`);
  }
  for (const item of [...manifest.books, ...manifest.sagas]) {
    if (item.title.length > PROJECT_TEXT_MAX_CHARS) problems.push(`the title of ${item.uid} is longer than ${PROJECT_TEXT_MAX_CHARS} characters`);
  }
  return problems;
}

/** A new, empty project (no books, no sagas). */
export function newProjectManifest(input: { title: string; language: string; description?: string; uid?: string }): ProjectManifest {
  const uid = input.uid ?? newUid("project");
  return { id: `project:${uid}`, uid, schemaVersion: PROJECT_SCHEMA_VERSION, title: input.title.trim(), language: input.language.trim() || "en", books: [], sagas: [], removed: [], imported: [], description: (input.description ?? "").trim() };
}

function itemMapping(item: ProjectItem): Record<string, unknown> {
  return { uid: item.uid, folder: item.folder, title: item.title, ...(item.addedAt ? { added_at: item.addedAt } : {}) };
}

/** `project.md` for a manifest. A manifest with problems (including a newer schema) is refused: `ProjectManifestError`. */
export function serializeProjectManifest(manifest: ProjectManifest): string {
  const problems = projectManifestProblems(manifest);
  if (problems.length) throw new ProjectManifestError(problems);
  const frontmatter: Record<string, unknown> = {
    type: "project",
    id: manifest.id,
    uid: manifest.uid,
    schema_version: manifest.schemaVersion,
    title: manifest.title,
    language: manifest.language,
    books: manifest.books.map(itemMapping),
    sagas: manifest.sagas.map(itemMapping),
    ...(manifest.removed.length
      ? { removed: manifest.removed.map((entry) => ({ kind: entry.kind, uid: entry.uid, folder: entry.folder, title: entry.title, ...(entry.removedAt ? { removed_at: entry.removedAt } : {}), ...(entry.reason ? { reason: entry.reason } : {}) })) }
      : {}),
    ...(manifest.imported.length ? { imported: manifest.imported.map((entry) => ({ uid: entry.uid, from: entry.from, sha: entry.sha, at: entry.at, how: entry.how })) } : {}),
    ...Object.fromEntries(Object.entries(manifest.extra ?? {}).filter(([key]) => !FILE_KEYS.has(key))),
  };
  return renderMarkdown(frontmatter, manifest.description);
}

/**
 * The next folder of a kind: one more than the highest number among the manifest's items, its removed entries and the directories that exist
 * (`book_001`, `book_002`…), at least three digits. A folder is never reused, even after a removal.
 */
export function allocateFolder(manifest: Pick<ProjectManifest, "books" | "sagas" | "removed">, kind: ProjectEntityKind, existingDirectories: readonly string[] = []): string {
  const pattern = folderPattern(kind);
  const numbers: number[] = [];
  const take = (folder: string) => {
    if (pattern.test(folder)) numbers.push(Number(folder.slice(kind.length + 1)));
  };
  for (const item of kind === "book" ? manifest.books : manifest.sagas) take(item.folder);
  for (const entry of manifest.removed) if (entry.kind === kind) take(entry.folder);
  for (const directory of existingDirectories) take(directory.replace(/\/+$/, "").split("/").pop() ?? "");
  const next = numbers.reduce((most, value) => Math.max(most, value), 0) + 1;
  return `${kind}_${String(next).padStart(3, "0")}`;
}

export interface AddToProjectInput {
  title: string;
  /** The uid the entity already has (its `book.md` / `saga.md`); a new one otherwise. */
  uid?: string;
  /** Directory names that exist under `books/` / `sagas/`, so that a folder is never reused. */
  existingDirectories?: readonly string[];
}

export interface AddToProjectResult extends ProjectManifestResult {
  /** The item added; `null` when `problems` say why nothing was. */
  item: ProjectItem | null;
}

function addItem(manifest: ProjectManifest, kind: ProjectEntityKind, input: AddToProjectInput, now: Date): AddToProjectResult {
  const problems: string[] = [];
  const title = input.title.trim();
  if (!title) problems.push(`the ${kind} has no title`);
  if (title.length > PROJECT_TEXT_MAX_CHARS) problems.push(`the title is longer than ${PROJECT_TEXT_MAX_CHARS} characters`);
  const uid = input.uid ?? newUid(uidKind(kind));
  if (!isUid(uid, uidKind(kind))) problems.push(`«${uid}» is not a ${kind} uid`);
  if ([...manifest.books, ...manifest.sagas].some((item) => item.uid === uid) || manifest.removed.some((entry) => entry.uid === uid)) problems.push(`${uid} is already in the project`);
  const list = kind === "book" ? manifest.books : manifest.sagas;
  const max = kind === "book" ? PROJECT_BOOKS_MAX : PROJECT_SAGAS_MAX;
  if (list.length >= max) problems.push(`the project already lists ${max} ${kind === "book" ? "books" : "sagas"}`);
  if (manifest.schemaVersion > PROJECT_SCHEMA_VERSION) problems.push(newerSchemaProblem(manifest.schemaVersion));
  if (problems.length) return { manifest, item: null, problems };
  const item: ProjectItem = { uid, folder: allocateFolder(manifest, kind, input.existingDirectories), title, addedAt: now.toISOString() };
  return { manifest: { ...manifest, [kind === "book" ? "books" : "sagas"]: [...list, item] }, item, problems };
}

export function addBookToProject(manifest: ProjectManifest, input: AddToProjectInput, now: Date): AddToProjectResult {
  return addItem(manifest, "book", input, now);
}

export function addSagaToProject(manifest: ProjectManifest, input: AddToProjectInput, now: Date): AddToProjectResult {
  return addItem(manifest, "saga", input, now);
}

/** Takes a book or a saga out of the index; its folder is kept on disk (the app never deletes one) and its number is never reused. */
export function removeFromProject(manifest: ProjectManifest, uid: string, now: Date, reason?: string): ProjectManifestResult {
  const book = manifest.books.find((item) => item.uid === uid);
  const saga = manifest.sagas.find((item) => item.uid === uid);
  const item = book ?? saga;
  if (!item) return { manifest, problems: [`${uid} is not in the project`] };
  const kind: ProjectEntityKind = book ? "book" : "saga";
  const record: ProjectRemoved = { kind, uid, folder: item.folder, title: item.title, removedAt: now.toISOString(), ...(reason?.trim() ? { reason: reason.trim() } : {}) };
  return {
    manifest: {
      ...manifest,
      books: manifest.books.filter((entry) => entry.uid !== uid),
      sagas: manifest.sagas.filter((entry) => entry.uid !== uid),
      removed: [...manifest.removed, record],
    },
    problems: manifest.removed.length >= PROJECT_REMOVED_MAX ? [`the history of the removed already has ${PROJECT_REMOVED_MAX} entries`] : [],
  };
}

export type ProjectProblemCode =
  | "folder_missing"
  | "uid_mismatch"
  | "title_stale"
  | "folder_unlisted"
  | "saga_lists_unknown_book"
  | "canon_reserved";

export interface ProjectProblem {
  code: ProjectProblemCode;
  message: string;
  uid?: string;
  folder?: string;
}

/**
 * What does not agree between the manifest and the tree (in English, with a stable code): a listed folder that is not there, a title cache that is stale,
 * a folder with a book or saga the manifest does not list, a saga that lists a book the project does not have, the reserved `canon/`.
 *
 * `tree` is the set of repository paths; `titles` maps a uid to the title its own file says (a missing uid: not checked); `sagaBooks` maps a saga's uid to
 * the uids of the books its `saga.md` lists.
 */
export function projectProblems(manifest: ProjectManifest, tree: ReadonlySet<string>, titles: ReadonlyMap<string, string> = new Map(), sagaBooks: ReadonlyMap<string, readonly string[]> = new Map()): ProjectProblem[] {
  const problems: ProjectProblem[] = [];
  const entries: Array<[ProjectEntityKind, ProjectItem]> = [...manifest.books.map((item) => ["book", item] as [ProjectEntityKind, ProjectItem]), ...manifest.sagas.map((item) => ["saga", item] as [ProjectEntityKind, ProjectItem])];
  const listed = new Set<string>();
  for (const [kind, item] of entries) {
    const root = projectRootOf(kind, item.folder);
    listed.add(root);
    if (!tree.has(`${root}/book.md`)) problems.push({ code: "folder_missing", message: `${root}/book.md is not there: the ${kind} ${item.uid} has no folder`, uid: item.uid, folder: item.folder });
    const actual = titles.get(item.uid);
    if (actual !== undefined && actual !== item.title) problems.push({ code: "title_stale", message: `the project says «${item.title}» for ${item.uid}, its own file says «${actual}»`, uid: item.uid, folder: item.folder });
  }
  const removedRoots = new Set(manifest.removed.map((entry) => projectRootOf(entry.kind, entry.folder)));
  const found = new Set<string>();
  for (const path of tree) {
    const match = /^(books|sagas)\/([^/]+)\/book\.md$/.exec(path);
    if (match) found.add(`${match[1]}/${match[2]}`);
  }
  for (const root of [...found].sort()) {
    if (!listed.has(root) && !removedRoots.has(root)) problems.push({ code: "folder_unlisted", message: `${root} has a book.md but the project does not list it`, folder: root.split("/")[1] });
  }
  const bookUids = new Set(manifest.books.map((item) => item.uid));
  for (const [sagaUid, uids] of sagaBooks) {
    for (const uid of uids) if (!bookUids.has(uid)) problems.push({ code: "saga_lists_unknown_book", message: `the saga ${sagaUid} lists ${uid}, which the project does not have`, uid });
  }
  for (const path of tree) {
    if (path.startsWith(`${PROJECT_CANON_DIRECTORY}/`)) {
      problems.push({ code: "canon_reserved", message: "canon/ is reserved for the canon shared by several sagas: it is not read" });
      break;
    }
  }
  return problems;
}
