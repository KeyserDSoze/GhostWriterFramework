import { describe, expect, it } from "vitest";
import { OMISSION_KEYS, TOOL_NARRATION_KEY, createNarrationPolicy, omissionNotes } from "@/assistant/voice/narration";
import type { Omission } from "@/assistant/voice/sentenceSegmenter";

describe("omission notes", () => {
  it("returns a language-neutral key per kind, once per turn", () => {
    const told = new Set<Omission>();
    expect(omissionNotes(["code", "link"], told)).toEqual([{ key: "voice.omitted.code" }, { key: "voice.omitted.link" }]);
    expect(omissionNotes(["code", "table"], told)).toEqual([{ key: "voice.omitted.table" }]);
    expect(omissionNotes(["code", "link", "table"], told)).toEqual([]);
    expect(omissionNotes([], told)).toEqual([]);
  });

  it("the keys are keys, never sentences", () => {
    for (const key of Object.values(OMISSION_KEYS)) expect(key).toMatch(/^voice\.[a-z]+\.[a-z]+$/);
    expect(TOOL_NARRATION_KEY).toMatch(/^voice\./);
  });
});

function setup() {
  let now = 0;
  const policy = createNarrationPolicy({ clock: { now: () => now } });
  return { policy, at: (value: number) => (now = value) };
}

describe("narration policy", () => {
  it("says what a tool is doing when the model did not", () => {
    const { policy } = setup();
    expect(policy.toolStart("read-chapter")).toEqual({ key: TOOL_NARRATION_KEY, params: { tool: "read-chapter" } });
  });

  it("stays quiet for the tools of a round the model narrated, and speaks again in a later round", () => {
    const { policy, at } = setup();
    policy.startRound();
    policy.roundSpoke();
    expect(policy.toolStart("a")).toBeNull();
    at(10_000);
    policy.startRound();
    expect(policy.toolStart("b")).not.toBeNull();
  });

  it("says each tool once", () => {
    const { policy, at } = setup();
    expect(policy.toolStart("a")).not.toBeNull();
    at(10_000);
    expect(policy.toolStart("a")).toBeNull();
  });

  it("never more than one line per 4 s, and a tool that was too soon can still be told later", () => {
    const { policy, at } = setup();
    expect(policy.toolStart("a")).not.toBeNull();
    at(3999);
    expect(policy.toolStart("b")).toBeNull();
    at(4000);
    expect(policy.toolStart("b")).not.toBeNull();
  });

  it("asks for a tool phrase once per tool after 6 s", () => {
    const { policy, at } = setup();
    policy.toolStart("a");
    at(5999);
    expect(policy.longToolDue()).toBe(false);
    at(6000);
    expect(policy.longToolDue()).toBe(true);
    expect(policy.longToolDue()).toBe(false);
    policy.toolEnd("a");
    at(20_000);
    expect(policy.longToolDue()).toBe(false);
  });

  it("a second tool running long is a new reason", () => {
    const { policy, at } = setup();
    policy.toolStart("a");
    at(6000);
    expect(policy.longToolDue()).toBe(true);
    policy.toolStart("b");
    at(12_000);
    expect(policy.longToolDue()).toBe(true);
    expect(policy.longToolDue()).toBe(false);
  });

  it("reports the oldest running tool and whether the round narrated it", () => {
    const { policy, at } = setup();
    expect(policy.runningTool()).toBeNull();
    at(100);
    policy.toolStart("a");
    at(500);
    policy.toolStart("b");
    expect(policy.runningTool()).toEqual({ since: 100, narrated: false });
    policy.roundSpoke();
    expect(policy.runningTool()).toEqual({ since: 100, narrated: true });
    policy.toolEnd("a");
    expect(policy.runningTool()).toEqual({ since: 500, narrated: true });
    policy.toolEnd("b");
    expect(policy.runningTool()).toBeNull();
  });

  it("honours custom gaps", () => {
    let now = 0;
    const policy = createNarrationPolicy({ clock: { now: () => now }, minGapMs: 10, longToolMs: 20 });
    policy.toolStart("a");
    now = 10;
    expect(policy.toolStart("b")).not.toBeNull();
    now = 25;
    expect(policy.longToolDue()).toBe(true);
  });
});
