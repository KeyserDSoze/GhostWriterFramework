import { MemoryBookStore } from "narrarium-engine/testing";
import { parseAppRoute, type LoadedWriterContext } from "@/assistant/context";
import type { PageEnv } from "@/assistant/pages/types";
import type { BookStructure } from "@/types/book";
import { DEFAULT_SETTINGS, type AppSettings, type BookEntry } from "@/types/settings";

export const BOOK = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, addedAt: "now" } as BookEntry;
export const SETTINGS = { ...DEFAULT_SETTINGS, ui: { ...DEFAULT_SETTINGS.ui, language: "en" } } as AppSettings;

/** The Copilot's files of a test: what `readFileWithSha` answers (see `vi.mock("@/github/githubClient")` in each test). */
export const files = { store: null as unknown as MemoryBookStore };

export function structure(): BookStructure {
  const scene = (number: string, title: string, slug: string) => ({ number, title, path: `chapters/001-dawn/${number}-${slug}.md` });
  return {
    title: "The Glass Harbor", language: "en", ghostwriter: "noir",
    ghostwriters: [{ slug: "noir", path: "ghostwriters/noir.md", name: "Noir" }, { slug: "lyric", path: "ghostwriters/lyric.md", name: "Lyric" }],
    chapters: [
      { slug: "001-dawn", title: "Dawn", path: "chapters/001-dawn", hasResume: false, hasEvaluation: false, paragraphs: [scene("001", "The quay", "the-quay"), scene("002", "The boat", "the-boat"), scene("003", "The bell", "the-bell")] },
      { slug: "002-storm", title: "Storm", path: "chapters/002-storm", hasResume: true, hasEvaluation: false, paragraphs: [] },
    ],
    characters: [{ path: "characters/mara.md", sha: "x", size: 1, name: "Mara Vell" }],
    locations: [], factions: [], items: [],
    secrets: [{ path: "secrets/mara-sold-the-maps.md", sha: "s", size: 1, name: "Mara sold the maps", knownFrom: "chapter:003-storm" }],
    timelines: [], readerPersonas: [], researchFiles: [], readerEvaluationFiles: [],
  } as unknown as BookStructure;
}

export function context(pathname: string): LoadedWriterContext {
  return { route: parseAppRoute(pathname), book: BOOK, structure: structure(), chapter: null, paragraph: null, title: "Page", summary: "", availableFiles: [], relevantFiles: [], loadedFilePaths: [], noteTargetPath: null, branch: "main", branchReady: true } as unknown as LoadedWriterContext;
}

export function env(pathname: string, patch: Partial<PageEnv> = {}): PageEnv {
  const loaded = context(pathname);
  return { settings: SETTINGS, book: BOOK, branch: "main", token: "local", structure: loaded.structure!, context: loaded, prompt: "x", italian: false, view: null, accountScope: null, ...patch };
}

export const CHAPTER_ONE = "---\ntype: chapter\nid: chapter:001-dawn\nnumber: 1\ntitle: Dawn\nsummary: Mara reaches the quay.\nsecret_refs:\n  - secret:mara-sold-the-maps\nprivate_notes: She sold the maps.\n---\n\n# Dawn\n";

export function bookFiles(): Record<string, string> {
  return {
    "chapters/001-dawn/chapter.md": CHAPTER_ONE,
    "chapters/001-dawn/001-the-quay.md": "---\ntype: paragraph\nid: paragraph:001-dawn:001-the-quay\nsummary: Mara walks the quay at dawn.\n---\n\nMara walks the quay.\n",
    "chapters/001-dawn/002-the-boat.md": "---\ntype: paragraph\nid: paragraph:001-dawn:002-the-boat\n---\n\nThe boat waits, low in the water, and nobody is aboard.\n",
    "chapters/001-dawn/003-the-bell.md": "---\ntype: paragraph\nid: paragraph:001-dawn:003-the-bell\n---\n\nThe bell rings twice.\n",
    "chapters/002-storm/chapter.md": "---\ntype: chapter\nid: chapter:002-storm\nnumber: 2\ntitle: Storm\n---\n\n# Storm\n",
    "outline/chapters/001.md": "---\ntype: outline-chapter\nid: outline-chapter:001\nnumber: 1\ntitle: Dawn at the quay\norigin: author\n---\n\nMara comes home.\n",
    "characters/mara.md": "---\ntype: character\nid: character:mara\nname: Mara Vell\n---\n\nA pilot.\n",
    "secrets/mara-sold-the-maps.md": "---\ntype: secret\nid: secret:mara-sold-the-maps\ntitle: Mara sold the maps\n---\n\nShe sold them to the Guild.\n",
  };
}
