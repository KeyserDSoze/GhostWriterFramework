# Research routes: providers × environments

Where each Deep Research provider is reachable from, how the web app and the personal server reach it, and where the keys live.

Decision D17 of `plans/consolidation.md`: the research router, the providers and the page fetcher live in the engine (`packages/engine/src/research/`), and each host supplies the network. There is **no Cloudflare component**: keyless providers and Tavily are asked straight from the browser, and Brave and page reads go through the personal server's guarded outbound fetch. For the researchers themselves, their modes and the archive, see [Researchers](researchers.md).

## The six providers

| Id | Provider | Key | Kind of source |
|---|---|---|---|
| `wikipedia` | Wikipedia (REST) | none | encyclopedia |
| `wikidata` | Wikidata | none | encyclopedia |
| `duckduckgo_instant` | DuckDuckGo Instant Answer | none | internet |
| `gdelt` | GDELT DOC 2.0 | none | news |
| `tavily` | Tavily | the author's or the server owner's | internet |
| `brave` | Brave Search | the server owner's only | internet |

The kinds of source are the routable intents `news`, `encyclopedia` and `internet`; `auto` lets the words of the question decide. The author orders the providers of each intent (a primary and its fallbacks) in Settings › Deep Search; a researcher may only narrow them (its allowlist).

## Transport per environment

| Environment | Network given to the engine | Providers | Result pages | Keys |
|---|---|---|---|---|
| The web app (localhost, narrarium.net, a local-first working copy) | `browserResearchNetwork()`: the browser's `fetch`, nothing in between | Wikipedia, Wikidata, DuckDuckGo, GDELT, Tavily (with a key). **Brave is never asked**: the page says why (`BRAVE_BROWSER_REASON`) | **Not read** (`pageFetch: false`): a source is the provider's own text or its snippet, and the report says which | The account's Tavily key (in `Authorization: Bearer`, never in a body or an address) |
| The personal server | `serverResearchNetwork(egress)`: the process's guarded outbound fetch | All six, Brave included | **Read**: https only, every redirect hop checked again, at most 3 hops, 2 MB, 15 s, `text/html` or `text/plain` only | The owner's environment: `NARRARIUM_BRAVE_API_KEY` (header `X-Subscription-Token` only), `NARRARIUM_TAVILY_API_KEY`; never sent to a client |
| A proxy, a worker, a job | none: no such component exists | — | — | — |
| Offline, or a provider unreachable | any | `network-error` → the research is `failed` with `errorKind: offline` (never «no results»); 429 → `rate-limited`, not asked again in the same research; a provider timeout → `timeout`, the next provider is asked | — | — |

- **The guard on the server.** The engine's address check runs first; then the origin is approved for that request only (`ResearchEgress` → `allowedBases`), DNS is resolved and pinned, private addresses are refused, and no redirect is followed blindly. The server's User-Agent is `Narrarium-DeepResearch/<version> (narrarium-server; +https://narrarium.net)`: Wikimedia refuses Node's default one with a 429.
- **The old content proxy is gone.** `contentProxyBaseUrl` and `VITE_RESEARCH_FETCH_PROXY` are not used any more; the field was removed from Settings › Deep Search.

## Which route the web app takes

A **deep** research of a book that is on the paired personal server (connection online, identity proven, the server lists the book) goes to the server's research route instead of the browser (`researchServerRouteOf`, `src/narrarium-site/src/research/serverRoute.ts`). Brave and page reads then work, the server saves the report, and the device's archive keeps the same file. The Research page says which route applies, and a report made there says it was made on the personal server.

AI-only and internal researches never go to the server: they need no network, and the book's sources are freshest on the device.

## The research route of the personal server

`GET /api/v1/books/:id/research` lists the book's research archive; `POST /api/v1/books/:id/research` makes one research (see the [server README](../packages/server/README.md) for the request and the answer).

| Rule | Behaviour |
|---|---|
| Who may | A client token: `read` lists the archive, `run` is needed to research (`403` without it, `401` without a token, `404` for a book the server does not hold). Nothing is asked of a provider on a refusal. |
| No open proxy | The route takes a question, never an address: a `url` or `fetch` in the body is never fetched. Only the six providers' APIs and the pages of their own results are read. |
| Internal addresses | A result that points at a metadata address, `localhost` or a private range is never read and never a source; the report's `errors` says how many were left out. A page that redirects to an internal address is refused. |
| One at a time | One research at a time per book (`429 research_busy`, with `Retry-After`) and at most 6 a minute per client (`429 rate_limit`). |
| Time | Each provider has the researcher's timeout (at least 1 s); the route stops a research at 240 s; a client that goes away aborts its research. |
| Correlation | The request id (`rq-…`) and the origin (author, Copilot or Director, with the run, the round, the step and the refs) are recorded in the report. The same request id asked again returns the archived report (`adopted: true`) without asking any provider. |
| Budget | A run's research passes the calls it has left (`budget.maxCalls`); `0` ends it as `failed` (`budget`) with no provider asked. |
| Provider order | The author's per-intent order travels with the request (`routes`); a value that names an unknown intent or provider is `400 invalid_request`. |
| AI-only | A model the owner declares `webAccess: "native"` (**Searches the web on its own**) is never used by an AI-only research. |

## Live evidence

Checked live on 2026-12-02 (keyless endpoints only): Wikipedia, Wikidata and DuckDuckGo answer `Access-Control-Allow-Origin: *` for `https://narrarium.net` and `http://localhost:5173`; Wikipedia answers 429 to Node's default User-Agent and 200 to the server's; DuckDuckGo sometimes answers 202 with a full body (read as a success); GDELT throttles this host (429 «Please limit requests to one every 5 seconds»), so a research paces its GDELT requests at least 5.5 s apart and never retries a 429.

**Not verified live** (labelled so on purpose): Brave and Tavily (paid, keyed), the GDELT success path, page reads of third-party news sites, AI planning and synthesis with real providers, and the web app → server route in a real browser with a real server process. They are covered by tests with the providers' real answer shapes faked at the network boundary (`packages/engine/test/research-*.test.mjs`, `packages/server/test/research*.test.mjs`, the site's research tests).

## FAQ

**Why is Brave off in the browser?** Brave's API answers no CORS preflight, and its key must never reach a browser. Pair a personal server and set `NARRARIUM_BRAVE_API_KEY` there: deep researches of the books it holds then use Brave.

**Why no Cloudflare worker for the research?** Every keyless provider already allows browsers, Tavily allows them with a key, and the personal server covers Brave and page reads with an egress guard. A worker would be one more deployed service holding keys, with no provider left to serve.

**Does an AI-only research search the web?** Never. It gets no network and no book sources, provider web tools are never added, and a model that browses on its own is refused, fallbacks included. See [Researchers](researchers.md#the-three-modes).
