import { BIBLE_DECISIONS_FILE, decisionConflictText, decisionConflicts, readBibleDecisions, type ChangedFile } from "../../book/bible.js";
import { chapterBodyDigest, parseChapterFreeze, sceneBodyDigest } from "../../book/freeze.js";
import { assertSafeBookPath, parseChapterFilePath, parseOutlineChapterPath, parseParagraphFilePath } from "../../book/paths.js";
import { parseMarkdown } from "../../markdown/frontmatter.js";
import { isItalian } from "../../util/text.js";
import {
  CHANGESET_ARCHIVE_DIRECTORY,
  CHANGESET_MAX_ITEMS,
  CHANGESET_SELF,
  CHANGESETS_DIRECTORY,
  isChangeSetRepo,
  type ChangeSetApproval,
  type ChangeSetItem,
  type ChangeSetValidation,
  type ChangeSetValidationSeverity,
  type EditorialChangeSet,
} from "./changeset.js";

/**
 * The checks a ChangeSet passes before it is applied, deterministic (no model decides them): every item still finds the content it was made on
 * (`stale`), every path is a safe path of the book and none is the machinery's own (`unsafe_path`, `reserved_path`), no locked decision is
 * contradicted (`locked_decision`: never overridable by an approval of a ChangeSet, only the author unlocks, in the Bible), the text of a frozen
 * chapter is touched only with the author's `frozen` approval (`frozen_chapter`, `frozen_record`), an entry of the Synopsis or a written chapter
 * or scene is deleted only with the author's `delete` approval (`delete_unapproved`), an item of another repository needs an authorization and a
 * place in the scope (`repo_unauthorized`, `out_of_scope`), and a ChangeSet applied in part blocks every other promotion (`partially_applied`).
 */

/** What a validation reads the repository through: a `BookStore` is one. */
export interface ChangeSetReader {
  read(path: string): Promise<{ content: string; hash: string } | null> | { content: string; hash: string } | null;
}

/** What a validation knows besides the repository: the decisions and freezes when the caller has them, the approvals given now, which repository it reads, who may change the others. */
export interface ValidateChangeSetOptions {
  /** `bible/decisions.md` as it is now; absent: read through the reader. */
  decisionsContent?: string | null;
  /** Which chapters are frozen, by the slug of their folder; absent: read from their chapter.md. */
  frozen?: ReadonlyMap<string, boolean>;
  /** Approvals given now, besides those the ChangeSet holds. */
  approvals?: readonly ChangeSetApproval[];
  /** The repository the reader reads (`self` unless given): the items of the others are checked for their authorization and scope only. */
  repo?: string;
  /** Whether the items of a repository other than `self` may be applied (absent: none may). */
  authorize?: (repo: string) => boolean;
  /** The language of the messages. */
  language?: string;
}

/** The machinery's own folders: no item writes there. */
const RESERVED = [`${CHANGESETS_DIRECTORY}/`, `${CHANGESET_ARCHIVE_DIRECTORY}/`];

function isSafe(path: string): boolean {
  try {
    return assertSafeBookPath(path) === path;
  } catch {
    return false;
  }
}

/** The text of a file of a chapter (its body), as the freeze counts it; `null` for a file that does not exist. */
function bodyDigest(path: string, content: string | null): string | null {
  if (content === null) return null;
  const body = parseMarkdown(content).body;
  return parseChapterFilePath(path) ? chapterBodyDigest(body) : sceneBodyDigest(body);
}

function frozenRecord(content: string | null): string {
  if (content === null) return "";
  const document = parseMarkdown(content);
  return JSON.stringify(document.frontmatter.frozen ?? null, (_key, value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))) : value));
}

const messages = {
  partially_applied: ["This ChangeSet was applied only in part: resume it or compensate it, nothing else is promoted from it.", "Questo ChangeSet è stato applicato solo in parte: riprendilo o annullalo, non se ne promuove altro."],
  not_applicable: ["This ChangeSet is %s: it cannot be applied again.", "Questo ChangeSet è %s: non si applica di nuovo."],
  empty: ["This ChangeSet changes no file.", "Questo ChangeSet non cambia nessun file."],
  too_many_items: [`This ChangeSet has more than ${CHANGESET_MAX_ITEMS} items: split it.`, `Questo ChangeSet ha più di ${CHANGESET_MAX_ITEMS} elementi: dividilo.`],
  duplicate_item: ["%s appears twice in this ChangeSet.", "%s compare due volte in questo ChangeSet."],
  unsafe_path: ["%s is not a safe path of the book.", "%s non è un percorso sicuro del libro."],
  reserved_path: ["%s belongs to the ChangeSets themselves: no item writes there.", "%s appartiene ai ChangeSet stessi: nessun elemento ci scrive."],
  out_of_scope: ["%s is in a repository outside the scope of this ChangeSet.", "%s è in un repository fuori dall'ambito di questo ChangeSet."],
  repo_unauthorized: ["%s is in another repository, which this ChangeSet is not authorized to change.", "%s è in un altro repository, che questo ChangeSet non è autorizzato a cambiare."],
  invalid_repo: ["%s is not a repository a ChangeSet can name (self, book:<uid>, saga:<uid>).", "%s non è un repository che un ChangeSet possa nominare (self, book:<uid>, saga:<uid>)."],
  stale: ["%s changed since this ChangeSet was made: it would be written over.", "%s è cambiato da quando questo ChangeSet è stato preparato: verrebbe sovrascritto."],
  decisions_unreadable: ["The decisions of the Bible cannot be read: no ChangeSet is applied until they are corrected.", "Le decisioni della Bibbia non si leggono: nessun ChangeSet si applica finché non sono corrette."],
  frozen_chapter: ["%s is text of a frozen chapter: only the author's approval lets it change.", "%s è testo di un capitolo congelato: cambia solo con l'approvazione dell'autore."],
  frozen_record: ["%s would change the freeze of its chapter: only the author does that.", "%s cambierebbe il congelamento del suo capitolo: lo fa solo l'autore."],
  delete_unapproved: ["%s would be deleted: an entry of the Synopsis, a chapter or a scene is deleted only with the author's approval.", "%s verrebbe eliminato: una voce della Sinossi, un capitolo o una scena si eliminano solo con l'approvazione dell'autore."],
  stale_dependency: ["%s, which this ChangeSet depends on, changed since it was made.", "%s, da cui questo ChangeSet dipende, è cambiato da quando è stato preparato."],
  invalid_frontmatter: ["The new text of %s has a frontmatter that cannot be read.", "Il nuovo testo di %s ha un frontmatter illeggibile."],
} as const;

/**
 * The validations of a ChangeSet against the repository as it is now (`reader`): what holds it back (`blocking`), what to know (`warning`,
 * `info`). Reads only safe paths; never writes.
 */
export async function validateChangeSet(reader: ChangeSetReader, cs: EditorialChangeSet, options: ValidateChangeSetOptions = {}): Promise<ChangeSetValidation[]> {
  const it = isItalian(options.language);
  const here = options.repo ?? CHANGESET_SELF;
  const approvals = [...cs.approvals, ...(options.approvals ?? [])];
  const byAuthor = (scope: ChangeSetApproval["scope"]) => approvals.some((approval) => approval.scope === scope && approval.by === "author");
  const validations: ChangeSetValidation[] = [];
  const say = (code: keyof typeof messages, severity: ChangeSetValidationSeverity, item?: Pick<ChangeSetItem, "path" | "repo">, detail?: string) => {
    const text = messages[code][it ? 1 : 0].replace("%s", detail ?? item?.path ?? "");
    validations.push({ code, severity, message: text, ...(item?.path ? { path: item.path } : {}), ...(item && item.repo !== CHANGESET_SELF ? { repo: item.repo } : {}) });
  };
  if (cs.status === "partially_applied") say("partially_applied", "blocking");
  else if (["applying", "applied", "undone", "superseded"].includes(cs.status)) say("not_applicable", "blocking", undefined, cs.status);
  if (!cs.items.length) say("empty", "warning");
  if (cs.items.length > CHANGESET_MAX_ITEMS) say("too_many_items", "blocking");

  const seen = new Set<string>();
  const local: ChangeSetItem[] = [];
  for (const item of cs.items) {
    const key = `${item.repo}\n${item.path}`;
    if (seen.has(key)) say("duplicate_item", "blocking", item);
    seen.add(key);
    if (!cs.scope.repositories.includes(item.repo)) say("out_of_scope", "blocking", item);
    if (!isChangeSetRepo(item.repo)) say("invalid_repo", "blocking", item, item.repo);
    else if (item.repo !== CHANGESET_SELF && !(options.authorize?.(item.repo) ?? false)) say("repo_unauthorized", "blocking", item);
    if (!isSafe(item.path)) {
      say("unsafe_path", "blocking", item);
      continue;
    }
    if (RESERVED.some((prefix) => item.path.startsWith(prefix))) {
      say("reserved_path", "blocking", item);
      continue;
    }
    if (item.repo === here) local.push(item);
  }

  const current = new Map<string, { content: string; hash: string } | null>();
  for (const item of local) {
    const file = await reader.read(item.path);
    current.set(item.path, file ? { content: file.content, hash: file.hash } : null);
    if ((file?.hash ?? null) !== item.before_hash) say("stale", "blocking", item);
    if (item.after !== null && /\.md$/i.test(item.path) && parseMarkdown(item.after).error) say("invalid_frontmatter", "warning", item);
  }

  // Locked decisions: the decisions as they are now, against what every item would change. A file that cannot be read holds everything back.
  const changed: ChangedFile[] = local.map((item) => ({ path: item.path, before: current.get(item.path)?.content ?? null, after: item.after }));
  if (changed.length) {
    const decisionsContent = options.decisionsContent !== undefined ? options.decisionsContent : (await reader.read(BIBLE_DECISIONS_FILE))?.content ?? null;
    const reading = readBibleDecisions(decisionsContent);
    if (reading.problems.length) say("decisions_unreadable", "blocking");
    else {
      for (const conflict of decisionConflicts(changed, reading.value)) {
        validations.push({ code: "locked_decision", severity: "blocking", message: decisionConflictText(conflict, options.language ?? "en"), path: conflict.path, ...(here !== CHANGESET_SELF ? { repo: here } : {}) });
      }
    }
  }

  // Frozen chapters and deletions.
  const frozenCache = new Map<string, boolean>();
  const isFrozen = async (slug: string): Promise<boolean> => {
    const given = options.frozen?.get(slug);
    if (given !== undefined) return given;
    if (!frozenCache.has(slug)) {
      const path = `chapters/${slug}/chapter.md`;
      const file = current.has(path) ? current.get(path) : await reader.read(path);
      const document = file ? parseMarkdown(file.content) : null;
      frozenCache.set(slug, Boolean(document && !document.error && parseChapterFreeze(document.frontmatter.frozen).freeze));
    }
    return frozenCache.get(slug)!;
  };
  for (const item of local) {
    const before = current.get(item.path)?.content ?? null;
    const chapterFile = parseChapterFilePath(item.path);
    const scene = parseParagraphFilePath(item.path);
    if (item.after === null && before !== null && (chapterFile || scene || parseOutlineChapterPath(item.path)) && !byAuthor("delete")) say("delete_unapproved", "blocking", item);
    const slug = chapterFile?.chapter ?? scene?.chapter;
    if (!slug || !(await isFrozen(slug))) continue;
    if (bodyDigest(item.path, before) !== bodyDigest(item.path, item.after) && !byAuthor("frozen")) say("frozen_chapter", "blocking", item);
    if (chapterFile && frozenRecord(before) !== frozenRecord(item.after) && !byAuthor("frozen")) say("frozen_record", "blocking", item);
  }

  for (const dependency of cs.dependencies) {
    if ((dependency.repo ?? CHANGESET_SELF) !== here || !isSafe(dependency.path)) continue;
    const file = await reader.read(dependency.path);
    if ((file?.hash ?? null) !== dependency.hash) say("stale_dependency", "warning", { path: dependency.path, repo: dependency.repo ?? CHANGESET_SELF });
  }
  return validations;
}
