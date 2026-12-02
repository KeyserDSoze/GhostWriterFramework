import {
  promoteSandboxFiles,
  readSandbox,
  rebaseSandboxFile,
  sandboxDiff,
  sandboxReservedReason,
  sandboxUsage,
  type PromoteSandboxResult,
  type SandboxDiffEntry,
  type SandboxManifest,
  type SandboxUsage,
} from "narrarium-engine";
import { alternativeStore, bookStore, listedOnce } from "@/sandbox/store";
import type { BookEntry } from "@/types/settings";

/** An alternative seen from inside: its manifest, the files it holds differently from the book now (the engine's diff), and its editorial runs. */
export interface AlternativeDetail {
  manifest: SandboxManifest;
  entries: SandboxDiffEntry[];
  /** `null`: its usage cannot be read (unknown, never zero). */
  usage: SandboxUsage | null;
}

/** The alternative, or `null` when it is no longer in the book. A manifest that cannot be read is refused by the engine (an error). */
export async function loadAlternative(book: BookEntry, branch: string, id: string, language?: string): Promise<AlternativeDetail | null> {
  const store = listedOnce(bookStore(book, branch));
  const options = language ? { language } : {};
  const read = await readSandbox(store, id, options);
  if (!read) return null;
  const [entries, usage] = await Promise.all([sandboxDiff(store, id, options), sandboxUsage(store, id, options).catch(() => null)]);
  return { manifest: read.manifest, entries, usage };
}

/** The two texts of a file: the book's now, and the alternative's (`null`: the book does not have it, or the alternative deletes it). */
export interface FilePair {
  book: string | null;
  alternative: string | null;
}

export async function loadFilePair(book: BookEntry, branch: string, id: string, path: string, language?: string): Promise<FilePair> {
  const [own, active] = await Promise.all([alternativeStore(book, branch, id, language).read(path), bookStore(book, branch).read(path)]);
  return { book: active?.content ?? null, alternative: own?.content ?? null };
}

/** The files of the book as the alternative sees them that the author may edit there: never its own machinery (its editorial runs, memory, archive). */
export async function editableFiles(book: BookEntry, branch: string, id: string, language?: string): Promise<string[]> {
  const entries = await alternativeStore(book, branch, id, language).list();
  return entries.map((entry) => entry.path).filter((path) => sandboxReservedReason(path) === null).sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

/** A file as the alternative has it, with the hash a save expects; `null` when the alternative does not have it. */
export async function readAlternativeFile(book: BookEntry, branch: string, id: string, path: string, language?: string): Promise<{ content: string; hash: string } | null> {
  const file = await alternativeStore(book, branch, id, language).read(path);
  return file ? { content: file.content, hash: file.hash } : null;
}

/** Writes a file into the alternative only, expecting it as it was read (a file that changed meanwhile is a conflict: nothing is written). */
export async function saveAlternativeFile(book: BookEntry, branch: string, id: string, path: string, content: string, expectedHash: string | null, language?: string): Promise<void> {
  await alternativeStore(book, branch, id, language).commit([{ path, content, expectedHash }], `Sandbox ${id}: ${path} edited by the author`);
}

/** An approval the author gives a promotion after the engine refused it for that reason: deleting files from the book, changing a frozen chapter. */
export type PromotionApproval = "delete" | "frozen";

/** Promotes the chosen files into the book (the engine's ChangeSet: all of them in one commit, or none, with the reasons). */
export async function promoteAlternativeFiles(book: BookEntry, branch: string, id: string, paths: readonly string[], options: { close?: boolean; language?: string; approvals?: readonly PromotionApproval[] } = {}): Promise<PromoteSandboxResult> {
  const now = new Date();
  const approvals = [...new Set(options.approvals ?? [])].map((scope) => ({ by: "author" as const, at: now.toISOString(), scope }));
  return promoteSandboxFiles(bookStore(book, branch), id, paths, { now, by: "author", ...(approvals.length ? { approvals } : {}), ...(options.close ? { close: true } : {}), ...(options.language ? { language: options.language } : {}) });
}

/** The author keeps the alternative's version of a file over the book's as it is now (the engine's rebase: nothing of the text changes). */
export async function keepAlternativeVersion(book: BookEntry, branch: string, id: string, path: string, language?: string): Promise<boolean> {
  return (await rebaseSandboxFile(bookStore(book, branch), id, path, { now: new Date(), by: "author", ...(language ? { language } : {}) })).rebased;
}
