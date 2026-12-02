import type { BookFileChange, BookStore } from "../book/store.js";
import { identicalVersions } from "../editorial/versions/director-choice.js";
import {
  DRAFTS_HISTORY_DIRECTORY,
  PROSE_CANDIDATE_ORIGINS,
  PROSE_HISTORY_DIRECTORY,
  keepCurrentProseChanges,
  proseCandidateManifestPath,
  writeProseCandidate,
  type ProseCandidateOrigin,
  type ProseCandidateStatus,
} from "../editorial/versions/prose.js";
import { parseMarkdown } from "../markdown/frontmatter.js";
import { isItalian } from "../util/text.js";

/**
 * D11 for the books written before it: the previous engine put its prose candidates INTO the working drafts (`drafts/<chapter>/`, the scene files and
 * chapter.md carrying `candidate:`), archiving the author's draft of each slot (`history/drafts/<chapter>/<slot>/<when>-<origin>.md`), and when a candidate
 * was used it swapped the previous final into the slot (`origin: previous-final`, `replaced_by:`). This migration — explicit (the author asks), idempotent,
 * one commit — moves every candidate still in the drafts to its own folder (`editorial/candidates/prose/<id>/`, with its run, round, origin, the bases it
 * was made on and the author's choice to keep the final), and gives each slot back to the author: the draft the candidate displaced is restored from its
 * archive; a slot that held only the candidate's text (or the previous final, untouched since the swap — it is in `history/prose`) is emptied, its text
 * being in the same commit elsewhere; a slot the author edited after the swap stays as it is. Every case is reported. Nothing is deleted that is not written
 * elsewhere in the same commit, and a file whose frontmatter cannot be read is left alone (it cannot be told apart from the author's).
 */

/** What the migration did (or would do) for a chapter. */
export interface ProseCandidateMigrationReport {
  chapter: string;
  /** The candidates moved out of the drafts, with the scenes each still proposes. */
  candidates: Array<{ id: string; status: ProseCandidateStatus; scenes: string[]; used: string[] }>;
  /** The author's drafts put back in their slot (from their archive). */
  restored: Array<{ path: string; from: string }>;
  /** The slots emptied: their text is in the candidate's folder or in `history/prose`. */
  removed: string[];
  /** The slots left as they are, and why (`edited`: the author changed it after the swap; `unverified`: its previous final could not be found to compare). */
  kept: Array<{ path: string; reason: "edited" | "unverified" }>;
  /** What the author should know (in English or Italian). */
  notes: string[];
}

/** The changes of the migration (one commit) and what they do, chapter by chapter; empty when there is nothing to move. */
export interface ProseCandidateMigrationPlan {
  changes: BookFileChange[];
  reports: ProseCandidateMigrationReport[];
}

interface DraftFile {
  path: string;
  slot: string;
  content: string;
  hash: string;
  frontmatter: Record<string, unknown>;
  body: string;
}

const DRAFT = /^drafts\/([^/]+)\/(\d{3}(?:-[^/]*)?|chapter)\.md$/;

function stampOf(value: string): string | null {
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString().replace(/[:.]/g, "-") : null;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : value instanceof Date ? value.toISOString() : undefined;
}

async function readMany(store: BookStore, paths: string[]): Promise<Array<{ path: string; content: string; hash: string }>> {
  if (!paths.length) return [];
  if (store.readMany) return store.readMany(paths);
  return (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
}

/** Whether the drafts of the book (or of one chapter) still hold candidates or swapped finals of the previous engine: the cheap check before the plan. */
export async function hasDraftProseCandidates(store: BookStore, chapter?: string): Promise<boolean> {
  const paths = (await store.list()).map((entry) => entry.path).filter((path) => {
    const match = DRAFT.exec(path);
    return Boolean(match && (!chapter || match[1] === chapter));
  });
  for (const file of await readMany(store, paths)) {
    const document = parseMarkdown(file.content);
    if (document.error) continue;
    if (typeof document.frontmatter.candidate === "string" || (document.frontmatter.origin === "previous-final" && typeof document.frontmatter.replaced_by === "string")) return true;
  }
  return false;
}

/**
 * The plan of the migration (see the module): nothing is written. `chapter`: only that chapter's drafts. `language`: of the notes.
 */
export async function planProseCandidateMigration(store: BookStore, options: { now: Date; chapter?: string; language?: string }): Promise<ProseCandidateMigrationPlan> {
  const italian = isItalian(options.language);
  const all = (await store.list()).map((entry) => entry.path);
  const present = new Set(all);
  const byChapter = new Map<string, DraftFile[]>();
  const files = await readMany(store, all.filter((path) => {
    const match = DRAFT.exec(path);
    return Boolean(match && (!options.chapter || match[1] === options.chapter));
  }));
  for (const file of files) {
    const match = DRAFT.exec(file.path)!;
    const document = parseMarkdown(file.content);
    // A file whose frontmatter cannot be read cannot be told from the author's: it is left alone.
    if (document.error) continue;
    const fm = document.frontmatter;
    if (typeof fm.candidate !== "string" && !(fm.origin === "previous-final" && typeof fm.replaced_by === "string")) continue;
    const list = byChapter.get(match[1]) ?? [];
    list.push({ path: file.path, slot: match[2], content: file.content, hash: file.hash, frontmatter: fm, body: document.body });
    byChapter.set(match[1], list);
  }
  const changes: BookFileChange[] = [];
  const reports: ProseCandidateMigrationReport[] = [];
  const archives = (folder: string) => all.filter((path) => path.startsWith(`${folder}/`) && path.endsWith(".md")).sort();
  for (const [chapter, list] of [...byChapter.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    const report: ProseCandidateMigrationReport = { chapter, candidates: [], restored: [], removed: [], kept: [], notes: [] };
    const slotFolder = (slot: string) => `${DRAFTS_HISTORY_DIRECTORY}/${chapter}/${slot}`;
    /** The author's draft a candidate displaced from a slot: its archive with the candidate's stamp (else, without a stamp, the newest before `until`), when it is not a candidate itself. */
    const displaced = async (slot: string, stamp: string | null, until?: string | null): Promise<{ path: string; content: string } | null> => {
      const folder = archives(slotFolder(slot));
      const name = (path: string) => path.slice(slotFolder(slot).length + 1);
      const matching = stamp ? folder.filter((path) => name(path).startsWith(`${stamp}-`)) : folder.filter((path) => !until || name(path).slice(0, until.length) <= until);
      const path = stamp ? (matching.length === 1 ? matching[0] : undefined) : matching.at(-1);
      if (!path) return null;
      const file = await store.read(path);
      if (!file) return null;
      const document = parseMarkdown(file.content);
      if (document.error || typeof document.frontmatter.candidate === "string") {
        report.notes.push(italian ? `${path} è una proposta precedente, non la bozza dell'autore: resta nell'archivio.` : `${path} is an earlier proposal, not the author's draft: it stays in the archive.`);
        return null;
      }
      return { path, content: file.content };
    };
    const giveBack = async (file: DraftFile, stamp: string | null, until?: string | null) => {
      const restored = await displaced(file.slot, stamp, until);
      if (restored) {
        changes.push({ path: file.path, content: restored.content, expectedHash: file.hash });
        report.restored.push({ path: file.path, from: restored.path });
      } else {
        changes.push({ path: file.path, content: null, expectedHash: file.hash });
        report.removed.push(file.path);
      }
    };
    const ids = [...new Set(list.map((file) => file.frontmatter.candidate).filter((id): id is string => typeof id === "string"))].sort();
    for (const id of ids) {
      const own = list.filter((file) => file.frontmatter.candidate === id);
      const chapterFile = own.find((file) => file.slot === "chapter");
      const scenes = own.filter((file) => file.slot !== "chapter").sort((left, right) => left.slot.localeCompare(right.slot));
      const meta = chapterFile?.frontmatter ?? scenes[0]?.frontmatter ?? {};
      const created = text(meta.created_at) ?? options.now.toISOString();
      const stamp = stampOf(created);
      const origin = (PROSE_CANDIDATE_ORIGINS.find((entry) => entry === meta.origin) ?? "editorial") as ProseCandidateOrigin;
      const used = list.filter((file) => file.frontmatter.replaced_by === id && file.slot !== "chapter").map((file) => file.slot).sort();
      const finalChapter = await store.read(`chapters/${chapter}/chapter.md`);
      const proposesChapterText = chapterFile && !(finalChapter && identicalVersions(parseMarkdown(finalChapter.content).body, chapterFile.body));
      const already = present.has(proseCandidateManifestPath(id));
      if (!already && (scenes.length || proposesChapterText)) {
        const write = await writeProseCandidate({
          read: (path) => store.read(path),
          id,
          chapter: {
            slug: chapter,
            ...(text(meta.chapter_uid) ? { uid: text(meta.chapter_uid) } : {}),
            ...(typeof chapterFile?.frontmatter.number === "number" ? { number: chapterFile.frontmatter.number } : {}),
            ...(text(chapterFile?.frontmatter.title) ? { title: text(chapterFile?.frontmatter.title) } : {}),
            ...(proposesChapterText ? { body: chapterFile!.body, base: text(chapterFile!.frontmatter.base_hash) ?? null } : {}),
          },
          scenes: scenes.map((file) => ({
            slug: file.slot,
            number: typeof file.frontmatter.number === "number" ? file.frontmatter.number : Number(file.slot.slice(0, 3)),
            title: text(file.frontmatter.title) ?? file.slot,
            body: file.body,
            ...(text(file.frontmatter.scene_uid) ? { uid: text(file.frontmatter.scene_uid) } : {}),
            base: text(file.frontmatter.base_hash) ?? null,
          })),
          origin,
          ...(text(meta.run) ? { run: text(meta.run) } : {}),
          ...(typeof meta.round === "number" ? { round: meta.round } : {}),
          sources: text(meta.run) ? [{ kind: "run", id: text(meta.run) }] : [],
          note: used.length ? (italian ? `Spostata fuori dalle bozze. Scene già usate prima dello spostamento: ${used.join(", ")}.` : `Moved out of the working drafts. Scenes used before the move: ${used.join(", ")}.`) : italian ? "Spostata fuori dalle bozze." : "Moved out of the working drafts.",
          now: new Date(created),
        });
        const choice = chapterFile?.frontmatter.choice;
        const keptBy = choice && typeof choice === "object" && (choice as Record<string, unknown>).action === "keep_current" ? (choice as Record<string, unknown>) : null;
        let status: ProseCandidateStatus = "proposed";
        if (keptBy) {
          const keep = keepCurrentProseChanges({ ...write.candidate }, keptBy.by === "director" ? "director" : "author", new Date(text(keptBy.at) ?? created), text(keptBy.rationale))[0];
          const manifest = write.changes.findIndex((change) => change.path === keep.path);
          write.changes[manifest] = { ...write.changes[manifest], content: keep.content };
          status = "kept_current";
        }
        changes.push(...write.changes);
        report.candidates.push({ id, status, scenes: write.candidate.slots, used });
      } else if (already) {
        report.notes.push(italian ? `La proposta ${id} è già fuori dalle bozze: le bozze vengono solo restituite all'autore.` : `The proposal ${id} is already out of the drafts: the drafts are only given back to the author.`);
      }
      for (const file of own) await giveBack(file, stamp);
    }
    // The finals a promotion swapped into the drafts: in history/prose already; the slot goes back to the author unless she edited it since.
    for (const file of list.filter((entry) => typeof entry.frontmatter.candidate !== "string")) {
      const swappedAt = text(file.frontmatter.swapped_at);
      const stamp = swappedAt ? stampOf(swappedAt) : null;
      const previous = stamp ? await store.read(`${PROSE_HISTORY_DIRECTORY}/${chapter}/${file.slot === "chapter" ? "chapter" : file.slot}/${stamp}.md`) : null;
      if (!previous) {
        report.kept.push({ path: file.path, reason: "unverified" });
        continue;
      }
      if (!identicalVersions(parseMarkdown(previous.content).body, file.body)) {
        report.kept.push({ path: file.path, reason: "edited" });
        continue;
      }
      await giveBack(file, null, stamp);
    }
    if (report.candidates.length || report.restored.length || report.removed.length || report.kept.length || report.notes.length) reports.push(report);
  }
  return { changes, reports };
}

/** Runs the migration (see the module) in ONE commit; with nothing to move, nothing is written. */
export async function migrateProseCandidates(store: BookStore, options: { now: Date; chapter?: string; language?: string }): Promise<ProseCandidateMigrationPlan & { revision?: string }> {
  const plan = await planProseCandidateMigration(store, options);
  if (!plan.changes.length) return plan;
  const result = await store.commit(plan.changes, isItalian(options.language) ? "Proposte di prosa spostate fuori dalle bozze" : "Prose proposals moved out of the working drafts");
  return { ...plan, ...(result.revision ? { revision: result.revision } : {}) };
}
