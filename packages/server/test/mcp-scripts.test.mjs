import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { withServer } from "./helpers.mjs";
import { commitCount, git, lastCommit, mcpFixture } from "./mcp-helpers.mjs";

// B20 and F-S5 on the personal server: every write of a script through the MCP carries the regenerated script ledger in the same commit, the ledger
// is never written by hand, a script that brings new errors is refused with their lines while a problem elsewhere never blocks it, and a write of
// what the ledger reads (a secret) carries the ledger too.

const LEDGER = "state/script-ledger.md";
const onDisk = (server, file, bookId = "glass") => readFile(path.join(server.data.bookDirectory(bookId), file), "utf8");
const done = (answer, label = "") => {
  assert.equal(answer.status, 200, `${label} ${answer.text}`);
  assert.equal(answer.isError, false, `${label} ${answer.text}`);
  return answer.data;
};
const refused = (answer, code, pattern) => {
  assert.equal(answer.isError, true, `an error was expected: ${answer.text}`);
  assert.ok(answer.text.startsWith(`[${code}]`), `[${code}] was expected, got: ${answer.text.slice(0, 300)}`);
  if (pattern) assert.match(answer.text, pattern);
};
const filesOfLastCommit = (server) => git(server, "glass", "show", "--name-only", "--format=", "HEAD").split("\n").filter(Boolean).sort();
const script = (chapter, scene, number, body) => `---\ntype: script\nid: script:${chapter}:${scene}\nchapter: chapter:${chapter}\nparagraph: paragraph:${chapter}:${scene}\nnumber: ${number}\ntitle: Scene ${number}\n---\n\n${body}\n`;

test("B20: write_file of a script commits the script and the regenerated ledger together; the ledger itself is not written by hand", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await mcpFixture(server, client);
    const before = commitCount(server);
    const quay = "scripts/001-arrival/001-the-quay.md";
    const written = done(await rpc.call("write_file", { path: quay, content: script("001-arrival", "001-the-quay", 1, "@scene_goal{Land}\n@pov{character:mira}\n[action] Mira steps onto the quay.") }));
    assert.deepEqual([written.written, written.created, written.ledger], [true, true, { path: LEDGER, updated: true }]);
    assert.equal(commitCount(server), before + 1, "one commit");
    assert.deepEqual(filesOfLastCommit(server), [quay, LEDGER]);
    assert.match(await onDisk(server, LEDGER), /scripts\/001-arrival\/001-the-quay\.md/);
    assert.equal(lastCommit(server), "MCP (Claude Code): write scripts/001-arrival/001-the-quay.md");

    const ledger = done(await rpc.call("read_file", { path: LEDGER }));
    refused(await rpc.call("write_file", { path: LEDGER, content: "# by hand\n", expectedHash: ledger.hash }), "forbidden", /generated from the scripts/);
    assert.equal(commitCount(server), before + 1);
  });
});

test("F-S3: a script that brings a new error is refused with its line; an error in another script never blocks a write", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await mcpFixture(server, client);
    // A problem the book already has: an assertion that fails, in a script committed by the app.
    await client.commitFiles("glass", [{ path: "scripts/002-the-storm/001-the-wave.md", content: script("002-the-storm", "001-the-wave", 1, "@scene_goal{Wait}\n@pov{character:mira}\n@assert{door.state=open}") }], "a script with a problem");
    const quay = "scripts/001-arrival/001-the-quay.md";
    const good = script("001-arrival", "001-the-quay", 1, "@scene_goal{Land}\n@pov{character:mira}\n[action] Mira steps onto the quay.");
    done(await rpc.call("write_file", { path: quay, content: good }), "the error elsewhere does not block");
    const count = commitCount(server);
    const hash = done(await rpc.call("read_file", { path: quay })).hash;
    refused(await rpc.call("write_file", { path: quay, content: good.replace("[action]", "@pov character:mira\n[action]"), expectedHash: hash }), "invalid_script", /line 12: Invalid script command syntax/);
    assert.equal(commitCount(server), count, "nothing written");
    assert.equal(await onDisk(server, quay), good);
  });
});

test("B20: a secret changed with update_canon_entry carries the ledger of the scripts that name it in the same commit", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await mcpFixture(server, client);
    const wave = "scripts/002-the-storm/001-the-wave.md";
    done(await rpc.call("write_file", { path: wave, content: script("002-the-storm", "001-the-wave", 1, "@scene_goal{Hold on}\n@pov{character:mira}\n@secret{secret:the-keeper mode=protect}\n@writer_truth{The keeper owes the town.}\n@reader_surface{The keeper looks away.}\n@forbidden_on_page{debt}\n@end_secret{}") }));
    assert.ok(!(await onDisk(server, LEDGER)).includes("protect-after-reveal"));
    const updated = done(await rpc.call("update_canon_entry", { kind: "secret", entry: "the-keeper", fields: { reveal_in: "chapter:001-arrival" } }));
    assert.deepEqual(updated.ledger, { path: LEDGER, updated: true });
    assert.deepEqual(filesOfLastCommit(server), ["secrets/the-keeper.md", LEDGER]);
    assert.match(await onDisk(server, LEDGER), /protect-after-reveal/);
    const plain = done(await rpc.call("update_canon_entry", { kind: "character", entry: "mira", summary: "Home again." }));
    assert.equal(plain.ledger, undefined, "a character is not something the ledger reads");
  });
});
