import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import matter from "./frontmatter.js";
import { BOOK_FILE } from "./constants.js";
import { doctorBook, initializeBookRepo, initializeProjectTooling, seedDefaultPersonas, upgradeBookRepo, upgradeProjectTooling, validateBook, type DoctorIssue } from "./repo.js";
import { renderMarkdown } from "./templates.js";

/**
 * Layout 2: a repository is a project. `project.md` at its root (`schema_version: 2`) lists the books (`books/book_001/…`) and the sagas (`sagas/saga_001/…`);
 * each book folder is what a whole repository was in layout 1, so every function of this package that takes a `rootPath` keeps working on a book folder.
 *
 * The manifest rules here (the shape of `project.md`, the folder names, the checks of the manifest against the tree) are the ones of `narrarium-engine`
 * (`packages/engine/src/project/manifest.ts`, the contract of docs-internal/repo-structure-spec.md §I). The engine depends on this package, so this package cannot
 * import it: the logic is repeated here in the minimum a Node tool needs (read, write, detect, resolve, check), and `project.test.mjs` pins the two to the same file.
 */
export const PROJECT_FILE = "project.md";
export const PROJECT_SCHEMA_VERSION = 2;
export const BOOKS_DIRECTORY = "books";
export const SAGAS_DIRECTORY = "sagas";
export const BOOK_FOLDER_PATTERN = /^book_\d{3,}$/;
export const SAGA_FOLDER_PATTERN = /^saga_\d{3,}$/;
const UID_PATTERN = /^(pj|bk|sg)-[0-9a-z]{6,32}$/;

export type ProjectEntityKind = "book" | "saga";

export interface ProjectItem {
  uid: string;
  folder: string;
  title: string;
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

export interface ProjectManifest {
  id: `project:${string}`;
  uid: string;
  schemaVersion: number;
  title: string;
  language: string;
  books: ProjectItem[];
  sagas: ProjectItem[];
  removed: ProjectRemoved[];
  imported: Array<Record<string, unknown>>;
  description: string;
  extra?: Record<string, unknown>;
}

export type ProjectProblemCode = "folder_missing" | "uid_mismatch" | "title_stale" | "folder_unlisted" | "canon_reserved";

export interface ProjectProblem {
  code: ProjectProblemCode;
  message: string;
  uid?: string;
  folder?: string;
}

/** Why a repository is not a project: its `project.md` cannot be used, or it has none (`legacy_layout`: a book at the root, never migrated to a project; `not_a_project`; `empty`). */
export type UnsupportedLayoutReason = "unreadable" | "newer_schema" | "legacy_layout" | "not_a_project" | "empty";

export type RepositoryLayout =
  | { schema: 2; manifest: ProjectManifest; problems: string[] }
  | { schema: "unsupported"; reason: UnsupportedLayoutReason; problems: string[] };

/** The message every tool shows for a repository that is not a project (English; empty for a project). */
export function layoutRefusal(layout: RepositoryLayout, rootPath = ""): string {
  if (layout.schema === 2) return "";
  const where = rootPath ? `${rootPath}: ` : "";
  switch (layout.reason) {
    case "legacy_layout":
      return `${where}this repository has a book at its root: it was never migrated to a project (a project has a ${PROJECT_FILE} at the root and its books in books/book_001/…).`;
    case "newer_schema":
      return `${where}${PROJECT_FILE} is of a newer schema: update Narrarium. ${layout.problems.join("; ")}`.trim();
    case "unreadable":
      return `${where}${PROJECT_FILE} cannot be read: ${layout.problems.join("; ")}.`;
    case "empty":
      return `${where}this folder is empty: it has no ${PROJECT_FILE}.`;
    default:
      return `${where}this folder is not a Narrarium project: there is no ${PROJECT_FILE}.`;
  }
}

const KNOWN_KEYS = new Set(["type", "id", "uid", "schema_version", "title", "language", "books", "sagas", "removed", "imported"]);

function newUid(prefix: "pj" | "bk" | "sg"): string {
  const hex = randomUUID().replace(/-/g, "");
  const value = BigInt(`0x${hex.slice(0, 16)}`).toString(36).padStart(12, "0").slice(-12);
  return `${prefix}-${value}`;
}

function text(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

function moment(value: unknown): string {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString();
  return typeof value === "string" ? value.trim() : "";
}

function readItems(raw: unknown, kind: ProjectEntityKind, problems: string[]): ProjectItem[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    problems.push(`${kind}s must be a list`);
    return [];
  }
  const items: ProjectItem[] = [];
  raw.forEach((entry, index) => {
    const where = `the entry ${index + 1} of ${kind}s`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return void problems.push(`${where} is not a mapping of fields`);
    const record = entry as Record<string, unknown>;
    const uid = text(record.uid);
    const folder = text(record.folder);
    const prefix = kind === "book" ? "bk" : "sg";
    if (!uid.startsWith(`${prefix}-`) || !UID_PATTERN.test(uid)) return void problems.push(`${where} has the uid «${uid}», which is not a ${kind} uid`);
    if (!(kind === "book" ? BOOK_FOLDER_PATTERN : SAGA_FOLDER_PATTERN).test(folder)) return void problems.push(`${where} has the folder «${folder}», which is not a ${kind} folder (${kind}_001)`);
    items.push({ uid, folder, title: text(record.title), addedAt: moment(record.added_at) });
  });
  return items;
}

/** The project of a `project.md` text. `manifest` is null when the file cannot be used whole (`problems` say why, in English); `newerSchema` when it is of a later schema. */
export function parseProjectManifest(raw: string | null | undefined): { manifest: ProjectManifest | null; problems: string[]; newerSchema: number | null } {
  const input = raw ?? "";
  if (!input.trim()) return { manifest: null, problems: ["the manifest is empty"], newerSchema: null };
  let data: Record<string, unknown>;
  let body: string;
  try {
    if (!/^---\r?\n/.test(input)) return { manifest: null, problems: ["the manifest has no frontmatter"], newerSchema: null };
    const parsed = matter(input);
    data = parsed.data;
    body = String(parsed.content ?? "");
  } catch (error) {
    return { manifest: null, problems: [`the frontmatter cannot be read: ${error instanceof Error ? error.message : String(error)}`], newerSchema: null };
  }
  const problems: string[] = [];
  if (text(data.type) !== "project") problems.push("type must be project");
  const rawVersion = typeof data.schema_version === "number" ? data.schema_version : Number(text(data.schema_version));
  const version = Number.isSafeInteger(rawVersion) && rawVersion >= 1 ? rawVersion : null;
  let newerSchema: number | null = null;
  if (version === null) problems.push("schema_version must be a whole number from 1");
  else if (version > PROJECT_SCHEMA_VERSION) {
    newerSchema = version;
    problems.push(`the manifest was written by a newer version of Narrarium (schema ${version}): update Narrarium before changing it`);
  } else if (version !== PROJECT_SCHEMA_VERSION) problems.push(`schema_version must be ${PROJECT_SCHEMA_VERSION}, not ${version}`);
  let uid = text(data.uid);
  if (!uid && text(data.id).startsWith("project:")) uid = text(data.id).slice("project:".length);
  if (!uid.startsWith("pj-") || !UID_PATTERN.test(uid)) problems.push(`the uid of the project must be a project uid (pj-…), not «${uid}»`);
  const books = readItems(data.books, "book", problems);
  const sagas = readItems(data.sagas, "saga", problems);
  const removed: ProjectRemoved[] = [];
  for (const entry of Array.isArray(data.removed) ? data.removed : []) {
    const record = (entry ?? {}) as Record<string, unknown>;
    const kind = text(record.kind);
    if ((kind !== "book" && kind !== "saga") || !text(record.uid) || !text(record.folder)) {
      problems.push("an entry of removed is not a removed book or saga (kind, uid and folder)");
      continue;
    }
    removed.push({ kind, uid: text(record.uid), folder: text(record.folder), title: text(record.title), removedAt: moment(record.removed_at), ...(text(record.reason) ? { reason: text(record.reason) } : {}) });
  }
  const imported = Array.isArray(data.imported) ? data.imported.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object" && !Array.isArray(entry)) : [];
  const extra = Object.fromEntries(Object.entries(data).filter(([key]) => !KNOWN_KEYS.has(key)));
  if (problems.length) return { manifest: null, problems, newerSchema };
  return {
    manifest: {
      id: `project:${uid}`,
      uid,
      schemaVersion: version ?? PROJECT_SCHEMA_VERSION,
      title: text(data.title),
      language: text(data.language) || "en",
      books,
      sagas,
      removed,
      imported,
      description: body.trim(),
      ...(Object.keys(extra).length ? { extra } : {}),
    },
    problems,
    newerSchema,
  };
}

/** A new project with no book yet. */
export function newProjectManifest(input: { title: string; language?: string; description?: string; uid?: string }): ProjectManifest {
  const uid = input.uid ?? newUid("pj");
  return { id: `project:${uid}`, uid, schemaVersion: PROJECT_SCHEMA_VERSION, title: input.title.trim(), language: (input.language ?? "en").trim() || "en", books: [], sagas: [], removed: [], imported: [], description: (input.description ?? "").trim() };
}

function itemMapping(item: ProjectItem): Record<string, unknown> {
  return { uid: item.uid, folder: item.folder, title: item.title, ...(item.addedAt ? { added_at: item.addedAt } : {}) };
}

/** The text of `project.md` for a manifest. A manifest of another schema than this one is refused. */
export function serializeProjectManifest(manifest: ProjectManifest): string {
  if (manifest.schemaVersion !== PROJECT_SCHEMA_VERSION) throw new Error(`Cannot write a project manifest of schema ${manifest.schemaVersion}: this version writes schema ${PROJECT_SCHEMA_VERSION}.`);
  if (!manifest.title.trim()) throw new Error("The project has no title.");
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
    ...(manifest.imported.length ? { imported: manifest.imported } : {}),
    ...Object.fromEntries(Object.entries(manifest.extra ?? {}).filter(([key]) => !KNOWN_KEYS.has(key))),
  };
  return renderMarkdown(frontmatter, manifest.description);
}

/** The next folder of a kind: one more than the highest number listed, removed or present on disk, three digits at least. A folder is never reused. */
export function allocateProjectFolder(manifest: Pick<ProjectManifest, "books" | "sagas" | "removed">, kind: ProjectEntityKind, existingDirectories: readonly string[] = []): string {
  const pattern = kind === "book" ? BOOK_FOLDER_PATTERN : SAGA_FOLDER_PATTERN;
  const numbers = [0];
  const take = (folder: string) => {
    if (pattern.test(folder)) numbers.push(Number(folder.slice(kind.length + 1)));
  };
  for (const item of kind === "book" ? manifest.books : manifest.sagas) take(item.folder);
  for (const entry of manifest.removed) if (entry.kind === kind) take(entry.folder);
  for (const directory of existingDirectories) take(directory);
  return `${kind}_${String(Math.max(...numbers) + 1).padStart(3, "0")}`;
}

async function readIfPresent(filePath: string): Promise<string | null> {
  return readFile(filePath, "utf8").catch(() => null);
}

/** What a repository root is: a project (`project.md`), or unsupported. A `book.md` at the root without a `project.md` is the `legacy_layout`: it is not read as a book. */
export async function detectLayout(rootPath: string): Promise<RepositoryLayout> {
  const root = path.resolve(rootPath);
  const rawProject = await readIfPresent(path.join(root, PROJECT_FILE));
  if (rawProject !== null) {
    const { manifest, problems, newerSchema } = parseProjectManifest(rawProject);
    if (manifest) return { schema: 2, manifest, problems: [] };
    return { schema: "unsupported", reason: newerSchema !== null ? "newer_schema" : "unreadable", problems };
  }
  if ((await readIfPresent(path.join(root, BOOK_FILE))) !== null || (await readIfPresent(path.join(root, "saga.md"))) !== null) return { schema: "unsupported", reason: "legacy_layout", problems: [] };
  const entries = await readdir(root).catch(() => [] as string[]);
  return { schema: "unsupported", reason: entries.filter((entry) => entry !== ".git").length === 0 ? "empty" : "not_a_project", problems: [] };
}

export interface ResolvedBookRoot {
  /** The folder to give as `rootPath` to every other function: the book folder of a project. */
  rootPath: string;
  /** `books/book_001`. */
  root: string;
  folder: string;
  uid: string;
  title: string;
}

export class BookFolderError extends Error {
  readonly code: "no_books" | "ambiguous" | "not_found" | "not_a_project" | "legacy_layout" | "unsupported";
  readonly books: ProjectItem[];
  constructor(code: BookFolderError["code"], message: string, books: ProjectItem[] = []) {
    super(message);
    this.name = "BookFolderError";
    this.code = code;
    this.books = books;
  }
}

function describeBooks(books: readonly ProjectItem[]): string {
  return books.map((book) => `${book.folder} (${book.uid}, «${book.title}»)`).join("; ");
}

/**
 * The folder of a book, from a project root and the book wanted (a folder `book_001`, `books/book_001`, or a uid `bk-…`). A project with one book needs no choice; with several it is
 * an error that lists them. A repository that is not a project is refused (a book at its root: `legacy_layout`).
 */
export async function resolveBookRoot(rootPath: string, selection: { book?: string } = {}): Promise<ResolvedBookRoot> {
  const repository = path.resolve(rootPath);
  const layout = await detectLayout(repository);
  const wanted = selection.book?.trim() || undefined;
  if (layout.schema === "unsupported") {
    throw new BookFolderError(layout.reason === "legacy_layout" ? "legacy_layout" : layout.reason === "not_a_project" || layout.reason === "empty" ? "not_a_project" : "unsupported", layoutRefusal(layout, repository));
  }
  const books = layout.manifest.books;
  if (books.length === 0) throw new BookFolderError("no_books", `The project «${layout.manifest.title}» has no books yet.`);
  let item: ProjectItem | undefined;
  if (wanted) {
    const folder = wanted.replace(/^\/+|\/+$/g, "").replace(/^books\//, "");
    item = books.find((book) => book.uid === wanted || book.folder === folder);
    if (!item) throw new BookFolderError("not_found", `The project has no book «${wanted}». Its books: ${describeBooks(books)}.`, books);
  } else if (books.length === 1) {
    item = books[0];
  } else {
    throw new BookFolderError("ambiguous", `The project «${layout.manifest.title}» has ${books.length} books: choose one with bookFolder. Its books: ${describeBooks(books)}.`, books);
  }
  const root = `${BOOKS_DIRECTORY}/${item.folder}`;
  return { rootPath: path.join(repository, BOOKS_DIRECTORY, item.folder), root, folder: item.folder, uid: item.uid, title: item.title };
}

/** The books a project lists, with the folder to use as `rootPath`; `[]` for a repository that is not a project. */
export async function listProjectBooks(rootPath: string): Promise<Array<ProjectItem & { rootPath: string }>> {
  const repository = path.resolve(rootPath);
  const layout = await detectLayout(repository);
  if (layout.schema !== 2) return [];
  return layout.manifest.books.map((item) => ({ ...item, rootPath: path.join(repository, BOOKS_DIRECTORY, item.folder) }));
}

async function directoriesOf(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
}

async function entityTitleAndUid(folderPath: string): Promise<{ title?: string; uid?: string } | null> {
  const raw = await readIfPresent(path.join(folderPath, BOOK_FILE));
  if (raw === null) return null;
  try {
    const data = matter(raw).data;
    return { title: text(data.title) || undefined, uid: text(data.uid) || undefined };
  } catch {
    return {};
  }
}

/** What does not agree between `project.md` and the tree (stable codes, English messages): a listed folder without its `book.md`, a stale title cache, a uid that differs, a folder the project does not list, the reserved `canon/`. */
export async function projectTreeProblems(rootPath: string, manifest: ProjectManifest): Promise<ProjectProblem[]> {
  const root = path.resolve(rootPath);
  const problems: ProjectProblem[] = [];
  const listed = new Set<string>();
  const entries: Array<[ProjectEntityKind, ProjectItem]> = [...manifest.books.map((item) => ["book", item] as [ProjectEntityKind, ProjectItem]), ...manifest.sagas.map((item) => ["saga", item] as [ProjectEntityKind, ProjectItem])];
  for (const [kind, item] of entries) {
    const directory = kind === "book" ? BOOKS_DIRECTORY : SAGAS_DIRECTORY;
    const prefix = `${directory}/${item.folder}`;
    listed.add(prefix);
    const found = await entityTitleAndUid(path.join(root, directory, item.folder));
    if (!found) {
      problems.push({ code: "folder_missing", message: `${prefix}/${BOOK_FILE} is not there: the ${kind} ${item.uid} has no folder`, uid: item.uid, folder: item.folder });
      continue;
    }
    if (found.uid && found.uid !== item.uid) problems.push({ code: "uid_mismatch", message: `the project says ${item.uid} for ${prefix}, its ${BOOK_FILE} says ${found.uid}`, uid: item.uid, folder: item.folder });
    if (found.title !== undefined && found.title !== item.title) problems.push({ code: "title_stale", message: `the project says «${item.title}» for ${item.uid}, its ${BOOK_FILE} says «${found.title}»`, uid: item.uid, folder: item.folder });
  }
  const removed = new Set(manifest.removed.map((entry) => `${entry.kind === "book" ? BOOKS_DIRECTORY : SAGAS_DIRECTORY}/${entry.folder}`));
  for (const directory of [BOOKS_DIRECTORY, SAGAS_DIRECTORY]) {
    for (const name of (await directoriesOf(path.join(root, directory))).sort()) {
      const prefix = `${directory}/${name}`;
      if (listed.has(prefix) || removed.has(prefix)) continue;
      if ((await readIfPresent(path.join(root, directory, name, BOOK_FILE))) !== null) problems.push({ code: "folder_unlisted", message: `${prefix} has a ${BOOK_FILE} but the project does not list it`, folder: name });
    }
  }
  if ((await directoriesOf(root)).includes("canon")) problems.push({ code: "canon_reserved", message: "canon/ is reserved for the canon shared by several sagas: it is not read" });
  return problems;
}

export interface ProjectValidation {
  valid: boolean;
  checked: number;
  errors: Array<{ path: string; message: string }>;
  books: Array<{ folder: string; uid: string; valid: boolean; checked: number; errors: Array<{ path: string; message: string }> }>;
}

/**
 * Validates a project: `project.md` against the tree (`projectTreeProblems`), and `validateBook` of each book it lists, with the paths of its errors from the project
 * root (`books/book_001/chapters/…`). The sagas' folders are checked for existence only. `validateBook` itself is unchanged and takes the book folder.
 */
export async function validateProject(rootPath: string): Promise<ProjectValidation> {
  const root = path.resolve(rootPath);
  const layout = await detectLayout(root);
  if (layout.schema !== 2) {
    const message = layoutRefusal(layout, root);
    return { valid: false, checked: 0, errors: [{ path: PROJECT_FILE, message }], books: [] };
  }
  const errors: Array<{ path: string; message: string }> = [];
  for (const problem of (await projectTreeProblems(root, layout.manifest)).filter((entry) => entry.code !== "title_stale" && entry.code !== "canon_reserved")) {
    errors.push({ path: PROJECT_FILE, message: problem.message });
  }
  const books: ProjectValidation["books"] = [];
  let checked = 1;
  for (const item of layout.manifest.books) {
    const folderPath = path.join(root, BOOKS_DIRECTORY, item.folder);
    if ((await readIfPresent(path.join(folderPath, BOOK_FILE))) === null) continue;
    const result = await validateBook(folderPath);
    checked += result.checked;
    const prefixed = result.errors.map((error) => ({ path: `${BOOKS_DIRECTORY}/${item.folder}/${error.path}`, message: error.message }));
    errors.push(...prefixed);
    books.push({ folder: item.folder, uid: item.uid, valid: result.valid, checked: result.checked, errors: prefixed });
  }
  return { valid: errors.length === 0, checked, errors, books };
}

export interface ProjectDoctorReport {
  ok: boolean;
  checked: number;
  errors: number;
  warnings: number;
  issues: DoctorIssue[];
}

/** `doctorBook` of each book of a project plus the checks of `project.md` against the tree (a stale title cache or the reserved `canon/` is a warning, the rest errors). */
export async function doctorProject(rootPath: string): Promise<ProjectDoctorReport> {
  const root = path.resolve(rootPath);
  const layout = await detectLayout(root);
  const issues: DoctorIssue[] = [];
  let checked = 0;
  if (layout.schema !== 2) {
    issues.push({ severity: "error", code: "project_unreadable", path: PROJECT_FILE, message: layoutRefusal(layout, root) });
  } else {
    for (const problem of await projectTreeProblems(root, layout.manifest)) {
      issues.push({ severity: problem.code === "title_stale" || problem.code === "canon_reserved" ? "warning" : "error", code: `project_${problem.code}`, path: PROJECT_FILE, message: problem.message });
    }
    for (const item of layout.manifest.books) {
      const folderPath = path.join(root, BOOKS_DIRECTORY, item.folder);
      if ((await readIfPresent(path.join(folderPath, BOOK_FILE))) === null) continue;
      const report = await doctorBook(folderPath);
      checked += report.checked;
      for (const issue of report.issues) issues.push({ ...issue, path: `${BOOKS_DIRECTORY}/${item.folder}/${issue.path}` });
    }
  }
  const errors = issues.filter((issue) => issue.severity === "error").length;
  return { ok: errors === 0, checked, errors, warnings: issues.length - errors, issues };
}

export interface InitializeProjectOptions {
  /** The title of the project and of its first book. */
  title: string;
  author?: string;
  language?: string;
  createSkills?: boolean;
  /** The title of the first book; the project's title by default. */
  bookTitle?: string;
  description?: string;
}

/**
 * A new project repository: the tooling at the root, `project.md`, and the first book in `books/book_001/`. Files that exist are kept; a root that already has a
 * `project.md` gets the book folder missing from it, never a second project.
 */
export async function initializeProjectRepo(
  rootPath: string,
  options: InitializeProjectOptions,
): Promise<{ rootPath: string; bookRootPath: string; folder: string; created: string[] }> {
  const root = path.resolve(rootPath);
  const created: string[] = [];
  if ((await readIfPresent(path.join(root, PROJECT_FILE))) === null && (await readIfPresent(path.join(root, BOOK_FILE))) !== null) {
    throw new Error(`${root} has a book at its root: it was never migrated to a project, and a project would be written next to it. Create the project in an empty folder.`);
  }
  const tooling = await initializeProjectTooling(root, { createSkills: options.createSkills });
  created.push(...tooling.created);

  const projectPath = path.join(root, PROJECT_FILE);
  const existing = await readIfPresent(projectPath);
  let manifest: ProjectManifest;
  if (existing === null) manifest = newProjectManifest({ title: options.title, language: options.language, description: options.description });
  else {
    const parsed = parseProjectManifest(existing);
    if (!parsed.manifest) throw new Error(`${PROJECT_FILE} in ${root} cannot be used: ${parsed.problems.join("; ")}.`);
    manifest = parsed.manifest;
  }

  let item = manifest.books[0];
  if (!item) {
    const bookTitle = (options.bookTitle ?? options.title).trim();
    item = { uid: newUid("bk"), folder: allocateProjectFolder(manifest, "book", await directoriesOf(path.join(root, BOOKS_DIRECTORY))), title: bookTitle, addedAt: new Date().toISOString() };
    manifest = { ...manifest, books: [item] };
  }
  const bookRootPath = path.join(root, BOOKS_DIRECTORY, item.folder);
  const book = await initializeBookRepo(bookRootPath, { title: item.title, author: options.author, language: options.language ?? manifest.language, createSkills: options.createSkills, uid: item.uid });
  created.push(...book.created.map((file) => `${BOOKS_DIRECTORY}/${item!.folder}/${file}`));

  if (existing === null) {
    await mkdir(root, { recursive: true });
    await writeFile(projectPath, serializeProjectManifest(manifest), "utf8");
    created.push(PROJECT_FILE);
  }
  return { rootPath: root, bookRootPath, folder: item.folder, created };
}

/**
 * Adds a book to a project: the next free folder, the book scaffold inside it, and the line in `project.md`. The seeded personas are the caller's choice
 * (`seedDefaultPersonas(bookRootPath)`).
 */
export async function addBookToProjectRepo(
  rootPath: string,
  options: { title: string; author?: string; language?: string; createSkills?: boolean },
): Promise<{ rootPath: string; bookRootPath: string; folder: string; uid: string; created: string[] }> {
  const root = path.resolve(rootPath);
  const raw = await readIfPresent(path.join(root, PROJECT_FILE));
  if (raw === null) throw new Error(`${root} is not a project: there is no ${PROJECT_FILE}.`);
  const parsed = parseProjectManifest(raw);
  if (!parsed.manifest) throw new Error(`${PROJECT_FILE} in ${root} cannot be used: ${parsed.problems.join("; ")}.`);
  const title = options.title.trim();
  if (!title) throw new Error("The book needs a title.");
  const folder = allocateProjectFolder(parsed.manifest, "book", await directoriesOf(path.join(root, BOOKS_DIRECTORY)));
  const item: ProjectItem = { uid: newUid("bk"), folder, title, addedAt: new Date().toISOString() };
  const bookRootPath = path.join(root, BOOKS_DIRECTORY, folder);
  const book = await initializeBookRepo(bookRootPath, { title, author: options.author, language: options.language ?? parsed.manifest.language, createSkills: options.createSkills, uid: item.uid });
  await seedDefaultPersonas(bookRootPath, options.language ?? parsed.manifest.language);
  await writeFile(path.join(root, PROJECT_FILE), serializeProjectManifest({ ...parsed.manifest, books: [...parsed.manifest.books, item] }), "utf8");
  return { rootPath: root, bookRootPath, folder, uid: item.uid, created: [...book.created.map((file) => `${BOOKS_DIRECTORY}/${folder}/${file}`), PROJECT_FILE] };
}

/** `upgradeBookRepo` for a project: the tooling at the root once, then each listed book's own scaffold (never the tooling inside a book folder). */
export async function upgradeProjectRepo(
  rootPath: string,
  options?: { createSkills?: boolean },
): Promise<{ rootPath: string; created: string[]; updated: string[]; migrated: string[]; skipped: string[] }> {
  const root = path.resolve(rootPath);
  const layout = await detectLayout(root);
  if (layout.schema !== 2) throw new Error(`${root} is not a project: there is no usable ${PROJECT_FILE}.`);
  const created: string[] = [];
  const updated: string[] = [];
  const migrated: string[] = [];
  const tooling = await upgradeProjectTooling(root, { createSkills: options?.createSkills });
  created.push(...tooling.created);
  updated.push(...tooling.updated);
  const skipped = [...tooling.skipped];
  for (const item of layout.manifest.books) {
    const folderPath = path.join(root, BOOKS_DIRECTORY, item.folder);
    if ((await readIfPresent(path.join(folderPath, BOOK_FILE))) === null) continue;
    const result = await upgradeBookRepo(folderPath, { createSkills: options?.createSkills });
    const prefix = `${BOOKS_DIRECTORY}/${item.folder}/`;
    created.push(...result.created.map((file) => prefix + file));
    updated.push(...result.updated.map((file) => prefix + file));
    migrated.push(...result.migrated.map((file) => prefix + file));
  }
  return { rootPath: root, created, updated, migrated, skipped };
}
