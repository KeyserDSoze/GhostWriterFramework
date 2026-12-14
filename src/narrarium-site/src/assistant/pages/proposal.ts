import { AUTOPILOT_STATE_FILE, FROZEN_EDITS_MODES, chapterFilePath, keepChapterFreeze, parseChapterFreeze, parseMarkdown, type FrozenEditsMode } from "narrarium-engine";
import { inBook } from "@/repository/bookLocator";
import i18n from "@/i18n";
import "@/i18n/frozenCopilot";
import { readFileWithSha, isGitHubFileNotFoundError } from "@/github/githubClient";
import { chapterTextFile } from "@/frozen/chapterText";
import { chapterNumberFromSlug } from "@/lib/chapterSlug";
import { frozenProposalNotices, type FrozenProposalNotice } from "@/frozen/proposal";
import { sourceRevisionFromFiles } from "@/assistant/actionValidation";
import { ensureBuiltinCopilotToolsRegistered } from "@/assistant/tools/builtinTools";
import { isCopilotToolIdEnabled } from "@/assistant/tools/registry";
import { PAGE_TOOL } from "@/assistant/pages/registry";
import type { AppSettings } from "@/types/settings";
import type { AssistantFileUpdate, AssistantMessage, PageChangeRow } from "@/assistant/store";
import type { PageEnv, PageId } from "@/assistant/pages/types";

/**
 * What every proposal for a page is made of: the files as they are now (what a change is applied over, and checked against when the author applies it), the
 * review the author reads (every thing of the page with its resulting state) and the action that applies it, with the provenance of the Copilot's proposals.
 */

export type CurrentFiles = Map<string, { content: string; sha: string } | null>;

export async function readPageFiles(env: Pick<PageEnv, "token" | "book" | "branch">, paths: readonly string[]): Promise<CurrentFiles> {
  return new Map(await Promise.all([...new Set(paths)].map(async (path) => [path, await readFileWithSha(env.token, env.book.owner, env.book.repo, env.branch, inBook(env.book, path)).catch((error) => {
    if (isGitHubFileNotFoundError(error)) return null;
    throw error;
  })] as const)));
}

const COUNT_WORDS: Record<Exclude<PageChangeRow["change"], "unchanged">, { en: string; it: [string, string] }> = {
  created: { en: "created", it: ["creato", "creati"] },
  edited: { en: "edited", it: ["modificato", "modificati"] },
  "turned-on": { en: "turned on", it: ["acceso", "accesi"] },
  "turned-off": { en: "turned off", it: ["spento", "spenti"] },
  removed: { en: "removed", it: ["rimosso", "rimossi"] },
};

/** What a proposal changes, in a few words: «3 created, 8 turned off» («3 creati, 8 spenti»). */
export function changeCounts(rows: readonly PageChangeRow[], italian: boolean): string {
  return (Object.keys(COUNT_WORDS) as Array<keyof typeof COUNT_WORDS>)
    .map((change) => [change, rows.filter((row) => row.change === change).length] as const)
    .filter(([, count]) => count > 0)
    .map(([change, count]) => `${count} ${italian ? COUNT_WORDS[change].it[count === 1 ? 0 : 1] : COUNT_WORDS[change].en}`)
    .join(", ");
}

/** A value as the review shows it: a list joined, a long text cut. */
export function shortValue(value: unknown, max = 160): string {
  const text = Array.isArray(value) ? value.join(", ") : value && typeof value === "object" ? Object.entries(value).map(([key, entry]) => `${key}: ${String(entry)}`).join(", ") : value === undefined || value === null ? "" : String(value);
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

/** A field of a profile in the review: its value before and after when it changes. */
export function fieldRow(key: string, label: string, before: unknown, after: unknown): PageChangeRow {
  const changed = JSON.stringify(before ?? null) !== JSON.stringify(after ?? null);
  return changed ? { id: key, name: label, change: "edited", from: shortValue(before) || "—", to: shortValue(after) || "—" } : { id: key, name: label, change: "unchanged", to: shortValue(after) || "—" };
}

/** The proposal: what the author reads first, and the action that applies the files, reviewed as `rows`. */
export function pageProposal(input: { env: PageEnv; toolId: string; page: PageId; updates: AssistantFileUpdate[]; current: CurrentFiles; rows: PageChangeRow[]; text: string }): AssistantMessage {
  const sourceRevisions = Object.fromEntries(input.updates.map((update) => [update.path, input.current.get(update.path)?.sha ?? null]));
  return {
    id: crypto.randomUUID(),
    role: "assistant",
    text: input.text,
    action: {
      kind: "apply-file-updates",
      bookId: input.env.book.id,
      toolId: input.toolId,
      owner: input.env.book.owner,
      repo: input.env.book.repo,
      branch: input.env.branch,
      sourceRevision: sourceRevisionFromFiles(sourceRevisions),
      sourceRevisions,
      generatedAt: new Date().toISOString(),
      updates: input.updates,
      review: { page: input.page, rows: input.rows },
    },
  };
}

/** Why a page's proposing tool refuses to propose: the author turned «Change This Page» off for the Copilot. `null` when it is on. */
export function pageEditsRefusal(settings: AppSettings): string | null {
  ensureBuiltinCopilotToolsRegistered();
  return isCopilotToolIdEnabled(settings, PAGE_TOOL) ? null : "Changes of the pages by the Copilot are turned off (Settings > Tools for Copilot, «Change This Page»): say so to the author, and describe the change instead.";
}

/** The first lines of a proposal for the author: what it changes, and that nothing is written before it is applied. */
export function proposalHead(what: { en: string; it: string }, rows: readonly PageChangeRow[], italian: boolean, problems: readonly string[] = []): string {
  const counts = changeCounts(rows, italian);
  const head = italian ? `${what.it}: ${counts}. Nulla cambia finché non applichi la proposta.` : `${what.en}: ${counts}. Nothing changes until you apply the proposal.`;
  return problems.length ? `${head}\n\n${italian ? "Non fatto" : "Not done"}: ${problems.join(" ")}` : head;
}

/** What a proposal does to the frozen chapters it touches, and the files as they should be written. */
export interface FrozenProposal {
  /** The files to propose: the chapter.md of a chapter keeps the freeze it holds now (a model never freezes a chapter nor takes its freeze away). */
  updates: AssistantFileUpdate[];
  /** The frozen chapters whose text the proposal changes (`changed`, the autopilot will notice it) or whose freeze it takes away (`unfrozen`). */
  notices: FrozenProposalNotice[];
  /** The frozen chapters it touches without changing their text (their title, their ghostwriter): the freeze does not track those. */
  touched: FrozenProposalNotice[];
  /** `options.frozenEdits` of the book's autopilot: what happens after a change of a frozen chapter's text is applied. */
  mode: FrozenEditsMode;
  /** The words for the author, in the language of the request: empty when the proposal touches no frozen chapter. */
  text: string;
}

/**
 * A change of a chapter that was frozen (approved) is never silent: the proposal says that the chapter is frozen and what will happen once it is applied, as
 * the author chose in the autopilot's Configuration (`ask`, `auto`, `notify`); the author still reviews and applies it, and the freeze record is kept in
 * chapter.md. The chapters are read as the proposal is made (`current` holds what the pack already read); nothing is written here.
 */
export async function withFrozenNotice(env: Pick<PageEnv, "token" | "book" | "branch" | "italian">, updates: readonly AssistantFileUpdate[], current: CurrentFiles = new Map()): Promise<FrozenProposal> {
  const slugs = [...new Set(updates.map((update) => chapterTextFile(update.path)?.slug).filter((slug): slug is string => Boolean(slug)))];
  const none: FrozenProposal = { updates: [...updates], notices: [], touched: [], mode: "ask", text: "" };
  if (!slugs.length) return none;
  const wanted = [...slugs.map(chapterFilePath), AUTOPILOT_STATE_FILE];
  const have = new Map<string, { content: string; sha: string } | null>(wanted.filter((path) => current.has(path)).map((path) => [path, current.get(path) ?? null]));
  const more = await readPageFiles(env, wanted.filter((path) => !have.has(path)));
  const files = new Map([...have, ...more]);
  const chapterFiles = slugs.flatMap((slug) => {
    const file = files.get(chapterFilePath(slug));
    return file ? [{ path: chapterFilePath(slug), content: file.content }] : [];
  });
  const kept = updates.map((update) => (typeof update.content === "string" && chapterTextFile(update.path)?.name === "chapter.md" ? { ...update, content: keepChapterFreeze(update.content, files.get(update.path)?.content ?? null) } : update));
  const notices = frozenProposalNotices(kept, chapterFiles);
  const frozen = chapterFiles.flatMap((file) => {
    try {
      return parseChapterFreeze(parseMarkdown(file.content).frontmatter.frozen).freeze ? [chapterTextFile(file.path)!.slug] : [];
    } catch {
      return [];
    }
  });
  const touched = frozen.filter((slug) => !notices.some((notice) => notice.slug === slug)).map((slug) => ({ slug, number: chapterNumberFromSlug(slug), kind: "changed" as const }));
  let mode: FrozenEditsMode = "ask";
  try {
    const value = (JSON.parse(files.get(AUTOPILOT_STATE_FILE)?.content ?? "null") as { options?: { frozenEdits?: unknown } } | null)?.options?.frozenEdits;
    if (typeof value === "string" && (FROZEN_EDITS_MODES as readonly string[]).includes(value.trim().toLowerCase())) mode = value.trim().toLowerCase() as FrozenEditsMode;
  } catch {
    mode = "ask";
  }
  const t = i18n.getFixedT(env.italian ? "it" : "en");
  const lines = [
    ...notices.map((notice) => t(notice.kind === "unfrozen" ? "frozen.copilot.unfrozen" : `frozen.copilot.${mode}`, { number: notice.number ?? notice.slug }) as string),
    ...touched.map((notice) => (env.italian
      ? `Il capitolo ${notice.number ?? notice.slug} è congelato: questa modifica ne cambia solo titolo, riassunto o ghostwriter, che il congelamento non segue, quindi non ti verrà chiesto di rivederlo.`
      : `Chapter ${notice.number ?? notice.slug} is frozen: this change only touches its title, summary or ghostwriter, which the freeze does not track, so you will not be asked to review it.`)),
  ];
  return { updates: kept, notices, touched, mode, text: lines.join("\n") };
}
