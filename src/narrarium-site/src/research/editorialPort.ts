import { AiUnavailableError, parseMarkdown, researchOriginFrontmatter, type ResearchOutcome, type ResearchPort, type ResearchReport, type ResearchRequestInput, type ResearchSource } from "narrarium-engine";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { runDeepResearch } from "@/research/engine";
import type { ResearchDepth } from "@/research/types";
import { resolveWorkingCopyToken, type AppSettings, type BookEntry } from "@/types/settings";

/**
 * The Researcher of the editorial runs in this browser: the engine's port (`ResearchPort`) over the app's own Deep Research — the same engine, providers,
 * routing, quotas and archive (`research/*.md`) the Deep Research page and the Copilot use. A report the Director asks is saved there with where it comes
 * from (`origin: director`, the request, the run, the round, the scope), under a name of its own (never over another report), and its cost counts only
 * its own calls. No provider configured, no result, a failure: the port says so; it never invents a source.
 */

function text(value: unknown): string {
  return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}

/** A report of the archive as the engine reads it: its frontmatter (query, depth, dates, sources, origin) and its text. */
export function researchReportOf(path: string, content: string): ResearchReport | null {
  const document = parseMarkdown(content);
  if (document.error) return null;
  const front = document.frontmatter;
  const sources: ResearchSource[] = Array.isArray(front.sources)
    ? (front.sources as unknown[]).filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object").map((entry) => ({ title: text(entry.title) || text(entry.url), ...(text(entry.url) ? { url: text(entry.url) } : {}) })).filter((entry) => entry.title)
    : [...document.body.matchAll(/https?:\/\/[^\s)>\]]+/g)].slice(0, 40).map((match) => ({ title: match[0], url: match[0] }));
  const depth = front.depth === "low" || front.depth === "medium" || front.depth === "high" ? front.depth : undefined;
  return {
    path,
    title: text(front.title) || path,
    query: text(front.query),
    createdAt: text(front.createdAt) || new Date(0).toISOString(),
    ...(text(front.updatedAt) ? { updatedAt: text(front.updatedAt) } : {}),
    ...(depth ? { depth } : {}),
    ...(text(front.language) ? { language: text(front.language) } : {}),
    markdown: content,
    sources,
    ...(front.origin === "director" || front.origin === "copilot" || front.origin === "author" ? { origin: { kind: front.origin, refs: Array.isArray(front.scope_refs) ? (front.scope_refs as unknown[]).map(text).filter(Boolean) : [], ...(text(front.run_id) ? { runId: text(front.run_id) } : {}), ...(text(front.request_id) ? { requestId: text(front.request_id) } : {}) } } : {}),
  };
}

/** The question as the Deep Research reads it: the question, its sub-questions and its context (facts of the world; never the book's text). */
export function researchQueryOf(request: ResearchRequestInput): string {
  return [request.query, ...request.questions.map((question) => `- ${question}`), request.context ? `Context: ${request.context}` : ""].filter(Boolean).join("\n");
}

export function browserResearchPort(input: { book: BookEntry; branch: string; settings: () => AppSettings }): ResearchPort {
  return {
    async find(): Promise<ResearchReport[]> {
      const store = createBrowserBookStore(input.book, input.branch);
      const paths = (await store.list()).map((entry) => entry.path).filter((path) => /^research\/[^/]+\.md$/.test(path));
      const files = store.readMany ? await store.readMany(paths) : (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
      return files.map((file) => researchReportOf(file.path, file.content)).filter((report): report is ResearchReport => report !== null);
    },
    async run(request, options): Promise<ResearchOutcome> {
      const settings = input.settings();
      try {
        const result = await runDeepResearch({
          accountScope: localWorkspaceScope(),
          settings,
          book: input.book,
          branch: input.branch,
          token: resolveWorkingCopyToken(input.book, settings),
          query: researchQueryOf(request),
          depth: request.depth as ResearchDepth,
          language: request.language,
          intents: ["auto"],
          correlationId: request.id,
          extraFrontmatter: researchOriginFrontmatter(request),
          uniquePath: true,
          ...(options.signal ? { signal: options.signal } : {}),
          ...(options.onProgress ? { onProgress: options.onProgress } : {}),
        });
        const report = researchReportOf(result.path, result.markdown);
        if (!report) return { status: "failed", problem: "The report was saved but cannot be read back.", cost: result.cost, currency: settings.costCurrency || "USD", calls: 2 };
        return { status: "done", report: { ...report, sources: (result.sources ?? []).map((source) => ({ title: source.title, url: source.url })) }, cost: result.cost, currency: settings.costCurrency || "USD", calls: 2 };
      } catch (error) {
        if (options.signal?.aborted) throw error;
        const message = error instanceof Error ? error.message : String(error);
        if (error instanceof AiUnavailableError) return { status: "unavailable", problem: message };
        if (/No results found/i.test(message)) return { status: "insufficient", problem: message };
        return { status: "failed", problem: message };
      }
    },
  };
}
