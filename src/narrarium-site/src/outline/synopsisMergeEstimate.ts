import { AI_CAPABILITIES, designText, estimateModelOf, estimateSynopsisMerge, pickAiRuntimeConfig, type OutlineChapterEntry, type SynopsisMergeEstimate } from "narrarium-engine";
import type { ReviewRow } from "@/outline/synopsisReviewModel";
import type { AppSettings } from "@/types/settings";

/**
 * What carrying out the prompts of «Before and after» costs (#131), before the run: the engine's estimate (`estimateSynopsisMerge`), sized from the two versions and the
 * prompt of each chapter, priced with the model this browser routes the writer's role to. A personal server prices with its own models: the calls and the tokens hold.
 */

const entryChars = (entry: OutlineChapterEntry | null) => (entry ? entry.title.length + entry.body.length + designText(entry.design, 12_000).length : 0);

export function synopsisMergeEstimate(settings: AppSettings, rows: readonly ReviewRow[]): SynopsisMergeEstimate {
  let model: ReturnType<typeof estimateModelOf> = null;
  try {
    model = estimateModelOf(pickAiRuntimeConfig(settings), AI_CAPABILITIES.writer);
  } catch {
    model = null;
  }
  return estimateSynopsisMerge({
    chapters: rows.map((row) => ({ beforeChars: entryChars(row.difference.before), afterChars: entryChars(row.difference.after), promptChars: row.file?.choice.prompt.length ?? 0 })),
    model,
    ...(settings.costCurrency ? { currency: settings.costCurrency } : {}),
  });
}
