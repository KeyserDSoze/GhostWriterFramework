import type { BookFile, BookStructure, Chapter } from "@/types/book";
import type { ScriptGhostwriterBrief, ScriptGhostwriterBriefInput } from "narrarium-engine/script";

/**
 * The brief of a scene's Script for the Ghostwriter, from what the app knows of the book (F-S2): the number of the scene's chapter, the thresholds of
 * the secrets (their frontmatter, as the structure carries it: their text is never read), the names of the characters, places, items and factions.
 * The brief itself is the engine's (`scriptGhostwriterBrief`): the truth of a secret the reader may not know yet never reaches the model.
 */

const slugOf = (path: string) => (path.split("/").pop() ?? "").replace(/\.md$/i, "");
const chapterNumberOf = (slug: string): number | undefined => {
  const match = /^(\d+)/.exec(slug);
  return match ? Number(match[1]) : undefined;
};

type BriefStructure = Pick<BookStructure, "chapters"> & Partial<Pick<BookStructure, "secrets" | "characters" | "locations" | "items" | "factions">>;

/** What the engine's brief needs, read from the app's structure. */
export function scriptBriefInput(structure: BriefStructure, chapter: Pick<Chapter, "slug"> | undefined, text: string): ScriptGhostwriterBriefInput {
  const chapterNumbers: Record<string, number> = {};
  for (const entry of structure.chapters ?? []) {
    const number = chapterNumberOf(entry.slug);
    if (number) chapterNumbers[entry.slug] = number;
  }
  const secrets = (structure.secrets ?? []).map((file: BookFile) => ({ ref: `secret:${slugOf(file.path)}`, ...(file.revealIn ? { revealIn: file.revealIn } : {}), ...(file.knownFrom ? { knownFrom: file.knownFrom } : {}) }));
  const names: Record<string, string> = {};
  for (const [prefix, files] of [["character", structure.characters], ["location", structure.locations], ["item", structure.items], ["faction", structure.factions]] as const) {
    for (const file of files ?? []) if (file.name) names[`${prefix}:${slugOf(file.path)}`] = file.name;
  }
  const chapterNumber = chapter ? chapterNumbers[chapter.slug] ?? chapterNumberOf(chapter.slug) : undefined;
  return { text, ...(chapterNumber ? { chapterNumber } : {}), secrets, chapterNumbers, names };
}

/** The brief of a script for the Ghostwriter of a scene of `chapter`. */
export async function scriptBriefFor(source: { structure: BriefStructure; chapter?: Pick<Chapter, "slug"> }, text: string): Promise<ScriptGhostwriterBrief> {
  const { scriptGhostwriterBrief } = await import("narrarium-engine/script");
  return scriptGhostwriterBrief(scriptBriefInput(source.structure, source.chapter, text));
}
