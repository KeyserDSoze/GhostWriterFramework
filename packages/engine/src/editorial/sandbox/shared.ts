import type { BookFileContent, BookStore } from "../../book/store.js";
import { SANDBOX_ACTORS, isSandboxId, requireSandboxManifest, sandboxManifestPath, type SandboxActor, type SandboxManifest } from "./manifest.js";
import { SandboxError, sandboxText } from "./texts.js";

/** What the parts of the sandbox share (not part of the public API): reading files at once, loading a manifest strictly, the checks of an act. */

/** Several files of a store at once (one request when the store reads many), by path; a file that does not exist is not in the map. */
export async function readFiles(store: Pick<BookStore, "read" | "readMany">, paths: readonly string[]): Promise<Map<string, BookFileContent>> {
  const unique = [...new Set(paths)];
  if (!unique.length) return new Map();
  const files = store.readMany ? await store.readMany(unique) : (await Promise.all(unique.map((path) => store.read(path)))).filter((file): file is BookFileContent => file !== null);
  return new Map(files.map((file) => [file.path, file]));
}

/** Refuses an id that is not a sandbox's, in the language asked. */
export function checkSandboxId(id: string, language?: string): void {
  if (!isSandboxId(id)) throw new SandboxError("invalid", sandboxText("invalid_id", language, String(id)));
}

/** The actor of an act (the author when not said); anyone else is refused. */
export function actorOf(value: unknown, language?: string): SandboxActor {
  if (value === undefined) return "author";
  const actor = SANDBOX_ACTORS.find((entry) => entry === value);
  if (!actor) throw new SandboxError("invalid", sandboxText("actor", language, String(value)));
  return actor;
}

/** The manifest of a sandbox with its hash, `null` when there is none; a manifest that cannot be read is refused (`unreadable`). */
export async function loadSandbox(store: Pick<BookStore, "read">, id: string, language?: string): Promise<{ manifest: SandboxManifest; hash: string } | null> {
  checkSandboxId(id, language);
  const file = await store.read(sandboxManifestPath(id));
  if (!file) return null;
  return { manifest: requireSandboxManifest(file.content, file.path, language), hash: file.hash };
}

/** The manifest of a sandbox with its hash; a sandbox that is not there is refused (`not_found`). */
export async function requireSandbox(store: Pick<BookStore, "read">, id: string, language?: string): Promise<{ manifest: SandboxManifest; hash: string }> {
  const loaded = await loadSandbox(store, id, language);
  if (!loaded) throw new SandboxError("not_found", sandboxText("not_found", language, id));
  return loaded;
}

/** The status of a sandbox in words. */
export function statusWord(manifest: Pick<SandboxManifest, "status">, language?: string): string {
  return sandboxText(`status_${manifest.status}`, language);
}

/** Refuses to change a sandbox that is set aside (archived, promoted, discarded): it is restored first. */
export function assertActive(manifest: SandboxManifest, language?: string): void {
  if (manifest.status !== "active") throw new SandboxError("not_active", sandboxText("not_active", language, manifest.title, statusWord(manifest, language)));
}
