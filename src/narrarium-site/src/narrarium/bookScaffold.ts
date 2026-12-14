import { stringify } from "yaml";
import { slugCode, transliterate } from "narrarium/slug";
import { defaultEvaluationGuidelinesMarkdown } from "@/narrarium/defaultGuidelines";
import { builtinReaderPersonas, serializeReaderPersona } from "@/narrarium/readerPersona";
import { defaultGhostwriter, serializeGhostwriter } from "@/narrarium/ghostwriter";

function repositoryWords(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .replace(/-{2,}/g, "-")
    .toLowerCase();
}

/** The repository name suggested for a book title: Cyrillic and Greek are read, any other script becomes a stable code. */
export function defaultRepositoryName(title: string): string {
  const words = repositoryWords(title) || repositoryWords(transliterate(title)) || (title.trim() ? slugCode(title) : "");
  return words ? `book-${words}` : "";
}

/** The repository name suggested when a book that lives on this device is published: its name as it was, unless that has no letter or digit. */
export function defaultPublishRepositoryName(bookName: string): string {
  const plain = bookName.toLowerCase().replace(/[^a-z0-9._-]+/g, "-");
  return /[a-z0-9]/.test(plain) ? plain : defaultRepositoryName(bookName);
}

export interface InitialBookFile {
  path: string;
  content: string;
}

export interface InitialBookInput {
  title: string;
  author?: string;
  language?: string;
  /** The identity of the book (`bk-…`): the one `project.md` lists it under. A book in a project always has one. */
  uid?: string;
  /** The saga the book is a volume of (`saga:sg-…`): the back-link of the membership, written with the book. */
  sagaRef?: string;
}

export function buildInitialBookFiles(input: InitialBookInput): InitialBookFile[] {
  const title = input.title.trim() || "Untitled Book";
  const language = input.language?.trim() || "en";
  const author = input.author?.trim();
  const readerPersonas = builtinReaderPersonas(language).map((profile) => ({ path: `personas/${profile.slug}.md`, content: serializeReaderPersona(profile) }));
  const initialGhostwriter = defaultGhostwriter(language);
  return [
    {
      path: "README.md",
      content: `# ${title}\n\nNarrarium book repository.\n`,
    },
    {
      path: "book.md",
      content: renderMarkdown(clean({ type: "book", id: "book", title, author, language, canon: "draft", ghostwriter: initialGhostwriter.slug, uid: input.uid, saga: input.sagaRef }), "# Book\n\nDescribe the book here.\n"),
    },
    {
      path: "context.md",
      content: renderMarkdown(
        { type: "context", id: "context:book", title: "Book Context" },
        [
          "# Historical And Temporal Frame",
          "",
          "- Record the time period, historical pressures, and what people in this world can plausibly know or do.",
          "",
          "# Geographic Frame",
          "",
          "- Describe the core places, distances, climate, routes, and spatial constraints that should stay stable across the book.",
          "",
          "# Social And Political Frame",
          "",
          "- Note class pressure, institutions, factions, religion, law, trade, or any background power that shapes scenes before plot-specific events do.",
          "",
          "# Writing Implications",
          "",
          "- Translate the context above into concrete prose reminders for chapter and paragraph writing.",
        ].join("\n"),
      ),
    },
    {
      path: "ideas.md",
      content: renderMarkdown({ type: "note", id: "note:ideas", title: "Book Ideas", scope: "book", bucket: "ideas" }, "# Ideas\n\n- Add raw book ideas here.\n"),
    },
    {
      path: "notes.md",
      content: renderMarkdown({ type: "note", id: "note:book", title: "Book Notes", scope: "book", bucket: "notes" }, "# Notes\n\n- Add working notes here.\n"),
    },
    {
      path: "promoted.md",
      content: renderMarkdown({ type: "note", id: "note:promoted", title: "Promoted Items", scope: "book", bucket: "promoted" }, "# Promoted Items\n\nTrack ideas promoted into canon or manuscript work.\n"),
    },
    {
      path: "story-design.md",
      content: renderMarkdown({ type: "note", id: "note:story-design", title: "Story Design", scope: "story-design", bucket: "story-design" }, "# Story Design\n\n## Premise\n\n## Main Conflict\n\n## Character Arcs\n\n## Structure\n"),
    },
    {
      path: `ghostwriters/${initialGhostwriter.slug}.md`,
      content: serializeGhostwriter(initialGhostwriter),
    },
    {
      path: "guidelines/images.md",
      content: renderMarkdown(
        { type: "guideline", id: "guideline:images", title: "Image Style", scope: "visuals" },
        [
          "# Visual Direction",
          "",
          "- Default orientation: portrait",
          "- Default aspect ratio: 2:3",
          "- Keep recurring characters visually consistent across assets.",
          "",
          "# Recommended Prompts",
          "",
          "## Book Cover",
          "",
          "Template: <title>, cover illustration, <main subject>, <setting>, <mood>, portrait orientation, 2:3 ratio.",
        ].join("\n"),
      ),
    },
    {
      path: "timelines/main.md",
      content: renderMarkdown({ type: "timeline", id: "timeline:main", title: "Main Timeline", canon: "draft" }, "# Timeline\n\nList major chronological anchors here.\n"),
    },
    {
      path: "plot.md",
      content: renderMarkdown({ type: "plot", id: "plot:main", title: "Story Plot" }, "# Plot Overview\n\nNo chapters yet. Keep this file in sync as the book grows.\n\n# Chapter Map\n\nAdd chapters, then refresh this file so it tracks progression, reveals, and timeline anchors.\n"),
    },
    {
      path: "resumes/total.md",
      content: renderMarkdown({ type: "resume", id: "resume:total", title: "Total Resume" }, "# Book So Far\n\nKeep an up-to-date summary of the entire book here.\n"),
    },
    {
      path: "evaluations/total.md",
      content: renderMarkdown({ type: "evaluation", id: "evaluation:total", title: "Total Evaluation" }, "# Global Evaluation\n\nTrack continuity, pacing, style, and unresolved issues here.\n"),
    },
    {
      path: "evaluation-guidelines.md",
      content: defaultEvaluationGuidelinesMarkdown(language),
    },
    ...readerPersonas,
    {
      path: "state/status.md",
      content: renderMarkdown({ type: "story-state-status", id: "story-state:status", title: "Story State Status" }, "# Story State Status\n\n- Chapters tracked: 0\n- Last updated: not yet\n"),
    },
    {
      path: "state/current.md",
      content: renderMarkdown({ type: "story-state", id: "story-state:current", title: "Current Story State" }, "# Current Story State\n\nNo chapters yet.\n"),
    },
    {
      path: "state/script-ledger.md",
      content: renderMarkdown({ type: "script-ledger", id: "script-ledger:main", title: "Script Ledger" }, "# Script Ledger\n\nNo script files yet.\n"),
    },
    {
      path: "conversations/README.md",
      content: "# Conversations\n\nSaved assistant sessions and exported conversation context live here.\n",
    },
    {
      path: "conversations/config.json",
      content: JSON.stringify({ saveSessionFiles: true }, null, 2) + "\n",
    },
    {
      path: "deepresearches/README.md",
      content: "# Deep Research\n\nDeep research outputs can be saved here and promoted into canon.\n",
    },
  ];
}

function renderMarkdown(frontmatter: Record<string, unknown>, body: string): string {
  return `---\n${stringify(frontmatter).trimEnd()}\n---\n\n${body.replace(/^\n+/, "").trimEnd()}\n`;
}

function clean(frontmatter: Record<string, unknown>): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(frontmatter)) {
    if (value === undefined || value === null) continue;
    if (typeof value === "string" && !value.trim()) continue;
    output[key] = value;
  }
  return output;
}
