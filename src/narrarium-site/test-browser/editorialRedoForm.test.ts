import { describe, expect, it } from "vitest";
import { builtinReaderPersonas, builtinTeamProfiles, resolveEditorialConfig, type EditorialRunConfig, type EditorialRunRequest, type OutlineChapterEntry } from "narrarium-engine";
import { formOfConfig, requestOf, teamRef, type EditorialFormContext, type ScopeLabeler } from "@/editorial/form";

// «Redo the loop»: the launcher opens with the settings of the loop that made a draft (its run is kept in the book with its whole configuration). `formOfConfig` is the inverse of
// `requestOf`: what a run was asked is what the form says again, so that the author sees it, changes what she wants and starts one round more with the rest as it was.

const entry = (number: number, title: string): OutlineChapterEntry => ({ number, path: `outline/chapters/${String(number).padStart(3, "0")}.md`, title, body: "What happens.", origin: "author", contentDigest: `d${number}` } as OutlineChapterEntry);
const TEAM = builtinTeamProfiles("en");
const READERS = builtinReaderPersonas("en");
const CONTEXT: EditorialFormContext = { entries: [entry(1, "The Gate"), entry(2, "The Harbour"), entry(3, "The Vault")], chapters: [], team: TEAM, readers: READERS, language: "en" };
const LABELS: ScopeLabeler = { saga: () => "The saga", book: () => "The Synopsis", chapter: (number, title) => `Chapter ${number}: ${title}`, scene: (number, title) => `Scene ${number}: ${title}` };
const NOW = "2026-12-01T09:00:00.000Z";

const provocateurs = TEAM.filter((profile) => profile.family === "provocateur" && profile.builtin).slice(0, 2).map(teamRef);
const guardians = TEAM.filter((profile) => profile.family === "guardian" && profile.builtin).slice(0, 2).map(teamRef);
const readers = READERS.slice(0, 2).map((reader) => reader.slug);

function configOf(request: Partial<EditorialRunRequest> = {}): EditorialRunConfig {
  const resolved = resolveEditorialConfig({
    request: {
      preset: "synopsis",
      scope: { kind: "book", ref: "book:self", label: "The Synopsis" },
      objective: "Sharper stakes from the first page.",
      rounds: { count: 3, mode: "up-to", readerRounds: 2 },
      participants: { provocateurs, guardians, guardianDialogue: true, readers, readerIdeaReview: true, researcher: true },
      targets: { score: 9 },
      apply: "ask",
      limits: { maxCalls: 150, maxCost: 2.5 },
      research: { enabled: true, maxRequests: 4, depth: "high" },
      inputs: { annotations: false, feedback: [{ source: "author", name: "Me", text: "Keep the bell.", quote: "the bell", protect: true }] },
      ...request,
    } as EditorialRunRequest,
    runId: "run-aaaaaaaa",
    now: NOW,
    createdBy: "author",
  });
  expect(resolved.problems).toEqual([]);
  return resolved.config;
}

describe("the form of a loop that already ran", () => {
  it("says again what the run was asked: preset, rounds, the voices, the readers, the vote, what happens to the result, the limits, the research, the notes", () => {
    const config = configOf();
    const form = formOfConfig(config, CONTEXT);
    expect(form.preset).toBe("synopsis");
    expect(form.objective).toBe("Sharper stakes from the first page.");
    expect([form.rounds, form.roundMode, form.readerRounds]).toEqual(["3", "up-to", "2"]);
    expect(form.provocateurs.sort()).toEqual([...provocateurs].sort());
    expect(form.guardians.sort()).toEqual([...guardians].sort());
    expect(form.guardianDialogue).toBe(true);
    expect(form.readers.sort()).toEqual([...readers].sort());
    expect(form.readerIdeaReview).toBe(true);
    expect([form.researcher, form.researchMax, form.researchDepth]).toEqual([true, "4", "high"]);
    expect(form.targetScore).toBe("9");
    expect(form.apply).toBe("ask");
    expect([form.maxCalls, form.maxCost]).toEqual(["150", "2.5"]);
    expect(form.feedback).toEqual([expect.objectContaining({ source: "author", name: "Me", text: "Keep the bell.", quote: "the bell", protect: true })]);
  });

  it("makes the same request again for the same part of the book: nothing the run was asked is lost or invented", () => {
    const config = configOf({ preset: "chapter-design", scope: { kind: "chapter", ref: "chapter:2", label: "Chapter 2: The Harbour" } });
    const form = formOfConfig(config, CONTEXT);
    expect([form.scopeKind, form.chapter]).toEqual(["chapter", "2"]);
    const request = requestOf(form, CONTEXT, LABELS);
    const again = resolveEditorialConfig({ request, runId: "run-aaaaaaaa", now: NOW, createdBy: "author" });
    expect(again.problems).toEqual([]);
    for (const part of ["preset", "mode", "objective", "rounds", "targets", "apply", "limits", "research"] as const) expect(again.config[part], part).toEqual(config[part]);
    expect(again.config.scope).toMatchObject({ kind: "chapter", ref: "chapter:2" });
    expect([...again.config.participants.provocateurs].sort()).toEqual([...config.participants.provocateurs].sort());
    expect([...again.config.participants.guardians].sort()).toEqual([...config.participants.guardians].sort());
    expect([...again.config.participants.readers].sort()).toEqual([...config.participants.readers].sort());
    expect(again.config.participants.guardianDialogue).toBe(config.participants.guardianDialogue);
    expect(again.config.inputs?.feedback.map((item) => item.text)).toEqual(config.inputs?.feedback.map((item) => item.text));
  });

  it("leaves the vote empty when it is the engine's default, and keeps the targets of the criteria of the rubric", () => {
    const plain = formOfConfig(configOf({ targets: undefined }), CONTEXT);
    expect(plain.targetScore).toBe("");
    const withCriteria = formOfConfig(configOf({ preset: "chapter-design", scope: { kind: "chapter", ref: "chapter:1", label: "" }, targets: { score: 8, criteria: { stakes: 7 } } }), CONTEXT);
    expect(withCriteria.criteriaTargets).toEqual({ stakes: "7" });
  });

  it("drops a voice the book no longer offers instead of refusing the run, and keeps the others", () => {
    const config = configOf();
    const fewer: EditorialFormContext = { ...CONTEXT, team: TEAM.filter((profile) => teamRef(profile) !== provocateurs[0]), readers: READERS.filter((reader) => reader.slug !== readers[0]) };
    const form = formOfConfig(config, fewer);
    expect(form.provocateurs).toEqual([provocateurs[1]]);
    expect(form.readers).toEqual([readers[1]]);
    const request = requestOf(form, fewer, LABELS);
    expect(resolveEditorialConfig({ request, runId: "run-bbbbbbbb", now: NOW, createdBy: "author" }).problems).toEqual([]);
  });
});
