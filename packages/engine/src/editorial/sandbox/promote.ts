import { isSafeBookPath } from "../../book/paths.js";
import type { BookFileChange, BookStore } from "../../book/store.js";
import { applyChangeSet } from "../changes/apply.js";
import { CHANGESET_MAX_ITEMS, createChangeSet, hasBlockingValidation, type ChangeSetApproval, type ChangeSetItem, type ChangeSetValidation, type EditorialChangeSet } from "../changes/changeset.js";
import { validateChangeSet } from "../changes/validate.js";
import { isSandboxPath, sandboxManifestChange, sandboxOverlayPath, withSandboxHistory, type SandboxActor, type SandboxManifest } from "./manifest.js";
import { sandboxReservedReason, type SandboxReservedReason } from "./diff.js";
import { actorOf, assertActive, readFiles, requireSandbox } from "./shared.js";
import { SandboxError, sandboxText } from "./texts.js";

/**
 * Promoting a part of a sandbox into the book, and confirming the sandbox's version of a file over a book that moved (rebase). A promotion is a
 * ChangeSet of the chosen files only (each made on the book's file as it is now, writing the sandbox's version or deleting it), validated like
 * any ChangeSet (locked decisions, frozen chapters, deletions: no approval of a ChangeSet overrides a lock) and applied in ONE commit with the
 * archive of what it replaces and the sandbox's record of the promotion. A choice is promoted whole or not at all: when any chosen file cannot be
 * promoted (the sandbox's own work or memory, no difference, a conflict) nothing is, and every refusal says why — files of one alternative
 * depend on each other, and half of them would not be the alternative the author chose.
 */

const REFUSAL_TEXT: Record<SandboxReservedReason, "reserved_editorial" | "reserved_memory" | "reserved_history" | "reserved_machinery"> = {
  editorial: "reserved_editorial",
  memory: "reserved_memory",
  history: "reserved_history",
  machinery: "reserved_machinery",
};

/** How a promotion is made: when, by the author, with which approvals (to delete, to touch a frozen chapter), and what the caller already knows. */
export interface PromoteSandboxOptions {
  now: Date;
  /** Only the author promotes an alternative into the book. */
  by: "author";
  approvals?: readonly ChangeSetApproval[];
  /** `bible/decisions.md` as it is now; absent: read from the book. */
  decisionsContent?: string | null;
  /** Which chapters are frozen, by the slug of their folder; absent: read from their chapter.md. */
  frozen?: ReadonlyMap<string, boolean>;
  language?: string;
  /** Close the sandbox with the promotion: its status becomes `promoted` (read-only until restored). */
  close?: boolean;
}

/** Why a file (or the promotion, without a path) was refused: the code (`reserved`, `unsafe_path`, `no_difference`, `conflict`, or a validation's) and a sentence for the author. */
export interface SandboxPromotionRefusal {
  path?: string;
  code: string;
  message: string;
}

/** How a promotion ended; only `promoted` wrote anything (in one commit). */
export interface PromoteSandboxResult {
  status: "promoted" | "refused" | "conflict" | "failed";
  promoted: string[];
  refused: SandboxPromotionRefusal[];
  validations: ChangeSetValidation[];
  changeset?: EditorialChangeSet;
  revision?: string;
  /** The archive of what it replaced (`history/changesets/<id>.json`). */
  archive?: string;
  /** The sandbox after the promotion. */
  manifest?: SandboxManifest;
  /** What happened, for the author, when nothing was promoted. */
  message?: string;
}

/**
 * Promotes the chosen files of a sandbox into the book through a ChangeSet (see the module): only those paths, never the sandbox's own work or
 * memory (`editorial/**`, `bible/ideas.yml`, `history/**`, `autopilot/**`), never a file the book changed since the sandbox took it unless the
 * author rebased it. The sandbox records the promotion (the paths and the ChangeSet) and from then on each promoted file forks from what the
 * book now has. Refused outright (`SandboxError`) for a sandbox that is not there, cannot be read or is not active.
 */
export async function promoteSandboxFiles(store: BookStore, id: string, paths: readonly string[], options: PromoteSandboxOptions): Promise<PromoteSandboxResult> {
  const language = options.language;
  const { manifest, hash } = await requireSandbox(store, id, language);
  assertActive(manifest, language);
  const chosen = [...new Set(paths)];
  if (!chosen.length) throw new SandboxError("invalid", sandboxText("no_paths", language));
  if (chosen.length > CHANGESET_MAX_ITEMS) throw new SandboxError("invalid", sandboxText("too_many_paths", language, CHANGESET_MAX_ITEMS));

  const refused: SandboxPromotionRefusal[] = [];
  const candidates: string[] = [];
  for (const path of chosen) {
    if (!isSafeBookPath(path) || isSandboxPath(path)) refused.push({ path, code: "unsafe_path", message: sandboxText("unsafe_path", language, path) });
    else {
      const reserved = sandboxReservedReason(path);
      if (reserved) refused.push({ path, code: "reserved", message: sandboxText(REFUSAL_TEXT[reserved], language, path) });
      else candidates.push(path);
    }
  }
  const files = await readFiles(store, candidates.flatMap((path) => [sandboxOverlayPath(id, path), path]));
  const deleted = new Set(manifest.deleted);
  const items: Array<Pick<ChangeSetItem, "path" | "before_hash" | "after">> = [];
  const forks = new Map<string, string | null>();
  for (const path of candidates) {
    const own = files.get(sandboxOverlayPath(id, path));
    const activeHash = files.get(path)?.hash ?? null;
    const sandboxHash = deleted.has(path) ? null : own ? own.hash : undefined;
    if (sandboxHash === undefined || sandboxHash === activeHash) {
      refused.push({ path, code: "no_difference", message: sandboxText("no_difference", language, path) });
      continue;
    }
    const fork = manifest.base.get(path);
    if (fork === undefined || fork !== activeHash) {
      refused.push({ path, code: "conflict", message: sandboxText("conflict", language, path) });
      continue;
    }
    items.push({ path, before_hash: activeHash, after: deleted.has(path) || !own ? null : own.content });
    forks.set(path, sandboxHash);
  }
  if (refused.length) return { status: "refused", promoted: [], refused, validations: [], message: sandboxText("promotion_refused", language, refused.length) };

  const changeset: EditorialChangeSet = {
    ...createChangeSet({ title: sandboxText("changeset_title", language, manifest.title), reason: sandboxText("changeset_reason", language, items.length, id), items }),
    extra: { sandbox: id },
  };
  const validations = await validateChangeSet(store, changeset, { approvals: options.approvals, language, ...(options.decisionsContent !== undefined ? { decisionsContent: options.decisionsContent } : {}), ...(options.frozen ? { frozen: options.frozen } : {}) });
  if (hasBlockingValidation(validations)) return refusedBy(validations, changeset, language);

  // The sandbox's record goes in the commit of the ChangeSet: the promotion and its record are written together, or neither is.
  const at = options.now.toISOString();
  const base = new Map(manifest.base);
  for (const [path, fork] of forks) base.set(path, fork);
  const next = withSandboxHistory({ ...manifest, base, ...(options.close ? { status: "promoted" as const } : {}) }, { action: "promoted", at, by: options.by, paths: items.map((item) => item.path), changeSet: changeset.id, ...(options.close ? { closed: true } : {}) });
  const record: BookFileChange = sandboxManifestChange(next, { hash });
  const withRecord: BookStore = {
    list: () => store.list(),
    read: (path) => store.read(path),
    ...(store.readMany ? { readMany: (wanted: string[]) => store.readMany!(wanted) } : {}),
    commit: (changes, message) => store.commit([...changes, record], message),
  };
  const applied = await applyChangeSet(withRecord, changeset, { now: options.now, by: "author", approvals: options.approvals, language, message: `Sandbox ${id}: ${items.length} file(s) promoted` });
  switch (applied.status) {
    case "applied":
      return { status: "promoted", promoted: items.map((item) => item.path), refused: [], validations: applied.validations, changeset: applied.changeset, ...(applied.revision ? { revision: applied.revision } : {}), archive: applied.archive, manifest: next };
    case "refused":
      return refusedBy(applied.validations, applied.changeset, language);
    case "conflict":
      return { status: "conflict", promoted: [], refused: [{ ...(applied.path ? { path: applied.path } : {}), code: "conflict", message: sandboxText("promotion_conflict", language) }], validations: [], changeset: applied.changeset, message: sandboxText("promotion_conflict", language) };
    case "failed":
      return { status: "failed", promoted: [], refused: [], validations: [], changeset: applied.changeset, message: sandboxText("promotion_failed", language, applied.message) };
  }
}

function refusedBy(validations: ChangeSetValidation[], changeset: EditorialChangeSet, language: string | undefined): PromoteSandboxResult {
  const blocking = validations.filter((validation) => validation.severity === "blocking");
  return {
    status: "refused",
    promoted: [],
    refused: blocking.map((validation) => ({ ...(validation.path ? { path: validation.path } : {}), code: validation.code, message: validation.message })),
    validations,
    changeset,
    message: sandboxText("promotion_refused", language, new Set(blocking.map((validation) => validation.path ?? "")).size),
  };
}

/** When and by whom a file is rebased. */
export interface RebaseSandboxOptions {
  now: Date;
  by?: SandboxActor;
  language?: string;
}

/**
 * The author confirms that the sandbox's version of a file stands over the book's file as it is now: the file forks from the book's hash now, so
 * it is no longer a conflict (no merge is invented: the sandbox's text is kept as it is). One commit of the manifest; `rebased: false` when the
 * file was not in conflict. A file the sandbox does not hold is refused (`not_in_sandbox`).
 */
export async function rebaseSandboxFile(store: BookStore, id: string, path: string, options: RebaseSandboxOptions): Promise<{ manifest: SandboxManifest; rebased: boolean }> {
  const language = options.language;
  const { manifest, hash } = await requireSandbox(store, id, language);
  assertActive(manifest, language);
  const by = actorOf(options.by, language);
  if (!isSafeBookPath(path) || isSandboxPath(path)) throw new SandboxError("unsafe_path", sandboxText("unsafe_path", language, path), path);
  const files = await readFiles(store, [sandboxOverlayPath(id, path), path]);
  if (!manifest.base.has(path) && !manifest.deleted.includes(path) && !files.has(sandboxOverlayPath(id, path))) throw new SandboxError("not_in_sandbox", sandboxText("not_in_sandbox", language, path), path);
  const activeHash = files.get(path)?.hash ?? null;
  const fork = manifest.base.get(path);
  if (fork === activeHash) return { manifest, rebased: false };
  const base = new Map(manifest.base).set(path, activeHash);
  const next = withSandboxHistory({ ...manifest, base }, { action: "rebased", at: options.now.toISOString(), by, path, ...(fork !== undefined ? { from: fork } : {}), to: activeHash });
  await store.commit([sandboxManifestChange(next, { hash })], `Sandbox ${id}: ${path} rebased on the book`);
  return { manifest: next, rebased: true };
}
