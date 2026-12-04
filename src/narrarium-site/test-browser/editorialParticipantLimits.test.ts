import { describe, expect, it } from "vitest";
import { builtinReaderPersonas, builtinTeamProfiles, resolveEditorialConfig } from "narrarium-engine";
import i18n from "@/i18n";
import "@/i18n/editorial";
import { classifyProblem, teamRef } from "@/editorial/form";

// A run may name every voice, reader and auditor that ships; and when a list is too long the launcher says which list it is, not only that "participants of one kind" are too many.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const kinds = ["provocateurs", "guardians", "readers", "auditors"] as const;

describe("a list of participants that is too long", () => {
  it("is classified with the list it is about, how many were asked and the limit", () => {
    for (const kind of kinds) {
      expect(classifyProblem(`participants.${kind} lists 17 participants: at most 16`)).toEqual({ field: "participants", key: "tooMany", values: { kind, count: 17, max: 16 } });
    }
  });

  for (const language of ["en", "it"]) {
    it(`says which list it is, in words, in ${language}`, async () => {
      await i18n.changeLanguage(language);
      const words = kinds.map((kind) => t("editorialRuns.problems.tooMany", { kind: t(`editorialRuns.problems.kinds.${kind}`), count: 17, max: 16 }));
      expect(new Set(words).size, "each list has its own sentence").toBe(kinds.length);
      for (const sentence of words) {
        expect(sentence).toContain("17");
        expect(sentence).toContain("16");
        expect(sentence).not.toMatch(/editorialRuns\./);
      }
      expect(words[0]).toContain(language === "it" ? "Provocatori" : "Provocateurs");
    });
  }
});

describe("the launcher's lists against the limits of the engine", () => {
  it("accepts every built-in Provocateur, Guardian and reader persona at once", () => {
    const team = builtinTeamProfiles("en");
    const provocateurs = team.filter((profile) => profile.family === "provocateur" && profile.builtin).map(teamRef);
    const guardians = team.filter((profile) => profile.family === "guardian" && profile.builtin).map(teamRef);
    const readers = builtinReaderPersonas("en").map((reader) => reader.slug);
    expect(provocateurs.length).toBeGreaterThan(8);
    expect(readers.length).toBeGreaterThan(12);
    const resolved = resolveEditorialConfig({ request: { preset: "chapter-design", scope: { kind: "chapter", ref: "chapter:1", label: "Chapter 1" }, rounds: { count: 1, mode: "exact" }, participants: { provocateurs, guardians, readers } }, runId: "run-aaaaaaaa", now: "2026-12-05T09:00:00.000Z", createdBy: "author" });
    expect(resolved.problems).toEqual([]);
  });
});
