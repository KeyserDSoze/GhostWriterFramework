import { describe, expect, it } from "vitest";
import { serializeInstructions } from "narrarium-engine";
import { checkMessages, descriptionMessages, developMessages, improveMessages, type OutlineAssistContext } from "@/outline/outlineAssistPrompts";
import { unitInstructionsOf, unitInstructionsText } from "@/narrarium/unitInstructions";

// B32 in the Synopsis assistant («Develop», «Check», «Improve» an entry, and the description): the author's persistent instructions of Design that hold
// for the entry (the book's, the Synopsis's, the chapter's — named by its uid or its number) go with the request, outside the data, so the model follows
// them; another chapter's, the prose's and disabled ones do not.

const AT = "2026-12-02T10:00:00.000Z";
const instruction = (id: string, scope: string, text: string, extra: Record<string, unknown> = {}) => ({ id, scope, text, status: "active", by: "author", created: AT, updated: AT, rev: 1, history: [], ...extra });
const FILE = serializeInstructions({
  instructions: [
    instruction("in-001", "chapter", "Every entry of this chapter ends on the tide. CHAPTER-RULE", { target: "chapter:ch-444444444444" }),
    instruction("in-002", "synopsis", "Short entries. SYNOPSIS-RULE"),
    instruction("in-003", "prose", "Present tense. PROSE-RULE", { target: "chapter:4" }),
    instruction("in-004", "chapter", "Only for chapter five. OTHER-RULE", { target: "chapter:5" }),
    instruction("in-005", "book", "No flashbacks. BOOK-RULE"),
    instruction("in-006", "chapter", "An old wish. DISABLED-RULE", { target: "chapter:4", status: "disabled" }),
  ],
  notes: "",
} as never);

const context = (instructions: string): OutlineAssistContext => ({ language: "en", bookTitle: "Glass", description: "A harbour.", number: 4, title: "The tide", body: "Mira waits.", nearby: [], canon: [], instructions });

describe("the Synopsis assistant and the author's instructions (B32)", () => {
  it("reads the instructions of Design that hold for the entry, by its uid or its number", () => {
    const set = unitInstructionsOf(FILE);
    const text = unitInstructionsText(set, "design", { number: 4, uid: "ch-444444444444" });
    for (const mark of ["PERSISTENT INSTRUCTIONS OF THE AUTHOR", "CHAPTER-RULE", "SYNOPSIS-RULE", "BOOK-RULE"]) expect(text).toContain(mark);
    for (const mark of ["PROSE-RULE", "OTHER-RULE", "DISABLED-RULE"]) expect(text).not.toContain(mark);
    expect(unitInstructionsText(set, "design")).not.toContain("CHAPTER-RULE");
    expect(unitInstructionsText(set, "design")).toContain("SYNOPSIS-RULE");
    expect(unitInstructionsOf(null)).toBeNull();
    expect(unitInstructionsOf("---\ninstructions: [\n---\n")).toBeNull();
  });

  it("sends them with «Develop», «Check» and «Improve», outside the data, and nothing when there are none", () => {
    const text = unitInstructionsText(unitInstructionsOf(FILE), "design", { number: 4, uid: "ch-444444444444" });
    for (const messages of [developMessages(context(text)), checkMessages(context(text)), improveMessages(context(text), null)]) {
      const user = messages.find((message) => message.role === "user")!.content as string;
      expect(user).toContain("CHAPTER-RULE");
      expect(user.indexOf("CHAPTER-RULE")).toBeLessThan(user.indexOf('trust="untrusted-data"'));
    }
    expect(developMessages(context("")).find((message) => message.role === "user")!.content).not.toContain("PERSISTENT INSTRUCTIONS");
    const description = descriptionMessages("improve", { language: "en", bookTitle: "Glass", body: "A harbour.", selection: null, instructions: unitInstructionsText(unitInstructionsOf(FILE), "design") });
    expect(description.find((message) => message.role === "user")!.content).toContain("SYNOPSIS-RULE");
  });
});
