import type { ResearchSearchResult } from "../types.js";
import { isRecord, outcome, plainText, requestJson, resultsOutcome, textOf, webAddress, type ResearchProviderAdapter, type ResearchProviderOutcome, type ResearchProviderSearchInput } from "./common.js";

const LANGUAGES = ["en", "it", "de", "fr", "es", "pt", "nl", "pl", "ru", "ja", "zh"];

function wikiLanguage(language: string): string {
  const base = (language || "en").split("-")[0].toLowerCase();
  return LANGUAGES.includes(base) ? base : "en";
}

async function searchIn(input: ResearchProviderSearchInput, lang: string, limit: number): Promise<ResearchProviderOutcome> {
  const label = `Wikipedia (${lang})`;
  const found = await requestJson(label, input, `https://${lang}.wikipedia.org/w/rest.php/v1/search/page?q=${encodeURIComponent(input.query)}&limit=${limit}`, { headers: { Accept: "application/json" } });
  if ("failed" in found) return found.failed;
  if (!isRecord(found.data) || (found.data.pages !== undefined && !Array.isArray(found.data.pages))) return outcome("malformed", [], { error: `${label} answered without a list of pages` });
  const pages = (Array.isArray(found.data.pages) ? found.data.pages : []).filter(isRecord).filter((page) => textOf(page.key)).slice(0, limit);
  const results = await Promise.all(pages.map(async (page): Promise<ResearchSearchResult> => {
    const key = textOf(page.key);
    const fallback: ResearchSearchResult = {
      id: `wikipedia:${lang}:${key}`,
      title: textOf(page.title) || key.replace(/_/g, " "),
      url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(key)}`,
      snippet: plainText(page.excerpt) || plainText(page.description),
      source: label,
      provider: "wikipedia",
      intent: "encyclopedia",
      language: lang,
      content: "snippet",
    };
    // The summary's extract is the content of the result: an encyclopedia gives its own text, no page needs to be read.
    const summary = await requestJson(label, input, `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(key)}`, { headers: { Accept: "application/json" } });
    if ("failed" in summary || !isRecord(summary.data) || !textOf(summary.data.extract)) return fallback;
    const urls = isRecord(summary.data.content_urls) && isRecord(summary.data.content_urls.desktop) ? summary.data.content_urls.desktop : {};
    return { ...fallback, title: textOf(summary.data.title) || fallback.title, url: webAddress(urls.page) ?? fallback.url, body: textOf(summary.data.extract), content: "provider-text" };
  }));
  return resultsOutcome(results, limit);
}

/** Wikipedia (REST search and page summaries), keyless, CORS `*`: the encyclopedia of the book's language, then English when it finds little. */
export const wikipediaProvider: ResearchProviderAdapter = {
  id: "wikipedia",
  label: "Wikipedia",
  intent: "encyclopedia",
  requiresKey: false,
  browser: { ok: true },
  async search(input) {
    const lang = wikiLanguage(input.language);
    const primary = await searchIn(input, lang, input.limit);
    if (lang === "en" || primary.results.length >= 2) return primary;
    const english = await searchIn(input, "en", Math.max(1, input.limit - primary.results.length));
    if (!english.results.length) return primary;
    return outcome("ok", [...primary.results, ...english.results].slice(0, input.limit));
  },
};
