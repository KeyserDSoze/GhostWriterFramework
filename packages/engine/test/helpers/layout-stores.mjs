import { mkdtemp, mkdir, readFile, readdir, rm, writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { BookConflictError, sha256Hex } from "../../dist/index.js";
import { MemoryBookStore as Memory } from "../../dist/testing/index.js";


export async function memoryFactory(initial) {
  const store = new Memory(initial);
  return { store, files: async () => store.toObject() };
}

async function walk(directory, base = directory) {
  const out = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full, base)));
    else out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out;
}

/** A directory-backed store with the contract of the server's `FileBookStore` (validate every expectedHash, then write; readMany). */
export function createFileStoreFactory(created) {
  return async (initial) => {
    const root = await mkdtemp(path.join(tmpdir(), "narrarium-layout-"));
    created.push(root);
    for (const [file, content] of Object.entries(initial)) {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), content);
    }
    const read = async (file) => {
      try {
        const content = await readFile(path.join(root, file), "utf8");
        return { path: file, content, hash: await sha256Hex(content) };
      } catch {
        return null;
      }
    };
    const store = {
      async list() {
        const entries = [];
        for (const file of (await walk(root)).sort()) {
          const content = await readFile(path.join(root, file), "utf8");
          entries.push({ path: file, hash: await sha256Hex(content), size: Buffer.byteLength(content) });
        }
        return entries;
      },
      read,
      async readMany(paths) {
        const files = [];
        for (const file of new Set(paths)) {
          const found = await read(file);
          if (found) files.push(found);
        }
        return files;
      },
      async commit(changes, message) {
        for (const change of changes) {
          if (change.expectedHash === undefined) continue;
          const current = await read(change.path);
          if ((current ? current.hash : null) !== change.expectedHash) throw new BookConflictError(`File changed since it was read: ${change.path}`, change.path);
        }
        for (const change of changes) {
          const full = path.join(root, change.path);
          if (change.content === null) await unlink(full).catch(() => undefined);
          else {
            await mkdir(path.dirname(full), { recursive: true });
            await writeFile(full, change.content);
          }
        }
        return { revision: message };
      },
    };
    return {
      store,
      files: async () => Object.fromEntries(await Promise.all((await walk(root)).sort().map(async (file) => [file, await readFile(path.join(root, file), "utf8")]))),
    };
  };
}

/**
 * A browser-like store: every call is asynchronous (it yields before it answers, like IndexedDB), it has no `readMany`, its commit is validated against a
 * snapshot and applied in one step, and a list entry carries a size and a revision of its own.
 */
export async function browserLikeFactory(initial) {
  const rows = new Map(Object.entries(initial));
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const store = {
    async list() {
      await tick();
      return Promise.all([...rows.entries()].map(async ([file, content]) => ({ path: file, hash: await sha256Hex(content), size: content.length })));
    },
    async read(file) {
      await tick();
      const content = rows.get(file);
      return content === undefined ? null : { path: file, content, hash: await sha256Hex(content) };
    },
    async commit(changes) {
      await tick();
      const next = new Map(rows);
      for (const change of changes) {
        if (change.expectedHash !== undefined) {
          const current = rows.get(change.path);
          if ((current === undefined ? null : await sha256Hex(current)) !== change.expectedHash) throw new BookConflictError(`conflict ${change.path}`, change.path);
        }
        if (change.content === null) next.delete(change.path);
        else next.set(change.path, change.content);
      }
      rows.clear();
      for (const [key, value] of next) rows.set(key, value);
      return { revision: String(rows.size) };
    },
  };
  return { store, files: async () => Object.fromEntries([...rows.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) };
}

export async function cleanup(created) {
  for (const directory of created.splice(0)) await rm(directory, { recursive: true, force: true });
}
