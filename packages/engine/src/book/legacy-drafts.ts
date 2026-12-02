/**
 * The drafts an older layout of a book kept inside the folders of its chapters: `chapters/<chapter>/drafts/<name>.md`, and the chapter's own draft
 * `chapters/<chapter>/draft.md`. Drafts live in `drafts/<chapter>/` (`drafts/<chapter>/chapter.md` and `drafts/<chapter>/<NNN-slug>.md`), the only place
 * the app, the engine and the core read them from; the old places are read by nothing, so their files are moved there once, when the author asks.
 *
 * `legacyDraftMoves` only plans: where each draft goes, the same on every host. A draft keeps its name (the chapter's own draft is `chapter.md`); when that
 * name is taken in `drafts/<chapter>/`, by a file of the book or by another draft of the plan, it goes beside it with `LEGACY_DRAFT_SUFFIX`
 * (`002-the-key-from-chapter-folder.md`, then `…-2.md`) and the move says so: nothing is ever written over. The host writes each draft at its place and
 * removes the old one in one commit, so that nothing is removed without its text written at the new place. Once moved, the plan is empty.
 */

/** What a draft gets when its name is taken in `drafts/<chapter>/`: `<name>-from-chapter-folder.md`. */
export const LEGACY_DRAFT_SUFFIX = "-from-chapter-folder";

/** A draft of the old places, and where it goes. */
export interface LegacyDraftMove {
  /** Where it is: `chapters/<chapter>/drafts/<name>.md`, or `chapters/<chapter>/draft.md`. */
  from: string;
  /** Where it goes: `drafts/<chapter>/<name>.md` (`drafts/<chapter>/chapter.md` for the chapter's own draft), or a free name beside it. */
  to: string;
  /** The folder of the chapter (`001-gate`). */
  chapter: string;
  /** The name it would have had is taken: it goes to a free one (`LEGACY_DRAFT_SUFFIX`), never over the other file. */
  renamed: boolean;
}

const OLD_DRAFT = /^chapters\/([^/]+)\/drafts\/([^/]+\.md)$/;
const OLD_CHAPTER_DRAFT = /^chapters\/([^/]+)\/draft\.md$/;

/** The drafts of the old places among the paths of a book, in the order of their paths, and where each goes (see the head of this module). */
export function legacyDraftMoves(paths: Iterable<string>): LegacyDraftMove[] {
  const all = [...new Set(paths)].sort();
  const taken = new Set(all);
  const moves: LegacyDraftMove[] = [];
  for (const from of all) {
    const draft = OLD_DRAFT.exec(from);
    const chapterDraft = draft ? null : OLD_CHAPTER_DRAFT.exec(from);
    const chapter = draft?.[1] ?? chapterDraft?.[1];
    if (!chapter || chapter === "." || chapter === "..") continue;
    const name = draft ? draft[2] : "chapter.md";
    const base = name.slice(0, -".md".length);
    let to = `drafts/${chapter}/${name}`;
    for (let attempt = 1; taken.has(to); attempt += 1) to = `drafts/${chapter}/${base}${LEGACY_DRAFT_SUFFIX}${attempt > 1 ? `-${attempt}` : ""}.md`;
    taken.add(to);
    moves.push({ from, to, chapter, renamed: to !== `drafts/${chapter}/${name}` });
  }
  return moves;
}
