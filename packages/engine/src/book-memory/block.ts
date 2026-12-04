import type { BookStore } from "../book/store.js";
import { BOOK_MEMORY_FILE, readBookMemory } from "./model.js";
import { loadSecretRules } from "./sources.js";
import { renderBookMemoryBlock, type MemorySize, type MemoryView } from "./view.js";

export interface BookMemoryBlockOptions {
  view: MemoryView;
  size: MemorySize;
  language?: string;
}

/**
 * The book memory as a block for a prompt: `view: "author"` for what an agent with the author's access may know (the Director, the Brainstormer, the auditors with secrets),
 * `{ threshold: chapter }` for what a reader may know at the end of that chapter (the Provocateurs, the Guardians without secrets). Compact (about 2 000 tokens) or extended.
 * Empty text when the book has no memory yet, or when it cannot be read: a prompt then goes without it. The secrets are read from the book at every call, so that a threshold
 * the author moved takes effect at once, whatever the memory says.
 */
export async function bookMemoryBlock(book: BookStore, options: BookMemoryBlockOptions): Promise<string> {
  const file = await book.read(BOOK_MEMORY_FILE);
  if (!file) return "";
  const reading = readBookMemory(file.content);
  if (reading.unreadable || !reading.memory.entries.length) return "";
  const secrets = options.view === "author" ? [] : (await loadSecretRules(book)).secrets;
  return renderBookMemoryBlock(reading.memory, { ...options, secrets }).text;
}
