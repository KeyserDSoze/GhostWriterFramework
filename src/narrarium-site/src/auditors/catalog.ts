import {
  AUDITOR_DIRECTORY,
  BUILTIN_AUDITOR_SLUGS,
  EDITORIAL_EVALUATION_AUDITOR_ID,
  auditorFilePaths,
  auditorPath,
  builtinAuditors,
  cloneAuditor,
  isValidAuditorSlug,
  loadBookAuditors,
  mergeAuditors,
  parseAuditor,
  resetAuditor,
  serializeAuditor,
  slugifyAny,
  type AuditorProfile,
  type BookFileChange,
  type BookFileContent,
  type BookStore,
} from "narrarium-engine";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import type { BookEntry } from "@/types/settings";

/**
 * The auditors of a book as the Auditors page reads and writes them, through the engine: the built-in ones, the book's files (`auditors/<slug>.md`: a
 * change of a built-in one says only what it changes, one of the author's own says everything) and the book's evaluation style as the «Editorial
 * evaluation» auditor (`loadBookAuditors`). Every write goes into the working copy expecting the file as the page read it: a file changed meanwhile is a
 * conflict (`BookConflictError`), never overwritten.
 */

export interface AuditorFile {
  path: string;
  content: string;
  hash: string;
}

export interface AuditorCatalog {
  /** The language the built-in auditors are read in (the book's). */
  language: string;
  /** Every auditor in force for the book, merged by the engine, in order. */
  auditors: AuditorProfile[];
  /** The book's auditor files, as they were read. */
  files: Record<string, AuditorFile>;
}

const BUILTIN_SLUGS: ReadonlySet<string> = new Set(BUILTIN_AUDITOR_SLUGS);

async function readFiles(store: BookStore, paths: string[]): Promise<BookFileContent[]> {
  if (!paths.length) return [];
  if (store.readMany) return store.readMany(paths);
  return (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is BookFileContent => Boolean(file));
}

export async function loadAuditorCatalog(book: BookEntry, branch: string, language: string): Promise<AuditorCatalog> {
  const store = createBrowserBookStore(book, branch);
  const paths = auditorFilePaths((await store.list()).map((entry) => entry.path));
  const files = await readFiles(store, paths);
  const auditors = await loadBookAuditors(store, language);
  return { language, auditors, files: Object.fromEntries(files.map((file) => [file.path, { path: file.path, content: file.content, hash: file.hash }])) };
}

/** The book's auditor files read as the engine reads them (with the hash each was read with). */
export function bookLayer(catalog: AuditorCatalog): AuditorProfile[] {
  return Object.values(catalog.files).map((file) => parseAuditor(file.content, { path: file.path, hash: file.hash, source: "book" }));
}

/** The «Editorial evaluation» auditor as the book's file makes it, without the evaluation style over it: what its settings are written on. */
export function editorialTemplate(catalog: AuditorCatalog): AuditorProfile {
  const file = catalog.files[`${AUDITOR_DIRECTORY}/editorial-evaluation.md`];
  const book = file ? [parseAuditor(file.content, { path: file.path, hash: file.hash, source: "book" })] : [];
  return mergeAuditors({ builtins: builtinAuditors(catalog.language), book }).find((profile) => profile.id === EDITORIAL_EVALUATION_AUDITOR_ID)!;
}

/** The fields of the «Editorial evaluation» auditor that its evaluation style gives (they are changed in the style, never written here). */
const STYLE_FIELDS = ["name", "criteria", "categories", "methodology", "scoring"] as const;

/** The profile whose file a save writes, and that file: the evaluation style writes the settings of the editorial evaluation in its own file. */
function writable(catalog: AuditorCatalog, profile: AuditorProfile): { profile: AuditorProfile; path: string } {
  if (profile.evaluationStyle || profile.source === "evaluation-style") {
    const template = editorialTemplate(catalog);
    const next: AuditorProfile = { ...profile, id: template.id, slug: template.slug, builtin: true, version: template.version, path: `${AUDITOR_DIRECTORY}/editorial-evaluation.md` };
    for (const field of STYLE_FIELDS) (next as unknown as Record<string, unknown>)[field] = (template as unknown as Record<string, unknown>)[field];
    delete next.evaluationStyle;
    return { profile: next, path: `${AUDITOR_DIRECTORY}/editorial-evaluation.md` };
  }
  const path = auditorPath(profile.id);
  if (!path) throw new Error(`${profile.id} is not an auditor that can be written to a file.`);
  return { profile, path };
}

async function commit(book: BookEntry, branch: string, changes: BookFileChange[], message: string): Promise<void> {
  await createBrowserBookStore(book, branch).commit(changes, message);
}

/** The file change that writes an auditor into the book (what `saveAuditor` commits): a change of a built-in one says only what differs from it; the file expected is the one the page read. */
export function auditorFileChange(catalog: AuditorCatalog, profile: AuditorProfile): BookFileChange {
  const written = writable(catalog, profile);
  const existing = catalog.files[written.path];
  const { warnings: _warnings, hash: _hash, fields: _fields, source: _source, ...clean } = written.profile;
  return { path: written.path, content: serializeAuditor({ ...clean, path: written.path } as AuditorProfile, existing?.content ?? null), expectedHash: existing?.hash ?? null };
}

/** Writes an auditor into the book: a change of a built-in one says only what differs from it; the file expected is the one the page read. */
export async function saveAuditor(input: { book: BookEntry; branch: string; catalog: AuditorCatalog; profile: AuditorProfile; message?: string }): Promise<string> {
  const change = auditorFileChange(input.catalog, input.profile);
  await commit(input.book, input.branch, [change], input.message ?? `Update auditor ${input.profile.name || input.profile.slug}`);
  return change.path;
}

/** Deletes the book's change of a built-in auditor (or the settings of the editorial evaluation): it goes back to what the engine says. */
export async function resetBookAuditor(input: { book: BookEntry; branch: string; catalog: AuditorCatalog; profile: AuditorProfile }): Promise<void> {
  const id = input.profile.evaluationStyle || input.profile.source === "evaluation-style" ? EDITORIAL_EVALUATION_AUDITOR_ID : input.profile.id;
  const reset = resetAuditor(bookLayer(input.catalog), id, builtinAuditors(input.catalog.language));
  if (reset.problems.length || !reset.changes.length) throw new Error(reset.problems.join("; ") || `There is nothing to reset for ${id}.`);
  await commit(input.book, input.branch, reset.changes, `Reset auditor ${input.profile.name || id}`);
}

/** Whether the book changes this auditor with a file of its own (what «Reset to default» deletes). */
export function hasBookOverride(catalog: AuditorCatalog, profile: AuditorProfile): boolean {
  if (profile.evaluationStyle || profile.source === "evaluation-style") return Boolean(catalog.files[`${AUDITOR_DIRECTORY}/editorial-evaluation.md`]);
  if (!profile.builtin) return false;
  const path = auditorPath(profile.id);
  return Boolean(path && catalog.files[path]);
}

/** Deletes one of the author's own auditors (a built-in one is reset, never deleted). */
export async function deleteAuditor(input: { book: BookEntry; branch: string; catalog: AuditorCatalog; profile: AuditorProfile }): Promise<void> {
  const path = auditorPath(input.profile.id);
  const file = path ? input.catalog.files[path] : undefined;
  if (input.profile.builtin || !path || !file) throw new Error(`${input.profile.id} is not an auditor of the author's own in this book.`);
  await commit(input.book, input.branch, [{ path, content: null, expectedHash: file.hash }], `Delete auditor ${input.profile.name || input.profile.slug}`);
}

/** A slug for a new file of `auditors/`: free in the book, never the one of a built-in auditor. */
export function freeAuditorSlug(catalog: AuditorCatalog, wanted: string): string {
  let base = slugifyAny(wanted, "auditor", true).slice(0, 72).replace(/-+$/g, "");
  if (!isValidAuditorSlug(base)) base = "auditor";
  const taken = (slug: string) => BUILTIN_SLUGS.has(slug) || Boolean(catalog.files[`${AUDITOR_DIRECTORY}/${slug}.md`]) || catalog.auditors.some((profile) => profile.slug === slug);
  if (!taken(base)) return base;
  for (let index = 2; index < 1000; index += 1) {
    const slug = `${base}-${index}`;
    if (!taken(slug)) return slug;
  }
  return `${base}-${Date.now().toString(36)}`;
}

/** The file of a copy of an auditor as one of the author's own (every field of its definition), under a free name. */
export function duplicateAuditorFile(catalog: AuditorCatalog, profile: AuditorProfile, name: string): { id: string; change: BookFileChange } {
  const slug = freeAuditorSlug(catalog, `${profile.slug}-copy`);
  const copy = { ...cloneAuditor(profile, slug), name };
  return { id: copy.id, change: { path: `${AUDITOR_DIRECTORY}/${slug}.md`, content: serializeAuditor(copy, null, { below: null }), expectedHash: null } };
}

/** Writes a copy of an auditor as one of the author's own (every field of its definition), under a free name. Returns its id. */
export async function duplicateAuditor(input: { book: BookEntry; branch: string; catalog: AuditorCatalog; profile: AuditorProfile; name: string }): Promise<string> {
  const { id, change } = duplicateAuditorFile(input.catalog, input.profile, input.name);
  await commit(input.book, input.branch, [change], `Add auditor ${input.name}`);
  return id;
}

/** The file of a new auditor of the author's own with the engine's defaults and the name given. */
export function newAuditorFile(catalog: AuditorCatalog, name: string): { id: string; profile: AuditorProfile; change: BookFileChange } {
  const slug = freeAuditorSlug(catalog, name);
  const id = `auditor:custom:${slug}`;
  const profile: AuditorProfile = { ...parseAuditor("", { id }), name: name.trim(), language: catalog.language, warnings: [] };
  delete profile.fields;
  return { id, profile, change: { path: `${AUDITOR_DIRECTORY}/${slug}.md`, content: serializeAuditor(profile, null, { below: null }), expectedHash: null } };
}

/** Writes a new auditor of the author's own with the engine's defaults and the name given. Returns its id. */
export async function createAuditor(input: { book: BookEntry; branch: string; catalog: AuditorCatalog; name: string }): Promise<string> {
  const { id, profile, change } = newAuditorFile(input.catalog, input.name);
  await commit(input.book, input.branch, [change], `Add auditor ${profile.name}`);
  return id;
}
