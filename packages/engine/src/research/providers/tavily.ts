import type { ResearchSearchResult } from "../types.js";
import { hostnameOf, isRecord, outcome, requestJson, resultsOutcome, textOf, webAddress, type ResearchProviderAdapter } from "./common.js";

/**
 * Tavily (web results with their content), with the author's key as a bearer token in the `Authorization` header — never in the body or the address.
 * Tavily answers with CORS headers (documented; not verified live from this repository), so a browser may call it.
 */
export const tavilyProvider: ResearchProviderAdapter = {
  id: "tavily",
  label: "Tavily",
  intent: "internet",
  requiresKey: true,
  browser: { ok: true },
  async search(input) {
    const key = input.apiKey?.trim();
    if (!key) return outcome("not-configured", [], { error: "Tavily has no key: add it in Settings › Deep Search" });
    const found = await requestJson("Tavily", input, "https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ query: input.query, max_results: input.limit, include_answer: false, include_raw_content: false, search_depth: input.depth === "high" ? "advanced" : "basic" }),
    });
    if ("failed" in found) return found.failed;
    if (!isRecord(found.data) || (found.data.results !== undefined && found.data.results !== null && !Array.isArray(found.data.results))) return outcome("malformed", [], { error: "Tavily answered without a list of results" });
    const results: ResearchSearchResult[] = [];
    for (const item of Array.isArray(found.data.results) ? found.data.results : []) {
      if (!isRecord(item)) continue;
      const url = webAddress(item.url);
      const title = textOf(item.title);
      if (!url || !title) continue;
      results.push({ id: `tavily:${url}`, title, url, snippet: textOf(item.content), source: hostnameOf(url, "Tavily"), provider: "tavily", intent: "internet", ...(textOf(item.published_date) ? { publishedAt: textOf(item.published_date) } : {}), content: "snippet" });
    }
    return resultsOutcome(results, input.limit);
  },
};
