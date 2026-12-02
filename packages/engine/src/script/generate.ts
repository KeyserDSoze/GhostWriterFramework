import type { AiRequest, AiResponse } from "../ai/types.js";
import { AiReplyRejectedError, SCRIPT_CAPABILITY } from "../ai/types.js";
import { decisionsBlock, readBibleDecisions, BIBLE_DECISIONS_FILE } from "../book/bible.js";
import { canonManifest, secretRules } from "../book/context.js";
import { BIBLE_THEMES_FILE, BIBLE_WORLD_FILE } from "../book/design.js";
import type { OutlineChapterEntry, ParsedOutline } from "../book/outline.js";
import { OUTLINE_BOOK_FILE, paragraphSlug } from "../book/paths.js";
import { loadBookSnapshot, type BookSnapshot } from "../book/snapshot.js";
import { readText, type BookStore } from "../book/store.js";
import { parseMarkdown } from "../markdown/frontmatter.js";
import { ghostwriterPrompt } from "../profiles/ghostwriter.js";
import { currentRequest, untrustedData } from "../prompt/trust.js";
import { isAbortError, throwIfAborted } from "../util/abort.js";
import { languageName, truncate } from "../util/text.js";
import { BIBLE_VISION_FILE, composeAuthorVision, visionBlock } from "../vision/constitution.js";
import { loadOutline } from "../editorial/material.js";
import { graphContextProvider } from "../editorial/providers.js";
import { consolidationRecord, loadConsolidationLedger } from "../editorial/consolidation/ledger.js";
import { designUnitRef } from "../editorial/consolidation/units.js";
import { INSTRUCTIONS_FILE, instructionsBlock, instructionsFor, requireInstructions } from "../editorial/instructions/index.js";
import type { EditorialRunState } from "../editorial/types.js";
import { resolveGhostwriter } from "../writing/ghostwriter.js";
import { loadScriptCandidate, supersedeScriptCandidateChanges, writeScriptCandidate, type ScriptCandidateSource } from "./candidates.js";
import { loadScriptingChapter, type ScriptingChapter, type ScriptingScene } from "./chapter.js";
import { readScriptScenes, SCRIPT_GHOSTWRITER_RULES, SCRIPT_SCENES_TOOL, scriptSyntaxReference, type ScriptReplyScene } from "./prompts.js";

/**
 * «Generate scene scripts» (B11, B12): a request to the Ghostwriter, without a loop, for the Scripts of one scene, of one chapter, of a selection of chapters
 * or of every consolidated chapter — one call per chapter (the router's `script` task), each reply committed as it arrives (D13). The Ghostwriter receives
 * the Script syntax and the global context the chapter needs (the Constitution, the locked decisions, the author's instructions for Scripting, the canon,
 * the secrets with their thresholds, the Synopsis around the chapter and its entry whole with its obligations, the network's obligations, the story so far,
 * the Scripts the chapter has); its reply is read with the lossless parser (an invalid one is asked again with the reasons; never saved broken) and becomes a
 * PROPOSAL (`editorial/candidates/script/<id>/`, compared and chosen in the Scripting area): no Script is overwritten and no prose is written.
 */

export interface GenerateSceneScriptsRequest {
  /** The chapters, by number: each gets a proposal of its own. */
  chapters: readonly number[];
  /** Only these scenes (their slots or uids), for one chapter. */
  scenes?: readonly string[];
  /** `missing` (default): the scenes without a Script; `all`: every scene (the Scripts that exist are rewritten in the proposal, never in the book). */
  mode?: "missing" | "all";
  /** What the author asks (a direction, a constraint): it reaches the Ghostwriter as the author's request. */
  prompt?: string;
  /** The Ghostwriter asked; absent: the one the chapter (then the book) selects. */
  ghostwriter?: string;
  /** A proposal this one replaces (a regeneration with a prompt): marked superseded in the commit of the new one. */
  replaces?: string;
}

export interface GenerateSceneScriptsPorts {
  store: BookStore;
  ai: (request: Omit<AiRequest, "signal">) => Promise<AiResponse>;
  now: () => Date;
  language?: string;
  signal?: AbortSignal;
  /** The saga the book belongs to, as a prompt block (absent or empty: none). */
  saga?: () => Promise<string>;
  /** Told as each chapter starts and ends. */
  onChapter?: (event: { number: number; index: number; total: number; status: "writing" | "proposed" | "failed" | "skipped" }) => void;
}

export interface GeneratedChapterScripts {
  number: number;
  status: "proposed" | "failed" | "skipped";
  candidateId?: string;
  /** The scenes of the proposal. */
  scenes?: string[];
  /** Why it failed or was skipped, in words. */
  reason?: string;
}

export interface GenerateSceneScriptsResult {
  chapters: GeneratedChapterScripts[];
  calls: number;
  usage: { inputTokens: number; outputTokens: number; cost: number | null; currency?: string };
}

/** Replies of a chapter asked at most (the first, and one repair with the reasons). */
const ATTEMPTS = 2;
const STORY_MAX = 12_000;
const SYNOPSIS_MAX = 20_000;

function fieldText(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => (typeof item === "string" ? item : JSON.stringify(item))).join("; ");
  return typeof value === "string" ? value : JSON.stringify(value);
}

function entryBlock(entry: OutlineChapterEntry): string {
  // The design as the entry writes it (every key: the contract, the scene plan, the author's own), not only the fields the outline reads.
  const raw = entry.frontmatter.design && typeof entry.frontmatter.design === "object" && !Array.isArray(entry.frontmatter.design) ? (entry.frontmatter.design as Record<string, unknown>) : entry.design ? (entry.design as unknown as Record<string, unknown>) : {};
  const design = Object.entries(raw).map(([key, value]) => `${key}: ${fieldText(value)}`).join("\n");
  return `Chapter ${entry.number}: ${entry.title}\n${entry.body}${design ? `\n${design}` : ""}`;
}

function synopsisText(outline: ParsedOutline, number: number): string {
  const lines: string[] = [];
  if (outline.book?.body.trim()) lines.push(`THE BOOK (description): ${outline.book.body.trim()}`);
  for (const entry of outline.chapters) {
    if (entry.number === number) continue;
    lines.push(Math.abs(entry.number - number) <= 1 ? entryBlock(entry) : `Chapter ${entry.number}: ${entry.title} — ${entry.body.split("\n")[0]}`);
  }
  return truncate(lines.join("\n\n"), SYNOPSIS_MAX);
}

async function storySoFar(store: BookStore, snapshot: BookSnapshot, number: number): Promise<string> {
  const chapters = snapshot.chapters.filter((chapter) => chapter.number < number);
  if (!chapters.length) return "";
  const files = await Promise.all(chapters.map((chapter) => store.read(`resumes/chapters/${chapter.slug}.md`)));
  return truncate(chapters.map((chapter, index) => `Chapter ${chapter.number}: ${chapter.title}\n${(files[index] ? parseMarkdown(files[index]!.content).body.trim() : "") || chapter.summary || ""}`.trim()).join("\n\n"), STORY_MAX);
}

/** The references of the canon a Script uses (`character:<slug>`, `secret:<slug>`…), with their names. */
const CANON_REFS_MAX = 200;

function canonRefs(snapshot: BookSnapshot): string {
  const lines = snapshot.canon.slice(0, CANON_REFS_MAX).map((entry) => `- ${entry.kind}:${entry.slug} — ${entry.name}`);
  return lines.length ? `THE REFERENCES OF THE CANON (use exactly these in the Scripts):\n${lines.join("\n")}` : "";
}

/** The scenes a request asks of a chapter. */
function askedScenes(chapter: ScriptingChapter, request: GenerateSceneScriptsRequest): ScriptingScene[] {
  if (request.scenes?.length) return chapter.scenes.filter((scene) => request.scenes!.includes(scene.slot) || (scene.sceneUid && request.scenes!.includes(scene.sceneUid)));
  return request.mode === "all" ? chapter.scenes : chapter.scenes.filter((scene) => !scene.script);
}

/** The network's obligations for the chapter (the agents of the plan know the secrets). */
async function networkText(store: BookStore, snapshot: BookSnapshot, outline: ParsedOutline, number: number): Promise<string> {
  try {
    // The provider reads the chapter of the scope from the state it is given: a run's, here the chapter's.
    const scope = { config: { scope: { kind: "chapter", ref: `chapter:${number}`, chapter: number, label: `Chapter ${number}` } } } as unknown as EditorialRunState;
    return await graphContextProvider(store)({ state: scope, snapshot, outline, role: "ghostwriter" });
  } catch {
    return "";
  }
}

/** The request of one chapter: what the Ghostwriter receives, and what its reply must give. */
async function chapterRequest(store: BookStore, input: { snapshot: BookSnapshot; outline: ParsedOutline; chapter: ScriptingChapter; asked: ScriptingScene[]; request: GenerateSceneScriptsRequest; language: string; saga: string; consolidated: boolean }) {
  const { snapshot, outline, chapter, asked, request, language } = input;
  const [visionFile, themes, world, decisionsFile, outlineBook, instructionsFile] = await Promise.all([
    readText(store, BIBLE_VISION_FILE),
    readText(store, BIBLE_THEMES_FILE),
    readText(store, BIBLE_WORLD_FILE),
    readText(store, BIBLE_DECISIONS_FILE),
    readText(store, OUTLINE_BOOK_FILE),
    readText(store, INSTRUCTIONS_FILE),
  ]);
  const vision = composeAuthorVision({ vision: visionFile, themes, world, decisions: decisionsFile, outlineBook });
  const instructions = instructionsBlock(instructionsFor(requireInstructions(instructionsFile, language), {
    level: "scripting",
    chapter: { ...(chapter.uid ? { uid: chapter.uid } : {}), number: chapter.number, slug: chapter.slug },
    scenes: chapter.scenes.map((scene) => ({ ...(scene.sceneUid ? { uid: scene.sceneUid } : {}), key: `${chapter.slug}#${scene.slot}` })),
  }));
  const ghostwriter = await resolveGhostwriter(store, { chapter: chapter.slug, ...(request.ghostwriter ? { request: request.ghostwriter } : {}) }, { available: snapshot.ghostwriterSlugs });
  const system = [
    ghostwriter.profile ? ghostwriterPrompt(ghostwriter.profile) : "You are the Ghostwriter of this book.",
    SCRIPT_GHOSTWRITER_RULES,
    "Never contradict a locked decision, the author's Constitution or the author's instructions. Where the author said nothing, propose, and list your proposals as assumptions.",
    `Write everything in ${languageName(language)}, the language of the book.`,
  ].join("\n\n");
  const stable = [
    `THE BOOK: «${snapshot.book.title}».`,
    visionBlock(vision, { language }),
    decisionsBlock(readBibleDecisions(decisionsFile).value, undefined, { skipMirrored: true }),
    instructions,
    input.saga,
    `THE CANON:\n${canonManifest(snapshot, { includeSecrets: true })}`,
    canonRefs(snapshot),
    await secretRules(store, snapshot, chapter.number),
    `THE SYNOPSIS AROUND THE CHAPTER:\n${synopsisText(outline, chapter.number)}`,
    scriptSyntaxReference(),
  ].filter((section) => section && section.trim());
  const story = await storySoFar(store, snapshot, chapter.number);
  const network = await networkText(store, snapshot, outline, chapter.number);
  const current = chapter.scenes.filter((scene) => scene.script);
  const sceneLine = (scene: ScriptingScene) => `- [${scene.slot}] scene ${scene.number}: ${scene.title}${scene.script ? " (it has a Script: start from it, keep its locked blocks)" : scene.planned?.goal ? ` (planned: ${scene.planned.goal})` : ""}`;
  const changing = [
    chapter.entry ? `THE ENTRY OF THIS CHAPTER IN THE SYNOPSIS (${input.consolidated ? "consolidated by the author: it binds" : "not consolidated yet: follow it, it may still change"}):\n${entryBlock(chapter.entry)}` : `THIS CHAPTER HAS NO ENTRY IN THE SYNOPSIS: Chapter ${chapter.number}: ${chapter.title}.`,
    network,
    story ? `THE STORY BEFORE THIS CHAPTER:\n${story}` : "",
    current.length ? `THE SCRIPTS OF THE CHAPTER NOW:\n${current.map((scene) => `=== SCENE ${scene.number} [${scene.slot}]: ${scene.title}\n${scene.script!.body.trim()}`).join("\n\n")}` : "",
    asked.length
      ? `THE SCENES TO SCRIPT (give each one, with its key):\n${asked.map(sceneLine).join("\n")}`
      : "THE CHAPTER HAS NO SCENES YET: propose its scenes in order (keys new-1, new-2…), each with its title and its Script, following the entry.",
    request.prompt?.trim() ? `THE AUTHOR'S REQUEST: ${request.prompt.trim()}` : "",
  ].filter((section) => section && section.trim());
  const first = untrustedData("repository_content", stable.join("\n\n"));
  const second = untrustedData("repository_content", changing.join("\n\n"));
  const asking = currentRequest(asked.length
    ? `Write the Script of every scene listed, in the Narrarium Script syntax: the direction of each scene, never its prose.${asked.some((scene) => scene.script) ? " A scene that has a Script: improve it from what it is (mode rewrite), or keep it (mode unchanged) when it already does what the chapter needs." : ""}`
    : "Propose the scenes of the chapter and write the Script of each, in the Narrarium Script syntax: the direction of each scene, never its prose.");
  return { system, user: `${first}\n\n${second}\n\n${asking}`, cacheBreak: first.length, ghostwriter };
}

/**
 * Asks the Ghostwriter for the Scripts of the chapters (see the module). Each chapter is a proposal of its own, committed as it arrives; a chapter whose
 * Scripts cannot be made valid is said `failed` with the reason and nothing of it is written; a chapter with nothing to script is `skipped`. A stop of the
 * host (`signal`) ends the request between two chapters; a failure of the provider is said for the chapter and the next ones are not asked.
 */
export async function generateSceneScripts(ports: GenerateSceneScriptsPorts, request: GenerateSceneScriptsRequest): Promise<GenerateSceneScriptsResult> {
  const store = ports.store;
  const snapshot = await loadBookSnapshot(store);
  const outline = await loadOutline(store, snapshot);
  const language = ports.language ?? snapshot.book.language ?? "en";
  const design = await loadConsolidationLedger(store, "design");
  const saga = ports.saga ? await ports.saga().catch(() => "") : "";
  const results: GeneratedChapterScripts[] = [];
  const usage: GenerateSceneScriptsResult["usage"] = { inputTokens: 0, outputTokens: 0, cost: 0 };
  let calls = 0;
  let stopped: string | null = null;
  const numbers = [...new Set(request.chapters)];
  for (const [index, number] of numbers.entries()) {
    if (stopped) {
      results.push({ number, status: "skipped", reason: stopped });
      continue;
    }
    throwIfAborted(ports.signal);
    const chapter = await loadScriptingChapter(store, { number }, { snapshot, outline });
    if (!chapter) {
      results.push({ number, status: "skipped", reason: `The book has no chapter ${number}, in the Synopsis or written.` });
      ports.onChapter?.({ number, index, total: numbers.length, status: "skipped" });
      continue;
    }
    const asked = askedScenes(chapter, request);
    if (chapter.scenes.length && !asked.length) {
      results.push({ number, status: "skipped", reason: request.scenes?.length ? "The scenes asked are not in this chapter." : "Every scene of this chapter has a Script: ask for all of them to have them written again." });
      ports.onChapter?.({ number, index, total: numbers.length, status: "skipped" });
      continue;
    }
    ports.onChapter?.({ number, index, total: numbers.length, status: "writing" });
    const consolidated = chapter.entry ? consolidationRecord(design.ledger, designUnitRef(chapter.entry))?.status === "consolidated" && consolidationRecord(design.ledger, designUnitRef(chapter.entry))?.fingerprint === chapter.entry.contentDigest : false;
    const prompt = await chapterRequest(store, { snapshot, outline, chapter, asked, request, language, saga, consolidated });
    const previous: ScriptReplyScene[] = asked.map((scene) => ({ key: scene.slot, number: scene.number, title: scene.title, body: scene.script?.body ?? "", ...(scene.sceneUid ? { sceneUid: scene.sceneUid } : {}) }));
    let scenes: ScriptReplyScene[] | null = null;
    let note = "";
    let problem = "";
    for (let attempt = 1; attempt <= ATTEMPTS && !scenes; attempt += 1) {
      throwIfAborted(ports.signal);
      let response: AiResponse;
      try {
        response = await ports.ai({
          capability: SCRIPT_CAPABILITY,
          label: `script:generate:chapter-${number}`,
          system: prompt.system,
          user: problem ? `${prompt.user}\n\n${currentRequest(`Your previous reply was rejected: ${problem} Answer again, fixing exactly that.`)}` : prompt.user,
          cacheBreak: prompt.cacheBreak,
          cacheKey: `script/${chapter.slug}`,
          json: SCRIPT_SCENES_TOOL,
          maxOutputTokens: 16_000,
        });
      } catch (error) {
        if (isAbortError(error) || ports.signal?.aborted) throw error;
        if (error instanceof AiReplyRejectedError) {
          calls += 1;
          problem = error.message;
          continue;
        }
        stopped = error instanceof Error ? error.message : String(error);
        break;
      }
      calls += 1;
      usage.inputTokens += response.usage?.inputTokens ?? 0;
      usage.outputTokens += response.usage?.outputTokens ?? 0;
      if (usage.cost !== null) usage.cost = response.cost !== undefined && response.costKnown !== false ? usage.cost + response.cost : null;
      if (response.currency) usage.currency = response.currency;
      try {
        scenes = readScriptScenes(response.json, { previous, required: previous.map((scene) => scene.key), allowNew: !chapter.scenes.length });
        const reply = (response.json ?? {}) as { rationale?: unknown; assumptions?: unknown };
        note = [typeof reply.rationale === "string" ? reply.rationale.trim() : "", Array.isArray(reply.assumptions) && reply.assumptions.length ? `Assumptions: ${reply.assumptions.filter((item) => typeof item === "string").join("; ")}` : ""].filter(Boolean).join("\n\n");
      } catch (error) {
        problem = error instanceof Error ? error.message : String(error);
      }
    }
    if (!scenes) {
      results.push({ number, status: "failed", reason: stopped ?? problem ?? "The Ghostwriter gave no Script." });
      ports.onChapter?.({ number, index, total: numbers.length, status: "failed" });
      continue;
    }
    // The scenes of the chapter by their keys: an asked scene keeps its slot and its uid; a new one takes the slot its number and title give.
    const bySlot = new Map(chapter.scenes.map((scene) => [scene.slot, scene]));
    const candidateScenes = scenes.map((scene) => {
      const known = bySlot.get(scene.key);
      return { slug: known?.slot ?? paragraphSlug(scene.number, scene.title), number: scene.number, title: scene.title, body: scene.body, ...((known?.sceneUid ?? scene.sceneUid) ? { sceneUid: known?.sceneUid ?? scene.sceneUid } : {}), ...(known ? { base: known.script?.hash ?? null } : {}) };
    });
    const sources: ScriptCandidateSource[] = [
      ...(chapter.entry ? [{ kind: "synopsis" as const, path: chapter.entry.path, ...(chapter.entry.hash ? { hash: chapter.entry.hash } : {}), ref: designUnitRef(chapter.entry), fingerprint: chapter.entry.contentDigest, consolidated }] : []),
      ...asked.filter((scene) => scene.script).map((scene) => ({ kind: "script" as const, path: scene.scriptPath, hash: scene.script!.hash })),
    ];
    const read = async (path: string) => {
      const file = await store.read(path);
      return file ? { content: file.content, hash: file.hash } : null;
    };
    try {
      const written = await writeScriptCandidate({
        read,
        chapter: { slug: chapter.slug, ...(chapter.uid ? { uid: chapter.uid } : {}), number: chapter.number, title: chapter.title },
        scenes: candidateScenes,
        origin: "ghostwriter",
        ...(request.prompt?.trim() ? { prompt: request.prompt.trim() } : {}),
        ...(prompt.ghostwriter.slug ? { ghostwriter: { slug: prompt.ghostwriter.slug, ...(prompt.ghostwriter.level ? { level: prompt.ghostwriter.level } : {}) } } : {}),
        sources,
        parents: request.replaces ? [request.replaces] : [],
        note,
        now: ports.now(),
      });
      const changes = [...written.changes];
      if (request.replaces && request.replaces !== written.id) {
        const replaced = (await loadScriptCandidate(read, request.replaces))?.candidate;
        if (replaced && replaced.status !== "applied" && replaced.status !== "superseded") changes.push(...supersedeScriptCandidateChanges(replaced, "author", ports.now(), written.id));
      }
      await store.commit(changes, `Scripts proposed for chapter ${chapter.number} (${chapter.slug})`);
      results.push({ number, status: "proposed", candidateId: written.id, scenes: written.candidate.slots });
      ports.onChapter?.({ number, index, total: numbers.length, status: "proposed" });
    } catch (error) {
      if (isAbortError(error)) throw error;
      results.push({ number, status: "failed", reason: error instanceof Error ? error.message : String(error) });
      ports.onChapter?.({ number, index, total: numbers.length, status: "failed" });
    }
  }
  return { chapters: results, calls, usage };
}

/** The chapters whose Synopsis entry is consolidated as it is now: what «every consolidated chapter» generates. */
export async function consolidatedChapterNumbers(store: BookStore): Promise<number[]> {
  const snapshot = await loadBookSnapshot(store);
  const outline = await loadOutline(store, snapshot);
  const design = await loadConsolidationLedger(store, "design");
  return outline.chapters.filter((entry) => {
    const record = consolidationRecord(design.ledger, designUnitRef(entry));
    return record?.status === "consolidated" && record.fingerprint === entry.contentDigest;
  }).map((entry) => entry.number);
}

