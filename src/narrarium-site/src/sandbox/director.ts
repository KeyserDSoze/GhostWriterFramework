import { CONSTITUTION_FILES, constitutionOf } from "@/compare/constitution";
import { askDirectorVersionChoice, type DirectorAsk } from "@/compare/directorChoice";
import { bookStore, readByPath } from "@/sandbox/store";
import type { AppSettings, BookEntry } from "@/types/settings";

/**
 * «Ask the Director» between two versions of one file (the book's and an alternative's, or two alternatives'): the app's one call of the Director
 * (`askDirectorVersionChoice`, blind, with the book's Constitution and locked decisions as it judges what serves the book). Nothing is applied: the
 * interface shows the recommendation and its reasons, and the author decides.
 */
export async function askDirectorBetween(input: {
  book: BookEntry;
  branch: string;
  settings: AppSettings;
  /** The two versions: `current` is the first one shown (the book's, or this alternative's), `draft` the other. */
  current: string;
  draft: string;
  /** The language of the book: the Director writes its reasons in it. */
  language: string;
  /** What decides the order the Director reads them in: the same seed, the same order. */
  seed: string;
  signal?: AbortSignal;
}): Promise<DirectorAsk> {
  let constitution = { constitution: "", constraints: "" };
  try {
    const files = await readByPath(bookStore(input.book, input.branch), CONSTITUTION_FILES);
    constitution = constitutionOf((path) => files.get(path)?.content ?? null, input.language);
  } catch {
    // The Director chooses on the two versions alone when the book's Constitution cannot be read.
  }
  return askDirectorVersionChoice({
    settings: input.settings,
    current: input.current,
    draft: input.draft,
    language: input.language,
    seed: input.seed,
    ...(constitution.constitution ? { constitution: constitution.constitution } : {}),
    ...(constitution.constraints ? { constraints: constitution.constraints } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
    label: "sandbox:director-choice",
  });
}
