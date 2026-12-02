import type { ResearchSearchResult } from "../types.js";
import { isRecord, outcome, requestJson, resultsOutcome, textOf, webAddress, type ResearchProviderAdapter } from "./common.js";

/**
 * DuckDuckGo Instant Answer: keyless, CORS `*` on GET, a preflight answers 405 — so it is asked as a simple request, with no header at all. It is not
 * a page of results: an abstract (its text is the content) and related topics (their snippets). It answers `application/x-javascript`, read as JSON.
 */
export const duckDuckGoProvider: ResearchProviderAdapter = {
  id: "duckduckgo_instant",
  label: "DuckDuckGo Instant Answer",
  intent: "internet",
  requiresKey: false,
  browser: { ok: true },
  async search(input) {
    const found = await requestJson("DuckDuckGo", input, `https://api.duckduckgo.com/?q=${encodeURIComponent(input.query)}&format=json&no_html=1&skip_disambig=1`);
    if ("failed" in found) return found.failed;
    if (!isRecord(found.data)) return outcome("malformed", [], { error: "DuckDuckGo answered without data" });
    const data = found.data;
    const results: ResearchSearchResult[] = [];
    const abstractUrl = webAddress(data.AbstractURL);
    const abstract = textOf(data.AbstractText) || textOf(data.Abstract);
    if (abstractUrl && abstract) {
      results.push({ id: `duckduckgo:${abstractUrl}`, title: textOf(data.Heading) || input.query, url: abstractUrl, snippet: textOf(data.Abstract) || abstract, body: abstract, source: textOf(data.AbstractSource) || "DuckDuckGo", provider: "duckduckgo_instant", intent: "internet", content: "provider-text" });
    }
    const topic = (entry: Record<string, unknown>) => {
      const url = webAddress(entry.FirstURL);
      const text = textOf(entry.Text);
      if (!url || !text || results.some((result) => result.url === url)) return;
      results.push({ id: `duckduckgo:${url}`, title: text.split(" - ")[0] || text, url, snippet: text, source: "DuckDuckGo", provider: "duckduckgo_instant", intent: "internet", content: "snippet" });
    };
    for (const entry of Array.isArray(data.RelatedTopics) ? data.RelatedTopics : []) {
      if (!isRecord(entry)) continue;
      if (Array.isArray(entry.Topics)) {
        for (const sub of entry.Topics) if (isRecord(sub)) topic(sub);
      } else {
        topic(entry);
      }
    }
    return resultsOutcome(results, input.limit);
  },
};
