import test from "node:test";
import assert from "node:assert/strict";
import * as script from "../dist/script/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

// F-S2: what the Ghostwriter receives of a Script is what the scene may know. The truth of a secret the reader may not know yet, what a dialogue
// hides about it, the author's comments and notes never leave the book: the secret is framed as a constraint (its name, «hidden until chapter N»,
// what the page may show, the words never to write), as the engine's spoiler rules do for the writer elsewhere. Once the reader may know it, or the
// scene reveals it at its time, the truth is given.

const SCRIPT = [
  "# COMMENT-SECRET-1 the keeper is Mira's father",
  "@scene_goal{Reach the lamp room}",
  "@pov{character:mira}",
  "@tone{cold}",
  "{section title=\"The stairs\" time=\"night\"",
  "  [action] Mira climbs the stairs.",
  "  {dialogue speakers=\"character:mira character:keeper\" aim=\"make him talk\"",
  "    [line speaker=character:keeper exact=true] The lamp never sleeps.",
  "    [line speaker=character:mira subtext=\"she doubts him\"] Why are you still here?",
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
  "    [must locked=true] Mira reaches the lamp room.",
  "    [must_not] Nobody says the word debt.",
  "  }",
  "}",
  "@secret{secret:the-storm mode=seed}",
  "@writer_truth{V2-TRUTH-4242 the storm was summoned}",
  "@reader_surface{The wind rises.}",
  "@allowed_clue{the barometer falls}",
  "@forbidden_on_page{summoned}",
  "@end_secret{}",
  "@state_change{secret:the-keeper status=CONTINUITY-SECRET-5}",
  "@open_loop{Who lit the lamp?}",
  "@var{door.state=open}",
].join("\n");

const SECRETS = [{ ref: "secret:the-keeper", revealIn: "chapter:005-the-debt" }, { ref: "secret:the-storm", knownFrom: 3 }];
const CHAPTERS = { "005-the-debt": 5 };
const PRIVATE = ["SECRET-TRUTH-7731", "HIDDEN-SUBTEXT-99", "V2-TRUTH-4242", "COMMENT-SECRET-1", "NOTE-SECRET-2", "KNOWLEDGE-SECRET-3", "CONTINUITY-SECRET-5", "BLOCK-IN-SECRET-8", "door.state"];

test("F-S2: before its reveal, a secret's truth, what the dialogue hides about it, comments and notes are not sent; the secret is a constraint", () => {
  const brief = script.scriptGhostwriterBrief({ text: SCRIPT, chapterNumber: 2, secrets: SECRETS, chapterNumbers: CHAPTERS, names: { "character:mira": "Mira", "character:keeper": "The keeper" } });
  for (const marker of PRIVATE) assert.ok(!brief.text.includes(marker), `${marker} leaked:\n${brief.text}`);
  for (const expected of ["Reach the lamp room", "Point of view: Mira", "Mira climbs the stairs.", "EXACT", "The lamp never sleeps.", "Why are you still here?", "The keeper avoids her eyes.", "HIDDEN until chapter 5", "Never write: lighthouse debt; ledger", "the barometer falls", "MUST (locked): Mira reaches the lamp room.", "MUST NOT: Nobody says the word debt.", "Who lit the lamp?", "night"]) {
    assert.ok(brief.text.includes(expected), `${expected} missing:\n${brief.text}`);
  }
  assert.deepEqual(brief.secrets.map((secret) => [secret.ref, secret.state]), [["secret:the-keeper", "hidden"], ["secret:the-storm", "hidden"]]);
  const withheld = brief.withheld.map((item) => `${item.what}:${item.ref ?? ""}`);
  for (const item of ["truth:secret:the-keeper", "dialogue-hidden:secret:the-keeper", "block:secret:the-keeper", "knowledge:secret:the-keeper", "comment:", "note:", "truth:secret:the-storm", "continuity:secret:the-keeper"]) assert.ok(withheld.includes(item), `${item} not reported: ${withheld.join(", ")}`);
  assert.deepEqual(brief.forbidden.sort(), ["ledger", "lighthouse debt", "summoned"]);
});

test("F-S2: the truth is given when the reader may know it: revealed in this scene at its threshold, or before this chapter", () => {
  const revealing = SCRIPT.replace("mode=protect", "mode=reveal").replace("[surface] The keeper", "[reveal] He owes the town.\n    [surface] The keeper");
  const here = script.scriptGhostwriterBrief({ text: revealing, chapterNumber: 5, secrets: SECRETS, chapterNumbers: CHAPTERS });
  assert.ok(here.text.includes("SECRET-TRUTH-7731"), here.text);
  assert.ok(here.text.includes("He owes the town."));
  assert.equal(here.secrets[0].state, "here");
  const later = script.scriptGhostwriterBrief({ text: SCRIPT, chapterNumber: 6, secrets: SECRETS, chapterNumbers: CHAPTERS });
  assert.ok(later.text.includes("SECRET-TRUTH-7731"));
  assert.ok(later.text.includes("V2-TRUTH-4242"), "known from chapter 3");
  assert.equal(later.secrets[0].state, "revealed");
  for (const marker of ["COMMENT-SECRET-1", "NOTE-SECRET-2", "door.state"]) assert.ok(!later.text.includes(marker), marker);
});

test("F-S2: a script that reveals a secret before its threshold is held to the threshold, and says so", () => {
  const early = SCRIPT.replace("mode=protect", "mode=reveal").replace("[surface] The keeper", "[reveal] He owes the town.\n    [surface] The keeper");
  const brief = script.scriptGhostwriterBrief({ text: early, chapterNumber: 2, secrets: SECRETS, chapterNumbers: CHAPTERS });
  assert.ok(!brief.text.includes("He owes the town."), brief.text);
  assert.ok(!brief.text.includes("SECRET-TRUTH-7731"));
  assert.ok(brief.withheld.some((item) => item.what === "reveal" && item.reason === "reveal-before-threshold"));
  assert.ok(brief.problems.some((problem) => problem.code === "reveal-before-threshold"));
  const unknown = script.scriptGhostwriterBrief({ text: SCRIPT, secrets: SECRETS, chapterNumbers: CHAPTERS });
  assert.ok(!unknown.text.includes("SECRET-TRUTH-7731"), "without the chapter, a secret with a threshold stays hidden");
});

test("F-S2: what a scene says about a secret of the book that it does not hold in a secret block is guarded too", () => {
  const body = "@pov{character:lyra}\n[knowledge who=character:lyra state=learns about=secret:the-hidden-queen] KNOWLEDGE-SECRET-6 the child is the queen's\n@knowledge_change{character:lyra learns secret:the-hidden-queen CONTINUITY-SECRET-7}";
  const hidden = script.scriptGhostwriterBrief({ text: body, chapterNumber: 2, secrets: [{ ref: "secret:the-hidden-queen", revealIn: 9 }] });
  for (const marker of ["KNOWLEDGE-SECRET-6", "CONTINUITY-SECRET-7"]) assert.ok(!hidden.text.includes(marker), `${marker}:\n${hidden.text}`);
  const known = script.scriptGhostwriterBrief({ text: body, chapterNumber: 9, secrets: [{ ref: "secret:the-hidden-queen", revealIn: 9 }] });
  assert.ok(known.text.includes("KNOWLEDGE-SECRET-6"));
});

test("the context of a scene is read from the book: thresholds from the secrets' frontmatter, never their text; the chapter's number; the scene's script", async () => {
  const store = new MemoryBookStore({
    ...seedBookFiles(),
    "chapters/002-stairs/chapter.md": "---\ntype: chapter\nid: chapter:002-stairs\nnumber: 2\ntitle: Stairs\n---\n",
    "chapters/002-stairs/001-climb.md": "---\ntype: paragraph\nid: paragraph:002-stairs:001-climb\nuid: sc-climb0000001\nnumber: 1\ntitle: Climb\n---\n\nShe climbs.\n",
    "chapters/005-the-debt/chapter.md": "---\ntype: chapter\nid: chapter:005-the-debt\nnumber: 5\ntitle: The debt\n---\n",
    "characters/mira.md": "---\ntype: character\nid: character:mira\nname: Mira Vale\n---\n",
    "secrets/the-keeper.md": "---\ntype: secret\nid: secret:the-keeper\ntitle: The Keeper's Debt\nreveal_in: chapter:005-the-debt\n---\n\nSECRET-BODY-1234 the whole truth.\n",
    "secrets/the-storm.md": "---\ntype: secret\nid: secret:the-storm\ntitle: The storm\nknown_from: \"3\"\n---\n\nSECRET-BODY-5678.\n",
    "scripts/002-stairs/001-climb.md": `---\ntype: script\nid: script:002-stairs:001-climb\nchapter: chapter:002-stairs\nparagraph: paragraph:002-stairs:001-climb\nnumber: 1\ntitle: Climb\nscene_uid: sc-climb0000001\n---\n\n${SCRIPT}\n`,
  });
  const context = await script.scriptWritingContext(store, { chapter: "002-stairs", scene: "001-climb" });
  assert.equal(context.path, "scripts/002-stairs/001-climb.md");
  assert.equal(context.chapterNumber, 2);
  for (const marker of [...PRIVATE, "SECRET-BODY-1234", "SECRET-BODY-5678"]) assert.ok(!context.text.includes(marker), marker);
  assert.ok(context.text.includes("Point of view: Mira Vale"), "canon references read with their names");
  assert.ok(context.text.includes("HIDDEN until chapter 5"));
  const byUid = await script.scriptWritingContext(store, { sceneUid: "sc-climb0000001" });
  assert.equal(byUid.path, "scripts/002-stairs/001-climb.md");
  assert.equal(await script.scriptWritingContext(store, { chapter: "002-stairs", scene: "009-none" }), null);
});
