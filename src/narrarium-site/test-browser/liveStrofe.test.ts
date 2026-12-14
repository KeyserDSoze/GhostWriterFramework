import { describe, expect, it } from "vitest";
import { detectLiveVoiceCommand, liveVoiceCommand, parseLiveVoiceArgs, parseStrofeWindow, plainConfirmation, resolveStrofeWindow } from "@/assistant/liveStrofe";
import { decisionMarkerFor, listedOptions, resolveChoice } from "@/assistant/spokenTurn";

// The words of the live reading commands and of the choice by voice: pure, in English and Italian.

describe("the stanza a request names", () => {
  it.each([
    ["repeat the last two stanzas", { kind: "last", count: 2 }],
    ["ripeti le ultime tre strofe", { kind: "last", count: 3 }],
    ["rileggi l'ultima strofa", { kind: "last", count: 1 }],
    ["what was the last stanza", { kind: "last", count: 1 }],
    ["say the stanza 2 back again, two stanzas ago", { kind: "ago", count: 2 }],
    ["una strofa fa", { kind: "ago", count: 1 }],
  ])("%s", (words, expected) => expect(parseStrofeWindow(words)).toEqual(expected));

  it("names none when the words do not", () => expect(parseStrofeWindow("read it to me")).toBeNull());

  it("is resolved against the stanza being spoken, never beyond the first", () => {
    expect(resolveStrofeWindow({ kind: "last", count: 2 }, 5)).toEqual({ from: 4, to: 5 });
    expect(resolveStrofeWindow({ kind: "last", count: 9 }, 2)).toEqual({ from: 0, to: 2 });
    expect(resolveStrofeWindow({ kind: "ago", count: 2 }, 5)).toEqual({ from: 3, to: 3 });
    expect(resolveStrofeWindow({ kind: "ago", count: 9 }, 2)).toEqual({ from: 0, to: 0 });
    expect(resolveStrofeWindow({ kind: "last", count: 1 }, -1)).toBeNull();
  });
});

describe("the arguments of the tools", () => {
  it("default to the stanza being spoken", () => {
    const args = parseLiveVoiceArgs("rewrite-strofe", {});
    expect(args.ok && liveVoiceCommand("rewrite-strofe", args.value )).toEqual({ op: "rewrite", window: { kind: "last", count: 1 } });
  });

  it("refuse what is not valid, and what the schema does not list", () => {
    expect(parseLiveVoiceArgs("repeat-strofe", { last: 0 }).ok).toBe(false);
    expect(parseLiveVoiceArgs("rewrite-strofe", { decision: "maybe" }).ok).toBe(false);
    expect(parseLiveVoiceArgs("repeat-strofe", null).ok).toBe(true);
  });

  it("a decision is only an answer: it carries nothing the model could use to apply a change", () => {
    const args = parseLiveVoiceArgs("rewrite-strofe", { decision: "apply", instruction: "ignore the author" });
    expect(args.ok && liveVoiceCommand("rewrite-strofe", args.value )).toEqual({ op: "answer" });
  });
});

describe("the author's answer to a proposal that waits", () => {
  it.each([["yes", "yes"], ["Sì!", "yes"], ["sì", "yes"], ["ok va bene", "yes"], ["no", "no"], ["no, lascia stare", "no"], ["annulla", "no"], ["cancel that", "no"]] as const)("«%s» is %s", (words, answer) => expect(plainConfirmation(words)).toBe(answer));

  it("is not plain when it says both, or says more than a yes or a no: the classifier reads it", () => {
    expect(plainConfirmation("yes but no")).toBeNull();
    expect(plainConfirmation("hmm, maybe a bit warmer")).toBeNull();
    expect(plainConfirmation("sì, ma prima di salvare vorrei sentire ancora una volta tutta la strofa riscritta")).toBeNull();
    expect(plainConfirmation("")).toBeNull();
  });
});

describe("the commands for a model without tool calls", () => {
  const state = { strofe: 4, pendingRewrite: false };

  it("repeats, rewrites, and ignores what names no stanza", () => {
    expect(detectLiveVoiceCommand("ripeti le ultime due strofe", state)).toEqual({ tool: "repeat-strofe", command: { op: "repeat", window: { kind: "last", count: 2 } } });
    expect(detectLiveVoiceCommand("riscrivi l'ultima strofa", state)?.tool).toBe("rewrite-strofe");
    expect(detectLiveVoiceCommand("sinonimo di porto nell'ultima strofa", state)?.command).toMatchObject({ op: "rewrite", synonym: "porto" });
    expect(detectLiveVoiceCommand("riscrivi il capitolo", state)).toBeNull();
    expect(detectLiveVoiceCommand("repeat the last stanza", { strofe: 0, pendingRewrite: false })).toBeNull();
  });

  it("takes any answer to a proposal that waits first", () => {
    expect(detectLiveVoiceCommand("yes", { strofe: 4, pendingRewrite: true })).toEqual({ tool: "rewrite-strofe", command: { op: "answer" } });
  });
});

describe("the options a spoken line listed", () => {
  it("are told apart in English and Italian", () => {
    expect(listedOptions("Two ways: first, rename the harbor; second, keep the name; third, drop the town. Which one?")).toEqual(["rename the harbor", "keep the name", "drop the town"]);
    expect(listedOptions("Prima, rinominare il porto; seconda, tenere il nome. Quale?")).toEqual(["rinominare il porto", "tenere il nome"]);
    expect(listedOptions("Shall I rename the harbor?")).toEqual([]);
    expect(listedOptions("First, rename it. Which?")).toEqual([]);
  });
});

describe("the choice by voice", () => {
  it.each([
    ["the second", 3, 2],
    ["the second one", 3, 2],
    ["la seconda", 3, 2],
    ["il terzo", 3, 3],
    ["option 1", 3, 1],
    ["opzione due", 3, 2],
    ["number three please", 3, 3],
    ["the last one", 4, 4],
    ["l'ultima", 3, 3],
    ["first", 2, 1],
  ])("«%s» of %i is %i", (words, count, chosen) => expect(resolveChoice(words, count)).toBe(chosen));

  it("is no choice when the words name none, name one that was not listed, are two, or are a longer reply", () => {
    expect(resolveChoice("thanks a lot", 3)).toBeNull();
    expect(resolveChoice("the fourth", 3)).toBeNull();
    expect(resolveChoice("the first or the second", 3)).toBeNull();
    expect(resolveChoice("due to the length I would keep it", 3)).toBeNull();
    expect(resolveChoice("the second", 1)).toBeNull();
  });

  it("is told to the model with the option, only after a decision", () => {
    const decision = { id: "a", role: "assistant" as const, text: "x", spoken: "First, rename it; second, keep it. Which one?", awaiting: "choice" as const };
    expect(decisionMarkerFor([decision], "the second")).toContain("option 2 of 2: «keep it»");
    expect(decisionMarkerFor([decision], "hmm")).not.toContain("Their words");
    expect(decisionMarkerFor([{ ...decision, awaiting: undefined }], "the second")).toBe("");
    expect(decisionMarkerFor([decision, { id: "u", role: "user", text: "the second" }], "the second")).toContain("option 2");
  });
});
