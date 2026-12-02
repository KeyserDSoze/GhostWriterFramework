import test from "node:test";
import assert from "node:assert/strict";
import { scriptGhostwriterBrief, scriptForReaders } from "../dist/script/index.js";

// The brief of a Script lives in the core (`narrarium/script`), so that every host — the engine, the personal server, the legacy MCP — sends the
// same safe direction (F-S2, F-S6). The readers' view of a Script (B14) shows the direction of the scene and nothing of what only the writer may
// know: no truth, no hidden subtext, no comment or note, no spoiler guard that would tell a reader a secret exists.

const SCRIPT = [
  "# COMMENT-SECRET-1 the keeper is Mira's father",
  "@scene_goal{Reach the lamp room}",
  "@pov{character:mira}",
  "{section title=\"The stairs\" time=\"night\"",
  "  [action] Mira climbs the stairs.",
  "  {dialogue speakers=\"character:mira character:keeper\" aim=\"make him talk\"",
  "    [line speaker=character:keeper exact=true] The lamp never sleeps.",
  "  }",
  "  {secret ref=secret:the-keeper mode=protect",
  "    [surface] The keeper avoids her eyes.",
  "    [truth] SECRET-TRUTH-7731 the keeper built the lighthouse to hide a debt.",
  "    [dialogue_hidden] HIDDEN-SUBTEXT-99 they speak of the debt",
  "    [tell] BLOCK-IN-SECRET-8 the ledger is under the stairs",
  "    [forbidden] lighthouse debt; ledger",
  "  }",
  "  [knowledge who=character:mira state=suspects about=secret:the-keeper] KNOWLEDGE-SECRET-3 that he owes money",
  "  [note] NOTE-SECRET-2 check the tide tables",
  "  {contract",
  "    [must_not] MUSTNOT-SECRET-6 Nobody says the word debt.",
  "  }",
  "}",
  "@state_change{secret:the-keeper status=CONTINUITY-SECRET-5}",
  "@var{door.state=open}",
].join("\n");

const PRIVATE = ["SECRET-TRUTH-7731", "HIDDEN-SUBTEXT-99", "COMMENT-SECRET-1", "NOTE-SECRET-2", "KNOWLEDGE-SECRET-3", "CONTINUITY-SECRET-5", "BLOCK-IN-SECRET-8", "door.state"];

test("the core gives the Ghostwriter's brief: a secret the reader may not know is a constraint, never its truth", () => {
  const brief = scriptGhostwriterBrief({ text: SCRIPT, chapterNumber: 2, secrets: [{ ref: "secret:the-keeper", revealIn: 5 }] });
  for (const marker of PRIVATE) assert.ok(!brief.text.includes(marker), `${marker} must not reach the Ghostwriter`);
  assert.match(brief.text, /secret:the-keeper \(protect\): HIDDEN until chapter 5/);
  assert.match(brief.text, /Never write: lighthouse debt; ledger/);
  assert.match(brief.text, /Mira climbs the stairs\./);
  assert.ok(brief.withheld.some((entry) => entry.what === "truth"));
});

test("the readers' view of a Script shows the direction of the scene and nothing of its secrets", () => {
  const view = scriptForReaders(SCRIPT);
  for (const marker of [...PRIVATE, "MUSTNOT-SECRET-6", "secret:the-keeper", "Never write", "HIDDEN"]) assert.ok(!view.includes(marker), `${marker} must not reach a reader`);
  assert.match(view, /Mira climbs the stairs\./);
  assert.match(view, /The lamp never sleeps\./);
  assert.match(view, /Reach the lamp room/);
  assert.doesNotMatch(view, /write them as they are|line to write freely/i, "the readers are not told how to write");
});

test("a scene that reveals its secret shows the reader what the scene reveals, and still no note or comment", () => {
  const revealing = [
    "# COMMENT-SECRET-1",
    "{secret ref=secret:the-keeper mode=reveal",
    "  [reveal] The keeper confesses the debt.",
    "  [truth] The keeper built the lighthouse to hide a debt.",
    "  [tell] Mira hears the confession.",
    "}",
    "[note] NOTE-SECRET-2",
  ].join("\n");
  const view = scriptForReaders(revealing);
  assert.match(view, /Mira hears the confession\./);
  assert.match(view, /The keeper confesses the debt\./);
  assert.ok(!view.includes("NOTE-SECRET-2") && !view.includes("COMMENT-SECRET-1"));
});
