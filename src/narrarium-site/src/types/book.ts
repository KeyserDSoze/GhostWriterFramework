// ─── Narrarium repository structure ──────────────────────────────────────────
// These types mirror the on-disk layout of a Narrarium book repository.

export interface BookFile {
  path: string;
  sha: string;
  size: number;
  /** Present only when the file was fetched with explicit content request */
  content?: string;
  /** Display name from the file's frontmatter (title/name); falls back to the slug when absent. */
  name?: string;
  /** Primary image path (assets/<section>/<slug>/primary.*) when one exists. */
  imagePath?: string;
  /** Spoiler thresholds are populated for secret files so access can be decided without loading their bodies. */
  knownFrom?: string;
  revealIn?: string;
}

export interface ResearchFile {
  /** File path inside the repo, e.g. research/2024-01-15-rome.md */
  path: string;
  sha: string;
  /** Slug derived from filename */
  slug: string;
  /** Display title from frontmatter, falls back to slug */
  title: string;
}

export interface NoteFile {
  /** File path inside the repo, e.g. notes/idea-for-chapter-3.md */
  path: string;
  sha: string;
  /** Slug derived from filename */
  slug: string;
  /** Display title from frontmatter, falls back to slug */
  title: string;
}

export interface Ghostwriter {
  slug: string;
  path: string;
  name: string;
}

export interface ReaderPersonaFile {
  slug: string;
  path: string;
  name: string;
}

export interface SelectedProfileFile {
  id: string;
  slug: string;
  path: string;
  name: string;
}

export type CanonSection =
  | "characters"
  | "locations"
  | "factions"
  | "items"
  | "timelines"
  | "secrets";

export interface CanonEntry {
  section: CanonSection;
  /** Filename without extension */
  slug: string;
  path: string;
  /** Frontmatter fields parsed from the markdown file */
  frontmatter: Record<string, unknown>;
  /** Prose body (markdown below the frontmatter) */
  body: string;
}

export interface Paragraph {
  /** e.g. "001", "002" */
  number: string;
  /** Human-readable title derived from filename, e.g. "At the Gate" */
  title: string;
  path: string;
  /** Blob/content revision observed when this paragraph was loaded. */
  revision?: string;
  /** Optional paragraph-level ghostwriter slug from paragraph frontmatter. */
  ghostwriter?: string;
  /** The stable uid of the scene (`uid` of its frontmatter, D16), when it has one. */
  uid?: string;
  draftPath?: string;
  scriptPath?: string;
  evaluationPath?: string;
  auditPath?: string;
  imagePath?: string;
  imagePromptPath?: string;
  body?: string;
}

export interface Chapter {
  /** e.g. "001-the-arrival" */
  slug: string;
  /** Chapter folder path: chapters/001-the-arrival/ */
  path: string;
  title: string;
  /** Optional chapter-level ghostwriter slug from chapter.md frontmatter. */
  ghostwriter?: string;
  /** The stable uid of the chapter (`uid` of chapter.md, D16), when it has one: the same as its Synopsis entry's. */
  uid?: string;
  paragraphs: Paragraph[];
  draftPath?: string;
  auditPath?: string;
  imagePath?: string;
  imagePromptPath?: string;
  hasResume: boolean;
  hasEvaluation: boolean;
}

export interface BookStructure {
  /** book.md metadata */
  title: string;
  description: string;
  /** Optional language code from book.md frontmatter, e.g. en or it. */
  language?: string;
  /** Optional default ghostwriter slug from book.md frontmatter. */
  ghostwriter?: string;
  directorProfileId?: string;
  brainstormerProfileId?: string;
  evaluationStyleId?: string;
  directorProfiles?: SelectedProfileFile[];
  brainstormerProfiles?: SelectedProfileFile[];
  evaluationStyles?: SelectedProfileFile[];
  owner: string;
  repo: string;
  defaultBranch: string;
  loadedBranch: string;
  /** Existing first-class Markdown files at repository root. */
  rootFiles?: BookFile[];
  /** Existing conventional context/state/summary files represented explicitly in the assistant manifest. */
  firstClassFiles?: BookFile[];
  /** Every confirmed searchable Markdown/text file with a semantic or fallback role. */
  searchableFiles?: Array<BookFile & { role: string }>;
  bookCoverPath?: string;
  bookCoverPromptPath?: string;
  bookAuditPath?: string;
  chapters: Chapter[];
  characters: BookFile[];
  locations: BookFile[];
  factions: BookFile[];
  items: BookFile[];
  timelines: BookFile[];
  secrets: BookFile[];
  plotPath?: string;
  /** ghostwriters/<slug>.md profiles */
  ghostwriters: Ghostwriter[];
  /** personas/<slug>.md reader persona overrides and custom profiles */
  readerPersonas: ReaderPersonaFile[];
  /** wildcards/<slug>.md: the book's wildcards («Fuori dal coro»), changes of built-in ones and the author's own. Absent from a structure made before they existed. */
  wildcards?: ReaderPersonaFile[];
  /** saved ReaderEvaluation and ReaderEvaluationSummary markdown files */
  readerEvaluationFiles: BookFile[];
  /** Canonical rewrite-from-reader-feedback operation manifest files. */
  operationManifestFiles: BookFile[];
  /** Markdown files below audit/ */
  auditFiles: BookFile[];
  /**
   * The files of the annotations (`annotations/chapters/<chapter>.yml` and `annotations/tags.yml`) with their text, as the working copy had them when
   * the structure was read. Absent in a structure that did not read them.
   */
  annotationFiles?: BookFile[];
  /** research/*.md files */
  researchFiles: ResearchFile[];
  /** notes/*.md quick personal notes */
  notesFiles: NoteFile[];
}
