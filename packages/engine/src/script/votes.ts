import type { AiJsonSchema } from "../ai/types.js";
import type { EditorialPayloadHooks } from "../editorial/hooks.js";
import { editorialReaderVote } from "../editorial/rubrics.js";
import type { EditorialReaderJudgement, EditorialRunConfig, EditorialRunState } from "../editorial/types.js";
import { clipText } from "../util/text.js";

/**
 * The per-scene votes of the Scripts (spec §6): a reader of a Script votes every scene of the version by its key, the round turns the votes into the
 * average of each scene (`sceneVotes`) and the scenes under the target (`weakScenes`), the Director is told them (`directorBlock`), asked its instructions
 * per scene, and the Ghostwriter of the next round rewrites only those scenes and carries every other one unchanged, byte for byte
 * (`materializerRules`). All of it goes through the payload hooks registered for `script` (`scriptPayloadHooks`): nothing of it is in the shared loop.
 */

/** What a reader gives for one scene of the version. */
export interface ScriptSceneVote {
  key: string;
  score: number;
  weakness?: string;
  wish?: string;
}

/** The votes of one scene, over the readers who read it. */
export interface ScriptSceneVoteSummary {
  key: string;
  /** The readers' average of the scene, to a tenth; `null` when nobody scored it (a scene nobody scored is never given a number). */
  average: number | null;
  votes: number;
  readers: Array<{ name: string; score: number }>;
  weaknesses: string[];
  wishes: string[];
}

/** Rounds a score to a tenth. */
const tenth = (value: number) => Math.round(value * 10) / 10;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function voteOf(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 1 && value <= 10 ? tenth(value) : null;
}

export const SCRIPT_SCENE_VOTES_PROPERTY = {
  type: "array",
  description: "The vote of EVERY scene of the Script, each by the key shown in its heading (SCENE n [key]): 1-10, with what is weak in it and what you wish, when it is under 8.",
  items: {
    type: "object",
    properties: {
      key: { type: "string", description: "The key of the scene, as given in its heading." },
      score: { type: "number", minimum: 1, maximum: 10 },
      weakness: { type: "string", description: "What is weak in the scene (a short sentence)." },
      wish: { type: "string", description: "What you wish for it instead (a short sentence)." },
    },
    required: ["key", "score"],
  },
};

/** The tool of a reader of a Script with the votes of the scenes added (the one given if it has them already). */
export function scriptReadingToolWithScenes(base: AiJsonSchema | undefined): AiJsonSchema | undefined {
  if (!base) return base;
  const properties = (base.parameters as { properties?: Record<string, unknown> } | undefined)?.properties;
  if (!properties || "scenes" in properties) return base;
  return { ...base, parameters: { ...base.parameters, properties: { ...properties, scenes: SCRIPT_SCENE_VOTES_PROPERTY } } };
}

/**
 * The scene votes of a reader's reply, read: every entry with a key and a score from 1 to 10 (an entry that has none is left out, never completed), the
 * first of a key kept. `undefined` when the reply gives none.
 */
export function readScriptSceneVotes(value: unknown): ScriptSceneVote[] | undefined {
  const raw = record(value).scenes;
  const items = Array.isArray(raw) ? raw.map(record) : [];
  const seen = new Set<string>();
  const votes: ScriptSceneVote[] = [];
  for (const item of items.slice(0, 200)) {
    const key = typeof item.key === "string" ? item.key.trim() : "";
    const score = voteOf(item.score);
    if (!key || score === null || seen.has(key)) continue;
    seen.add(key);
    const weakness = typeof item.weakness === "string" ? clipText(item.weakness.replace(/\s+/g, " ").trim(), 300) : "";
    const wish = typeof item.wish === "string" ? clipText(item.wish.replace(/\s+/g, " ").trim(), 300) : "";
    votes.push({ key, score, ...(weakness ? { weakness } : {}), ...(wish ? { wish } : {}) });
  }
  return votes.length ? votes : undefined;
}

/** The scene votes of the readings of a round, per scene in the order of its first vote. */
export function sceneVotes(judgements: ReadonlyArray<Pick<EditorialReaderJudgement, "kind" | "name" | "scenes">>): ScriptSceneVoteSummary[] {
  const byKey = new Map<string, ScriptSceneVoteSummary & { sum: number }>();
  for (const judgement of judgements) {
    if (judgement.kind !== "reading") continue;
    for (const vote of judgement.scenes ?? []) {
      const entry = byKey.get(vote.key) ?? { key: vote.key, average: null, votes: 0, readers: [], weaknesses: [], wishes: [], sum: 0 };
      entry.sum += vote.score;
      entry.votes += 1;
      entry.readers.push({ name: judgement.name, score: vote.score });
      if (vote.weakness) entry.weaknesses.push(`${judgement.name}: ${vote.weakness}`);
      if (vote.wish) entry.wishes.push(`${judgement.name}: ${vote.wish}`);
      byKey.set(vote.key, entry);
    }
  }
  return [...byKey.values()].map(({ sum, ...entry }) => ({ ...entry, average: entry.votes ? tenth(sum / entry.votes) : null }));
}

/** The target a scene is measured against: the readers' average of the run, else the Director's score. */
export function scriptSceneTarget(config: Pick<EditorialRunConfig, "targets">): number {
  return config.targets.readers?.average ?? config.targets.score;
}

/** The lowest average a scene may have for the chapter to be approved even when the others are fine: one point under the target. */
export function scriptSceneFloor(config: Pick<EditorialRunConfig, "targets">): number {
  return scriptSceneTarget(config) - 1;
}

/** The scenes whose average is under the target; a scene nobody scored is not in it (it is never judged by a number nobody gave). */
export function weakScenes(votes: readonly ScriptSceneVoteSummary[], target: number): ScriptSceneVoteSummary[] {
  return votes.filter((scene) => scene.average !== null && scene.average < target);
}

function roundOf(state: Pick<EditorialRunState, "rounds">, round: number) {
  return (state.rounds ?? []).find((entry) => entry.round === round);
}

/** The votes of the scenes of a round of a run, with the scenes under the target (its target, and the floor under which a scene alone refuses the approval). */
export function scriptRoundSceneVotes(state: Pick<EditorialRunState, "config" | "rounds">, round: number): { scenes: ScriptSceneVoteSummary[]; weak: ScriptSceneVoteSummary[]; target: number; floor: number } {
  const scenes = sceneVotes(roundOf(state, round)?.judgements ?? []);
  const target = scriptSceneTarget(state.config);
  return { scenes, weak: weakScenes(scenes, target), target, floor: scriptSceneFloor(state.config) };
}

const SCENE_INSTRUCTION = /^\s*\[scene ([^\]]+)\]/i;

/** The scenes a decision asks to rewrite, by key: the instructions that start with `[scene KEY]` (and are not «unchanged»). */
export function scenesToRewrite(instructions: readonly string[]): string[] {
  return [...new Set(instructions.flatMap((line) => (/\bunchanged\s*$/i.test(line.trim()) ? [] : SCENE_INSTRUCTION.exec(line)?.[1]?.trim() ?? [])))];
}

/** What the Director is told of the scenes of a round (empty when no reader voted a scene). */
export function scriptDirectorBlock(state: EditorialRunState, round: number): string {
  const { scenes, weak, target, floor } = scriptRoundSceneVotes(state, round);
  if (!scenes.length) return "";
  const lines = scenes.map((scene) => {
    const readers = scene.readers.map((entry) => `${entry.name} ${entry.score}`).join(", ");
    const notes = [scene.weaknesses.length ? `weak: ${scene.weaknesses.join(" / ")}` : "", scene.wishes.length ? `wish: ${scene.wishes.join(" / ")}` : ""].filter(Boolean).join("; ");
    return `- Scene ${scene.key}: ${scene.average ?? "no vote"} (${readers})${notes ? ` — ${notes}` : ""}${scene.average !== null && scene.average < floor ? " — BELOW THE FLOOR" : ""}`;
  });
  const ask = weak.length
    ? `THE SCENES UNDER THE TARGET (${target}): ${weak.map((scene) => scene.key).join(", ")}. Give your instructions PER SCENE for each of them, each line starting with \`[scene KEY]\`, and put \`[scene KEY] unchanged\` in what must be preserved for every other scene: the next version rewrites only the scenes you list and carries the others over exactly. Approve only when every scene reaches ${target} on average and none is under ${floor} (the floor), whatever the chapter's average.`
    : `Every scene reaches the target (${target}): approve if nothing else blocks, or leave every scene \`[scene KEY] unchanged\`; do not ask for a scene to be rewritten only to raise a number.`;
  return `THE READERS' VOTES PER SCENE (round ${round}):\n${lines.join("\n")}\n${ask}`;
}

/** Rules added to the maker of the Scripts from the second round: rewrite only the scenes the decision lists, carry the others unchanged. */
export function scriptMaterializerRules(config: Pick<EditorialRunConfig, "participants">, round: number): string {
  if (round <= 1 || !config.participants.readers.length) return "";
  return "THE SCENES TO REWRITE: when the Director's decision names scenes to rewrite (instructions that start with `[scene KEY]`), rewrite ONLY those scenes (mode rewrite, the whole new Script, keeping their locked blocks and what the readers did not fault) and give every other scene with mode unchanged and no script: an unchanged scene is carried over exactly, never touched, reformatted or improved. A scene marked `[scene KEY] unchanged` in what must be preserved is never rewritten. When the decision names no scene, follow it as usual.";
}

/** The hooks of the Scripts in the editorial loop (registered for the payload kind `script` by `script/editorial.ts`). */
export const scriptPayloadHooks: EditorialPayloadHooks = {
  readerTool: scriptReadingToolWithScenes,
  readReader(value, _reader, base) {
    const scenes = readScriptSceneVotes(value);
    return scenes ? { ...base, scenes } : base;
  },
  directorBlock: scriptDirectorBlock,
  materializerRules: scriptMaterializerRules,
};

// ─── The scores of a run, for the view and the run page ──────────────────────

/** What the readers and the Director voted on a version of Scripts. */
export interface ScriptScore {
  readers: { average: number | null; votes: number; target?: number; round: number } | null;
  director: number | null;
  /** The readers' average of each scene of the version, when they voted them. */
  scenes: Array<{ key: string; average: number; votes: number }>;
}

/** The round of a run a version was read in: the given one, else the last in which a reader voted or the Director decided. */
function scoredRound(state: Pick<EditorialRunState, "rounds">, round?: number): number | null {
  if (round !== undefined && roundOf(state, round)) return round;
  const last = [...(state.rounds ?? [])].reverse().find((entry) => entry.judgements.some((judgement) => judgement.kind === "reading") || entry.decision || entry.final);
  return last?.round ?? null;
}

/** The vote of a version made by a run (`round`: the round that made it; absent: the last scored), `null` when no reader read it and the Director gave no score. */
export function scriptRunScore(state: Pick<EditorialRunState, "config" | "rounds">, round?: number): ScriptScore | null {
  const at = scoredRound(state, round);
  if (at === null) return null;
  const entry = roundOf(state, at)!;
  const votes = entry.judgements.filter((judgement) => judgement.kind === "reading").map(editorialReaderVote).filter((vote): vote is number => vote !== null);
  const decision = entry.final ?? entry.decision;
  const director = typeof decision?.score === "number" ? decision.score : null;
  if (!votes.length && director === null) return null;
  const target = state.config.targets?.readers?.average;
  return {
    readers: votes.length ? { average: tenth(votes.reduce((sum, vote) => sum + vote, 0) / votes.length), votes: votes.length, ...(target !== undefined ? { target } : {}), round: at } : null,
    director,
    scenes: sceneVotes(entry.judgements).flatMap((scene) => (scene.average === null ? [] : [{ key: scene.key, average: scene.average, votes: scene.votes }])),
  };
}

/** The per-scene score of each round of a run («Scene · round 1 · round 2 · round 3»): the data of the run page's table. */
export interface ScriptSceneTable {
  keys: string[];
  rounds: Array<{ round: number; readers: number | null; director: number | null; scenes: Record<string, number | null> }>;
}

export function scriptSceneTable(state: Pick<EditorialRunState, "config" | "rounds">): ScriptSceneTable {
  const rounds = (state.rounds ?? []).filter((entry) => entry.judgements.some((judgement) => judgement.kind === "reading" && judgement.scenes?.length));
  const keys = [...new Set(rounds.flatMap((entry) => sceneVotes(entry.judgements).map((scene) => scene.key)))];
  return {
    keys,
    rounds: rounds.map((entry) => {
      const votes = new Map(sceneVotes(entry.judgements).map((scene) => [scene.key, scene.average]));
      const score = scriptRunScore(state, entry.round);
      return { round: entry.round, readers: score?.readers?.average ?? null, director: score?.director ?? null, scenes: Object.fromEntries(keys.map((key) => [key, votes.get(key) ?? null])) };
    }),
  };
}
