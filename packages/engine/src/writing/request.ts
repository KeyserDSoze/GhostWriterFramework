import { BIBLE_DECISIONS_FILE, decisionsBlock, readBibleDecisions } from "../book/bible.js";
import { ghostwriterBlock, secretRules } from "../book/context.js";
import { BIBLE_THEMES_FILE, BIBLE_WORLD_FILE } from "../book/design.js";
import { OUTLINE_BOOK_FILE } from "../book/paths.js";
import { loadBookSnapshot, type BookSnapshot } from "../book/snapshot.js";
import { readText, type BookStore } from "../book/store.js";
import { GHOSTWRITER_CAPABILITY, type AiRequest, type AiResponse } from "../ai/types.js";
import { bibleConstraints, chapterDesignBlock, chapterSpoilerGuards, loadSecretLedgers } from "../autopilot/writing-context.js";
import { loadOutline } from "../editorial/material.js";
import { INSTRUCTIONS_FILE, instructionsBlock, instructionsFor, requireInstructions } from "../editorial/instructions/index.js";
import { loadProseCandidate, supersedeProseChanges, writeProseCandidate, type ProseCandidate, type ProseCandidateSource, type ProseCandidateTarget } from "../editorial/versions/prose.js";
import { parseMarkdown } from "../markdown/frontmatter.js";
import { currentRequest, untrustedData } from "../prompt/trust.js";
import { BIBLE_VISION_FILE, composeAuthorVision, visionBlock } from "../vision/constitution.js";
import { isItalian, languageName, truncate } from "../util/text.js";
import { resolveGhostwriter, type ResolvedGhostwriter } from "./ghostwriter.js";
import { listWritingUnits, type WritingChapter, type WritingScene } from "./units.js";
import { writingScriptSource } from "./script.js";
import { forbiddenWordsUsed, forbiddenWordsWarning, ghostwriterSceneOutputTokens, ghostwriterSceneSystem, ghostwriterSceneTask, GHOSTWRITER_SCENE_TOOL, readGhostwriterSceneReply, sceneDataBlocks, sceneWhere } from "./scene-prompt.js";

/**
 * A point request to the Ghostwriter, without the autopilot and without a loop (B21, B23, B25): one round, no Director, no reader — the Ghostwriter the
 * author picks (else the one the shared order resolves, `resolveGhostwriter`) writes the scenes of a chapter ONE AT A TIME, each in its own call through
 * the shared AI client and the router's `ghostwriter` task, from the working draft («Generate the consolidated from the draft»), from the Script («Generate
 * a draft from the Script», or the consolidated directly when the author asks), or from the current text with a prompt. What it writes is a PROPOSAL
 * (`editorial/candidates/prose/<id>/`, target the consolidated text or the working draft): nothing in the drafts or the chapter changes until the author
 * uses it. Each reply is committed as it arrives (the candidate grows scene by scene, `generating`), so a stop keeps what was paid for and a resumed
 * request goes on from the next scene. The Script is read only through the Scripting's safe brief (`writingScriptSource`, or the host's own port), never
 * as its raw file; a book without Scripts works from its drafts.
 */

export { GHOSTWRITER_SCENE_TOOL };

/** Where a request writes from. */
export type GhostwriterRequestSource = "draft" | "script" | "final";

/**
 * The Script of a scene as the Scripting makes it safe for the Ghostwriter (what the Ghostwriter may read: never the writer-only truths): its text, the
 * file and hash it comes from, and whether it is consolidated (approved).
 */
export interface WritingScriptContext {
  text: string;
  path: string;
  hash: string;
  approved: boolean;
  /** The words of the scene's secrets the page must never write: the prose is checked against them. */
  forbidden?: string[];
}

/** How a host gives the Script of a scene (the Scripting's safe writing context); the engine's own is `writingScriptSource` (never the raw file). */
export type WritingScriptPort = (input: { store: BookStore; chapter: string; scene: string }) => Promise<WritingScriptContext | null>;

/** What the author asks. */
export interface GhostwriterRequest {
  /** The folder of the chapter (`003-the-key`, in `chapters/` or only in `drafts/`). */
  chapter: string;
  /** The scenes (the names of their files); absent: every scene of the chapter that has the source. */
  scenes?: readonly string[];
  source: GhostwriterRequestSource;
  /** What the proposal is for: the consolidated text (default) or the working draft. */
  target?: ProseCandidateTarget;
  /** The author's pick; absent: the shared order. */
  ghostwriter?: string;
  /** The author's prompt for this request. */
  prompt?: string;
  /** The proposal this one replaces (a regeneration): marked superseded once this one is ready; it stays readable. */
  replaces?: string;
  /** The id of a request that stopped: it goes on from the scenes it has. */
  resume?: string;
}

/** What a request needs from its host. */
export interface GhostwriterRequestPorts {
  store: BookStore;
  /** The shared AI client (the host's `AiPort.complete`). */
  ai: (request: AiRequest) => Promise<AiResponse>;
  now: () => Date;
  language?: string;
  signal?: AbortSignal;
  /** The Scripting's safe context of a scene's Script; absent: the engine's own (`writingScriptSource`). */
  script?: WritingScriptPort;
  /** The saga the book belongs to, as a prompt block (absent or empty: none). */
  saga?: () => Promise<string>;
  /** Told as each scene starts and ends. */
  onScene?: (event: { slot: string; index: number; total: number; status: "writing" | "done" | "failed" }) => void;
}

/** What a request did. */
export interface GhostwriterRequestResult {
  /** The proposal (absent when nothing was written). */
  candidateId: string | null;
  /** `proposed`: every scene written; `failed`: it stopped (what was written is kept, `resume` goes on); `refused`: nothing could be asked. */
  status: "proposed" | "failed" | "refused";
  /** The scenes written by this request. */
  written: string[];
  /** The calls made, and what the provider said they cost (unknown stays unknown). */
  calls: number;
  usage: { inputTokens: number; outputTokens: number; cost?: number; currency?: string };
  /** The Ghostwriter of the first scene (each scene file says its own when it differs). */
  ghostwriter?: { slug: string; level: string };
  /** Why it was refused or stopped, and what was skipped. */
  problems: string[];
  error?: string;
}

/** The reasons a request is refused before any call. */
export class GhostwriterRequestError extends Error {
  constructor(readonly code: "no_chapter" | "no_source" | "no_script" | "invalid", message: string) {
    super(message);
    this.name = "GhostwriterRequestError";
  }
}

interface SceneJob {
  scene: WritingScene;
  source: { kind: ProseCandidateSource["kind"]; path: string; hash: string; text: string };
  script?: WritingScriptContext;
  final?: string;
  ghostwriter: ResolvedGhostwriter;
}

function taskText(job: SceneJob, chapter: WritingChapter, request: GhostwriterRequest): string {
  return ghostwriterSceneTask({ where: sceneWhere(job.scene, chapter), source: request.source, ...(request.target ? { target: request.target } : {}), hasScript: Boolean(job.script), scriptApproved: Boolean(job.script?.approved), ...(request.prompt ? { prompt: request.prompt } : {}) });
}

async function bookContext(store: BookStore, snapshot: BookSnapshot, chapter: WritingChapter, saga: GhostwriterRequestPorts["saga"]): Promise<{ sections: string[]; entry?: { path: string; hash?: string } }> {
  const [visionFile, themes, world, decisionsFile, outlineBook] = await Promise.all([
    readText(store, BIBLE_VISION_FILE),
    readText(store, BIBLE_THEMES_FILE),
    readText(store, BIBLE_WORLD_FILE),
    readText(store, BIBLE_DECISIONS_FILE),
    readText(store, OUTLINE_BOOK_FILE),
  ]);
  const vision = composeAuthorVision({ vision: visionFile, themes, world, decisions: decisionsFile, outlineBook });
  const decisions = readBibleDecisions(decisionsFile).value;
  const outline = await loadOutline(store, snapshot);
  const entry = outline.chapters.find((item) => item.number === chapter.number);
  const [ledgers, bible, secrets, sagaText] = await Promise.all([
    loadSecretLedgers(store, snapshot),
    bibleConstraints(store, snapshot),
    secretRules(store, snapshot, chapter.number),
    saga ? saga().catch(() => "") : Promise.resolve(""),
  ]);
  const characters = snapshot.canon.filter((item) => item.kind === "character");
  const nameOf = (character: string) => {
    const slug = /^character:(.+)$/.exec(character.trim())?.[1];
    return (slug && characters.find((item) => item.slug === slug)?.name) || character;
  };
  const before = snapshot.chapters.filter((item) => item.number < chapter.number);
  const resumes = await Promise.all(before.map(async (item) => ({ item, body: parseMarkdown((await readText(store, `resumes/chapters/${item.slug}.md`)) ?? "").body.trim() })));
  const story = truncate(resumes.map(({ item, body }) => `Chapter ${item.number}: ${item.title}\n${body || item.summary || ""}`.trim()).join("\n\n"), 8000);
  return {
    sections: [
      `THE BOOK: ${snapshot.book.title} (${languageName(snapshot.book.language)})`,
      visionBlock(vision, { language: snapshot.book.language }),
      decisionsBlock(decisions, undefined, { skipMirrored: true }),
      sagaText ? `THE SAGA:\n${sagaText}` : "",
      story ? `THE STORY BEFORE THIS CHAPTER:\n${story}` : "",
      entry ? `THE PLAN OF THIS CHAPTER (its entry of the Synopsis):\nChapter ${entry.number}: ${entry.title}\n${entry.body}` : "",
      chapterDesignBlock(entry),
      chapterSpoilerGuards(ledgers, chapter.number, nameOf),
      bible,
      secrets ? `SECRETS AND REVEAL RULES:\n${secrets}` : "",
    ].filter(Boolean),
    ...(entry ? { entry: { path: entry.path, ...(entry.hash ? { hash: entry.hash } : {}) } } : {}),
  };
}

/**
 * Asks the Ghostwriter for a proposal (see the module). Throws `GhostwriterRequestError` when nothing can be asked (no such chapter, no scene with the
 * source, a Script asked for without the Scripting's safe context). An AI call that fails or is stopped ends the request `failed`, with what it wrote kept.
 */
export async function requestGhostwriterProposal(ports: GhostwriterRequestPorts, request: GhostwriterRequest): Promise<GhostwriterRequestResult> {
  const { store } = ports;
  const snapshot = await loadBookSnapshot(store);
  const language = ports.language ?? snapshot.book.language;
  const italian = isItalian(language);
  const target: ProseCandidateTarget = request.target ?? "final";
  const units = await listWritingUnits(store, { snapshot });
  const chapter = units.find((unit) => unit.slug === request.chapter);
  if (!chapter) throw new GhostwriterRequestError("no_chapter", italian ? `Il capitolo ${request.chapter} non esiste né come testo né come bozza.` : `The chapter ${request.chapter} exists neither as text nor as a draft.`);
  const problems: string[] = [];
  const read = (path: string) => store.read(path);
  const resumed = request.resume ? (await loadProseCandidate(read, request.resume))?.candidate ?? null : null;
  if (request.resume && (!resumed || (resumed.status !== "failed" && resumed.status !== "generating") || resumed.chapter.slug !== chapter.slug)) throw new GhostwriterRequestError("invalid", italian ? `La richiesta ${request.resume} non si può riprendere.` : `The request ${request.resume} cannot be resumed.`);
  const planned = resumed && Array.isArray(resumed.extra?.planned) ? (resumed.extra!.planned as unknown[]).filter((slot): slot is string => typeof slot === "string") : undefined;
  const asked = request.scenes?.length ? [...request.scenes] : planned;
  const wanted = asked ? chapter.scenes.filter((scene) => asked.includes(scene.slot)) : chapter.scenes;
  if (request.scenes?.length && wanted.length !== request.scenes.length) problems.push(...request.scenes.filter((slot) => !chapter.scenes.some((scene) => scene.slot === slot)).map((slot) => italian ? `La scena ${slot} non esiste.` : `The scene ${slot} does not exist.`));
  const jobs: SceneJob[] = [];
  for (const scene of wanted) {
    const ref = request.source === "draft" ? scene.draft : request.source === "final" ? scene.final : undefined;
    let script: WritingScriptContext | null = null;
    if (request.source === "script" || request.source === "draft") {
      try {
        script = await (ports.script ?? writingScriptSource)({ store, chapter: chapter.slug, scene: scene.slot });
      } catch (error) {
        problems.push(italian ? `Lo Script della scena ${scene.slot} non si legge: ${error instanceof Error ? error.message : String(error)}` : `The Script of the scene ${scene.slot} cannot be read: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    let source: SceneJob["source"] | null = null;
    if (request.source === "script") {
      if (script?.text.trim()) source = { kind: "script", path: script.path, hash: script.hash, text: script.text };
    } else if (ref) {
      const file = await store.read(ref.path);
      const body = file ? parseMarkdown(file.content).body.trim() : "";
      if (file && body) source = { kind: request.source, path: ref.path, hash: file.hash, text: body };
    }
    if (!source) {
      if (request.scenes?.length) problems.push(italian ? `La scena ${scene.slot} non ha ${request.source === "draft" ? "una bozza" : request.source === "script" ? "uno Script" : "un testo"} da cui scrivere.` : `The scene ${scene.slot} has no ${request.source === "draft" ? "working draft" : request.source === "script" ? "Script" : "text"} to write from.`);
      continue;
    }
    const final = scene.final && request.source !== "final" ? parseMarkdown((await store.read(scene.final.path))?.content ?? "").body.trim() : undefined;
    const ghostwriter = await resolveGhostwriter(store, { chapter: chapter.slug, scene: scene.slot, ...(request.ghostwriter ? { request: request.ghostwriter } : {}) }, { available: snapshot.ghostwriterSlugs });
    if (request.ghostwriter && ghostwriter.level !== "request") problems.push(italian ? `Il ghostwriter «${request.ghostwriter}» non esiste: scrive ${ghostwriter.slug ?? "lo stile predefinito"}.` : `The ghostwriter «${request.ghostwriter}» does not exist: ${ghostwriter.slug ?? "the default style"} writes.`);
    jobs.push({ scene, source, ...(script ? { script } : {}), ...(final ? { final } : {}), ghostwriter });
  }
  const pendingJobs = resumed ? jobs.filter((job) => !resumed.scenes.some((scene) => scene.slot === job.scene.slot)) : jobs;
  if (!jobs.length) throw new GhostwriterRequestError("no_source", problems.join(" ") || (italian ? "Nessuna scena di questo capitolo ha da cosa partire." : "No scene of this chapter has anything to write from."));

  const context = await bookContext(store, snapshot, chapter, ports.saga);
  // The author's persistent instructions (§10), read strictly as the editorial engine reads them: a file that cannot be read is a refusal, never «none».
  const instructions = requireInstructions(await readText(store, INSTRUCTIONS_FILE), language);
  const instructionsOf = (scene: WritingScene) => instructionsBlock(instructionsFor(instructions, {
    level: "writing",
    chapter: { ...(chapter.uid ? { uid: chapter.uid } : {}), number: chapter.number, slug: chapter.slug },
    scenes: [{ ...(scene.uid ? { uid: scene.uid } : {}), key: `${chapter.slug}#${scene.slot}` }],
  }));
  const usage: GhostwriterRequestResult["usage"] = { inputTokens: 0, outputTokens: 0 };
  let costKnown = true;
  let calls = 0;
  const written: string[] = [];
  /** What the author must know about the proposal (a word its Script forbids, written anyway): said in the proposal and in the result. */
  const warnings: string[] = [];
  const first = jobs[0].ghostwriter;
  const requestGhostwriter = first.slug ? { slug: first.slug, ...(first.level ? { level: first.level } : {}) } : undefined;
  const sources: ProseCandidateSource[] = [
    ...jobs.map((job) => ({ kind: job.source.kind, path: job.source.path, hash: job.source.hash })),
    ...jobs.filter((job) => job.script && request.source !== "script").map((job) => ({ kind: "script" as const, path: job.script!.path, hash: job.script!.hash })),
    ...(context.entry ? [{ kind: "synopsis" as const, path: context.entry.path, ...(context.entry.hash ? { hash: context.entry.hash } : {}) }] : []),
  ];
  let candidate: ProseCandidate | null = resumed;
  const scenes = (candidate?.scenes ?? []).map((scene) => ({ slug: scene.slot, number: scene.number, title: scene.title, body: scene.body, ...(scene.uid ? { uid: scene.uid } : {}), ...(scene.summary ? { summary: scene.summary } : {}), ...(scene.ghostwriter ? { ghostwriter: scene.ghostwriter } : {}) }));
  const commit = async (status: "generating" | "proposed" | "failed", error?: string): Promise<void> => {
    const write = await writeProseCandidate({
      read,
      ...(candidate ? { existing: candidate, id: candidate.id } : {}),
      target,
      chapter: { slug: chapter.slug, ...(chapter.uid ? { uid: chapter.uid } : {}), number: chapter.number, title: chapter.title },
      scenes: [...scenes].sort((left, right) => left.number - right.number),
      origin: "ghostwriter",
      ...(request.prompt?.trim() ? { prompt: request.prompt.trim() } : {}),
      ...(requestGhostwriter ? { ghostwriter: requestGhostwriter } : {}),
      sources,
      parents: request.replaces ? [request.replaces] : [],
      status,
      ...(error ? { error } : {}),
      extra: { planned: jobs.map((job) => job.scene.slot) },
      note: [italian ? `Richiesta al Ghostwriter (${request.source === "draft" ? "dalla bozza" : request.source === "script" ? "dallo Script" : "dal testo attuale"}).` : `A request to the Ghostwriter (${request.source === "draft" ? "from the working draft" : request.source === "script" ? "from the Script" : "from the current text"}).`, ...warnings].join("\n\n"),
      now: ports.now(),
    });
    const changes = [...write.changes];
    if (status === "proposed" && request.replaces && request.replaces !== write.id) {
      const previous = (await loadProseCandidate(read, request.replaces))?.candidate;
      if (previous && previous.status !== "applied" && previous.status !== "superseded") changes.push(...supersedeProseChanges(previous, "author", ports.now(), write.id));
    }
    await store.commit(changes, italian ? `Proposta del Ghostwriter per ${chapter.slug}: ${status}` : `Ghostwriter proposal for ${chapter.slug}: ${status}`);
    candidate = (await loadProseCandidate(read, write.id))?.candidate ?? null;
  };
  for (const [index, job] of pendingJobs.entries()) {
    if (ports.signal?.aborted) {
      if (candidate) await commit("failed", italian ? "Fermata dall'autore." : "Stopped by the author.");
      return { candidateId: candidate?.id ?? null, status: "failed", written, calls, usage, ...(requestGhostwriter ? { ghostwriter: { slug: requestGhostwriter.slug, level: requestGhostwriter.level ?? "" } } : {}), problems, error: italian ? "Fermata." : "Stopped." };
    }
    ports.onScene?.({ slot: job.scene.slot, index, total: pendingJobs.length, status: "writing" });
    // The scene before this one, as the proposal has it when this request wrote it, else as the book has it (its final, else its draft).
    const previousScene = chapter.scenes.filter((scene) => scene.number < job.scene.number).at(-1);
    const proposedBefore = previousScene ? scenes.find((scene) => scene.slug === previousScene.slot)?.body : undefined;
    const previousEnding = proposedBefore ?? (previousScene?.final ? parseMarkdown((await store.read(previousScene.final.path))?.content ?? "").body : previousScene?.draft ? parseMarkdown((await store.read(previousScene.draft.path))?.content ?? "").body : "");
    const data = [
      ...context.sections,
      instructionsOf(job.scene),
      `GHOSTWRITER PROFILE:\n${ghostwriterBlock(job.ghostwriter.profile)}`,
      ...sceneDataBlocks({ previousEnding, ...(job.script ? { script: { text: job.script.text, approved: job.script.approved } } : {}), ...(job.final ? { current: job.final } : {}), source: { kind: request.source, text: job.source.text } }),
    ].filter(Boolean);
    let response: AiResponse;
    try {
      calls += 1;
      response = await ports.ai({
        capability: GHOSTWRITER_CAPABILITY,
        label: `writing:ghostwriter:${chapter.slug}:${job.scene.slot}`,
        system: ghostwriterSceneSystem(language),
        user: `${currentRequest(taskText(job, chapter, request))}\n\n${untrustedData("repository_content", data.join("\n\n"))}`,
        json: GHOSTWRITER_SCENE_TOOL,
        maxOutputTokens: ghostwriterSceneOutputTokens(job.source.text),
        temperature: job.ghostwriter.profile?.temperature ?? 0.8,
        ...(ports.signal ? { signal: ports.signal } : {}),
      });
      if (response.usage) {
        usage.inputTokens += response.usage.inputTokens;
        usage.outputTokens += response.usage.outputTokens;
      }
      if (typeof response.cost === "number" && response.costKnown !== false) {
        usage.cost = (usage.cost ?? 0) + response.cost;
        if (response.currency) usage.currency = response.currency;
      } else costKnown = false;
      const reply = readGhostwriterSceneReply(response);
      // The words of a secret the page must never write (the Script's spoiler guards), checked on the prose: said, never silently kept.
      const leaked = forbiddenWordsUsed(reply.prose, job.script?.forbidden);
      if (leaked.length) {
        const warning = forbiddenWordsWarning(italian, job.scene.slot, leaked);
        warnings.push(warning);
        problems.push(warning);
      }
      scenes.push({ slug: job.scene.slot, number: job.scene.number, title: job.scene.title, body: reply.prose, ...(job.scene.uid ? { uid: job.scene.uid } : {}), ...(reply.summary ? { summary: reply.summary } : {}), ...(job.ghostwriter.slug && job.ghostwriter.slug !== requestGhostwriter?.slug ? { ghostwriter: job.ghostwriter.slug } : {}) });
      // The reply is the book's as soon as it arrives: committed before the next call (the last one with the proposal ready).
      await commit(index === pendingJobs.length - 1 ? "proposed" : "generating");
      written.push(job.scene.slot);
      ports.onScene?.({ slot: job.scene.slot, index, total: pendingJobs.length, status: "done" });
    } catch (error) {
      ports.onScene?.({ slot: job.scene.slot, index, total: pendingJobs.length, status: "failed" });
      const message = ports.signal?.aborted ? (italian ? "Fermata dall'autore." : "Stopped by the author.") : error instanceof Error ? error.message : String(error);
      if (candidate || scenes.length) await commit("failed", message);
      if (!costKnown) delete usage.cost;
      return { candidateId: candidate?.id ?? null, status: "failed", written, calls, usage, ...(requestGhostwriter ? { ghostwriter: { slug: requestGhostwriter.slug, level: requestGhostwriter.level ?? "" } } : {}), problems, error: message };
    }
  }
  if (!pendingJobs.length && candidate && candidate.status !== "proposed") await commit("proposed");
  if (!costKnown) delete usage.cost;
  return { candidateId: candidate?.id ?? null, status: "proposed", written, calls, usage, ...(requestGhostwriter ? { ghostwriter: { slug: requestGhostwriter.slug, level: requestGhostwriter.level ?? "" } } : {}), problems };
}
