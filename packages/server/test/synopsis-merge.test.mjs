import test from "node:test";
import assert from "node:assert/strict";
import { SERVER_FEATURE_SYNOPSIS_MERGE, compareOutlineVersion, designSnapshotChange, outlineChoiceFor, outlineChoicePath, readOutlineChoice, serializeOutlineChapter, serializeOutlineChoice, serverSupportsSynopsisMerge } from "narrarium-engine";
import { withServer } from "./helpers.mjs";
import { finished, seededBook } from "./fake-provider.mjs";
import { rawApi } from "./api-helpers.mjs";

// #131, Phase 2, on the personal server: `POST …/autopilot/start` takes `merge` (the prompts of «Before and after»), refuses what is not one, and the engine carries the
// prompts out and stops, writing nothing of the Synopsis; the server announces `synopsis-merge`. The engine decides and writes: these tests are about the route.

test("#131: `info.features` announces `synopsis-merge`, a start refuses prompts that are not, and carries out the prompts written next to the chapters, writing only their choices", async () => {
  await withServer(async (server, client) => {
    const info = await (await fetch(`${server.url}/api/v1/info`)).json();
    assert.ok(info.features.includes(SERVER_FEATURE_SYNOPSIS_MERGE));
    assert.equal(serverSupportsSynopsisMerge(info), true);
    await seededBook(client, "b", { chapters: 2 });
    const api = await rawApi(server);
    for (const merge of ["yes", {}, { version: "outline/book.md", chapters: [1] }, { version: "history/design/x.json", chapters: [] }, { version: "history/design/x.json", chapters: [1], design: true }]) {
      const answer = await api("POST", "/api/v1/books/b/autopilot/start", { merge });
      assert.deepEqual([answer.status, answer.json?.code], [400, "invalid_request"], JSON.stringify(merge));
    }
    assert.equal((await client.autopilot("b")).state, null, "nothing started");

    // A version of the Synopsis before a run, chapter 2 changed since, and a prompt next to it.
    const [one, two] = await client.readFiles("b", ["outline/chapters/001.md", "outline/chapters/002.md"]);
    const at = "2026-11-27T09:00:00.000Z";
    const version = designSnapshotChange([{ path: one.path, content: one.content }, { path: two.path, content: serializeOutlineChapter({ number: 2, title: "Before", body: "What chapter 2 was.", origin: "author" }) }], { at, reason: "run", run: at });
    const comparison = await compareOutlineVersion(JSON.parse(version.content), [one, two]);
    const difference = comparison.chapters.find((entry) => entry.number === 2);
    const choice = outlineChoiceFor(version.path, difference, "prompt", at, "Keep what happens now, the title of before.");
    await client.commitFiles("b", [{ ...version, expectedHash: null }, { path: outlineChoicePath(version.path, 2), content: serializeOutlineChoice(choice), expectedHash: null }], "A run and a prompt");

    await client.startAutopilot("b", { merge: { version: version.path, chapters: [2] } });
    const done = await finished(client, "b");
    assert.equal(done.state.status, "paused", done.state.lastError?.message);
    assert.deepEqual(done.activities.map((activity) => activity.task), ["synopsis-merge"], "the prompt, nothing else");
    assert.deepEqual(done.state.merge.done, [2]);
    const [kept, entry] = await client.readFiles("b", [outlineChoicePath(version.path, 2), "outline/chapters/002.md"]);
    assert.equal(readOutlineChoice(kept.content).result.title, "The merged chapter 2");
    assert.equal(entry.content, two.content, "the Synopsis is not written");
  });
});
