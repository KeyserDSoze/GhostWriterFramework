import { describe, expect, it } from "vitest";
import { designDraftOf, designOfDraft, designPatchOf, filledDesignFields, sameDesign } from "@/outline/designDraft";

describe("the design of an entry, as its card edits it", () => {
  it("keeps the lists as lines, sends every field (null for the empty ones), and tells a draft that says the same from one that does not", () => {
    const design = { goal: "Learn the truth", pov: ["Mira", "Orrin"], cliffhanger: true };
    const draft = designDraftOf(design);
    expect(draft).toEqual({ goal: "Learn the truth", pov: "Mira\nOrrin", cliffhanger: true });
    expect(sameDesign(draft, design)).toBe(true);
    expect(sameDesign({ ...draft, pov: "Mira\nOrrin\n\n" }, design)).toBe(true);
    expect(sameDesign({ ...draft, ending: "A door closes." }, design)).toBe(false);
    expect(sameDesign(undefined, design)).toBe(true);
    const patch = designPatchOf({ ...draft, events: "- One\n- Two", cliffhanger: false });
    expect(patch.events).toEqual(["One", "Two"]);
    expect(patch.cliffhanger).toBeNull();
    expect(patch.notes).toBeNull();
    expect(designOfDraft({ goal: "  x  ", scenes: "a\n\nb" })).toEqual({ goal: "x", scenes: ["a", "b"] });
    expect(filledDesignFields(design)).toBe(3);
    expect(filledDesignFields(undefined)).toBe(0);
  });
});
