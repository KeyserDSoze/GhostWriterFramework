/**
 * Waiting phrases: which one to say (a shuffle-bag that never repeats), and when (a pure decision from the state of the turn).
 * Pure: the texts live in the locale files; this module only deals in ids, kinds and tones. The RNG is injected so every run can be replayed.
 */

export type PhraseKind = "wait" | "still" | "tool" | "decide";
export type PhraseTone = "warm" | "dry" | "cheeky";

export interface PhraseRef {
  /** Unique across kinds and across languages (`w1`, `s3`, `t5`, `d2`). */
  id: string;
  tone: PhraseTone;
}

export type PhraseBags = Partial<Record<PhraseKind, readonly PhraseRef[]>>;
export type Rng = () => number;

/** A small seedable generator (mulberry32): the same seed gives the same sequence. */
export function mulberry32(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PhrasePicker {
  /** The next phrase of the kind, or null when the kind has none. Never the one drawn just before (across kinds), unless it is the only one there is. */
  pick(kind: PhraseKind): PhraseRef | null;
}

function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(rng() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

/**
 * Draws without replacement from a shuffled bag per kind, refilling when it is empty. The phrase drawn last is never drawn again right after
 * (also when the bag was refilled), and the same tone is not drawn three times in a row while another tone is available.
 */
export function createPhrasePicker(bags: PhraseBags, rng: Rng): PhrasePicker {
  const remaining = new Map<PhraseKind, PhraseRef[]>();
  let lastId: string | null = null;
  const lastTones: PhraseTone[] = [];

  const sameToneTwice = (tone: PhraseTone): boolean => lastTones.length >= 2 && lastTones[0] === tone && lastTones[1] === tone;

  return {
    pick(kind) {
      const bag = bags[kind];
      if (!bag || bag.length === 0) return null;
      let queue = remaining.get(kind);
      if (!queue || queue.length === 0) {
        queue = shuffle(bag, rng);
        remaining.set(kind, queue);
      }
      let index = queue.findIndex((phrase) => phrase.id !== lastId && !sameToneTwice(phrase.tone));
      if (index < 0) index = queue.findIndex((phrase) => phrase.id !== lastId);
      if (index < 0) index = 0;
      const [phrase] = queue.splice(index, 1);
      lastId = phrase.id;
      lastTones.unshift(phrase.tone);
      lastTones.length = Math.min(lastTones.length, 2);
      return phrase;
    },
  };
}

export interface PhrasePolicy {
  /** Silence after the request was sent before the first phrase. */
  firstDelayMs: number;
  /** Between the first phrase and the next ones. */
  stillGapMs: number;
  /** Never closer than this, whatever the kind. */
  minGapMs: number;
  /** A tool running this long without narration earns a `tool` phrase. */
  toolAfterMs: number;
  /** Phrases per turn. */
  maxPerTurn: number;
}

export const DEFAULT_PHRASE_POLICY: PhrasePolicy = { firstDelayMs: 700, stillGapMs: 8000, minGapMs: 6000, toolAfterMs: 1500, maxPerTurn: 3 };

export interface PhraseTurnState {
  now: number;
  /** When the request was sent to the model. */
  sentAt: number;
  /** Phrases already said this turn. */
  spoken: number;
  lastPhraseAt: number | null;
  /** A real clip is playing or ready: phrases are never said over it. */
  realAudio: boolean;
  /** A tool is running; `narrated` when the model or the narration policy already said what it does. */
  tool: { since: number; narrated: boolean } | null;
  /** The turn ends with a choice for the author (only said while the first real clip is late). */
  decision: boolean;
}

export interface PhraseDecision {
  /** The kind to say right now, or null. */
  kind: PhraseKind | null;
  /** When to ask again (ms from `now`); null when only an event (a clip ending, a tool starting) can change the answer. */
  retryInMs: number | null;
}

/** What to say now: the kind of phrase (or none) and when to look again. */
export function decidePhrase(state: PhraseTurnState, policy: PhrasePolicy = DEFAULT_PHRASE_POLICY): PhraseDecision {
  if (state.spoken >= policy.maxPerTurn || state.realAudio) return { kind: null, retryInMs: null };
  const first = state.lastPhraseAt === null;
  const afterFirst = first ? state.sentAt + policy.firstDelayMs : state.lastPhraseAt! + policy.minGapMs;
  let kind: PhraseKind;
  let due: number;
  if (state.tool && !state.tool.narrated) {
    kind = "tool";
    due = Math.max(state.tool.since + policy.toolAfterMs, afterFirst);
  } else {
    kind = state.decision ? "decide" : first ? "wait" : "still";
    due = first ? afterFirst : Math.max(state.lastPhraseAt! + policy.stillGapMs, afterFirst);
  }
  return state.now >= due ? { kind, retryInMs: null } : { kind: null, retryInMs: due - state.now };
}
