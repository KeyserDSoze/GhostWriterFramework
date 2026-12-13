import { z } from "zod";
import { unescapePromptDataDeep } from "narrarium-engine";
import { toolData, toolRefused, type ScopedToolOutcome } from "@/assistant/scopedTools";
import { isValidAssistantActionShape } from "@/assistant/actionValidation";
import { fieldRow, pageEditsRefusal, pageProposal, proposalHead, readPageFiles, shortValue } from "@/assistant/pages/proposal";
import { readMarkdownDoc, writeMarkdownDoc } from "@/assistant/pages/markdownDoc";
import { PAGE_TOOL, pageChangeRule } from "@/assistant/pages/registry";
import type { PageCapability, PageEnv, PageTool } from "@/assistant/pages/types";
import { resolveBookAuditSettings, type BookEntry } from "@/types/settings";

/**
 * The settings of the book with the Copilot. What the book itself says about itself lives in `book.md` (its title, its language, its description) and is edited on
 * the Book page; the Book settings page edits what this device knows about the book (its name here, its connection, branch, export and audit options), which is
 * not in the repository. So: the Copilot reads both, in an allowlist of safe fields (never a token, a key, a password or an address with credentials, nor the
 * autopilot's options), and proposes changes of `book.md` only — title, language and description — reviewed and applied with undo like every proposal. The
 * connection, the branch, the export and the audit options of this device are changed on the Book settings page.
 */

const PROMPT = [
  "The author is on the settings of the book. What the book says of itself is in book.md: its title, its language (a code like en or it) and its description (the body); the author sees them on the Book page.",
  "To change the title, the language or the description call propose_book_settings once: the author reviews each field and applies it, and can undo it. The connection and token of the book, its branch, its export and its audit options are this device's settings, changed on the Book settings page by the author: you read them (read_book_settings) but never change them, and you never see a token or a key.",
  "The ghostwriter, the Director, the Brainstormer and the evaluation style of the book are chosen on their own pages. The autopilot's options are not here.",
].join(" ");

const BOOK_FILE = "book.md";
const MAX_DESCRIPTION = 20_000;
const LANGUAGE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

export const bookSettingsSchema = z.object({
  summary: z.string().max(2_000).optional(),
  set: z.object({
    title: z.string().trim().min(1).max(200).refine((value) => !/[\r\n]/.test(value), { message: "the title is one line" }).optional(),
    language: z.string().trim().regex(LANGUAGE, "a language code like en or it").max(20).optional(),
    description: z.string().max(MAX_DESCRIPTION).optional(),
  }).strict().refine((set) => Object.keys(set).length > 0, { message: "set has nothing to change" }),
}).strict();
export type BookSettingsArgs = z.infer<typeof bookSettingsSchema>;

const text = (value: unknown): string => (typeof value === "string" ? value : value == null ? "" : String(value));

export interface BookSettingsPlan {
  content: string;
  rows: ReturnType<typeof fieldRow>[];
  problems: string[];
  unreadable: boolean;
}

/** `book.md` with the title, language and description asked, keeping the rest of its frontmatter (and its comments) as it is; a row for each of the three. */
export function planBookSettings(input: { raw: string | null; set: BookSettingsArgs["set"]; fallbackTitle: string; fallbackLanguage: string; italian: boolean }): BookSettingsPlan {
  const read = readMarkdownDoc(input.raw);
  if (read.unreadable) return { content: "", rows: [], problems: [], unreadable: true };
  const before = { title: text(read.frontmatter.title) || input.fallbackTitle, language: text(read.frontmatter.language) || input.fallbackLanguage, description: read.body.trim() };
  const after = { title: input.set.title ?? before.title, language: input.set.language ?? before.language, description: input.set.description !== undefined ? input.set.description.trim() : before.description };
  const rows = (["title", "language", "description"] as const).map((key) => fieldRow(key, key === "description" ? (input.italian ? "descrizione" : "description") : key === "title" ? (input.italian ? "titolo" : "title") : (input.italian ? "lingua" : "language"), before[key], after[key]));
  const set: Record<string, string | null> = {};
  if (!read.frontmatter.type) set.type = "book";
  if (input.set.title !== undefined || !read.frontmatter.title) set.title = after.title;
  if (input.set.language !== undefined || input.raw === null) set.language = after.language;
  const content = writeMarkdownDoc(input.raw, set, after.description);
  return { content, rows, problems: [], unreadable: false };
}

/** What the Book settings page holds for this device, as the Copilot may see it: no token, no key, no credential, nothing of the autopilot. */
export function deviceSettingsText(book: BookEntry): string {
  const audit = resolveBookAuditSettings(book);
  const exported = book.exportSettings ?? {};
  return [
    `This device's settings of the book (changed on the Book settings page only): name «${book.name}»${book.activeBranch ? `, working branch ${book.activeBranch}` : ", working branch automatic"}.`,
    `Audit: ${audit.enabled ? "on" : "off"}, depth ${audit.defaultDepth}, threshold ${audit.severityThreshold}, report language ${audit.reportLanguage}, max ${audit.maxFindings} findings${audit.customPrompt.trim() ? ", with a custom instruction" : ""}.`,
    `Presentation: metadata ${shortValue(exported.metadataVisibility ?? "default")}, paragraph separator ${shortValue(exported.paragraphSeparator ?? "default")}.`,
  ].join("\n");
}

export async function bookSettingsStateText(env: PageEnv): Promise<string> {
  const read = (await readPageFiles(env, [BOOK_FILE])).get(BOOK_FILE);
  const doc = readMarkdownDoc(read?.content ?? null);
  const fm = doc.frontmatter;
  return [
    doc.unreadable ? "book.md has a frontmatter that cannot be read: the author corrects it first." : `book.md — title: ${text(fm.title) || env.structure.title || "(none)"}; language: ${text(fm.language) || env.structure.language || "(none)"}; ghostwriter: ${text(fm.ghostwriter) || "(default)"}.`,
    `Description (the body of book.md): ${shortValue(doc.body, 600) || "(empty)"}`,
    deviceSettingsText(env.book),
  ].join("\n");
}

const readBookSettings: PageTool = {
  id: "read_book_settings",
  description: "the book's settings: what book.md says (title, language, description) and this device's safe options (name, branch, audit, presentation); never a token or a key",
  args: "{}",
  schema: z.object({}).strict() as never,
  async run(_args: Record<string, never>, env: PageEnv): Promise<ScopedToolOutcome> {
    return toolData("read_book_settings", await bookSettingsStateText(env));
  },
};

const proposeBookSettings: PageTool = {
  id: "propose_book_settings",
  writes: true,
  description: "changes to the book's title, language (a code like en, it) or description (book.md), shown to the author field by field and applied, and undone, only if the author confirms. The device's connection, branch, export and audit options are not changed here",
  args: '{"summary"?:"one sentence for the author","set":{"title"?:"…","language"?:"en","description"?:"…"}}',
  schema: bookSettingsSchema as never,
  async run(args: BookSettingsArgs, env: PageEnv): Promise<ScopedToolOutcome> {
    const off = pageEditsRefusal(env.settings);
    if (off) return toolRefused("propose_book_settings", off);
    const clean = unescapePromptDataDeep(args) as BookSettingsArgs;
    const current = await readPageFiles(env, [BOOK_FILE]);
    const raw = current.get(BOOK_FILE)?.content ?? null;
    const plan = planBookSettings({ raw, set: clean.set, fallbackTitle: env.structure.title || env.book.name, fallbackLanguage: env.structure.language || "en", italian: env.italian });
    if (plan.unreadable) return toolRefused("propose_book_settings", "book.md has a frontmatter that cannot be read: the author corrects it on the Book page first.");
    if (!plan.rows.some((row) => row.change !== "unchanged")) return toolRefused("propose_book_settings", "Nothing would change: the book is already as asked.");
    const message = pageProposal({ env, toolId: PAGE_TOOL, page: "book-settings", updates: [{ path: BOOK_FILE, content: plan.content, reason: BOOK_FILE }], current, rows: plan.rows, text: proposalHead({ en: "Proposed changes to the book's settings", it: "Modifiche proposte alle impostazioni del libro" }, plan.rows, env.italian) });
    if (message.action && !isValidAssistantActionShape(message.action)) return toolRefused("propose_book_settings", "This proposal is not valid, so it is not offered: the author changes it on the Book page.");
    return { tool: "propose_book_settings", kind: "proposal", message, text: `Proposed to the author: changes to ${BOOK_FILE} (${plan.rows.filter((row) => row.change !== "unchanged").map((row) => row.name).join(", ")}). Nothing is applied until the author confirms.` };
  },
};

export const bookSettingsPage: PageCapability = {
  id: "book-settings",
  prompt: PROMPT,
  state: bookSettingsStateText,
  tools: [readBookSettings, proposeBookSettings],
  proposeToolId: "propose_book_settings",
  proposeParameters: { type: "object", properties: { summary: { type: "string" }, set: { type: "object", properties: { title: { type: "string" }, language: { type: "string" }, description: { type: "string" } } } }, required: ["set"] },
  fallbackToolId: pageChangeRule("book-settings"),
};
