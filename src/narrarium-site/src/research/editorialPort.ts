import { createResearchPort, readResearchArchiveEntry, researchEntryToReport, type ResearchPort, type ResearchReport, type ResearchRequestInput } from "narrarium-engine";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { browserResearchPorts, siteResearchCapability, type ResearchHostOverrides } from "@/research/engine";
import { researcherById, researchersForBook } from "@/research/researchers";
import { resolveWorkingCopyToken, type AppSettings, type BookEntry } from "@/types/settings";

/**
 * The Researcher of the editorial runs in this browser: the engine's port (`createResearchPort`) over the engine's research with this browser's network,
 * AI and archive — the same researcher, router, providers and archive (`research/*.md`) the Deep Research page and the Copilot use. A report the Director
 * asks is saved there with where it comes from (`origin: director`, the request, the run, the round, the scope), under a name of its own (never over
 * another report), and its cost counts only its own calls. No provider, no result, a failure: the port says so; it never invents a source.
 */

/** A report of the archive as the engine reads it: its frontmatter (query, depth, dates, sources, origin) and its text; `null` when it cannot be read. */
export function researchReportOf(path: string, content: string): ResearchReport | null {
  const entry = readResearchArchiveEntry(path, content);
  return entry ? researchEntryToReport(entry) : null;
}

/** The question as the Deep Research reads it: the question, its sub-questions and its context (facts of the world; never the book's text). */
export function researchQueryOf(request: ResearchRequestInput): string {
  return [request.query, ...request.questions.map((question) => `- ${question}`), request.context ? `Context: ${request.context}` : ""].filter(Boolean).join("\n");
}

export function browserResearchPort(input: { book: BookEntry; branch: string; settings: () => AppSettings; host?: ResearchHostOverrides }): ResearchPort {
  return createResearchPort({
    profile: async (request) => {
      const researchers = input.host?.researchers ?? (await researchersForBook(input.book, input.branch, request.language)).researchers;
      const profile = researcherById(researchers, undefined);
      return { ...profile, capability: siteResearchCapability(profile.capability) };
    },
    ports: (request) => {
      const settings = input.settings();
      return browserResearchPorts({
        settings,
        book: input.book,
        branch: input.branch,
        token: resolveWorkingCopyToken(input.book, settings),
        query: request.query,
        depth: request.depth,
        language: request.language,
        accountScope: localWorkspaceScope(),
        origin: request.origin,
      }, input.host);
    },
  });
}
