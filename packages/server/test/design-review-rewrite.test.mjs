import test from "node:test";
import assert from "node:assert/strict";
import { SERVER_FEATURE_DESIGN_REVIEW_REWRITE, outlineReviewVersionPath, readOutlineReviewVersion, serverSupportsDesignReviewRewrite } from "narrarium-engine";
import { withServer } from "./helpers.mjs";
import { finished, seededBook } from "./fake-provider.mjs";
import { rawApi } from "./api-helpers.mjs";

// #131, Phase 3, on the personal server: `POST …/autopilot/start` takes a review on request with a target, rounds and a rewrite (`design.reviewOnly`), refuses one that is
// not, and the engine does the review: the author's entries are never rewritten, their versions wait for her. The server announces `autopilot-design-review-rewrite`.

test("#131: `info.features` announces autopilot-design-review-rewrite, a start refuses a review that is not one, and a review that rewrites keeps its versions of the author's entries for her", async () => {
  await withServer(async (server, client) => {
    const info = await (await fetch(`${server.url}/api/v1/info`)).json();
    assert.ok(info.features.includes(SERVER_FEATURE_DESIGN_REVIEW_REWRITE));
    assert.equal(serverSupportsDesignReviewRewrite(info), true);
    await seededBook(client, "b", { chapters: 2 });
    const api = await rawApi(server);
    for (const design of [{ reviewOnly: { review: { maxRounds: 2 } } }, { reviewOnly: { rewrite: true, from: "outline/book.md" } }, { reviewOnly: { rewrite: "yes" } }, { reviewOnly: { rewrite: true, review: { targetScore: 12 } } }]) {
      const answer = await api("POST", "/api/v1/books/b/autopilot/start", { design });
      assert.deepEqual([answer.status, answer.json?.code], [400, "invalid_request"], JSON.stringify(design));
    }
    const missing = await api("POST", "/api/v1/books/b/autopilot/start", { design: { reviewOnly: { rewrite: true, from: "history/design/2020-01-01T00-00-00-000Z-run.json" } } });
    assert.deepEqual([missing.status, missing.json?.code], [400, "invalid_request"], "a version the book does not have");
    assert.equal((await client.autopilot("b")).state, null, "nothing started");

    const before = await client.readFiles("b", ["outline/chapters/001.md", "outline/chapters/002.md"]);
    await client.startAutopilot("b", { design: { reviewOnly: { rewrite: true, review: { targetScore: 8 } } } });
    const done = await finished(client, "b");
    assert.equal(done.state.status, "paused", done.state.lastError?.message);
    assert.deepEqual(done.activities.map((activity) => activity.task), ["design-chapter-review", "design-review-rewrite", "design-review-rewrite", "design-coherence"], "judged, both chapters under the target, the structure once");
    const reviewing = done.state.design.reviewing;
    assert.deepEqual(reviewing.rewrite.proposed, [1, 2]);
    assert.deepEqual([reviewing.rewrite.targetScore, reviewing.rewrite.maxRounds], [8, 2]);
    const versions = await client.readFiles("b", [outlineReviewVersionPath(reviewing.version, 1), outlineReviewVersionPath(reviewing.version, 2)]);
    assert.deepEqual(versions.map((file) => readOutlineReviewVersion(file.content)?.title), ["Chapter 1, written again", "Chapter 2, written again"]);
    const after = await client.readFiles("b", ["outline/chapters/001.md", "outline/chapters/002.md"]);
    assert.deepEqual(after.map((file) => file.content), before.map((file) => file.content), "the author's entries are as she wrote them");
  });
});
