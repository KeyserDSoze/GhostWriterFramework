import { BOOK_FILE } from "../book/paths.js";
import { loadBookSnapshot } from "../book/snapshot.js";
import type { BookFileEntry, BookStore } from "../book/store.js";
import { sha256Hex } from "../util/hash.js";
import { PROJECT_FILE, readProjectManifest } from "../project/manifest.js";
import { layoutTargetOf, type LayoutIssue, type LayoutPlan } from "./migrate.js";
import { rootedStore } from "./rooted-store.js";

export type LayoutVerificationCode =
  | "plan_not_executable"
  | "file_missing"
  | "content_changed"
  | "moved_content_changed"
  | "edit_differs_from_plan"
  | "book_changed_beyond_uid"
  | "unexplained_path"
  | "project_missing"
  | "project_manifest_invalid"
  | "project_entity_missing"
  | "digest_mismatch"
  | "snapshot_mismatch"
  | "snapshot_unreadable";

export interface LayoutVerification {
  ok: boolean;
  problems: LayoutIssue<LayoutVerificationCode>[];
  /** Files that now live under the entity's root. */
  moved: number;
  /** Paths the plan wrote (created or edited) and that are there. */
  edited: string[];
  /** Files that stayed where they were. */
  stayed: number;
  /** Top-level names the layout does not know (they stayed). */
  unknown: string[];
  /** SHA-256 over the entity's files before (path relative to the entity, content hash; `book.md` without its uid line) and after: equal when nothing was lost. */
  digestBefore: string;
  digestAfter: string;
}

/** `book.md` without the line `uid: …` of its frontmatter, to compare a book before and after it was given its uid. */
export function withoutBookUid(raw: string): string {
  const match = /^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)(\r?\n---)/.exec(raw);
  if (!match) return raw;
  const head = match[2].replace(/^uid:[^\r\n]*(?:\r?\n|$)/m, "");
  return `${match[1]}${head}${match[3]}${raw.slice(match[0].length)}`;
}

async function digestOf(lines: string[]): Promise<string> {
  return sha256Hex(lines.sort().join("\n"));
}

async function entityHash(store: BookStore, entry: BookFileEntry, relative: string): Promise<string> {
  if (relative !== BOOK_FILE) return entry.hash;
  const file = await store.read(entry.path);
  return file ? sha256Hex(withoutBookUid(file.content)) : entry.hash;
}

function plain(value: unknown): string {
  return JSON.stringify(value, (key, item) => (item instanceof Map ? [...item.entries()].sort(([a], [b]) => String(a).localeCompare(String(b))) : item));
}

/**
 * The checker of a migration: the book (or saga) after must be the book before, modulo paths and the one `uid` line. `before` and `after` are the
 * repository before and after (the unrooted stores; a host that has binary files lists them with their blob hash). Every path before is accounted for
 * exactly once (moved under the root with the same hash, kept where it was with the same hash, or one of the plan's edits with exactly the plan's content;
 * `book.md` may only gain its uid); no path after is unexplained; `project.md` reads as a manifest that lists the entity; and the entity's snapshot and
 * digest are equal. It never throws for a bad migration: it says what is wrong.
 */
export async function verifyLayoutMigration(input: { before: BookStore; after: BookStore; plan: LayoutPlan }): Promise<LayoutVerification> {
  const { before, after, plan } = input;
  const problems: LayoutIssue<LayoutVerificationCode>[] = [];
  const say = (code: LayoutVerificationCode, message: string, path?: string) => problems.push({ code, message, ...(path !== undefined ? { path } : {}) });
  const beforeEntries = await before.list();
  const afterEntries = await after.list();
  const afterMap = new Map(afterEntries.map((entry) => [entry.path, entry]));
  const result = (extra: Partial<LayoutVerification> = {}): LayoutVerification => ({ ok: problems.length === 0, problems, moved: 0, edited: [], stayed: 0, unknown: plan.unknown, digestBefore: "", digestAfter: "", ...extra });

  if (plan.status !== "migrate" || !plan.entity) {
    say("plan_not_executable", `the plan is ${plan.status}: there is nothing to verify`);
    return result();
  }
  const entity = plan.entity;
  const writes = new Map(plan.writes.map((write) => [write.path, write]));
  const explained = new Set<string>();
  let moved = 0;
  let stayed = 0;
  const entityBefore: string[] = [];

  for (const entry of beforeEntries) {
    const target = layoutTargetOf(plan, entry.path);
    explained.add(target);
    const now = afterMap.get(target);
    const isMove = target !== entry.path;
    if (isMove) entityBefore.push(`${target.slice(entity.root.length + 1)}\t${await entityHash(before, entry, target.slice(entity.root.length + 1))}`);
    if (!now) {
      say("file_missing", `«${entry.path}» is not in the repository after the migration (expected at «${target}»)`, entry.path);
      continue;
    }
    if (isMove) moved += 1;
    else stayed += 1;
    const write = writes.get(target);
    if (write && write.kind === "edit") {
      if (now.hash !== (await sha256Hex(write.content))) say("edit_differs_from_plan", `«${target}» is not what the plan wrote`, target);
      if (target === `${entity.root}/${BOOK_FILE}`) {
        const [oldFile, newFile] = [await before.read(entry.path), await after.read(target)];
        if (oldFile && newFile && withoutBookUid(oldFile.content) !== withoutBookUid(newFile.content)) say("book_changed_beyond_uid", "book.md changed in more than its uid", target);
      }
    } else if (now.hash !== entry.hash) {
      say(isMove ? "moved_content_changed" : "content_changed", `«${target}» has other content than «${entry.path}» had`, target);
    }
  }
  for (const write of plan.writes) if (write.kind === "create") explained.add(write.path);
  for (const entry of afterEntries) if (!explained.has(entry.path)) say("unexplained_path", `«${entry.path}» is in the repository after the migration and the plan does not explain it`, entry.path);

  const project = await after.read(PROJECT_FILE);
  if (!project) say("project_missing", "project.md is not in the repository after the migration", PROJECT_FILE);
  else {
    const { manifest, problems: reading } = readProjectManifest(project.content);
    if (!manifest) say("project_manifest_invalid", `project.md cannot be read: ${reading.join("; ")}`, PROJECT_FILE);
    else if (![...manifest.books, ...manifest.sagas].some((item) => item.uid === entity.uid && item.folder === entity.folder)) say("project_entity_missing", `project.md does not list ${entity.uid} in ${entity.folder}`, PROJECT_FILE);
  }

  const entityAfter: string[] = [];
  const prefix = `${entity.root}/`;
  for (const entry of afterEntries) {
    if (!entry.path.startsWith(prefix)) continue;
    const relative = entry.path.slice(prefix.length);
    entityAfter.push(`${relative}\t${await entityHash(after, entry, relative)}`);
  }
  const digestBefore = await digestOf(entityBefore);
  const digestAfter = await digestOf(entityAfter);
  if (digestBefore !== digestAfter) say("digest_mismatch", "the files of the entity are not the same before and after (modulo paths and the uid)");

  try {
    const beforeSnapshot = await loadBookSnapshot(before);
    try {
      const afterSnapshot = await loadBookSnapshot(rootedStore(after, entity.root));
      const normalise = (snapshot: typeof beforeSnapshot) => {
        const { files: _files, outline: _outline, book, ...rest } = snapshot;
        const { uid: _uid, ...info } = book;
        return plain({ ...rest, book: info });
      };
      if (normalise(beforeSnapshot) !== normalise(afterSnapshot)) say("snapshot_mismatch", "the snapshot of the book is not the same before and after");
    } catch (error) {
      say("snapshot_unreadable", `the book after the migration cannot be read: ${error instanceof Error ? error.message : String(error)}`);
    }
  } catch (error) {
    say("snapshot_unreadable", `the book before the migration cannot be read: ${error instanceof Error ? error.message : String(error)}`);
  }

  return result({ moved, stayed, edited: plan.writes.filter((write) => afterMap.has(write.path)).map((write) => write.path), digestBefore, digestAfter });
}
