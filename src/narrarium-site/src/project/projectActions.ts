import {
  BookConflictError,
  PROJECT_FILE,
  SAGA_FILE,
  projectCommit,
  projectRootOf,
  readProjectManifest,
  readSagaManifest,
  sagaBookUid,
  type BookStore,
  type ProjectManifest,
} from "narrarium-engine";
import type { BookEntry } from "@/types/settings";
import { entriesOfProject, projectKeyOf, projectOwnerEntry } from "@/project/projectCatalog";

export { sameProject } from "@/project/projectCatalog";
import type { ProjectFileSpec } from "@/project/projectFiles";
import { reconcileLibrary, type LibraryReconciliation } from "@/project/projectLibrary";
import {
  planBookInProject,
  planNewProject,
  planPaths,
  planSagaInProject,
  type BookInProjectInput,
  type NewProjectInput,
  type PlannedEntity,
  type ProjectPlan,
  type ProjectSnapshot,
  type SagaInProjectInput,
} from "@/project/projectModel";
import type { ProjectPorts } from "@/project/projectPorts";

export { browserProjectPorts, type ProjectPorts } from "@/project/projectPorts";
export { planBookInProject, planNewProject, planPaths, planSagaInProject, type ProjectPlan, type PlannedEntity } from "@/project/projectModel";

/**
 * What the site does to a project, outside any component: the page (add a book, new saga, the project page) and the Copilot call these same functions, so a
 * project is created and grown the same way from both. Every write is ONE commit of the engine (`projectCommit`) that expects the files as they were read: a
 * file that changed meanwhile is never overwritten (`conflict`). Nothing here deletes a book or a file.
 */

/** Why an operation wrote nothing. */
export type ProjectRefusal = "working-copy-missing" | "not-a-project" | "plan" | "no-title";

/**
 * What an operation did. `done`: committed in the working copy (published by the normal sync) and, when `warning` is set, the library could not be saved
 * (`reconcileLibrary` adds the entries at the next opening of the project). `conflict`: a file changed after it was read; nothing was written.
 */
export type ProjectOutcome =
  | { status: "done"; entries: BookEntry[]; entities: PlannedEntity[]; paths: string[]; warning?: string }
  | { status: "refused"; reason: ProjectRefusal; detail?: string }
  | { status: "conflict" }
  | { status: "failed"; detail: string };

/** A project's plan that cannot be made (`problems` in English). */
export class ProjectPlanError extends Error {
  constructor(readonly problems: string[]) {
    super(`The project cannot be planned: ${problems.join("; ")}.`);
    this.name = "ProjectPlanError";
  }
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

// ─── The entries of the library ─────────────────────────────────────────────

/** What a new entry takes from its project: where the repository is and with which credential. */
export type ProjectEntryBase = Pick<BookEntry, "owner" | "repo" | "tokenIndex"> &
  Partial<Pick<BookEntry, "storageMode" | "localRepositoryId" | "bookToken" | "bookTokenLabel" | "useGitHubConnection" | "activeBranch" | "localBranchName">>;

const BASE_FIELDS = ["storageMode", "localRepositoryId", "owner", "repo", "tokenIndex", "bookToken", "bookTokenLabel", "useGitHubConnection", "activeBranch", "localBranchName"] as const;

/** The fields of an entry that say where its project's repository is (a copy of the project's owner entry, or what a page chose for a new repository). */
export function entryBaseOf(entry: BookEntry): ProjectEntryBase {
  const base: Record<string, unknown> = {};
  for (const field of BASE_FIELDS) if (entry[field] !== undefined) base[field] = entry[field];
  return base as unknown as ProjectEntryBase;
}

/**
 * The library entries of the entities a plan creates: one entry each, all sharing the repository (`base`) and its working copy (`projectId` = the owner entry's
 * id: `ownerId` when the project exists, else the first new entry). A book in a saga is cached with its saga's entry (`sagaId`).
 */
export function entriesForPlan(
  entities: readonly PlannedEntity[],
  base: ProjectEntryBase,
  options: { projectTitle: string; newId: () => string; now: Date; ownerId?: string; sagaEntryIds?: Readonly<Record<string, string>> },
): BookEntry[] {
  const ids = entities.map(() => options.newId());
  const ownerId = options.ownerId ?? ids[0];
  const sagaEntryOf = new Map<string, string>(Object.entries(options.sagaEntryIds ?? {}));
  entities.forEach((entity, index) => { if (entity.kind === "saga") sagaEntryOf.set(`saga:${entity.uid}`, ids[index]); });
  return entities.map((entity, index): BookEntry => {
    const sagaId = entity.sagaRef ? sagaEntryOf.get(entity.sagaRef) : undefined;
    return {
      ...base,
      id: ids[index],
      name: entity.title,
      ...(entity.kind === "saga" ? { kind: "saga" as const } : {}),
      root: entity.root,
      projectId: ownerId,
      bookUid: entity.uid,
      projectTitle: options.projectTitle,
      ...(sagaId ? { sagaId } : {}),
      ...(entity.startPreset ? { startPreset: entity.startPreset as BookEntry["startPreset"] } : {}),
      addedAt: options.now.toISOString(),
    } as BookEntry;
  });
}

// ─── Opening a project ──────────────────────────────────────────────────────

/** The working copy of the project is not on this device: it is opened (or downloaded) like a book's. */
export class ProjectWorkingCopyMissingError extends Error {
  constructor(readonly projectId: string) {
    super("The project's working copy is not on this device.");
    this.name = "ProjectWorkingCopyMissingError";
  }
}

/** A project as read from its working copy: what a write of it expects. Read it again after a write. */
export interface OpenProject {
  projectId: string;
  /** The entry that carries the repository (the library's entry the working copy is recorded under). */
  owner: BookEntry;
  /** The library's entries of the project. */
  entries: BookEntry[];
  store: BookStore;
  snapshot: ProjectSnapshot;
  /** `null` when `project.md` is missing or cannot be used (`problems`). */
  manifest: ProjectManifest | null;
  problems: string[];
}

/** `project.md`, the paths of the repository and (for a saga) its `saga.md`, as the working copy has them. */
export async function readProjectSnapshot(store: BookStore, sagaFolder?: string): Promise<ProjectSnapshot> {
  const [projectFile, listed] = await Promise.all([store.read(PROJECT_FILE), store.list()]);
  const saga = sagaFolder ? await store.read(`sagas/${sagaFolder}/${SAGA_FILE}`) : undefined;
  return { projectFile, paths: listed.map((entry) => entry.path), ...(saga !== undefined ? { saga } : {}) };
}

/** Opens the project an entry belongs to. Throws `ProjectWorkingCopyMissingError` when this device has no working copy of it. */
export async function openProject(ports: ProjectPorts, entry: BookEntry): Promise<OpenProject> {
  const projectId = projectKeyOf(entry);
  const store = await ports.openProjectStore(entry);
  if (!store) throw new ProjectWorkingCopyMissingError(projectId);
  const entries = entriesOfProject(ports.books(), projectId);
  const owner = projectOwnerEntry(entries, projectId) ?? entry;
  const snapshot = await readProjectSnapshot(store);
  const reading = snapshot.projectFile ? readProjectManifest(snapshot.projectFile.content) : { manifest: null, problems: ["this repository has no project.md"] };
  return { projectId, owner, entries, store, snapshot, manifest: reading.manifest, problems: reading.problems };
}

// ─── A new project ──────────────────────────────────────────────────────────

export interface CreateProjectInput extends NewProjectInput {
  /** Where the project lives. The Copilot creates only on this device; a repository on GitHub is made by the page that adds a book. */
  storage: "local-only";
}

export interface CreatedProject {
  projectId: string;
  /** The library's entries of the new project: the saga first, then the books. */
  entries: BookEntry[];
  entities: PlannedEntity[];
  /** The files written, by repository path. */
  created: string[];
  /** The project exists on this device but the library could not be saved: its entries are in the library as it is now and are saved with the next save. */
  warning?: string;
}

/**
 * A new project on this device: its repository (`project.md`, `README.md`, the saga's folder when it has one, each book in its folder, and the tooling with the
 * first book) and its entries in the library. A saga and no book is a project that holds a saga; a book and no saga is the project of a single book. A title is
 * required (`ProjectPlanError` otherwise, nothing written).
 */
export async function createProject(ports: ProjectPorts, input: CreateProjectInput): Promise<CreatedProject> {
  const books = input.books ?? [];
  const template = books.length ? await ports.loadTemplate() : null;
  const now = ports.now();
  const plan = planNewProject(template, input, now);
  if (plan.problems.length) throw new ProjectPlanError(plan.problems);
  const localRepositoryId = ports.newId();
  const base: ProjectEntryBase = { storageMode: "local-only", localRepositoryId, owner: "", repo: "", tokenIndex: null, activeBranch: `local:${localRepositoryId}` };
  const entries = entriesForPlan(plan.entities, base, { projectTitle: plan.manifest.title, newId: ports.newId, now });
  await ports.createLocalRepository(entries[0], plan.files);
  const done = { projectId: entries[0].projectId as string, entries, entities: plan.entities, created: plan.files.map((file) => file.path) };
  // The repository is made: a library that cannot be saved is said, not thrown, so that the project is not made a second time by a retry.
  try {
    await ports.addBooks(entries);
  } catch (error) {
    return { ...done, warning: reasonOf(error) };
  }
  return done;
}

// ─── A project that exists ──────────────────────────────────────────────────

async function commitPlan(ports: ProjectPorts, project: OpenProject, plan: ProjectPlan): Promise<ProjectOutcome> {
  if (plan.problems.length || !plan.manifest) return { status: "refused", reason: "plan", detail: plan.problems.join("; ") };
  try {
    await projectCommit(project.store, plan.changes, plan.message);
  } catch (error) {
    return error instanceof BookConflictError ? { status: "conflict" } : { status: "failed", detail: reasonOf(error) };
  }
  const sagaEntryIds: Record<string, string> = {};
  for (const entry of project.entries) if (entry.kind === "saga" && entry.bookUid) sagaEntryIds[`saga:${entry.bookUid}`] = entry.id;
  const entries = entriesForPlan(plan.entities, entryBaseOf(project.owner), { projectTitle: plan.manifest.title, newId: ports.newId, now: ports.now(), ownerId: project.projectId, sagaEntryIds });
  const done = { status: "done" as const, entries, entities: plan.entities, paths: planPaths(plan) };
  try {
    await ports.addBooks(entries);
  } catch (error) {
    return { ...done, warning: reasonOf(error) };
  }
  return done;
}

async function openForWrite(ports: ProjectPorts, entry: BookEntry): Promise<OpenProject | ProjectOutcome> {
  try {
    const project = await openProject(ports, entry);
    if (!project.manifest) return { status: "refused", reason: "not-a-project", detail: project.problems.join("; ") };
    return project;
  } catch (error) {
    if (error instanceof ProjectWorkingCopyMissingError) return { status: "refused", reason: "working-copy-missing" };
    return { status: "failed", detail: reasonOf(error) };
  }
}

const isOutcome = (value: OpenProject | ProjectOutcome): value is ProjectOutcome => "status" in value;

export interface AddBookInput extends Omit<BookInProjectInput, "template"> {}

/**
 * A new book in the project the entry belongs to (the same working copy that is already on the device), as one commit: its folder and files, its line in
 * `project.md` and, when it joins a saga (`sagaUid`), the saga's volume and the book's link. The first book of a project that holds only a saga brings the
 * tooling too (the template is loaded for both). The commit is published by the normal sync; nothing is created on GitHub.
 */
export async function addBookToProject(ports: ProjectPorts, entry: BookEntry, input: AddBookInput): Promise<ProjectOutcome> {
  if (!input.title.trim()) return { status: "refused", reason: "no-title" };
  const project = await openForWrite(ports, entry);
  if (isOutcome(project)) return project;
  const sagaItem = input.sagaUid ? project.manifest?.sagas.find((item) => item.uid === input.sagaUid) : undefined;
  const snapshot = sagaItem ? await readProjectSnapshot(project.store, sagaItem.folder) : project.snapshot;
  // The template carries the files of a book the site does not write itself (the book's `manuscript.yaml`), and the tooling a project without any needs.
  const template = await ports.loadTemplate();
  return commitPlan(ports, project, planBookInProject(snapshot, { ...input, template }, ports.now()));
}

/** A new saga in the project the entry belongs to: its folder (`saga.md`, its `book.md`, the Bible) and its line in `project.md`, in one commit. */
export async function addSagaToProject(ports: ProjectPorts, entry: BookEntry, input: SagaInProjectInput): Promise<ProjectOutcome> {
  if (!input.title.trim()) return { status: "refused", reason: "no-title" };
  const project = await openForWrite(ports, entry);
  if (isOutcome(project)) return project;
  return commitPlan(ports, project, planSagaInProject(project.snapshot, input, ports.now()));
}

// ─── The library follows the repository ─────────────────────────────────────

export interface LibraryHealing extends LibraryReconciliation {
  /** What was written to the library: entries added, entries corrected. */
  added: BookEntry[];
  corrected: number;
}

/**
 * Heals the library from `project.md` (the truth): a book or a saga the project lists and the library lacks gets an entry (made on a device that has the
 * repository, or by another one), an entry whose folder was renamed or whose uid or title cache is missing is corrected. Entries the project does not list
 * are reported (`orphans`) and never removed. Writes nothing when there is nothing to heal. `addMissing: false` only corrects the cache and lists what is missing
 * (`missing`), for a page that asks the author before it adds entries.
 */
export async function healLibrary(ports: ProjectPorts, entry: BookEntry, options: { addMissing?: boolean } = {}): Promise<LibraryHealing> {
  const project = await openProject(ports, entry);
  if (!project.manifest) return { missing: [], fixes: [], orphans: [], added: [], corrected: 0 };
  const reconciliation = reconcileLibrary(project.manifest, project.entries);
  const sagaEntryIds: Record<string, string> = {};
  for (const item of project.entries) if (item.kind === "saga" && item.bookUid) sagaEntryIds[`saga:${item.bookUid}`] = item.id;
  // A book the library lacks is cached with its saga (`sagaId`) as the saga's `saga.md` lists it, as a book added here is.
  const sagaOfBook = new Map<string, string>();
  if (options.addMissing !== false && reconciliation.missing.some((missing) => missing.kind === "book")) {
    for (const sagaItem of project.manifest.sagas) {
      const file = await project.store.read(`${projectRootOf("saga", sagaItem.folder)}/${SAGA_FILE}`).catch(() => null);
      if (!file) continue;
      for (const volume of readSagaManifest(file.content).value.books) sagaOfBook.set(sagaBookUid(volume.ref) ?? volume.ref, `saga:${sagaItem.uid}`);
    }
  }
  const entities: PlannedEntity[] = reconciliation.missing.map((missing) => ({ kind: missing.kind, uid: missing.item.uid, folder: missing.item.folder, root: missing.root, title: missing.item.title, ...(missing.kind === "book" && sagaOfBook.has(missing.item.uid) ? { sagaRef: sagaOfBook.get(missing.item.uid) } : {}) }));
  const added = options.addMissing === false ? [] : entriesForPlan(entities, entryBaseOf(project.owner), { projectTitle: project.manifest.title, newId: ports.newId, now: ports.now(), ownerId: project.projectId, sagaEntryIds });
  if (reconciliation.fixes.length) await ports.updateBooks(reconciliation.fixes.map((fix) => ({ id: fix.id, set: fix.set })));
  if (added.length) await ports.addBooks(added);
  return { ...reconciliation, added, corrected: reconciliation.fixes.length };
}

export type { ProjectFileSpec };
