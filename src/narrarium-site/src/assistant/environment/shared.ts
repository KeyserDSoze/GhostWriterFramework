import { z } from "zod";
import { DESIGN_BOOK_REF, EDITORIAL_MODES, EDITORIAL_PRESETS, type ConsolidationLevel, type ConsolidationUnit, type InstructionScope, type UnitConsolidationState } from "narrarium-engine";
import i18n from "@/i18n";
import { sourceRevisionFromFiles } from "@/assistant/actionValidation";
import { toolRefused, type ScopedTool, type ScopedToolOutcome } from "@/assistant/scopedTools";
import type { AssistantMessage } from "@/assistant/store";
import type { PageEnv } from "@/assistant/pages/types";
import { ensureBuiltinCopilotToolsRegistered } from "@/assistant/tools/builtinTools";
import { isCopilotToolIdEnabled } from "@/assistant/tools/registry";
import { localizeCopilotToolText } from "@/assistant/tools/presentation";
import { LocalWorkingCopyMissingError } from "@/autopilot/browserStore";
import { effectiveInstructions, entryOf, environmentUnits, fileRevisions, instructionLine, instructionTargetOf, openEnvironmentBook, selectUnits, writtenChapterOf, type EnvironmentBook } from "@/assistant/environment/book";
import type { EnvironmentActionPreview, EnvironmentToolId, EnvironmentWriteToolId } from "@/assistant/environment/ids";
import "@/i18n/environmentCopilot";

/**
 * What the tools of the three environments share. Each tool (in the Copilot's loop, and through the keyword rules for a model that cannot call tools) checks its arguments
 * with its own schema, reads the book through the same services as the pages (the engine's units, ledgers and instructions; the launcher's room and request),
 * and either answers with what it read or PROPOSES a change: a card the author confirms (`confirm-environment-action`), with the files it was made on, so
 * that a version changed meanwhile, a tool turned off or a lock refuses it then. Nothing is written and no AI is called here.
 */

export type EnvironmentEnv = PageEnv;
export type EnvironmentTool = ScopedTool<never, EnvironmentEnv>;

export const LEVELS = ["design", "scripting", "writing"] as const;
export const chapterNumber = z.number().int().min(1).max(100_000);
export const chapterList = z.array(chapterNumber).min(1).max(100);
export const sceneRef = z.string().min(1).max(300);

/** What the units of a request are: an environment, and the chapters (by number), the description of the book or some scenes. */
export const unitsSchema = z.object({
  level: z.enum(LEVELS),
  chapters: chapterList.optional(),
  book: z.boolean().optional(),
  scenes: z.array(sceneRef).min(1).max(200).optional(),
  note: z.string().max(1000).optional(),
  /** The fingerprints the author saw (set by the tool when it proposes): a unit changed since is left as it is. */
  expected: z.record(z.string().max(300), z.string().max(200)).optional(),
}).strict();

export const statusSchema = z.object({ level: z.enum(LEVELS), chapters: chapterList.optional() }).strict();

/** The scopes the Copilot may give an instruction (a saga's are the saga's page's; a proposal's live with it). */
export const COPILOT_INSTRUCTION_SCOPES = ["book", "synopsis", "chapter", "script", "scene", "draft", "prose"] as const satisfies readonly InstructionScope[];

export const instructionSchema = z.object({
  id: z.string().regex(/^in-\d{3,6}$/).optional(),
  scope: z.enum(COPILOT_INSTRUCTION_SCOPES).optional(),
  chapter: chapterNumber.optional(),
  scene: sceneRef.optional(),
  text: z.string().min(1).max(2000).optional(),
  status: z.enum(["active", "disabled"]).optional(),
  /** The locked decisions the author confirmed the instruction against (set by the tool when it proposes, from the conflicts it showed). */
  confirmLocks: z.array(z.string().regex(/^d-\d{3,6}$/)).max(50).optional(),
}).strict();

export const participants = (max: number) => z.array(z.string().min(1).max(120)).max(max);

/** The apply policies a run started from the chat may carry: neither writes into the book by itself. */
export const COPILOT_APPLY_POLICIES = ["never", "ask"] as const;

export const runSchema = z.object({
  preset: z.enum(EDITORIAL_PRESETS),
  chapters: chapterList.optional(),
  /** A scene, as `<chapter folder>#<scene file>` (for the presets that work on one). */
  scene: sceneRef.optional(),
  mode: z.enum(EDITORIAL_MODES).optional(),
  objective: z.string().max(4000).optional(),
  rounds: z.number().int().min(1).max(10).optional(),
  exact: z.boolean().optional(),
  forceFinalDecision: z.boolean().optional(),
  provocateurs: participants(8).optional(),
  guardians: participants(8).optional(),
  readers: participants(12).optional(),
  auditors: participants(24).optional(),
  researcher: z.boolean().optional(),
  /** What happens to the result: a proposal (never, the default) or the author decides (ask). The Director deciding alone (delegate) or replacing the active text (replace) is the author's consent to give by hand in the Studio launcher: the Copilot cannot ask for it. */
  apply: z.enum(COPILOT_APPLY_POLICIES).optional(),
}).strict();

export const proseSchema = z.object({
  chapter: chapterNumber,
  scenes: z.array(z.string().min(1).max(200)).min(1).max(200).optional(),
  source: z.enum(["draft", "script", "final"]),
  target: z.enum(["final", "draft"]).optional(),
  ghostwriter: z.string().min(1).max(120).optional(),
  prompt: z.string().max(4000).optional(),
}).strict();

export const scriptProposalSchema = z.object({
  chapter: chapterNumber,
  scenes: z.array(z.string().min(1).max(200)).min(1).max(200).optional(),
  /** `missing` (the default): only the scenes without a Script; `all`: every scene (the Scripts that exist are rewritten in the proposal, never in the book). */
  mode: z.enum(["missing", "all"]).optional(),
  ghostwriter: z.string().min(1).max(120).optional(),
  prompt: z.string().max(4000).optional(),
}).strict();

export const proposalKind = z.enum(["synopsis", "prose", "script"]);

/** A proposal is named by its id; without one, the latest proposal of the chapter that waits (the card names it, and the confirmation runs on it). */
const proposalId = z.string().min(1).max(200);

export const decideSchema = z.object({
  kind: proposalKind,
  proposal: proposalId.optional(),
  decision: z.enum(["keep", "use"]),
  /** The chapter of a prose or Script proposal (its folder is read from the proposal when absent). */
  chapter: chapterNumber.optional(),
  /** The consolidated Scripts the author confirmed replacing (set by the tool when it proposes, from the ones it showed). */
  replaces: z.array(z.string().min(1).max(200)).max(200).optional(),
}).strict();

export const compareSchema = z.object({ kind: proposalKind, proposal: proposalId.optional(), chapter: chapterNumber.optional() }).strict();

export const versionSchema = z.object({
  kind: proposalKind,
  proposal: proposalId.optional(),
  chapter: chapterNumber.optional(),
}).strict();

export const readersSchema = versionSchema.extend({
  /** The simulated readers asked, by slug; absent: the first enabled ones of the book. */
  readers: z.array(z.string().min(1).max(120)).min(1).max(12).optional(),
}).strict();

export const mergeSchema = versionSchema.extend({
  /** What to keep of each version, in the author's words; absent: the Director chooses for the good of the book (a creative merge). */
  prompt: z.string().max(4000).optional(),
  /** The other version merged with the proposal: another proposal of the same unit; absent: the current version. */
  against: proposalId.optional(),
}).strict();

export const regenerateSchema = versionSchema.extend({
  prompt: z.string().min(1).max(4000),
}).strict();

export const networkSchema = z.object({ chapter: chapterNumber.optional(), focus: z.string().min(1).max(300).optional() }).strict();
export const memorySchema = z.object({ chapter: chapterNumber.optional(), query: z.string().max(300).optional(), limit: z.number().int().min(1).max(50).optional() }).strict();

// ─── What every tool shares ─────────────────────────────────────────────────

export type Translate = (key: string, options?: Record<string, unknown>) => string;

export function translator(env: Pick<EnvironmentEnv, "italian">): Translate {
  const t = i18n.getFixedT(env.italian ? "it" : "en");
  return (key, options) => t(key, options ?? {}) as string;
}

/** Why a tool does not run now (turned off, no book, no working copy): `null` when it may. */
export function toolGate(id: EnvironmentToolId, env: EnvironmentEnv): string | null {
  ensureBuiltinCopilotToolsRegistered();
  const t = translator(env);
  if (!isCopilotToolIdEnabled(env.settings, id)) return t("environmentCopilot.refusal.disabled", { tool: localizeCopilotToolText({ id, name: id, description: id, output: id }, "name", env.italian ? "it" : "en") });
  return null;
}

export async function bookOf(env: EnvironmentEnv): Promise<EnvironmentBook> {
  return openEnvironmentBook(env.book, env.branch);
}

/** A failure to read the book as the author reads it: the working copy that is not ready, or what the engine said. */
export function readFailure(id: string, env: EnvironmentEnv, error: unknown): ScopedToolOutcome {
  const t = translator(env);
  if (error instanceof LocalWorkingCopyMissingError) return toolRefused(id, t("environmentCopilot.refusal.workingCopy"));
  return toolRefused(id, t("environmentCopilot.refusal.failed", { problem: error instanceof Error ? error.message : String(error) }));
}

/** The words of an environment, in the author's language. */
export function levelName(t: Translate, level: ConsolidationLevel): string {
  return t(`environmentCopilot.level.${level}`);
}

/** How a person names a unit: its chapter and title (or the book's description), else its ref. */
export function unitName(t: Translate, unit: Pick<ConsolidationUnit, "ref" | "label" | "chapter">, book: EnvironmentBook): string {
  if (unit.ref === DESIGN_BOOK_REF) return t("environmentCopilot.unit.book");
  if (unit.chapter !== undefined && unit.ref.startsWith("chapter:")) {
    const title = entryOf(book, unit.chapter)?.title.trim() || writtenChapterOf(book, unit.chapter)?.title.trim() || "";
    return title ? t("environmentCopilot.unit.chapter", { number: unit.chapter, title }) : t("environmentCopilot.unit.chapterUntitled", { number: unit.chapter });
  }
  return unit.label || unit.ref;
}

/** The persistent instructions the work on these chapters reads (B32), once each, as a card shows them. */
export function instructionsOf(book: EnvironmentBook, level: ConsolidationLevel, chapters: ReadonlyArray<number | undefined>): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const chapter of chapters.length ? chapters : [undefined]) {
    for (const item of effectiveInstructions(book, instructionTargetOf(book, level, chapter)).items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      lines.push(instructionLine(item));
    }
  }
  return lines;
}

/** The proposal of a change: the card the author confirms, with the files it was made on (what the confirmation checks again). */
export async function propose(input: { env: EnvironmentEnv; book: EnvironmentBook; tool: EnvironmentWriteToolId; args: Record<string, unknown>; preview: EnvironmentActionPreview; paths: readonly string[] }): Promise<ScopedToolOutcome> {
  const { env, preview } = input;
  const t = translator(env);
  const sourceRevisions = await fileRevisions(input.book.store, input.paths);
  const text = [
    `**${preview.title}**`,
    preview.lines.map((line) => `- ${line}`).join("\n"),
    t("environmentCopilot.proposal.nothingYet"),
  ].filter(Boolean).join("\n\n");
  const message: AssistantMessage = {
    id: crypto.randomUUID(),
    role: "assistant",
    text,
    action: {
      kind: "confirm-environment-action",
      bookId: env.book.id,
      tool: input.tool,
      args: input.args,
      preview,
      toolId: input.tool,
      owner: env.book.owner,
      repo: env.book.repo,
      branch: env.branch,
      sourceRevision: sourceRevisionFromFiles(sourceRevisions),
      sourceRevisions,
      generatedAt: new Date().toISOString(),
    },
  };
  return { tool: input.tool, kind: "proposal", message, text: `${preview.title}: ${preview.lines.join("; ")}. Shown to the author, who confirms it or not: nothing is done before.` };
}

export function phaseText(t: Translate, state: UnitConsolidationState): string {
  const flags = [
    state.flags.modified ? t("environmentCopilot.flag.modified") : "",
    state.flags.stale.length ? t("environmentCopilot.flag.stale") : "",
    state.flags.upstreamReopened.length ? t("environmentCopilot.flag.upstreamReopened") : "",
    state.flags.proposal ? t("environmentCopilot.flag.proposal") : "",
  ].filter(Boolean);
  return [t(`environmentCopilot.phase.${state.phase}`), ...flags].join(" · ");
}

/** The units a request names, or why it names none of the book's. */
export async function requestedUnits(id: string, env: EnvironmentEnv, book: EnvironmentBook, args: z.infer<typeof unitsSchema>): Promise<{ units: ConsolidationUnit[]; missing: string[] } | ScopedToolOutcome> {
  const t = translator(env);
  if (args.book && args.level !== "design") return toolRefused(id, t("environmentCopilot.refusal.bookOnlyDesign"));
  if (!args.book && !args.chapters?.length && !args.scenes?.length) return toolRefused(id, t("environmentCopilot.refusal.noUnits"));
  const { selected, missing } = selectUnits(await environmentUnits(book, args.level), args);
  if (!selected.length) return toolRefused(id, t("environmentCopilot.refusal.missingUnits", { refs: missing.join(", ") }));
  return { units: selected, missing };
}

