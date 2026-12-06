import { BookConflictError, contentEntry, type BookCommitResult, type BookFileChange, type BookFileContent, type BookFileEntry, type BookStore } from "../../book/store.js";

interface PendingFile {
  content: string | null;
  baseHash: string | null;
}

/**
 * A BookStore view that keeps all writes in memory, so a bulk operation can atomically commit its
 * final working copy once. Reads after a write see that working copy immediately. The expected hash
 * saved for the final commit is always the hash in the underlying store, not an intermediate hash.
 */
export class BatchedBookStore implements BookStore {
  private readonly pending = new Map<string, PendingFile>();

  constructor(private readonly source: BookStore) {}

  async list(): Promise<BookFileEntry[]> {
    const entries = await this.source.list();
    const result = new Map(entries.map((entry) => [entry.path, entry]));
    for (const [path, change] of this.pending) {
      if (change.content === null) result.delete(path);
      else result.set(path, await contentEntry(path, change.content));
    }
    return [...result.values()];
  }

  async read(path: string): Promise<BookFileContent | null> {
    const pending = this.pending.get(path);
    if (pending) return pending.content === null ? null : contentEntry(path, pending.content);
    return this.source.read(path);
  }

  async readMany(paths: string[]): Promise<BookFileContent[]> {
    const unique = [...new Set(paths)];
    const output = new Map<string, BookFileContent | null>();
    const missing = unique.filter((path) => !this.pending.has(path));
    const sourceFiles = this.source.readMany ? await this.source.readMany(missing) : (await Promise.all(missing.map((path) => this.source.read(path)))).filter((file): file is BookFileContent => Boolean(file));
    for (const file of sourceFiles) output.set(file.path, file);
    for (const path of unique) if (!output.has(path) && !this.pending.has(path)) output.set(path, null);
    for (const [path, pending] of this.pending) if (unique.includes(path)) output.set(path, pending.content === null ? null : await contentEntry(path, pending.content));
    return unique.map((path) => output.get(path)).filter((file): file is BookFileContent => Boolean(file));
  }

  async commit(changes: BookFileChange[], _message: string): Promise<BookCommitResult> {
    for (const change of changes) {
      const current = await this.read(change.path);
      if (change.expectedHash !== undefined) {
        const actual = current?.hash ?? null;
        if (change.expectedHash !== actual) throw new BookConflictError(`The file ${change.path} changed since it was read.`, change.path);
      }
      const previous = this.pending.get(change.path);
      const baseHash = previous ? previous.baseHash : (await this.source.read(change.path))?.hash ?? null;
      this.pending.set(change.path, { content: change.content, baseHash });
    }
    return {};
  }

  /** Returns whether anything had to be written to the real store. */
  async flush(message: string): Promise<boolean> {
    const changes = [...this.pending.entries()]
      .filter(([, change]) => change.baseHash !== null || change.content !== null)
      .map(([path, change]) => ({ path, content: change.content, expectedHash: change.baseHash }));
    if (!changes.length) return false;
    await this.source.commit(changes, message);
    this.pending.clear();
    return true;
  }
}
