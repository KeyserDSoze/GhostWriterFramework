import test from "node:test";
import assert from "node:assert/strict";
import * as script from "../dist/script/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

// D16: a script follows its scene by the scene's uid when it records one, by the mirrored path otherwise; recording the uids keeps every other byte.

const SCENE = "---\ntype: paragraph\nid: paragraph:001-gate:002-renamed\nuid: sc-gate00000001\nnumber: 2\ntitle: Renamed\n---\n\nText.\n";
const SCRIPT = "---\ntype: script\nid: script:001-gate:001-arrival\n# the author's note\nchapter: chapter:001-gate\nparagraph: paragraph:001-gate:001-arrival\nnumber: 1\ntitle: 'Arrival'\nscene_uid: sc-gate00000001\n---\n\n[action] Mara arrives.\n";

test("a scene renamed keeps its script by uid; a scene without uid finds the script at its mirrored path", async () => {
  const store = new MemoryBookStore({
    ...seedBookFiles(),
    "chapters/001-gate/002-renamed.md": SCENE,
    "scripts/001-gate/001-arrival.md": SCRIPT,
    "chapters/001-gate/003-plain.md": "---\ntype: paragraph\nnumber: 3\ntitle: Plain\n---\n\nText.\n",
    "scripts/001-gate/003-plain.md": "---\ntype: script\n---\n\n[tell] Plain.\n",
  });
  assert.equal((await script.findSceneScript(store, { chapter: "001-gate", scene: "002-renamed" }))?.path, "scripts/001-gate/001-arrival.md");
  assert.equal((await script.findSceneScript(store, { sceneUid: "sc-gate00000001" }))?.path, "scripts/001-gate/001-arrival.md");
  assert.equal((await script.findSceneScript(store, { chapter: "001-gate", scene: "003-plain" }))?.path, "scripts/001-gate/003-plain.md");
  assert.equal(await script.findSceneScript(store, { chapter: "001-gate", scene: "004-none" }), null);
  assert.equal(script.sceneScriptPath("001-gate", "001-arrival.md"), "scripts/001-gate/001-arrival.md");
});

test("recording the uids of a scene keeps every other key, comment and byte of the file", () => {
  const plain = SCRIPT.replace("scene_uid: sc-gate00000001\n", "");
  const stamped = script.withScriptIdentity(plain, { sceneUid: "sc-gate00000001", chapterUid: "ch-gate00000001" });
  assert.ok(stamped.includes("# the author's note\n"));
  assert.ok(stamped.includes("title: 'Arrival'\n"));
  assert.ok(stamped.endsWith("---\n\n[action] Mara arrives.\n"));
  assert.match(stamped, /^scene_uid: sc-gate00000001$/m);
  assert.match(stamped, /^chapter_uid: ch-gate00000001$/m);
  assert.equal(script.withScriptIdentity(stamped, { sceneUid: "sc-gate00000001", chapterUid: "ch-gate00000001" }), stamped, "nothing to record, nothing changes");
  assert.equal(script.withScriptIdentity("---\ntitle: [broken\n---\nx", { sceneUid: "sc-x00000001" }), "---\ntitle: [broken\n---\nx", "a frontmatter that cannot be read is left as it is");
  assert.equal(script.withScriptIdentity("---\n---\n\n[tell] x\n", { sceneUid: "sc-x00000001" }), "---\nscene_uid: sc-x00000001\n---\n\n[tell] x\n");
});

test("a key of a script's frontmatter is set or taken out with every other key, comment and byte kept; an unreadable one is refused", () => {
  const patched = script.patchScriptFrontmatter(SCRIPT, { set: { ghostwriter: "noir", number: 1 }, remove: ["scene_uid"] });
  assert.ok(patched.includes("# the author's note\n"));
  assert.ok(patched.includes("title: 'Arrival'\n"));
  assert.match(patched, /^ghostwriter: noir$/m);
  assert.doesNotMatch(patched, /scene_uid/);
  assert.ok(patched.endsWith("---\n\n[action] Mara arrives.\n"));
  assert.equal(script.patchScriptFrontmatter(SCRIPT, { set: { number: 1 } }), SCRIPT, "the same value changes nothing");
  assert.equal(script.patchScriptFrontmatter("---\ntitle: [broken\n---\nx", { set: { a: "b" } }), null);
  const crlf = SCRIPT.replace(/\n/g, "\r\n");
  assert.ok(script.patchScriptFrontmatter(crlf, { set: { ghostwriter: "noir" } }).endsWith("---\r\n\r\n[action] Mara arrives.\r\n"));
});
