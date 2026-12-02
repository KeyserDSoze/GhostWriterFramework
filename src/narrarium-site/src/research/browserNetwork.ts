import { BRAVE_BROWSER_REASON, type ResearchNetwork } from "narrarium-engine";

/**
 * The network a research has in this browser (D17): the browser's own `fetch`, nothing in between. The keyless providers (Wikipedia, Wikidata,
 * DuckDuckGo) and Tavily answer a browser (CORS); Brave does not (its preflight answers 405), so it is never asked from here and says why; the pages
 * of the results are not read from a browser either (most sites refuse it, and an arbitrary address is not the browser's to read): a source keeps the
 * provider's text or its snippet, and the report says which. The personal server reads both, through its guarded network.
 */
export function browserResearchNetwork(fetchImpl?: typeof fetch): ResearchNetwork {
  return {
    environment: "browser",
    pageFetch: false,
    unavailable: { brave: BRAVE_BROWSER_REASON },
    fetch: (url, init) => (fetchImpl ?? globalThis.fetch)(url, init as RequestInit),
  };
}
