/**
 * What the voice says besides the answer: the line for a tool that starts, the notes about what was left out of the reading.
 * Pure. Nothing here is a sentence in a language: every line is a key (and parameters) that the UI translates when it speaks.
 */
import type { Omission } from "./sentenceSegmenter";

export interface NarrationLine {
  /** Language-neutral i18n key, e.g. `voice.omitted.code`, `voice.narrate.tool`. */
  key: string;
  params?: Record<string, string | number>;
}

export const OMISSION_KEYS: Record<Omission, string> = {
  code: "voice.omitted.code",
  link: "voice.omitted.link",
  table: "voice.omitted.table",
};

export const TOOL_NARRATION_KEY = "voice.narrate.tool";

/** The notes for what a clip lost to the cleaning, once per kind per turn (`told` is the set of what was already said; it is updated). */
export function omissionNotes(omitted: readonly Omission[], told: Set<Omission>): NarrationLine[] {
  const notes: NarrationLine[] = [];
  for (const what of omitted) {
    if (told.has(what)) continue;
    told.add(what);
    notes.push({ key: OMISSION_KEYS[what] });
  }
  return notes;
}

export interface NarrationClock {
  now(): number;
}

export interface NarrationOptions {
  clock: NarrationClock;
  /** At most one narration line per this long (default 4 s). */
  minGapMs?: number;
  /** A tool running this long asks for a `tool` waiting phrase (default 6 s). */
  longToolMs?: number;
}

export interface NarrationPolicy {
  /** A new round of the model starts (a new `copilot_turn` call): the previous round's narration no longer covers its tools. */
  startRound(): void;
  /** The model said, in this round, what it is doing (its `spoken`): no templated line is needed for the round's tools. */
  roundSpoke(): void;
  /** A tool starts. Returns the line to say, or null (the round already narrated, same tool twice, or too soon after the last line). */
  toolStart(toolId: string): NarrationLine | null;
  toolEnd(toolId: string): void;
  /** True once per tool when it has been running longer than `longToolMs`: time for a `tool` waiting phrase. */
  longToolDue(): boolean;
  /** Tools running right now and not narrated by the model (what the phrase scheduler's `tool` state needs). */
  runningTool(): { since: number; narrated: boolean } | null;
}

export function createNarrationPolicy(options: NarrationOptions): NarrationPolicy {
  const minGap = options.minGapMs ?? 4000;
  const longTool = options.longToolMs ?? 6000;
  const clock = options.clock;
  const told = new Set<string>();
  const running = new Map<string, { since: number; long: boolean }>();
  let spoke = false;
  let lastLineAt: number | null = null;

  return {
    startRound() {
      spoke = false;
    },
    roundSpoke() {
      spoke = true;
    },
    toolStart(toolId) {
      const now = clock.now();
      if (!running.has(toolId)) running.set(toolId, { since: now, long: false });
      if (spoke || told.has(toolId)) return null;
      if (lastLineAt !== null && now - lastLineAt < minGap) return null;
      told.add(toolId);
      lastLineAt = now;
      return { key: TOOL_NARRATION_KEY, params: { tool: toolId } };
    },
    toolEnd(toolId) {
      running.delete(toolId);
    },
    longToolDue() {
      const now = clock.now();
      for (const state of running.values()) {
        if (!state.long && now - state.since >= longTool) {
          state.long = true;
          return true;
        }
      }
      return false;
    },
    runningTool() {
      let oldest: number | null = null;
      for (const state of running.values()) if (oldest === null || state.since < oldest) oldest = state.since;
      return oldest === null ? null : { since: oldest, narrated: spoke };
    },
  };
}
