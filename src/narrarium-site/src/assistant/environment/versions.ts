import { z } from "zod";
import { recordAppliedChangeSet, versionComparisonPath, type BookStore } from "narrarium-engine";
import { toolData, toolRefused } from "@/assistant/scopedTools";
import { askDirectorVersionChoice } from "@/compare/directorChoice";
import { keepFinalChange, promotionChanges } from "@/compare/proseCompareModel";
import { disabledReason, draftAdoption, keepChanges } from "@/compare/synopsisCompareModel";
import { keepDirectorChoice } from "@/compare/versionActions";
import { keepCurrentScripts, useScriptProposal } from "@/narrarium/scripting";
import { versionUnitInstructions } from "@/narrarium/unitInstructions";
import { commitWithJournal } from "@/outline/outlineJournal";
import { storeOutlineSource, type OutlineSource } from "@/outline/outlineSource";
import type { AppSettings, BookEntry } from "@/types/settings";
import { effectiveInstructions, instructionLine, instructionTargetOf, openEnvironmentBook, type EnvironmentBook } from "@/assistant/environment/book";
import type { EnvironmentActionPreview } from "@/assistant/environment/ids";
import { constitutionFor, consolidatedScripts, findProposal, proposalLines, useBlocked, type FoundProposal } from "@/assistant/environment/proposals";
import { compareSchema, decideSchema, propose, readFailure, toolGate, translator, versionSchema, type EnvironmentTool, type Translate } from "@/assistant/environment/shared";

/**
 * Comparing versions, keeping or using a proposal and asking the Director, from the chat: the same comparison models and services as the pages of Design,
 * Scripting and Writing (`synopsisCompareModel`, `proseCompareModel`, the Scripting's `compareProposal`, `keepCurrentScripts`, `useScriptProposal`: where a
 * proposal stands, what using it writes, what a lock, a consolidated Script or a frozen chapter stops) and the same Director's choice
 * (`askDirectorVersionChoice`, kept with the comparison by `keepDirectorChoice`). Keeping and using call no AI; using is refused when the page would refuse it.
 */

const LEVEL_OF = { synopsis: "design", prose: "writing", script: "scripting" } as const;

/** The persistent instructions of the unit a proposal is about (B32), as its card shows them. */
function proposalInstructions(book: EnvironmentBook, found: FoundProposal): string[] {
  if (found.chapter === undefined) return [];
  return effectiveInstructions(book, instructionTargetOf(book, LEVEL_OF[found.kind], found.chapter)).items.map(instructionLine);
}

export const compareVersions: EnvironmentTool = {
  id: "compare-versions",
  description: "Compares the current version with a proposal: kind synopsis (an entry of the Synopsis), prose (a chapter's text, scene by scene) or script (a chapter's Scripts, scene by scene). Without `proposal`, the latest waiting proposal of `chapter`. Says what changes, what is stale and what would stop using it",
  args: '{"kind":"synopsis"|"prose"|"script","proposal"?:"id","chapter"?:3}',
  schema: compareSchema as unknown as z.ZodType<never>,
  async run(raw, env) {
    const args = raw as z.infer<typeof compareSchema>;
    const gate = toolGate("compare-versions", env);
    if (gate) return toolRefused("compare-versions", gate);
    const t = translator(env);
    try {
      const book = await openEnvironmentBook(env.book, env.branch);
      const found = await findProposal(book, env.book, env.branch, args);
      if (!found) return toolRefused("compare-versions", t("environmentCopilot.compare.none"));
      return toolData("compare-versions", [t("environmentCopilot.compare.title", { id: found.id }), ...proposalLines(t, found).map((line) => `- ${line}`)].join("\n"));
    } catch (error) {
      return readFailure("compare-versions", env, error);
    }
  },
};

export const decideProposal: EnvironmentTool = {
  id: "decide-proposal",
  description: "Proposes to keep the current version (the proposal stays, marked kept) or to use a waiting proposal (synopsis, prose or script), with the checks of the comparison page: a stale proposal, a locked decision, a frozen chapter or a consolidated Script stops it or is said first. No AI. The author confirms it",
  args: '{"kind":"synopsis"|"prose"|"script","proposal":"id","decision":"keep"|"use","chapter"?:3}',
  schema: decideSchema as unknown as z.ZodType<never>,
  async run(raw, env) {
    const args = raw as z.infer<typeof decideSchema>;
    const gate = toolGate("decide-proposal", env);
    if (gate) return toolRefused("decide-proposal", gate);
    const t = translator(env);
    try {
      const book = await openEnvironmentBook(env.book, env.branch);
      const found = await findProposal(book, env.book, env.branch, args);
      if (!found) return toolRefused("decide-proposal", t("environmentCopilot.compare.none"));
      const blocked = args.decision === "use" ? useBlocked(found, (item, readable) => disabledReason(item, "use", readable)) : null;
      if (blocked) return toolRefused("decide-proposal", blocked.map((key) => t(key)).join(" "));
      // Using a proposal over consolidated Scripts replaces approved versions: the card says which, and the confirmation is the author's approval of exactly those.
      const replaces = args.decision === "use" && found.kind === "script" ? await consolidatedScripts(book.store, found) : [];
      const preview: EnvironmentActionPreview = {
        title: t(`environmentCopilot.decide.title.${args.decision}`, { id: found.id }),
        lines: proposalLines(t, found),
        instructions: proposalInstructions(book, found),
        warnings: [
          t(args.decision === "use" ? "environmentCopilot.decide.useNote" : "environmentCopilot.decide.keepNote"),
          ...(replaces.length ? [t("environmentCopilot.decide.consolidated", { scenes: replaces.join(", ") })] : []),
        ],
        confirm: t(`environmentCopilot.decide.confirm.${args.decision}`),
      };
      return propose({ env, book, tool: "decide-proposal", args: { ...args, proposal: found.id, ...(replaces.length ? { replaces } : {}) }, preview, paths: found.paths });
    } catch (error) {
      return readFailure("decide-proposal", env, error);
    }
  },
};

export const askDirector: EnvironmentTool = {
  id: "ask-director",
  description: "Proposes to have the Director compare the current version and a proposal (synopsis, prose or script) and choose, blind, with the reason; the choice is kept with the comparison and said to the author, who then keeps or uses the proposal (decide-proposal). The author confirms it (one AI call)",
  args: '{"kind":"synopsis"|"prose"|"script","proposal":"id","chapter"?:3}',
  schema: versionSchema as unknown as z.ZodType<never>,
  async run(raw, env) {
    const args = raw as z.infer<typeof versionSchema>;
    const gate = toolGate("ask-director", env);
    if (gate) return toolRefused("ask-director", gate);
    const t = translator(env);
    try {
      const book = await openEnvironmentBook(env.book, env.branch);
      const found = await findProposal(book, env.book, env.branch, args);
      if (!found) return toolRefused("ask-director", t("environmentCopilot.compare.none"));
      const preview: EnvironmentActionPreview = {
        title: t("environmentCopilot.director.title", { id: found.id }),
        lines: proposalLines(t, found),
        instructions: proposalInstructions(book, found),
        warnings: [t("environmentCopilot.director.calls"), t("environmentCopilot.director.noApply")],
        confirm: t("environmentCopilot.director.confirm"),
      };
      return propose({ env, book, tool: "ask-director", args: { ...args, proposal: found.id }, preview, paths: found.paths });
    } catch (error) {
      return readFailure("ask-director", env, error);
    }
  },
};

// ─── What a confirmed choice does ─────────────────────────────────────────────

export interface VersionExecution {
  settings: AppSettings;
  entry: BookEntry;
  branch: string;
  book: EnvironmentBook;
  t: Translate;
  now: Date;
  signal?: AbortSignal;
}

export interface VersionExecutionResult {
  status: "done" | "refused" | "failed";
  text: string;
  changedPaths: string[];
}

/** A choice that changes the Synopsis is a ChangeSet of the book, with its record and the archive of what it replaced (the comparison page's own way). */
async function asChangeSet(source: OutlineSource, changes: Parameters<typeof recordAppliedChangeSet>[1], title: string, candidates: readonly string[], now: Date) {
  const read = async (path: string) => (await source.readFiles([path]))[0] ?? null;
  return recordAppliedChangeSet({ read }, changes, { title, reason: title, by: "author", now, draftRefs: candidates });
}

async function changedSince(store: BookStore, before: ReadonlyMap<string, string>): Promise<string[]> {
  return (await store.list()).filter((entry) => before.get(entry.path) !== entry.hash).map((entry) => entry.path);
}

export async function executeDecision(raw: unknown, input: VersionExecution): Promise<VersionExecutionResult> {
  const args = decideSchema.parse(raw);
  const { t, now, book } = input;
  const language = book.snapshot.book.language || "en";
  if (!args.proposal) return { status: "refused", text: t("environmentCopilot.refusal.invalid"), changedPaths: [] };
  const found = await findProposal(book, input.entry, input.branch, args);
  if (!found) return { status: "refused", text: t("environmentCopilot.compare.none"), changedPaths: [] };
  const done = (paths: string[]): VersionExecutionResult => ({ status: "done", text: t(`environmentCopilot.decide.done.${args.decision}`, { id: found.id }), changedPaths: paths });
  if (args.decision === "use") {
    const blocked = useBlocked(found, (item, readable) => disabledReason(item, "use", readable));
    if (blocked) return { status: "refused", text: blocked.map((key) => t(key)).join(" "), changedPaths: [] };
  }
  switch (found.kind) {
    case "synopsis": {
      const source = storeOutlineSource(book.store);
      if (args.decision === "keep") {
        const changes = keepChanges(found.item, "author", now);
        await source.commit(changes, `Synopsis: keep the current entry (draft ${found.id}), from the Copilot`);
        return done(changes.map((change) => change.path));
      }
      const adoption = await draftAdoption(found.item, found.view, { by: "author", now, language });
      if (adoption.locks.length) return { status: "refused", text: t("environmentCopilot.decide.blocked.locked"), changedPaths: [] };
      const title = `Synopsis: takes the draft ${found.id}, from the Copilot`;
      const changes = await asChangeSet(source, adoption.changes, title, [found.id], now);
      await commitWithJournal(source, changes, title, { by: "author", language });
      return done(changes.map((change) => change.path));
    }
    case "prose": {
      if (args.decision === "keep") {
        const change = keepFinalChange(found.view, "author", now);
        await book.store.commit([change], `Chapter ${found.view.slug}: keep the current text, the proposal ${found.id} stays (from the Copilot)`);
        return done([change.path]);
      }
      const promotion = await promotionChanges(book.store, found.view, { by: "author", now, language });
      if (promotion.kind === "refused") return { status: "refused", text: t("environmentCopilot.decide.refusedPromotion", { reason: "reason" in promotion.refusal ? String(promotion.refusal.reason) : promotion.refusal.kind }), changedPaths: [] };
      await book.store.commit(promotion.changes, `Chapter ${found.view.slug}: the whole chapter takes the proposal ${found.id} (from the Copilot)`);
      return done(promotion.changes.map((change) => change.path));
    }
    case "script": {
      const host = { book: input.entry, branch: input.branch, store: book.store, language };
      const before = new Map((await book.store.list()).map((entry) => [entry.path, entry.hash]));
      if (args.decision === "keep") {
        await keepCurrentScripts(host, found.id);
        return done(await changedSince(book.store, before));
      }
      // Consolidated Scripts are replaced only when the card showed exactly those and the author confirmed it; one consolidated since is asked again.
      const replaces = await consolidatedScripts(book.store, found);
      if (replaces.some((slot) => !args.replaces?.includes(slot))) return { status: "refused", text: t("environmentCopilot.decide.newlyConsolidated", { scenes: replaces.join(", ") }), changedPaths: [] };
      try {
        const promotion = await useScriptProposal(host, found.id, { ...(replaces.length ? { authorized: true } : {}) });
        return done(promotion.changes.map((change) => change.path));
      } catch (error) {
        const code = (error as { code?: unknown })?.code;
        if (code === "stale") return { status: "refused", text: t("environmentCopilot.decide.blocked.stale"), changedPaths: [] };
        if (code === "needs_approval") return { status: "refused", text: t("environmentCopilot.decide.newlyConsolidated", { scenes: found.candidate.slots.join(", ") }), changedPaths: [] };
        throw error;
      }
    }
  }
}

export async function executeDirector(raw: unknown, input: VersionExecution): Promise<VersionExecutionResult> {
  const args = versionSchema.parse(raw);
  const { t, book } = input;
  const language = book.snapshot.book.language || "en";
  if (!args.proposal) return { status: "refused", text: t("environmentCopilot.refusal.invalid"), changedPaths: [] };
  const found = await findProposal(book, input.entry, input.branch, args);
  if (!found) return { status: "refused", text: t("environmentCopilot.compare.none"), changedPaths: [] };
  const constitution = await constitutionFor(book.store, found, language);
  // The author's persistent instructions of the unit (B32), as the pages give them to the Director.
  const instructions = await versionUnitInstructions(async (path) => (await book.store.read(path))?.content ?? null, found.unit, found.kind === "script" ? found.candidate.slots : found.kind === "prose" ? found.view.proposal.scenes.map((entry) => entry.slot) : []).catch(() => "");
  const answer = await askDirectorVersionChoice({ settings: input.settings, current: found.texts.current, draft: found.texts.draft, language, seed: found.id, ...constitution, ...(instructions ? { instructions } : {}), ...(input.signal ? { signal: input.signal } : {}), label: `copilot:director-choice:${found.kind}` });
  if (answer.status !== "ready") return { status: "failed", text: t("environmentCopilot.director.failed", { reason: answer.message }), changedPaths: [] };
  const choice = answer.choice;
  // The Director's choice is kept with the comparison (a record of its own), as the pages keep it: applying it stays the author's choice.
  const kept = await keepDirectorChoice({ book: input.entry, branch: input.branch, store: book.store, language }, { unit: found.unit, a: { kind: "current" }, b: { kind: "candidate", id: found.id }, choice, pairing: { seed: found.id, blind: true } }).catch(() => null);
  const text = t(`environmentCopilot.director.choice.${choice.choice === "draft" ? "draft" : choice.choice === "current" ? "current" : "author"}`, { id: found.id, rationale: choice.rationale });
  return { status: "done", text, changedPaths: kept ? [versionComparisonPath(kept.id)] : [] };
}
