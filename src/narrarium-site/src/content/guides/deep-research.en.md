# Researchers and Deep Research

The **Researchers** answer questions of fact: how people lived in a place and a time, how a machine works, what a law said. The **General researcher** (Deep Research) is always there, and you can add your own (a historian, a scientist, an expert of your own universe), each with its mandate, the modes it works in, the sources it may use and its limits. Every research they make is kept in one archive, **Research** in the **Materials** group, whoever asked it: you, the Copilot, the Director of an editorial run, the autopilot or an assistant through MCP. A report is a source to weigh: it never becomes canon until you decide it.

## The three modes

- **Deep research with external sources**: it plans the queries, searches the providers it may use, and writes a report from what it found, with its sources.
- **AI-only, without the web**: the model answers from its own knowledge. Nothing is searched and no page is read; a model that searches the web on its own is never used, not even as a fallback. The report says it is not verified, and every claim in it is qualified.
- **The book's own sources**: it reads only the parts of the book this researcher may read (the canon, the Bible and the design, the Synopsis and the plot, the archived research, the notes, the guidelines), never the web and never the manuscript.

No research invents a source: a research with no source says so, and an address the model wrote that is not among the sources is taken out of the text.

## The Researchers page

**Researchers**, one of the pages of **Team**, lists the researchers of the book. **Where you change them** chooses the layer: **This book**, the saga of the book, or **Your account (every book)**. A researcher is built in layers, the built-in one, then your account, then the saga, then the book (and a run can narrow it further); a layer says only what it changes. Choose a researcher to read and change it:

- **Who it is**: its name, description, mandate (its own instructions, after the engine's rules: never invent a source, keep facts apart from hypotheses) and fields, which the Director reads to choose it.
- **How it works**: **Modes it works in** and **Default mode**.
- **Sources on the web**: **Kinds of source**, **Providers it may use** and **Reads the pages of its results (where the host can: the personal server)**.
- **Sources in the book**: **The book's sources it may read**, and **The book's secrets**: **Never read them** or **Read what the author knows**.
- **Depth and limits**: the default and the deepest depth, and **Limits of one research** (queries, results, sources, pages read, model calls, cost and time).
- **Prompts and model**: instructions for the queries and for the report, and its **AI Router task** (until you route it, it follows the route of **Deep Research**).
- **Before each research**: **Run without asking**, or **Wait for my authorisation**.

**New researcher** starts one from the General researcher's settings; **Duplicate**, **Reset to default** (for a built-in one you changed) and **Delete** (its researches stay in the archive) are beside it. **What it can use in this browser** says which modes, providers and pages work here, and why the others do not. A researcher of the book is a file of its own, `researchers/<slug>.md`.

## Make a research

In **Research**, **New research**: write the question, choose the **Researcher** and the **Mode**, the depth and the kind of source, then **Run research**. The page says what is not used here, and why. **Deepen** makes a new research, deeper, that says what it deepens: the first report stays as it is.

- **Filter the archive** by researcher, mode, status, run, chapter or scene; **Who asked** keeps **Your research**, **Asked by the Copilot**, **Asked by the Director** and the other origins.
- **Where it comes from**, on a report, says who asked it and why, the run and the round, the questions, the sources it rests on (with what was read of each: the provider's own text, the page, a snippet, a file of the book), and whether it is verified.

From the Copilot, ask in your words: «research daily life in Imperial Rome», «… without the web» for an AI-only research, «… only in the book» for the book's sources, «… with the researcher Historian» for one of yours. A researcher that is off, or does not work in the mode you ask, is refused before anything runs, with the reason.

## Where a research runs

- **In the browser**: Wikipedia, Wikidata, the DuckDuckGo Instant Answer and GDELT, without any key, and Tavily with your key (**Settings** → **Deep Search**). A browser does not read the pages of the results (most sites refuse it): a source is the provider's own text or its snippet, and the report says which. Brave Search cannot be called from a browser (it does not allow it): here it is off, and the page says why.
- **On your personal server**: a research with external sources of a book that is on your server is made there, and its report comes back to the archive here (the page says *made on your personal server*): Brave Search with the server's key (`NARRARIUM_BRAVE_API_KEY`, in the server's environment) and the pages of the results are read there, through its guarded network (never an internal address). One research at a time for a book, at most six a minute. An AI-only research and one on the book's sources always run in the browser.

No other service is involved: there is no proxy or worker of Narrarium in between. When a provider cannot be reached the research says so (offline, too many requests, too slow), never «no results».

## In the editorial runs

In the launcher of an editorial run, **The Researcher** lets the Director ask for research on facts of the world (never on the plot), with **Research requests at most** and the depth. The Director chooses an enabled researcher and a mode that this place can run, and asks a precise question: the purpose, the period and the place, the constraints, the sources and what it wants back. Before the call the run is saved as **Waiting for the research**; when the research ends the run goes on, and a run resumed later takes the report already saved instead of asking again (and paying again).

A researcher set to **Wait for my authorisation** makes the run wait for you: its details show the request, **Authorise the research** or **Refuse it**; refused, the Director goes on without it. A research that found nothing, was refused, could not run or failed is said as it is, and the Director decides with that uncertainty declared, or asks you. Each question is researched at most once in a run, and the research counts in the run's budget. An alternative of the book (a sandbox) makes no research.

## Models that search the web on their own

In **AI Integrations**, every model has **Searches the web on its own**: **As its name says** (Narrarium recognises the models that browse by their names), **Yes: it browses the web**, or **No: it does not browse**. An AI-only research never uses a model that browses, fallbacks included: declare here a model whose name does not say it. When no model of the route is left, the AI-only mode is not offered, with the reason.

## When something goes wrong

- *The research found nothing*: the question may be too narrow for its sources; try another mode, kind of source or researcher.
- *The research could not run*: no model for the route of the researcher, or nothing it may use here (the page says which); for Brave Search, run the research of a book on your personal server, with its key set there.
- *The research was not made*: the researcher is off, or waits for your authorisation, or the request quoted a secret of the book (a question that quotes one is never sent).
- The costs of the researches are on the Costs page under *Research*.
