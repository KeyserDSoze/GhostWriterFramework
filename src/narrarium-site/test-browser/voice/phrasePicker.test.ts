import { describe, expect, it } from "vitest";
import { DEFAULT_PHRASE_POLICY, createPhrasePicker, decidePhrase, mulberry32, type PhraseBags, type PhraseKind, type PhraseRef, type PhraseTurnState } from "@/assistant/voice/phrasePicker";

const TONES = ["warm", "dry", "cheeky"] as const;
const make = (prefix: string, count: number, tones: readonly PhraseRef["tone"][] = TONES): PhraseRef[] =>
  Array.from({ length: count }, (_, index) => ({ id: `${prefix}${index + 1}`, tone: tones[index % tones.length] }));

const BAGS: PhraseBags = { wait: make("w", 8), still: make("s", 6), tool: make("t", 7), decide: make("d", 5) };
const KINDS: PhraseKind[] = ["wait", "still", "tool", "decide"];
const ALL_IDS = KINDS.flatMap((kind) => BAGS[kind]!.map((phrase) => phrase.id));

describe("mulberry32", () => {
  it("is deterministic for a seed and in [0, 1)", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const values = Array.from({ length: 50 }, () => a());
    expect(values).toEqual(Array.from({ length: 50 }, () => b()));
    for (const value of values) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
    expect(values).not.toEqual(Array.from({ length: 50 }, mulberry32(43)));
  });
});

describe("phrase picker", () => {
  it("is deterministic with a seeded RNG", () => {
    const run = (seed: number) => {
      const picker = createPhrasePicker(BAGS, mulberry32(seed));
      return Array.from({ length: 60 }, (_, index) => picker.pick(KINDS[index % 4])?.id);
    };
    expect(run(7)).toEqual(run(7));
    expect(run(7)).not.toEqual(run(8));
  });

  it("never repeats a phrase twice in a row, across kinds and bag refills, over 1000 draws and many seeds", () => {
    for (let seed = 1; seed <= 25; seed += 1) {
      const picker = createPhrasePicker(BAGS, mulberry32(seed));
      const pickKind = mulberry32(seed * 31);
      let previous: string | null = null;
      for (let draw = 0; draw < 1000; draw += 1) {
        const phrase = picker.pick(KINDS[Math.floor(pickKind() * 4)]);
        expect(phrase).not.toBeNull();
        expect(phrase!.id).not.toBe(previous);
        previous = phrase!.id;
      }
    }
  });

  it("uses every phrase of a kind before repeating one (bag coverage)", () => {
    for (const kind of KINDS) {
      const bag = BAGS[kind]!;
      const picker = createPhrasePicker(BAGS, mulberry32(3));
      for (let round = 0; round < 5; round += 1) {
        const ids = Array.from({ length: bag.length }, () => picker.pick(kind)!.id);
        expect([...ids].sort()).toEqual(bag.map((phrase) => phrase.id).sort());
      }
    }
  });

  it("over 1000 mixed draws every phrase is used", () => {
    const picker = createPhrasePicker(BAGS, mulberry32(11));
    const seen = new Set<string>();
    for (let draw = 0; draw < 1000; draw += 1) seen.add(picker.pick(KINDS[draw % 4])!.id);
    expect([...seen].sort()).toEqual([...ALL_IDS].sort());
  });

  it("the last one of a bag is never the first of the next", () => {
    const picker = createPhrasePicker({ wait: make("w", 2) }, mulberry32(5));
    const ids = Array.from({ length: 40 }, () => picker.pick("wait")!.id);
    for (let index = 1; index < ids.length; index += 1) expect(ids[index]).not.toBe(ids[index - 1]);
  });

  it("does not use the same tone three times in a row while another tone is there", () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const picker = createPhrasePicker({ wait: make("w", 9, ["cheeky", "cheeky", "cheeky", "cheeky", "warm", "dry"]) }, mulberry32(seed));
      const tones = Array.from({ length: 9 }, () => picker.pick("wait")!.tone);
      for (let index = 2; index < tones.length; index += 1) {
        const remainingOther = tones.slice(index).some((tone) => tone !== tones[index]);
        if (tones[index] === tones[index - 1] && tones[index] === tones[index - 2]) expect(remainingOther).toBe(false);
      }
    }
  });

  it("a bag of one repeats (nothing else to say) and a missing kind gives null", () => {
    const picker = createPhrasePicker({ wait: [{ id: "w1", tone: "warm" }], still: [] }, mulberry32(1));
    expect(picker.pick("wait")!.id).toBe("w1");
    expect(picker.pick("wait")!.id).toBe("w1");
    expect(picker.pick("still")).toBeNull();
    expect(picker.pick("tool")).toBeNull();
  });

  it("falls back to the head of the bag when nothing else is possible", () => {
    const picker = createPhrasePicker({ wait: [{ id: "a", tone: "dry" }, { id: "a", tone: "dry" }] }, mulberry32(1));
    expect(picker.pick("wait")!.id).toBe("a");
    expect(picker.pick("wait")!.id).toBe("a");
  });
});

const state = (patch: Partial<PhraseTurnState> = {}): PhraseTurnState => ({
  now: 0,
  sentAt: 0,
  spoken: 0,
  lastPhraseAt: null,
  realAudio: false,
  tool: null,
  decision: false,
  ...patch,
});

describe("phrase decision", () => {
  it("the first phrase waits 700 ms after the request was sent", () => {
    expect(decidePhrase(state({ now: 0 }))).toEqual({ kind: null, retryInMs: 700 });
    expect(decidePhrase(state({ now: 699 }))).toEqual({ kind: null, retryInMs: 1 });
    expect(decidePhrase(state({ now: 700 }))).toEqual({ kind: "wait", retryInMs: null });
  });

  it("later phrases are `still`, 8 s after the previous one", () => {
    expect(decidePhrase(state({ now: 5000, lastPhraseAt: 700, spoken: 1 }))).toEqual({ kind: null, retryInMs: 3700 });
    expect(decidePhrase(state({ now: 8700, lastPhraseAt: 700, spoken: 1 }))).toEqual({ kind: "still", retryInMs: null });
  });

  it("never more than three per turn", () => {
    expect(decidePhrase(state({ now: 99_999, lastPhraseAt: 0, spoken: 3 }))).toEqual({ kind: null, retryInMs: null });
    expect(decidePhrase(state({ now: 99_999, lastPhraseAt: 0, spoken: 2 })).kind).toBe("still");
  });

  it("never over a real clip", () => {
    expect(decidePhrase(state({ now: 99_999, realAudio: true }))).toEqual({ kind: null, retryInMs: null });
  });

  it("a tool running 1.5 s without narration earns a tool phrase, still respecting the first delay and the minimum gap", () => {
    expect(decidePhrase(state({ now: 1000, tool: { since: 0, narrated: false } }))).toEqual({ kind: null, retryInMs: 500 });
    expect(decidePhrase(state({ now: 1500, tool: { since: 0, narrated: false } }))).toEqual({ kind: "tool", retryInMs: null });
    expect(decidePhrase(state({ now: 3000, sentAt: 0, tool: { since: 2900, narrated: false } }))).toEqual({ kind: null, retryInMs: 1400 });
    expect(decidePhrase(state({ now: 5000, lastPhraseAt: 1000, spoken: 1, tool: { since: 0, narrated: false } }))).toEqual({ kind: null, retryInMs: 2000 });
    expect(decidePhrase(state({ now: 7000, lastPhraseAt: 1000, spoken: 1, tool: { since: 0, narrated: false } })).kind).toBe("tool");
  });

  it("a narrated tool does not earn a tool phrase", () => {
    expect(decidePhrase(state({ now: 5000, tool: { since: 0, narrated: true } })).kind).toBe("wait");
  });

  it("a decision turn says `decide` instead of `wait`/`still`", () => {
    expect(decidePhrase(state({ now: 800, decision: true })).kind).toBe("decide");
    expect(decidePhrase(state({ now: 9000, decision: true, lastPhraseAt: 800, spoken: 1 })).kind).toBe("decide");
  });

  it("honours a custom policy", () => {
    const policy = { ...DEFAULT_PHRASE_POLICY, firstDelayMs: 100, maxPerTurn: 1 };
    expect(decidePhrase(state({ now: 100 }), policy).kind).toBe("wait");
    expect(decidePhrase(state({ now: 200, spoken: 1, lastPhraseAt: 100 }), policy).kind).toBeNull();
  });
});
