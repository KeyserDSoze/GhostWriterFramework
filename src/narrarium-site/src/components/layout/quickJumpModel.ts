import { matchKey } from "@/lib/matchText";

export type QuickJumpKind = "page" | "chapter" | "chapterEnvironment" | "paragraph" | "canon" | "research" | "recent";

export interface QuickJumpItem {
  id: string;
  label: string;
  subtitle: string;
  path: string;
  kind: QuickJumpKind;
  /** The chapter number the item is about, when it is about one: a typed number finds it first. */
  chapter?: number;
}

/** The number a query asks for: `7`, `chapter 7`, `capitolo 7`, `ch. 7`, `cap7`. `null` for any other query. */
export function chapterNumberQuery(query: string): number | null {
  const match = /^(?:(?:chapter|capitolo|cap|ch)\.?\s*)?(\d{1,4})$/i.exec(query.trim());
  const number = match ? Number(match[1]) : 0;
  return number > 0 ? number : null;
}

export const QUICK_JUMP_LIMIT = 30;

/**
 * The items a query finds, best first. Every word of the query must be in the label or the subtitle (no case, no accents); a label that starts with the query comes first, then a word of the label that
 * does, then any other place of the label, then the subtitle. A typed chapter number puts that chapter before everything. Without a query, the items as they came.
 */
export function searchQuickJump(items: readonly QuickJumpItem[], query: string, limit = QUICK_JUMP_LIMIT): QuickJumpItem[] {
  const needle = matchKey(query);
  if (!needle) return items.slice(0, limit);
  const words = needle.split(" ");
  const number = chapterNumberQuery(query);
  const scored: Array<{ item: QuickJumpItem; score: number; index: number }> = [];
  items.forEach((item, index) => {
    const label = matchKey(item.label);
    const subtitle = matchKey(item.subtitle);
    if (number !== null && item.chapter === number) {
      scored.push({ item, score: item.kind === "chapter" ? -2 : -1, index });
      return;
    }
    if (!words.every((word) => label.includes(word) || subtitle.includes(word))) return;
    // A chapter number alone names a chapter, not every title that has the digit inside.
    if (number !== null && item.kind !== "page") return;
    const score = label.startsWith(needle) ? 0 : label.split(" ").some((part) => part.startsWith(words[0] ?? "")) ? 1 : label.includes(needle) ? 2 : 3;
    scored.push({ item, score, index });
  });
  return scored.sort((left, right) => left.score - right.score || left.index - right.index).slice(0, limit).map((entry) => entry.item);
}
