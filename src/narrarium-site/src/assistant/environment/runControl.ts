import { z } from "zod";
import { editorialPreset, estimateEditorialCalls, estimateEditorialCost, runStatePath, type EditorialRunState } from "narrarium-engine";
import { formatMoney, roundMoneyRange } from "@/autopilot/runEstimateFormat";
import { moneyContextOf } from "@/costs/useMoney";
import { cancelRun, continueEditorialRun, loadEditorialRuns, resumeRun, type EditorialActionError, type EditorialRunEntry } from "@/editorial/runs";
import { editorialEstimateModels, editorialEstimateSizes } from "@/editorial/moneyEstimate";
import { canCancel, canContinue, canResume, roundsDone } from "@/editorial/model";
import "@/i18n/editorial";
import { toolRefused, type ScopedToolOutcome } from "@/assistant/scopedTools";
import type { EnvironmentActionOutcome, EnvironmentActionPreview } from "@/assistant/environment/ids";
import { bookOf, propose, readFailure, toolGate, translator, type EnvironmentTool, type Translate } from "@/assistant/environment/shared";
import type { BookEntry } from "@/types/settings";

/**
 * Operating a Studio run from the chat: cancel it, carry it on, resume a paused one — the three buttons of the run list of the Studio (`EditorialRunsSection`),
 * through the same functions (`cancelRun`, `continueEditorialRun`, `resumeRun` of `@/editorial/runs`). The tool only PROPOSES: the card shows the run as it is now and
 * as it will be, and, for what makes the agents work again, the calls and the money of the run at the most; nothing is cancelled, resumed or called before the
 * author confirms. A run that has ended, or that cannot be asked this, is refused with the reason.
 */

export const RUN_ACTIONS = ["cancel", "continue", "resume"] as const;
export type RunAction = (typeof RUN_ACTIONS)[number];

export const controlRunSchema = z.object({
  run: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/),
  action: z.enum(RUN_ACTIONS),
}).strict();
export type ControlRunArgs = z.infer<typeof controlRunSchema>;

const ALLOWED: Record<RunAction, (state: Pick<EditorialRunState, "status">) => boolean> = { cancel: canCancel, continue: canContinue, resume: canResume };

const DESIGN_CONTENT = new Set(["design", "synopsis"]);

/** The run as the list of the Studio reads it, or nothing. */
async function readRun(book: BookEntry, branch: string, runId: string): Promise<EditorialRunEntry | undefined> {
  return (await loadEditorialRuns(book, branch)).find((entry) => entry.runId === runId);
}

function statusWord(t: Translate, status: string): string {
  return t(`editorialRuns.status.${status}`);
}

/** The words of what an action did not do. */
export function runErrorText(t: Translate, error: EditorialActionError): string {
  switch (error.kind) {
    case "conflict":
      return t("environmentCopilot.refusal.conflict");
    case "working-copy":
      return t("environmentCopilot.refusal.workingCopy");
    case "cancelled":
    case "timeout":
      return t("environmentCopilot.studio.stopped");
    case "refused":
    case "failed":
      return error.detail;
  }
}

export function controlRunTool(designOnly: boolean): EnvironmentTool {
  return {
    id: "control-run",
    description: "Proposes to cancel, carry on (`continue`) or resume (a paused run, or one that waits for an agent) an editorial run of the Studio, named by its id (the Studio lists them): the same buttons as the Studio's list of runs. The author confirms it; carrying on or resuming spends AI credits (the card says how much), cancelling ends the run and keeps what it made. A run that ended cannot be asked this",
    args: '{"run":"run-id","action":"cancel"|"continue"|"resume"}',
    schema: controlRunSchema as unknown as z.ZodType<never>,
    async run(raw, env): Promise<ScopedToolOutcome> {
      const args = raw as ControlRunArgs;
      const gate = toolGate("control-run", env);
      if (gate) return toolRefused("control-run", gate);
      const t = translator(env);
      try {
        const entry = await readRun(env.book, env.branch, args.run);
        if (!entry) return toolRefused("control-run", t("environmentCopilot.studio.noRun", { run: args.run }));
        if (!entry.state) return toolRefused("control-run", t("environmentCopilot.studio.unreadable", { run: args.run }));
        const state = entry.state;
        if (designOnly && !DESIGN_CONTENT.has(editorialPreset(state.config.preset).contentType)) return toolRefused("control-run", t("environmentCopilot.studio.notDesign", { run: args.run }));
        if (!ALLOWED[args.action](state)) return toolRefused("control-run", t("environmentCopilot.studio.notAllowed", { run: args.run, status: statusWord(t, state.status), action: t(`environmentCopilot.studio.verb.${args.action}`) }));
        const book = await bookOf(env);
        const warnings: string[] = [];
        if (args.action !== "cancel") {
          const calls = estimateEditorialCalls(state.config);
          const money = moneyContextOf(env.settings);
          const chapters = book.snapshot.chapters.map((chapter) => ({ number: chapter.number, title: chapter.title, slug: chapter.slug, scenes: chapter.paragraphs.map((scene) => ({ slug: scene.slug, title: scene.title })) }));
          const sizes = editorialEstimateSizes(state.config, { entries: book.outline.chapters, chapters });
          const cost = estimateEditorialCost(state.config, { models: editorialEstimateModels(env.settings), ...sizes, currency: money.display }).cost;
          const said = (value: number) => formatMoney(value, money.display, env.italian ? "it" : "en");
          const total = cost ? roundMoneyRange({ min: cost.min, max: cost.max }) : null;
          warnings.push(
            t("environmentCopilot.studio.calls", { min: calls.min, max: calls.max, done: state.usage.calls }),
            !total ? t("environmentCopilot.run.moneyUnknown") : t("environmentCopilot.studio.money", { amount: said(total.max) }),
            state.config.apply === "delegate" || state.config.apply === "replace" ? t("environmentCopilot.studio.mayWrite") : t("environmentCopilot.studio.proposalOnly"),
          );
        } else {
          warnings.push(t("environmentCopilot.studio.cancelKeeps"));
        }
        const preview: EnvironmentActionPreview = {
          title: t(`environmentCopilot.studio.title.${args.action}`, { run: args.run }),
          lines: [
            t("environmentCopilot.studio.run", { run: args.run, scope: state.config.scope.label, preset: state.config.preset }),
            t("environmentCopilot.studio.progress", { done: roundsDone(state), count: state.config.rounds.count }),
          ],
          changes: [{ label: t("environmentCopilot.studio.status"), before: statusWord(t, state.status), after: t(`environmentCopilot.studio.after.${args.action}`) }],
          warnings,
          confirm: t(`environmentCopilot.studio.confirm.${args.action}`),
        };
        return propose({ env, book, tool: "control-run", args: args as unknown as Record<string, unknown>, preview, paths: [runStatePath(args.run)] });
      } catch (error) {
        return readFailure("control-run", env, error);
      }
    },
  };
}

export const controlRun: EnvironmentTool = controlRunTool(false);

/** What a confirmed change of a run did: the same functions as the Studio's buttons, after checking again that the run can still be asked this. */
export async function executeRunControl(input: { rawArgs: unknown; book: BookEntry; branch: string; t: Translate; now: Date; signal?: AbortSignal }): Promise<{ status: EnvironmentActionOutcome["status"]; text: string; changedPaths: string[] }> {
  const args = controlRunSchema.parse(input.rawArgs);
  const { t } = input;
  const entry = await readRun(input.book, input.branch, args.run);
  if (!entry?.state) return { status: "refused", text: t("environmentCopilot.studio.noRun", { run: args.run }), changedPaths: [] };
  if (!ALLOWED[args.action](entry.state)) return { status: "refused", text: t("environmentCopilot.studio.notAllowed", { run: args.run, status: statusWord(t, entry.state.status), action: t(`environmentCopilot.studio.verb.${args.action}`) }), changedPaths: [] };
  const control = input.signal ? { signal: input.signal } : {};
  const result = args.action === "cancel"
    ? await cancelRun(input.book, input.branch, args.run, input.now)
    : args.action === "resume"
      ? await resumeRun(input.book, input.branch, args.run, input.now, control)
      : await continueEditorialRun(input.book, args.run, control);
  if (result.error) return { status: result.error.kind === "refused" || result.error.kind === "conflict" ? "refused" : "failed", text: runErrorText(t, result.error), changedPaths: [] };
  return { status: "done", text: t(`environmentCopilot.studio.done.${args.action}`, { run: args.run }), changedPaths: [runStatePath(args.run)] };
}
