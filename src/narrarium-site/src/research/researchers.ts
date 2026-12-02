import {
  BUILTIN_RESEARCHER_SLUGS,
  DEFAULT_RESEARCHER_ID,
  RESEARCHER_DIRECTORY,
  builtinResearchers,
  cloneResearcher,
  isValidResearcherSlug,
  loadBookResearchers,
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
import type { BookEntry } from "@/types/settings";

/**
 * The Researchers of a book as the Researchers page reads and writes them, through the engine: the built-in ones (the General researcher / Deep
 * Research, on; the specialised templates, off), the book's changes of them and the author's own (`researchers/<slug>.md`: a change of a built-in one
 * says only what it changes). Every write goes into the working copy expecting the file as the page read it: a file changed meanwhile is a conflict
 * (`BookConflictError`), never overwritten.
 */

export interface ResearcherFile {
  path: string;
  content: string;
  hash: string;
}

export interface ResearcherCatalog {
  language: string;
  researchers: ResearcherProfile[];
  files: Record<string, ResearcherFile>;
}

const BUILTIN_SLUGS: ReadonlySet<string> = new Set(BUILTIN_RESEARCHER_SLUGS);

async function readFiles(store: BookStore, paths: string[]): Promise<BookFileContent[]> {
  if (!paths.length) return [];
  if (store.readMany) return store.readMany(paths);
  return (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is BookFileContent => Boolean(file));
}

export async function loadResearcherCatalog(book: BookEntry, branch: string, language: string): Promise<ResearcherCatalog> {
  const store = createBrowserBookStore(book, branch);
  const paths = researcherFilePaths((await store.list()).map((entry) => entry.path));
  const files = await readFiles(store, paths);
  const researchers = await loadBookResearchers(store, language);
  return { language, researchers, files: Object.fromEntries(files.map((file) => [file.path, { path: file.path, content: file.content, hash: file.hash }])) };
}

/**
 * The researchers a research of this book may use: the catalog of its working copy, or — a book read straight from GitHub, without one — the built-in
 * ones (its own files cannot be read here; the page says so).
 */
export async function researchersForBook(book: BookEntry, branch: string, language: string): Promise<{ researchers: ResearcherProfile[]; bookLayer: boolean }> {
  try {
    return { researchers: (await loadResearcherCatalog(book, branch, language)).researchers, bookLayer: true };
  } catch (error) {
    if (error instanceof LocalWorkingCopyMissingError) return { researchers: mergeResearchers({ builtins: builtinResearchers(language) }), bookLayer: false };
    throw error;
  }
}

/** The researcher with this id, or the General researcher when the id is absent or names none. */
export function researcherById(researchers: readonly ResearcherProfile[], id: string | undefined): ResearcherProfile {
  return researchers.find((entry) => entry.id === id) ?? researchers.find((entry) => entry.id === DEFAULT_RESEARCHER_ID) ?? builtinResearchers()[0];
}

async function commit(book: BookEntry, branch: string, changes: BookFileChange[], message: string): Promise<void> {
  await createBrowserBookStore(book, branch).commit(changes, message);
}

/** Writes a researcher into the book: a change of a built-in one says only what differs from it; the file expected is the one the page read. */
export async function saveResearcher(input: { book: BookEntry; branch: string; catalog: ResearcherCatalog; profile: ResearcherProfile; message?: string }): Promise<string> {
  const path = researcherPath(input.profile.id);
  if (!path) throw new Error(`${input.profile.id} is not a researcher that can be written to a file.`);
  const existing = input.catalog.files[path];
  const { warnings: _warnings, hash: _hash, fields: _fields, source: _source, ...clean } = input.profile;
  const content = serializeResearcher({ ...clean, path } as ResearcherProfile, existing?.content ?? null);
  await commit(input.book, input.branch, [{ path, content, expectedHash: existing?.hash ?? null }], input.message ?? `Update researcher ${input.profile.name || input.profile.slug}`);
  return path;
}

/** The book's researcher files read as the engine reads them (with the hash each was read with). */
export function researcherBookLayer(catalog: ResearcherCatalog): ResearcherProfile[] {
  return Object.values(catalog.files).map((file) => parseResearcher(file.content, { path: file.path, hash: file.hash, source: "book" }));
}

/** Whether the book changes this built-in researcher with a file of its own (what «Reset to default» deletes). */
export function hasResearcherOverride(catalog: ResearcherCatalog, profile: ResearcherProfile): boolean {
  const path = researcherPath(profile.id);
  return Boolean(profile.builtin && path && catalog.files[path]);
}

/** Deletes the book's change of a built-in researcher: it goes back to what the engine says. */
export async function resetBookResearcher(input: { book: BookEntry; branch: string; catalog: ResearcherCatalog; profile: ResearcherProfile }): Promise<void> {
  const reset = resetResearcher(researcherBookLayer(input.catalog), input.profile.id, builtinResearchers(input.catalog.language));
  if (reset.problems.length || !reset.changes.length) throw new Error(reset.problems.join("; ") || `There is nothing to reset for ${input.profile.id}.`);
  await commit(input.book, input.branch, reset.changes, `Reset researcher ${input.profile.name || input.profile.id}`);
}

/** Deletes one of the author's own researchers (a built-in one is reset, never deleted). */
export async function deleteResearcher(input: { book: BookEntry; branch: string; catalog: ResearcherCatalog; profile: ResearcherProfile }): Promise<void> {
  const path = researcherPath(input.profile.id);
  const file = path ? input.catalog.files[path] : undefined;
  if (input.profile.builtin || !path || !file) throw new Error(`${input.profile.id} is not a researcher of the author's own in this book.`);
  await commit(input.book, input.branch, [{ path, content: null, expectedHash: file.hash }], `Delete researcher ${input.profile.name || input.profile.slug}`);
}

/** A slug for a new file of `researchers/`: free in the book, never the one of a built-in researcher. */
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

/** Writes a copy of a researcher as one of the author's own (every field of its definition), under a free name. Returns its id. */
export async function duplicateResearcher(input: { book: BookEntry; branch: string; catalog: ResearcherCatalog; profile: ResearcherProfile; name: string }): Promise<string> {
  const slug = freeResearcherSlug(input.catalog, `${input.profile.slug}-copy`);
  const copy = { ...cloneResearcher(input.profile, slug), name: input.name };
  await commit(input.book, input.branch, [{ path: `${RESEARCHER_DIRECTORY}/${slug}.md`, content: serializeResearcher(copy, null, { below: null }), expectedHash: null }], `Add researcher ${input.name}`);
  return copy.id;
}

/** Writes a new researcher of the author's own with the General researcher's tools and limits and the name given. Returns its id. */
export async function createResearcher(input: { book: BookEntry; branch: string; catalog: ResearcherCatalog; name: string }): Promise<string> {
  const slug = freeResearcherSlug(input.catalog, input.name);
  const profile = newResearcher(slug, input.name, input.catalog.language);
  await commit(input.book, input.branch, [{ path: `${RESEARCHER_DIRECTORY}/${slug}.md`, content: serializeResearcher(profile, null, { below: null }), expectedHash: null }], `Add researcher ${profile.name}`);
  return profile.id;
}
