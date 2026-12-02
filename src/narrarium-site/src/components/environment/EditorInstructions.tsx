import { useMemo } from "react";
import type { InstructionScope } from "narrarium-engine";
import { UnitInstructionsPanel } from "@/components/environment/UnitInstructionsPanel";
import { useBookUnits } from "@/environment/useBookUnits";
import { chapterNumberFromSlug } from "@/lib/chapterSlug";
import { unitInstructionTarget } from "@/narrarium/unitInstructions";
import { browserOutlineSource } from "@/outline/outlineSource";
import type { Paragraph } from "@/types/book";
import type { BookEntry } from "@/types/settings";

export interface EditorInstructionsProps {
  book: BookEntry;
  branch: string;
  /** The chapter (its folder, its uid, its scenes' files and uids). */
  chapter: { slug: string; uid?: string; paragraphs: ReadonlyArray<Pick<Paragraph, "path" | "uid">> };
  /** The scene the page edits; absent: the chapter page. */
  paragraph?: Pick<Paragraph, "path" | "uid">;
  /** How a person names the unit («Chapter 2 — Pier», «Scene 1 — Quay»). */
  label: string;
}

const CHAPTER_SCOPES: readonly InstructionScope[] = ["chapter", "draft", "prose"];
const SCENE_SCOPES: readonly InstructionScope[] = ["scene"];

/**
 * The author's persistent instructions where the prose is written by hand (mandate 2 §10, B32): the chapter page and the scene page show what holds for
 * the unit in Writing (its own instructions and those it inherits from the book and the chapter) and keep the unit's own, by its stable ref. Loaded with
 * the page only when it is drawn (the pages import it lazily).
 */
export default function EditorInstructions({ book, branch, chapter, paragraph, label }: EditorInstructionsProps) {
  const source = useMemo(() => browserOutlineSource(book, branch), [book, branch]);
  const units = useBookUnits(source);
  const number = chapterNumberFromSlug(chapter.slug) ?? undefined;
  const target = useMemo(() => unitInstructionTarget("writing", chapter, paragraph), [chapter, paragraph]);
  const own = paragraph
    ? { scopes: SCENE_SCOPES, target: paragraph.uid ? `scene:${paragraph.uid}` : `scene:${chapter.slug}#${(paragraph.path.split("/").pop() ?? "").replace(/\.md$/i, "")}`, ...(number !== undefined ? { chapterNumber: number } : {}) }
    : { scopes: CHAPTER_SCOPES, target: chapter.uid ? `chapter:${chapter.uid}` : `chapter:${number ?? chapter.slug}`, ...(number !== undefined ? { chapterNumber: number } : {}) };
  return <UnitInstructionsPanel units={units} target={target} own={own} label={label} />;
}
