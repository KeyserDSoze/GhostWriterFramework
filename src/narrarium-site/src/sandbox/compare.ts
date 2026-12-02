import { sandboxDiff } from "narrarium-engine";
import { alternativeStore, bookStore, listedOnce, readByPath } from "@/sandbox/store";
import type { BookEntry } from "@/types/settings";

/** One file two alternatives are compared on: each one's text (`null`: it does not have it) and whether it holds its own version of it. */
export interface AlternativePair {
  path: string;
  left: string | null;
  right: string | null;
  /** The alternative holds this file differently from the book; otherwise its text is the book's. */
  leftOwn: boolean;
  rightOwn: boolean;
}

/**
 * Two alternatives file by file: every file of the book either of them changes (the engine's diff of each, without their own machinery), with the
 * text each one has. Nothing is written.
 */
export async function compareAlternatives(book: BookEntry, branch: string, leftId: string, rightId: string, language?: string): Promise<AlternativePair[]> {
  const store = listedOnce(bookStore(book, branch));
  const options = language ? { language } : {};
  const [left, right] = await Promise.all([sandboxDiff(store, leftId, options), sandboxDiff(store, rightId, options)]);
  const leftPaths = new Set(left.filter((entry) => entry.promotable).map((entry) => entry.path));
  const rightPaths = new Set(right.filter((entry) => entry.promotable).map((entry) => entry.path));
  const paths = [...new Set([...leftPaths, ...rightPaths])].sort((one, two) => (one < two ? -1 : one > two ? 1 : 0));
  const [leftFiles, rightFiles] = await Promise.all([readByPath(alternativeStore(book, branch, leftId, language), paths), readByPath(alternativeStore(book, branch, rightId, language), paths)]);
  return paths.map((path) => ({
    path,
    left: leftFiles.get(path)?.content ?? null,
    right: rightFiles.get(path)?.content ?? null,
    leftOwn: leftPaths.has(path),
    rightOwn: rightPaths.has(path),
  }));
}
