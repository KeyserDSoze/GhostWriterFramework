import { describe, expect, it } from "vitest";
import { classifyConfirmation, recognizeCommand, type DestructiveKind, type PendingCards } from "@/assistant/voice/commands";

// The limits closed after the first voice commands: «read» and «repeat» by rules, and the explicit second confirmation of a destructive card.

const READ = (text: string) => recognizeCommand(text);
const CARD: PendingCards = { cards: ["card"], narrated: ["card"] };

describe("read aloud by rules", () => {
  it.each([
    ["leggi il capitolo 3", "read chapter 3"], ["leggi il capitolo tre", "read chapter 3"], ["leggimi il capitolo 2", "read chapter 2"], ["leggi il paragrafo 2", "read paragraph 2"], ["leggi la scena 4", "read paragraph 4"],
    ["leggi il capitolo 3 paragrafo 2", "read chapter 3 paragraph 2"], ["leggi l'ultimo capitolo", "read last chapter"], ["leggi questo capitolo", "read this chapter"], ["leggi il primo capitolo", "read chapter 1"],
    ["leggi ad alta voce il capitolo 5", "read chapter 5"], ["leggi il capitolo 3 per favore", "read chapter 3"],
    ["read chapter 3", "read chapter 3"], ["read chapter three", "read chapter 3"], ["read paragraph 2", "read paragraph 2"], ["read the last chapter", "read last chapter"], ["read this chapter", "read this chapter"],
    ["read chapter 3 paragraph 2", "read chapter 3 paragraph 2"], ["read the first chapter aloud", "read chapter 1"], ["please read chapter 2", "read chapter 2"], ["read scene 1", "read paragraph 1"],
  ])("«%s» reads: %s", (phrase, prompt) => {
    const result = READ(phrase);
    expect(result).toMatchObject({ kind: "read", target: { type: "read", prompt } });
    expect(result.confidence).toBeGreaterThanOrEqual(0.75);
  });

  it("needs no card to wait, and works whatever waits", () => {
    expect(recognizeCommand("read chapter 3", { pending: CARD }).kind).toBe("read");
  });

  it.each([
    "leggi", "read", "leggi il libro e dimmi se ti piace", "read chapter", "leggi il capitolo", "read me a story about a dragon", "leggi tutto il capitolo 3 e poi riassumilo", "read chapter 3 and tell me what happens",
    "leggi il capitolo 3 ma più lentamente", "riscrivila", "riscrivi l'ultima strofa", "rewrite the last stanza", "read the reviews",
  ])("«%s» is not a read command: the model gets it", (phrase) => {
    expect(READ(phrase).kind).toBe("none");
  });
});

describe("repeat by rules", () => {
  it.each([
    ["ripeti", { kind: "last", count: 1 }], ["leggi di nuovo", { kind: "last", count: 1 }], ["leggi ancora", { kind: "last", count: 1 }], ["rileggi", { kind: "last", count: 1 }], ["ripeti l'ultima strofa", { kind: "last", count: 1 }],
    ["ripeti le ultime due strofe", { kind: "last", count: 2 }], ["ripeti le ultime 3 strofe", { kind: "last", count: 3 }], ["rileggi le ultime tre frasi", { kind: "last", count: 3 }], ["ripeti due strofe fa", { kind: "ago", count: 2 }], ["repeat two stanzas ago", { kind: "ago", count: 2 }],
    ["read it again", { kind: "last", count: 1 }], ["read that again", { kind: "last", count: 1 }], ["repeat", { kind: "last", count: 1 }], ["repeat the last stanza", { kind: "last", count: 1 }],
    ["repeat the last two stanzas", { kind: "last", count: 2 }], ["say that again", { kind: "last", count: 1 }], ["repeat the last 4 stanzas", { kind: "last", count: 4 }], ["say it again please", { kind: "last", count: 1 }],
  ])("«%s» repeats %j", (phrase, window) => {
    expect(READ(phrase)).toMatchObject({ kind: "repeat", target: { type: "repeat", window } });
  });

  it.each(["ripeti dopo di me", "repeat after me", "ripeti il capitolo tre", "leggi il capitolo 3 di nuovo", "say hello", "riscrivi la strofa", "ripeti e poi cambia il finale", "repeat the last stanza but colder"])("«%s» is not a repeat command", (phrase) => {
    expect(READ(phrase).kind).not.toBe("repeat");
  });
});

describe("the explicit confirmation of a destructive card", () => {
  const confirms: Array<[string, DestructiveKind]> = [
    ["confermo", "delete"], ["conferma", "delete"], ["sì, elimina", "delete"], ["sì elimina", "delete"], ["sì cancella", "delete"], ["sì, eliminalo", "delete"], ["yes, delete", "delete"], ["yes delete it", "delete"], ["I confirm", "delete"], ["confirm", "delete"], ["yes remove it", "delete"],
    ["sì, cambia ramo", "switch"], ["yes, switch", "switch"], ["sì cambia", "switch"], ["confermo", "switch"], ["I confirm", "switch"], ["yes switch branch", "switch"],
    ["confermo", "stop"], ["yes, stop", "stop"], ["sì, interrompi", "stop"], ["I confirm", "stop"],
  ];
  it.each(confirms)("«%s» confirms a %s card", (phrase, kind) => {
    expect(classifyConfirmation(phrase, kind)).toBe("confirm");
    expect(recognizeCommand(phrase, { confirmation: { id: "card", kind } })).toMatchObject({ kind: "confirm-destructive", target: { type: "cards", ids: ["card"] } });
  });

  it.each(["sì", "yes", "ok", "okay", "certo", "va bene", "sure", "yes please", "sì grazie", "yeah"])("a bare «%s» does NOT apply a destructive card", (phrase) => {
    for (const kind of ["delete", "switch", "stop"] as const) {
      expect(classifyConfirmation(phrase, kind)).toBe("bare");
      expect(recognizeCommand(phrase, { confirmation: { id: "card", kind } })).toMatchObject({ kind: "none", reason: "confirmation-bare" });
    }
  });

  it.each(["no", "non eliminare", "don't delete it", "no, annulla", "nope"])("«%s» is a no", (phrase) => {
    expect(classifyConfirmation(phrase, "delete")).toBe("no");
  });

  it.each([
    ["sì elimina ma solo la prima", "delete"], ["yes delete it but keep the notes", "delete"], ["sì, cambia il titolo", "delete"], ["yes switch", "delete"], ["sì elimina", "switch"], ["delete", "delete"], ["elimina", "delete"],
    ["sì, e poi dimmi cosa è successo", "delete"], ["applica", "delete"], ["yes I confirm that the chapter is good but rewrite it", "delete"], ["", "delete"], ["confermo tutto quello che hai detto prima", "delete"],
  ] as const)("«%s» on a %s card is something else: it ends the question and does not confirm", (phrase, kind) => {
    expect(classifyConfirmation(phrase, kind)).not.toBe("confirm");
    expect(recognizeCommand(phrase, { confirmation: { id: "card", kind } }).kind).toBe("none");
  });

  it("a confirmation only acts while a question waits: without one «confermo» is a plain approval", () => {
    expect(recognizeCommand("confermo", { pending: CARD }).kind).toBe("approve");
    expect(recognizeCommand("sì, elimina", { pending: CARD }).kind).toBe("none");
  });
});
