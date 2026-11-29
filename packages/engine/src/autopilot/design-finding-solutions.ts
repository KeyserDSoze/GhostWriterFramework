import { requireStructuredFields } from "../ai/structured.js";
import { AI_CAPABILITIES, AiReplyRejectedError, type AiJsonSchema } from "../ai/types.js";
import { designText } from "../book/design.js";
import type { OutlineChapterEntry } from "../book/outline.js";
import { brainstormerPrompt } from "../profiles/brainstormer.js";
import { asArray, asRecord } from "../util/json.js";
import { clipText, isItalian, languageName, truncate } from "../util/text.js";
import { FINDING_SOLUTION_CHARACTERS, FINDING_SOLUTIONS_PER_CALL, type CoherenceFinding } from "./design-review-types.js";
import { findingsWithoutSolution, nextSolvingBatch, readDesignSolving, repeatsSolution, solutionId, solutionsOf, withSolution } from "./design-solutions.js";
import { designArchitectSystem } from "./prompts.js";
import { bookHeader, briefBlock, data, directorGuidance, directorTaste, outlineOf, outputLimit, request, type TaskContext, type TaskResult } from "./tasks.js";

/**
 * A solution for a few findings of the analysis of the design (#134, `design-finding-solutions`), written by the Brainstormer with the director's taste and red lines at its
 * side: what to change, and in which chapters, in the language of the book. A first solution for the findings the analysis left without one (after every analysis), or
 * another one, different from the ones a finding has, for the findings the author asked it of (a run of solutions, `AutopilotDesign.solving`). Each is kept with its finding,
 * for the author to choose; nothing of the Synopsis is written.
 */

const string = { type: "string" } as const;

/** The reply: a solution for every finding asked. */
export const DESIGN_FINDING_SOLUTIONS_TOOL: AiJsonSchema = {
  name: "design_finding_solutions",
  description: "A concrete solution for every problem of the design that was asked.",
  parameters: {
    type: "object",
    properties: {
      solutions: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { ...string, description: "The id of the problem, as given (for example a-1f2e3d4c)." },
            text: { ...string, description: `The solution: what to change, in which chapter, in a few sentences (at most ${FINDING_SOLUTION_CHARACTERS} characters).` },
            chapters: { type: "array", items: { type: "integer" }, description: "The chapters the solution changes." },
          },
          required: ["id", "text", "chapters"],
        },
      },
    },
    required: ["solutions"],
  },
};

const SOLUTIONS_ROLE = [
  "Now you solve problems of the design, with the director at your side: for every problem listed, propose ONE concrete solution: what to change, in which chapter, in a few sentences, so that the author can apply it as it is.",
  "Keep the director's taste and never cross the red lines. Keep what works; change only what the problem needs, and never contradict the chapters around.",
  "A problem in the author's own entries is hers: say what she could change there; the autopilot never rewrites them.",
  "When a problem lists the solutions it already has, propose a different one: another way to solve it, not the same words.",
].join("\n");

/** Characters of the design of a chapter the prompt keeps. */
const CHAPTER_CHARACTERS = 1500;

function chapterBlock(entry: OutlineChapterEntry): string {
  const design = designText(entry.design, CHAPTER_CHARACTERS);
  const body = entry.body.trim();
  return `Chapter ${entry.number}${entry.title ? ` «${entry.title}»` : ""}${entry.intact ? "" : " (the author's entry)"}:\n${[body ? truncate(body.replace(/\s+/g, " "), design ? 400 : CHAPTER_CHARACTERS) : "", design].filter(Boolean).join("\n")}`;
}

function problemBlock(finding: CoherenceFinding): string {
  const owner = finding.owner === "author" ? "; the author's entries" : finding.owner === "both" ? "; some of the author's entries" : "";
  const where = finding.chapters.length ? `chapters ${finding.chapters.join(", ")}` : "the whole book";
  const had = solutionsOf(finding);
  return [
    `PROBLEM [${finding.id}] (${finding.severity}, ${finding.kind}; ${where}; revise ${finding.requires.join(", ") || "-"}${owner}): ${finding.text}`,
    had.length ? `  Solutions it has (propose a different one):\n${had.map((entry, index) => `  ${index + 1}. ${clipText(entry.text, 400)}`).join("\n")}` : "",
  ].filter(Boolean).join("\n");
}

/** The solutions of a reply, checked: one for every finding asked, whole, new, naming chapters of the book. Throws a retryable `AiReplyRejectedError`. */
export function readFindingSolutions(value: unknown, input: { asked: readonly CoherenceFinding[]; chapters: ReadonlySet<number> }): Map<string, { text: string; chapters: number[] }> {
  const subject = "The solutions of the problems";
  if (!Array.isArray(value)) throw new AiReplyRejectedError(`${subject} were rejected: the field "solutions" must be a list.`);
  const byId = new Map(input.asked.map((finding) => [finding.id, finding]));
  const read = new Map<string, { text: string; chapters: number[] }>();
  const problems: string[] = [];
  for (const raw of value) {
    const item = asRecord(raw);
    const id = typeof item.id === "string" ? item.id.trim().replace(/^\[|\]$/g, "") : "";
    const finding = byId.get(id);
    const text = typeof item.text === "string" ? item.text.trim() : "";
    if (!finding) problems.push(`«${id.slice(0, 20)}» is not a problem that was asked`);
    else if (read.has(id)) problems.push(`${id} is solved twice`);
    else if (!text) problems.push(`the solution of ${id} says nothing`);
    else if (text.length > FINDING_SOLUTION_CHARACTERS) problems.push(`the solution of ${id} is ${text.length} characters long, over the ${FINDING_SOLUTION_CHARACTERS} allowed: return it shorter, whole`);
    else if (repeatsSolution(finding, text)) problems.push(`the solution of ${id} repeats one it has: propose a different one`);
    else {
      const chapters = [...new Set(asArray(item.chapters).map((entry) => (typeof entry === "number" ? entry : Number(entry))).filter((number) => Number.isInteger(number) && input.chapters.has(number)))].sort((left, right) => left - right);
      read.set(id, { text, chapters: chapters.length ? chapters : [...finding.requires] });
    }
  }
  const missing = input.asked.filter((finding) => !read.has(finding.id)).map((finding) => finding.id);
  if (missing.length) problems.push(`no solution for ${missing.join(", ")}`);
  if (problems.length) throw new AiReplyRejectedError(`${subject} were rejected: ${problems.slice(0, 5).join("; ")}${problems.length > 5 ? `; and ${problems.length - 5} more` : ""}. Return one solution for every problem, by its id.`);
  return read;
}

export async function runDesignFindingSolutions(ctx: TaskContext): Promise<TaskResult> {
  const design = ctx.state.design;
  const coherence = design?.coherence;
  const italian = isItalian(ctx.language);
  const solving = readDesignSolving(design?.solving);
  // A run of solutions asks another one for the findings the author named; after an analysis, the findings without one get their first.
  const ids = solving ? nextSolvingBatch(ctx.state) : findingsWithoutSolution(design).slice(0, FINDING_SOLUTIONS_PER_CALL).map((finding) => finding.id);
  const asked = ids.map((id) => coherence?.findings.find((finding) => finding.id === id)).filter((finding): finding is CoherenceFinding => Boolean(finding));
  const finish = (summary: string): TaskResult => {
    if (design && solving) design.solving = { ...solving, done: [...new Set([...solving.done, ...ids])] };
    return { changes: [], summary };
  };
  if (!design || !coherence || !asked.length) return finish(italian ? "Nessun problema da risolvere." : "No problem to solve.");
  const entries = await outlineOf(ctx).chapters();
  const numbers = new Set(entries.map((entry) => entry.number));
  const named = new Set(asked.flatMap((finding) => [...finding.chapters, ...finding.requires]));
  const response = await ctx.ai({
    capability: AI_CAPABILITIES.writer,
    label: "autopilot:design-finding-solutions",
    system: `${designArchitectSystem(ctx.language, ctx.brainstormer ? brainstormerPrompt(ctx.brainstormer) : null)}\n\n${SOLUTIONS_ROLE}`,
    user: `${request([
      `Propose a solution for each of the ${asked.length === 1 ? "problem" : `${asked.length} problems`} of the design below, in ${languageName(ctx.language)}.`,
      `Each solution says what to change and in which chapter, in at most ${FINDING_SOLUTION_CHARACTERS} characters; name only chapters of the book.`,
    ])}\n\n${data([
      bookHeader(ctx),
      briefBlock(ctx),
      `THE DIRECTOR'S TASTE:\n${directorTaste(ctx.director) || "-"}`,
      directorGuidance(ctx),
      `THE CHAPTERS THE PROBLEMS NAME:\n${entries.filter((entry) => named.has(entry.number)).map(chapterBlock).join("\n\n") || "-"}`,
      `THE PROBLEMS:\n${asked.map(problemBlock).join("\n\n")}`,
    ])}`,
    json: DESIGN_FINDING_SOLUTIONS_TOOL,
    maxOutputTokens: outputLimit(ctx, 450 * asked.length + 300),
    temperature: solving ? 0.9 : 0.6,
  });
  const output = requireStructuredFields(response.json, { solutions: "present" }, "The solutions of the problems");
  const read = readFindingSolutions(output.solutions, { asked, chapters: numbers });
  const at = ctx.now().toISOString();
  design.coherence = {
    ...coherence,
    findings: coherence.findings.map((finding) => {
      const solution = read.get(finding.id);
      return solution ? withSolution(finding, { id: solutionId(finding.id, solution.text, at), text: solution.text, chapters: solution.chapters, by: "ai", at }) : finding;
    }),
  };
  ctx.insight(
    "info",
    solving
      ? (italian ? `${asked.length === 1 ? "Una nuova soluzione" : `${asked.length} nuove soluzioni`} ti aspetta${asked.length === 1 ? "" : "no"} nello Studio` : `${asked.length === 1 ? "A new solution waits" : `${asked.length} new solutions wait`} for you in the Studio`)
      : (italian ? `Una soluzione per ${asked.length === 1 ? "un problema" : `${asked.length} problemi`} del progetto` : `A solution for ${asked.length === 1 ? "one problem" : `${asked.length} problems`} of the design`),
    asked.slice(0, 6).map((finding) => `- ${clipText(finding.text, 120)} → ${clipText(read.get(finding.id)!.text, 200)}`).join("\n"),
  );
  return finish(`${asked.length} solution${asked.length === 1 ? "" : "s"}`);
}
