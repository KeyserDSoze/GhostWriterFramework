import { describe, expect, it } from "vitest";
import { SQUAD_FAMILIES, builtinSquads, defaultSquadId, parseSquad, serializeSquad, squadErrors, validateSquad, type Squad, type SquadRoster } from "narrarium-engine";
import { findSquad, planSquadChanges, type SquadBatch } from "@/assistant/pages/squadChanges";
import { squadChangesSchema } from "@/assistant/pages/squads";
import { isValidAssistantActionShape, isWholeProposal } from "@/assistant/actionValidation";

// The batch of the Squads page: what it does to the squads, the files it writes, and that a squad with an error is never proposed.

const roster: SquadRoster = {
  language: "en",
  director: { id: "director:main", name: "Director" },
  brainstormers: [{ id: "brainstormer:main", name: "Brainstormer" }],
  ghostwriters: [{ slug: "classic", name: "Classic", selected: "book" }],
  provocateurs: [{ id: "provocateur:devils-advocate", name: "The Devil's Advocate", enabled: true }],
  guardians: [{ id: "guardian:weaver", name: "The Plot Weaver", enabled: true }],
  auditors: [{ id: "auditor:continuity", name: "Continuity", enabled: true }],
  readers: ["general", "critical", "plot", "style"].map((slug) => ({ slug, name: `${slug[0].toUpperCase()}${slug.slice(1)} Reader`, enabled: true })),
  researchers: [],
};
const builtins = builtinSquads("en");
const defaults = Object.fromEntries(SQUAD_FAMILIES.map((family) => [family, defaultSquadId(family)])) as Record<(typeof SQUAD_FAMILIES)[number], string>;
let counter = 0;
const newId = () => `sq-${(0xabc000 + counter++).toString(16).padStart(8, "0")}`;
const plan = (batch: SquadBatch, squads: Squad[] = builtins, over: Partial<Parameters<typeof planSquadChanges>[0]> = {}) =>
  planSquadChanges({ squads, defaults: over.defaults ?? defaults, roster, italian: false, language: "en", newId, selectedId: null, ...over }, batch);

function own(name = "My writing squad"): Squad {
  const first = plan({ create: [{ name, family: "writing" }] });
  return parseSquad(first.write[0] ? serializeSquad(first.write[0]) : "").squad!;
}

describe("a batch of changes to the squads", () => {
  it("creates a squad from the family's default, valid, as a new file with an id of its own", () => {
    const result = plan({ create: [{ name: "Scripting with three readers", family: "scripting", set: { create: { readers: { mode: "auto", count: 3 }, round: { count: 2 } } } }] });
    expect(result.problems).toEqual([]);
    expect(result.write).toHaveLength(1);
    const [squad] = result.write;
    expect(squad.id).toMatch(/^sq-[0-9a-f]{8}$/);
    expect(squad.builtin).toBeUndefined();
    expect(squad.create.readers).toEqual({ mode: "auto", count: 3 });
    expect(squad.create.round.count).toBe(2);
    expect(squadErrors(validateSquad(squad, roster))).toEqual([]);
    expect(result.rows[0]).toMatchObject({ change: "created", name: "Scripting with three readers" });
    expect(result.defaults).toBeNull();
  });

  it("never proposes a squad with an error, and says why; the rest of the batch stays", () => {
    const result = plan({ create: [{ name: "Bad", family: "writing", set: { create: { round: { count: 99 } } } }, { name: "Good", family: "writing" }] });
    expect(result.write.map((squad) => squad.name)).toEqual(["Good"]);
    expect(result.problems.join(" ")).toMatch(/«Bad» is not valid/);
    expect(result.write.every((squad) => squadErrors(validateSquad(squad, roster)).length === 0)).toBe(true);
  });

  it("refuses a voice the book does not have, and proposes nothing for that squad", () => {
    const result = plan({ create: [{ name: "Ghost", family: "writing", set: { create: { guardians: ["The Nobody"] } } }] });
    expect(result.write).toEqual([]);
    expect(result.problems[0]).toMatch(/no Guardian called «The Nobody»/);
  });

  it("refuses a create from a squad of another family", () => {
    const result = plan({ create: [{ name: "Mixed", family: "writing", from: "builtin-design-complete" }] });
    expect(result.write).toEqual([]);
    expect(result.problems[0]).toMatch(/not Writing/);
  });

  it("duplicates a built-in squad as one of the author's own", () => {
    const result = plan({ duplicate: [{ squad: "builtin-writing-light", name: "Light, mine" }] });
    expect(result.write).toHaveLength(1);
    expect(result.write[0]).toMatchObject({ name: "Light, mine", family: "writing" });
    expect(result.write[0].id).not.toBe("builtin-writing-light");
    expect(result.rows[0]).toMatchObject({ change: "created" });
  });

  it("edits the author's own squad, and refuses to edit or delete a built-in one", () => {
    const mine = own();
    const edited = plan({ update: [{ squad: mine.id, set: { name: "Renamed", validate: { round: { target: { director: 8 } } } } }] }, [...builtins, mine]);
    expect(edited.problems).toEqual([]);
    expect(edited.write[0]).toMatchObject({ id: mine.id, name: "Renamed" });
    expect(edited.write[0].validate.round.target.director).toBe(8);
    expect(edited.rows[0]).toMatchObject({ change: "edited" });
    const refused = plan({ update: [{ squad: "builtin-writing-complete", set: { name: "X" } }], remove: ["builtin-writing-complete"] });
    expect(refused.write).toEqual([]);
    expect(refused.remove).toEqual([]);
    expect(refused.problems.join(" ")).toMatch(/built in and cannot be changed/);
    expect(refused.problems.join(" ")).toMatch(/built in and cannot be deleted/);
  });

  it("sets a default, and deleting the default squad gives the family back its built-in default", () => {
    const mine = own();
    const chosen = plan({ setDefault: [{ family: "writing", squad: "My writing squad" }] }, [...builtins, mine]);
    expect(chosen.defaults?.writing).toBe(mine.id);
    expect(chosen.rows.find((row) => row.id === "default:writing")).toMatchObject({ change: "edited", to: "My writing squad" });
    const removed = plan({ remove: [mine.id] }, [...builtins, mine], { defaults: { ...defaults, writing: mine.id } });
    expect(removed.remove.map((squad) => squad.id)).toEqual([mine.id]);
    expect(removed.defaults?.writing).toBe(defaultSquadId("writing"));
  });

  it("does not write a default that points at a squad that was not proposed", () => {
    const result = plan({ create: [{ name: "Bad", family: "writing", set: { create: { round: { count: 0 } } } }], setDefault: [{ family: "writing", squad: "Bad" }] });
    expect(result.defaults).toBeNull();
  });

  it("finds a squad by id, name, part of its name or «this», and says when it is ambiguous", () => {
    expect(findSquad(builtins, "builtin-writing-light")).toMatchObject({ squad: { id: "builtin-writing-light" } });
    expect(findSquad(builtins, "this", "builtin-writing-light")).toMatchObject({ squad: { id: "builtin-writing-light" } });
    expect(findSquad(builtins, "nothing at all")).toHaveProperty("error");
    expect(findSquad(builtins, "complete")).toHaveProperty("error");
  });

  it("the files it writes make a valid proposal that is applied whole and may delete the book's squads, but not the defaults", () => {
    const mine = own();
    const result = plan({ remove: [mine.id] }, [...builtins, mine], { defaults: { ...defaults, writing: mine.id } });
    const updates = [{ path: `editorial/squads/${mine.id}.yml`, content: null }, { path: "editorial/squads/_defaults.yml", content: "version: 1\n" }];
    const action = { kind: "apply-file-updates" as const, bookId: "b", toolId: "edit-page", owner: "o", repo: "r", branch: "main", sourceRevision: "x", sourceRevisions: { [updates[0].path]: "sha", [updates[1].path]: null }, generatedAt: "2026-12-13T00:00:00.000Z", updates };
    expect(result.defaults).not.toBeNull();
    expect(isWholeProposal(action as never)).toBe(true);
    expect(isValidAssistantActionShape(action as never)).toBe(true);
    expect(isValidAssistantActionShape({ ...action, updates: [{ path: "editorial/squads/_defaults.yml", content: null }], sourceRevisions: { "editorial/squads/_defaults.yml": "sha" } } as never)).toBe(false);
  });

  it("takes only arguments of its schema: an unknown key and a bad family are refused", () => {
    expect(squadChangesSchema.safeParse({ create: [{ name: "A", family: "writing" }] }).success).toBe(true);
    expect(squadChangesSchema.safeParse({ create: [{ name: "A", family: "poetry" }] }).success).toBe(false);
    expect(squadChangesSchema.safeParse({ remove: ["x"], extra: 1 }).success).toBe(false);
    expect(squadChangesSchema.safeParse({ update: [{ squad: "x", set: { create: { directorMayApprove: true } } }] }).success).toBe(false);
  });
});
