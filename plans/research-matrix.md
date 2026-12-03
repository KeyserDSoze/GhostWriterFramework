# Research matrix — provider × environment × operation (WS4, waves 1 and 2)

> **Wave 2 (agent R, 2026-12-02T16:58–17:00Z)** — added: the route of the web app (browser vs the personal server, B43), the server route's
> contract (ACL, no open proxy, SSRF, rate limit, timeout, correlation/idempotency: B46–B49), the Director's research inside editorial runs
> (`awaiting_research`, adoption on resume, shared budget: B39, A41), offline/limits (B50), and live keyless re-checks
> (`ws3-ws4-evidence/wave2/`: `cors-wave2.txt`, `live-server-route.mjs/.json`). Brave/Tavily still **not contacted**.

Refreshed 2026-12-02 by wave-1 agent F after moving the Deep Research into the engine (`packages/engine/src/research/`, D17).
Sources of evidence:

- **Fixture** — engine tests with the provider's real answer shapes faked at the network boundary
  (`packages/engine/test/research-{providers,router,url-guard,modes,archive,profiles}.test.mjs`, 40 tests), the site adapter and page tests
  (`src/narrarium-site/test-browser/{deepResearchEngine,deepResearchPage,researchEditorialPort,researchersPage,researchSafeLinks}.test.*`), the server
  tests (`packages/server/test/research.test.mjs`: MCP + API + egress).
- **Live (review)** — keyless GET/OPTIONS with `Origin`, 2026-12-02T11:45–11:58Z, `/tmp/opencode/review/ws3-ws4-evidence/*` (rows 1–17 of the review).
- **Live (wave 1)** — 2026-12-02T13:37–13:42Z, `/tmp/opencode/review/ws3-ws4-evidence/wave1/`: the **engine's own adapters** called live from Node
  (`live-providers*.mjs/json`), CORS headers with `Origin: https://narrarium.net` and `http://localhost:5173` (`cors-wave1.txt`), GDELT and DuckDuckGo
  raw answers (`gdelt-wave1.*`, `ddg-202.*`). Keyless endpoints only; Brave and Tavily (paid, keyed) were **not** contacted, not even with a preflight.

Operations: **S** search · **F** read the page of a result · **Y** AI planning + synthesis · **P** save the report · **K** credentials · **$** cost.
Environments: **E1** browser on localhost (Vite) · **E2** production `https://narrarium.net` · **E3** local-first working copy, online ·
**E4** personal server (local/remote/headless) · **E5** proxy/worker/job · **E6** offline or provider unreachable.
E1/E2/E3 run the same code (`browserResearchNetwork`: `environment: "browser"`, `pageFetch: false`, Brave unavailable with its reason) and every
keyless endpoint answers `Access-Control-Allow-Origin: *` for both origins (live wave 1), so they are one column below.

## Transport per environment (decision D17)

| Environment | Network the engine is given | Providers | Pages (F) | Keys (K) |
|---|---|---|---|---|
| E1–E3 browser | `browserResearchNetwork()` = the browser's `fetch`, nothing in between. **Wave 2:** a *deep* research of a book that is on the paired personal server (connection online, identity proven, the server lists the book) goes to `POST /api/v1/books/:id/research` instead (`researchServerRouteOf`, `research/serverRoute.ts`): Brave and pages there; the report is saved by the server and the same file is kept in the device's archive. AI-only and internal never go to the server | Wikipedia, Wikidata, DuckDuckGo IA, GDELT, Tavily (with key). **Brave: never asked** (`BRAVE_BROWSER_REASON`, shown in the page, the Researchers page and Settings › Deep Search «Test») | **Not read** (`pageFetch: false`): a source is the provider's own text (`provider-text`) or its snippet; the report says which | Brave/Tavily keys of the account (BYOK, sessionStorage cache); Tavily in `Authorization: Bearer`, never body/URL |
| E4 personal server | `serverResearchNetwork(egress)` = the process's **guarded outbound fetch** (`installOutboundNetwork`): the engine's address check first, then the origin approved **for that request only** (`ResearchEgress` → `allowedBases`), DNS resolved and pinned, private addresses refused, no redirect followed; `User-Agent: Narrarium-DeepResearch/<v> (narrarium-server; +https://narrarium.net)` | all six, **Brave included** (key from `NARRARIUM_BRAVE_API_KEY`, header `X-Subscription-Token` only) | **Read**: https only (http upgraded), every redirect hop re-checked, ≤3 hops, ≤2 MB, 15 s, text/html|text/plain only | owner's environment (`NARRARIUM_BRAVE_API_KEY`, `NARRARIUM_TAVILY_API_KEY`); never sent to the browser |
| E5 proxy/worker/job | **none** (D17: no new Cloudflare component). `contentProxyBaseUrl` / `VITE_RESEARCH_FETCH_PROXY` are **no longer used** by the engine (wave 2: the field is gone from Settings › Deep Search with its texts; the stored key is kept empty for older clients) | — | — | — |
| E6 offline / unreachable | any | provider `network-error` → research `failed` with `errorKind: offline` (never «No results»); 429 → `rate-limited`, not asked again in the same research; per-provider timeout → `timeout`, next provider asked | — | — |

## Matrix

| Provider · op | E1–E3 browser | E4 personal server | E6 offline/limits | Evidence |
|---|---|---|---|---|
| Wikipedia · S | **Works** (simple GET, ACAO `*` both origins; browser UA accepted) | **Works only with a descriptive User-Agent**: Node's default `User-Agent: node` gets **429** «Wikimedia Error»; with the server's research UA → 200 (en, it) | 503/429/offline → `http-error`/`rate-limited`/`network-error`, never empty | Fixture ✓; live wave 1: engine adapter 429 with Node UA, ok 3+3 results with research UA (`live-providers*.json`); curl UA check |
| Wikipedia · F | not read (summary extract = body, `provider-text`) | article HTML read **full** (12 000 chars kept, truncated) | — | live wave 1 `fetchResearchPage` → `full` |
| Wikidata · S | **Works** (`origin=*`, ACAO `*`) | **Works** | as above | fixture ✓; live wave 1 ok 3 results (one earlier run answered empty: transient, recorded) |
| Wikidata · F | not read (link is the human page `https://www.wikidata.org/wiki/Q…`, not the `http://…/entity/` URI) | the concept URI is upgraded to https, its 303 hops re-checked and followed (same host) → the HTML page, `full` | — | fixture ✓; live wave 1 `wikidataConceptUri: full` |
| DuckDuckGo IA · S | **Works without any key** (no custom header: its preflight answers 405); `application/x-javascript` parsed; answers **202 with a full body** at times (handled: 2xx) | **Works** | — | fixture ✓ (incl. 202); live review 200; live wave 1 ok (engine adapter), 202 seen with curl |
| DuckDuckGo IA · F | not read (Abstract = body) | RelatedTopics pages (`duckduckgo.com/…`) readable through the guard | — | fixture only |
| GDELT · S | works when not throttled (documentary); paced ≥5.5 s between requests of one research; a 429 is not retried in that research | same, with the guard's 30 s connect timeout | **this host is throttled**: 429 «Please limit requests to one every 5 seconds…» after ~13 s; Node's default fetch gives up at 10 s connect (`network-error`) | fixture ✓ (429 text, pacing, no retry storm); live review 429 ×4; live wave 1 curl 429 13.2 s, engine adapter `network-error` 10 s |
| GDELT · F | not read (snippet = domain/country) | news pages read through the guard | — | fixture only; **success path not verified live** |
| Brave · S | **Disabled with its reason** (no CORS; preflight 405 — documentary) | **Works through the server** (key in header only, never in the URL) | 401/403 → `auth` | fixture ✓; server test (MCP + API, fake network) ✓; **not verified live** (paid, keyed) |
| Tavily · S | allowed with a key (documented CORS; `Authorization: Bearer`) | works | 401 → `auth` | fixture ✓; **not verified live** (paid, keyed) |
| AI · Y | engine client via `createBrowserAi` (task `researchers` → follows `deep-research`; author's model override = primary, route = fallbacks); **AI-only**: a port over the settings **without the models that browse** (`withoutBrowsingModels`), and a reply from a browsing model refused | same engine client with the owner's switch/caps (`spend`) and endpoint approvals; AI-only config filtered the same way | no model → `unavailable` (`ai-unavailable`), nothing searched, nothing saved | fixture ✓ (real `createFetchAi` + fake HTTP: browsing primary never called, fallback is, only function tools); **not verified live** (needs the author's AI keys) |
| Save · P | `research/<date>-<slug>[-N].md` create-only on the working copy (immediate mutation, `push: false`); a taken name → next `-N`, never overwritten | create-only through the book's store (`commitFiles`: published like the book's commits); MCP through `context.commit` (audited) | saving needs no network | fixture ✓ (race, unlistable archive), site page test (local-only book), server MCP/API tests |
| Credentials · K | keys only in their provider's header/body (Tavily header); never logged by the research code | env keys, never sent to clients | — | fixture ✓ (key never in URL/body) |
| Cost · $ | every attempt recorded by `createBrowserAi` → `recordUsage` (shared ledger); the report keeps `calls`, `tokens`, `costEur` (+`currency`, `cost_known`) | `spend.record` per attempt | — | site test: cost > 0 and = frontmatter. **Wave 2**: `researchers` → «research» and `ghostwriter` → «editor-actions» in `costs/usageSource.ts` (site test `costsUsageSource`); a research made on the server is costed in the server's spend ledger and in the report (`costEur`), not in this browser's ledger |

## The route of the web app and the server's research route (wave 2)

| Item | Behaviour | Evidence |
|---|---|---|
| Route choice (B43) | deep → server when the book is on the paired server (online, verified, `server.books` has it ready); otherwise the browser. AI-only/internal → always the browser (no network needed; the book's sources are freshest locally). The Deep Research page says which route applies (`data-research-route`); a report made there says «made on your personal server» | site `researchServerRoute.test.ts` (5, fake server client): route choice, server call with request id/origin, same report kept locally, AI-only stays local, a server failure is the truthful state (no file written) |
| Correlation (B44/B49) | the request id (`rq-…`) and origin (author/copilot/director + run, round, step, refs) travel to the server and are recorded in the report; the same request id asked again returns the archived report (`adopted: true`) without asking any provider | server `research-route.test.mjs` «B44/B49 correlation» |
| ACL (B48) | no token → 401; `read` lists the archive, `run` needed to research (403); unknown book → 404; nothing asked of providers on a refusal | server «B48 ACL» |
| No open proxy (B48) | the route takes a question, never an address: URLs in the query/body (`url`, `fetch`) are never fetched; only the six providers' APIs and the pages of their own results | server «B48 no open proxy, SSRF» |
| SSRF (B48, A61) | a provider result pointing at `169.254.169.254`, `localhost`, private ranges is never read **and never a source** (engine `runWeb` drops it, the report's `errors` says how many were left out); a page that redirects to an internal address is read with `redirect: manual` and refused | engine `research-modes` «a result … internal address» (RED→GREEN), server «B48 no open proxy, SSRF», live `live-server-route.json` (`internal: refused`) |
| Rate limit (B48) | one research at a time per book (`429 research_busy`, `Retry-After`), at most 6 per minute per client (`429 rate_limit`) | server «B48 rate limit» |
| Timeout (B47/B50) | per-provider timeout from the researcher (≥1 s) → provider `timeout` → research `failed/timeout`; the route caps a research at 240 s; a client that goes away aborts its research | server «B47/B50 timeout» (DuckDuckGo hanging, researcher with 1 s) |
| Budget (A41) | the run passes `budget.maxCalls` (calls left after the decisions that must follow); `0` → `failed/budget` with no provider asked | engine `editorial-researchers` «A41», server route `budget` |
| webAccess (B41) | a model the owner declares `webAccess: native` is kept by the server's parser (`pickAiRuntimeConfig`) and never used by an AI-only research (→ `unavailable`, no call) | server «webAccess…» (no fixed AI port), site `webAccessField.test.tsx` |

Live (wave 2): `serverResearchNetwork` over the real network: Wikipedia en 200 with `Narrarium-DeepResearch/<v> (narrarium-server; +https://narrarium.net)`,
3 sources, 4 HTTP requests counted, each origin approved only during its request (`egressAfter: []`), metadata address refused before any request
(`live-server-route.json`). CORS re-checked: Wikipedia REST and Wikidata 200 + `ACAO *`, DuckDuckGo 202 + `ACAO *`, for both `https://narrarium.net`
and `http://localhost:5173` (`cors-wave2.txt`). The browser→server route itself (real browser + real server process) is covered by component tests with
a faked client and by the server's contract tests, **not** by a live end-to-end run.

## Research inside editorial runs (wave 2)

| Item | Behaviour | Evidence |
|---|---|---|
| Director's choice (B39/A58) | the decision prompt lists the book's **enabled** researchers with the modes this host serves (and why not the others); a request is structured (researcher, mode, purpose, period, place, constraints, kinds of source, output, depth, budget) | engine `editorial-researchers` test 1 |
| Persisted before the call | the request is written with the decision; before the research phase the run commits `awaiting_research` with the requests `running` (driver and autopilot task) | test 1 (commit order: wait before the report) |
| Resume | a drive that stopped after the report was saved adopts it by request id: no provider and no model asked again; its recorded calls/tokens/cost counted once | test 2 |
| Truthful states | researcher off/unknown, a mode it does not have → `refused`; mode not served here → `unavailable`; offline → `failed/offline`, rate limit → `failed/rate-limited`; no source invented; the Director reads every outcome and the rule (declare the uncertainty or `needs_author`) | test 3 |
| No loop | research only in the first decision of a round; a request in the second decision → `skipped`; the same question twice in a run → `skipped` | test 4 |
| Shared budget (A41) | research calls/tokens/cost/network requests in the run's usage (`usage.networkRequests`); the research is capped by the calls left after the decisions that must follow; concurrent requests share it | test 5 |
| factsBlocking | an approval over a research that ended without its facts → `needs_human` / `facts_unverified` | test 6 |
| Authorisation (integration round) | a researcher with `approval: always` is not refused: the request is `needs_approval`, the run stops `awaiting_human` / `research_approval` (nothing asked, nothing finalized); «Authorise» → `requested` + `approved: true` (runs with it), «Refuse» → `refused` (no slot); the run is queued again and continues | engine test 9 (RED→GREEN), site `researchApprovalUi.test.tsx` |
| Slots | a refused or skipped request takes no slot of `research.maxRequests` | engine test 8 (RED→GREEN) |
| Costs of a run's research | the Director's research is costed under the run's book and as the autopilot's (`usage`), whatever book is open; the Copilot's as its turn's | site `researchServerRoute` «whose the research's calls are» (RED→GREEN) |
| Provider order | the author's per-intent routes (Settings › Deep Search) order the providers in the browser (already) and now on the server route too (`routes` in the request, checked) | site test (Wikidata first when it is her primary), server «the author's order of the providers» |
| Archive | the report has `origin: director`, `request_id`, `run_id`, `round`, `step` (`r<round>:research:researcher:<id>`), `researcher`, mode; a failed deep research is recorded as `failed` with its `error_kind`/`problem` | tests 1, 3; E2E `e2e/research.spec.ts` (written; see residuals) |

## What is enforced by construction (engine)

- `ai-only`: `runAiOnly` is given **no network and no internal sources** (only `noWebAi`); without a `noWebAi` port the mode is `unavailable`; a reply
  whose `model` browses (`modelBrowsesWeb`: built-in names `*search-preview*`, `sonar`, `perplexity`, `:online`, `-online`, `compound`, `web-search`,
  `deep-research` + the author's `webAccess: "native"`) is `refused` and not saved; every address the model writes is removed from the text and listed
  as `unverified_addresses`, `sources` stays empty, `verified: false`, banner in the report.
- `internal`: `bookInternalSources` reads only the allowed kinds (canon, bible, outline, research, notes, guidelines), never chapters/drafts, secrets
  only with `secrets: author` (then `secrets_read: true`, `visibility: author-only`); no network.
- `deep`: providers = profile allowlist ∩ host reachability ∩ keys; a failed/empty provider gives its slot to the next; per-provider timeout; GDELT
  paced; 429 not retried; no synthesis without results; addresses not among the results removed from the synthesis.
- URL guard (`researchUrlProblem`): only http/https, no credentials, standard ports, no IP literal (decimal/hex/octal/IPv6/mapped forms normalised
  by the URL parser), no `localhost`/`.local`/`.internal`/`.home.arpa`/single-label names; the server additionally refuses private DNS answers.
- Links (`safeExternalHref`, F-R1): only absolute http/https without credentials become links (ResearchProvenance, EditorialRunView).

## Not verified live (must stay labelled so)

**Wave 2:** the E2E `e2e/research.spec.ts` (author's research + the Director's in a run, one archive, run link) could not be run: the site build of
the shared tree fails on other agents' in-progress type errors (team rename, instructions); it runs on fake providers only. The browser→server route
has no live end-to-end evidence (needs a paired server and a real browser).


Brave (S) and Tavily (S) — paid, keyed; GDELT success path (this host is throttled); page reads of third-party news sites; the end-to-end app path in a
real browser on localhost and on narrarium.net (jsdom component tests only); AI planning/synthesis with real providers; the personal server path
inside a real process with `installOutboundNetwork` installed (unit-tested with an injected fetch; the guard has its own tests); E5 (none exists).
