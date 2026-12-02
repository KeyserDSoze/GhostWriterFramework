import type { ResearchSearchResult } from "../types.js";
import { isRecord, outcome, requestJson, resultsOutcome, textOf, webAddress, type ResearchProviderAdapter } from "./common.js";

/** GDELT asks one request every five seconds and locks out a client that keeps calling after a 429: the router waits at least this long between two. */
export const RESEARCH_GDELT_INTERVAL_MS = 5_500;

/**
 * GDELT DOC 2.0 (news of about the last three months), keyless. Its errors are text: a 429 says «Please limit requests to one every 5 seconds», an
 * answer of 200 that is not JSON says what was wrong with the query; both are said as they are, never as «no results».
 */
export const gdeltProvider: ResearchProviderAdapter = {
  id: "gdelt",
  label: "GDELT",
  intent: "news",
  requiresKey: false,
  browser: { ok: true },
  minIntervalMs: RESEARCH_GDELT_INTERVAL_MS,
  async search(input) {
    const count = Math.min(20, Math.max(1, input.limit * 2));
    const found = await requestJson("GDELT", input, `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(input.query)}&mode=ArtList&format=json&maxrecords=${count}&sort=HybridRel`, { headers: { Accept: "application/json" } });
    if ("failed" in found) return found.failed;
    if (!isRecord(found.data) || (found.data.articles !== undefined && !Array.isArray(found.data.articles))) return outcome("malformed", [], { error: "GDELT answered without a list of articles" });
    const results: ResearchSearchResult[] = [];
    for (const article of Array.isArray(found.data.articles) ? found.data.articles : []) {
      if (!isRecord(article)) continue;
      const url = webAddress(article.url);
      const title = textOf(article.title);
      if (!url || !title) continue;
      const domain = textOf(article.domain);
      results.push({
        id: `gdelt:${url}`,
        title,
        url,
        snippet: [domain, textOf(article.sourcecountry)].filter(Boolean).join(" · "),
        source: domain || "GDELT",
        provider: "gdelt",
        intent: "news",
        ...(textOf(article.seendate) ? { publishedAt: textOf(article.seendate) } : {}),
        ...(textOf(article.language) ? { language: textOf(article.language) } : {}),
        content: "snippet",
      });
    }
    return resultsOutcome(results, input.limit);
  },
};
