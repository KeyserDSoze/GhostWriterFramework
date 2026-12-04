import { describe, expect, it } from "vitest";
import { builtinReaderPersonas, builtinTeamProfiles, resolveEditorialConfig, type EditorialRunConfig, type EditorialRunRequest, type OutlineChapterEntry } from "narrarium-engine";
import { chapterBatchRequests } from "@/editorial/chapterBatch";
import { classifyProblem, formOfConfig, initialRunForm, requestOf, type EditorialFormContext, type EditorialRunForm, type ScopeLabeler } from "@/editorial/form";
import { redoForm, redoRequests, summarizeLastLoop, type LastLoop } from "@/editorial/redoLoop";

// «No limit» for the calls of a run, in the data of the launcher: an empty field is `limits.maxCalls: null` in the request (the engine's «no limit»), a number is as it was, and what
// the engine refuses (0, 5001, a fraction, text) is still refused, said next to the field. The inverse (`formOfConfig`) gives an empty field for a run saved without a calls limit.

const entry = (number: number, title: string): OutlineChapterEntry => ({ number, path: `outline/chapters/${String(number).padStart(3, "0")}.md`, title, body: "What happens.", origin: "author", contentDigest: `d${number}`, intact: false, frontmatter: {} });
const CONTEXT: EditorialFormContext = { entries: [entry(1, "The Gate"), entry(2, "The Harbour"), entry(3, "The Vault")], chapters: [], team: builtinTeamProfiles("en"), readers: builtinReaderPersonas("en"), language: "en" };
const LABELS: ScopeLabeler = { saga: () => "The saga", book: () => "The book", chapter: (number, title) => `Chapter ${number}: ${title}`, scene: (number, title) => `Scene ${number}: ${title}` };
const NOW = "2026-12-01T10:00:00.000Z";

const bookForm = (patch: Partial<EditorialRunForm> = {}): EditorialRunForm => ({ ...initialRunForm(CONTEXT, "book-review"), ...patch });
const resolve = (request: EditorialRunRequest) => resolveEditorialConfig({ request, runId: "run-preview0", now: NOW, createdBy: "author" });
const problemsOf = (form: EditorialRunForm) => resolve(requestOf(form, CONTEXT, LABELS)).problems.map(classifyProblem);

describe("the calls field of the launcher", () => {
  it("starts at 200, as it always did, and the cost field starts empty", () => {
    const form = initialRunForm(CONTEXT);
    expect([form.maxCalls, form.maxCost]).toEqual(["200", ""]);
    expect(resolve(requestOf(form, CONTEXT, LABELS)).config.limits.maxCalls).toBe(200);
  });

  it("empty means no limit: the request says null, the engine takes it without a problem and the run has no calls limit", () => {
    for (const empty of ["", "   "]) {
      const request = requestOf(bookForm({ maxCalls: empty }), CONTEXT, LABELS);
      expect(request.limits).toEqual({ maxCalls: null });
      const { config, problems } = resolve(request);
      expect(problems).toEqual([]);
      expect("maxCalls" in config.limits).toBe(false);
    }
  });

  it("a number is the limit, as before, with the cost limit beside it when there is one", () => {
    expect(requestOf(bookForm({ maxCalls: "120" }), CONTEXT, LABELS).limits).toEqual({ maxCalls: 120 });
    expect(requestOf(bookForm({ maxCalls: " 5000 ", maxCost: "2,5" }), CONTEXT, LABELS).limits).toEqual({ maxCalls: 5000, maxCost: 2.5 });
    expect(requestOf(bookForm({ maxCalls: "", maxCost: "3" }), CONTEXT, LABELS).limits).toEqual({ maxCalls: null, maxCost: 3 });
    const { config, problems } = resolve(requestOf(bookForm({ maxCalls: "1" }), CONTEXT, LABELS));
    expect(problems).toEqual([]);
    expect(config.limits.maxCalls).toBe(1);
  });

  it.each(["0", "5001", "1.5", "-3", "abc", "12abc"])("«%s» is still a problem, said next to the field with its range", (typed) => {
    expect(problemsOf(bookForm({ maxCalls: typed }))).toEqual([{ field: "maxCalls", key: "maxCalls", values: { min: 1, max: 5000 } }]);
  });

  it("both limits empty is a run with no limit on its money or its calls, and it has no problem", () => {
    const { config, problems } = resolve(requestOf(bookForm({ maxCalls: "", maxCost: "" }), CONTEXT, LABELS));
    expect(problems).toEqual([]);
    expect([config.limits.maxCalls, config.limits.maxCost]).toEqual([undefined, undefined]);
  });
});

function savedConfig(limits: Record<string, unknown>): EditorialRunConfig {
  const { config } = resolve({ preset: "chapter-design", scope: { kind: "chapter", ref: "chapter:2", chapter: 2, label: "Chapter 2: The Harbour" }, rounds: { count: 2, mode: "exact" } });
  return { ...config, limits: { maxRetries: 1, concurrency: 3, ...limits } };
}

describe("the form of a run that ran", () => {
  it("has an empty calls field for a run saved without a calls limit, and the number for one saved with it", () => {
    expect(formOfConfig(savedConfig({}), CONTEXT).maxCalls).toBe("");
    expect(formOfConfig(savedConfig({ maxCalls: null }), CONTEXT).maxCalls).toBe("");
    expect(formOfConfig(savedConfig({ maxCalls: 150 }), CONTEXT).maxCalls).toBe("150");
    expect(formOfConfig(savedConfig({ maxCalls: 150, maxCost: 2.5 }), CONTEXT)).toMatchObject({ maxCalls: "150", maxCost: "2.5" });
    expect(formOfConfig(savedConfig({}), CONTEXT).maxCost).toBe("");
  });

  it("is the inverse of the request: a run with no calls limit asks for none again", () => {
    for (const limits of [{}, { maxCalls: 150 }, { maxCost: 4 }, { maxCalls: 7, maxCost: 1.25 }]) {
      const config = savedConfig(limits);
      const again = resolve(requestOf(formOfConfig(config, CONTEXT), CONTEXT, LABELS)).config;
      expect(again.limits.maxCalls).toBe(config.limits.maxCalls);
      expect(again.limits.maxCost).toBe(config.limits.maxCost);
    }
  });
});

describe("the quick loop and the loops for several chapters", () => {
  const lastWith = (limits: Record<string, unknown>): LastLoop => {
    const config = savedConfig(limits);
    return { runId: "run-aaaaaaaa", config, createdAt: config.createdAt };
  };

  it("the quick loop opens with the calls limit of the last loop, and an empty field when it had none", () => {
    expect(redoForm(lastWith({ maxCalls: 150 }), CONTEXT, { kind: "entry", number: 2 }).maxCalls).toBe("150");
    expect(redoForm(lastWith({}), CONTEXT, { kind: "entry", number: 2 }).maxCalls).toBe("");
    expect(redoForm(null, CONTEXT, { kind: "entry", number: 2 }).maxCalls).toBe("200");
    const requests = redoRequests(redoForm(lastWith({}), CONTEXT, { kind: "entry", number: 2 }), [{ kind: "entry", number: 2 }, { kind: "entry", number: 3 }], CONTEXT, LABELS);
    expect(requests.map((request) => request.limits)).toEqual([{ maxCalls: null }, { maxCalls: null }]);
  });

  it("says the last loop's calls limit as a number, or says it had none", () => {
    expect(summarizeLastLoop(lastWith({ maxCalls: 150 }).config).maxCalls).toBe(150);
    const none = summarizeLastLoop(lastWith({}).config);
    expect(none.maxCalls).toBeUndefined();
    expect("maxCalls" in none).toBe(false);
    expect(summarizeLastLoop(lastWith({ maxCalls: null }).config).maxCalls).toBeUndefined();
  });

  it("one run for each chapter keeps the form's empty field: every request says no calls limit", () => {
    const form = { ...initialRunForm(CONTEXT, "chapter-design"), maxCalls: "", maxCost: "5" };
    const requests = chapterBatchRequests(form, [1, 2, 3], CONTEXT, LABELS);
    expect(requests).toHaveLength(3);
    for (const request of requests) {
      expect(request.limits).toEqual({ maxCalls: null, maxCost: 5 });
      expect(resolve(request).problems).toEqual([]);
    }
    expect(chapterBatchRequests({ ...form, maxCalls: "300" }, [1, 2], CONTEXT, LABELS).map((request) => request.limits)).toEqual([{ maxCalls: 300, maxCost: 5 }, { maxCalls: 300, maxCost: 5 }]);
  });
});
