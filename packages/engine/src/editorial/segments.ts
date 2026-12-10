import { AiReplyRejectedError, GHOSTWRITER_CAPABILITY } from "../ai/types.js";
import type { PromptTier } from "../ai/tiers.js";
import { ghostwriterBlock } from "../book/context.js";
import { currentRequest, untrustedData } from "../prompt/trust.js";
import { forbiddenWordsUsed, forbiddenWordsWarning, ghostwriterSceneOutputTokens, ghostwriterSceneSystem, ghostwriterSceneTask, GHOSTWRITER_SCENE_TOOL, readGhostwriterSceneReply, sceneDataBlocks, sceneWhere, type SceneSourceKind } from "../writing/scene-prompt.js";
import { isItalian, truncate } from "../util/text.js";
import type { EditorialSegmentContext, EditorialSegmentResult } from "./hooks.js";
import type { EditorialWritingScene, EditorialWritingSource } from "./material.js";
import type { ProsePayload } from "./payloads.js";
import { textFingerprint } from "../book/freeze.js";
import { emptyUsage, sumUsage, type EditorialUsage } from "./types.js";
import type { LadderTrail } from "./repair.js";

/**
 * The segmented materialize of the prose (docs-internal/autopilot-squads-spec.md §5.4 item 2): in the first round of an editorial `chapter-writing` run on a chapter that
 * is not written yet, the Ghostwriter writes the chapter SCENE BY SCENE — one call per scene of the chapter's Scripts (or drafts), each seeing the scenes already
 * written in the version — and the loop receives the whole version. This removes the single-call output limit (a long chapter in one reply would be cut) and keeps
 * the quality of the Writing's one-scene-at-a-time request: the call is the same (`writing/scene-prompt.ts`: the same tool, system prompt, task wording, reply
 * reading and output budget), with the material of the run's step around it (the Constitution, the canon, the story so far, the memory, the decisions).
 *
 * Only that first version is segmented. A later round starts from a version (the best of the one before) and edits it whole with the quote-based edits, as
 * every prose run does; the final materialization, a review of a written chapter and a rewrite of one are the single call they always were: this hook says
 * nothing (`null`) for them.
 */

const MODES = new Set(["create", "rewrite", "refine"]);
const SUMMARY_LINE = 280;

/** What the scenes written so far say, for the scene that comes next: a line each, so that it continues and never repeats. */
function soFarBlock(scenes: ProsePayload["scenes"], summaries: ReadonlyMap<string, string>): string {
  if (!scenes.length) return "";
  const lines = scenes.map((scene) => `- Scene ${scene.number} «${scene.title}»: ${truncate((summaries.get(scene.key) || scene.text).replace(/\s+/g, " ").trim(), SUMMARY_LINE)}`);
  return `THE SCENES ALREADY WRITTEN IN THIS VERSION OF THE CHAPTER (continue from them; never repeat what they have already told):\n${lines.join("\n")}`;
}

/** The prompt of a scene call at a tier of the context ladder: the stable material first (cacheable), then what changes with the scene, then the request. */
function sceneTiers(context: EditorialSegmentContext, changing: string[], asked: string) {
  const present = (parts: ReadonlyArray<string | false | undefined | null>) => parts.filter((part): part is string => Boolean(part && part.trim()));
  const build = (tier: PromptTier) => {
    const first = untrustedData("repository_content", present(context.stable(tier)).join("\n\n"));
    const rest = present(changing);
    const second = rest.length ? untrustedData("repository_content", rest.join("\n\n")) : "";
    return { user: [first, second, currentRequest(asked)].filter(Boolean).join("\n\n"), cacheBreak: first.length };
  };
  return { kind: "materializer:scene", advisory: false, build };
}

function sourceKindOf(source: EditorialWritingSource, scene: EditorialWritingScene): SceneSourceKind {
  const script = Boolean(scene.script?.text.trim());
  if (script && (source.from === "script" || !scene.draft)) return "script";
  return scene.draft ? "draft" : "script";
}

interface SegmentCheckpoint {
  version: 1;
  /** What the scenes were made from: a checkpoint of other material (the scenes or their Scripts changed meanwhile) is not used. */
  inputHash: string;
  scenes: ProsePayload["scenes"];
  warnings: string[];
}

function readCheckpoint(text: string | null, inputHash: string, total: number): SegmentCheckpoint | null {
  if (!text) return null;
  try {
    const value = JSON.parse(text) as Partial<SegmentCheckpoint>;
    if (value.version !== 1 || value.inputHash !== inputHash || !Array.isArray(value.scenes) || !Array.isArray(value.warnings) || value.scenes.length >= total + 1) return null;
    return value as SegmentCheckpoint;
  } catch {
    return null;
  }
}

/** Makes the first version of a chapter that is not written yet, one scene a call. `null` when the step is not one the hook segments. */
export async function materializeProseSegments(context: EditorialSegmentContext): Promise<EditorialSegmentResult | null> {
  const { state, step, material } = context;
  const source = material.writingSource;
  if (!source || !source.scenes.length) return null;
  if (step.phase !== "materialize" || context.final || step.round !== 1 || context.working.id !== "base") return null;
  if (!MODES.has(state.config.mode)) return null;
  const italian = isItalian(material.language);
  const written: ProsePayload["scenes"] = [];
  const summaries = new Map<string, string>();
  const warnings: string[] = [];
  let usage: EditorialUsage = emptyUsage(state.config.limits.currency);
  let attempts = 0;
  let ladder: LadderTrail | undefined;
  // The scenes made by an earlier try of this step (it failed in the middle) are taken as they are: only the ones after them are asked.
  const inputHash = textFingerprint(JSON.stringify(source.scenes.map((scene) => [scene.slot, scene.title, scene.script?.text ?? null, scene.draft ?? null, scene.ghostwriter?.slug ?? null])));
  const resumed = context.checkpoint ? readCheckpoint(await context.checkpoint.load().catch(() => null), inputHash, source.scenes.length) : null;
  if (resumed) {
    for (const scene of resumed.scenes) {
      written.push(scene);
      if (scene.summary) summaries.set(scene.key, scene.summary);
    }
    warnings.push(...resumed.warnings);
  }
  let checkpointed = Boolean(resumed);
  for (const [index, scene] of source.scenes.entries()) {
    if (index < written.length) continue;
    const kind = sourceKindOf(source, scene);
    const sourceText = (kind === "script" ? scene.script?.text : scene.draft) ?? "";
    const previous = written.at(-1);
    const changing = [
      ...context.changing.filter((part): part is string => Boolean(part && part.trim())),
      soFarBlock(written, summaries),
      `GHOSTWRITER PROFILE:\n${ghostwriterBlock(scene.ghostwriter)}`,
      ...sceneDataBlocks({
        ...(previous ? { previousEnding: previous.text } : {}),
        ...(scene.script ? { script: { text: scene.script.text, approved: scene.script.approved } } : {}),
        source: { kind, text: kind === "script" ? "" : sourceText },
      }),
    ];
    const asked = ghostwriterSceneTask({ where: sceneWhere(scene, source.chapter), source: kind, target: "final", hasScript: Boolean(scene.script), scriptApproved: Boolean(scene.script?.approved) });
    const tiers = sceneTiers(context, changing, asked);
    const extended = tiers.build("extended");
    const total = source.scenes.length;
    let reply: { prose: string; summary: string } | undefined;
    let reads = 0;
    const result = await context.call(
      {
        capability: GHOSTWRITER_CAPABILITY,
        label: `editorial:${state.config.preset}:materialize:${scene.slot}`,
        system: ghostwriterSceneSystem(material.language),
        user: extended.user,
        cacheBreak: extended.cacheBreak,
        tiers,
        maxOutputTokens: ghostwriterSceneOutputTokens(sourceText),
        temperature: scene.ghostwriter?.temperature ?? 0.8,
        cacheKey: context.cacheKey,
        json: GHOSTWRITER_SCENE_TOOL,
      },
      (response) => {
        reads += 1;
        let read: { prose: string; summary: string };
        try {
          read = readGhostwriterSceneReply(response);
        } catch (error) {
          throw new AiReplyRejectedError(error instanceof Error ? error.message : String(error));
        }
        // The words a secret forbids: asked again with the reason while there are attempts left; on the last one the scene stays, said in the version's rationale.
        const leaked = forbiddenWordsUsed(read.prose, scene.script?.forbidden);
        if (leaked.length && reads < context.attempts) throw new AiReplyRejectedError(`the scene uses words its Script forbids (${leaked.join(", ")}): write it again without them.`);
        if (leaked.length) warnings.push(forbiddenWordsWarning(italian, scene.slot, leaked));
        reply = read;
      },
    );
    usage = sumUsage(usage, result.usage);
    attempts = Math.max(attempts, result.attempts);
    if (result.ladder) ladder = result.ladder;
    if (result.error || !reply) return { status: "failed", reason: `scene ${index + 1} of ${total} («${scene.title}»): ${result.error ?? "no prose"}`, attempts, usage };
    written.push({ key: scene.slot, number: scene.number, title: scene.title, text: reply.prose, ...(reply.summary ? { summary: reply.summary } : {}) });
    if (reply.summary) summaries.set(scene.slot, reply.summary);
    if (context.checkpoint && index < source.scenes.length - 1) {
      try {
        await context.checkpoint.save(JSON.stringify({ version: 1, inputHash, scenes: written, warnings } satisfies SegmentCheckpoint));
        checkpointed = true;
      } catch {
        // Progress that cannot be kept is not a reason to stop the chapter: a retry then starts over, as it always did.
      }
    }
  }
  const from = source.from === "script" ? "its consolidated Scripts" : "the author's drafts and its Scripts";
  const rationale = [`The first version of the chapter, written scene by scene by the Ghostwriter from ${from} (${written.length} scenes, one call each).`, ...warnings].join(" ");
  return { status: "done", reply: { unchanged: false, rationale, changes: [], integrated: [], payload: { kind: "prose", scenes: written } }, attempts, usage, ...(ladder ? { ladder } : {}), ...(checkpointed && context.checkpoint ? { cleared: context.checkpoint.path } : {}) };
}
