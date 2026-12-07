import { describe, expect, it } from "vitest";
import { createAutopilotState, serializeBibleThemes, serializeBibleWorld, type AutopilotState } from "narrarium-engine";
import { BIBLE_ACCORDIONS, BIBLE_ANCHORS, bibleNext, bibleSummary, composeBible, worldEntries, type BibleSummary } from "@/outline/bibleModel";

const at = new Date("2026-11-26T10:00:00.000Z");

function stateWith(patch: Partial<AutopilotState>): AutopilotState {
  return { ...createAutopilotState(at), ...patch };
}

describe("the Bible composed from the book's files", () => {
  const files = [
    { path: "characters/mira-vale.md", content: "---\ntype: character\nname: Mira Vale\nstory_role: protagonist\narc: From silence to voice\ndesires:\n  - The truth\n---\n\n# Mira Vale\n\nA stubborn young glassmaker.", hash: "c1" },
    { path: "characters/orrin-hale.md", content: "---\ntype: character\nname: Orrin Hale\n---\n\n# Orrin Hale\n\nThe harbor master.", hash: "c2" },
    { path: "locations/glass-harbor.md", content: "---\ntype: location\nname: Glass Harbor\natmosphere: Cold light\n---\n\n# Glass Harbor\n\nA town of workshops.", hash: "l1" },
    { path: "items/the-ledger.md", content: "---\ntype: item\nname: The Ledger\nsignificance: It proves the lie\n---\n", hash: "i1" },
    { path: "secrets/the-wall.md", content: "---\ntype: secret\ntitle: The Wall Is Failing\nholders:\n  - character:orrin-hale\nclues:\n  - chapter: 1\n    note: Salt in the cellar\nlearned_by:\n  - character: character:mira-vale\n    chapter: 3\n---\n\n# The Wall Is Failing\n\nThe sea wall cracked years ago.", hash: "s1" },
    { path: "secrets/the-letter.md", content: "---\ntype: secret\ntitle: The Letter\n---\n\nNobody read it.", hash: "s2" },
    { path: "bible/themes.md", content: serializeBibleThemes({ themes: ["truth"], tone: "Tense" }), hash: "b1" },
    { path: "story-design.md", content: "---\ntype: note\n---\n\n# Story Design\n\nThree movements.", hash: "" },
  ];
  const entries = [
    { number: 1, path: "outline/chapters/001.md", title: "One", body: "", origin: "autopilot" as const, contentDigest: "", intact: true, frontmatter: {}, design: { goal: "g", pov: ["Mira"], events: ["e"], ending: "x", characters: ["Tobias"] } },
    { number: 2, path: "outline/chapters/002.md", title: "Two", body: "", origin: "autopilot" as const, contentDigest: "", intact: true, frontmatter: {}, design: { goal: "g", reveals: ["The Wall Is Failing"], pov: ["Mira"] } },
  ];
  const state = stateWith({ concept: { done: true, generated: true, secrets: [{ slug: "the-wall", title: "The Wall Is Failing", revealChapter: 2 }] } });

  it("reads the cast, the world, the secrets with their ledger and the reveal the plan gives them, and the findings of the checks", () => {
    const data = composeBible({ files, entries, state });
    expect(data.canon.characters.map((entry) => entry.name)).toEqual(["Mira Vale", "Orrin Hale"]);
    expect(data.canon.characters[0].facts).toEqual([{ key: "story_role", value: "protagonist" }, { key: "arc", value: "From silence to voice" }, { key: "desires", value: "The truth" }]);
    expect(data.canon.characters[0].summary).toBe("A stubborn young glassmaker.");
    expect(worldEntries(data)).toBe(2);
    expect(data.themes).toEqual({ themes: ["truth"], tone: "Tense", audience: "", notes: "" });
    expect(data.storyDesign).toContain("Three movements.");
    expect(data.secrets.map((secret) => [secret.slug, secret.revealChapter, secret.planned])).toEqual([["the-wall", 2, true], ["the-letter", undefined, false]]);
    expect(data.secrets[0].ledger.clues).toEqual([{ chapter: 1, note: "Salt in the cellar" }]);
    const codes = data.findings.map((finding) => `${finding.code}:${finding.chapter ?? finding.secret?.slug}`);
    expect(codes).toEqual(expect.arrayContaining(["reveal-missing:the-letter", "knowledge-before-learning:2", "unknown-character:1", "design-incomplete:2"]));
  });
});

describe("the figures of the Bible and the one thing it suggests next", () => {
  const empty: BibleSummary = {
    constitution: { binding: 0, proposals: 0, readable: true },
    decisions: { total: 0, locked: 0, open: 0, questions: 0 },
    shape: { themes: 0, tone: false, audience: false, rules: 0 },
    canon: { characters: 0, places: 0, factions: 0, items: 0 },
    secrets: { total: 0, unplaced: 0 },
    threads: 0,
    timeline: { events: 0, warnings: 0 },
    guidelines: 0,
    checks: { warnings: 0, info: 0 },
  };

  it("counts what each part holds: the locked decisions and the open ones, the questions still open, the secrets without a chapter, the warnings of the events", () => {
    const data = composeBible({
      files: [
        { path: "bible/decisions.md", hash: "d", content: "---\ntype: bible\nid: bible:decisions\nschema_version: 1\ndecisions:\n  - { id: d-001, date: 2026-11-26, decision: A, by: author, status: locked }\n  - { id: d-002, date: 2026-11-26, decision: B, by: author, status: open }\n  - { id: d-003, date: 2026-11-26, decision: C, by: author, status: open }\nquestions:\n  - { id: q-001, question: Who?, by: director, date: 2026-11-27 }\n  - { id: q-002, question: Why?, by: director, date: 2026-11-27, status: answered, answer: Because }\n---\n" },
        { path: "bible/world.md", hash: "w", content: serializeBibleWorld({ rules: ["Glass remembers", "No magic"] }) },
        { path: "bible/themes.md", hash: "t", content: serializeBibleThemes({ themes: ["truth", "grief"], tone: "Tense" }) },
        { path: "secrets/the-letter.md", hash: "s", content: "---\ntype: secret\ntitle: The Letter\n---\n\nNobody read it." },
        { path: "guidelines/voice.md", hash: "g", content: "---\ntype: guideline\ntitle: Voice\n---\n\nPlain." },
        { path: "bible/threads.md", hash: "h", content: "---\ntype: bible\nid: bible:threads\nschema_version: 2\nthreads:\n  - id: t-001\n    title: Lamp\n    status: open\n    points: []\n---\n" },
      ],
      entries: [],
      state: null,
    });
    const summary = bibleSummary(data, { binding: 3, proposals: 1, readable: true });
    expect(summary.constitution).toEqual({ binding: 3, proposals: 1, readable: true });
    expect(summary.decisions).toEqual({ total: 3, locked: 1, open: 2, questions: 1 });
    expect(summary.shape).toEqual({ themes: 2, tone: true, audience: false, rules: 2 });
    expect(summary.secrets).toEqual({ total: 1, unplaced: 1 });
    expect(summary.guidelines).toBe(1);
    expect(summary.threads).toBe(1);
    expect(summary.checks.warnings).toBeGreaterThan(0);
  });

  it("suggests the proposals first, then the questions, then the warnings, then a first constitution, and nothing when nothing waits", () => {
    expect(bibleNext({ ...empty, constitution: { binding: 1, proposals: 2, readable: true }, decisions: { ...empty.decisions, questions: 3 }, checks: { warnings: 4, info: 0 } })).toEqual({ kind: "proposals", count: 2, target: "constitution" });
    expect(bibleNext({ ...empty, constitution: { binding: 1, proposals: 0, readable: true }, decisions: { ...empty.decisions, questions: 3 }, checks: { warnings: 4, info: 0 } })).toEqual({ kind: "questions", count: 3, target: "decisions" });
    expect(bibleNext({ ...empty, constitution: { binding: 1, proposals: 0, readable: true }, checks: { warnings: 4, info: 9 } })).toEqual({ kind: "warnings", count: 4, target: "checks" });
    expect(bibleNext(empty)).toEqual({ kind: "start", count: 0, target: "constitution" });
    expect(bibleNext({ ...empty, constitution: { binding: 1, proposals: 0, readable: true }, checks: { warnings: 0, info: 9 } })).toEqual({ kind: "none", count: 0 });
  });

  it("opens, for every anchor, only parts that exist: the accordions are the nine of the Bible, and an anchor's own id ends its chain", () => {
    const accordions = new Set(BIBLE_ACCORDIONS.map((key) => `bible-${key}`));
    for (const [anchor, chain] of Object.entries(BIBLE_ANCHORS)) {
      expect(accordions.has(chain[0]), anchor).toBe(true);
      expect(chain.length, anchor).toBeLessThanOrEqual(2);
    }
    // The anchors that the autopilot's links and the book's files already use keep working.
    for (const anchor of ["bible-premise", "bible-decisions", "bible-themes", "bible-world", "bible-threads", "bible-guidelines"]) expect(BIBLE_ANCHORS[anchor], anchor).toBeDefined();
  });
});
