import type { EditorialFormField } from "@/editorial/form";

/**
 * What is wrong with the launcher's form, as a short list under the lead sentence: each problem with the field it belongs to, those without a field first (they cannot be fixed in one
 * place), then the fields in the order the form has them, the same words for the same field once, and only the first few (the rest is counted, so that the author fixes these and sees the
 * others).
 */

/** How many problems the launcher lists; the others are counted. */
export const PROBLEMS_LISTED = 5;

/** The fields as the form shows them, top to bottom; `general` (no field) comes first. */
const FIELD_ORDER: readonly EditorialFormField[] = ["general", "preset", "mode", "scope", "versions", "objective", "rounds", "readerRounds", "targets", "participants", "research", "feedback", "apply", "maxCalls", "maxCost"];

/** A problem as a line of the list: the field it is about, its words, and (`id`) which one of several alike in that field (the second item of feedback, a criterion), so that they are not taken for one. */
export interface ProblemLineInput {
  field: EditorialFormField;
  text: string;
  id?: string;
}

export function listProblems<T extends ProblemLineInput>(lines: readonly T[], max = PROBLEMS_LISTED): { shown: T[]; more: number } {
  const seen = new Set<string>();
  const unique = lines.filter((line) => {
    const key = `${line.field}\n${line.id ?? ""}\n${line.text}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const rank = (line: T) => FIELD_ORDER.indexOf(line.field);
  // `sort` is stable: what the engine said first in a field stays first.
  const sorted = [...unique].sort((left, right) => rank(left) - rank(right));
  return { shown: sorted.slice(0, max), more: Math.max(0, sorted.length - max) };
}
