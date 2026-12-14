import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBookStore } from "narrarium-engine/testing";
import { addBookToSaga, newSagaManifest, renderMarkdown, serializeSagaManifest } from "narrarium-engine";

// The Copilot with sagas: the author's own request on the library (Italian, a long brief that ends in «come faccio?»), the new saga as a card that creates nothing before the
// author confirms (and then through the SAME function the «New saga» form runs), and the changes to a saga proposed as the usual reviewed batch.

const files = vi.hoisted(() => ({ store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore> }));
const created = vi.hoisted(() => ({ calls: [] as Array<{ title: string; language: string; description?: string }> }));
vi.mock("@/github/githubClient", async (importOriginal) => {
  const { RepositoryError } = await import("@/repository/repositoryError");
  return {
    ...(await importOriginal<typeof import("@/github/githubClient")>()),
    readFileWithSha: vi.fn(async (_token: string, _owner: string, _repo: string, _branch: string, path: string) => {
      const file = await files.store.read(path);
      if (!file) throw new RepositoryError(`${path} was not found.`, "not-found", "read", 404);
      return { content: file.content, sha: file.hash };
    }),
  };
});
vi.mock("@/saga/sagaActions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/saga/sagaActions")>()),
  createSagaProject: vi.fn(async (_ports: unknown, input: { title: string; language: string; description?: string }) => {
    created.calls.push(input);
    return { entry: { id: "saga-entry-1", kind: "saga", name: input.title }, manifest: {} };
  }),
}));

import { runAssistantPrompt } from "@/assistant/service";
import { parseAppRoute, type LoadedWriterContext } from "@/assistant/context";
import { loadPage, pageIdForRoute } from "@/assistant/pages/registry";
import { runScopedTool } from "@/assistant/scopedTools";
import { sagaPage, type SagaEnv } from "@/assistant/pages/saga";
import { executeCreateSaga, liveCreateSagaDeps, type CreateSagaAction } from "@/assistant/pages/sagaConfirm";
import { isValidAssistantActionShape } from "@/assistant/actionValidation";
import { assistantActionToolId } from "@/assistant/toolPolicy";
import { scopeForRoute } from "@/assistant/scopes";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type AppSettings, type BookEntry } from "@/types/settings";
import type { SagaPorts } from "@/saga/sagaPorts";

type Turn = { reply?: string; calls?: Array<{ tool: string; args?: unknown }> };
const provider = { turns: [] as Turn[], requests: [] as Array<{ system: string; user: string }> };

function stubProvider(): void {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { messages: Array<{ role: string; content: unknown }>; tools?: Array<{ function: { name: string } }> };
    const text = (content: unknown) => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (part as { text?: string }).text ?? "").join("") : "");
    provider.requests.push({ system: text(body.messages.find((message) => message.role === "system")?.content), user: text([...body.messages].reverse().find((message) => message.role === "user")?.content) });
    const turn = provider.turns.shift() ?? { reply: "", calls: [] };
    const tool = body.tools?.[0]?.function;
    const message = tool
      ? { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: tool.name, arguments: JSON.stringify({ reply: turn.reply ?? "", calls: turn.calls ?? [] }) } }] }
      : { role: "assistant", content: turn.reply ?? "" };
    return new Response(JSON.stringify({ id: "x", object: "chat.completion", model: "fake-model", usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }, choices: [{ index: 0, finish_reason: tool ? "tool_calls" : "stop", message }] }), { status: 200, headers: { "content-type": "application/json" } });
  }));
}

const settingsOf = (language: "it" | "en", tools: boolean): AppSettings => ({
  ...DEFAULT_SETTINGS,
  ui: { ...DEFAULT_SETTINGS.ui, language },
  aiIntegrations: [{ id: "fake", name: "Fake", provider: "openai", endpoint: "https://fake.test/v1", apiKey: "sk-fake-0123456789abcdef", streamMode: "off", chatModels: [{ id: "fake-model", name: "fake-model", capabilities: ["default", "copilot"], supportsToolCalls: tools }] }],
  taskRouting: { copilot: { primary: { integrationId: "fake", model: "fake-model" }, fallbacks: [] } },
}) as unknown as AppSettings;

// What the author wrote on the library (translated in the report), word for word.
const AUTHOR_PROMPT = "devo creare una nuova saga, questa saga è basata sui nomi delle persone, e ogni libro parlerà della nascita di uno di quei nomi, e del perché, dobbiamo fare una ricerca approfondita su ogni libro e ogni libro si chiamerà come il nome del libro, partiremo da Alessandro. Una cosa interessante, è che il personaggio principale deve essere sempre quello del nome, ma può incontrare anche i personaggi degli altri libri, e quindi è un ecosistema che si trova a passare referenze tra i vari libri. I libri devono essere per un pubblico tra gli 8 e i 13 anni. Quindi da bambini ma neanche troppo. Come faccio a creare la saga?";
const NAVIGATE_FALLBACK = /Tell me where to go|Dimmi dove andare/;

const noBook = (path: string): LoadedWriterContext => ({ route: parseAppRoute(path), book: null, branchReady: false, branch: "", structure: null, chapter: null, paragraph: null, title: "L'app", summary: "", relevantFiles: [], availableFiles: [], loadedFilePaths: [], noteTargetPath: null }) as unknown as LoadedWriterContext;

function ask(prompt: string, path: string, settings: AppSettings) {
  return runAssistantPrompt({ prompt, context: noBook(path), settings, book: null, branch: "", token: "", history: [], compactSummary: "", compactedMessageCount: 0, attachments: [], accountScope: null });
}

beforeEach(() => {
  provider.turns = [];
  provider.requests = [];
  created.calls.length = 0;
  stubProvider();
});
afterEach(() => vi.unstubAllGlobals());

describe("the author's own request on the library", () => {
  for (const path of ["/app", "/app/books/add"]) {
    it(`${path}, a model that calls tools: it chose navigate-app with no place to go, and its own Italian reply is the answer, not the fallback of the tool`, async () => {
      provider.turns = [{ reply: "Ti porto alla pagina.", calls: [{ tool: "navigate-app", args: { target: "nuova saga" } }] }, { reply: "Per creare la saga dimmi il titolo e te la preparo io: la confermi e la creo.", calls: [] }];
      const message = await ask(AUTHOR_PROMPT, path, settingsOf("it", true));
      expect(message.text).toBe("Per creare la saga dimmi il titolo e te la preparo io: la confermi e la creo.");
      expect(message.text).not.toMatch(NAVIGATE_FALLBACK);
      // The tool's «nothing to do» went back to the model as data, in the author's language.
      expect(provider.requests).toHaveLength(2);
      expect(provider.requests[1].user).toContain("Dimmi dove andare");
    });

    it(`${path}, a model without tool calls: the guides answer in Italian, with the page that does it; never the fallback of the navigation, never the deep-research gate`, async () => {
      const message = await ask(AUTHOR_PROMPT, path, settingsOf("it", false));
      expect(message.text).not.toMatch(NAVIGATE_FALLBACK);
      expect(message.text).not.toMatch(/Il tool \(deep-research\)/);
      expect(message.text).toMatch(/^Dalle guide dell'app:/);
      expect(message.text).toContain("Nuova saga");
      expect(message.action).toMatchObject({ kind: "navigate", to: "/app/books/add?kind=saga" });
      expect(provider.requests).toHaveLength(0);
    });
  }

  it("a how-to question goes to help-how-to, and the model answers briefly from the guide it read; the button opens the page", async () => {
    provider.turns = [{ reply: "", calls: [{ tool: "help-how-to", args: { question: "come creo una saga" } }] }, { reply: "Dalla libreria apri «Nuova saga», scrivi titolo, lingua e descrizione.", calls: [] }];
    const message = await ask("Come faccio a creare una saga?", "/app", settingsOf("it", true));
    expect(message.text).toBe("Dalla libreria apri «Nuova saga», scrivi titolo, lingua e descrizione.");
    expect(message.action).toMatchObject({ kind: "navigate", to: "/app/books/add?kind=saga", label: "Apri: Nuova saga" });
    expect(provider.requests[1].user).toContain("Where in the app");
    expect(provider.requests[1].user).toContain("(/app/books/add?kind=saga)");
  });

  it("the guides are asked in the language of the request: English on an English one", async () => {
    const message = await ask("How do I change the model for the Copilot?", "/app", settingsOf("en", false));
    expect(message.text).toMatch(/^From the app's guides:/);
    expect(message.action).toMatchObject({ kind: "navigate", to: "/app/settings/ai-router", label: "Open: AI Router" });
  });
});

describe("a new saga, from the Copilot", () => {
  const ARGS = { title: "Nomi", language: "it", description: "Una saga in cui ogni libro racconta la nascita di un nome.", audience: "lettori dagli 8 ai 13 anni", rules: ["Il protagonista è sempre l'omonimo del volume", "Può incontrare i personaggi degli altri volumi"], volumes: ["Alessandro"] };

  it("answers in Italian with the plan and a confirm card that shows what will be created; nothing is created before", async () => {
    provider.turns = [{ reply: "Ecco il piano: una saga «Nomi» per lettori dagli 8 ai 13 anni; il primo volume si chiamerà «Alessandro».", calls: [{ tool: "propose_create_saga", args: ARGS }] }];
    const before = useSettingsStore.getState().settings.books.length;
    const message = await ask("Crea una saga sui nomi delle persone, un libro per nome, primo volume Alessandro, lettori 8-13 anni: il protagonista è sempre l'omonimo e incontra i personaggi degli altri volumi.", "/app", settingsOf("it", true));
    const action = message.action as CreateSagaAction;
    expect(action.kind).toBe("confirm-create-saga");
    expect(action).toMatchObject({ title: "Nomi", language: "it" });
    expect(action.description).toContain("Alessandro");
    expect(action.description).toContain("Pubblico: lettori dagli 8 ai 13 anni");
    expect(action.description).toContain("Regole condivise tra i volumi");
    const card = action.preview.lines.join("\n");
    expect(card).toContain("Lingua: italiano");
    expect(card).toContain("saga.md");
    expect(card).toContain("bible/decisions.md");
    expect(card).toContain("Alessandro");
    expect(card).toContain("Non costa nulla");
    expect(message.text).toContain("Non viene creato nulla finché non confermi");
    expect(message.text).not.toMatch(/[A-Za-z]+ [a-z]+ (the|you|will)\b/);
    expect(isValidAssistantActionShape(action)).toBe(true);
    expect(assistantActionToolId(action)).toBe("edit-page");
    expect(created.calls).toEqual([]);
    expect(useSettingsStore.getState().settings.books).toHaveLength(before);
  });

  it("a model without tool calls plans it too: its request is turned into the arguments of the same tool", async () => {
    provider.turns = [{ reply: JSON.stringify(ARGS) }];
    const message = await ask("Crea una saga chiamata Nomi, primo volume Alessandro, per lettori dagli 8 ai 13 anni.", "/app", settingsOf("it", false));
    expect(message.action?.kind).toBe("confirm-create-saga");
    expect(created.calls).toEqual([]);
  });

  it("the confirm creates the saga with the function the «New saga» form runs, once, with the fields of the card; it says what comes next", async () => {
    provider.turns = [{ reply: "Piano.", calls: [{ tool: "propose_create_saga", args: ARGS }] }];
    const message = await ask("Crea la saga Nomi", "/app", settingsOf("it", true));
    const action = message.action as CreateSagaAction;
    const outcome = await executeCreateSaga(action, await liveCreateSagaDeps());
    expect(created.calls).toEqual([{ title: "Nomi", language: "it", description: action.description }]);
    expect(outcome.status).toBe("done");
    expect(outcome.sagaId).toBe("saga-entry-1");
    expect(outcome.links?.map((link) => link.to)).toEqual(["/app/books/saga-entry-1/saga", "/app/books/add?saga=saga-entry-1"]);
    expect(outcome.text).toContain("primo volume");
    expect(outcome.text).toContain("ricerca approfondita");
    expect(outcome.text).toContain("non la avvio mai da sola");
  });

  it("a card is refused, and creates nothing, when the switch of «Change This Page» is off or its shape is not a saga's", async () => {
    provider.turns = [{ reply: "Piano.", calls: [{ tool: "propose_create_saga", args: ARGS }] }];
    const action = (await ask("Crea la saga Nomi", "/app", settingsOf("it", true))).action as CreateSagaAction;
    const off = { ...settingsOf("it", true), copilotTools: { toolOverrides: { "edit-page": { enabled: false } } } } as unknown as AppSettings;
    const create = vi.fn();
    expect((await executeCreateSaga(action, { settings: off, create })).status).toBe("refused");
    expect((await executeCreateSaga({ ...action, title: "  " }, { settings: settingsOf("it", true), create })).status).toBe("refused");
    expect(create).not.toHaveBeenCalled();
  });

  it("a failure of the creation is said, in the language of the card, and is not a success", async () => {
    provider.turns = [{ reply: "Piano.", calls: [{ tool: "propose_create_saga", args: ARGS }] }];
    const action = (await ask("Crea la saga Nomi", "/app", settingsOf("it", true))).action as CreateSagaAction;
    const outcome = await executeCreateSaga(action, { settings: settingsOf("it", true), create: async () => { throw new Error("disk full"); } });
    expect(outcome).toMatchObject({ status: "failed" });
    expect(outcome.text).toBe("La saga non è stata creata: disk full");
  });

  const run = (args: unknown, env: Partial<SagaEnv> = {}) => runScopedTool(new Map(sagaPage.tools.map((tool) => [tool.id, tool])), { tool: "propose_create_saga", args }, { settings: settingsOf("en", true), italian: false, prompt: "x", accountScope: null, ...env } as never, () => "unknown");

  it("refuses without a title, with a key it does not know, and when the author turned the page's changes off", async () => {
    expect((await run({})).kind).toBe("refused");
    expect((await run({ title: "Names", repo: "owner/names" })).kind).toBe("refused");
    expect((await run({ title: "Names", language: "fr" })).kind).toBe("refused");
    const off = { ...settingsOf("en", true), copilotTools: { toolOverrides: { "edit-page": { enabled: false } } } } as unknown as AppSettings;
    expect((await run({ title: "Names" }, { settings: off })).kind).toBe("refused");
  });

  it("says in English what it will create when the author writes in English, and warns of a saga with the same name", async () => {
    const ports = { books: () => [{ id: "s1", kind: "saga", name: "Names" }] } as unknown as SagaPorts;
    const outcome = await run({ title: "Names", audience: "ages 8 to 13" }, { ports });
    if (outcome.kind !== "proposal") throw new Error("expected a proposal");
    const action = outcome.message.action as CreateSagaAction;
    expect(action.preview.lines.join("\n")).toContain("Language: English");
    expect(action.preview.warnings?.[0]).toContain("already");
    expect(action.description).toContain("Audience: ages 8 to 13");
  });
});

describe("the page of a saga", () => {
  const entry = { id: "saga-1", kind: "saga", owner: "", repo: "", name: "Nomi", tokenIndex: null, addedAt: "now", storageMode: "local-only", activeBranch: "local:x" } as unknown as BookEntry;
  const alessandro = { id: "book-a", name: "Alessandro", owner: "local", repo: "a", tokenIndex: null, addedAt: "now", sagaId: "saga-1" } as unknown as BookEntry;
  const beatrice = { id: "book-b", name: "Beatrice", owner: "local", repo: "b", tokenIndex: null, addedAt: "now", sagaId: "saga-1" } as unknown as BookEntry;

  function sagaFiles(): Record<string, string> {
    let manifest = newSagaManifest({ title: "Nomi", language: "it", description: "Una saga sui nomi." });
    manifest = addBookToSaga(manifest, { ref: "book:bk-0123456789ab", title: "Alessandro" }, new Date("2026-12-01T10:00:00Z")).manifest;
    manifest = addBookToSaga(manifest, { ref: "book:bk-ba9876543210", title: "Beatrice" }, new Date("2026-12-02T10:00:00Z")).manifest;
    return {
      "saga.md": serializeSagaManifest(manifest, null),
      "book.md": renderMarkdown({ type: "book", id: "book", kind: "saga", title: "Nomi", language: "it" }, "Una saga sui nomi."),
    };
  }

  const envOf = (patch: Partial<SagaEnv> = {}): SagaEnv & { book: BookEntry; branch: string; token: string } => ({
    settings: settingsOf("it", true), italian: true, prompt: "x", accountScope: null, book: entry, branch: "local:x", token: "local",
    ports: { books: () => [entry, alessandro, beatrice], openStore: async () => files.store } as unknown as SagaPorts,
    ...patch,
  });
  // The tools run as the loop runs them: the arguments are checked by the tool's own schema first.
  const tool = (id: string) => ({ run: (args: unknown, env: unknown) => runScopedTool(new Map(sagaPage.tools.map((candidate) => [candidate.id, candidate])), { tool: id, args }, env as never, () => "unknown") });

  let initial: Record<string, string>;
  beforeEach(() => {
    initial = sagaFiles();
    files.store = new MemoryBookStore(initial);
  });

  it("is a page of its own on the library, on the page that adds a book and on the saga's, and loads with no book", async () => {
    expect(pageIdForRoute(parseAppRoute("/app"))).toBe("saga");
    expect(pageIdForRoute(parseAppRoute("/app/books/add"))).toBe("saga");
    expect(pageIdForRoute(parseAppRoute("/app/books/saga-1/saga"))).toBe("saga");
    expect(scopeForRoute(parseAppRoute("/app/books/add"))?.id).toBe("add-book");
    const page = await loadPage({ context: noBook("/app"), settings: settingsOf("it", true), book: null, branch: "", token: "", prompt: "x", accountScope: null });
    expect(page?.id).toBe("saga");
    // A page of the Copilot that needs a book is still not loaded without one.
    expect(await loadPage({ context: noBook("/app/books/b/director"), settings: settingsOf("it", true), book: null, branch: "", token: "", prompt: "x", accountScope: null })).toBeNull();
  });

  it("reads the sagas and their volumes in reading order, and offers the form that creates a volume", async () => {
    const outcome = await tool("read_sagas").run({} as never, envOf() as never);
    if (outcome.kind !== "data") throw new Error("expected data");
    expect(outcome.text).toContain("Nomi (id saga-1): 2 volume(s)");
    expect(outcome.text).toMatch(/1\. Alessandro[\s\S]*2\. Beatrice/);
    expect(outcome.action).toMatchObject({ kind: "navigate", to: "/app/books/add?saga=saga-1", label: "Crea un nuovo libro in questa saga" });
    expect((await tool("read_sagas").run({ saga: "nessuna" } as never, envOf() as never)).kind).toBe("refused");
  });

  it("proposes the changes as the usual reviewed batch: the files with the revisions they were read at, and nothing written", async () => {
    const store = files.store as MemoryBookStore;
    const hashes = Object.fromEntries(await Promise.all(["saga.md", "book.md"].map(async (path) => [path, (await store.read(path))!.hash])));
    const outcome = await tool("propose_saga_changes").run({
      description: "Una saga: ogni libro racconta la nascita di un nome.",
      volumes: [{ volume: "Beatrice", status: "writing", role: "Il secondo nome" }],
      order: ["Beatrice", "Alessandro"],
      constitution: [{ section: "principles", text: "Il protagonista è sempre l'omonimo del volume." }],
    } as never, envOf() as never);
    if (outcome.kind !== "proposal") throw new Error(`expected a proposal: ${outcome.text}`);
    const action = outcome.message.action!;
    if (action.kind !== "apply-file-updates") throw new Error("expected file updates");
    expect(action.review?.page).toBe("saga");
    expect(action.updates.map((update) => update.path).sort()).toEqual(["bible/vision.md", "book.md", "saga.md"]);
    expect(action.sourceRevisions).toMatchObject({ "saga.md": hashes["saga.md"], "book.md": hashes["book.md"], "bible/vision.md": null });
    expect(action.review?.rows.map((row) => row.name)).toEqual(expect.arrayContaining(["Descrizione", "Beatrice · stato", "Beatrice · ruolo", "Ordine di lettura"]));
    const saga = action.updates.find((update) => update.path === "saga.md")!.content as string;
    expect(saga).toMatch(/title: Beatrice[\s\S]*title: Alessandro|reading_order: 1[\s\S]*Beatrice/);
    expect(saga).toContain("ogni libro racconta la nascita di un nome");
    expect(action.updates.find((update) => update.path === "bible/vision.md")!.content).toContain("Il protagonista è sempre l'omonimo del volume.");
    expect(outcome.message.text).toContain("Nulla cambia finché non applichi la proposta");
    // Nothing is written: the store was only read.
    expect(store.commits).toEqual([]);
    expect(await store.read("saga.md")).toMatchObject({ content: initial["saga.md"] });
    expect(isValidAssistantActionShape(action)).toBe(true);
  });

  it("refuses what it cannot do: not on a saga's page, a volume that is not in the saga, an order that leaves a volume out, a switch that is off", async () => {
    expect((await tool("propose_saga_changes").run({ description: "x" } as never, envOf({ book: alessandro }) as never)).kind).toBe("refused");
    const unknown = await tool("propose_saga_changes").run({ volumes: [{ volume: "Zeno", status: "writing" }] } as never, envOf() as never);
    expect(unknown).toMatchObject({ kind: "refused" });
    expect(unknown.kind === "refused" && unknown.text).toContain("«Zeno» non è un volume della saga");
    const partial = await tool("propose_saga_changes").run({ order: ["Beatrice"] } as never, envOf() as never);
    expect(partial).toMatchObject({ kind: "refused" });
    expect(partial.kind === "refused" && partial.text).toContain("elencare una volta ciascuno dei 2 volumi");
    const off = { ...settingsOf("it", true), copilotTools: { toolOverrides: { "edit-page": { enabled: false } } } } as unknown as AppSettings;
    expect((await tool("propose_saga_changes").run({ description: "x" } as never, envOf({ settings: off }) as never)).kind).toBe("refused");
    expect((await tool("propose_saga_changes").run({ volumes: [{ volume: "Beatrice", status: "done" }] } as never, envOf() as never)).kind).toBe("refused");
  });

  it("proposes nothing when the saga is already as asked, and never adds or removes a volume", async () => {
    const same = await tool("propose_saga_changes").run({ description: "Una saga sui nomi." } as never, envOf() as never);
    expect(same.kind).toBe("refused");
    expect(sagaPage.tools.map((candidate) => candidate.id)).toEqual(["read_sagas", "propose_create_saga", "propose_saga_changes"]);
    expect((await tool("propose_saga_changes").run({ add: ["book:bk-aaaaaaaaaaaa"] } as never, envOf() as never)).kind).toBe("refused");
  });
});
