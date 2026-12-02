import type { ResearchSearchResult } from "../types.js";
import { hostnameOf, isRecord, outcome, requestJson, resultsOutcome, textOf, webAddress, type ResearchProviderAdapter } from "./common.js";

/** Why a browser never calls Brave (B47, D17): said wherever Brave is left out of a research made in a browser. */
export const BRAVE_BROWSER_REASON = "Brave Search sends no CORS headers (its preflight answers 405): a browser cannot call it. Use it through the personal server, or use Tavily or DuckDuckGo in the browser.";

/**
 * Brave Search (web results), with the author's key in its `X-Subscription-Token` header only — never in the address, never written. A custom header
 * makes a browser ask a preflight that Brave refuses, so Brave is called only by a server (`browser.ok` false, with the reason).
 */
export const braveProvider: ResearchProviderAdapter = {
  id: "brave",
  label: "Brave Search",
  intent: "internet",
  requiresKey: true,
  browser: { ok: false, reason: BRAVE_BROWSER_REASON },
  async search(input) {
    const key = input.apiKey?.trim();
    if (!key) return outcome("not-configured", [], { error: "Brave Search has no key: add it in Settings › Deep Search" });
    const lang = (input.language || "en").split("-")[0].toLowerCase() || "en";
    const country = lang === "it" ? "IT" : "US";
    const found = await requestJson("Brave Search", input, `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(input.query)}&count=${input.limit}&country=${country}&search_lang=${encodeURIComponent(lang)}`, { headers: { Accept: "application/json", "X-Subscription-Token": key } });
    if ("failed" in found) return found.failed;
    const web = isRecord(found.data) ? found.data.web : undefined;
    if (web !== undefined && (!isRecord(web) || (web.results !== undefined && !Array.isArray(web.results)))) return outcome("malformed", [], { error: "Brave Search answered without a list of results" });
    const results: ResearchSearchResult[] = [];
    for (const item of isRecord(web) && Array.isArray(web.results) ? web.results : []) {
      if (!isRecord(item)) continue;
      const url = webAddress(item.url);
      const title = textOf(item.title);
      if (!url || !title) continue;
      results.push({ id: `brave:${url}`, title, url, snippet: textOf(item.description), source: hostnameOf(url, "Brave Search"), provider: "brave", intent: "internet", ...(textOf(item.page_age) ? { publishedAt: textOf(item.page_age) } : {}), ...(textOf(item.language) ? { language: textOf(item.language) } : {}), content: "snippet" });
    }
    return resultsOutcome(results, input.limit);
  },
};
