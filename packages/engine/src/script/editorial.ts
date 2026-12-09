import { scriptForReaders } from "narrarium/script";
import type { AiJsonSchema } from "../ai/types.js";
import { AiReplyRejectedError } from "../ai/types.js";
import type { OutlineChapterEntry, ParsedOutline } from "../book/outline.js";
import { paragraphSlug } from "../book/paths.js";
import type { BookSnapshot } from "../book/snapshot.js";
import type { BookFileChange, BookStore } from "../book/store.js";
import { parseMarkdown } from "../markdown/frontmatter.js";
import { clipText, isItalian, truncate } from "../util/text.js";
import { registerPayloadHooks } from "../editorial/hooks.js";
import { designUnitRef } from "../editorial/consolidation/units.js";
import type { EditorialIdea, EditorialReaderJudgement, EditorialRunConfig, EditorialRunState } from "../editorial/types.js";
import { loadScriptCandidate, promoteScriptCandidate, keepCurrentScriptChanges, writeScriptCandidate, type ScriptCandidateSource } from "./candidates.js";
import { loadScriptingChapter, type ScriptingChapter } from "./chapter.js";
import { isScriptLedgerValidationError } from "./mutation.js";
import { SCRIPT_SCENE_VOTES_PROPERTY, scriptPayloadHooks } from "./votes.js";
import { readScriptScenes, scriptCheckLines, scriptVersionSchema, SCRIPT_GHOSTWRITER_RULES, scriptSyntaxReference, type ScriptReplyScene } from "./prompts.js";

/**
 * The Scripting presets of the one editorial engine (B13–B16): what a run of `scene-scripting` or `chapter-scripting` makes (a version of Scripts, one per
 * scene, read with the lossless parser), how its agents are told what a Script is (the Brainstormer, the Provocateurs and the Guardians discuss the scenes
 * BEFORE the Ghostwriter materializes them; the readers read the direction, not prose, with a rubric of their own; the deterministic checks of the syntax
 * are findings of the round, anchored to their blocks), and what its end does (a proposal of Scripts, never a Script overwritten unless the policy and the
 * author allow it). The shared files of the engine call these functions; nothing here is a second orchestration.
 */

/** A version of the Scripts of a chapter (or of one scene of it): each scene by its key (its slot; `new-N` for a scene the version adds). */
export interface ScriptPayload {
  kind: "script";
  /** A version of the whole chapter (it may add scenes), or of one scene. */
  scope: "chapter" | "scene";
  chapter: { number: number; slug: string; title: string; uid?: string };
  scenes: Array<{ key: string; number: number; title: string; body: string; sceneUid?: string }>;
}

/** The criteria of the readers of a Script (B14): what a direction can make a reader feel, never the polish of prose it does not have yet. */
export const SCRIPT_READING_CRITERIA = ["events", "staging", "coherence", "rhythm", "clarity", "tension", "dialogue_intent", "credibility", "emotional_progression"] as const;
export type ScriptReadingCriterion = (typeof SCRIPT_READING_CRITERIA)[number];

const CRITERION_WORDS: Record<ScriptReadingCriterion, string> = {
  events: "the interest and the development of the events",
  staging: "the staging: who does what, where, how it is seen",
  coherence: "the coherence of the events and of the motivations",
  rhythm: "the designed rhythm",
  clarity: "the clarity of what happens",
  tension: "the tension",
  dialogue_intent: "the dialogues as intentions (what each wants, what passes)",
  credibility: "the credibility",
  emotional_progression: "the emotional progression",
};

/** What a simulated reader of a Script is told (B14). */
export const SCRIPT_READER_RULES = [
  "You are reading a SCRIPT, not a finished text: the planned direction of the scenes (their events in order, the staging, the dialogues as intentions). The prose will be written from it later.",
  `Judge what the direction promises: ${SCRIPT_READING_CRITERIA.map((criterion) => CRITERION_WORDS[criterion]).join("; ")} — each from 1 to 10, with a short reason.`,
  "Never penalise the missing polish of prose (style, sentences, descriptions): the Script has none yet, on purpose. You are reading on your own: you have not seen what anyone else thinks.",
  "Also vote EVERY scene on its own in `scenes`, each by the key in its heading (SCENE n [key]), from 1 to 10: where a scene is under 8 say in a short sentence what is weak in it and what you wish for it. Never skip a scene and never invent a key.",
].join("\n");

/** The tool a reader of a Script answers with. */
export const EDITORIAL_SCRIPT_READING_TOOL: AiJsonSchema = {
  name: "editorial_script_reading",
  description: "Your reading of the Script as the reader you are: what the planned scenes made you feel, where you were lost, whether you want to go on, and each criterion of the Script from 1 to 10.",
  parameters: {
    type: "object",
    properties: {
      score: { type: "number", minimum: 1, maximum: 10, description: "How much the planned scenes promise, 1-10 (never lowered for the missing polish of prose)." },
      reaction: { type: "string", description: "Your reaction in a few sentences." },
      criteria: {
        type: "array",
        description: "Each criterion of the Script, 1-10, with why.",
        items: { type: "object", properties: { criterion: { type: "string", enum: [...SCRIPT_READING_CRITERIA] }, score: { type: "number", minimum: 1, maximum: 10 }, why: { type: "string" } }, required: ["criterion", "score"] },
      },
      confusion: { type: "array", items: { type: "string" }, description: "Where you were lost." },
      continue: { type: "boolean", description: "Would you want to read the scenes written?" },
      scenes: SCRIPT_SCENE_VOTES_PROPERTY,
    },
    required: ["score", "reaction", "criteria"],
  },
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function scoreOf(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 1 && value <= 10 ? Math.round(value * 10) / 10 : null;
}

/** A reader's reading of a Script, read strictly: the reaction and every criterion are required (a criterion it could not judge is said, never invented). */
export function readScriptReadingReply(value: unknown, reader: { slug: string; name: string }): EditorialReaderJudgement {
  const reply = record(value);
  const reaction = typeof reply.reaction === "string" ? clipText(reply.reaction.replace(/\s+/g, " ").trim(), 2500) : "";
  if (!reaction) throw new AiReplyRejectedError("The reading was rejected: the reaction is missing.");
  const criteria = (Array.isArray(reply.criteria) ? reply.criteria.map(record) : []).flatMap((entry) => {
    const criterion = SCRIPT_READING_CRITERIA.find((name) => name === entry.criterion);
    return criterion ? [{ criterion, score: scoreOf(entry.score), ...(typeof entry.why === "string" && entry.why.trim() ? { note: clipText(entry.why.trim(), 400) } : {}) }] : [];
  });
  const missing = SCRIPT_READING_CRITERIA.filter((criterion) => !criteria.some((entry) => entry.criterion === criterion));
  if (missing.length) throw new AiReplyRejectedError(`The reading was rejected: give every criterion of the Script (missing: ${missing.join(", ")}).`);
  const notes = [
    ...(Array.isArray(reply.confusion) ? reply.confusion.filter((entry): entry is string => typeof entry === "string" && Boolean(entry.trim())).slice(0, 8).map((entry) => `confusion: ${clipText(entry.trim(), 300)}`) : []),
    ...(typeof reply.continue === "boolean" ? [`would go on: ${reply.continue ? "yes" : "no"}`] : []),
  ];
  return { reader: reader.slug, name: reader.name, kind: "reading", score: scoreOf(reply.score), reaction, notes, criteria };
}

/** The criteria of a reading as one line for the Director (`events 8, staging 7…`). */
export function scriptCriteriaLine(judgement: Pick<EditorialReaderJudgement, "criteria">): string {
  return (judgement.criteria ?? []).map((entry) => `${entry.criterion.replace(/_/g, " ")} ${entry.score ?? "?"}`).join(", ");
}

registerPayloadHooks("script", scriptPayloadHooks);

// ─── The version ──────────────────────────────────────────────────────────────

/** The JSON schema of a version of Scripts, as the materializer returns it. */
export function scriptPayloadSchema(): Record<string, unknown> {
  return scriptVersionSchema();
}

/**
 * The version of Scripts a materializer returned, read strictly against the version it started from: every scene of it given (unchanged, or rewritten
 * whole as a valid Script that keeps its locked blocks); a chapter run may add scenes (`new-N`), a scene run may not. Throws `AiReplyRejectedError` with the
 * reasons.
 */
export function readScriptPayload(version: unknown, previous: ScriptPayload | undefined): ScriptPayload {
  if (!previous) throw new AiReplyRejectedError("The version was rejected: the run has no chapter to write the Scripts of.");
  const before: ScriptReplyScene[] = previous.scenes.map((scene) => ({ key: scene.key, number: scene.number, title: scene.title, body: scene.body, ...(scene.sceneUid ? { sceneUid: scene.sceneUid } : {}) }));
  const scenes = readScriptScenes(version, { previous: before, required: before.map((scene) => scene.key), allowNew: previous.scope === "chapter" });
  return { kind: "script", scope: previous.scope, chapter: previous.chapter, scenes: scenes.map((scene) => ({ key: scene.key, number: scene.number, title: scene.title, body: scene.body, ...(scene.sceneUid ? { sceneUid: scene.sceneUid } : {}) })) };
}

/** A version of Scripts as the agents read it: every scene with its key; a reader reads only what a reader may (`scriptForReaders`: no truth, no guard, no note). */
export function renderScriptPayload(payload: ScriptPayload, options: { forReaders?: boolean } = {}): string {
  return payload.scenes.map((scene) => (options.forReaders ? `=== SCENE ${scene.number} [${scene.key}]: ${scene.title}\n\n${scriptForReaders(scene.body)}` : `=== SCENE ${scene.number} [${scene.key}]: ${scene.title}\n${scene.body.trim() || "(no Script yet)"}`)).join("\n\n");
}

/** The deterministic checks of a version (its syntax and what it says), as findings of the round anchored to their scene, line and block: no AI call. */
export function scriptCheckFindings(payload: ScriptPayload, stepKey: string): EditorialIdea[] {
  return scriptCheckLines(payload.scenes).slice(0, 40).map((check, index) => ({
    id: `${stepKey}#check${index + 1}`,
    by: { role: "auditor", participant: "auditor:script-checks", name: "Script checks" },
    title: `${check.key}: ${truncate(check.message, 80)}`,
    idea: check.message,
    why: "A deterministic check of the Script's syntax and of what it says.",
    impact: "",
    refs: [],
    kind: "finding",
    severity: check.severity === "error" ? "major" : "minor",
    evidence: `scene ${check.key}, line ${check.line}${check.block ? `, block ${check.block}` : ""}`,
    fingerprint: `script-check:${check.key}:${check.line}:${check.message}`,
  }));
}

// ─── The material of a run ────────────────────────────────────────────────────

/** The scene a scene-scripting run is about: its key (`scene:<chapter>#<slot>`) or its uid (`scene:sc-…`). */
function sceneOfScope(config: EditorialRunConfig): { slot?: string; uid?: string } {
  const key = /scene:[^/]*#([^/]+)$/.exec(config.scope.ref)?.[1];
  if (key) return { slot: key };
  const uid = /scene:(sc-[0-9a-z]+)$/.exec(config.scope.ref)?.[1];
  return uid ? { uid } : {};
}

/** The chapter of a Scripting run, as Scripting reads it. */
export async function scriptingChapterOfRun(store: BookStore, config: EditorialRunConfig, preloaded: { snapshot: BookSnapshot; outline: ParsedOutline }, number: number | undefined): Promise<ScriptingChapter | null> {
  if (number === undefined) return null;
  return loadScriptingChapter(store, { number }, preloaded);
}

/**
 * The version a Scripting run starts from: the Scripts of the chapter's scenes (a scene without one has an empty Script, to be written), or the one scene's.
 * A chapter with no scene yet gives a version with no scene: the run proposes them. `undefined` for a chapter the book does not have, or a scene it does not.
 */
export async function scriptBaseOf(store: BookStore, config: EditorialRunConfig, preloaded: { snapshot: BookSnapshot; outline: ParsedOutline }, number: number | undefined): Promise<ScriptPayload | undefined> {
  const chapter = await scriptingChapterOfRun(store, config, preloaded, number);
  if (!chapter) return undefined;
  const sceneScope = config.scope.kind === "scene" || config.scope.kind === "paragraph";
  const only = sceneScope ? sceneOfScope(config) : {};
  const scenes = chapter.scenes.filter((scene) => !sceneScope || scene.slot === only.slot || (only.uid && scene.sceneUid === only.uid));
  if (sceneScope && !scenes.length) return undefined;
  return {
    kind: "script",
    scope: sceneScope ? "scene" : "chapter",
    chapter: { number: chapter.number, slug: chapter.slug, title: chapter.title, ...(chapter.uid ? { uid: chapter.uid } : {}) },
    scenes: scenes.map((scene) => ({ key: scene.slot, number: scene.number, title: scene.title, body: scene.script?.body.trim() ? `${scene.script.body.trim()}\n` : "", ...(scene.sceneUid ? { sceneUid: scene.sceneUid } : {}) })),
  };
}

function designText(entry: OutlineChapterEntry): string {
  const design = entry.frontmatter.design && typeof entry.frontmatter.design === "object" && !Array.isArray(entry.frontmatter.design) ? (entry.frontmatter.design as Record<string, unknown>) : {};
  return Object.entries(design).map(([key, value]) => `${key}: ${Array.isArray(value) ? value.map((item) => (typeof item === "string" ? item : JSON.stringify(item))).join("; ") : typeof value === "string" ? value : JSON.stringify(value)}`).join("\n");
}

/**
 * What a Scripting run works from, besides the version (B12): the Synopsis entry of the chapter whole (its design, its contract, its plan of scenes), the
 * scenes of the chapter and which have a Script, and the Script syntax (stable, cacheable).
 */
export async function scriptScopeText(store: BookStore, config: EditorialRunConfig, preloaded: { snapshot: BookSnapshot; outline: ParsedOutline }, number: number | undefined): Promise<string> {
  const chapter = await scriptingChapterOfRun(store, config, preloaded, number);
  if (!chapter) return "";
  const entry = chapter.entry;
  const only = config.scope.kind === "scene" || config.scope.kind === "paragraph" ? sceneOfScope(config) : {};
  const lines = [
    entry ? `THE ENTRY OF THIS CHAPTER IN THE SYNOPSIS (its plan: the Scripts realise it):\nChapter ${entry.number}: ${entry.title}\n${entry.body}${designText(entry) ? `\n${designText(entry)}` : ""}` : `Chapter ${chapter.number}: ${chapter.title} (no entry in the Synopsis).`,
    chapter.scenes.length
      ? `THE SCENES OF THE CHAPTER:\n${chapter.scenes.map((scene) => `- [${scene.slot}] scene ${scene.number}: ${scene.title}${scene.script ? " (has a Script)" : scene.planned?.goal ? ` (planned: ${scene.planned.goal})` : " (no Script yet)"}${only.slot === scene.slot || (only.uid && only.uid === scene.sceneUid) ? " ← THE SCENE OF THIS RUN" : ""}`).join("\n")}`
      : "THE CHAPTER HAS NO SCENES YET: the version proposes them (keys new-1, new-2…).",
    scriptSyntaxReference(),
  ];
  return lines.join("\n\n");
}

/** The files a Scripting run depends on: the chapter's entry and its Scripts (a change of one makes the run's proposals stale). */
export async function scriptDependencyPaths(store: BookStore, config: EditorialRunConfig, preloaded: { snapshot: BookSnapshot; outline: ParsedOutline }, number: number | undefined): Promise<string[]> {
  const chapter = await scriptingChapterOfRun(store, config, preloaded, number);
  if (!chapter) return [];
  return [...(chapter.entry ? [chapter.entry.path] : []), ...chapter.scenes.filter((scene) => scene.script).map((scene) => scene.scriptPath)];
}

/** What the Ghostwriter is told when it materializes a Scripting version: the Script rules (the syntax is in the stable material of the run). */
export const SCRIPT_MATERIALIZER_RULES = SCRIPT_GHOSTWRITER_RULES;

/** What the agents that discuss the scenes before they are written (the Brainstormer, the Provocateurs, the Guardians) are told in a Scripting run. */
export const SCRIPT_DISCUSSION_RULES = "This is the Scripting of the scenes: the discussion comes BEFORE the Ghostwriter writes the Scripts of this round. Propose how to develop the scenes in detail — events, turns, reactions, dialogues as intentions, connections with the network — never prose. The Ghostwriter will weigh what you propose, and the Director decides.";

// ─── The end of a run ─────────────────────────────────────────────────────────

export interface ScriptRunFinalization {
  changes: BookFileChange[];
  /** What remains open for the author, in her language. */
  open: string[];
  /** The proposal written (its candidate id). */
  candidate?: string;
  /** The run's version was used (the policy allowed it). */
  applied: boolean;
}

/**
 * The end of a Scripting run (its proposed version): a proposal of Scripts (`editorial/candidates/script/<id>/`, never over a Script) and, under the
 * policy of the run, its use — `delegate`: the Director compares the Scripts and the proposal (a real call, `askChoice`) and its choice is used only when
 * valid; `replace`: the proposal is used as the author's own work. A consolidated Script is never replaced by a run (it needs the author's confirmation), nor
 * is a proposal that brings new errors into the Scripts: it stays a proposal, and the run says why.
 */
export async function finalizeScriptRun(ports: { store: BookStore; now: () => Date; language: string }, input: { state: EditorialRunState; payload: ScriptPayload; askChoice: (current: string, draft: string) => Promise<{ choice: "current" | "draft" | "needs_author"; applicable: boolean; rationale: string } | null> }): Promise<ScriptRunFinalization> {
  const { state, payload } = input;
  const italian = isItalian(ports.language);
  const open: string[] = [];
  const say = (en: string, it: string) => open.push(italian ? it : en);
  const read = async (path: string) => {
    const file = await ports.store.read(path);
    return file ? { content: file.content, hash: file.hash } : null;
  };
  const round = Math.max(0, ...state.candidates.filter((candidate) => candidate.id === state.proposed).map((candidate) => candidate.round));
  const entryPath = `outline/chapters/${String(payload.chapter.number).padStart(3, "0")}.md`;
  const entryFile = await read(entryPath);
  const entryDependency = state.config.dependencies.find((dependency) => dependency.path === entryPath);
  const sources: ScriptCandidateSource[] = [{ kind: "run", id: state.config.runId }];
  if (entryFile) {
    const document = parseMarkdown(entryFile.content);
    const uid = typeof document.frontmatter.uid === "string" ? document.frontmatter.uid.trim() : "";
    sources.push({ kind: "synopsis", path: entryPath, hash: entryDependency?.hash ?? entryFile.hash, ref: uid ? designUnitRef({ number: payload.chapter.number, frontmatter: document.frontmatter }) : `chapter:${payload.chapter.number}` });
  }
  const written = await writeScriptCandidate({
    read,
    chapter: { slug: payload.chapter.slug, ...(payload.chapter.uid ? { uid: payload.chapter.uid } : {}), number: payload.chapter.number, title: payload.chapter.title },
    scenes: payload.scenes.map((scene) => ({ slug: /^new-\d+$/.test(scene.key) ? paragraphSlug(scene.number, scene.title) : scene.key, number: scene.number, title: scene.title, body: scene.body, ...(scene.sceneUid ? { sceneUid: scene.sceneUid } : {}) })),
    origin: "editorial",
    run: state.config.runId,
    ...(round ? { round } : {}),
    ...(state.config.objective ? { prompt: state.config.objective } : {}),
    sources,
    note: italian ? `La versione proposta dal giro ${state.config.runId}.` : `The version the run ${state.config.runId} proposes.`,
    now: ports.now(),
  });
  const changes: BookFileChange[] = [...written.changes];
  if (state.config.apply !== "delegate" && state.config.apply !== "replace") return { changes, open, candidate: written.id, applied: false };
  // The use reads the book as the proposal's commit will leave it.
  const pending = new Map(written.changes.map((change) => [change.path, change.content]));
  const overlay: BookStore = {
    list: () => ports.store.list(),
    read: async (path) => {
      if (pending.has(path)) {
        const content = pending.get(path);
        return content === null || content === undefined ? null : { path, content, hash: "pending" };
      }
      return ports.store.read(path);
    },
    readMany: async (paths) => (await Promise.all(paths.map((path) => overlay.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file)),
    commit: (changes, message) => ports.store.commit(changes, message),
  };
  if (state.config.apply === "delegate") {
    const current = renderScriptPayload({ ...payload, scenes: (await Promise.all(payload.scenes.map(async (scene) => {
      const file = /^new-\d+$/.test(scene.key) ? null : await read(`scripts/${payload.chapter.slug}/${scene.key}.md`);
      return { ...scene, body: file ? (parseMarkdown(file.content).body || "") : "" };
    }))) });
    const choice = await input.askChoice(current, renderScriptPayload(payload));
    if (!choice || choice.choice !== "draft" || !choice.applicable) {
      say(choice ? (choice.choice === "current" ? `The Director kept the current Scripts: ${choice.rationale}` : `The Director asks you to choose: ${choice.rationale}`) : "The Director's choice could not be read: nothing was applied.", choice ? (choice.choice === "current" ? `Il Direttore ha tenuto gli Script attuali: ${choice.rationale}` : `Il Direttore chiede a te di scegliere: ${choice.rationale}`) : "La scelta del Direttore non si legge: non è stato applicato nulla.");
      if (choice?.choice === "current") {
        // The Director's choice is kept with the proposal (written in the same commit: its manifest says it was kept current).
        const loaded = await loadScriptCandidate(async (path) => overlay.read(path), written.id);
        if (loaded) {
          const kept = keepCurrentScriptChanges(loaded.candidate, "director", ports.now(), choice.rationale)[0];
          const index = changes.findIndex((change) => change.path === kept.path);
          if (index >= 0) changes[index] = { ...changes[index], content: kept.content };
        }
      }
      return { changes, open, candidate: written.id, applied: false };
    }
  }
  try {
    const promotion = await promoteScriptCandidate({ store: overlay, candidateId: written.id, now: ports.now(), by: state.config.apply === "replace" ? "author" : "director", rationale: state.config.objective || undefined });
    const merged = new Map(changes.map((change) => [change.path, change]));
    for (const change of promotion.changes) {
      const fromProposal = merged.get(change.path);
      merged.set(change.path, { ...change, expectedHash: fromProposal ? fromProposal.expectedHash : change.expectedHash === "pending" ? undefined : change.expectedHash });
    }
    return { changes: [...merged.values()], open, candidate: written.id, applied: true };
  } catch (error) {
    const reason = isScriptLedgerValidationError(error) ? error.checks.map((check) => check.message).join("; ") : error instanceof Error ? error.message : String(error);
    say(`Not applied: ${reason}`, `Non applicato: ${reason}`);
    return { changes, open, candidate: written.id, applied: false };
  }
}

