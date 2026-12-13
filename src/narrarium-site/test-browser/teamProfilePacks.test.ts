import { describe, expect, it } from "vitest";
import { builtinAuditors, builtinResearchers, mergeAuditors, mergeResearchers, parseAuditor, parseResearcher } from "narrarium-engine";
import { planProfileChanges } from "@/assistant/pages/profileBatch";
import { auditorAdapter, auditorChangesSchema } from "@/assistant/pages/auditors";
import { researcherAdapter, researcherChangesSchema } from "@/assistant/pages/researchers";
import { brainstormerProfileSchema, selectedBrainstormerBook } from "@/assistant/pages/brainstormer";
import { isValidAssistantActionShape } from "@/assistant/actionValidation";
import type { AuditorCatalog } from "@/auditors/catalog";
import type { ResearcherCatalog } from "@/research/researchers";

// The batches of the Auditors and Researchers pages (written with the pages' own functions), and the choice of a Brainstormer profile in book.md.

const auditorCatalog = (files: AuditorCatalog["files"] = {}): AuditorCatalog => ({ language: "en", auditors: mergeAuditors({ builtins: builtinAuditors("en"), book: Object.values(files).map((file) => parseAuditor(file.content, { path: file.path, hash: file.hash, source: "book" })) }), files });
const researcherCatalog = (files: ResearcherCatalog["files"] = {}): ResearcherCatalog => {
  const below = mergeResearchers({ builtins: builtinResearchers("en") });
  return { language: "en", layer: "book", below, researchers: mergeResearchers({ builtins: builtinResearchers("en"), book: Object.values(files).map((file) => parseResearcher(file.content, { path: file.path, hash: file.hash, source: "book" })) }), files };
};
const options = { italian: false, language: "en" };

describe("a batch of changes to the auditors", () => {
  it("creates an auditor with the fields asked for, as a new file the engine reads back without problems", () => {
    const catalog = auditorCatalog();
    const plan = planProfileChanges(auditorAdapter(catalog), { create: [{ name: "Timeline Keeper", set: { maxFindings: 7, blocking: true, categories: ["timeline"] } }] }, options);
    expect(plan.problems).toEqual([]);
    expect(plan.rows[0]).toMatchObject({ name: "Timeline Keeper", change: "created" });
    expect(plan.changes[0].path).toBe("auditors/timeline-keeper.md");
    const written = parseAuditor(plan.changes[0].content ?? "", { path: plan.changes[0].path });
    expect(written).toMatchObject({ name: "Timeline Keeper", maxFindings: 7, blocking: true, categories: ["timeline"] });
    expect(written.warnings ?? []).toEqual([]);
  });

  it("turns a built-in auditor off in the book instead of deleting it, and deletes the book's own", () => {
    const first = planProfileChanges(auditorAdapter(auditorCatalog()), { create: [{ name: "Mine" }] }, options);
    const files = { [first.changes[0].path]: { path: first.changes[0].path, content: first.changes[0].content ?? "", hash: "h1" } };
    const catalog = auditorCatalog(files);
    const builtin = catalog.auditors.find((auditor) => auditor.builtin && auditor.enabled)!;
    const plan = planProfileChanges(auditorAdapter(catalog), { remove: [builtin.name, "Mine"] }, options);
    expect(plan.rows.find((row) => row.name === builtin.name)).toMatchObject({ change: "turned-off", kept: true, builtin: true });
    expect(plan.rows.find((row) => row.name === "Mine")).toMatchObject({ change: "removed" });
    expect(plan.changes.find((change) => change.content === null)).toMatchObject({ path: "auditors/mine.md", expectedHash: "h1" });
    const action = { kind: "apply-file-updates" as const, bookId: "b", toolId: "edit-page", owner: "o", repo: "r", branch: "main", sourceRevision: "x", sourceRevisions: Object.fromEntries(plan.changes.map((change) => [change.path, "sha"])), generatedAt: "2026-12-13T00:00:00.000Z", updates: plan.changes.map((change) => ({ path: change.path, content: change.content })) };
    expect(isValidAssistantActionShape(action as never)).toBe(true);
  });

  it("refuses a field value the page would not save, and the criteria of the editorial evaluation", () => {
    const catalog = auditorCatalog();
    const some = catalog.auditors.find((auditor) => !auditor.evaluationStyle && auditor.id !== "auditor:editorial-evaluation")!;
    const bad = planProfileChanges(auditorAdapter(catalog), { update: [{ voice: some.name, set: { maxFindings: 0 } }] }, options);
    expect(bad.changes).toEqual([]);
    expect(bad.problems[0]).toMatch(/maxFindings/);
    const editorial = catalog.auditors.find((auditor) => auditor.id === "auditor:editorial-evaluation");
    if (editorial) {
      const refused = planProfileChanges(auditorAdapter(catalog), { update: [{ voice: editorial.name, set: { mandate: "x" } }] }, options);
      expect(refused.problems[0]).toMatch(/evaluation style/);
    }
  });

  it("does not take a secrets setting: the schema has none", () => {
    expect(auditorChangesSchema.safeParse({ update: [{ voice: "x", set: { secrets: "author" } }] }).success).toBe(false);
    expect(auditorChangesSchema.safeParse({ update: [{ voice: "x", set: { maxFindings: 5 } }] }).success).toBe(true);
  });
});

describe("a batch of changes to the researchers", () => {
  it("creates a researcher with its domain and depth, and says what changed", () => {
    const plan = planProfileChanges(researcherAdapter(researcherCatalog()), { create: [{ name: "Medievalist", set: { domains: ["medieval history"], depth: "high", maxDepth: "high" } }] }, options);
    expect(plan.problems).toEqual([]);
    expect(plan.rows[0]).toMatchObject({ change: "created", name: "Medievalist" });
    expect(plan.changes[0].path).toBe("researchers/medievalist.md");
    const written = parseResearcher(plan.changes[0].content ?? "", { path: plan.changes[0].path });
    expect(written).toMatchObject({ name: "Medievalist", domains: ["medieval history"], depth: "high" });
  });

  it("turns a built-in researcher on in the book with a file of its own; removing a built-in one turns it off", () => {
    const catalog = researcherCatalog();
    const off = catalog.researchers.find((researcher) => !researcher.enabled)!;
    const on = catalog.researchers.find((researcher) => researcher.enabled)!;
    const plan = planProfileChanges(researcherAdapter(catalog), { enable: [off.name], remove: [on.name] }, options);
    expect(plan.rows.find((row) => row.name === off.name)).toMatchObject({ change: "turned-on", after: true });
    expect(plan.rows.find((row) => row.name === on.name)).toMatchObject({ change: "turned-off", kept: true });
    expect(plan.changes.every((change) => change.content !== null)).toBe(true);
  });

  it("clamps nothing silently into an invalid profile: a researcher with no mode is refused", () => {
    const catalog = researcherCatalog();
    const some = catalog.researchers[0];
    const plan = planProfileChanges(researcherAdapter(catalog), { update: [{ voice: some.name, set: { modes: [] } }] }, options);
    expect(plan.changes).toEqual([]);
    expect(plan.problems[0]).toMatch(/modes/);
    expect(researcherChangesSchema.safeParse({ update: [{ voice: "x", set: { secrets: "author" } }] }).success).toBe(false);
  });
});

describe("the Brainstormer profiles", () => {
  it("choosing a profile sets brainstormer_profile in book.md and keeps every other key and the body", () => {
    const book = "---\ntitle: The Glass Harbor\nlanguage: en\n---\n\nA book.\n";
    const next = selectedBrainstormerBook(book, "brainstormer:custom:bold");
    expect(next).toMatch(/title: The Glass Harbor/);
    expect(next).toMatch(/brainstormer_profile: brainstormer:custom:bold/);
    expect(next).toMatch(/A book\.\n$/);
    expect(selectedBrainstormerBook(null, "brainstormer:main")).toMatch(/brainstormer_profile: brainstormer:main/);
  });

  it("the profile tool takes create, select and remove, nothing else", () => {
    expect(brainstormerProfileSchema.safeParse({ create: [{ name: "Bold", set: { boldness: 9 } }], select: "Bold" }).success).toBe(true);
    expect(brainstormerProfileSchema.safeParse({ remove: ["x"], other: true }).success).toBe(false);
  });
});
