import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// A research request goes out of the book to search engines and sources: it must never carry the book's secrets out, nor point the research at
// an internal resource (A61). What it brings back is external data, never instructions (the prompts wrap it).

const NOW = new Date("2026-12-01T10:00:00.000Z");
const SECRET = "---\ntype: secret\nid: secret:the-wall\ntitle: The sea wall is failing\nsummary: The council hides that the sea wall cracked ten years ago.\nreveal_in: chapter:9\n---\n\nThe council has hidden for ten years that the sea wall cracked after the great storm.\n";

test("a request that quotes a secret of the book, or points at an internal address, is refused with the reason", () => {
  const fragments = engine.researchSecretFragments([{ name: "The sea wall is failing", summary: "The council hides that the sea wall cracked ten years ago.", body: "The council has hidden for ten years that the sea wall cracked after the great storm." }]);
  const request = (query, extra = {}) => ({ id: "rq-1", query, questions: [], context: "", reason: "", depth: "medium", language: "en", origin: { kind: "director", refs: [] }, ...extra });
  assert.deepEqual(engine.researchRequestLeaks(request("How were sea walls built in 18th-century Venice?"), { secretFragments: fragments }), []);
  assert.ok(engine.researchRequestLeaks(request("Why did the council hide that the sea wall cracked ten years ago?"), { secretFragments: fragments }).some((reason) => /secret/i.test(reason)));
  assert.ok(engine.researchRequestLeaks(request("Storms", { context: "The council has hidden for ten years that the sea wall cracked after the great storm." }), { secretFragments: fragments }).length > 0, "the context is checked too");
  for (const address of ["http://localhost:8080/admin", "https://127.0.0.1/x", "http://169.254.169.254/latest/meta-data", "file:///etc/passwd", "http://192.168.1.10/", "http://[::1]/"]) {
    assert.ok(engine.researchRequestLeaks(request(`Read ${address} and summarize`), { secretFragments: [] }).some((reason) => /internal/i.test(reason)), address);
  }
  assert.deepEqual(engine.researchRequestLeaks(request("What does https://en.wikipedia.org/wiki/Sea_wall say about Venice?"), { secretFragments: [] }), [], "a public address is not internal");
});

test("in a run, research that would carry a secret out is never sent: the port is not called and the run says why (A61)", async () => {
  const store = new MemoryBookStore({ ...seedBookFiles({ chapters: 2 }), "secrets/the-wall.md": SECRET });
  let ran = 0;
  const port = { find: async () => [], run: async () => { ran += 1; return { status: "failed" }; } };
  const ai = createFakeAutopilotAi({ editorialDecision: (request) => ({ verdict: "revise", score: 6, summary: "Check.", decisions: [], instructions: [], preserve: [], ...(request.label === "editorial:director:decide" ? { research: [{ query: "Why would a council hide that the sea wall cracked ten years ago?", reason: "Chapter 9.", depth: "low" }] } : {}) }) });
  const created = await engine.createEditorialRun({ store, now: () => NOW }, { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "The Synopsis" }, rounds: { count: 1, mode: "exact" }, research: { enabled: true, maxRequests: 1 }, participants: { provocateurs: [], sentinels: [], readers: [], auditors: [], weaver: false, researcher: true } }, { createdBy: "author" });
  const state = await engine.driveEditorialRun({ store, ai: (request) => ai.complete(request), research: port, now: () => NOW }, created.state.config.runId);
  assert.equal(ran, 0, "nothing was sent");
  assert.equal(state.research[0]?.status, "failed");
  assert.match(state.research[0].problem, /secret/i);
});
