import { z } from "zod";
import {
  BIBLE_DECISIONS_FILE,
  DESIGN_BOOK_REF,
  INSTRUCTIONS_FILE,
  editorialPreset,
  estimateEditorialCalls,
  estimateEditorialCost,
  instructionConflictText,
  instructionConflicts,
  listWritingUnits,
  readBibleDecisions,
  resolveEditorialConfig,
  type ConsolidationLevel,
  type ConsolidationUnit,
  type EditorialPresetId,
  type EditorialRunRequest,
  type InstructionScope,
  type TeamProfile,
} from "narrarium-engine";
import i18n from "@/i18n";
import { formatMoney, roundMoneyRange } from "@/autopilot/runEstimateFormat";
import { moneyContextOf } from "@/costs/useMoney";
import { editorialEstimateModels, editorialEstimateSizes } from "@/editorial/moneyEstimate";
import "@/i18n/editorial";
import { toolData, toolRefused } from "@/assistant/scopedTools";
import { initialRunForm, offeredReaders, requestOf, teamChoices, teamRef, type EditorialFormContext, type EditorialRunForm, type ScopeLabeler } from "@/editorial/form";
import { loadTeamLayers } from "@/team/teamFiles";
import { loadEditorialRoom } from "@/editorial/runs";
import { consolidationPaths, effectiveInstructions, entryOf, environmentUnits, instructionTargetOf, readLedger, unitStates, writtenChapterOf, type EnvironmentBook } from "@/assistant/environment/book";
import type { EnvironmentActionPreview } from "@/assistant/environment/ids";
import {
  COPILOT_INSTRUCTION_SCOPES,
  bookOf,
  instructionSchema,
  instructionsOf,
  levelName,
  phaseText,
  propose,
  proseSchema,
  readFailure,
  requestedUnits,
  runSchema,
  statusSchema,
  toolGate,
  translator,
  unitName,
  unitsSchema,
  type EnvironmentEnv,
  type EnvironmentTool,
} from "@/assistant/environment/shared";
import "@/i18n/environmentCopilot";

/**
 * The tools of the units of the environments: their state, consolidating and reopening them, the persistent instructions, scoped editorial runs and the
 * Ghostwriter's proposals (see `shared.ts` for what every tool shares, `versions.ts` for comparing and choosing, `queries.ts` for the network and the memory).
 */


export const unitStatus: EnvironmentTool = {
  id: "unit-status",
  description: "Reads the state of chapters in an environment (design: the Synopsis; scripting: the Scripts; writing: the prose): to do, in progress, in review, awaiting a decision, consolidated or reopened, with what changed, what is stale, the proposals waiting and the persistent instructions that apply. Read it before consolidating, reopening or starting a run",
  args: '{"level":"design"|"scripting"|"writing","chapters"?:[number]}',
  schema: statusSchema as unknown as z.ZodType<never>,
  async run(raw, env) {
    const args = raw as z.infer<typeof statusSchema>;
    const gate = toolGate("unit-status", env);
    if (gate) return toolRefused("unit-status", gate);
    const t = translator(env);
    try {
      const book = await bookOf(env);
      const listed = await environmentUnits(book, args.level);
      const units = args.chapters?.length ? listed.filter((unit) => unit.chapter !== undefined && args.chapters!.includes(unit.chapter) && unit.ref.startsWith("chapter:")) : listed.filter((unit) => unit.ref === DESIGN_BOOK_REF || unit.ref.startsWith("chapter:"));
      const ledger = await readLedger(book.store, args.level);
      const states = await unitStates(book, args.level, units);
      const lines = states.slice(0, 120).map((state, index) => {
        const unit = units[index];
        const instructions = effectiveInstructions(book, instructionTargetOf(book, args.level, unit.chapter)).items;
        const own = instructions.length ? ` · ${t("environmentCopilot.status.instructions", { count: instructions.length })}` : "";
        return `- ${unitName(t, unit, book)}: ${phaseText(t, state)}${own}`;
      });
      const text = [
        t("environmentCopilot.status.title", { level: levelName(t, args.level) }),
        ledger.problem ? t("environmentCopilot.refusal.unreadableLedger", { level: levelName(t, args.level), problem: ledger.problem }) : "",
        lines.length ? lines.join("\n") : t("environmentCopilot.status.none"),
        units.length > 120 ? t("environmentCopilot.status.more", { count: units.length - 120 }) : "",
      ].filter(Boolean).join("\n");
      return toolData("unit-status", text);
    } catch (error) {
      return readFailure("unit-status", env, error);
    }
  },
};

export function consolidationTool(id: "consolidate-units" | "reopen-units"): EnvironmentTool {
  const consolidate = id === "consolidate-units";
  return {
    id,
    description: consolidate
      ? "Proposes to consolidate units of an environment: their current version becomes the approved one (its baseline kept), never touching the text, a lock, a freeze, a Script or a draft. Design: the entries of the Synopsis (chapters) and the description of the book (book: true); Scripting: the Scripts of chapters or scenes; Writing: the prose of chapters or scenes. The author confirms it"
      : "Proposes to reopen consolidated units of an environment: the last consolidated version stays as the baseline, locks, freezes, Scripts, drafts and prose are untouched, and what depends on them is marked. The author confirms it",
    args: '{"level":"design"|"scripting"|"writing","chapters"?:[number],"book"?:true,"scenes"?:["scene:<uid>"],"note"?:"why"}',
    schema: unitsSchema as unknown as z.ZodType<never>,
    async run(raw, env) {
      const args = raw as z.infer<typeof unitsSchema>;
      const gate = toolGate(id, env);
      if (gate) return toolRefused(id, gate);
      const t = translator(env);
      try {
        const book = await bookOf(env);
        const ledger = await readLedger(book.store, args.level);
        if (ledger.problem) return toolRefused(id, t("environmentCopilot.refusal.unreadableLedger", { level: levelName(t, args.level), problem: ledger.problem }));
        const requested = await requestedUnits(id, env, book, args);
        if ("kind" in requested) return requested;
        const states = await unitStates(book, args.level, requested.units);
        const lines: string[] = [];
        const acting: ConsolidationUnit[] = [];
        requested.units.forEach((unit, index) => {
          const state = states[index];
          const name = unitName(t, unit, book);
          let reason: string | null = null;
          if (consolidate) {
            if (unit.unreadable) reason = "unreadable";
            else if (unit.empty || !unit.fingerprint) reason = "empty";
            else if (state.record?.status === "consolidated" && !state.flags.modified && !state.flags.stale.length) reason = "already";
          } else if (!state.record) reason = "not-consolidated";
          else if (state.record.status === "reopened") reason = "already";
          if (reason) {
            lines.push(t("environmentCopilot.consolidation.left", { unit: name, reason: t(`environmentCopilot.reason.${reason}`) }));
            return;
          }
          acting.push(unit);
          lines.push(consolidate
            ? t(state.record ? "environmentCopilot.consolidation.reconsolidate" : "environmentCopilot.consolidation.consolidate", { unit: name })
            : t("environmentCopilot.consolidation.reopen", { unit: name }));
        });
        for (const ref of requested.missing) lines.push(t("environmentCopilot.consolidation.missing", { unit: ref }));
        if (!acting.length) return toolData(id, `${t(consolidate ? "environmentCopilot.consolidation.nothingToConsolidate" : "environmentCopilot.consolidation.nothingToReopen")}\n${lines.map((line) => `- ${line}`).join("\n")}`);
        const chapters = acting.map((unit) => unit.chapter);
        const preview: EnvironmentActionPreview = {
          title: t(consolidate ? "environmentCopilot.consolidation.titleConsolidate" : "environmentCopilot.consolidation.titleReopen", { count: acting.length, level: levelName(t, args.level) }),
          lines,
          instructions: instructionsOf(book, args.level, chapters),
          warnings: consolidate ? [] : [t("environmentCopilot.consolidation.reopenKeeps")],
          confirm: t(consolidate ? "environmentCopilot.consolidation.confirmConsolidate" : "environmentCopilot.consolidation.confirmReopen"),
        };
        const expected = Object.fromEntries(acting.flatMap((unit) => (unit.fingerprint ? [[unit.ref, unit.fingerprint]] : [])));
        const actionArgs = { level: args.level, ...(acting.some((unit) => unit.ref === DESIGN_BOOK_REF) ? { book: true } : {}), ...(acting.some((unit) => unit.ref.startsWith("chapter:")) ? { chapters: acting.filter((unit) => unit.ref.startsWith("chapter:")).map((unit) => unit.chapter!).filter((value) => value !== undefined) } : {}), ...(acting.some((unit) => unit.ref.startsWith("scene:")) ? { scenes: acting.filter((unit) => unit.ref.startsWith("scene:")).map((unit) => unit.ref) } : {}), ...(args.note ? { note: args.note } : {}), ...(consolidate ? { expected } : {}) };
        return propose({ env, book, tool: id, args: actionArgs, preview: { ...preview, warnings: preview.warnings?.length ? preview.warnings : undefined }, paths: consolidationPaths(args.level, acting) });
      } catch (error) {
        return readFailure(id, env, error);
      }
    },
  };
}

/** The target an instruction of this scope names: a chapter by its uid (else its number), a scene by its ref. */
function instructionTarget(book: EnvironmentBook, scope: InstructionScope, args: z.infer<typeof instructionSchema>): { target?: string; label?: string; chapterNumber?: number; problem?: string } {
  if (scope === "book" || scope === "synopsis") return {};
  if (args.scene) {
    const ref = args.scene.startsWith("scene:") ? args.scene : `scene:${args.scene}`;
    return { target: ref, ...(args.chapter !== undefined ? { chapterNumber: args.chapter } : {}) };
  }
  if (args.chapter === undefined) return { problem: "chapter" };
  const entry = entryOf(book, args.chapter);
  const written = writtenChapterOf(book, args.chapter);
  const entryUid = typeof entry?.frontmatter.uid === "string" ? entry.frontmatter.uid.trim() : "";
  const uid = entryUid || written?.uid || "";
  const title = entry?.title.trim() || written?.title.trim() || "";
  return { target: uid ? `chapter:${uid}` : `chapter:${args.chapter}`, label: title ? `Chapter ${args.chapter} — ${title}` : `Chapter ${args.chapter}`, chapterNumber: args.chapter };
}

const LEVEL_OF_SCOPE: Readonly<Record<(typeof COPILOT_INSTRUCTION_SCOPES)[number], ConsolidationLevel>> = { book: "design", synopsis: "design", chapter: "design", script: "scripting", scene: "scripting", draft: "writing", prose: "writing" };

export const setInstruction: EnvironmentTool = {
  id: "set-instruction",
  description: "Proposes to add a persistent instruction (every agent and tool reads it on its unit until the author changes it: «Mira never raises her voice in chapter 5»), to edit one (id + text), or to disable or enable one (id + status). A one-off request is NOT an instruction: use this only when the author asks to keep it. A conflict with a locked decision is shown first, and the lock still wins. The author confirms it",
  args: '{"scope"?:"book"|"synopsis"|"chapter"|"script"|"scene"|"draft"|"prose","chapter"?:number,"scene"?:"scene:<uid>","text"?:"the instruction","id"?:"in-001","status"?:"active"|"disabled"}',
  schema: instructionSchema as unknown as z.ZodType<never>,
  async run(raw, env) {
    const args = raw as z.infer<typeof instructionSchema>;
    const gate = toolGate("set-instruction", env);
    if (gate) return toolRefused("set-instruction", gate);
    const t = translator(env);
    try {
      const book = await bookOf(env);
      if (book.instructionsProblem) return toolRefused("set-instruction", t("environmentCopilot.refusal.unreadableInstructions", { problem: book.instructionsProblem }));
      const current = args.id ? book.instructions.instructions.find((item) => item.id === args.id) : undefined;
      if (args.id && !current) return toolRefused("set-instruction", t("environmentCopilot.instruction.notFound", { id: args.id }));
      if (!current && !args.text) return toolRefused("set-instruction", t("environmentCopilot.instruction.noText"));
      if (current && !args.text && !args.status) return toolRefused("set-instruction", t("environmentCopilot.instruction.nothingToChange", { id: current.id }));
      const scope = (args.scope ?? (current?.scope as (typeof COPILOT_INSTRUCTION_SCOPES)[number] | undefined) ?? (args.scene ? "scene" : args.chapter !== undefined ? "chapter" : "book"));
      if (!(COPILOT_INSTRUCTION_SCOPES as readonly string[]).includes(scope)) return toolRefused("set-instruction", t("environmentCopilot.instruction.scope", { scope }));
      const where = current && !args.scope && args.chapter === undefined && !args.scene
        ? { ...(current.target ? { target: current.target } : {}), ...(current.label ? { label: current.label } : {}) }
        : instructionTarget(book, scope, args);
      if ("problem" in where && where.problem) return toolRefused("set-instruction", t("environmentCopilot.instruction.needsChapter", { scope: t(`environmentCopilot.scope.${scope}`) }));
      const text = args.text ?? current!.text;
      const decisions = readBibleDecisions((await book.store.read(BIBLE_DECISIONS_FILE))?.content).value;
      const chapter = "chapterNumber" in where ? where.chapterNumber : undefined;
      const conflicts = args.status === "disabled" ? [] : instructionConflicts({ scope, ...(where.target ? { target: where.target } : {}), text }, decisions, chapter !== undefined ? { chapterNumber: chapter } : {});
      const level = LEVEL_OF_SCOPE[scope as (typeof COPILOT_INSTRUCTION_SCOPES)[number]];
      const applying = instructionsOf(book, level, chapter !== undefined ? [chapter] : []).filter((line) => !current || !line.startsWith(`[${current.id} `));
      const unit = where.label ?? where.target ?? t(`environmentCopilot.scope.${scope}`);
      const titleKey = !current ? "add" : args.status === "disabled" && !args.text ? "disable" : args.status === "active" && !args.text ? "enable" : "edit";
      const preview: EnvironmentActionPreview = {
        title: t(`environmentCopilot.instruction.title.${titleKey}`, { id: current?.id ?? "", unit }),
        lines: [t("environmentCopilot.instruction.line", { scope: t(`environmentCopilot.scope.${scope}`), unit, text })],
        ...(applying.length ? { instructions: applying } : {}),
        ...(conflicts.length ? { warnings: [...conflicts.map((conflict) => instructionConflictText(conflict, env.italian ? "it" : "en")), t("environmentCopilot.instruction.lockWins")] } : {}),
        confirm: t(conflicts.length ? "environmentCopilot.instruction.confirmAnyway" : `environmentCopilot.instruction.confirm.${titleKey}`),
      };
      const actionArgs = {
        ...(current ? { id: current.id } : {}),
        scope,
        ...(chapter !== undefined ? { chapter } : {}),
        ...(args.scene ? { scene: args.scene } : {}),
        ...(args.text ? { text: args.text } : {}),
        ...(args.status ? { status: args.status } : {}),
        ...(conflicts.length ? { confirmLocks: [...new Set(conflicts.map((conflict) => conflict.decision.id))] } : {}),
      };
      return propose({ env, book, tool: "set-instruction", args: actionArgs, preview, paths: [INSTRUCTIONS_FILE, BIBLE_DECISIONS_FILE] });
    } catch (error) {
      return readFailure("set-instruction", env, error);
    }
  },
};

/** The labels of a run's scope, in the language of the book (the launcher's own words). */
function scopeLabeler(language: string | undefined): ScopeLabeler {
  const t = i18n.getFixedT(language?.toLowerCase().startsWith("it") ? "it" : "en");
  return {
    saga: () => t("editorialRuns.scopeLabel.saga") as string,
    book: () => t("editorialRuns.scopeLabel.book") as string,
    chapter: (number, title) => (title.trim() ? t("editorialRuns.scopeLabel.chapter", { number, title }) : t("editorialRuns.scopeLabel.chapterUntitled", { number })) as string,
    scene: (number, title) => t("editorialRuns.scopeLabel.scene", { number, title }) as string,
  };
}

/** The voice of the room a name the author used (a slug, an id or a name) is, among those the run may call; the form names it by `teamRef`. */
function voiceRef(offered: readonly TeamProfile[], name: string): string | undefined {
  const wanted = name.trim().toLowerCase();
  const profile = offered.find((entry) => [entry.slug, entry.id, entry.name, teamRef(entry)].some((value) => value?.toLowerCase() === wanted));
  return profile ? teamRef(profile) : undefined;
}

/**
 * The requests of a scoped run: one per chapter (or one for the book, the saga or a scene), made with the launcher's own form (`initialRunForm`, `requestOf`)
 * and room — the book's team as a run reads it (`loadTeamLayers`), its readers and auditors (`loadEditorialRoom`) —, and the names the author used that the
 * room does not offer (a voice turned off or not of the preset's workflow, a reader turned off, an unknown auditor): said, never called.
 */
export async function runRequests(env: Pick<EnvironmentEnv, "book" | "branch" | "settings">, args: z.infer<typeof runSchema>, book: EnvironmentBook): Promise<{ requests: EditorialRunRequest[]; dropped: string[]; problems: string[]; context: EditorialFormContext }> {
  const language = book.snapshot.book.language;
  const [room, layers] = await Promise.all([loadEditorialRoom(env.book, env.branch, language), loadTeamLayers({ settings: env.settings, ...(language ? { language } : {}), book: env.book, branch: env.branch })]);
  // The written chapters as the launcher offers them (its `writtenChaptersOf`), read from the book itself.
  const chapters = book.snapshot.chapters.map((chapter) => ({ number: chapter.number, title: chapter.title, slug: chapter.slug, scenes: chapter.paragraphs.map((scene) => ({ slug: scene.slug, title: scene.title })) })).sort((left, right) => left.number - right.number);
  const context: EditorialFormContext = { entries: book.outline.chapters, chapters, team: layers.team, readers: room.readers, auditors: room.auditors, ...(room.saga ? { saga: room.saga } : {}), ...(language ? { language } : {}) };
  const base = initialRunForm(context, args.preset);
  const dropped: string[] = [];
  const voices = (family: "provocateur" | "guardian", names: readonly string[] | undefined): string[] | undefined => {
    if (!names) return undefined;
    const offered = teamChoices(args.preset, context, family).offered;
    return names.flatMap((name) => {
      const ref = voiceRef(offered, name);
      if (!ref) dropped.push(name);
      return ref ? [ref] : [];
    });
  };
  const provocateurs = voices("provocateur", args.provocateurs);
  const guardians = voices("guardian", args.guardians);
  const readers = args.readers?.filter((slug) => {
    const offered = offeredReaders(room.readers).some((reader) => reader.slug === slug);
    if (!offered) dropped.push(slug);
    return offered;
  });
  const form: EditorialRunForm = {
    ...base,
    ...(args.mode ? { mode: args.mode } : {}),
    ...(args.objective !== undefined ? { objective: args.objective } : {}),
    ...(args.rounds !== undefined ? { rounds: String(args.rounds) } : {}),
    ...(args.exact !== undefined ? { roundMode: args.exact ? "exact" : "up-to" } : {}),
    ...(args.forceFinalDecision !== undefined ? { forceFinalDecision: args.forceFinalDecision } : {}),
    ...(provocateurs ? { provocateurs } : {}),
    ...(guardians ? { guardians } : {}),
    ...(readers ? { readers } : {}),
    ...(args.auditors ? { auditors: args.auditors } : {}),
    ...(args.researcher !== undefined ? { researcher: args.researcher } : {}),
    // Never the preset's own policy: a run from the chat is a proposal unless the author said (ask); delegating is the launcher's.
    apply: args.apply ?? "never",
  };
  const labeler = scopeLabeler(language);
  const scopes = editorialPreset(args.preset).scopes;
  const forms: EditorialRunForm[] = args.chapters?.length && scopes.includes("chapter")
    ? args.chapters.map((chapter) => ({ ...form, scopeKind: "chapter", chapter: String(chapter) }))
    : args.scene && scopes.includes("scene")
      ? [{ ...form, scopeKind: "scene", scene: args.scene }]
      : [{ ...form, scopeKind: scopes.includes("book") ? "book" : form.scopeKind }];
  const requests = forms.map((entry) => requestOf(entry, context, labeler));
  // An auditor the room does not have, or one that does not apply to the preset and the part (the launcher sends only those), is not called either.
  dropped.push(...(args.auditors ?? []).filter((id) => !requests[0]?.participants?.auditors?.includes(id)));
  const problems = [...new Set(requests.flatMap((request) => resolveEditorialConfig({ request, runId: "run-preview0", now: new Date().toISOString(), createdBy: "author", ...(language ? { defaultLanguage: language } : {}) }).problems))];
  return { requests, dropped: [...new Set(dropped)], problems, context };
}

export const startRun: EnvironmentTool = {
  id: "start-editorial-run",
  description: "Proposes editorial runs (one per chapter named) with a preset (chapter-design, scene-design, chapter-writing, scene-writing, brainstorm, synopsis, book-overview, book-review…), a mode (create, complete, review, refine, rewrite, evaluate), rounds (at most, or exact), the participants of the book's room (provocateurs, guardians, readers, auditors by id, the researcher) and the objective in the author's words. The agents work in rounds and the Director decides; the result is a proposal for the author (apply never, the default, or ask: the author decides after the run); the Director never decides alone from here. The author confirms it (it spends AI credits)",
  args: '{"preset":"chapter-design","chapters"?:[3,8],"mode"?:"refine","objective"?:"what the author wants","rounds"?:2,"exact"?:false,"provocateurs"?:["slug"],"guardians"?:["slug"],"readers"?:["slug"],"auditors"?:["auditor:…"],"researcher"?:false,"apply"?:"never"|"ask"}',
  schema: runSchema as unknown as z.ZodType<never>,
  async run(raw, env) {
    const args = raw as z.infer<typeof runSchema>;
    const gate = toolGate("start-editorial-run", env);
    if (gate) return toolRefused("start-editorial-run", gate);
    const t = translator(env);
    try {
      const book = await bookOf(env);
      const scopes = editorialPreset(args.preset as EditorialPresetId).scopes;
      if (scopes.every((kind) => kind === "chapter" || kind === "scene" || kind === "paragraph") && !args.chapters?.length && !args.scene) return toolRefused("start-editorial-run", t("environmentCopilot.run.needsChapters", { preset: args.preset }));
      const planned = await runRequests(env, args, book);
      if (planned.problems.length) return toolRefused("start-editorial-run", t("environmentCopilot.run.problems", { problems: planned.problems.join("; ") }));
      const calls = planned.requests.reduce((sum, request) => {
        const resolved = resolveEditorialConfig({ request, runId: "run-preview0", now: new Date().toISOString(), createdBy: "author" });
        const estimate = estimateEditorialCalls(resolved.config);
        return { min: sum.min + estimate.min, max: sum.max + estimate.max };
      }, { min: 0, max: 0 });
      const money = moneyContextOf(env.settings);
      const locale = env.italian ? "it" : "en";
      const models = editorialEstimateModels(env.settings);
      const priced = planned.requests.map((request) => {
        const resolved = resolveEditorialConfig({ request, runId: "run-preview0", now: new Date().toISOString(), createdBy: "author" });
        const sizes = editorialEstimateSizes(resolved.config, { entries: planned.context.entries, chapters: planned.context.chapters });
        return { cost: estimateEditorialCost(resolved.config, { models, ...sizes, currency: money.display }).cost, apply: resolved.config.apply };
      });
      const known = priced.every((entry) => entry.cost);
      const total = known ? roundMoneyRange({ min: priced.reduce((sum, entry) => sum + (entry.cost?.min ?? 0), 0), max: priced.reduce((sum, entry) => sum + (entry.cost?.max ?? 0), 0) }) : null;
      const said = (value: number) => formatMoney(value, money.display, locale);
      const moneyLine = !total ? t("environmentCopilot.run.moneyUnknown") : total.min === total.max ? t("environmentCopilot.run.moneyAbout", { amount: said(total.max) }) : t("environmentCopilot.run.money", { min: said(total.min), max: said(total.max) });
      const policies = new Set(priced.map((entry) => entry.apply));
      const policyLine = policies.has("delegate") || policies.has("replace") ? t("environmentCopilot.run.mayWrite") : policies.has("ask") ? t("environmentCopilot.run.applyAsk") : t("environmentCopilot.run.proposalOnly");
      const level: ConsolidationLevel = editorialPreset(args.preset as EditorialPresetId).payload === "prose" ? "writing" : "design";
      const first = planned.requests[0];
      const lines = planned.requests.map((request) => t("environmentCopilot.run.line", { scope: request.scope.label, mode: request.mode ?? "", rounds: request.rounds?.count ?? 1, roundMode: t(request.rounds?.mode === "exact" ? "environmentCopilot.run.exact" : "environmentCopilot.run.upTo") }));
      const room = first?.participants;
      const guardians = room?.guardians ?? [];
      const who = [
        room?.provocateurs?.length ? t("environmentCopilot.run.provocateurs", { names: room.provocateurs.join(", ") }) : "",
        guardians.length ? t("environmentCopilot.run.guardians", { names: guardians.join(", ") }) : "",
        room?.readers?.length ? t("environmentCopilot.run.readers", { names: room.readers.join(", ") }) : "",
        room?.auditors?.length ? t("environmentCopilot.run.auditors", { names: room.auditors.join(", ") }) : "",
      ].filter(Boolean);
      const preview: EnvironmentActionPreview = {
        title: t("environmentCopilot.run.title", { count: planned.requests.length, preset: args.preset }),
        lines: [...lines, ...who, ...(args.objective?.trim() ? [t("environmentCopilot.run.objective", { objective: args.objective.trim() })] : [])],
        instructions: instructionsOf(book, level, args.chapters ?? []),
        warnings: [
          t("environmentCopilot.run.calls", { min: calls.min, max: calls.max }),
          moneyLine,
          policyLine,
          ...(planned.dropped.length ? [t("environmentCopilot.run.dropped", { names: planned.dropped.join(", ") })] : []),
        ],
        confirm: t("environmentCopilot.run.confirm"),
      };
      const paths = (args.chapters ?? []).flatMap((chapter) => {
        const entry = entryOf(book, chapter);
        const written = writtenChapterOf(book, chapter);
        return [...(entry ? [entry.path] : []), ...(written ? [`${written.path}/chapter.md`] : [])];
      });
      return propose({ env, book, tool: "start-editorial-run", args: args as unknown as Record<string, unknown>, preview, paths });
    } catch (error) {
      return readFailure("start-editorial-run", env, error);
    }
  },
};

export const generateProse: EnvironmentTool = {
  id: "generate-prose-proposal",
  description: "Proposes a request to the Ghostwriter on a chapter (or some of its scenes, by file name): source draft = «Generate the consolidated from the draft» (the author's working draft becomes finished prose), source script = a draft (target draft) or prose from the Script of each scene, source final = a new version of the current text with the author's prompt. One call per scene; the result is a proposal beside the current text, never written over the draft or the text. The author confirms it (it spends AI credits)",
  args: '{"chapter":3,"source":"draft"|"script"|"final","target"?:"final"|"draft","scenes"?:["001-arrival"],"ghostwriter"?:"slug","prompt"?:"what the author asks"}',
  schema: proseSchema as unknown as z.ZodType<never>,
  async run(raw, env) {
    const args = raw as z.infer<typeof proseSchema>;
    const gate = toolGate("generate-prose-proposal", env);
    if (gate) return toolRefused("generate-prose-proposal", gate);
    const t = translator(env);
    try {
      const book = await bookOf(env);
      const units = await listWritingUnits(book.store, { snapshot: book.snapshot });
      const chapter = units.find((unit) => unit.number === args.chapter);
      if (!chapter) return toolRefused("generate-prose-proposal", t("environmentCopilot.prose.noChapter", { number: args.chapter }));
      const scenes = chapter.scenes.filter((scene) => !args.scenes?.length || args.scenes.includes(scene.slot));
      const withSource = scenes.filter((scene) => (args.source === "draft" ? scene.draft : args.source === "final" ? scene.final : true));
      if (!withSource.length) return toolRefused("generate-prose-proposal", t(`environmentCopilot.prose.noSource.${args.source}`, { number: args.chapter }));
      const target = args.target ?? "final";
      const sourcePaths = withSource.flatMap((scene) => (args.source === "draft" && scene.draft ? [scene.draft.path] : args.source === "final" && scene.final ? [scene.final.path] : []));
      const preview: EnvironmentActionPreview = {
        title: t(`environmentCopilot.prose.title.${args.source}`, { number: chapter.number, title: chapter.title, target: t(`environmentCopilot.prose.target.${target}`) }),
        lines: withSource.map((scene) => t("environmentCopilot.prose.scene", { number: scene.number, title: scene.title || scene.slot })),
        instructions: instructionsOf(book, "writing", [chapter.number]),
        warnings: [
          t("environmentCopilot.prose.calls", { count: withSource.length, calls: withSource.length }),
          t("environmentCopilot.prose.proposalOnly"),
          ...(args.prompt?.trim() ? [t("environmentCopilot.prose.prompt", { prompt: args.prompt.trim() })] : []),
        ],
        confirm: t("environmentCopilot.prose.confirm"),
      };
      return propose({ env, book, tool: "generate-prose-proposal", args: { ...args, chapterSlug: chapter.slug, scenes: withSource.map((scene) => scene.slot), target } as Record<string, unknown>, preview, paths: sourcePaths });
    } catch (error) {
      return readFailure("generate-prose-proposal", env, error);
    }
  },
};
