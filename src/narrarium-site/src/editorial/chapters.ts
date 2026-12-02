import { chapterNumberFromSlug, pathSlug } from "narrarium-engine";
import type { BookStructure } from "@/types/book";

/** The written chapters a run may work on, with their scenes (the files of `chapters/`). */
export interface EditorialWrittenChapter {
  number: number;
  title: string;
  slug: string;
  scenes: Array<{ slug: string; title: string }>;
}

/** The written chapters of a book's structure, with their scenes, as the launcher of an editorial run offers them. */
export function writtenChaptersOf(structure: Pick<BookStructure, "chapters"> | null | undefined): EditorialWrittenChapter[] {
  return (structure?.chapters ?? []).flatMap((chapter) => {
    const number = chapterNumberFromSlug(chapter.slug);
    if (number === undefined) return [];
    return [{ number, title: chapter.title, slug: chapter.slug, scenes: chapter.paragraphs.map((paragraph) => ({ slug: pathSlug(paragraph.path), title: paragraph.title })) }];
  }).sort((left, right) => left.number - right.number);
}
