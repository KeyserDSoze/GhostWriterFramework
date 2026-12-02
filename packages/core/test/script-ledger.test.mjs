import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import test from "node:test";
import { buildScriptLedgerDocument, isScriptLedgerSource, parseScriptLedgerData } from "../dist/script-ledger.js";
import { createChapter, createScript, initializeBookRepo, syncScriptLedger } from "../dist/index.js";

// The ledger of schema 2 (B20): built from the scripts, the numbers of the chapters and the secrets, never from the prose; a ledger that says the
// same keeps its date; a file under scripts/ that is not a script is not an error; a script whose YAML cannot be read is an error, never a crash.

const script = (fields, body) => `---\n${Object.entries(fields).map(([key, value]) => `${key}: ${value}`).join("\n")}\n---\n\n${body}\n`;
const fields = { type: "script", id: "script:001-a:001-b", chapter: "chapter:001-a", paragraph: "paragraph:001-a:001-b", number: 1, title: "B" };

test("the ledger reads scripts, chapters and secrets, not prose, and keeps the date of a ledger that says the same", () => {
  assert.equal(isScriptLedgerSource("scripts/001-a/001-b.md"), true);
  assert.equal(isScriptLedgerSource("chapters/001-a/chapter.md"), true);
  assert.equal(isScriptLedgerSource("secrets/door.md"), true);
  assert.equal(isScriptLedgerSource("chapters/001-a/001-b.md"), false, "the prose of a scene is not a source");

  const files = [
    { path: "chapters/001-a/chapter.md", content: "---\ntype: chapter\nid: chapter:001-a\nnumber: 1\ntitle: A\n---\n" },
    { path: "scripts/001-a/001-b.md", content: script({ ...fields, scene_uid: "sc-abcdef123456", chapter_uid: "ch-abcdef123456" }, "@pov{character:a}\n@scene_goal{Go}\n[action] Mara runs.") },
    { path: "chapters/001-a/001-b.md", content: "---\ntype: paragraph\n---\n\n@pov{character:x}\nMara runs." },
  ];
  const first = buildScriptLedgerDocument(files, { generatedAt: "2026-12-01T00:00:00.000Z" });
  assert.equal(first.ledger.schema_version, 2);
  assert.deepEqual([first.ledger.scripts[0].scene_uid, first.ledger.scripts[0].chapter_uid, first.ledger.scripts[0].chapter_number], ["sc-abcdef123456", "ch-abcdef123456", 1]);
  assert.deepEqual(first.ledger.checks, [], "the directive in the prose is a live check, not a ledger check");
  const proseEdited = files.map((file) => file.path.endsWith("001-b.md") && file.path.startsWith("chapters/") ? { ...file, content: `${file.content}\nMore prose.` } : file);
  assert.equal(buildScriptLedgerDocument(proseEdited, { generatedAt: "2026-12-02T00:00:00.000Z", previousContent: first.content }).content, first.content, "an edit of the prose changes nothing in the ledger");
  const actionEdited = files.map((file) => file.path.startsWith("scripts/") ? { ...file, content: file.content.replace("Mara runs.", "Mara flees.") } : file);
  assert.equal(buildScriptLedgerDocument(actionEdited, { generatedAt: "2026-12-02T00:00:00.000Z", previousContent: first.content }).content, first.content, "the text of an action is not in the ledger: nothing changes");
  const scriptEdited = files.map((file) => file.path.startsWith("scripts/") ? { ...file, content: file.content.replace("@scene_goal{Go}", "@scene_goal{Leave}") } : file);
  const second = buildScriptLedgerDocument(scriptEdited, { generatedAt: "2026-12-02T00:00:00.000Z", previousContent: first.content });
  assert.equal(second.ledger.generated_at, "2026-12-02T00:00:00.000Z");
  assert.deepEqual(parseScriptLedgerData(second.content)?.scripts[0].path, "scripts/001-a/001-b.md");
});

test("a Markdown file under scripts/ that is not a script is ignored; a script whose frontmatter cannot be read is an error with its file, never a crash", () => {
  const ledger = buildScriptLedgerDocument([
    { path: "scripts/README.md", content: "# Scripts of the book\n" },
    { path: "scripts/001-a/notes.md", content: "---\ntype: note\n---\nIdeas." },
    { path: "scripts/001-a/001-b.md", content: "---\ntype: script\ntitle: [unclosed\n---\n\n[tell] x" },
    { path: "scripts/001-a/002-c.md", content: script({ ...fields, id: "script:001-a:002-c", paragraph: "paragraph:001-a:002-c", number: 2 }, "{section pov=character:a goal=Go\n  [tell] x") },
  ], { generatedAt: "2026-12-01T00:00:00.000Z" }).ledger;
  assert.deepEqual(ledger.scripts.map((entry) => entry.path), ["scripts/001-a/002-c.md"]);
  const codes = ledger.checks.map((check) => `${check.path}:${check.code}`);
  assert.ok(codes.includes("scripts/001-a/001-b.md:invalid-script-frontmatter"));
  assert.ok(codes.includes("scripts/001-a/002-c.md:unterminated-block"));
  assert.ok(!codes.some((code) => code.startsWith("scripts/README.md") || code.startsWith("scripts/001-a/notes.md")));
  const unterminated = ledger.checks.find((check) => check.code === "unterminated-block");
  assert.equal(unterminated.line, 10, "the line of the file, frontmatter included");
});

test("createScript records the uids of its scene and chapter (D16), and sync keeps an unchanged ledger as it is", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-script-uids-"));
  try {
    await initializeBookRepo(rootPath, { title: "Uids", language: "en" });
    await createChapter(rootPath, { number: 1, title: "Gate" });
    const chapterFile = path.join(rootPath, "chapters", "001-gate", "chapter.md");
    const chapterRaw = await readFile(chapterFile, "utf8");
    if (!/^uid:/m.test(chapterRaw)) await writeFile(chapterFile, chapterRaw.replace(/^---\n/, "---\nuid: ch-gate00000001\n"), "utf8");
    const chapterUid = /^uid:\s*(\S+)/m.exec(await readFile(chapterFile, "utf8"))[1];
    await mkdir(path.join(rootPath, "chapters", "001-gate"), { recursive: true });
    await writeFile(path.join(rootPath, "chapters", "001-gate", "001-arrival.md"), "---\ntype: paragraph\nid: paragraph:001-gate:001-arrival\nchapter: chapter:001-gate\nnumber: 1\ntitle: Arrival\nuid: sc-arrival000001\n---\n\nMara arrives.\n", "utf8");
    const created = await createScript(rootPath, { chapter: "001-gate", number: 1, title: "Arrival", body: "@pov{character:mara}\n@scene_goal{Arrive}" });
    const raw = await readFile(created.filePath, "utf8");
    assert.match(raw, /^scene_uid: sc-arrival000001$/m);
    assert.match(raw, new RegExp(`^chapter_uid: ${chapterUid}$`, "m"));
    const synced = await syncScriptLedger(rootPath);
    assert.equal(synced.ledger.scripts[0].scene_uid, "sc-arrival000001");
    const again = await syncScriptLedger(rootPath);
    assert.equal(again.content, synced.content);
    assert.equal(await readFile(synced.filePath, "utf8"), synced.content);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});
