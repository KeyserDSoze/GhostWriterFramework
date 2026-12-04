import type { AiJsonSchema } from "../ai/types.js";
import { languageName } from "../util/text.js";
import {
  MEMORY_ENTRY_MAX_CHARS,
  MEMORY_SECTIONS,
  MEMORY_SECTION_BUDGETS,
  MEMORY_SECTION_LABELS,
  MEMORY_TIERS,
  memoryText,
  type BookMemory,
  type MemoryEntry,
  type MemorySection,
} from "./model.js";
import type { MemoryOp } from "./patch.js";
import type { MemoryChapterSource, BookMemorySources } from "./sources.js";

/** The longest the summaries of one update may be together: what does not fit stays stale and is read by the next update. */
export const MEMORY_UPDATE_INPUT_MAX_CHARS = 30_000;
export const MEMORY_REBUILD_INPUT_MAX_CHARS = 60_000;
export const MEMORY_UPDATE_OUTPUT_TOKENS = 4000;
export const MEMORY_REBUILD_OUTPUT_TOKENS = 8000;

const text = (description: string) => ({ type: "string", description });

export const BOOK_MEMORY_PATCH_TOOL: AiJsonSchema = {
  name: "book_memory_patch",
  description: "Return the changes to make to the memory of the book: entries to add, modify or remove, with their sources.",
  parameters: {
    type: "object",
    properties: {
      summary: text("One short sentence: what changed in the memory and why."),
      ops: {
        type: "array",
        items: {
          type: "object",
          properties: {
            op: { type: "string", enum: ["add", "modify", "remove"] },
            id: text("The id of the entry (modify and remove)."),
            section: { type: "string", enum: [...MEMORY_SECTIONS], description: "The section (add)." },
            text: text(`The entry, one fact in one or two sentences, at most ${MEMORY_ENTRY_MAX_CHARS} characters.`),
            tier: { type: "string", enum: [...MEMORY_TIERS], description: "`compact`: it belongs in the short memory; `extended`: only in the long one." },
            refs: { type: "array", items: { type: "string" }, description: "Sources: `chapter:3`, `scene:3.2`, `decision:d-004`, `book`, `vision`, `canon:character:mira`." },
            from: { type: "number", description: "The chapter from which it holds." },
            secret: text("The slug of the secret the entry depends on, when it states or implies it."),
          },
          required: ["op"],
        },
      },
      description_proposal: {
        type: "object",
        description: "Only when the description of the book no longer says what the book is: a better text for it, as a proposal. Omit otherwise.",
        properties: { body: text("The proposed description."), note: text("What it changes and why.") },
        required: ["body", "note"],
      },
    },
    required: ["summary", "ops"],
  },
};

function sectionReport(memory: BookMemory): string {
  return MEMORY_SECTIONS.map((section) => {
    const used = memory.entries.filter((entry) => entry.section === section && !entry.excluded && entry.until === undefined && entry.tier === "compact").reduce((sum, entry) => sum + entry.text.length, 0);
    return `- ${section} (${MEMORY_SECTION_LABELS[section].en}): compact entries use ${used} of ${MEMORY_SECTION_BUDGETS[section].compact} characters`;
  }).join("\n");
}

function entryLine(entry: MemoryEntry): string {
  const flags = [entry.pinned ? "PINNED: do not touch" : "", entry.by === "author" ? "AUTHOR'S: do not touch" : "", entry.secret ? `secret:${entry.secret.id}` : "", entry.tier === "extended" ? "extended" : "compact"].filter(Boolean).join("; ");
  return `[${entry.id}] (${flags}) ${entry.text} {${entry.refs.join(", ")}; from chapter ${entry.from}}`;
}

export function memoryForPrompt(memory: BookMemory): string {
  const lines: string[] = [];
  for (const section of MEMORY_SECTIONS) {
    const entries = memory.entries.filter((entry) => entry.section === section && !entry.excluded && entry.until === undefined);
    lines.push(`## ${section}`, ...(entries.length ? entries.map(entryLine) : ["(empty)"]), "");
  }
  const excluded = memory.entries.filter((entry) => entry.excluded).map((entry) => `- ${entry.text}`);
  if (excluded.length) lines.push("## EXCLUDED BY THE AUTHOR (never add these again)", ...excluded, "");
  return lines.join("\n").trimEnd();
}

export function chaptersForPrompt(chapters: readonly MemoryChapterSource[], maxChars: number): { text: string; fed: MemoryChapterSource[] } {
  const fed: MemoryChapterSource[] = [];
  const blocks: string[] = [];
  let used = 0;
  const share = chapters.length ? Math.max(400, Math.floor(maxChars / chapters.length)) : maxChars;
  for (const chapter of chapters) {
    const body = chapter.summary.length > share ? `${chapter.summary.slice(0, share - 1).trimEnd()}…` : chapter.summary;
    const block = `### chapter:${chapter.number} (${chapter.slug})\n${body}`;
    if (used + block.length > maxChars && fed.length) break;
    blocks.push(block);
    fed.push(chapter);
    used += block.length;
  }
  return { text: blocks.join("\n\n"), fed };
}

export interface MemoryPrompt {
  system: string;
  user: string;
  /** The chapters whose summary the prompt carries. */
  fed: MemoryChapterSource[];
  /** The number of characters of the prompt: the measure of its cost. */
  inputChars: number;
}

function secretsForPrompt(sources: BookMemorySources): string {
  if (!sources.secrets.length) return "(none)";
  return sources.secrets.map((secret) => `- ${secret.slug}: ${secret.title}; a reader may know it from chapter ${secret.threshold ?? "never (author only)"}`).join("\n");
}

function decisionsForPrompt(sources: BookMemorySources): string {
  return sources.decisions.length ? sources.decisions.map((decision) => `- decision:${decision.id}: ${decision.decision}`).join("\n") : "(none)";
}

export function buildMemoryPrompt(input: { memory: BookMemory; sources: BookMemorySources; chapters: readonly MemoryChapterSource[]; language: string; rebuild: boolean }): MemoryPrompt {
  const { memory, sources } = input;
  const chapters = chaptersForPrompt(input.chapters, input.rebuild ? MEMORY_REBUILD_INPUT_MAX_CHARS : MEMORY_UPDATE_INPUT_MAX_CHARS);
  const system = [
    "You maintain the memory of a book: a compact state of its FACTS, read by other agents who never read the whole book.",
    "You answer only with the `book_memory_patch` function.",
    input.rebuild ? "Build the memory from scratch: use only `add` operations." : "Change the memory as little as possible: add what is new, modify an entry whose fact changed, remove an entry that is no longer true or open. Never rewrite what is still right.",
    "Sections: premise (what the book is, from the description); characters (each main character as they are NOW: where, what they want, what they know, how they relate); threads (open threads and promises made to the reader, until they are resolved); facts (established facts of the world and the story); timeline (dated or ordered events); style (rules of voice and style that the book follows); decisions (engine-managed: never touch it).",
    `Every entry is one fact in one or two sentences (at most ${MEMORY_ENTRY_MAX_CHARS} characters), in ${languageName(input.language)}, with its sources in \`refs\` (the chapters it comes from, as \`chapter:N\`; a premise or a style rule may come from \`book\` or \`vision\`). An entry without a source is refused.`,
    "`tier`: `compact` for what an agent that reads little must know; `extended` for the detail. Stay within the budget of each section.",
    "Entries marked PINNED or AUTHOR'S cannot be changed: leave them. Never add what the author excluded.",
    "SECRETS: some facts are secrets. When an entry states or implies one, put its slug in `secret`; never state a secret in an entry that does not say so. The memory is built only from the summaries of chapters already written.",
    "You may add `description_proposal` only when the description of the book no longer says what the book has become; it is a proposal for the author, who decides.",
    "Do not invent: use only what the summaries, the description, the decisions and the vision say.",
  ].join("\n");
  const user = [
    `BOOK: ${sources.title || "(untitled)"}`,
    sources.description ? `DESCRIPTION OF THE BOOK (the author's; do not rewrite it, propose only):\n${sources.description.body}` : "DESCRIPTION OF THE BOOK: (none yet)",
    sources.vision.length ? `CONSTITUTION (the author's intent):\n${sources.vision.map((item) => `- ${item.text}`).join("\n")}` : "",
    `LOCKED DECISIONS (engine-managed section; for context):\n${decisionsForPrompt(sources)}`,
    `CANON INDEX: ${sources.canon.length ? sources.canon.join(", ") : "(none)"}`,
    `SECRETS (slug: title; threshold):\n${secretsForPrompt(sources)}`,
    `CURRENT MEMORY${input.rebuild ? " (what the author keeps: pinned, own and excluded entries)" : ""}:\n${memoryForPrompt(memory)}`,
    `BUDGETS:\n${sectionReport(memory)}`,
    `${input.rebuild ? "SUMMARIES OF THE CHAPTERS" : "SUMMARIES OF THE CHAPTERS THAT CHANGED OR ARE NEW"} (the only chapters you may cite):\n${chapters.text || "(none: only the description or the vision changed)"}`,
    `Chapters written so far: ${sources.lastChapter}.`,
  ].filter(Boolean).join("\n\n");
  return { system, user, fed: chapters.fed, inputChars: system.length + user.length };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export interface MemoryReply {
  ops: MemoryOp[];
  summary: string;
  proposal?: { body: string; note: string };
}

/** What the model answered, read softly: an operation that is not one is left out. */
export function parseMemoryReply(json: unknown): MemoryReply {
  const value = isRecord(json) ? json : {};
  const ops: MemoryOp[] = [];
  for (const raw of Array.isArray(value.ops) ? value.ops : []) {
    if (!isRecord(raw)) continue;
    const refs = Array.isArray(raw.refs) ? raw.refs.filter((ref): ref is string => typeof ref === "string") : undefined;
    const from = typeof raw.from === "number" ? raw.from : undefined;
    const tier = raw.tier === "compact" || raw.tier === "extended" ? raw.tier : undefined;
    if (raw.op === "add" && typeof raw.section === "string" && typeof raw.text === "string") {
      ops.push({ op: "add", section: raw.section as MemorySection, text: raw.text, ...(tier ? { tier } : {}), ...(refs ? { refs } : {}), ...(from !== undefined ? { from } : {}), ...(typeof raw.secret === "string" && raw.secret ? { secret: raw.secret } : {}) });
    } else if (raw.op === "modify" && typeof raw.id === "string") {
      ops.push({ op: "modify", id: raw.id, ...(typeof raw.text === "string" ? { text: raw.text } : {}), ...(tier ? { tier } : {}), ...(refs ? { refs } : {}), ...(from !== undefined ? { from } : {}), ...(typeof raw.secret === "string" ? { secret: raw.secret || null } : {}) });
    } else if (raw.op === "remove" && typeof raw.id === "string") {
      ops.push({ op: "remove", id: raw.id });
    }
  }
  const proposal = isRecord(value.description_proposal) && typeof value.description_proposal.body === "string" && value.description_proposal.body.trim()
    ? { body: value.description_proposal.body.trim(), note: typeof value.description_proposal.note === "string" ? value.description_proposal.note.trim() : "" }
    : undefined;
  return { ops, summary: memoryText(value.summary, 240), ...(proposal ? { proposal } : {}) };
}
