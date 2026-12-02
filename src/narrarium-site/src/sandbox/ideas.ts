import { IDEAS_JOURNAL_FILE, ideaStatusOf, importSandboxIdeas, parseIdeasJournal, type IdeaStatus, type ImportSandboxIdeasResult } from "narrarium-engine";
import { alternativeStore, bookStore } from "@/sandbox/store";
import type { BookEntry } from "@/types/settings";

/** An idea of an alternative's own memory, as the author chooses it. */
export interface AlternativeIdea {
  id: string;
  title: string;
  idea: string;
  why: string;
  /** Who proposed it (the voice of the room or the agent). */
  by: string;
  /** Where it stands in the alternative (the book takes it as a proposal whatever this is). */
  status: IdeaStatus;
}

/**
 * The ideas of an alternative's memory (its `bible/ideas.yml`) that the book's memory does not have yet: the ones the book had before the alternative
 * forked, or imported already, are counted apart. The engine checks again when they are imported.
 */
export async function loadAlternativeIdeas(book: BookEntry, branch: string, id: string, language?: string): Promise<{ ideas: AlternativeIdea[]; inBook: number }> {
  const [own, active] = await Promise.all([alternativeStore(book, branch, id, language).read(IDEAS_JOURNAL_FILE), bookStore(book, branch).read(IDEAS_JOURNAL_FILE)]);
  const known = new Set(parseIdeasJournal(active?.content).entries.flatMap((entry) => entry.ideas.map((idea) => idea.id)));
  const seen = new Set<string>();
  const ideas: AlternativeIdea[] = [];
  let inBook = 0;
  for (const entry of parseIdeasJournal(own?.content).entries) {
    for (const idea of entry.ideas) {
      if (seen.has(idea.id)) continue;
      seen.add(idea.id);
      if (known.has(idea.id)) {
        inBook += 1;
        continue;
      }
      ideas.push({ id: idea.id, title: idea.title, idea: idea.idea, why: idea.why, by: idea.persona.name, status: ideaStatusOf(idea) });
    }
  }
  return { ideas, inBook };
}

/** Copies the chosen ideas into the book's memory, as proposals saying where they come from (the engine's import, in one commit). */
export async function importAlternativeIdeas(book: BookEntry, branch: string, id: string, ideaIds: readonly string[], language?: string): Promise<ImportSandboxIdeasResult> {
  return importSandboxIdeas(bookStore(book, branch), id, ideaIds, { now: new Date(), by: "author", ...(language ? { language } : {}) });
}
