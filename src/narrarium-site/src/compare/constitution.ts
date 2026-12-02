import { BIBLE_DECISIONS_FILE, BIBLE_THEMES_FILE, BIBLE_VISION_FILE, BIBLE_WORLD_FILE, OUTLINE_BOOK_FILE, composeAuthorVision, decisionsBlock, readBibleDecisions, visionBlock } from "narrarium-engine";

/** The files the Constitution of a book is composed from (the engine's `composeAuthorVision`): its vision, themes, world, decisions and description. */
export const CONSTITUTION_FILES: readonly string[] = [BIBLE_VISION_FILE, BIBLE_THEMES_FILE, BIBLE_WORLD_FILE, BIBLE_DECISIONS_FILE, OUTLINE_BOOK_FILE];

/**
 * What the Director is told of the book when it chooses between two versions: the Constitution as every agent reads it (`visionBlock`) and the locked
 * decisions and open questions as constraints (`decisionsBlock`). Composed by the engine from the files as they are; a file that cannot be read says
 * nothing rather than something wrong.
 */
export function constitutionOf(read: (path: string) => string | null | undefined, language: string): { constitution: string; constraints: string } {
  let constitution = "";
  try {
    const vision = composeAuthorVision({ vision: read(BIBLE_VISION_FILE), themes: read(BIBLE_THEMES_FILE), world: read(BIBLE_WORLD_FILE), decisions: read(BIBLE_DECISIONS_FILE), outlineBook: read(OUTLINE_BOOK_FILE) });
    constitution = visionBlock(vision, { language });
  } catch {
    constitution = "";
  }
  const decisions = readBibleDecisions(read(BIBLE_DECISIONS_FILE));
  return { constitution, constraints: decisions.problems.length ? "" : decisionsBlock(decisions.value, undefined, { skipMirrored: true }) };
}
