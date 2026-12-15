import { BOOK_FILE, isSafeBookPath } from "../book/paths.js";
import type { BookStore } from "../book/store.js";
import { parseMarkdown } from "../markdown/frontmatter.js";
import { isUid } from "../refs/refs.js";
import { SAGA_FILE, readSagaManifest } from "../saga/manifest.js";
import { BOOKS_DIRECTORY, PROJECT_FILE, SAGAS_DIRECTORY, newProjectManifest, projectRootOf, serializeProjectManifest, type ProjectEntityKind } from "../project/manifest.js";
import { classifyPath } from "./classify.js";
import { detectLayout } from "./detect.js";

/**
 * The plan that turns a schema-1 repository (the root is the book or the saga) into a schema-2 project (`project.md`, `books/book_001/…` or
 * `sagas/saga_001/…`). Pure: it reads the tree it is given (a list of paths, and the text of the few files it needs) and does no I/O, so every host (the
 * GitHub executor, the local-only executor, a CLI) executes the same plan and the same checker (`verifyLayoutMigration`) proves it.
 *
 * Deterministic (the same tree, `now` and uids give the same plan, every list sorted) and idempotent (the plan of a schema-2 tree is empty, `up_to_date`).
 * The migration is two commits: `move` (a pure rename of the book-level entries, plus the new `project.md`) and `identity` (the uid in `book.md`, the reader's
 * root). A plan with a refusal moves nothing: its `moves`, `splits`, `writes` and `commits` are empty; `stay` and `unknown` still say what the tree holds.
 */
export const LAYOUT_ENTITY_FOLDERS = { book: "book_001", saga: "saga_001" } as const;
/** Default size from which a file is reported, and from which the plan is refused (GitHub's own limit for a blob). */
export const LAYOUT_WARN_FILE_BYTES = 25 * 1024 * 1024;
export const LAYOUT_MAX_FILE_BYTES = 100 * 1024 * 1024;

export type LayoutRefusalCode =
  | "unsafe_path"
  | "project_unreadable"
  | "project_newer_schema"
  | "no_entity"
  | "book_unreadable"
  | "book_uid_invalid"
  | "saga_manifest_unreadable"
  | "target_in_use"
  | "case_collision"
  | "lfs_tracked"
  | "file_too_large";

export type LayoutWarningCode =
  | "unknown_entry"
  | "gitattributes_not_rewritten"
  | "reader_config_unrecognised"
  | "large_file"
  | "book_untitled"
  | "saga_manifest_problems";

/** A thing the plan says, with a stable code (a host translates by code; the message is English, for logs). */
export interface LayoutIssue<Code extends string = string> {
  code: Code;
  message: string;
  path?: string;
}

export interface LayoutMove {
  /** A top-level name of the repository. */
  from: string;
  /** `books/book_001/<from>`. */
  to: string;
  type: "blob" | "tree";
}

export interface LayoutSplit {
  folder: string;
  /** Full repository paths that move into the entity (`scripts/001/scene.md`). */
  toBook: string[];
  /** Full repository paths that stay (`scripts/build_manuscript.py`). */
  stay: string[];
}

export interface LayoutWrite {
  /** The path after the migration (`project.md`, `books/book_001/book.md`, `reader/.env`). */
  path: string;
  kind: "create" | "edit";
  commit: "move" | "identity";
  reason: string;
  /** The whole new content of the file. */
  content: string;
}

export interface LayoutCommit {
  id: "move" | "identity";
  message: string;
}

export interface LayoutPlan {
  /** `migrate`: execute it. `up_to_date`: the tree is schema 2, nothing to do. `refused`: something blocks it (see `refusals`). */
  status: "migrate" | "up_to_date" | "refused";
  schema: 1;
  target: 2;
  entity: { kind: ProjectEntityKind; folder: string; root: string; uid: string; title: string } | null;
  moves: LayoutMove[];
  splits: LayoutSplit[];
  /** Top-level names that stay as they are (the repository's tooling). */
  stay: string[];
  /** Top-level names the layout does not know: they stay and are reported, never moved. */
  unknown: string[];
  writes: LayoutWrite[];
  commits: LayoutCommit[];
  warnings: LayoutIssue<LayoutWarningCode>[];
  refusals: LayoutIssue<LayoutRefusalCode>[];
  counts: { files: number; bytes: number | null; topLevelEntries: number; moved: number; stayed: number; unknown: number; edited: number };
}

export interface LayoutPlanInput {
  /** Every path of the repository tree, binaries included. */
  paths: readonly string[];
  /** Sizes in bytes, for the paths that are known. */
  sizes?: ReadonlyMap<string, number>;
  /** The text of a file (`null`: not there or not text). Asked for `book.md`, `saga.md`, `project.md`, `.gitattributes` and the reader's configuration only. */
  read(path: string): string | null;
  now: Date;
  newUid(kind: "book" | "saga" | "project"): string;
  options?: { warnFileBytes?: number; maxFileBytes?: number };
}

const READER_ROOT_PATCHES: Array<{ path: string; pattern: RegExp; current: readonly string[]; replace(match: RegExpExecArray, root: string): string }> = [
  { path: "reader/.env", pattern: /^(NARRARIUM_BOOK_ROOT=)[ \t]*(["']?)([^\r\n"']*)\2[ \t]*(?=\r?$)/m, current: ["..", "../"], replace: (match, root) => `${match[1]}../${root}` },
  { path: "reader/scripts/book-config.mjs", pattern: /(defaultBookRoot\s*=\s*)(["'])([^"'\r\n]*)\2/, current: ["..", "../"], replace: (match, root) => `${match[1]}${match[2]}../${root}${match[2]}` },
  { path: "reader/src/lib/book-config.ts", pattern: /(defaultBookRoot\s*=\s*)(["'])([^"'\r\n]*)\2/, current: ["..", "../"], replace: (match, root) => `${match[1]}${match[2]}../${root}${match[2]}` },
  { path: ".github/workflows/deploy-reader-pages.yml", pattern: /^([ \t]*NARRARIUM_BOOK_ROOT:[ \t]*)(["']?)([^\r\n"'#]*?)\2[ \t]*(?=\r?$)/m, current: [".", "./"], replace: (match, root) => `${match[1]}../${root}` },
];

/** `raw` (the `book.md`) with `uid: <uid>` as its first key; every other byte kept. An empty `uid:` is filled in place. */
export function withBookUid(raw: string, uid: string): string {
  const eol = /^\uFEFF?---\r\n/.test(raw) ? "\r\n" : "\n";
  const open = /^(\uFEFF?---[ \t]*\r?\n)/.exec(raw);
  if (!open) return raw;
  const frontmatterEnd = raw.indexOf(`${eol}---`, open[0].length - eol.length);
  const head = raw.slice(0, frontmatterEnd < 0 ? raw.length : frontmatterEnd);
  const empty = /^uid:[ \t]*(?:""|'')?[ \t]*(?:#[^\r\n]*)?(?=\r?$)/m.exec(head);
  if (empty) return `${raw.slice(0, empty.index)}uid: ${uid}${raw.slice(empty.index + empty[0].length)}`;
  return `${open[1]}uid: ${uid}${eol}${raw.slice(open[1].length)}`;
}

function issue<Code extends string>(code: Code, message: string, path?: string): LayoutIssue<Code> {
  return { code, message, ...(path !== undefined ? { path } : {}) };
}

function empty(status: LayoutPlan["status"], paths: readonly string[], refusals: LayoutIssue<LayoutRefusalCode>[] = [], stay: string[] = [], unknown: string[] = [], warnings: LayoutIssue<LayoutWarningCode>[] = []): LayoutPlan {
  return {
    status,
    schema: 1,
    target: 2,
    entity: null,
    moves: [],
    splits: [],
    stay,
    unknown,
    writes: [],
    commits: [],
    warnings,
    refusals,
    counts: { files: paths.length, bytes: null, topLevelEntries: new Set(paths.map((path) => path.split("/")[0])).size, moved: 0, stayed: 0, unknown: 0, edited: 0 },
  };
}

const byText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

export function planLayoutMigration(input: LayoutPlanInput): LayoutPlan {
  const paths = [...new Set(input.paths)].sort(byText);
  const pathSet = new Set(paths);
  const refusals: LayoutIssue<LayoutRefusalCode>[] = [];
  const warnings: LayoutIssue<LayoutWarningCode>[] = [];

  for (const path of paths) {
    if (!isSafeBookPath(path)) refusals.push(issue("unsafe_path", `«${path}» is not a safe repository path`, path));
  }
  if (refusals.length) return empty("refused", paths, refusals);

  if (pathSet.has(PROJECT_FILE)) {
    const layout = detectLayout(input.read, pathSet);
    if (layout.schema === 2) return empty("up_to_date", paths);
    if (layout.schema === "unsupported") {
      const newer = layout.reason === "newer_schema";
      return empty("refused", paths, [issue(newer ? "project_newer_schema" : "project_unreadable", `project.md cannot be used: ${layout.problems.join("; ")}`, PROJECT_FILE)]);
    }
  }

  // The entity: the book, or the saga when book.md says kind: saga (or there is only a saga.md).
  const bookRaw = pathSet.has(BOOK_FILE) ? input.read(BOOK_FILE) : null;
  const bookDocument = bookRaw === null ? null : parseMarkdown(bookRaw);
  const kind: ProjectEntityKind = (typeof bookDocument?.frontmatter.kind === "string" && bookDocument.frontmatter.kind.trim().toLowerCase() === "saga") || (!pathSet.has(BOOK_FILE) && pathSet.has(SAGA_FILE)) ? "saga" : "book";
  let entity: NonNullable<LayoutPlan["entity"]> | null = null;
  let existingBookUid: string | undefined;
  let language = "en";
  if (!pathSet.has(BOOK_FILE) && !pathSet.has(SAGA_FILE)) {
    refusals.push(issue("no_entity", "the repository has neither a book.md nor a saga.md at its root: it is not a book or a saga"));
  } else if (pathSet.has(BOOK_FILE) && (bookDocument === null || !bookDocument.hasFrontmatter || bookDocument.error)) {
    refusals.push(issue("book_unreadable", `book.md cannot be read whole${bookDocument === null ? "" : bookDocument.error ? `: ${bookDocument.error}` : ": it has no frontmatter"}`, BOOK_FILE));
  } else {
    const frontmatter = bookDocument?.frontmatter ?? {};
    const rawLanguage = frontmatter.language;
    if (typeof rawLanguage === "string" && rawLanguage.trim()) language = rawLanguage.trim();
    let title = typeof frontmatter.title === "string" ? frontmatter.title.trim() : "";
    let uid = "";
    if (kind === "book") {
      const rawUid = frontmatter.uid;
      if (typeof rawUid === "string" && rawUid.trim()) {
        if (isUid(rawUid.trim(), "book")) existingBookUid = rawUid.trim();
        else refusals.push(issue("book_uid_invalid", `book.md has the uid «${rawUid}», which is not a book uid (bk-…)`, BOOK_FILE));
      } else if (rawUid !== undefined && rawUid !== null && typeof rawUid !== "string") {
        refusals.push(issue("book_uid_invalid", "book.md has a uid that is not text", BOOK_FILE));
      }
      uid = existingBookUid ?? input.newUid("book");
    } else {
      const sagaRaw = pathSet.has(SAGA_FILE) ? input.read(SAGA_FILE) : null;
      const saga = readSagaManifest(sagaRaw);
      if (sagaRaw === null || !isUid(saga.value.uid, "saga")) {
        refusals.push(issue("saga_manifest_unreadable", `saga.md cannot be used: ${saga.problems.join("; ") || "it is missing"}`, SAGA_FILE));
      } else {
        uid = saga.value.uid;
        title = title || saga.value.title;
        if (saga.problems.length) warnings.push(issue("saga_manifest_problems", `saga.md has problems the migration does not touch: ${saga.problems.join("; ")}`, SAGA_FILE));
      }
    }
    if (!title) {
      title = kind === "saga" ? "Untitled saga" : "Untitled book";
      warnings.push(issue("book_untitled", `book.md has no title: the project is named «${title}»`, BOOK_FILE));
    }
    const folder = LAYOUT_ENTITY_FOLDERS[kind];
    entity = { kind, folder, root: projectRootOf(kind, folder), uid, title };
  }

  // Classification of every path by its top-level name; `scripts/` by file.
  const moveNames = new Set<string>();
  const stayNames = new Set<string>();
  const unknownNames = new Set<string>();
  const topIsTree = new Set<string>();
  const scriptsToBook: string[] = [];
  const scriptsStay: string[] = [];
  const target = new Map<string, string>();
  const root = entity?.root ?? projectRootOf(kind, LAYOUT_ENTITY_FOLDERS[kind]);
  for (const path of paths) {
    const { level, entry } = classifyPath(path);
    if (path.includes("/")) topIsTree.add(entry);
    if (entry === "scripts" && path.includes("/")) {
      (level === "book" ? scriptsToBook : scriptsStay).push(path);
      target.set(path, level === "book" ? `${root}/${path}` : path);
      continue;
    }
    if (level === "book") moveNames.add(entry);
    else if (level === "project") stayNames.add(entry);
    else unknownNames.add(entry);
    target.set(path, level === "book" ? `${root}/${path}` : path);
  }
  if (scriptsStay.length) stayNames.add("scripts");
  if (scriptsToBook.length && !scriptsStay.length) moveNames.add("scripts");
  const split = scriptsToBook.length > 0 && scriptsStay.length > 0;
  if (split) moveNames.delete("scripts");

  const unknown = [...unknownNames].sort(byText);
  for (const name of unknown) warnings.push(issue("unknown_entry", `«${name}» is not part of the book layout: it stays where it is`, name));

  // Conflicts.
  for (const path of paths) {
    const top = path.split("/")[0];
    if (top.toLowerCase() === BOOKS_DIRECTORY || top.toLowerCase() === SAGAS_DIRECTORY) refusals.push(issue("target_in_use", `«${path}» is under ${top}/, which the project layout uses for its folders`, path));
  }
  const folded = new Map<string, string[]>();
  for (const final of [...target.values(), PROJECT_FILE]) {
    const key = final.normalize("NFC").toLowerCase();
    const holders = folded.get(key) ?? [];
    if (!holders.includes(final)) holders.push(final);
    folded.set(key, holders);
  }
  for (const holders of [...folded.values()].filter((list) => list.length > 1).sort((left, right) => byText(left[0], right[0]))) {
    refusals.push(issue("case_collision", `${holders.map((path) => `«${path}»`).join(" and ")} differ only by letter case: they cannot live in one folder on every system`, holders[0]));
  }
  const attributes = pathSet.has(".gitattributes") ? input.read(".gitattributes") : null;
  if (pathSet.has(".gitattributes")) {
    if (attributes !== null && /filter\s*=\s*lfs/i.test(attributes)) {
      refusals.push(issue("lfs_tracked", ".gitattributes tracks files with Git LFS: its patterns would stop matching the moved files", ".gitattributes"));
    } else warnings.push(issue("gitattributes_not_rewritten", ".gitattributes stays at the root and its patterns are not rewritten", ".gitattributes"));
  }
  const warnBytes = input.options?.warnFileBytes ?? LAYOUT_WARN_FILE_BYTES;
  const maxBytes = input.options?.maxFileBytes ?? LAYOUT_MAX_FILE_BYTES;
  for (const path of paths) {
    const size = input.sizes?.get(path);
    if (size === undefined) continue;
    if (size > maxBytes) refusals.push(issue("file_too_large", `«${path}» is ${size} bytes, over the limit of ${maxBytes}`, path));
    else if (size >= warnBytes) warnings.push(issue("large_file", `«${path}» is ${size} bytes`, path));
  }

  const stay = [...stayNames].sort(byText);
  if (refusals.length || !entity) {
    const plan = empty("refused", paths, refusals, stay, unknown, warnings);
    return { ...plan, counts: { ...plan.counts, unknown: paths.filter((path) => unknownNames.has(path.split("/")[0])).length } };
  }

  const moves: LayoutMove[] = [...moveNames].sort(byText).map((from) => ({ from, to: `${entity.root}/${from}`, type: topIsTree.has(from) ? "tree" : "blob" }));
  const splits: LayoutSplit[] = split ? [{ folder: "scripts", toBook: scriptsToBook, stay: scriptsStay }] : [];

  const writes: LayoutWrite[] = [];
  const manifest0 = newProjectManifest({ title: entity.title, language, uid: input.newUid("project") });
  const added = (kind === "book" ? addItem : addSaga)(manifest0, entity, input.now);
  writes.push({ path: PROJECT_FILE, kind: "create", commit: "move", reason: "the manifest of the project", content: serializeProjectManifest(added) });
  if (kind === "book" && existingBookUid === undefined && bookRaw !== null) {
    writes.push({ path: `${entity.root}/${BOOK_FILE}`, kind: "edit", commit: "identity", reason: "the book gets its uid", content: withBookUid(bookRaw, entity.uid) });
  }
  if (pathSet.has("reader/.env") || pathSet.has("reader/scripts/book-config.mjs") || pathSet.has("reader/src/lib/book-config.ts") || pathSet.has(".github/workflows/deploy-reader-pages.yml")) {
    for (const patch of READER_ROOT_PATCHES) {
      if (!pathSet.has(patch.path)) continue;
      const raw = input.read(patch.path);
      const match = raw === null ? null : patch.pattern.exec(raw);
      if (raw === null || !match) continue;
      const value = match[3].trim();
      if (!patch.current.includes(value)) {
        warnings.push(issue("reader_config_unrecognised", `${patch.path} points the reader at «${value}»: it is not changed, set it to ../${entity.root}`, patch.path));
        continue;
      }
      writes.push({ path: patch.path, kind: "edit", commit: "identity", reason: "the reader's root", content: raw.slice(0, match.index) + patch.replace(match, entity.root) + raw.slice(match.index + match[0].length) });
    }
  }
  writes.sort((left, right) => (left.commit === right.commit ? byText(left.path, right.path) : left.commit === "move" ? -1 : 1));

  const noun = kind === "book" ? "book" : "saga";
  const commits: LayoutCommit[] = [{ id: "move", message: `Narrarium: move the ${noun} into ${entity.root} (layout 2)` }];
  if (writes.some((write) => write.commit === "identity")) commits.push({ id: "identity", message: `Narrarium: give the ${noun} its identity and the reader its root` });

  const movedFiles = paths.filter((path) => target.get(path) !== path).length;
  const sizes = input.sizes;
  return {
    status: "migrate",
    schema: 1,
    target: 2,
    entity,
    moves,
    splits,
    stay,
    unknown,
    writes,
    commits,
    warnings,
    refusals,
    counts: {
      files: paths.length,
      bytes: sizes && paths.every((path) => sizes.has(path)) ? paths.reduce((sum, path) => sum + (sizes.get(path) ?? 0), 0) : null,
      topLevelEntries: new Set(paths.map((path) => path.split("/")[0])).size,
      moved: movedFiles,
      stayed: paths.filter((path) => target.get(path) === path && !unknownNames.has(path.split("/")[0])).length,
      unknown: paths.filter((path) => unknownNames.has(path.split("/")[0])).length,
      edited: writes.filter((write) => write.kind === "edit").length,
    },
  };
}

function addItem(manifest: ReturnType<typeof newProjectManifest>, entity: NonNullable<LayoutPlan["entity"]>, now: Date) {
  return { ...manifest, books: [{ uid: entity.uid, folder: entity.folder, title: entity.title, addedAt: now.toISOString() }] };
}

function addSaga(manifest: ReturnType<typeof newProjectManifest>, entity: NonNullable<LayoutPlan["entity"]>, now: Date) {
  return { ...manifest, sagas: [{ uid: entity.uid, folder: entity.folder, title: entity.title, addedAt: now.toISOString() }] };
}

/** Where a path of the schema-1 tree is after the plan: under the entity's root, or where it was. Only for a plan to `migrate`. */
export function layoutTargetOf(plan: LayoutPlan, path: string): string {
  if (plan.status !== "migrate" || !plan.entity) return path;
  for (const split of plan.splits) {
    if (split.toBook.includes(path)) return `${plan.entity.root}/${path}`;
    if (split.stay.includes(path)) return path;
  }
  const top = path.split("/")[0];
  return plan.moves.some((move) => move.from === top && (move.type === "tree" ? path !== top : path === top)) ? `${plan.entity.root}/${path}` : path;
}

/** The tree after both commits of the plan, over text files (a test double of what an executor does). */
export function applyLayoutPlanToFiles(files: Readonly<Record<string, string>>, plan: LayoutPlan): Record<string, string> {
  if (plan.status !== "migrate") return { ...files };
  const out: Record<string, string> = {};
  for (const [path, content] of Object.entries(files)) out[layoutTargetOf(plan, path)] = content;
  for (const write of plan.writes) out[write.path] = write.content;
  return Object.fromEntries(Object.entries(out).sort(([left], [right]) => byText(left, right)));
}

/** The planner's input from a store: its text files, with sizes when the store lists them. Binary files are not in a store: pass them in `extraPaths`. */
export async function layoutPlanInputFromStore(store: BookStore, rest: Pick<LayoutPlanInput, "now" | "newUid" | "options">, extra: { paths?: readonly string[]; sizes?: ReadonlyMap<string, number> } = {}): Promise<LayoutPlanInput> {
  const entries = await store.list();
  const wanted = new Set([BOOK_FILE, SAGA_FILE, PROJECT_FILE, ".gitattributes", ...READER_ROOT_PATCHES.map((patch) => patch.path)]);
  const contents = new Map<string, string>();
  for (const entry of entries) if (wanted.has(entry.path)) contents.set(entry.path, (await store.read(entry.path))?.content ?? "");
  const sizes = new Map<string, number>(extra.sizes ?? []);
  for (const entry of entries) if (entry.size !== undefined) sizes.set(entry.path, entry.size);
  return { paths: [...entries.map((entry) => entry.path), ...(extra.paths ?? [])], sizes, read: (path) => contents.get(path) ?? null, ...rest };
}
