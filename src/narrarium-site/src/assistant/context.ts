import type { BookStructure, Chapter, Paragraph } from "@/types/book";
import { inBook } from "@/repository/bookLocator";
import type { AppSettings, BookEntry } from "@/types/settings";
import { loadFileContent } from "@/github/githubClient";
import { resolveWorkingCopyToken } from "@/types/settings";
import { resolveAuthoritativeBranch } from "@/github/branchRules";
import { isRepositoryError, isRepositoryNotFoundError } from "@/repository/repositoryError";
import { canDiscloseSecretBody, isSecretPath, secretAccessMapForRoute, visibleSecretManifestEntries, type SecretAccess } from "@/assistant/secretPolicy";
import { useOutlineFocusStore } from "@/store/outlineFocusStore";
import { INSTRUCTIONS_FILE, type ConsolidationLevel } from "narrarium-engine";
import { unitInstructionsOf, unitInstructionsText } from "@/narrarium/unitInstructions";
import { environmentOfPath } from "@/environment/routes";

export type AppRouteContext =
  | { kind: "app-home" }
  | { kind: "book"; bookId: string }
  | { kind: "book-dashboard"; bookId: string }
  | { kind: "book-saga"; bookId: string }
  | { kind: "project"; projectId: string }
  | { kind: "book-auditors"; bookId: string }
  | { kind: "book-researchers"; bookId: string }
  | { kind: "book-memory"; bookId: string }
  | { kind: "book-annotations"; bookId: string }
  | { kind: "book-outline"; bookId: string; view?: "bible" | "studio" | "network" | "memory" }
  /**
   * The hubs of the Scripting and of the Writing environments (the Scripts and the prose of every chapter); in Scripting, `chapterNumber` is a chapter only
   * planned in the Synopsis whose Scripts the page shows (`/scripting/<n>`: it has no folder yet).
   */
  | { kind: "book-scripting"; bookId: string; chapterNumber?: number }
  | { kind: "book-writing"; bookId: string }
  | { kind: "book-autopilot"; bookId: string }
  | { kind: "book-autopilot-settings"; bookId: string }
  | { kind: "book-director"; bookId: string }
  | { kind: "book-brainstormer"; bookId: string }
  | { kind: "book-assets"; bookId: string }
  | { kind: "book-ghostwriters"; bookId: string }
  | { kind: "book-evaluation-style"; bookId: string }
  | { kind: "book-simulated-readers"; bookId: string }
  | { kind: "book-team"; bookId: string }
  | { kind: "book-squads"; bookId: string }
  | { kind: "book-provocateurs"; bookId: string }
  | { kind: "book-guardians"; bookId: string }
  | { kind: "reader"; bookId: string }
  | { kind: "book-export"; bookId: string }
  | { kind: "book-settings"; bookId: string }
  | { kind: "book-audit"; bookId: string }
  | { kind: "research"; bookId: string }
  | { kind: "research-detail"; bookId: string; researchSlug: string }
  | { kind: "canon"; bookId: string; section: string; slug: string }
  | { kind: "chapter"; bookId: string; chapterId: string }
  | { kind: "chapter-workspace"; bookId: string; chapterId: string; workspaceKind: string }
  | { kind: "paragraph"; bookId: string; chapterId: string; paragraphNum: string }
  | { kind: "paragraph-workspace"; bookId: string; chapterId: string; paragraphNum: string; workspaceKind: string }
  | { kind: "chapter-reader-evaluations"; bookId: string; chapterId: string }
  | { kind: "paragraph-reader-evaluations"; bookId: string; chapterId: string; paragraphNum: string }
  | { kind: "chapter-audit"; bookId: string; chapterId: string }
  | { kind: "paragraph-audit"; bookId: string; chapterId: string; paragraphNum: string }
  | { kind: "app-page"; page: string }
  | { kind: "other"; pathname: string };

/** Every route kind the app parses: the scopes of the Copilot cover each (`test/copilotScopes.test.mjs` reads this list and the union above). */
export const ROUTE_KINDS = {
  "app-home": true, book: true, "book-dashboard": true, "book-saga": true, project: true, "book-auditors": true, "book-researchers": true, "book-memory": true, "book-annotations": true,
  "book-outline": true, "book-scripting": true, "book-writing": true, "book-autopilot": true, "book-autopilot-settings": true, "book-director": true, "book-brainstormer": true,
  "book-assets": true, "book-ghostwriters": true, "book-evaluation-style": true, "book-simulated-readers": true, "book-team": true, "book-squads": true, "book-provocateurs": true,
  "book-guardians": true, reader: true, "book-export": true, "book-settings": true, "book-audit": true, research: true, "research-detail": true, canon: true, chapter: true,
  "chapter-workspace": true, paragraph: true, "paragraph-workspace": true, "chapter-reader-evaluations": true, "paragraph-reader-evaluations": true, "chapter-audit": true,
  "paragraph-audit": true, "app-page": true, other: true,
} as const satisfies Record<AppRouteContext["kind"], true>;

export interface AvailableFile {
  path: string;
  role: string;
  exists: boolean;
  secretAccess?: Exclude<SecretAccess, "hidden">;
}

export interface LoadedWriterContext {
  route: AppRouteContext;
  book: BookEntry | null;
  structure: BookStructure | null;
  chapter: Chapter | null;
  paragraph: Paragraph | null;
  title: string;
  summary: string;
  availableFiles: AvailableFile[];
  relevantFiles: Array<{ path: string; content: string }>;
  loadedFilePaths: string[];
  noteTargetPath: string | null;
  branch?: string;
  branchReady: boolean;
  /** The author's persistent instructions that hold for the page's unit, at the level of its environment (B32): the Copilot follows them. */
  instructions?: string;
}

/** The environment of a page for the author's instructions: Scripting on the Scripts, Writing on a chapter or a scene, Design elsewhere. */
function instructionLevelOfRoute(route: AppRouteContext, pathname: string): ConsolidationLevel {
  if (route.kind === "book-scripting" || /^\/app\/books\/[^/]+\/scripting\//.test(pathname)) return "scripting";
  if (route.kind === "book-writing" || "chapterId" in route) return "writing";
  return "design";
}

export function parseAppRoute(pathname: string): AppRouteContext {
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (clean === "/app" || clean === "/app/books") return { kind: "app-home" };
  if (clean === "/app/books/add") return { kind: "app-page", page: "books/add" };
  const appPage = /^\/app\/(chats|patch-notes|autopilot|settings(?:\/[^/]+)?|reader-settings|custom-actions|migrate|costs|docs(?:\/.*)?)$/.exec(clean);
  if (appPage) return { kind: "app-page", page: decodeURIComponent(appPage[1]) };

  let match = /^\/app\/books\/([^/]+)\/reader$/.exec(clean);
  if (match) return { kind: "reader", bookId: decodeURIComponent(match[1]) };

  match = /^\/app\/books\/([^/]+)\/export$/.exec(clean);
  if (match) return { kind: "book-export", bookId: decodeURIComponent(match[1]) };

  match = /^\/app\/books\/([^/]+)\/annotations$/.exec(clean);
  if (match) return { kind: "book-annotations", bookId: decodeURIComponent(match[1]) };

  match = /^\/app\/books\/([^/]+)\/dashboard$/.exec(clean);
  if (match) return { kind: "book-dashboard", bookId: decodeURIComponent(match[1]) };

  match = /^\/app\/projects\/([^/]+)$/.exec(clean);
  if (match) return { kind: "project", projectId: decodeURIComponent(match[1]) };

  match = /^\/app\/books\/([^/]+)\/saga$/.exec(clean);
  if (match) return { kind: "book-saga", bookId: decodeURIComponent(match[1]) };

  match = /^\/app\/books\/([^/]+)\/researchers$/.exec(clean);
  if (match) return { kind: "book-researchers", bookId: decodeURIComponent(match[1]) };
  match = /^\/app\/books\/([^/]+)\/auditors$/.exec(clean);
  if (match) return { kind: "book-auditors", bookId: decodeURIComponent(match[1]) };

  match = /^\/app\/books\/([^/]+)\/memory$/.exec(clean);
  if (match) return { kind: "book-memory", bookId: decodeURIComponent(match[1]) };

  match = /^\/app\/books\/([^/]+)\/team$/.exec(clean);
  if (match) return { kind: "book-team", bookId: decodeURIComponent(match[1]) };

  match = /^\/app\/books\/([^/]+)\/team\/squads$/.exec(clean);
  if (match) return { kind: "book-squads", bookId: decodeURIComponent(match[1]) };

  match = /^\/app\/books\/([^/]+)\/planning(?:\/(bible|studio|network|memory))?$/.exec(clean);
  if (match) return { kind: "book-outline", bookId: decodeURIComponent(match[1]), ...(match[2] ? { view: match[2] as "bible" | "studio" | "network" | "memory" } : {}) };

  match = /^\/app\/books\/([^/]+)\/(scripting|writing)$/.exec(clean);
  if (match) return { kind: match[2] === "scripting" ? "book-scripting" : "book-writing", bookId: decodeURIComponent(match[1]) };

  // The Scripts of a chapter, in Scripting, are a page of that chapter: of its folder once it is written; a chapter only planned in the Synopsis is named by
  // its number (`/scripting/<n>`), as the environments read the address (`environmentOfPath`).
  match = /^\/app\/books\/([^/]+)\/scripting\/([^/]+)$/.exec(clean);
  if (match) {
    const location = environmentOfPath(clean);
    if (location?.chapterSlug) return { kind: "chapter", bookId: location.bookId, chapterId: location.chapterSlug };
    return { kind: "book-scripting", bookId: location?.bookId ?? decodeURIComponent(match[1]), ...(location?.chapterNumber ? { chapterNumber: location.chapterNumber } : {}) };
  }

  match = /^\/app\/books\/([^/]+)\/autopilot$/.exec(clean);
  if (match) return { kind: "book-autopilot", bookId: decodeURIComponent(match[1]) };

  match = /^\/app\/books\/([^/]+)\/autopilot\/settings$/.exec(clean);
  if (match) return { kind: "book-autopilot-settings", bookId: decodeURIComponent(match[1]) };

  match = /^\/app\/books\/([^/]+)\/director$/.exec(clean);
  if (match) return { kind: "book-director", bookId: decodeURIComponent(match[1]) };

  match = /^\/app\/books\/([^/]+)\/brainstormer$/.exec(clean);
  if (match) return { kind: "book-brainstormer", bookId: decodeURIComponent(match[1]) };

  match = /^\/app\/books\/([^/]+)\/assets$/.exec(clean);
  if (match) return { kind: "book-assets", bookId: decodeURIComponent(match[1]) };

  match = /^\/app\/books\/([^/]+)\/ghostwriters$/.exec(clean);
  if (match) return { kind: "book-ghostwriters", bookId: decodeURIComponent(match[1]) };

  match = /^\/app\/books\/([^/]+)\/evaluation-style$/.exec(clean);
  if (match) return { kind: "book-evaluation-style", bookId: decodeURIComponent(match[1]) };

  match = /^\/app\/books\/([^/]+)\/simulated-readers$/.exec(clean);
  if (match) return { kind: "book-simulated-readers", bookId: decodeURIComponent(match[1]) };
  match = /^\/app\/books\/([^/]+)\/(provocateurs|guardians)$/.exec(clean);
  if (match) return { kind: match[2] === "guardians" ? "book-guardians" : "book-provocateurs", bookId: decodeURIComponent(match[1]) };

  match = /^\/app\/books\/([^/]+)\/research\/([^/]+)$/.exec(clean);
  if (match) return { kind: "research-detail", bookId: decodeURIComponent(match[1]), researchSlug: decodeURIComponent(match[2]) };

  match = /^\/app\/books\/([^/]+)\/research$/.exec(clean);
  if (match) return { kind: "research", bookId: decodeURIComponent(match[1]) };

  match = /^\/app\/books\/([^/]+)\/settings$/.exec(clean);
  if (match) return { kind: "book-settings", bookId: decodeURIComponent(match[1]) };

  match = /^\/app\/books\/([^/]+)\/audit$/.exec(clean);
  if (match) return { kind: "book-audit", bookId: decodeURIComponent(match[1]) };

  match = /^\/app\/books\/([^/]+)\/canon\/([^/]+)\/([^/]+)$/.exec(clean);
  if (match) {
    return {
      kind: "canon",
      bookId: decodeURIComponent(match[1]),
      section: decodeURIComponent(match[2]),
      slug: decodeURIComponent(match[3]),
    };
  }

  match = /^\/app\/books\/([^/]+)\/chapters\/([^/]+)\/paragraphs\/([^/]+)\/workspace\/([^/]+)$/.exec(clean);
  if (match) {
    return {
      kind: "paragraph-workspace",
      bookId: decodeURIComponent(match[1]),
      chapterId: decodeURIComponent(match[2]),
      paragraphNum: decodeURIComponent(match[3]),
      workspaceKind: decodeURIComponent(match[4]),
    };
  }

  match = /^\/app\/books\/([^/]+)\/chapters\/([^/]+)\/paragraphs\/([^/]+)\/reader-evaluations$/.exec(clean);
  if (match) return { kind: "paragraph-reader-evaluations", bookId: decodeURIComponent(match[1]), chapterId: decodeURIComponent(match[2]), paragraphNum: decodeURIComponent(match[3]) };

  match = /^\/app\/books\/([^/]+)\/chapters\/([^/]+)\/paragraphs\/([^/]+)\/audit$/.exec(clean);
  if (match) return { kind: "paragraph-audit", bookId: decodeURIComponent(match[1]), chapterId: decodeURIComponent(match[2]), paragraphNum: decodeURIComponent(match[3]) };

  match = /^\/app\/books\/([^/]+)\/chapters\/([^/]+)\/reader-evaluations$/.exec(clean);
  if (match) return { kind: "chapter-reader-evaluations", bookId: decodeURIComponent(match[1]), chapterId: decodeURIComponent(match[2]) };

  match = /^\/app\/books\/([^/]+)\/chapters\/([^/]+)\/audit$/.exec(clean);
  if (match) return { kind: "chapter-audit", bookId: decodeURIComponent(match[1]), chapterId: decodeURIComponent(match[2]) };

  match = /^\/app\/books\/([^/]+)\/chapters\/([^/]+)\/workspace\/([^/]+)$/.exec(clean);
  if (match) {
    return {
      kind: "chapter-workspace",
      bookId: decodeURIComponent(match[1]),
      chapterId: decodeURIComponent(match[2]),
      workspaceKind: decodeURIComponent(match[3]),
    };
  }

  match = /^\/app\/books\/([^/]+)\/chapters\/([^/]+)\/(drafts|scripts|annotations)$/.exec(clean);
  if (match) {
    return {
      kind: "chapter",
      bookId: decodeURIComponent(match[1]),
      chapterId: decodeURIComponent(match[2]),
    };
  }

  match = /^\/app\/books\/([^/]+)\/chapters\/([^/]+)\/paragraphs\/([^/]+)\/split$/.exec(clean);
  if (match) {
    return {
      kind: "paragraph",
      bookId: decodeURIComponent(match[1]),
      chapterId: decodeURIComponent(match[2]),
      paragraphNum: decodeURIComponent(match[3]),
    };
  }

  match = /^\/app\/books\/([^/]+)\/chapters\/([^/]+)\/paragraphs\/([^/]+)$/.exec(clean);
  if (match) {
    return {
      kind: "paragraph",
      bookId: decodeURIComponent(match[1]),
      chapterId: decodeURIComponent(match[2]),
      paragraphNum: decodeURIComponent(match[3]),
    };
  }

  match = /^\/app\/books\/([^/]+)\/chapters\/([^/]+)$/.exec(clean);
  if (match) {
    return {
      kind: "chapter",
      bookId: decodeURIComponent(match[1]),
      chapterId: decodeURIComponent(match[2]),
    };
  }

  match = /^\/app\/books\/([^/]+)$/.exec(clean);
  if (match) return { kind: "book", bookId: decodeURIComponent(match[1]) };

  return { kind: "other", pathname };
}

export async function loadWriterContext(
  pathname: string,
  settings: AppSettings,
  books: BookEntry[],
  structures: Record<string, BookStructure>,
  workingBranches: Record<string, string>,
  requestedBranch?: string,
  readFile: typeof loadFileContent = loadFileContent,
  signal?: AbortSignal,
): Promise<LoadedWriterContext> {
  signal?.throwIfAborted();
  const route = parseAppRoute(pathname);
  const bookId = "bookId" in route ? route.bookId : null;
  const book = bookId ? books.find((entry) => entry.id === bookId) ?? null : null;
  const structure = bookId ? structures[bookId] ?? null : null;
  const chapter =
    structure && "chapterId" in route
      ? structure.chapters.find((entry) => entry.slug === route.chapterId) ?? null
      : null;
  const paragraph =
    chapter && "paragraphNum" in route
      ? chapter.paragraphs.find((entry) => entry.number === route.paragraphNum) ?? null
      : null;

  const token = book ? resolveWorkingCopyToken(book, settings) : "";
  const branchResolution = bookId ? resolveAuthoritativeBranch({ activeBranch: book?.activeBranch, workingBranch: requestedBranch ?? workingBranches[bookId], loadedBranch: structure?.loadedBranch, defaultBranch: structure?.defaultBranch }) : null;
  const readBranch = branchResolution?.branch;
  const branchReady = Boolean(!structure || branchResolution?.structureMatches);
  const relevantFiles: Array<{ path: string; content: string }> = [];
  const loaded = new Set<string>();
  const secretAccess = structure ? secretAccessMapForRoute({ structure, route, chapter }) : new Map<string, SecretAccess>();
  const availableFiles = structure ? buildAvailableFileManifest(structure, secretAccess) : [];
  let instructions = "";

  if (book && structure && token && branchReady) {
    const pushFile = async (path: string | undefined, required = false) => {
      if (!path || loaded.has(path)) return;
      if (isSecretPath(path) && !canDiscloseSecretBody(secretAccess.get(path) ?? "hidden")) return;
      try {
        const content = await readFile(token, book.owner, book.repo, inBook(book, path), readBranch, signal);
        signal?.throwIfAborted();
        relevantFiles.push({ path, content });
        loaded.add(path);
      } catch (error) {
        // A book with no working copy here and no credential has no source of files: the context goes without them, as it did without a token.
        if (isRepositoryError(error, "no-credential") || (!required && isRepositoryNotFoundError(error))) return;
        throw error;
      }
    };

    const ghostwriterSlug = paragraph?.ghostwriter || chapter?.ghostwriter || structure.ghostwriter;
    await pushFile(structure.ghostwriters.find((entry) => entry.slug === ghostwriterSlug)?.path);
    await pushFile(structure.plotPath);

    if (chapter) {
      await pushFile("book.md");
      await pushFile(`resumes/chapters/${chapter.slug}.md`);
      await pushFile(`evaluations/chapters/${chapter.slug}.md`);
    }

    switch (route.kind) {
      case "book":
      case "book-dashboard":
      case "book-annotations":
      case "book-assets":
      case "book-ghostwriters":
      case "book-evaluation-style":
        await pushFile("evaluation-guidelines.md");
        await pushFile("book.md");
        break;
      case "book-simulated-readers":
        await Promise.all(structure.readerPersonas.map((entry) => pushFile(entry.path)));
        break;
      case "book-memory":
        await pushFile("memory/book.md");
        break;
      case "book-auditors":
        await pushFile("evaluation-guidelines.md");
        await Promise.all((structure.searchableFiles ?? []).filter((file) => /^auditors\/[^/]+\.md$/.test(file.path)).slice(0, 12).map((file) => pushFile(file.path)));
        break;
      case "book-saga":
        await pushFile("saga.md");
        await pushFile("book.md");
        await pushFile("bible/decisions.md");
        break;
      case "book-provocateurs":
      case "book-guardians": {
        // The family's own files, and the old voices (wildcards/) that are read until the author moves them.
        const folder = route.kind === "book-guardians" ? "guardians/" : "provocateurs/";
        await Promise.all((structure.searchableFiles ?? []).filter((file) => file.path.startsWith(folder) && /^[^/]+\/[^/]+\.md$/.test(file.path)).slice(0, 12).map((file) => pushFile(file.path)));
        await Promise.all((structure.wildcards ?? []).map((entry) => pushFile(entry.path)));
        break;
      }
      case "book-autopilot":
      case "book-autopilot-settings":
      case "book-outline": {
        await pushFile("book.md");
        await pushFile("story-design.md");
        await pushFile("context.md");
        await pushFile("brainstormer.md");
        await pushFile("bible/decisions.md");
        await pushFile("bible/themes.md");
        await pushFile("bible/world.md");
        await pushFile("bible/threads.md");
        const guidelines = (structure.searchableFiles ?? []).filter((file) => /^guidelines\/[^/]+\.md$/.test(file.path)).slice(0, 8);
        await Promise.all(guidelines.map((file) => pushFile(file.path)));
        await pushFile(structure.plotPath);
        await pushOutline(relevantFiles, loaded, (path) => readFile(token, book.owner, book.repo, inBook(book, path), readBranch, signal), book.id, signal);
        break;
      }
      case "book-brainstormer":
        if (structure.rootFiles?.some((file) => file.path === "brainstormer.md")) await pushFile("brainstormer.md");
        await pushFile("book.md");
        break;
      case "book-director":
        if (structure.rootFiles?.some((file) => file.path === "director.md")) await pushFile("director.md");
        await pushFile("book.md");
        break;
      case "reader":
      case "book-export":
      case "research":
      case "research-detail":
      case "book-settings":
      case "app-home":
        await pushFile("book.md");
        await pushFile(structure.plotPath);
        if (route.kind === "research-detail") await pushFile(resolveResearchDetailPath(structure, route.researchSlug), true);
        break;
      case "book-audit":
        await pushFile("audit/book.md");
        await pushFile("book.md");
        break;
      case "chapter":
        await pushFile(`${chapter?.path}/chapter.md`, true);
        await Promise.all((chapter?.paragraphs ?? []).slice(0, 12).map((entry) => pushFile(entry.path)));
        break;
      case "chapter-workspace":
        await pushFile(`${chapter?.path}/chapter.md`, true);
        await pushFile(resolveWorkspacePath(chapter, null, route.workspaceKind));
        break;
      case "paragraph":
        await pushFile(`${chapter?.path}/chapter.md`);
        await pushFile(paragraph?.path, true);
        break;
      case "paragraph-workspace":
        await pushFile(paragraph?.path, true);
        await pushFile(resolveWorkspacePath(chapter, paragraph, route.workspaceKind));
        break;
      case "chapter-reader-evaluations":
        await Promise.all((chapter?.paragraphs ?? []).map((entry) => pushFile(entry.path)));
        break;
      case "paragraph-reader-evaluations":
        await pushFile(paragraph?.path, true);
        break;
      case "chapter-audit":
        await pushFile(`audit/chapters/${route.chapterId}/chapter.md`);
        await pushFile(`${chapter?.path}/chapter.md`);
        break;
      case "paragraph-audit": {
        const slug = paragraph ? (paragraph.path.split("/").pop() ?? "").replace(/\.md$/i, "") : route.paragraphNum;
        await pushFile(`audit/chapters/${route.chapterId}/paragraphs/${slug}.md`);
        await pushFile(paragraph?.path);
        break;
      }
      case "canon":
        await pushFile(resolveCanonPath(route.section, route.slug), route.section !== "secrets");
        break;
      default:
        break;
    }

    // The author's persistent instructions of the page's unit (B32): a book without them, or with a file that cannot be read, has none.
    try {
      const set = unitInstructionsOf(await readFile(token, book.owner, book.repo, inBook(book, INSTRUCTIONS_FILE), readBranch, signal));
      instructions = unitInstructionsText(set, instructionLevelOfRoute(route, pathname), chapter ?? undefined, paragraph ?? undefined);
    } catch {
      signal?.throwIfAborted();
    }
  }

  return {
    route,
    book,
    structure,
    chapter,
    paragraph,
    title: buildContextTitle(route, structure, chapter, paragraph),
    summary: buildContextSummary(route, book, structure, chapter, paragraph),
    availableFiles,
    relevantFiles,
    loadedFilePaths: [...loaded],
    noteTargetPath: buildNoteTargetPath(route, chapter),
    branch: readBranch,
    branchReady,
    ...(instructions ? { instructions } : {}),
  };
}

/** Entries of the outline around the one in focus that a request reads, and the characters of each: the outline has no maximum. */
const OUTLINE_WINDOW = 5;
const OUTLINE_ENTRY_CHARS = 1_500;
const OUTLINE_BOOK_CHARS = 3_000;

function clipped(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max).trimEnd()}\n[…]` : text;
}

/**
 * The outline as the Copilot reads it on the Outline page and on the autopilot's pages, where «chapter N» is its entry N: the idea of the book
 * and the entries around the one the author is working on (the first ones when none is), each cut to a few lines. The files that do not exist are
 * left out.
 */
async function pushOutline(files: Array<{ path: string; content: string }>, loaded: Set<string>, read: (path: string) => Promise<string>, bookId: string, signal?: AbortSignal): Promise<void> {
  const focus = useOutlineFocusStore.getState();
  const center = focus.bookId === bookId && focus.number ? focus.number : 1;
  const first = Math.max(1, center - OUTLINE_WINDOW);
  const paths = ["outline/book.md", ...Array.from({ length: OUTLINE_WINDOW * 2 + 1 }, (_, index) => `outline/chapters/${String(first + index).padStart(3, "0")}.md`)];
  for (const path of paths) {
    if (loaded.has(path)) continue;
    try {
      const content = await read(path);
      signal?.throwIfAborted();
      files.push({ path, content: clipped(content, path === "outline/book.md" ? OUTLINE_BOOK_CHARS : OUTLINE_ENTRY_CHARS) });
      loaded.add(path);
    } catch (error) {
      if (!isRepositoryNotFoundError(error)) throw error;
    }
  }
}

export function buildContextTitle(
  route: AppRouteContext,
  structure: BookStructure | null,
  chapter: Chapter | null,
  paragraph: Paragraph | null,
): string {
  switch (route.kind) {
    case "book": return structure?.title ?? "Book";
    case "book-dashboard": return "Book dashboard";
    case "book-saga": return "Saga";
    case "project": return "Project";
    case "book-auditors": return "Auditors";
    case "book-researchers": return "Researchers";
    case "book-memory": return "Book memory";
    case "book-annotations": return "Annotations of the book";
    case "book-outline": return route.view === "bible" ? "Story Bible" : route.view === "studio" ? "Planning Studio" : route.view === "network" ? "Narrative network" : route.view === "memory" ? "Decision register" : "Synopsis";
    case "book-scripting": return "Scripting";
    case "book-writing": return "Writing";
    case "book-autopilot": return "Autopilot";
    case "book-autopilot-settings": return "Autopilot configuration";
    case "book-director": return "Director";
    case "book-brainstormer": return "Brainstormer";
    case "book-assets": return "Book assets";
    case "book-ghostwriters": return "Ghostwriters";
    case "book-evaluation-style": return "Evaluation Style";
    case "book-simulated-readers":
      return "Simulated Readers";
    case "book-team":
      return "Team";
    case "book-squads":
      return "Editorial squads";
    case "book-provocateurs":
      return "Provocateurs";
    case "book-guardians":
      return "Guardians";
    case "chapter-reader-evaluations":
    case "paragraph-reader-evaluations":
      return "Reader Evaluations";
    case "book-audit":
    case "chapter-audit":
    case "paragraph-audit":
      return "Audit";
    case "reader":
    case "research":
      return structure?.title ?? "Book";
    case "research-detail":
      return structure?.researchFiles.find((file) => file.slug === route.researchSlug)?.title ?? route.researchSlug;
    case "chapter":
    case "chapter-workspace":
      return chapter?.title ?? route.chapterId;
    case "paragraph":
    case "paragraph-workspace":
      return paragraph?.title ?? route.paragraphNum;
    case "canon":
      return `${route.section} / ${route.slug}`;
    case "book-export":
      return "Book export";
    case "book-settings":
      return "Book settings";
    case "app-home":
      return "Library";
    case "app-page":
      return route.page.split("/").pop()?.replace(/-/g, " ") ?? "Narrarium";
    default:
      return "Narrarium";
  }
}

export function buildContextSummary(
  route: AppRouteContext,
  book: BookEntry | null,
  structure: BookStructure | null,
  chapter: Chapter | null,
  paragraph: Paragraph | null,
): string {
  switch (route.kind) {
    case "book": return `Book context for ${structure?.title ?? book?.name ?? "book"}.`;
    case "book-dashboard": return `Dashboard for ${structure?.title ?? book?.name ?? "book"}.`;
    case "book-scripting": return route.chapterNumber
      ? `The Scripts of chapter ${route.chapterNumber} of ${structure?.title ?? book?.name ?? "book"}, a chapter only planned in the Synopsis so far: its Scripts are made from its entry.`
      : `The Scripting environment of ${structure?.title ?? book?.name ?? "book"}: every chapter with the state of its Scripts.`;
    case "book-writing": return `The Writing environment of ${structure?.title ?? book?.name ?? "book"}: every chapter with the state of its drafts and its prose.`;
    case "book-memory": return `The book memory of ${structure?.title ?? book?.name ?? "book"}: the machine-kept state of the facts of the book (premise, characters now, open threads, established facts, timeline, style rules, locked decisions) with the sources of each entry, in memory/book.md; the author edits, pins and excludes entries, and sets the limits of what its updates cost. The description of the book stays the author's.`;
    case "book-auditors": return `The auditors of ${structure?.title ?? book?.name ?? "book"}: the editorial checks (the Custodians included) with their mandate, scope and evidence, the book's changes of them (auditors/<slug>.md) and the evaluation style as the editorial evaluation.`;
    case "book-saga": return `The saga ${structure?.title ?? book?.name ?? ""}: its volumes in reading order (saga.md), its shared canon and decisions, which every volume inherits.`;
    case "book-annotations": return `The annotations of ${structure?.title ?? book?.name ?? "book"}: the passages the author marked while reading, with their tags, notes and status (open, later, handled, dismissed), by chapter. Nothing is changed without the author.`;
    case "book-outline": {
      const name = structure?.title ?? book?.name ?? "book";
      if (route.view === "bible") return `Story Bible of ${name}: the shared themes, audience, world rules, decisions, open questions, threads and design checks that guide every agent. Canon entries are read from their own files, not duplicated here.`;
      if (route.view === "studio") return `Planning Studio of ${name}: the editorial runs on the Synopsis, the chapters and the prose, their drafts beside the active text (kept, used or chosen by the Director), the alternatives explored beside the book, the changes applied together and the versions of the Synopsis. Nothing replaces the active text until the author chooses.`;
      if (route.view === "network") return `Narrative network of ${name}: threads with their setups, clues and payoffs, arcs, knowledge, causes and contracts, chapter by chapter, with the issues they show (bible/threads.md and the other files of the network).`;
      if (route.view === "memory") return `Decision register (the editorial memory) of ${name}: the ideas and findings of every agent with who gave them, the Director's and the author's decisions and their reasons, what was accepted, implemented and verified (bible/ideas.yml and its archive).`;
      return `Synopsis (the outline) of ${name}: the idea of the book (outline/book.md, its description) and one entry per chapter (outline/chapters/<NNN>.md) with a hypothetical title, what happens and its ghostwriter. The autopilot follows it as binding.`;
    }
    case "book-autopilot": return `Autopilot of ${structure?.title ?? book?.name ?? "book"}, live: what it is doing, its history, its plan and the author's permanent rules.`;
    case "book-autopilot-settings": return `Autopilot configuration for ${structure?.title ?? book?.name ?? "book"}: the brief, how it reviews and publishes the book, the author's permanent rules and the profiles it uses.`;
    case "book-director": return `Director profile and opinions for ${structure?.title ?? book?.name ?? "book"}.`;
    case "book-brainstormer": return `Brainstormer profile for ${structure?.title ?? book?.name ?? "book"}.`;
    case "book-assets": return `Assets for ${structure?.title ?? book?.name ?? "book"}.`;
    case "book-ghostwriters": return `Ghostwriters for ${structure?.title ?? book?.name ?? "book"}.`;
    case "book-evaluation-style": return `Editing evaluation style for ${structure?.title ?? book?.name ?? "book"}.`;
    case "book-simulated-readers":
      return `Managing simulated readers for ${structure?.title ?? book?.name ?? "book"}.`;
    case "book-team":
      return `The team of ${structure?.title ?? book?.name ?? "book"}: the Director, Brainstormer, Ghostwriters, Researchers, Provocateurs, Guardians, Auditors, evaluation style and simulated readers, each with its own page.`;
    case "book-squads":
      return `The editorial squads of ${structure?.title ?? book?.name ?? "book"}: the lineups of the team for design, Scripts and writing (who makes the work, who challenges it, who votes and who decides), several for each family, with one default the autopilot fields.`;
    case "book-provocateurs":
      return `Managing the Provocateurs of the editorial team (who challenge the work with divergent ideas and objections) for ${structure?.title ?? book?.name ?? "book"}.`;
    case "book-guardians":
      return `Managing the Guardians of the editorial team (who defend what works and contest what makes it worse) for ${structure?.title ?? book?.name ?? "book"}.`;
    case "chapter-reader-evaluations":
      return `Simulated-reader evaluations for chapter ${chapter?.title ?? route.chapterId}.`;
    case "paragraph-reader-evaluations":
      return `Simulated-reader evaluations for paragraph ${paragraph?.title ?? route.paragraphNum}.`;
    case "book-audit":
      return `Audit report for ${structure?.title ?? book?.name ?? route.bookId}.`;
    case "chapter-audit":
      return `Audit report for chapter ${chapter?.title ?? route.chapterId}.`;
    case "paragraph-audit":
      return `Audit report for paragraph ${paragraph?.title ?? route.paragraphNum} in chapter ${chapter?.title ?? route.chapterId}.`;
    case "reader":
    case "book-export":
    case "research":
      return `${book?.owner}/${book?.repo}\nChapters: ${structure?.chapters.length ?? 0}`;
    case "research-detail":
      return `Research document ${route.researchSlug} in ${book?.owner}/${book?.repo}.`;
    case "chapter":
      return `Chapter ${chapter?.slug ?? route.chapterId} with ${chapter?.paragraphs.length ?? 0} paragraphs.`;
    case "paragraph":
      return `Paragraph ${paragraph?.number ?? route.paragraphNum} in chapter ${chapter?.slug ?? route.chapterId}.`;
    case "chapter-workspace":
      return `Workspace ${route.workspaceKind} for chapter ${chapter?.slug ?? route.chapterId}.`;
    case "paragraph-workspace":
      return `Workspace ${route.workspaceKind} for paragraph ${paragraph?.number ?? route.paragraphNum}.`;
    case "canon":
      return `Editing canon entity ${route.slug} in ${route.section}.`;
    case "book-researchers":
      return `The researchers of ${structure?.title ?? book?.name ?? "book"}: the profiles that answer questions of fact, with their mandate, modes, sources and limits.`;
    case "book-settings":
      return `Settings for ${book?.name ?? route.bookId}.`;
    case "app-home":
      return "Narrarium library.";
    case "project":
      return `A project of the library (its repository holds books and sagas): the page that lists them and adds a book or a saga.`;
    case "app-page":
      return `Narrarium application page: ${route.page}.`;
    default:
      return route.pathname;
  }
}

function buildNoteTargetPath(route: AppRouteContext, chapter: Chapter | null): string | null {
  if (route.kind === "chapter" || route.kind === "paragraph" || route.kind === "chapter-workspace" || route.kind === "paragraph-workspace" || route.kind === "chapter-audit" || route.kind === "paragraph-audit") {
    return chapter ? `drafts/${chapter.slug}/notes.md` : null;
  }
  if (route.kind === "book" || route.kind === "book-dashboard" || route.kind === "book-saga" || route.kind === "book-auditors" || route.kind === "book-researchers" || route.kind === "book-memory" || route.kind === "book-annotations" || route.kind === "book-outline" || route.kind === "book-scripting" || route.kind === "book-writing" || route.kind === "book-autopilot" || route.kind === "book-autopilot-settings" || route.kind === "book-director" || route.kind === "book-brainstormer" || route.kind === "book-assets" || route.kind === "book-ghostwriters" || route.kind === "book-evaluation-style" || route.kind === "book-simulated-readers" || route.kind === "book-team" || route.kind === "book-provocateurs" || route.kind === "book-guardians" || route.kind === "reader" || route.kind === "book-export" || route.kind === "research" || route.kind === "research-detail" || route.kind === "canon" || route.kind === "book-settings" || route.kind === "book-audit" || route.kind === "app-home") {
    return "notes.md";
  }
  return null;
}

function resolveCanonPath(section: string, slug: string): string | undefined {
  switch (section) {
    case "characters":
      return `characters/${slug}.md`;
    case "locations":
      return `locations/${slug}.md`;
    case "factions":
      return `factions/${slug}.md`;
    case "items":
      return `items/${slug}.md`;
    case "secrets":
      return `secrets/${slug}.md`;
    case "timelines":
      return `timelines/events/${slug}.md`;
    default:
      return undefined;
  }
}

function resolveWorkspacePath(
  chapter: Chapter | null,
  paragraph: Paragraph | null,
  workspaceKind: string,
): string | undefined {
  if (!chapter) return undefined;
  if (!paragraph) {
    if (workspaceKind === "draft") return chapter.draftPath;
    if (workspaceKind === "resume") return `resumes/chapters/${chapter.slug}.md`;
    if (workspaceKind === "evaluation") return `evaluations/chapters/${chapter.slug}.md`;
    return undefined;
  }

  const slug = (paragraph.path.split("/").pop() ?? "").replace(/\.md$/i, "");
  if (workspaceKind === "draft") return paragraph.draftPath;
  if (workspaceKind === "script") return `scripts/${chapter.slug}/${slug}.md`;
  if (workspaceKind === "evaluation") return `evaluations/paragraphs/${chapter.slug}/${slug}.md`;
  return undefined;
}


export function resolveResearchDetailPath(structure: BookStructure, researchSlug: string): string | undefined {
  return structure.researchFiles.find((file) => file.slug === researchSlug)?.path;
}

export function buildAvailableFileManifest(structure: BookStructure, secretAccess: ReadonlyMap<string, SecretAccess> = new Map()): AvailableFile[] {
  const files: AvailableFile[] = [];
  const add = (path: string | undefined, role: string, exists = true) => {
    if (path) files.push({ path, role, exists });
  };

  add("book.md", "book metadata");
  const existingFirstClassPaths = new Set((structure.firstClassFiles ?? structure.rootFiles ?? []).map((file) => file.path));
  ["context.md", "ideas.md", "story-design.md", "notes.md", "promoted.md", "evaluation-guidelines.md", "state/current.md", "state/status.md", "state/script-ledger.md", "resumes/total.md", "evaluations/total.md"].forEach((path) => add(path, "first-class conventional file", existingFirstClassPaths.has(path)));
  add(structure.plotPath, "plot");
  structure.ghostwriters.forEach((file) => add(file.path, "ghostwriter"));
  structure.readerPersonas.forEach((file) => add(file.path, "simulated reader persona"));
  structure.readerEvaluationFiles.forEach((file) => add(file.path, file.path.includes("/summaries/") ? "reader evaluation summary" : "reader evaluation"));
  structure.auditFiles.forEach((file) => add(file.path, "audit report"));
  structure.researchFiles.forEach((file) => add(file.path, "research document"));
  structure.notesFiles.forEach((file) => add(file.path, "note"));
  structure.operationManifestFiles.forEach((file) => add(file.path, "operation manifest"));
  (structure.searchableFiles ?? []).filter((file) => !isSecretPath(file.path)).forEach((file) => add(file.path, file.role, true));

  for (const chapter of structure.chapters) {
    add(`${chapter.path}/chapter.md`, "chapter metadata/body");
    add(chapter.draftPath, "chapter draft");
    add(`resumes/chapters/${chapter.slug}.md`, "chapter resume", chapter.hasResume);
    add(`evaluations/chapters/${chapter.slug}.md`, "chapter evaluation", chapter.hasEvaluation);
    for (const paragraph of chapter.paragraphs) {
      add(paragraph.path, "paragraph");
      add(paragraph.draftPath, "paragraph draft");
      const slug = (paragraph.path.split("/").pop() ?? "").replace(/\.md$/i, "");
      add(`scripts/${chapter.slug}/${slug}.md`, "scene script", Boolean(paragraph.scriptPath));
      add(`evaluations/paragraphs/${chapter.slug}/${slug}.md`, "paragraph evaluation", Boolean(paragraph.evaluationPath));
    }
  }

  const canon = [
    ...structure.characters.map((file) => ({ path: file.path, role: "character", exists: true })),
    ...structure.locations.map((file) => ({ path: file.path, role: "location", exists: true })),
    ...structure.factions.map((file) => ({ path: file.path, role: "faction", exists: true })),
    ...structure.items.map((file) => ({ path: file.path, role: "item", exists: true })),
    ...visibleSecretManifestEntries(structure.secrets, secretAccess),
    ...structure.timelines.map((file) => ({ path: file.path, role: "timeline event", exists: true })),
  ];
  files.push(...canon);

  const byPath = new Map<string, AvailableFile>();
  for (const file of files) {
    const previous = byPath.get(file.path);
    if (!previous || (!previous.exists && file.exists)) byPath.set(file.path, file);
  }
  return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
}
