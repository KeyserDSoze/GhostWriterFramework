import { DEFAULT_RESEARCHER_ID, createResearchPort, readResearchArchiveEntry, researchEntryToReport, type ResearcherProfile, type ResearchOutcome, type ResearchPort, type ResearchReport, type ResearchRequestInput, type ServerResearchAnswer, type ServerResearchRequest } from "narrarium-engine";
import { browserResearchArchive } from "@/research/archive";
import { browserResearchHost, browserResearchPorts, researcherFileOf, serverRequestId, siteResearchCapability, type ResearchHostOverrides } from "@/research/engine";
import { researchersForBook } from "@/research/researchers";
import { researchOnServer, researchServerRouteOf } from "@/research/serverRoute";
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

/**
 * The Researchers of the editorial runs this browser drives: the researchers of the book (with the account's and the saga's), among which the Director
 * chooses, each with the modes this browser can serve; the researcher's task routed as this app routes it.
 */
export function browserResearchPort(input: { book: BookEntry; branch: string; settings: () => AppSettings; host?: ResearchHostOverrides }): ResearchPort {
  const local = localResearchPort(input);
  return {
    ...local,
    // A deep research of a book that is on the personal server is made there (B43: Brave and the pages), with the request's id and origin; the rest here.
    async run(request, options) {
      const route = input.host?.server !== undefined ? input.host.server : researchServerRouteOf(input.book);
      if (!route) return local.run(request, options);
      const chosen = (await profilesOf(input, request.language)).find((entry) => entry.id === (request.researcher ?? DEFAULT_RESEARCHER_ID));
      if (!chosen || !chosen.enabled || (request.mode ?? chosen.defaultMode) !== "deep") return local.run(request, options);
      const settings = input.settings();
      const archive = input.host?.archive ?? browserResearchArchive({ book: input.book, branch: input.branch, token: resolveWorkingCopyToken(input.book, settings) });
      return outcomeOfServer(await researchOnServer(route, { ...serverRequestOf(request, chosen), routes: settings.deepSearch.routes }, { archive, ...(options.signal ? { signal: options.signal } : {}) }), chosen);
    },
  };
}

/** The researchers of the book as this browser resolves them (built-in → account → saga → book), routed as this app routes the researchers' task. */
async function profilesOf(input: { book: BookEntry; branch: string; settings: () => AppSettings; host?: ResearchHostOverrides }, language: string): Promise<ResearcherProfile[]> {
  const researchers = input.host?.researchers ?? (await researchersForBook(input.book, input.branch, language, { settings: input.settings() })).researchers;
  return researchers.map((profile) => ({ ...profile, capability: siteResearchCapability(profile.capability) }));
}

/**
 * The request of the editorial engine as the server's research route takes it: its structured fields, its budget, its id, the run that asked it, and the
 * researcher as this browser resolved it (the server's copy of the book has neither the account's researchers nor the saga's).
 */
export function serverRequestOf(request: ResearchRequestInput, researcher?: ResearcherProfile): ServerResearchRequest {
  return {
    ...(researcher ? { researcherFile: researcherFileOf(researcher) } : {}),
    query: request.query,
    ...(request.questions.length ? { questions: request.questions } : {}),
    ...(request.context ? { context: request.context } : {}),
    ...(request.reason ? { reason: request.reason } : {}),
    ...(request.period ? { period: request.period } : {}),
    ...(request.place ? { place: request.place } : {}),
    ...(request.constraints?.length ? { constraints: request.constraints } : {}),
    ...(request.output ? { output: request.output } : {}),
    ...(request.intents?.length ? { intents: request.intents } : {}),
    ...(request.mode ? { mode: request.mode } : {}),
    ...(request.budget?.maxCalls !== undefined ? { budget: { maxCalls: request.budget.maxCalls } } : {}),
    depth: request.depth,
    researcher: request.researcher ?? DEFAULT_RESEARCHER_ID,
    language: request.language,
    requestId: serverRequestId(request.id),
    origin: { kind: request.origin.kind === "copilot" ? "copilot" : request.origin.kind === "author" ? "author" : "director", ...(request.origin.runId ? { runId: request.origin.runId } : {}), ...(request.origin.round !== undefined ? { round: request.origin.round } : {}), ...(request.origin.step ? { step: request.origin.step } : {}), ...(request.origin.refs.length ? { refs: request.origin.refs } : {}) },
  };
}

/** What the server's research means for the run: its report (read back from the text the server saved), or why there is none, and what it spent. */
export function outcomeOfServer(answer: ServerResearchAnswer, chosen: { id: string; name: string }): ResearchOutcome {
  const entry = answer.path && answer.markdown ? readResearchArchiveEntry(answer.path, answer.markdown) : null;
  const spent = { calls: answer.calls, cost: answer.calls === 0 ? 0 : answer.cost, costKnown: answer.calls === 0 || answer.cost !== null, requests: answer.requests ?? 0 };
  const who = { researcher: { id: chosen.id, name: chosen.name }, mode: answer.mode, ...(answer.errorKind ? { errorKind: answer.errorKind } : {}), ...(answer.adopted ? { adopted: true } : {}) };
  if (answer.status === "done") return entry ? { status: "done", report: researchEntryToReport(entry), ...spent, ...who } : { status: "failed", problem: "the server's report could not be read", ...spent, ...who };
  return { status: answer.status, problem: answer.problem ?? "the research found nothing usable", ...(answer.path ? { path: answer.path } : {}), ...spent, ...who };
}

function localResearchPort(input: { book: BookEntry; branch: string; settings: () => AppSettings; host?: ResearchHostOverrides }): ResearchPort {
  return createResearchPort({
    researchers: (language) => profilesOf(input, language),
    host: () => browserResearchHost(input.settings()),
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
        // The account of its calls is the run's, as for the run's other calls (none is said); the costs are the run's book's and the autopilot's.
        origin: request.origin,
      }, input.host);
    },
  });
}
