import { describe, expect, it } from "vitest";
import { classifyUtterance, normalizeUtterance, recognizeCommand, resolveIntent, type NavigationTarget, type PendingCards } from "@/assistant/voice/commands";
import { buildNavigationTargets } from "@/assistant/voice/navigationTargets";

const READ: PendingCards = { cards: ["a"], narrated: ["a"] };
const kind = (text: string, pending: PendingCards | undefined = READ, targets: NavigationTarget[] = []) => recognizeCommand(text, { pending, navigation: { targets } }).kind;

describe("normalisation", () => {
  it("lowercases, drops accents, punctuation and apostrophes", () => {
    expect(normalizeUtterance("Sì, applica!  ")).toBe("si applica");
    expect(normalizeUtterance("Don’t apply it.")).toBe("dont apply it");
  });
});

describe("approvals", () => {
  const IT = ["sì", "si", "ok", "okay", "va bene", "certo", "applica", "applicalo", "applica pure", "approvo", "approvato", "accetto", "accettato", "conferma", "confermo", "procedi", "fallo", "vai pure", "perfetto", "sì applica", "sì approvo", "sì accetto", "sì, applicalo per favore", "ok dai applica", "sì va bene", "applica la proposta", "applica le modifiche"];
  const EN = ["yes", "yeah", "yep", "sure", "ok", "okay", "apply", "apply it", "approve", "I approve", "accept", "confirm", "go ahead", "do it", "sounds good", "yes apply", "yes I approve", "yes I accept", "yes please apply it", "yes, go ahead", "sure, do it", "approve it please"];
  it.each([...IT, ...EN])("«%s» approves the card that was read", (phrase) => {
    const result = recognizeCommand(phrase, { pending: READ });
    expect(result.kind).toBe("approve");
    expect(result.target).toEqual({ type: "cards", ids: ["a"], unread: [] });
    expect(result.confidence).toBeGreaterThanOrEqual(0.75);
  });

  it.each(["sì applikalo", "aprovo", "conferma", "I aprove", "acept", "okey", "applica!!", "SÌ, APPLICA."])("tolerates a slip: «%s»", (phrase) => {
    expect(kind(phrase)).toBe("approve");
  });

  it.each(["applica tutto", "approva tutte", "apply all", "sì applica tutte le modifiche", "yes apply everything", "approve all of them please"])("«%s» is approve-all", (phrase) => {
    expect(kind(phrase)).toBe("approve-all");
  });
});

describe("rejections", () => {
  const IT = ["no", "non applicare", "non applicarlo", "rifiuto", "rifiutato", "scarta", "annulla", "lascia stare", "niente", "no grazie", "non va bene", "no, non applicare", "non approvo", "non accetto"];
  const EN = ["no", "nope", "don't apply", "do not apply it", "reject", "discard", "cancel", "never mind", "leave it", "no thanks", "no, don't apply it", "I reject it"];
  it.each([...IT, ...EN])("«%s» rejects the card that was read", (phrase) => {
    const result = recognizeCommand(phrase, { pending: READ });
    expect(result.kind).toBe("reject");
    expect(result.target).toEqual({ type: "cards", ids: ["a"], unread: [] });
  });
});

describe("what is not a command", () => {
  it.each([
    "sì ma cambia il titolo", "sì però aspetta", "yes but change the title", "yes except the second file", "sì applica solo se è breve", "yes apply only if it is short", "sì cambia il finale",
    "sì mi sembra una buona idea ma voglio rileggerlo con calma", "yes I think that is a good idea but I would like to reread it first", "no non è quello che intendevo, riscrivilo",
    "sì e poi dimmi come sta il capitolo tre", "applica il tono del capitolo due al capitolo tre", "why did you apply that", "dimmi cosa applicheresti", "",
  ])("«%s» goes to the model", (phrase) => {
    expect(kind(phrase)).toBe("none");
  });

  it("a yes and a no together is nothing", () => {
    expect(kind("sì no")).toBe("none");
    expect(kind("yes cancel")).toBe("none");
    expect(kind("non")).toBe("none");
  });

  it("is nothing when no card waits: the words are an ordinary sentence", () => {
    for (const phrase of ["no", "sì", "yes", "applica", "approve all", "non applicare"]) {
      const result = recognizeCommand(phrase, { pending: { cards: [], narrated: [] } });
      expect(result.kind, phrase).toBe("none");
      expect(result.reason).toBe("no-pending-card");
      expect(recognizeCommand(phrase).kind).toBe("none");
    }
  });
});

describe("the cards that wait, and which were read", () => {
  it("never applies a card that was not read: it asks to read it", () => {
    const result = recognizeCommand("sì applica", { pending: { cards: ["a", "b"], narrated: [] } });
    expect(result).toMatchObject({ kind: "approve", reason: "not-narrated", target: { type: "cards", ids: [], unread: ["b"] } });
    expect(recognizeCommand("apply all", { pending: { cards: ["a"], narrated: [] } }).target).toEqual({ type: "cards", ids: [], unread: ["a"] });
  });

  it("a bare yes applies the LATEST card that was read; the unread ones are untouched", () => {
    expect(recognizeCommand("yes", { pending: { cards: ["a", "b", "c"], narrated: ["a", "b"] } }).target).toEqual({ type: "cards", ids: ["b"], unread: [] });
    expect(recognizeCommand("yes", { pending: { cards: ["a", "b", "c"], narrated: ["a", "b", "c"] } }).target).toEqual({ type: "cards", ids: ["c"], unread: [] });
  });

  it("apply all applies every card that was read, in order, and names the ones left", () => {
    expect(recognizeCommand("apply all", { pending: { cards: ["a", "b", "c"], narrated: ["a", "c"] } }).target).toEqual({ type: "cards", ids: ["a", "c"], unread: ["b"] });
  });

  it("a rejection acts only on a card that was read; with none read it is an ordinary sentence", () => {
    expect(recognizeCommand("no", { pending: { cards: ["a", "b"], narrated: ["a"] } }).target).toEqual({ type: "cards", ids: ["a"], unread: [] });
    expect(recognizeCommand("no", { pending: { cards: ["a"], narrated: [] } })).toMatchObject({ kind: "none", reason: "reject-not-narrated" });
  });

  it("a fuzzy hearing is still above the line; a low confidence is not carried out", () => {
    expect(recognizeCommand("applikalo", { pending: READ }).confidence).toBe(0.8);
    expect(resolveIntent({ kind: "approve", confidence: 0.5, reason: "x" }, READ)).toMatchObject({ kind: "none", reason: "low-confidence" });
  });
});

describe("navigation", () => {
  const chapters = [{ slug: "001-the-flood", title: "The flood" }, { slug: "002-glass", title: "Glass" }, { slug: "003-the-harbor", title: "The harbor" }];
  const targets = buildNavigationTargets({ bookId: "book", chapters, t: (key) => key });
  const go = (text: string) => recognizeCommand(text, { navigation: { targets } });

  it.each([
    ["vai al capitolo 3", "chapter:3"], ["vai a capitolo tre", "chapter:3"], ["portami al capitolo due", "chapter:2"], ["apri il capitolo 1", "chapter:1"], ["naviga verso il capitolo 2", "chapter:2"],
    ["go to chapter 3", "chapter:3"], ["go to chapter three", "chapter:3"], ["open chapter 2", "chapter:2"], ["take me to chapter 1", "chapter:1"], ["navigate to chapter 3", "chapter:3"],
    ["vai all'ultimo capitolo", "chapter:3"], ["go to the last chapter", "chapter:3"], ["vai a The flood", "chapter:1"],
    ["vai allo studio", "page:planning/studio"], ["go to the studio", "page:planning/studio"], ["apri le squadre editoriali", "page:team/squads"], ["open the editorial squads", "page:team/squads"],
    ["vai all'autopilot", "page:autopilot"], ["apri il cruscotto", "page:dashboard"], ["open the dashboard", "page:dashboard"], ["portami alle impostazioni", "app-settings"], ["go to settings", "app-settings"],
    ["vai alla sinossi", "page:planning"], ["open research", "page:research"], ["apri la ricerca", "page:research"], ["vai al router", "app-ai-router"], ["please go to the bible", "page:planning/bible"],
    ["vai ai ricercatori", "page:researchers"], ["go to the dashbord", "page:dashboard"],
  ])("«%s» → %s", (phrase, id) => {
    const result = go(phrase);
    expect(result.kind).toBe("navigate");
    expect(result.target).toMatchObject({ type: "page", id });
  });

  it("builds the pages from the menu, in the language of the interface, and the chapter's address", () => {
    const studio = targets.find((target) => target.id === "page:planning/studio")!;
    expect(studio.to).toBe("/app/books/book/planning/studio");
    expect(studio.aliases).toContain("nav.studio");
    expect(targets.find((target) => target.id === "chapter:3")).toMatchObject({ to: "/app/books/book/chapters/003-the-harbor", label: "The harbor" });
  });

  it("needs no card and no book for the settings", () => {
    const only = buildNavigationTargets({ t: (key) => key });
    expect(recognizeCommand("go to settings", { navigation: { targets: only } }).target).toMatchObject({ id: "app-settings" });
    expect(recognizeCommand("go to chapter 3", { navigation: { targets: only } })).toMatchObject({ kind: "navigate", target: { type: "unknown-page" } });
  });

  it("says it does not know a page it cannot find, and never guesses", () => {
    expect(go("vai al capitolo 9")).toMatchObject({ kind: "navigate", target: { type: "unknown-page", phrase: "capitolo 9" } });
    expect(go("go to the moon")).toMatchObject({ kind: "navigate", target: { type: "unknown-page", phrase: "moon" } });
    expect(go("go to chapter 13").target).toMatchObject({ type: "unknown-page" });
  });

  it("an «open» that names no page is an ordinary request, and a long or qualified one too", () => {
    expect(go("apri una discussione sul finale del libro").kind).toBe("none");
    expect(go("open the question of the ending").kind).toBe("none");
    expect(go("vai al capitolo 3 ma prima riscrivi il titolo").kind).toBe("none");
    expect(go("go to chapter 3 and then tell me what happens in the second scene please").kind).toBe("none");
    expect(go("show me").kind).toBe("none");
  });

  it("works whatever waits on screen", () => {
    expect(recognizeCommand("go to the dashboard", { pending: { cards: ["a"], narrated: [] }, navigation: { targets } }).kind).toBe("navigate");
  });

  it("classifies the words without the state", () => {
    expect(classifyUtterance("yes")).toMatchObject({ kind: "approve" });
    expect(classifyUtterance("vai al capitolo 3", targets).navigation?.page?.id).toBe("chapter:3");
  });
});
