import {
  AI_CAPABILITIES,
  AUDITORS_CAPABILITY,
  BRAINSTORMER_CAPABILITY,
  GHOSTWRITER_CAPABILITY,
  GUARDIANS_CAPABILITY,
  PROVOCATEURS_CAPABILITY,
  RESEARCHERS_CAPABILITY,
  SCRIPT_CAPABILITY,
  editorialPreset,
  estimateModelOf,
  pickAiRuntimeConfig,
  synopsisAuditWindowCount,
  type EditorialRunConfig,
  type EstimateModel,
  type OutlineChapterEntry,
} from "narrarium-engine";
import type { EditorialCostEstimate, EditorialRoleEstimate } from "narrarium-engine";
import type { EditorialWrittenChapter } from "@/editorial/chapters";

/**
 * What the launcher gives the engine's estimate of a run's money (`estimateEditorialCost`): the model each task of the run is routed to by the AI settings of this
 * browser (with their prices), and the sizes of what the run reads as far as the launcher knows them — the entries of the Synopsis it has, the scenes of the chapter —;
 * the engine's typical sizes for the rest. Pure, but for the settings it is given.
 */

/** The tasks of the router an editorial run calls. */
export const EDITORIAL_ESTIMATE_TASKS = [GHOSTWRITER_CAPABILITY, SCRIPT_CAPABILITY, BRAINSTORMER_CAPABILITY, PROVOCATEURS_CAPABILITY, GUARDIANS_CAPABILITY, AI_CAPABILITIES.reader, AUDITORS_CAPABILITY, AI_CAPABILITIES.director, RESEARCHERS_CAPABILITY] as const;

/** The model of each task of a run as the router of these settings would choose it; `null` for a task it has none for. */
export function editorialEstimateModels(settings: unknown): Record<string, EstimateModel | null> {
  let config: ReturnType<typeof pickAiRuntimeConfig> | null = null;
  try {
    config = pickAiRuntimeConfig(settings);
  } catch {
    config = null;
  }
  return Object.fromEntries(EDITORIAL_ESTIMATE_TASKS.map((task) => {
    try {
      return [task, config ? estimateModelOf(config, task) : null];
    } catch {
      return [task, null];
    }
  }));
}

/** Characters of a scene of prose, and of its Script, when the launcher does not know them (about a thousand words; a Script is shorter). */
const SCENE_PROSE_CHARS = 6_000;
const SCENE_SCRIPT_CHARS = 2_000;
/** Characters of the design of an entry besides its text. */
const DESIGN_CHARS = 1_500;
/** What every agent reads besides the Synopsis (the Constitution, the decisions, the canon), when it is not known. */
const BOOK_CONTEXT_CHARS = 16_000;
/** Characters of an entry the Synopsis around a chapter gives the agents (the entries far from it by their first line). */
const ENTRY_LINE_CHARS = 200;

/** The sizes of what a run reads, from what the launcher knows of the book (absent: the engine's typical sizes), and the windows of a long Synopsis its auditors read. */
export function editorialEstimateSizes(config: Pick<EditorialRunConfig, "preset" | "scope">, book: { entries: readonly OutlineChapterEntry[]; chapters: readonly EditorialWrittenChapter[] }): { versionChars?: number; contextChars?: number; auditWindows: number } {
  const payload = editorialPreset(config.preset).payload;
  const entryChars = (entry: OutlineChapterEntry) => entry.title.length + entry.body.length + 20;
  const synopsisChars = book.entries.reduce((sum, entry) => sum + entryChars(entry), 0);
  const aroundChars = book.entries.reduce((sum, entry) => sum + Math.min(entryChars(entry), ENTRY_LINE_CHARS), 0);
  const contextChars = book.entries.length ? BOOK_CONTEXT_CHARS + Math.min(40_000, aroundChars) : undefined;
  const number = config.scope.chapter;
  const chapter = number !== undefined ? book.chapters.find((entry) => entry.number === number) : undefined;
  const entry = number !== undefined ? book.entries.find((item) => item.number === number) : undefined;
  const scenes = config.scope.kind === "scene" || config.scope.kind === "paragraph" ? 1 : chapter?.scenes.length ?? 0;
  let versionChars: number | undefined;
  switch (payload) {
    case "synopsis":
      versionChars = book.entries.length ? synopsisChars : undefined;
      break;
    case "chapter-design":
    case "scene-plan":
      versionChars = entry ? entryChars(entry) + DESIGN_CHARS : undefined;
      break;
    case "prose":
    case "resolution":
      versionChars = scenes ? scenes * SCENE_PROSE_CHARS : undefined;
      break;
    case "script":
      versionChars = scenes ? scenes * SCENE_SCRIPT_CHARS : undefined;
      break;
    default:
      versionChars = undefined;
  }
  return {
    ...(versionChars !== undefined ? { versionChars } : {}),
    ...(contextChars !== undefined ? { contextChars } : {}),
    auditWindows: payload === "synopsis" ? synopsisAuditWindowCount(book.entries.length) : 1,
  };
}

/** The tokens as the estimate says them to a person: «about 10k» from ten thousand, one decimal below, whole numbers under a thousand. */
export function approximateTokens(tokens: number, locale = "en"): string {
  const value = Math.max(0, tokens);
  if (value < 1_000) return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Math.round(value / 10) * 10);
  const thousands = value / 1_000;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: thousands >= 10 ? 0 : 1 }).format(thousands)}k`;
}

/** The kinds of participant of the run that make calls, each with what it reads (the engine's `EditorialRoleEstimate`), in the order of the run: what the launcher says before the run starts. */
export function editorialReadsLines(estimate: Pick<EditorialCostEstimate, "roles">): EditorialRoleEstimate[] {
  return estimate.roles.filter((entry) => entry.participants > 0 && entry.calls.max > 0 && entry.role !== "research");
}
