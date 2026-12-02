import test from "node:test";
import assert from "node:assert/strict";
import { createFakeAutopilotAi } from "narrarium-engine/testing";
import { IDEAS_JOURNAL_FILE, parseAutopilotState, parseIdeasJournal } from "narrarium-engine";
import { withServer } from "./helpers.mjs";
import { finished, seededBook } from "./fake-provider.mjs";
import { startOf } from "./hold.mjs";

// The voices of the editorial team at a stall of a review, in the autopilot on the server (#127): the options keep the room as the engine reads it, and the server registers the room's plateau breaker
// while it runs. The engine decides (its tests are the proof of how): these tests are about what the server keeps, registers and carries out.

test("the options keep the room as the engine reads it, and `null` takes it back", async () => {
  await withServer(async (_server, client) => {
    await seededBook(client, "b", { chapters: 1 });
    await client.configureAutopilot("b", { options: { review: { targetScore: 8, wildcards: { plateau: true, voices: 12, rounds: 2 } } } });
    assert.deepEqual((await client.autopilot("b")).state.options.review, { targetScore: 8, wildcards: { plateau: true, voices: 8, rounds: 2 } });
    await client.configureAutopilot("b", { options: { review: { wildcards: { plateau: true } } } });
    assert.deepEqual((await client.autopilot("b")).state.options.review, { targetScore: 8, wildcards: { plateau: true } }, "given whole");
    await client.configureAutopilot("b", { options: { review: { wildcards: null } } });
    assert.deepEqual((await client.autopilot("b")).state.options.review, { targetScore: 8 }, "null takes it back");
  });
});

test("the switches of the room at the points of a design are no longer part of the options: they are not kept", async () => {
  await withServer(async (_server, client) => {
    await seededBook(client, "b", { chapters: 1 });
    await client.configureAutopilot("b", { options: { review: { wildcards: { design: true, pitches: true, designPlateau: true, review: true, complete: true, plateau: true, rounds: 2 } } } });
    assert.deepEqual((await client.autopilot("b")).state.options.review, { wildcards: { plateau: true, rounds: 2 } });
  });
});

test("the server takes on the stall of a review with the room when the policy turns it on: the room reads the book, and the corrections of the book read what the director accepted", async () => {
  // A director who approves every chapter at its first round and judges the book 7: a review to 7.5 with a round for the book as a whole stalls after two rounds.
  const ai = createFakeAutopilotAi({ reviewVerdict: () => "approve" });
  await withServer(async (_server, client) => {
    await seededBook(client, "b", { chapters: 1 });
    await client.startAutopilot("b", startOf(1));
    assert.equal((await finished(client, "b")).state.status, "completed");
    await client.configureAutopilot("b", { options: { review: { wildcards: { plateau: true, voices: 1 } } } });
    await client.reviewBook("b", { targetScore: 7.5, bookRound: "apply" });
    await client.startAutopilot("b");
    const done = await finished(client, "b");
    assert.equal(done.state.status, "completed", done.state.lastError?.message);
    const [journal, stateFile] = await client.readFiles("b", [IDEAS_JOURNAL_FILE, "autopilot/state.json"]);
    const entries = parseIdeasJournal(journal.content).entries;
    assert.deepEqual(entries.map((entry) => [entry.by, entry.target.kind, entry.preset, entry.voices]), [["autopilot", "book", "creative-room", ["provocateur:subversive"]]], "one consultation, at the stall");
    const review = parseAutopilotState(stateFile.content).reviews.at(-1);
    assert.equal(review.outcome, "plateau", "after the rounds the room's ideas made, the stall ends the review");
    assert.ok(review.rounds > 2, "the room took the review on: more rounds than the two of a stall");
    const corrections = ai.calls.filter((call) => call.label === "autopilot:book-corrections");
    assert.equal(corrections.filter((call) => /WHAT THE PROVOCATEURS AND THE GUARDIANS PROPOSED:\nIDEAS ACCEPTED FROM THE PROVOCATEURS AND THE GUARDIANS/.test(call.user)).length, 1, "the round the voices made reads their accepted ideas");
  }, { ai });
});
