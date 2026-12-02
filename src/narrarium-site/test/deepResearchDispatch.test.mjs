import assert from "node:assert/strict";
import test from "node:test";
import { researcherInPrompt, resolveDeepResearchRequest } from "../src/assistant/deepResearchRequest.ts";

test("parses English and Italian deep-research requests", () => {
  assert.deepEqual(resolveDeepResearchRequest("run deep research on Roman aqueduct construction"), { query: "Roman aqueduct construction", depth: "high", intents: ["auto"] });
  assert.deepEqual(resolveDeepResearchRequest("fai una ricerca approfondita su acquedotti romani"), { query: "acquedotti romani", depth: "high", intents: ["auto"] });
});

test("preserves explicit depth and research intents", () => {
  const result = resolveDeepResearchRequest("run quick research on elections using news and wikipedia");
  assert.equal(result?.depth, "low");
  assert.deepEqual(result?.intents, ["news", "encyclopedia"]);
});

test("rejects a research command without a topic", () => {
  assert.equal(resolveDeepResearchRequest("run deep research"), null);
});

test("preserves depth words that belong to the research topic", () => {
  assert.deepEqual(resolveDeepResearchRequest("run research on deep sea ecosystems"), { query: "deep sea ecosystems", depth: "medium", intents: ["auto"] });
  assert.deepEqual(resolveDeepResearchRequest("run research on the High Renaissance"), { query: "the High Renaissance", depth: "medium", intents: ["auto"] });
});

test("a research asked without the web is an AI-only research: «web» is then not an intent", () => {
  assert.deepEqual(resolveDeepResearchRequest("run research on meals in Judea without the web"), { query: "meals in Judea", depth: "medium", intents: ["auto"], mode: "ai-only" });
  assert.deepEqual(resolveDeepResearchRequest("fai una ricerca su pasti in Giudea senza web"), { query: "pasti in Giudea", depth: "medium", intents: ["auto"], mode: "ai-only" });
  assert.equal(resolveDeepResearchRequest("run research on Roman roads using the web")?.mode, undefined);
});

test("a research asked only in the book is an internal research: the book's own material, never the web", () => {
  assert.deepEqual(resolveDeepResearchRequest("run research on the harbour's history only in the book"), { query: "the harbour's history", depth: "medium", intents: ["auto"], mode: "internal" });
  assert.deepEqual(resolveDeepResearchRequest("fai una ricerca interna sulla storia del porto"), { query: "sulla storia del porto", depth: "medium", intents: ["auto"], mode: "internal" });
  // «without the web» wins: an AI-only research never reads the book's archive either.
  assert.equal(resolveDeepResearchRequest("run internal research on tides without the web")?.mode, "ai-only");
});

test("the researcher a prompt names is found by its id, or by its name or slug next to «researcher», and taken out of the question", () => {
  const researchers = [
    { id: "researcher:deep-research", slug: "deep-research", name: "General researcher / Deep Research" },
    { id: "researcher:historian", slug: "historian", name: "Historian" },
    { id: "researcher:scientist", slug: "scientist", name: "Scientific researcher" },
    { id: "researcher:custom:tides", slug: "tides", name: "Storico delle maree" },
  ];
  assert.deepEqual(researcherInPrompt("run research with the researcher Historian on Roman meals", researchers), { researcher: researchers[1], prompt: "run research on Roman meals" });
  assert.deepEqual(researcherInPrompt("run research on Roman meals, ask the Historian researcher", researchers)?.researcher.id, "researcher:historian");
  assert.deepEqual(researcherInPrompt("run research researcher:custom:tides on spring tides", researchers), { researcher: researchers[3], prompt: "run research on spring tides" });
  assert.deepEqual(researcherInPrompt("fai una ricerca con il ricercatore «Storico delle maree» sulle maree di marzo", researchers), { researcher: researchers[3], prompt: "fai una ricerca sulle maree di marzo" });
  // A name that says «researcher» itself is found on its own.
  assert.equal(researcherInPrompt("run research with the Scientific researcher on scurvy", researchers)?.researcher.id, "researcher:scientist");
  // A word of the question is not a researcher.
  assert.equal(researcherInPrompt("run research on the historian Livy", researchers), null);
  assert.equal(researcherInPrompt("run research on Roman meals", researchers), null);
});
