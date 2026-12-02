import type { ResearchSearchResult } from "../types.js";
import { isRecord, outcome, requestJson, resultsOutcome, textOf, type ResearchProviderAdapter } from "./common.js";

function wikidataLanguage(language: string): string {
  const base = (language || "en").split("-")[0].toLowerCase();
  return /^[a-z]{2,3}$/.test(base) ? base : "en";
}

/**
 * Wikidata entity search (`wbsearchentities` with `origin=*`, keyless, CORS `*`). A result links the entity's human page over https: its concept
 * URI (`http://www.wikidata.org/entity/Q…`) redirects without CORS and negotiates RDF, so it is never a source to read.
 */
export const wikidataProvider: ResearchProviderAdapter = {
  id: "wikidata",
  label: "Wikidata",
  intent: "encyclopedia",
  requiresKey: false,
  browser: { ok: true },
  async search(input) {
    const lang = wikidataLanguage(input.language);
    const found = await requestJson("Wikidata", input, `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(input.query)}&language=${encodeURIComponent(lang)}&uselang=${encodeURIComponent(lang)}&limit=${input.limit}&format=json&origin=*`, { headers: { Accept: "application/json" } });
    if ("failed" in found) return found.failed;
    if (!isRecord(found.data) || (found.data.search !== undefined && !Array.isArray(found.data.search))) return outcome("malformed", [], { error: "Wikidata answered without a list of entities" });
    const results: ResearchSearchResult[] = (Array.isArray(found.data.search) ? found.data.search : []).filter(isRecord).filter((item) => /^[QPL]\d+$/.test(textOf(item.id))).map((item) => ({
      id: `wikidata:${textOf(item.id)}`,
      title: textOf(item.label) || textOf(item.id),
      url: `https://www.wikidata.org/wiki/${textOf(item.id)}`,
      snippet: textOf(item.description),
      source: "Wikidata",
      provider: "wikidata",
      intent: "encyclopedia",
      language: lang,
      content: "snippet",
    }));
    return resultsOutcome(results, input.limit);
  },
};
