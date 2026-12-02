import { INSTRUCTIONS_FILE, instructionsBlock, instructionsFor, outlineChapterPath, parseMarkdown, readInstructions, type ConsolidationLevel, type InstructionSet, type VersionUnit } from "narrarium-engine";
import { chapterNumberFromSlug } from "@/lib/chapterSlug";
/** A scene as the instructions name it: its uid, and its file (its name is the scene's key in its chapter). */
export interface InstructionScene {
  path: string;
  uid?: string;
}

const sceneSlug = (scene: InstructionScene) => (scene.path.split("/").pop() ?? "").replace(/\.md$/i, "");

/**
 * The author's persistent instructions (B32) in the web app's own AI actions: the editor's «Script → draft», «Improve», «Draft → Script», the Synopsis
 * assistant and the Copilot read the same file and the same rules as the agents of the engine (`instructionsFor`, `instructionsBlock`), at the level of
 * the work. A file that is missing or cannot be read gives no instruction: these actions are one-off requests, and the environments say when the file
 * cannot be read.
 */

/** The instructions of the book from the text of `editorial/instructions.md` (`null`: none, or a file that cannot be read). */
export function unitInstructionsOf(content: string | null | undefined): InstructionSet | null {
  if (!content) return null;
  const reading = readInstructions(content);
  return reading.unreadable || !reading.value.instructions.length ? null : reading.value;
}

/** Reads the instructions with the loader the caller has (a missing file is none). */
export async function loadUnitInstructions(load: (path: string) => Promise<string | null>): Promise<InstructionSet | null> {
  try {
    return unitInstructionsOf(await load(INSTRUCTIONS_FILE));
  } catch {
    return null;
  }
}

/** A chapter as the instructions name it: its number (or its folder, which says it), its uid, its folder and its scenes. */
export interface InstructionChapter {
  number?: number;
  slug?: string;
  uid?: string;
  paragraphs?: ReadonlyArray<InstructionScene>;
}

/** The work as the instructions see it: its environment, its chapter (number, uid, folder) and its scenes (the one given, or all the chapter's). */
export function unitInstructionTarget(level: ConsolidationLevel, chapter?: InstructionChapter, paragraph?: InstructionScene) {
  const number = chapter?.number ?? (chapter?.slug ? chapterNumberFromSlug(chapter.slug) : null) ?? undefined;
  const scenes = (paragraph ? [paragraph] : chapter?.paragraphs ?? []).map((scene) => ({ ...(scene.uid ? { uid: scene.uid } : {}), ...(chapter?.slug ? { key: `${chapter.slug}#${sceneSlug(scene)}` } : {}) })).filter((scene) => scene.uid || scene.key);
  const named = chapter && (number !== undefined || chapter.uid || chapter.slug) ? { ...(number !== undefined ? { number } : {}), ...(chapter.uid ? { uid: chapter.uid } : {}), ...(chapter.slug ? { slug: chapter.slug } : {}) } : undefined;
  return { level, ...(named ? { chapter: named } : {}), ...(scenes.length ? { scenes } : {}) };
}

/** The block an AI call receives (empty without instructions that apply). */
export function unitInstructionsText(set: InstructionSet | null, level: ConsolidationLevel, chapter?: InstructionChapter, paragraph?: InstructionScene): string {
  return set ? instructionsBlock(instructionsFor(set, unitInstructionTarget(level, chapter, paragraph))) : "";
}

/**
 * The instructions of a unit of the universal comparison, for «Let the Director choose» (B32): an entry of the Synopsis or the description (Design), the
 * Scripts of a chapter's scenes (Scripting), a chapter's prose (Writing). The chapter's and the scenes' uids are read from their files, so that an
 * instruction named by uid is found; `slots` names the scenes when the unit does not. Empty when none applies or the file cannot be read.
 */
export async function versionUnitInstructions(read: (path: string) => Promise<string | null>, unit: VersionUnit, slots: readonly string[] = []): Promise<string> {
  if (unit.level === "brainstorming") return "";
  const set = await loadUnitInstructions(read);
  if (!set) return "";
  const uidIn = async (path: string): Promise<string | undefined> => {
    try {
      const uid = parseMarkdown((await read(path)) ?? "").frontmatter.uid;
      return typeof uid === "string" && uid.trim() ? uid.trim() : undefined;
    } catch {
      return undefined;
    }
  };
  if (unit.level === "design") {
    if (unit.target === "book") return unitInstructionsText(set, "design");
    const uid = await uidIn(outlineChapterPath(unit.number));
    return unitInstructionsText(set, "design", { number: unit.number, ...(uid ? { uid } : {}) });
  }
  const scenes = unit.scenes?.length ? unit.scenes : slots;
  const [uid, paragraphs] = await Promise.all([
    uidIn(`chapters/${unit.chapter}/chapter.md`),
    Promise.all(scenes.map(async (slot) => {
      const path = `chapters/${unit.chapter}/${slot}.md`;
      const sceneUid = await uidIn(path);
      return { path, ...(sceneUid ? { uid: sceneUid } : {}) };
    })),
  ]);
  return unitInstructionsText(set, unit.level, { slug: unit.chapter, ...(uid ? { uid } : {}), paragraphs });
}
