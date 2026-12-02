# Researchers and the research archive

The Researchers are the family of agents that answer questions of fact, in three modes, and keep every answer in one archive.

The code is the engine's `packages/engine/src/research/` (the router, the providers, the page fetcher, the modes, the profiles and the archive) and `packages/engine/src/editorial/research.ts` (the Director's research inside a run). Every host lends the network (see [Research routes](research-routes.md)).

## The family

A researcher is a profile, layered like the auditors: **built-in → account → saga → book → run**. Each layer changes a researcher field by field (`mergeResearchers`): it says only what it changes, and the rest comes from the layer before.

| Id | Name | On by default | Modes (default first) | Sources |
|---|---|---|---|---|
| `researcher:deep-research` | General researcher / Deep Research | yes | `deep`, `ai-only`, `internal` | every intent and provider |
| `researcher:historian` | Historian | no | `deep`, `ai-only` | encyclopedia, internet |
| `researcher:scientist` | Scientific researcher | no | `deep`, `ai-only` | encyclopedia, internet |
| `researcher:geographer` | Geographer | no | `deep`, `ai-only` | encyclopedia, internet |
| `researcher:culture` | Cultural researcher | no | `deep`, `ai-only` | encyclopedia, internet |
| `researcher:technical` | Technical researcher | no | `deep`, `ai-only` | encyclopedia, internet |
| `researcher:universe` | Specialist of the book's universe | no | `internal` | the book's own sources only |

A profile (`ResearcherProfile`) has: a name and a description; its **mandate** (the body of its file, its prompt); its **domains** (what the Director reads to choose it); extra prompts for the planning and the synthesis; its **modes** and default mode; the **intents**, **providers** and **internal sources** it may use (an allowlist); whether it **reads the pages** of its results (`fetchPages`); what an internal research may read of the secrets (`never` or `author`); its depth and maximum depth; its **limits** (queries, results per query, sources, pages read, model calls, cost, time, provider timeout); its AI Router task (`researchers` by default, which follows `deep-research`); whether the author must **authorise** each research (`approval: never | always`); and whether it is on.

**Files.** A book changes a built-in researcher, or adds its own (`researcher:custom:<slug>`), with `researchers/<slug>.md` (`type: researcher`, only what it changes); a saga does the same in its own repository; the account keeps its researchers with the account data. The page **Researchers** (`/app/books/:bookId/researchers`, in the book's menu) lists them with where each comes from and edits them in the chosen layer (**This book**, the saga, or **Your account (every book)**).

## The three modes

| Mode | What it may use | Enforced by |
|---|---|---|
| `deep` | The providers the researcher allows, that the host can reach and that have their keys; result pages where the host can read them | A failed or empty provider gives its place to the next; each provider has the researcher's timeout; GDELT is paced; a 429 is not retried; **no synthesis without results**; an address that is not one of the results is removed from the synthesis. |
| `ai-only` | The model alone | `runAiOnly` gets **no network and no book sources**; provider web tools are never added; a reply from a model that browses on its own (built-in names such as `*search-preview*`, `sonar`, `perplexity`, `:online`, `compound`, `web-search`, `deep-research`, plus every model the author marks **Searches the web on its own**) is refused and not saved, fallbacks included. Every address the model writes is removed from the text and listed as `unverified_addresses`; `sources` stays empty, `verified: false`, and the report says so. |
| `internal` | The book's own sources: canon, Bible, Synopsis, research archive, notes, guidelines | `bookInternalSources` never reads chapters or drafts, and reads the secrets only with `secrets: author` (then the report is `visibility: author-only`, `secrets_read: true`). No network. |

A mode the researcher does not have is `refused`; a mode the host cannot serve is `unavailable` (with the reason); a research without a model is `unavailable` (`ai-unavailable`) and nothing is saved.

## The archive

Every research of every mode and every origin is a report in the book's `research/` folder, under a name of its own:

- **Path.** `research/<YYYY-MM-DD>-<slug>.md`, or `-2`, `-3`… when the name is taken, also when another device takes it meanwhile. A report is created only where nothing is: it is never written over. «Deepen» writes a new report that says which one it deepens.
- **Snapshots.** The Wikipedia snapshots the core MCP writes in `research/wikipedia/` are part of the archive.
- **Schema 2.** The engine writes `schema: 2`; reports of schema 1 are read as they are. The frontmatter holds the question and its context (`query`, `questions`, `reason`, `period`, `place`, `constraints`, `output`), the `mode`, the `status` (`done`, `insufficient`, `failed`, `unavailable`, `refused`) with `error_kind` and `problem`, the `researcher` (`researcher_name`, `researcher_version`), the `depth`, the `origin` (`author`, `copilot` or `director`) with `request_id`, `run_id`, `round`, `step`, `scope_refs` and `saga`, the `queries` and the `intents` resolved, `providers_allowed` and the providers used, `page_fetch`, `internal_sources`, the `sources` with their access, `uncertainties`, `unverified_addresses`, `verified`, `secrets_read`, `visibility`, and what it cost (`usage`: calls, tokens, cost, network requests, duration).
- **Links.** Only absolute http/https addresses without credentials become links in the app (`safeExternalHref`): a report never makes an unsafe link clickable.

## Who asks

- **The author**, on the **Research** page (`/app/books/:bookId/research`, in the Tools group of the book's menu; **Open the Deep Research archive** on the Researchers page leads there), choosing the researcher and the mode. The page filters the archive by mode, origin, status, researcher, run and reference, and shows the route a deep research takes (this browser, or the personal server).
- **The Copilot.** A research prompt may name a researcher (by its id, `researcher:historian`, or by its name or slug after the word «researcher») and a mode: «without the web» or «AI only» (Italian «senza web», «solo AI») asks for an AI-only research, «only in the book» («ricerca interna») an internal one; «deep research» or «quick research» set the depth. The report's origin is `copilot`.
- **The Director of an editorial run** (see [Editorial engine](editorial-engine.md#research)):
  - its decision lists the researchers that are on, with the modes this host serves (and why not the others), and may ask a **structured** research: researcher, mode, purpose, period, place, constraints, kinds of source, output, depth and a call budget (at most 10 calls);
  - the request is saved with the decision, and the run is committed `awaiting_research` **before** any call;
  - a research only in the first decision of a round, and the same question only once in a run (otherwise `skipped`);
  - a researcher with `approval: always` makes the run wait: the request is `needs_approval`, the run `awaiting_human` (stop code `research_approval`); in the Studio **Authorise the research** runs it, **Refuse it** marks it `refused` and takes no slot of `research.maxRequests`;
  - a run that stopped after its report was saved **adopts** the report by request id when it resumes: no provider and no model are asked again, and the cost is counted once;
  - the outcomes are truthful: `done`, `reused`, `insufficient`, `failed`, `unavailable`, `refused`, `skipped`; no source is ever invented, and the Director reads every outcome;
  - with `research.factsBlocking`, an approval that rests on a research that ended without its facts becomes `needs_human`;
  - the research's calls, tokens, cost and network requests count in the run's usage and budget.
- **MCP clients** of the personal server: `research_list`, `research_read` (read) and `research_run` (run), see the [server README](../packages/server/README.md).

## What a request never carries

A request is about facts of the world, never about the book. Before it leaves the book it is checked (`researchRequestLeaks`): a request that quotes a secret (its name, its summary, the words of its truth) or names a local or private address is not sent, and the run says why. References of the book travel only as `refs` in the origin, which is never sent to a provider.

## Costs

Every model call of a research is recorded with its cost: in the browser under the use **research** of the Costs page (researchers' calls), on the personal server in its spend ledger and in the report (`costEur`, `currency`, `cost_known`). The Director's research is costed under the run's book, as the autopilot's; the Copilot's as its turn's.

## FAQ

**How do I make a research use only Wikipedia?** Edit the researcher (or a copy of your own) and leave only `wikipedia` in its providers; the order within an intent is the one of Settings › Deep Search.

**Can the Director research on the personal server?** Yes: a run driven by the server researches there, with Brave when the owner set its key.

**Can a research run inside an alternative of the book?** No: research inside a sandbox alternative stays unavailable, because its report would be written into the book's archive.
