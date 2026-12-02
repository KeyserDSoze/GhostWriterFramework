import { isSafeBookPath } from "../../book/paths.js";
import { BookConflictError, type BookCommitResult, type BookFileChange, type BookFileContent, type BookFileEntry, type BookStore } from "../../book/store.js";
import {
  SANDBOX_MAX_FILES,
  compareText,
  isSandboxPath,
  requireSandboxManifest,
  sandboxFilesPrefix,
  sandboxManifestPath,
  serializeSandboxManifest,
  withSandboxHistory,
  type SandboxManifest,
} from "./manifest.js";
import { assertActive, checkSandboxId, readFiles } from "./shared.js";
import { SandboxError, sandboxText } from "./texts.js";

/** The state file of an editorial run: its creation in a sandbox is recorded in the sandbox's history. */
const RUN_STATE = /^editorial\/runs\/(run-[0-9a-z]{6,32})\/run\.json$/;

/** How a sandbox's store speaks and keeps time. */
export interface SandboxStoreOptions {
  /** The language of its refusals (the interface's). */
  language?: string;
  /** The clock of the history (when a run starts in the sandbox); absent: the machine's. */
  now?: () => Date;
}

/** The store of a sandbox: a `BookStore` like any other, that knows the sandbox it works in. */
export interface SandboxBookStore extends BookStore {
  readonly sandboxId: string;
}

interface LoadedManifest {
  hash: string;
  manifest: SandboxManifest;
  deleted: ReadonlySet<string>;
}

class OverlayBookStore implements SandboxBookStore {
  private cached?: LoadedManifest;
  private readonly manifestPath: string;
  private readonly prefix: string;

  constructor(private readonly base: BookStore, readonly sandboxId: string, private readonly options: SandboxStoreOptions) {
    this.manifestPath = sandboxManifestPath(sandboxId);
    this.prefix = sandboxFilesPrefix(sandboxId);
  }

  private overlay(path: string): string {
    return `${this.prefix}${path}`;
  }

  /** What the sandbox may see: a safe path of the book that is not the sandboxes' own. */
  private visible(path: string): boolean {
    return isSafeBookPath(path) && !isSandboxPath(path);
  }

  /** The manifest as read (parsed once for each content); a missing or unreadable one is refused. */
  private loaded(file: BookFileContent | null | undefined): LoadedManifest {
    if (!file) throw new SandboxError("not_found", sandboxText("not_found", this.options.language, this.sandboxId));
    if (this.cached?.hash === file.hash) return this.cached;
    const manifest = requireSandboxManifest(file.content, file.path, this.options.language);
    this.cached = { hash: file.hash, manifest, deleted: new Set(manifest.deleted) };
    return this.cached;
  }

  /** The sandbox's view of a file: absent when it deletes it, its own version when it has one, else the book's. */
  private view(path: string, files: ReadonlyMap<string, BookFileContent>, deleted: ReadonlySet<string>): BookFileContent | null {
    if (deleted.has(path)) return null;
    const own = files.get(this.overlay(path));
    if (own) return { ...own, path };
    return files.get(path) ?? null;
  }

  async list(): Promise<BookFileEntry[]> {
    const [entries, manifestFile] = await Promise.all([this.base.list(), this.base.read(this.manifestPath)]);
    const { deleted } = this.loaded(manifestFile);
    const own = new Map<string, BookFileEntry>();
    for (const entry of entries) {
      if (!entry.path.startsWith(this.prefix)) continue;
      const path = entry.path.slice(this.prefix.length);
      if (this.visible(path) && !deleted.has(path)) own.set(path, { ...entry, path });
    }
    const listed: BookFileEntry[] = entries.filter((entry) => !isSandboxPath(entry.path) && !deleted.has(entry.path) && !own.has(entry.path));
    listed.push(...own.values());
    return listed.sort((left, right) => compareText(left.path, right.path));
  }

  async read(path: string): Promise<BookFileContent | null> {
    if (!this.visible(path)) return null;
    const files = await readFiles(this.base, [this.manifestPath, this.overlay(path), path]);
    const { deleted } = this.loaded(files.get(this.manifestPath));
    return this.view(path, files, deleted);
  }

  async readMany(paths: string[]): Promise<BookFileContent[]> {
    const wanted = [...new Set(paths)].filter((path) => this.visible(path));
    const files = await readFiles(this.base, [this.manifestPath, ...wanted.flatMap((path) => [this.overlay(path), path])]);
    const { deleted } = this.loaded(files.get(this.manifestPath));
    return wanted.map((path) => this.view(path, files, deleted)).filter((file): file is BookFileContent => file !== null);
  }

  /**
   * One commit of the book that writes the changes into the overlay: a file the sandbox writes for the first time must still be the book's file
   * it was read as (its hash is recorded as where it forked), a file it already holds must be its own version as read, a deletion hides the
   * book's file, and the manifest goes with them (expecting the manifest as read). Nothing under the sandboxes is ever written.
   */
  async commit(changes: BookFileChange[], message: string): Promise<BookCommitResult> {
    const language = this.options.language;
    for (const change of changes) {
      if (!isSafeBookPath(change.path) || !isSafeBookPath(this.overlay(change.path))) throw new SandboxError("unsafe_path", sandboxText("unsafe_path", language, change.path), change.path);
      if (isSandboxPath(change.path)) throw new SandboxError("reserved_path", sandboxText("reserved_path", language, change.path), change.path);
    }
    const paths = [...new Set(changes.map((change) => change.path))];
    const files = await readFiles(this.base, [this.manifestPath, ...paths.flatMap((path) => [this.overlay(path), path])]);
    const { manifest, hash, deleted } = this.loaded(files.get(this.manifestPath));
    assertActive(manifest, language);
    if (!changes.length) return {};

    // Every expected hash is checked against what the sandbox saw before the commit, as a store does.
    for (const change of changes) {
      if (change.expectedHash === undefined) continue;
      const seen = this.view(change.path, files, deleted)?.hash ?? null;
      if (seen !== change.expectedHash) throw new BookConflictError(`File changed since it was read: ${change.path}`, change.path);
    }

    const contents = new Map(changes.map((change) => [change.path, change.content]));
    const base = new Map(manifest.base);
    const nextDeleted = new Set(manifest.deleted);
    const runs: string[] = [];
    const written: BookFileChange[] = [];
    for (const path of paths) {
      const content = contents.get(path) ?? null;
      const own = files.get(this.overlay(path));
      const active = files.get(path);
      const absent = this.view(path, files, deleted) === null;
      // The first time the sandbox takes a file, the book's hash is where it forked; an overlay the manifest lost keeps an unknown fork (a conflict until rebased).
      const fork = !base.has(path) && !own;
      if (content === null) {
        if (absent && !own) continue;
        if (fork) base.set(path, active?.hash ?? null);
        if (own) written.push({ path: this.overlay(path), content: null, expectedHash: own.hash });
        nextDeleted.add(path);
      } else {
        if (fork) base.set(path, active?.hash ?? null);
        written.push({ path: this.overlay(path), content, expectedHash: own?.hash ?? null });
        nextDeleted.delete(path);
        const run = RUN_STATE.exec(path)?.[1];
        if (run && absent) runs.push(run);
      }
    }
    if (base.size > SANDBOX_MAX_FILES) throw new SandboxError("too_many_files", sandboxText("too_many_files", language, SANDBOX_MAX_FILES));
    let next: SandboxManifest = { ...manifest, base, deleted: [...nextDeleted].sort(compareText) };
    const at = (this.options.now ?? (() => new Date()))().toISOString();
    for (const run of runs) next = withSandboxHistory(next, { action: "run", at, run });
    const before = serializeSandboxManifest(manifest);
    const after = serializeSandboxManifest(next);
    if (after !== before) written.push({ path: this.manifestPath, content: after, expectedHash: hash });
    if (!written.length) return {};
    return this.base.commit(written, message);
  }
}

/**
 * The book as a sandbox sees it, as a `BookStore`: every engine feature (an editorial run with its state, versions and memory, the network,
 * the drafts) works inside it unchanged, and writes only the sandbox's overlay. `read` gives the sandbox's own version of a file when it has
 * one (with the hash of its content), nothing when it deletes it, else the book's; `list` is the book with the overlay over it, never anything
 * under `editorial/sandboxes/` (no sandbox sees another, nor its own overlay's paths); `commit` writes the overlay and the manifest in one
 * commit of the book (see `commit`). A sandbox that is not there, or whose manifest cannot be read, is refused by every call; one set aside
 * (archived, promoted, discarded) is read and never written.
 */
export function sandboxBookStore(base: BookStore, id: string, options: SandboxStoreOptions = {}): SandboxBookStore {
  checkSandboxId(id, options.language);
  return new OverlayBookStore(base, id, options);
}
