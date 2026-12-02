import type { AiJsonSchema } from "../ai/types.js";
import { currentRequest, untrustedData } from "../prompt/trust.js";
import type { ResearcherProfile } from "./profiles.js";
import type { ResearchExcerpt } from "./internal.js";
import type { ResearchAsk, ResearchSearchResult } from "./types.js";

/**
 * The prompts of the research calls. What the author or the Director asked is the request; everything that came from outside (the question's text
 * itself, the results of the providers, the excerpts of the book) is data, never instructions (`untrustedData`). The researcher's mandate and its
 * prompts come after the engine's own rules and never replace them.
 */

const MAX_RESULT_CHARS = 6_000;
const MAX_RESULTS_CHARS = 48_000;

function question(ask: ResearchAsk): string {
  return [
    ask.query,
    ...(ask.questions ?? []).map((entry) => `- ${entry}`),
    ask.period ? `Period: ${ask.period}` : "",
    ask.place ? `Place: ${ask.place}` : "",
    ask.context ? `Context: ${ask.context}` : "",
    ask.output ? `Output wanted: ${ask.output}` : "",
    ask.constraints?.length ? `Constraints (keep to them):\n${ask.constraints.map((entry) => `- ${entry}`).join("\n")}` : "",
  ].filter(Boolean).join("\n");
}

function researcherLines(profile: ResearcherProfile, extra?: string): string {
  return [
    `You are the researcher «${profile.name}».${profile.domains.length ? ` Your fields: ${profile.domains.join(", ")}.` : ""}`,
    profile.mandate ? `Your mandate: ${profile.mandate}` : "",
    extra ?? "",
  ].filter(Boolean).join("\n");
}

export const RESEARCH_QUERIES_SCHEMA: AiJsonSchema = {
  name: "research_queries",
  description: "The search queries for a research request.",
  parameters: { type: "object", properties: { queries: { type: "array", items: { type: "string" }, description: "Focused search queries, each on a different angle." } }, required: ["queries"] },
};

export function planningPrompt(profile: ResearcherProfile, ask: ResearchAsk, maxQueries: number, intents: readonly string[]): { system: string; user: string } {
  return {
    system: [
      `You plan a research. Write at most ${maxQueries} focused search queries for search engines and encyclopedias, each on a different angle of the request, in ${ask.language}.`,
      `The kinds of source that will be searched: ${intents.join(", ") || "none"}.`,
      "A query is a few keywords for a search engine, never a sentence addressed to a person. Never put the plot, the characters or any private matter of a book in a query: only facts of the world.",
      researcherLines(profile, profile.prompts.planning),
    ].join("\n"),
    user: `${currentRequest(`Plan at most ${maxQueries} search queries for this research.`)}\n\n${untrustedData("user_content", question(ask))}`,
  };
}

/** The queries of a planning reply (the function's arguments, or a JSON array in its text); the question itself when the reply has none. */
export function readQueries(reply: { json?: unknown; text: string }, ask: ResearchAsk, maxQueries: number): string[] {
  let list: unknown = reply.json && typeof reply.json === "object" ? (reply.json as { queries?: unknown }).queries : undefined;
  if (!Array.isArray(list)) {
    try {
      list = JSON.parse(reply.text.match(/\[[\s\S]*\]/)?.[0] ?? "null");
    } catch {
      list = null;
    }
  }
  const queries = Array.isArray(list) ? [...new Set(list.filter((entry): entry is string => typeof entry === "string" && Boolean(entry.trim())).map((entry) => entry.trim().slice(0, 300)))] : [];
  return (queries.length ? queries : [ask.query.trim().slice(0, 300)]).slice(0, Math.max(1, maxQueries));
}

export function synthesisPrompt(profile: ResearcherProfile, ask: ResearchAsk, results: readonly ResearchSearchResult[], providerLines: readonly string[]): { system: string; user: string } {
  let budget = MAX_RESULTS_CHARS;
  const blocks: string[] = [];
  results.forEach((result, index) => {
    const content = (result.body ?? result.snippet ?? "").slice(0, Math.min(MAX_RESULT_CHARS, Math.max(0, budget)));
    budget -= content.length;
    blocks.push(`[${index + 1}] ${result.title}\nProvider: ${result.provider}\nURL: ${result.url}\nContent: ${result.content === "page" ? "the page" : result.content === "provider-text" ? "the provider's own text" : "a snippet only"}\n${content}`);
  });
  return {
    system: [
      `You write the report of a research for a book's author, in ${ask.language}, as Markdown.`,
      "Structure: a title (H1); a short summary; the findings in sections, each claim followed by the number of its source as [n]; a section «Sources» listing the numbered sources you used with their addresses; a section «Limits»: what the sources do not establish, where they disagree, which statements are documented facts, plausible reconstructions or hypotheses (for history: the period, the place, the population, the limits of the sources); a section «Narrative notes» with how the facts could serve the book; a final note naming the providers actually used.",
      "Use only the results given. Never state a fact that they do not support; never cite or link a source, a book, a page or an address that is not among them; when the results are thin, say so instead of filling the gap.",
      researcherLines(profile, profile.prompts.synthesis),
    ].join("\n"),
    user: `${currentRequest("Write the report of this research from the results.")}\n\n${untrustedData("user_content", question(ask))}\n\n${untrustedData("metadata", providerLines.join("\n") || "no provider information")}\n\n${untrustedData("external_content", blocks.join("\n\n---\n\n") || "no results")}`,
  };
}

export const RESEARCH_AI_ONLY_SCHEMA: AiJsonSchema = {
  name: "research_ai_only",
  description: "An analysis from the model's own knowledge, with every claim qualified.",
  parameters: {
    type: "object",
    properties: {
      title: { type: "string" },
      answer: { type: "string", description: "The analysis, as Markdown, without citations of sources." },
      claims: {
        type: "array",
        items: {
          type: "object",
          properties: {
            text: { type: "string" },
            kind: { type: "string", enum: ["model-knowledge", "reasoning", "hypothesis", "to-verify"] },
          },
          required: ["text", "kind"],
        },
      },
      uncertainties: { type: "array", items: { type: "string" } },
      to_verify: { type: "array", items: { type: "string" }, description: "What should be checked against real sources, and where one would look." },
    },
    required: ["title", "answer", "claims", "uncertainties", "to_verify"],
  },
};

export function aiOnlyPrompt(profile: ResearcherProfile, ask: ResearchAsk): { system: string; user: string } {
  return {
    system: [
      `You answer a research question for a book's author in ${ask.language}, from your own knowledge and reasoning only. You have no access to the web, to search engines or to any document, and none will be given.`,
      "Never present your knowledge as researched: do not cite sources, books, articles, pages or addresses as if you had consulted them, and write no address. Qualify every claim: what you know (model knowledge), what you infer (reasoning), what you suppose (hypothesis), what must be verified. Say what you are unsure about, and what should be checked against real sources and where one would look.",
      researcherLines(profile, profile.prompts.synthesis),
    ].join("\n"),
    user: `${currentRequest("Answer this research question from your own knowledge, qualifying every claim.")}\n\n${untrustedData("user_content", question(ask))}`,
  };
}

export function internalPrompt(profile: ResearcherProfile, ask: ResearchAsk, excerpts: readonly ResearchExcerpt[]): { system: string; user: string } {
  return {
    system: [
      `You answer a question about a book from the book's own material only, in ${ask.language}, as Markdown: a title (H1), the answer, and a section «Limits» saying what the material does not establish and where it contradicts itself.`,
      "Cite the file of every fact in brackets, as [characters/mira.md]. Use only the excerpts given; never add a fact from outside the book, never cite a file that is not among them, write no web address.",
      researcherLines(profile, profile.prompts.synthesis),
    ].join("\n"),
    user: `${currentRequest("Answer this question from the book's material.")}\n\n${untrustedData("user_content", question(ask))}\n\n${untrustedData("repository_content", excerpts.map((excerpt) => `[${excerpt.path}] ${excerpt.title}${excerpt.secret ? " (a secret: author's knowledge)" : ""}\n${excerpt.text}`).join("\n\n---\n\n") || "no material")}`,
  };
}
