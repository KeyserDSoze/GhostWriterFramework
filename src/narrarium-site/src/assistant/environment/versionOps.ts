import { z } from "zod";
import { VERSION_READERS_DEFAULT, VERSION_READERS_MAX, versionComparisonPath, versionMergePath, versionRegenerationPath, type VersionRef } from "narrarium-engine";
import { toolRefused } from "@/assistant/scopedTools";
import { runVersionMerge, runVersionReaders, runVersionRegeneration, type VersionActionsHost } from "@/compare/versionActions";
import { offeredReaders } from "@/editorial/form";
import { loadEditorialRoom } from "@/editorial/runs";
import { generateSceneScriptsHere, loadChapterView, scriptingEngine } from "@/narrarium/scripting";
import { runGhostwriterRequest } from "@/narrarium/writingProposals";
import { entryOf, instructionLine, effectiveInstructions, instructionTargetOf, openEnvironmentBook, type EnvironmentBook } from "@/assistant/environment/book";
import type { EnvironmentActionPreview } from "@/assistant/environment/ids";
import { findProposal, proposalLines, type FoundProposal } from "@/assistant/environment/proposals";
import { instructionsOf, mergeSchema, propose, readFailure, readersSchema, regenerateSchema, scriptProposalSchema, toolGate, translator, type EnvironmentTool, type Translate } from "@/assistant/environment/shared";
import type { VersionExecution, VersionExecutionResult } from "@/assistant/environment/versions";

/**
 * The tools of the chat that make a new version or judge two: «Generate a Script proposal» (the Scripting's `generateSceneScriptsHere`), «Merge with a
 * prompt», «Regenerate with a prompt» and «Ask the readers» (the universal comparison's `runVersionMerge`, `runVersionRegeneration`, `runVersionReaders`;
 * a proposal of the Ghostwriter or of the Scripting is made again by its own request, as the pages do). Each proposes a card; once confirmed it calls the
 * same service as the page, whose result is a new proposal or a judgement kept with the comparison: the book's text is never written over.
 */

const LEVEL_OF = { synopsis: "design", prose: "writing", script: "scripting" } as const;

/** The parts a version is written in: a scene each for the prose and the Scripts, one for an entry of the Synopsis. */
function partsOf(found: FoundProposal): number {
  if (found.kind === "prose") return Math.max(1, found.view.proposal.slots.length);
  if (found.kind === "script") return Math.max(1, found.candidate.slots.length);
  return 1;
}

function unitInstructions(book: EnvironmentBook, found: FoundProposal): string[] {
  if (found.chapter === undefined) return [];
  return effectiveInstructions(book, instructionTargetOf(book, LEVEL_OF[found.kind], found.chapter)).items.map(instructionLine);
}

function hostOf(input: { entry: VersionExecution["entry"]; branch: string; book: EnvironmentBook; signal?: AbortSignal }): VersionActionsHost {
  return { book: input.entry, branch: input.branch, store: input.book.store, language: input.book.snapshot.book.language || "en", ...(input.signal ? { signal: input.signal } : {}) };
}

/** The source a proposal of the Ghostwriter was asked from (its draft, its Script, the text): it is asked again from it, as the Writing's comparison does. */
function ghostwriterSource(found: FoundProposal): "draft" | "script" | "final" | null {
  if (found.kind !== "prose" || found.view.proposal.origin !== "ghostwriter") return null;
  return (["draft", "script", "final"] as const).find((kind) => found.view.proposal.sources.some((source) => source.kind === kind)) ?? null;
}

// ─── «Generate a Script proposal» ─────────────────────────────────────────────

export const generateScript: EnvironmentTool = {
  id: "generate-script-proposal",
  description: "Proposes to have the Ghostwriter write the Scripts of a chapter's scenes from its Synopsis entry (mode missing: only the scenes without a Script; all: every scene, the existing Scripts rewritten in the proposal, never in the book): a proposal of the Scripting, compared with the current Scripts; no prose. The author confirms it (it spends AI credits)",
  args: '{"chapter":3,"scenes"?:["001-arrival"],"mode"?:"missing"|"all","ghostwriter"?:"slug","prompt"?:"what the author asks"}',
  schema: scriptProposalSchema as unknown as z.ZodType<never>,
  async run(raw, env) {
    const args = raw as z.infer<typeof scriptProposalSchema>;
    const gate = toolGate("generate-script-proposal", env);
    if (gate) return toolRefused("generate-script-proposal", gate);
    const t = translator(env);
    try {
      const book = await openEnvironmentBook(env.book, env.branch);
      const view = await loadChapterView({ book: env.book, branch: env.branch, store: book.store, language: book.snapshot.book.language || "en" }, { number: args.chapter });
      if (!view) return toolRefused("generate-script-proposal", t("environmentCopilot.script.noChapter", { number: args.chapter }));
      const mode = args.mode ?? "missing";
      const named = view.scenes.filter((scene) => !args.scenes?.length || args.scenes.includes(scene.slot) || (scene.sceneUid !== undefined && args.scenes.includes(scene.sceneUid)));
      const scenes = named.filter((scene) => mode === "all" || !scene.script);
      // A chapter of the Synopsis with no scene yet: the Ghostwriter proposes its scenes with their Scripts (the Scripting's own request does).
      const newScenes = !view.scenes.length && !args.scenes?.length;
      if (!scenes.length && !newScenes) return toolRefused("generate-script-proposal", t(named.length ? "environmentCopilot.script.allScripted" : "environmentCopilot.script.noScenes", { number: args.chapter }));
      const title = view.chapter.title.trim() || entryOf(book, args.chapter)?.title.trim() || "";
      const preview: EnvironmentActionPreview = {
        title: t("environmentCopilot.script.title", { number: args.chapter, title }),
        lines: newScenes ? [t("environmentCopilot.script.newScenes")] : scenes.map((scene) => t(scene.script ? "environmentCopilot.script.rewrite" : "environmentCopilot.script.scene", { number: scene.number, title: scene.title || scene.slot })),
        instructions: instructionsOf(book, "scripting", [args.chapter]),
        warnings: [
          t("environmentCopilot.script.calls"),
          t("environmentCopilot.script.proposalOnly"),
          ...(args.prompt?.trim() ? [t("environmentCopilot.prose.prompt", { prompt: args.prompt.trim() })] : []),
        ],
        confirm: t("environmentCopilot.script.confirm"),
      };
      const entry = entryOf(book, args.chapter);
      const paths = [...(entry ? [entry.path] : []), ...scenes.map((scene) => scene.scriptPath)];
      return propose({ env, book, tool: "generate-script-proposal", args: { ...args, mode, ...(newScenes ? {} : { scenes: scenes.map((scene) => scene.slot) }) }, preview, paths });
    } catch (error) {
      return readFailure("generate-script-proposal", env, error);
    }
  },
};

export async function executeScriptProposal(raw: unknown, input: VersionExecution): Promise<VersionExecutionResult> {
  const args = scriptProposalSchema.parse(raw);
  const { t } = input;
  const result = await generateSceneScriptsHere(hostOf(input), {
    chapters: [args.chapter],
    ...(args.scenes?.length ? { scenes: args.scenes } : {}),
    mode: args.mode ?? "missing",
    ...(args.prompt?.trim() ? { prompt: args.prompt.trim() } : {}),
    ...(args.ghostwriter ? { ghostwriter: args.ghostwriter } : {}),
  });
  const made = result.chapters.find((chapter) => chapter.status === "proposed");
  if (made?.candidateId) return { status: "done", text: t("environmentCopilot.done.scriptProposed", { number: args.chapter, id: made.candidateId, count: made.scenes?.length ?? 0 }), changedPaths: [(await scriptingEngine()).scriptCandidateManifestPath(made.candidateId)] };
  const reason = result.chapters.map((chapter) => chapter.reason).filter(Boolean).join(" ") || "—";
  return { status: result.chapters.some((chapter) => chapter.status === "failed") ? "failed" : "refused", text: t("environmentCopilot.done.scriptFailed", { reason }), changedPaths: [] };
}

// ─── «Merge with a prompt» ───────────────────────────────────────────────────

export const mergeVersions: EnvironmentTool = {
  id: "merge-versions",
  description: "Proposes to merge a proposal (synopsis, prose or script) with the current version — or with another proposal of the same chapter (`against`) — following the author's prompt (what to keep of each; without a prompt the Director chooses for the good of the book): the Director instructs, the Ghostwriter writes a third version, the Director validates it. The result is a new proposal; both versions stay. The author confirms it (it spends AI credits)",
  args: '{"kind":"synopsis"|"prose"|"script","proposal":"id","prompt"?:"what to keep of each","against"?:"another proposal id","chapter"?:3}',
  schema: mergeSchema as unknown as z.ZodType<never>,
  async run(raw, env) {
    const args = raw as z.infer<typeof mergeSchema>;
    const gate = toolGate("merge-versions", env);
    if (gate) return toolRefused("merge-versions", gate);
    const t = translator(env);
    try {
      const book = await openEnvironmentBook(env.book, env.branch);
      const found = await findProposal(book, env.book, env.branch, args);
      if (!found) return toolRefused("merge-versions", t("environmentCopilot.compare.none"));
      const other = args.against ? await findProposal(book, env.book, env.branch, { kind: args.kind, proposal: args.against }) : null;
      if (args.against && (!other || JSON.stringify(other.unit) !== JSON.stringify(found.unit))) return toolRefused("merge-versions", t("environmentCopilot.merge.noOther", { id: args.against }));
      const parts = partsOf(found);
      const preview: EnvironmentActionPreview = {
        title: other ? t("environmentCopilot.merge.titleOther", { id: found.id, other: other.id }) : t("environmentCopilot.merge.title", { id: found.id }),
        lines: [args.prompt?.trim() ? t("environmentCopilot.merge.prompt", { prompt: args.prompt.trim() }) : t("environmentCopilot.merge.creative"), ...proposalLines(t, found)],
        instructions: unitInstructions(book, found),
        warnings: [t("environmentCopilot.merge.calls", { min: parts + 2, max: 2 * parts + 4 }), t("environmentCopilot.merge.proposalOnly")],
        confirm: t("environmentCopilot.merge.confirm"),
      };
      return propose({ env, book, tool: "merge-versions", args: { ...args, proposal: found.id }, preview, paths: [...found.paths, ...(other?.paths ?? [])] });
    } catch (error) {
      return readFailure("merge-versions", env, error);
    }
  },
};

export async function executeMerge(raw: unknown, input: VersionExecution): Promise<VersionExecutionResult> {
  const args = mergeSchema.parse(raw);
  const { t } = input;
  if (!args.proposal) return { status: "refused", text: t("environmentCopilot.refusal.invalid"), changedPaths: [] };
  const found = await findProposal(input.book, input.entry, input.branch, args);
  if (!found) return { status: "refused", text: t("environmentCopilot.compare.none"), changedPaths: [] };
  const a: VersionRef = args.against ? { kind: "candidate", id: args.against } : { kind: "current" };
  const prompt = args.prompt?.trim();
  const result = await runVersionMerge(hostOf(input), { unit: found.unit, a, b: { kind: "candidate", id: found.id }, ...(prompt ? { prompt, mode: "instructed" as const } : { mode: "creative" as const }), by: "copilot" });
  const changedPaths = [versionMergePath(result.id), ...(result.candidate ? [result.candidate.path] : [])];
  const problems = result.problems.join(" ");
  switch (result.status) {
    case "completed":
      return { status: "done", text: result.candidate?.valid === false ? t("environmentCopilot.done.mergedInvalid", { id: result.candidate.id, problems }) : t("environmentCopilot.done.merged", { id: result.candidate?.id ?? result.id }), changedPaths };
    case "incomplete":
      return { status: "done", text: t("environmentCopilot.done.mergedInvalid", { id: result.candidate?.id ?? result.id, problems }), changedPaths };
    case "needs_author":
      return { status: "refused", text: t("environmentCopilot.done.mergeNeedsAuthor", { reasons: problems || result.error || "—" }), changedPaths };
    case "stale":
      return { status: "refused", text: t("environmentCopilot.done.mergeStale"), changedPaths };
    default:
      return { status: "failed", text: t("environmentCopilot.done.mergeFailed", { error: result.error ?? problems }), changedPaths };
  }
}

// ─── «Regenerate with a prompt» ──────────────────────────────────────────────

export const regenerate: EnvironmentTool = {
  id: "regenerate-with-prompt",
  description: "Proposes to make a proposal (synopsis, prose or script) again with the author's prompt, from the same base: the new proposal waits beside the current version, and the previous proposal stays, marked superseded. To make a new version of the current text instead, use generate-prose-proposal (source final) or generate-script-proposal (mode all) with the prompt. The author confirms it (it spends AI credits)",
  args: '{"kind":"synopsis"|"prose"|"script","proposal":"id","prompt":"what to change","chapter"?:3}',
  schema: regenerateSchema as unknown as z.ZodType<never>,
  async run(raw, env) {
    const args = raw as z.infer<typeof regenerateSchema>;
    const gate = toolGate("regenerate-with-prompt", env);
    if (gate) return toolRefused("regenerate-with-prompt", gate);
    const t = translator(env);
    try {
      const book = await openEnvironmentBook(env.book, env.branch);
      const found = await findProposal(book, env.book, env.branch, args);
      if (!found) return toolRefused("regenerate-with-prompt", t("environmentCopilot.compare.none"));
      const calls = found.kind === "script" ? 1 : partsOf(found);
      const preview: EnvironmentActionPreview = {
        title: t("environmentCopilot.regenerate.title", { id: found.id }),
        lines: [t("environmentCopilot.regenerate.prompt", { prompt: args.prompt.trim() }), ...proposalLines(t, found)],
        instructions: unitInstructions(book, found),
        warnings: [t("environmentCopilot.regenerate.calls", { count: calls }), t("environmentCopilot.regenerate.keeps", { id: found.id })],
        confirm: t("environmentCopilot.regenerate.confirm"),
      };
      return propose({ env, book, tool: "regenerate-with-prompt", args: { ...args, proposal: found.id }, preview, paths: found.paths });
    } catch (error) {
      return readFailure("regenerate-with-prompt", env, error);
    }
  },
};

export async function executeRegeneration(raw: unknown, input: VersionExecution): Promise<VersionExecutionResult> {
  const args = regenerateSchema.parse(raw);
  const { t } = input;
  if (!args.proposal) return { status: "refused", text: t("environmentCopilot.refusal.invalid"), changedPaths: [] };
  const found = await findProposal(input.book, input.entry, input.branch, args);
  if (!found) return { status: "refused", text: t("environmentCopilot.compare.none"), changedPaths: [] };
  const prompt = args.prompt.trim();
  if (found.kind === "script") {
    // A proposal of the Scripting is asked again of the Ghostwriter with the prompt, replacing it (the Scripting's comparison does the same).
    const result = await generateSceneScriptsHere(hostOf(input), { chapters: [found.chapter ?? 0], scenes: found.candidate.slots, mode: "all", prompt, replaces: found.id });
    const made = result.chapters.find((chapter) => chapter.status === "proposed");
    if (made?.candidateId) return { status: "done", text: t("environmentCopilot.done.regenerated", { id: made.candidateId }), changedPaths: [(await scriptingEngine()).scriptCandidateManifestPath(made.candidateId), found.candidate.path] };
    return { status: "failed", text: t("environmentCopilot.done.regenerateFailed", { error: result.chapters.map((chapter) => chapter.reason).filter(Boolean).join(" ") || "—" }), changedPaths: [] };
  }
  const source = ghostwriterSource(found);
  if (found.kind === "prose" && source) {
    const { view } = found;
    const outcome = await runGhostwriterRequest({
      book: input.entry,
      branch: input.branch,
      language: input.book.snapshot.book.language || "en",
      ...(input.signal ? { signal: input.signal } : {}),
      request: { chapter: view.slug, scenes: view.proposal.slots, source, target: view.candidate.target, replaces: view.candidate.id, ...(view.candidate.ghostwriter ? { ghostwriter: view.candidate.ghostwriter } : {}), prompt },
    });
    if (outcome.status === "proposed" && outcome.candidateId) return { status: "done", text: t("environmentCopilot.done.regenerated", { id: outcome.candidateId }), changedPaths: [`editorial/candidates/prose/${outcome.candidateId}/candidate.md`, view.proposal.path] };
    return { status: "failed", text: t("environmentCopilot.done.regenerateFailed", { error: outcome.error ?? outcome.problems.join(" ") }), changedPaths: [] };
  }
  const result = await runVersionRegeneration(hostOf(input), { unit: found.unit, candidate: { kind: "candidate", id: found.id }, prompt, by: "copilot" });
  const changedPaths = [versionRegenerationPath(result.id), ...(result.candidate ? [result.candidate.path] : [])];
  if ((result.status === "completed" || result.status === "stale") && result.candidate) return { status: "done", text: t("environmentCopilot.done.regenerated", { id: result.candidate.id }), changedPaths };
  return { status: "failed", text: t("environmentCopilot.done.regenerateFailed", { error: result.error ?? result.problems.join(" ") }), changedPaths };
}

// ─── «Ask the readers» ───────────────────────────────────────────────────────

/** The readers a request asks: the ones it names that are enabled readers of the book, else the first enabled ones (the engine's own choice). */
async function chosenReaders(input: { entry: VersionExecution["entry"]; branch: string; language: string }, wanted: readonly string[] | undefined): Promise<{ asked: Array<{ slug: string; name: string }>; dropped: string[] }> {
  const room = await loadEditorialRoom(input.entry, input.branch, input.language);
  const enabled = offeredReaders(room.readers).map((reader) => ({ slug: reader.slug, name: reader.name || reader.slug }));
  if (!wanted?.length) return { asked: enabled.slice(0, VERSION_READERS_DEFAULT), dropped: [] };
  return { asked: enabled.filter((reader) => wanted.includes(reader.slug)).slice(0, VERSION_READERS_MAX), dropped: wanted.filter((slug) => !enabled.some((reader) => reader.slug === slug)) };
}

export const askReaders: EnvironmentTool = {
  id: "ask-readers",
  description: "Proposes to have simulated readers of the book (named by slug, or the first enabled ones) read the current version and a proposal (synopsis, prose or script) blind and judge each by the criteria of its level; the judgements are kept with the comparison and nothing of the book changes. The author confirms it (one AI call per reader)",
  args: '{"kind":"synopsis"|"prose"|"script","proposal":"id","readers"?:["slug"],"chapter"?:3}',
  schema: readersSchema as unknown as z.ZodType<never>,
  async run(raw, env) {
    const args = raw as z.infer<typeof readersSchema>;
    const gate = toolGate("ask-readers", env);
    if (gate) return toolRefused("ask-readers", gate);
    const t = translator(env);
    try {
      const book = await openEnvironmentBook(env.book, env.branch);
      const found = await findProposal(book, env.book, env.branch, args);
      if (!found) return toolRefused("ask-readers", t("environmentCopilot.compare.none"));
      const readers = await chosenReaders({ entry: env.book, branch: env.branch, language: book.snapshot.book.language || "en" }, args.readers);
      if (!readers.asked.length) return toolRefused("ask-readers", t("environmentCopilot.readers.none"));
      const preview: EnvironmentActionPreview = {
        title: t("environmentCopilot.readers.title", { id: found.id }),
        lines: [t("environmentCopilot.readers.who", { names: readers.asked.map((reader) => reader.name).join(", ") }), ...proposalLines(t, found)],
        instructions: unitInstructions(book, found),
        warnings: [
          t("environmentCopilot.readers.calls", { count: readers.asked.length }),
          t("environmentCopilot.readers.nothing"),
          ...(readers.dropped.length ? [t("environmentCopilot.readers.dropped", { names: readers.dropped.join(", ") })] : []),
        ],
        confirm: t("environmentCopilot.readers.confirm"),
      };
      return propose({ env, book, tool: "ask-readers", args: { ...args, proposal: found.id, readers: readers.asked.map((reader) => reader.slug) }, preview, paths: found.paths });
    } catch (error) {
      return readFailure("ask-readers", env, error);
    }
  },
};

function readersText(t: Translate, record: Awaited<ReturnType<typeof runVersionReaders>>): string {
  const judged = record.judgements.filter((judgement) => !judgement.error);
  const errors = record.judgements.map((judgement) => judgement.error).filter((error): error is string => Boolean(error));
  if (!judged.length) return t("environmentCopilot.done.readersFailed", { errors: errors.join(" ") || "—" });
  const { preferred, overall, bestValid } = record.summary;
  const score = (value: number | null) => (value === null ? "—" : String(value));
  return [
    t("environmentCopilot.done.readers", { count: judged.length, current: preferred.a, proposal: preferred.b, tie: preferred.tie }),
    t("environmentCopilot.done.readersScores", { current: score(overall.a), proposal: score(overall.b) }),
    t(`environmentCopilot.done.readersBest.${bestValid === "a" ? "current" : bestValid === "b" ? "proposal" : "none"}`),
    ...judged.map((judgement) => `- ${judgement.name}: ${judgement.reasons}`),
    ...(errors.length ? [t("environmentCopilot.done.readersPartial", { errors: errors.join(" ") })] : []),
  ].join("\n");
}

export async function executeReaders(raw: unknown, input: VersionExecution): Promise<VersionExecutionResult> {
  const args = readersSchema.parse(raw);
  if (!args.proposal) return { status: "refused", text: input.t("environmentCopilot.refusal.invalid"), changedPaths: [] };
  const found = await findProposal(input.book, input.entry, input.branch, args);
  if (!found) return { status: "refused", text: input.t("environmentCopilot.compare.none"), changedPaths: [] };
  const record = await runVersionReaders(hostOf(input), { unit: found.unit, a: { kind: "current" }, b: { kind: "candidate", id: found.id }, ...(args.readers?.length ? { readers: args.readers } : {}), by: "copilot" });
  return { status: record.status === "failed" ? "failed" : "done", text: readersText(input.t, record), changedPaths: [versionComparisonPath(record.id)] };
}
