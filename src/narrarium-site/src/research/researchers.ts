import {
  BUILTIN_RESEARCHER_SLUGS,
  BookConflictError,
  DEFAULT_RESEARCHER_ID,
  RESEARCHER_DIRECTORY,
  builtinResearchers,
  cloneResearcher,
  isValidResearcherSlug,
  mergeResearchers,
  newResearcher,
  parseResearcher,
  researcherFilePaths,
  researcherPath,
  resetResearcher,
  serializeResearcher,
  slugifyAny,
  type BookFileChange,
  type BookFileContent,
  type BookStore,
  type ResearcherProfile,
} from "narrarium-engine";
import { LocalWorkingCopyMissingError, createBrowserBookStore } from "@/autopilot/browserStore";
import { resolveAuthoritativeBranch } from "@/github/branchResolution";
import { liveAccountResearchers, pruneAccountResearcherTombstones, storedAccountResearchers, type ResearcherAccountEntry, type ResearcherAccountSettings } from "@/research/accountResearchers";
import { useAuthStore } from "@/store/authStore";
import { useBooksStore } from "@/store/booksStore";
import { useSettingsStore } from "@/store/settingsStore";
import type { AppSettings, BookEntry } from "@/types/settings";

/**
 * The Researchers as the Researchers page reads and writes them, through the engine, in their layers (§11: built-in → account → saga → book): the
 * built-in ones (the General researcher / Deep Research, on; the specialised templates, off), the author's account (`settings.researchers`, for every
 * book), the saga's (`researchers/<slug>.md` of the saga's project) and the book's (`researchers/<slug>.md`). A layer changes a researcher of the layers
 * below by saying only what it changes; the page writes one layer at a time. Every write expects the file as the page read it: a file changed meanwhile
 * is a conflict (`BookConflictError`), never overwritten.
 */

export interface ResearcherFile {
  path: string;
  content: string;
  /** The hash the file was read with (for the account's layer: when its entry changed). */
  hash: string;
}

/** Where the page writes: the book, its saga, or the author's account (every book). */
export type ResearcherLayer = "book" | "saga" | "account";

export interface ResearcherCatalog {
  language: string;
  /** The researchers in force at this layer: the built-in ones changed by the layers up to this one. */
  researchers: ResearcherProfile[];
  /** This layer's own files. */
  files: Record<string, ResearcherFile>;
  /** The layer, and what it is written to. Absent in a catalog of before: the book. */
  layer?: ResearcherLayer;
  target?: { kind: "store"; book: BookEntry; branch: string } | { kind: "account" };
  /** The researchers of the layers below this one: what a reset goes back to. */
  below?: ResearcherProfile[];
}

const BUILTIN_SLUGS: ReadonlySet<string> = new Set(BUILTIN_RESEARCHER_SLUGS);

async function readFiles(store: BookStore, paths: string[]): Promise<BookFileContent[]> {
  if (!paths.length) return [];
  if (store.readMany) return store.readMany(paths);
  return (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is BookFileContent => Boolean(file));
}

const accountPath = (entry: ResearcherAccountEntry) => `${RESEARCHER_DIRECTORY}/${entry.slug}.md`;

/** The account's researchers as the engine reads a layer (each as its file says it). */
export function accountResearcherLayer(settings: Pick<AppSettings, "researchers"> | undefined): ResearcherProfile[] {
  return liveAccountResearchers(settings?.researchers).filter((entry) => isValidResearcherSlug(entry.slug)).map((entry) => parseResearcher(entry.text, { path: accountPath(entry), hash: entry.updatedAt, source: "account" }));
}

/** The saga a book belongs to, as this device lists it (`sagaId`, a project of kind `saga`), when it has one. */
export function sagaOfBook(book: Pick<BookEntry, "sagaId" | "id">, settings: Pick<AppSettings, "books"> | undefined): BookEntry | null {
  if (!book.sagaId || book.sagaId === book.id) return null;
  return settings?.books.find((entry) => entry.id === book.sagaId && entry.kind === "saga") ?? null;
}

/** The branch a project is worked on here (the rule of the book pages). */
function branchOf(book: BookEntry): string {
  const state = useBooksStore.getState();
  const structure = state.structures[book.id];
  return resolveAuthoritativeBranch({ activeBranch: book.activeBranch, workingBranch: state.workingBranches[book.id], loadedBranch: structure?.loadedBranch, defaultBranch: structure?.defaultBranch, userEmail: useAuthStore.getState().user?.email }).branch;
}

/** The files of the researchers of a project's working copy (a book, a saga), with the profiles they say. */
async function projectLayer(book: BookEntry, branch: string): Promise<{ files: ResearcherFile[]; profiles: ResearcherProfile[] }> {
  const store = createBrowserBookStore(book, branch);
  const paths = researcherFilePaths((await store.list()).map((entry) => entry.path));
  const files = (await readFiles(store, paths)).map((file) => ({ path: file.path, content: file.content, hash: file.hash }));
  return { files, profiles: files.map((file) => parseResearcher(file.content, { path: file.path, hash: file.hash, source: book.kind === "saga" ? "saga" : "book" })) };
}

/** The saga's layer of a book: its saga's researcher files, or none (no saga, or a saga whose working copy is not on this device). */
async function sagaLayer(book: BookEntry, settings: Pick<AppSettings, "books"> | undefined): Promise<ResearcherProfile[]> {
  const saga = sagaOfBook(book, settings);
  if (!saga) return [];
  try {
    return (await projectLayer(saga, branchOf(saga))).profiles.map((profile) => ({ ...profile, source: "saga" as const }));
  } catch (error) {
    if (error instanceof LocalWorkingCopyMissingError) return [];
    throw error;
  }
}

/**
 * The catalog of one layer: its files and the researchers in force there (the book's: built-in → account → saga → book). Without `layer`: the book's, as
 * the page read it before the account and the saga had layers.
 */
export async function loadResearcherCatalog(book: BookEntry, branch: string, language: string, options: { layer?: ResearcherLayer; settings?: Pick<AppSettings, "researchers" | "books"> } = {}): Promise<ResearcherCatalog> {
  const settings = options.settings ?? useSettingsStore.getState().settings;
  const layer = options.layer ?? "book";
  const builtins = builtinResearchers(language);
  const account = accountResearcherLayer(settings);
  if (layer === "account") {
    const files = liveAccountResearchers(settings.researchers).map((entry) => ({ path: accountPath(entry), content: entry.text, hash: entry.updatedAt }));
    return { language, layer, target: { kind: "account" }, below: mergeResearchers({ builtins }), researchers: mergeResearchers({ builtins, account }), files: Object.fromEntries(files.map((file) => [file.path, file])) };
  }
  if (layer === "saga") {
    const saga = sagaOfBook(book, settings);
    if (!saga) throw new Error("This book belongs to no saga on this device.");
    const sagaBranch = branchOf(saga);
    const own = await projectLayer(saga, sagaBranch);
    const profiles = own.profiles.map((profile) => ({ ...profile, source: "saga" as const }));
    return { language, layer, target: { kind: "store", book: saga, branch: sagaBranch }, below: mergeResearchers({ builtins, account }), researchers: mergeResearchers({ builtins, account, saga: profiles }), files: Object.fromEntries(own.files.map((file) => [file.path, file])) };
  }
  const [saga, own] = await Promise.all([sagaLayer(book, settings), projectLayer(book, branch)]);
  return { language, layer, target: { kind: "store", book, branch }, below: mergeResearchers({ builtins, account, saga }), researchers: mergeResearchers({ builtins, account, saga, book: own.profiles }), files: Object.fromEntries(own.files.map((file) => [file.path, file])) };
}

/**
 * The researchers a research of this book may use: built-in → account → saga → book; a book read straight from GitHub, without a working copy, has the
 * built-in and the account's ones (its own files cannot be read here; the page says so).
 */
export async function researchersForBook(book: BookEntry, branch: string, language: string, options: { settings?: Pick<AppSettings, "researchers" | "books"> } = {}): Promise<{ researchers: ResearcherProfile[]; bookLayer: boolean }> {
  const settings = options.settings ?? useSettingsStore.getState().settings;
  try {
    return { researchers: (await loadResearcherCatalog(book, branch, language, { layer: "book", settings })).researchers, bookLayer: true };
  } catch (error) {
    if (error instanceof LocalWorkingCopyMissingError) return { researchers: mergeResearchers({ builtins: builtinResearchers(language), account: accountResearcherLayer(settings) }), bookLayer: false };
    throw error;
  }
}

/** The researcher with this id, or the General researcher when the id is absent or names none. */
export function researcherById(researchers: readonly ResearcherProfile[], id: string | undefined): ResearcherProfile {
  return researchers.find((entry) => entry.id === id) ?? researchers.find((entry) => entry.id === DEFAULT_RESEARCHER_ID) ?? builtinResearchers()[0];
}

/** The account's researchers with `changes` written (an entry per file; a deletion is a tombstone), expecting each as the page read it. */
export function accountResearchersWith(settings: ResearcherAccountSettings | undefined, changes: readonly BookFileChange[], now: Date): ResearcherAccountSettings {
  const entries = [...storedAccountResearchers(settings)];
  const at = now.toISOString();
  for (const change of changes) {
    const slug = change.path.replace(new RegExp(`^${RESEARCHER_DIRECTORY}/`), "").replace(/\.md$/, "");
    if (!isValidResearcherSlug(slug) || `${RESEARCHER_DIRECTORY}/${slug}.md` !== change.path) throw new Error(`${change.path} is not the file of a researcher.`);
    const index = entries.findIndex((entry) => entry && typeof entry === "object" && entry.slug === slug);
    const current = index >= 0 ? entries[index] : undefined;
    const live = current && !current.deletedAt && current.text.trim() ? current : undefined;
    if (change.expectedHash !== undefined && (live?.updatedAt ?? null) !== change.expectedHash) throw new BookConflictError(`The researcher ${slug} of the account changed since it was read.`, change.path);
    const id = change.content === null ? current?.id ?? `researcher:${slug}` : parseResearcher(change.content, { path: change.path }).id;
    const next: ResearcherAccountEntry = change.content === null ? { id, slug, text: "", updatedAt: at, deletedAt: at } : { id, slug, text: change.content, updatedAt: at };
    if (index >= 0) entries[index] = next;
    else entries.push(next);
  }
  return { ...(settings ?? {}), version: 1, entries: pruneAccountResearcherTombstones(entries, now) };
}

/** Writes changes to the layer of the catalog: the project's working copy (a book, a saga), or the account's settings. */
async function commit(catalog: ResearcherCatalog | { book: BookEntry; branch: string }, changes: BookFileChange[], message: string, fallback?: { book: BookEntry; branch: string }): Promise<void> {
  const target = "files" in catalog ? catalog.target ?? (fallback ? { kind: "store" as const, ...fallback } : undefined) : { kind: "store" as const, ...catalog };
  if (!target) throw new Error("The layer of the researchers is not known.");
  if (target.kind === "account") {
    const store = useSettingsStore.getState();
    store.patchSettings({ researchers: accountResearchersWith(store.settings.researchers, changes, new Date()) });
    return;
  }
  await createBrowserBookStore(target.book, target.branch).commit(changes, message);
}

/** The file change that writes a researcher into the layer (what `saveResearcher` commits): a change of a researcher of the layers below says only what differs from it; the file expected is the one the page read. */
export function researcherFileChange(catalog: ResearcherCatalog, profile: ResearcherProfile): BookFileChange {
  const path = researcherPath(profile.id);
  if (!path) throw new Error(`${profile.id} is not a researcher that can be written to a file.`);
  const existing = catalog.files[path];
  const { warnings: _warnings, hash: _hash, fields: _fields, source: _source, ...clean } = profile;
  const below = catalog.below?.find((entry) => entry.id === profile.id);
  const content = serializeResearcher({ ...clean, path } as ResearcherProfile, existing?.content ?? null, catalog.below ? { below: below ?? null } : {});
  return { path, content, expectedHash: existing?.hash ?? null };
}

/** Writes a researcher into the layer: a change of a researcher of the layers below says only what differs from it; the file expected is the one the page read. */
export async function saveResearcher(input: { book: BookEntry; branch: string; catalog: ResearcherCatalog; profile: ResearcherProfile; message?: string }): Promise<string> {
  const change = researcherFileChange(input.catalog, input.profile);
  await commit(input.catalog, [change], input.message ?? `Update researcher ${input.profile.name || input.profile.slug}`, input);
  return change.path;
}

/** The layer's researcher files read as the engine reads them (with the hash each was read with). */
export function researcherBookLayer(catalog: ResearcherCatalog): ResearcherProfile[] {
  return Object.values(catalog.files).map((file) => parseResearcher(file.content, { path: file.path, hash: file.hash, source: catalog.layer === "account" ? "account" : catalog.layer === "saga" ? "saga" : "book" }));
}

/** Whether this layer changes the researcher with a file of its own (what «Reset» deletes: it goes back to the layers below). */
export function hasResearcherOverride(catalog: ResearcherCatalog, profile: ResearcherProfile): boolean {
  const path = researcherPath(profile.id);
  if (!path || !catalog.files[path]) return false;
  return profile.builtin || Boolean(catalog.below?.some((entry) => entry.id === profile.id));
}

/** Deletes this layer's change of a researcher: it goes back to what the layers below say. */
export async function resetBookResearcher(input: { book: BookEntry; branch: string; catalog: ResearcherCatalog; profile: ResearcherProfile }): Promise<void> {
  const reset = resetResearcher(researcherBookLayer(input.catalog), input.profile.id, input.catalog.below ?? builtinResearchers(input.catalog.language));
  if (reset.problems.length || !reset.changes.length) throw new Error(reset.problems.join("; ") || `There is nothing to reset for ${input.profile.id}.`);
  await commit(input.catalog, reset.changes, `Reset researcher ${input.profile.name || input.profile.id}`, input);
}

/** Deletes one of the author's own researchers of this layer (one the layers below have is reset, never deleted). */
export async function deleteResearcher(input: { book: BookEntry; branch: string; catalog: ResearcherCatalog; profile: ResearcherProfile }): Promise<void> {
  const path = researcherPath(input.profile.id);
  const file = path ? input.catalog.files[path] : undefined;
  const below = input.catalog.below?.some((entry) => entry.id === input.profile.id) ?? input.profile.builtin;
  if (input.profile.builtin || below || !path || !file) throw new Error(`${input.profile.id} is not a researcher of the author's own in this layer.`);
  await commit(input.catalog, [{ path, content: null, expectedHash: file.hash }], `Delete researcher ${input.profile.name || input.profile.slug}`, input);
}

/** A slug for a new file of `researchers/`: free in the layer, never the one of a built-in researcher. */
export function freeResearcherSlug(catalog: ResearcherCatalog, wanted: string): string {
  let base = slugifyAny(wanted, "researcher", true).slice(0, 72).replace(/-+$/g, "");
  if (!isValidResearcherSlug(base)) base = "researcher";
  const taken = (slug: string) => BUILTIN_SLUGS.has(slug) || Boolean(catalog.files[`${RESEARCHER_DIRECTORY}/${slug}.md`]) || catalog.researchers.some((profile) => profile.slug === slug);
  if (!taken(base)) return base;
  for (let index = 2; index < 1000; index += 1) {
    const slug = `${base}-${index}`;
    if (!taken(slug)) return slug;
  }
  return `${base}-${Date.now().toString(36)}`;
}

/** The file of a copy of a researcher as one of the author's own in this layer (every field of its definition), under a free name. */
export function duplicateResearcherFile(catalog: ResearcherCatalog, profile: ResearcherProfile, name: string): { id: string; change: BookFileChange } {
  const slug = freeResearcherSlug(catalog, `${profile.slug}-copy`);
  const copy = { ...cloneResearcher(profile, slug), name };
  return { id: copy.id, change: { path: `${RESEARCHER_DIRECTORY}/${slug}.md`, content: serializeResearcher(copy, null, { below: null }), expectedHash: null } };
}

/** Writes a copy of a researcher as one of the author's own in this layer (every field of its definition), under a free name. Returns its id. */
export async function duplicateResearcher(input: { book: BookEntry; branch: string; catalog: ResearcherCatalog; profile: ResearcherProfile; name: string }): Promise<string> {
  const { id, change } = duplicateResearcherFile(input.catalog, input.profile, input.name);
  await commit(input.catalog, [change], `Add researcher ${input.name}`, input);
  return id;
}

/** The file of a new researcher of the author's own in this layer with the General researcher's tools and limits and the name given. */
export function newResearcherFile(catalog: ResearcherCatalog, name: string): { id: string; profile: ResearcherProfile; change: BookFileChange } {
  const slug = freeResearcherSlug(catalog, name);
  const profile = newResearcher(slug, name, catalog.language);
  return { id: profile.id, profile, change: { path: `${RESEARCHER_DIRECTORY}/${slug}.md`, content: serializeResearcher(profile, null, { below: null }), expectedHash: null } };
}

/** Writes a new researcher of the author's own in this layer with the General researcher's tools and limits and the name given. Returns its id. */
export async function createResearcher(input: { book: BookEntry; branch: string; catalog: ResearcherCatalog; name: string }): Promise<string> {
  const { id, profile, change } = newResearcherFile(input.catalog, input.name);
  await commit(input.catalog, [change], `Add researcher ${profile.name}`, input);
  return id;
}
