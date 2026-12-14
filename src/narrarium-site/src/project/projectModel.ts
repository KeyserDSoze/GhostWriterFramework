import {
  BIBLE_DECISIONS_FILE,
  BOOK_FILE,
  PROJECT_FILE,
  SAGA_FILE,
  addBookToProject as addBookToManifest,
  addBookToSaga,
  addSagaToProject as addSagaToManifest,
  emptyBibleDecisions,
  joinRoot,
  newProjectManifest,
  newSagaManifest,
  projectRootOf,
  readProjectManifest,
  readSagaManifest,
  sagaManifestChanges,
  serializeBibleDecisions,
  serializeProjectManifest,
  serializeSagaManifest,
  type BookFileChange,
  type BookFileContent,
  type ProjectManifest,
  type RootedChange,
  type SagaManifest,
} from "narrarium-engine";
import type { BookTemplate } from "@/narrarium/bookTemplate";
import { bookFolderFiles, projectReadme, projectToolingFiles, toolingMissingFrom, type ProjectFileSpec } from "@/project/projectFiles";
import { sagaBookFile } from "@/saga/sagaModel";

/**
 * What the site decides about a project, without reading or writing anything: the files of a new project, and the change set of a new book or a new saga in
 * a project that exists. The rules are the engine's (`addBookToProject`, `addSagaToProject`, `addBookToSaga`, `projectCommit`); this module only composes them,
 * so that the page, the Copilot and the tests build the same change set. A planner never throws for a refusal: it returns `problems` (in English) and no change.
 */

/** A book or a saga a plan creates. */
export interface PlannedEntity {
  kind: "book" | "saga";
  uid: string;
  /** `book_001` / `saga_001`. */
  folder: string;
  /** `books/book_001` / `sagas/saga_001`. */
  root: string;
  title: string;
  /** A book that joins a saga: `saga:<uid>`. */
  sagaRef?: string;
  /** The size a book starts from (for its library entry). */
  startPreset?: string;
}

export interface NewProjectInput {
  title: string;
  language: string;
  description?: string;
  author?: string;
  /** A saga the project holds from the start (no volume yet unless `books` are given: each joins it in reading order). */
  saga?: { title: string; description?: string } | null;
  books?: ReadonlyArray<{ title: string; author?: string; startPreset?: string; startFiles?: ReadonlyArray<ProjectFileSpec> }>;
}

export interface NewProjectPlan {
  manifest: ProjectManifest;
  entities: PlannedEntity[];
  /** Every file of the new repository, by repository path, sorted. */
  files: ProjectFileSpec[];
  problems: string[];
}

const byPath = (left: { path: string }, right: { path: string }) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0);

/** The files of a saga's folder of a project, relative to it (`saga.md`, its `book.md` of kind saga, the Bible), as `sagaRepositoryFiles` writes them without the README. */
export function sagaFolderFiles(manifest: SagaManifest): ProjectFileSpec[] {
  return [
    { path: BOOK_FILE, content: sagaBookFile({ title: manifest.title, language: manifest.language, description: manifest.description }) },
    { path: SAGA_FILE, content: serializeSagaManifest(manifest) },
    { path: BIBLE_DECISIONS_FILE, content: serializeBibleDecisions(emptyBibleDecisions()) },
  ];
}

const inFolder = (root: string, files: readonly ProjectFileSpec[]): ProjectFileSpec[] => files.map((file) => ({ path: joinRoot(root, file.path), content: file.content }));

/**
 * The files of a new repository that is a project: `project.md`, `README.md`, the saga's folder when it holds one, and each book in its folder. The tooling
 * (the reader, the workflow, the agents' instructions, the scripts) comes with the first book, from the template (`template` is required when there is a
 * book); a project of a saga and no book has none yet, and the first book added later brings it.
 */
export function planNewProject(template: BookTemplate | null, input: NewProjectInput, now: Date): NewProjectPlan {
  const title = input.title.trim();
  const language = input.language.trim() || "en";
  const books = input.books ?? [];
  const problems: string[] = [];
  let manifest = newProjectManifest({ title, language, description: input.description });
  const entities: PlannedEntity[] = [];
  const files: ProjectFileSpec[] = [];
  if (!title) problems.push("the project has no title");
  if (books.length && !template) problems.push("the template of a book is needed to create a project with a book");

  let sagaManifest: SagaManifest | null = null;
  if (input.saga) {
    const added = addSagaToManifest(manifest, { title: input.saga.title }, now);
    problems.push(...added.problems);
    if (added.item) {
      manifest = added.manifest;
      const root = projectRootOf("saga", added.item.folder);
      sagaManifest = newSagaManifest({ title: added.item.title, language, description: input.saga.description, uid: added.item.uid });
      entities.push({ kind: "saga", uid: added.item.uid, folder: added.item.folder, root, title: added.item.title });
    }
  }
  const planned: Array<{ entity: PlannedEntity; input: NonNullable<NewProjectInput["books"]>[number] }> = [];
  for (const book of books) {
    const added = addBookToManifest(manifest, { title: book.title }, now);
    problems.push(...added.problems);
    if (!added.item) continue;
    manifest = added.manifest;
    const entity: PlannedEntity = { kind: "book", uid: added.item.uid, folder: added.item.folder, root: projectRootOf("book", added.item.folder), title: added.item.title, ...(book.startPreset ? { startPreset: book.startPreset } : {}) };
    if (sagaManifest) {
      const joined = addBookToSaga(sagaManifest, { ref: `book:${entity.uid}`, title: entity.title }, now);
      problems.push(...joined.problems);
      sagaManifest = joined.manifest;
      entity.sagaRef = sagaManifest.id;
    }
    entities.push(entity);
    planned.push({ entity, input: book });
  }
  if (problems.length) return { manifest, entities: [], files: [], problems };

  files.push({ path: PROJECT_FILE, content: serializeProjectManifest(manifest) });
  files.push({ path: "README.md", content: projectReadme(title, entities.filter((entity) => entity.kind === "book").map((entity) => entity.folder)) });
  const sagaEntity = entities.find((entity) => entity.kind === "saga");
  if (sagaEntity && sagaManifest) files.push(...inFolder(sagaEntity.root, sagaFolderFiles(sagaManifest)));
  for (const { entity, input: book } of planned) {
    files.push(...inFolder(entity.root, bookFolderFiles(template, { title: entity.title, author: book.author ?? input.author, language, uid: entity.uid, sagaRef: entity.sagaRef, files: book.startFiles })));
  }
  if (planned.length && template) files.push(...projectToolingFiles(template, title));
  return { manifest, entities, files: files.sort(byPath), problems: [] };
}

// ─── A project that exists ──────────────────────────────────────────────────

/** What the host read of the project's repository: `project.md`, the paths (to allocate a folder that was never used), and the saga a book joins. */
export interface ProjectSnapshot {
  /** `project.md` as read; `null` when the repository has none. */
  projectFile: BookFileContent | null;
  /** Every path of the repository (or at least those under `books/` and `sagas/`, and the root files). */
  paths: readonly string[];
  /** The saga's `saga.md` as read, for a plan that adds a book to a saga (`sagaUid` of the input). */
  saga?: BookFileContent | null;
}

export interface BookInProjectInput {
  title: string;
  language?: string;
  author?: string;
  /** The saga the book joins (`sg-…`, one the project lists); the snapshot carries its `saga.md`. Absent: a book that is in no saga. */
  sagaUid?: string | null;
  /** The size the book starts from: its outline files. */
  startPreset?: string;
  startFiles?: ReadonlyArray<ProjectFileSpec>;
  /** The template: needed only to bring the tooling to a project that has none (`ProjectPlan.toolingMissing`). */
  template?: BookTemplate | null;
}

export interface ProjectPlan {
  /** The change set, to commit at once (`projectCommit`). Empty when `problems` say why. */
  changes: RootedChange[];
  /** The commit message. */
  message: string;
  manifest: ProjectManifest | null;
  /** What the plan creates. */
  entities: PlannedEntity[];
  /** The saga as it is after the plan, when the plan changes it. */
  sagaManifest?: SagaManifest;
  /** The project has no tooling and the plan was made without the template: the first book needs it. */
  toolingMissing: boolean;
  problems: string[];
}

const refused = (problems: string[], manifest: ProjectManifest | null = null, toolingMissing = false): ProjectPlan => ({ changes: [], message: "", manifest, entities: [], toolingMissing, problems });

/** Whether a repository (its paths) has the tooling of a project: the reader and the root package. */
export function projectHasTooling(paths: readonly string[]): boolean {
  return paths.includes("package.json") || paths.some((path) => path.startsWith("reader/"));
}

function directoriesUnder(paths: readonly string[], directory: string): string[] {
  const prefix = `${directory}/`;
  return [...new Set(paths.filter((path) => path.startsWith(prefix)).map((path) => path.slice(prefix.length).split("/")[0]))];
}

function readManifest(snapshot: ProjectSnapshot): { manifest: ProjectManifest } | { problems: string[] } {
  if (!snapshot.projectFile) return { problems: ["this repository has no project.md: it is not a project"] };
  const reading = readProjectManifest(snapshot.projectFile.content);
  if (!reading.manifest) return { problems: reading.problems.length ? reading.problems : ["project.md cannot be read"] };
  return { manifest: reading.manifest };
}

const projectChange = (file: BookFileContent, manifest: ProjectManifest): RootedChange => ({ root: "", change: { path: PROJECT_FILE, content: serializeProjectManifest(manifest), expectedHash: file.hash } });
const newFiles = (root: string, files: readonly ProjectFileSpec[]): RootedChange[] => files.map((file): RootedChange => ({ root, change: { path: file.path, content: file.content, expectedHash: null } }));

/**
 * A new book in a project: its folder (`books/book_00N`, the next one never used), its files, its line in `project.md` and, when it joins a saga, the saga's
 * `saga.md` with the volume and the book's own `saga:` link: ONE change set, so that the project, the saga and the book can never disagree. The first book of
 * a project that has no tooling brings it (the reader, the workflow, the scripts) when the template is given.
 */
export function planBookInProject(snapshot: ProjectSnapshot, input: BookInProjectInput, now: Date): ProjectPlan {
  const read = readManifest(snapshot);
  if ("problems" in read) return refused(read.problems);
  const { manifest } = read;
  const file = snapshot.projectFile as BookFileContent;
  const added = addBookToManifest(manifest, { title: input.title, existingDirectories: directoriesUnder(snapshot.paths, "books") }, now);
  if (!added.item) return refused(added.problems, manifest);
  const item = added.item;
  const root = projectRootOf("book", item.folder);
  const language = input.language?.trim() || manifest.language;

  let sagaChanges: RootedChange[] = [];
  let sagaManifest: SagaManifest | undefined;
  let sagaRef: string | undefined;
  if (input.sagaUid) {
    const sagaItem = manifest.sagas.find((candidate) => candidate.uid === input.sagaUid);
    if (!sagaItem) return refused([`the project does not list the saga ${input.sagaUid}`], manifest);
    if (!snapshot.saga) return refused([`${projectRootOf("saga", sagaItem.folder)} has no ${SAGA_FILE}`], manifest);
    const reading = readSagaManifest(snapshot.saga.content);
    if (reading.problems.length) return refused(reading.problems, manifest);
    const joined = addBookToSaga(reading.value, { ref: `book:${item.uid}`, title: item.title }, now);
    if (joined.problems.length) return refused(joined.problems, manifest);
    sagaManifest = joined.manifest;
    sagaRef = joined.manifest.id;
    sagaChanges = sagaManifestChanges(snapshot.saga, joined.manifest).map((change: BookFileChange): RootedChange => ({ root: projectRootOf("saga", sagaItem.folder), change }));
  }

  const toolingNeeded = !projectHasTooling(snapshot.paths);
  const tooling = toolingNeeded && input.template ? toolingMissingFrom(input.template, manifest.title, snapshot.paths) : [];
  const files = bookFolderFiles(input.template ?? null, { title: item.title, author: input.author, language, uid: item.uid, sagaRef, files: input.startFiles });
  const entity: PlannedEntity = { kind: "book", uid: item.uid, folder: item.folder, root, title: item.title, ...(sagaRef ? { sagaRef } : {}), ...(input.startPreset ? { startPreset: input.startPreset } : {}) };
  return {
    changes: [projectChange(file, added.manifest), ...newFiles(root, files), ...sagaChanges, ...newFiles("", tooling)],
    message: sagaManifest ? `Add the book «${item.title}» to the saga «${sagaManifest.title}»` : `Add the book «${item.title}»`,
    manifest: added.manifest,
    entities: [entity],
    ...(sagaManifest ? { sagaManifest } : {}),
    toolingMissing: toolingNeeded && !input.template,
    problems: [],
  };
}

export interface SagaInProjectInput {
  title: string;
  description?: string;
  language?: string;
}

/** A saga in a project: its folder (`sagas/saga_00N`: `saga.md`, its `book.md` of kind saga, the Bible) and its line in `project.md`, in one change set. */
export function planSagaInProject(snapshot: ProjectSnapshot, input: SagaInProjectInput, now: Date): ProjectPlan {
  const read = readManifest(snapshot);
  if ("problems" in read) return refused(read.problems);
  const { manifest } = read;
  const file = snapshot.projectFile as BookFileContent;
  const added = addSagaToManifest(manifest, { title: input.title, existingDirectories: directoriesUnder(snapshot.paths, "sagas") }, now);
  if (!added.item) return refused(added.problems, manifest);
  const item = added.item;
  const root = projectRootOf("saga", item.folder);
  let sagaManifest: SagaManifest;
  try {
    sagaManifest = newSagaManifest({ title: item.title, language: input.language?.trim() || manifest.language, description: input.description, uid: item.uid });
  } catch (error) {
    return refused([error instanceof Error ? error.message : String(error)], manifest);
  }
  return {
    changes: [projectChange(file, added.manifest), ...newFiles(root, sagaFolderFiles(sagaManifest))],
    message: `Add the saga «${item.title}»`,
    manifest: added.manifest,
    entities: [{ kind: "saga", uid: item.uid, folder: item.folder, root, title: item.title }],
    sagaManifest,
    toolingMissing: false,
    problems: [],
  };
}

/** The change set as repository paths (what a review shows, and what a store commits): `books/book_002/book.md`, `project.md`. */
export function planPaths(plan: Pick<ProjectPlan, "changes">): string[] {
  return plan.changes.map(({ root, change }) => joinRoot(root, change.path));
}
