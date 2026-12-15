import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { layoutFiles, resolveLayout, settingsWithRoots, type LaidOutBook, type SeedLayout } from "./layout-seed";

// What the specs of the autopilot share: an OpenAI-compatible provider that answers every schema of the autopilot with the engine's own fake (whole,
// `streamMode: "off"`), the signed-in local workspace with books of this browser, and what the book's local repository says of its autopilot.

// The engine's build is ESM only: it is loaded by Node itself, not through the transform that Playwright gives the specs.
const nativeImport = new Function("specifier", "return import(specifier)") as (specifier: string) => Promise<any>;
export const engineModule = (path: string) => nativeImport(pathToFileURL(resolve(__dirname, "../../packages/engine/dist", path)).href);

export const WORKSPACE_ID = "e2e-workspace";
export const ACCOUNT_IDENTITY = `workspace:${WORKSPACE_ID}`;
export const KEY = "e2e-plain-key-9f8a7b6c5d4e";

/** One request that reached a provider: who got it, the model the request names, the function (or `prose`) it asked for, and the thinking level it carried (`reasoning_effort`), when it carried one. */
export interface StubCall {
  provider: string;
  model: string;
  tool: string;
  thinking?: string;
  /** Only for a request to the Responses API (`/responses`): what its address and its body say, so that a spec reads how the model was asked. */
  responses?: { path: string; query: string; auth: string; store: unknown; stream: unknown; toolChoice: unknown; toolForm: "flat" | "nested" | "none"; strict: unknown; maxOutputTokens: unknown; inputRoles: string[] };
}

/**
 * How a provider answers: whole (after `delayMs`), with an HTTP error at once (with the `type` of the error, `invalid_request_error` unless it says another, and its `param` and `code` when it has them),
 * only after `ms` (a provider that is too slow to be waited for), or as a model that refuses a thinking level because the request carries function tools (a 400, as the provider of `gpt-6-luna` does) and answers
 * every other request. `accepts` says what a request with function tools must carry to be taken, as the documentation of Azure OpenAI says of the families: `omit` (gpt-5.6-sol) the level left out, or none; `none`
 * (gpt-6-luna) none only; `nothing` (gpt-6.2-sol) nothing: it takes function tools on the Responses API only, and refuses none for its value.
 */
export type StubBehavior = { kind: "ok" } | { kind: "error"; status: number; message: string; type?: string; param?: string; code?: string } | { kind: "slow"; ms: number } | { kind: "refuse-thinking-with-tools"; accepts?: "omit" | "none" | "nothing" };

export interface StubProvider {
  server: Server;
  url: string;
  /** How many requests arrived, and the function (or `prose`) each asked for. */
  readonly requests: number;
  readonly asked: string[];
  /** Every request that arrived, in order. */
  readonly calls: StubCall[];
  /** Milliseconds every answer waits before it is sent: the time a step takes. */
  delayMs: number;
  /** How it answers from now on. */
  behavior: StubBehavior;
  close(): Promise<void>;
}

const USAGE_OF_RESPONSES = { input_tokens: 100, input_tokens_details: { cached_tokens: 0 }, output_tokens: 50, output_tokens_details: { reasoning_tokens: 20 }, total_tokens: 150 };

/** The events of the Responses API, as the documentation of Azure OpenAI describes them: a reasoning item that shows nothing, then the text or the call of a function in pieces, then the tokens. */
async function answerResponses(response: import("node:http").ServerResponse, reply: { stream: boolean; tool?: string; answer: { text: string; json?: unknown }; gapMs: number }): Promise<void> {
  const args = reply.tool ? JSON.stringify(reply.answer.json) : "";
  const reasoning = { id: "rs_1", type: "reasoning", content: [], encrypted_content: "<ENCRYPTED>", summary: [] };
  const output = reply.tool
    ? { id: "fc_1", type: "function_call", status: "completed", call_id: "call_1", name: reply.tool, arguments: args }
    : { id: "msg_1", type: "message", status: "completed", role: "assistant", content: [{ type: "output_text", annotations: [], text: reply.answer.text }] };
  const done = { id: "resp_1", object: "response", status: "completed", model: "fake-model", output: [reasoning, output], usage: USAGE_OF_RESPONSES, error: null, incomplete_details: null };
  if (!reply.stream) {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(done));
    return;
  }
  response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const send = (event: { type: string; [key: string]: unknown }) => response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  send({ type: "response.created", response: { ...done, status: "in_progress", output: [], usage: null } });
  send({ type: "response.output_item.added", output_index: 0, item: reasoning });
  send({ type: "response.output_item.done", output_index: 0, item: reasoning });
  const whole = reply.tool ? args : reply.answer.text;
  // About twenty pieces however long the reply is; the first ones come `gapMs` apart so that a page can be seen to read them as they come.
  const size = Math.max(8, Math.ceil(whole.length / 20));
  const pieces = Array.from({ length: Math.ceil(whole.length / size) }, (_, at) => whole.slice(at * size, (at + 1) * size));
  if (reply.tool) send({ type: "response.output_item.added", output_index: 1, item: { ...output, status: "in_progress", arguments: "" } });
  else send({ type: "response.output_item.added", output_index: 1, item: { ...output, status: "in_progress", content: [] } });
  for (const [at, delta] of pieces.entries()) {
    if (response.destroyed) return;
    if (reply.gapMs && at < 8) await new Promise((resolve) => setTimeout(resolve, reply.gapMs));
    if (reply.tool) send({ type: "response.function_call_arguments.delta", output_index: 1, item_id: "fc_1", delta });
    else send({ type: "response.output_text.delta", output_index: 1, content_index: 0, item_id: "msg_1", delta });
  }
  if (reply.tool) send({ type: "response.function_call_arguments.done", output_index: 1, item_id: "fc_1", arguments: args });
  else send({ type: "response.output_text.done", output_index: 1, content_index: 0, item_id: "msg_1", text: whole });
  send({ type: "response.output_item.done", output_index: 1, item: output });
  send({ type: "response.completed", response: done });
  response.end();
}

/**
 * An OpenAI-compatible provider that answers every autopilot schema with the engine's own fake, `delayMs` after the request arrives. With `name` and a shared
 * `timeline`, the requests of several providers are put in one list in the order they arrived: what a routing spec reads to say which provider was asked first.
 * It also plays the Responses API at `/responses` (any path that ends with it): the same answers, told as the events of that API when the request streams, `pieceGapMs` apart
 * for the first pieces of a reply (so that a page can be seen to read it as it comes), and as one JSON body when it does not. A model that refuses thinking with tools refuses it
 * on Chat Completions only, as the providers of those models do.
 */
/** What a stub provider reports of a chat completion it answered (`usage`): by default 100 input tokens and 50 of output, whatever was asked. */
export interface StubUsage { prompt_tokens: number; completion_tokens?: number; cached_tokens?: number }

function e2eQualityAnswer(tool: string, value: unknown, approving = false): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const answer = { ...(value as Record<string, unknown>) };
  if (approving) {
    // A squad's readers and Director who pass every version at once (the built-ins pass at 9): what a run of the pilot needs to consolidate on the stub provider.
    if (tool === "editorial_decision") return { ...answer, verdict: "approve", score: 9.5, summary: "It holds.", decisions: [], instructions: [], preserve: [] };
    if (tool === "editorial_reading" || tool === "editorial_script_reading") return { ...answer, score: 9.5, ...(Array.isArray(answer.criteria) ? { criteria: answer.criteria.map((criterion) => ({ ...(criterion as Record<string, unknown>), score: 9.5 })) } : {}) };
  }
  if (["design_review", "plan_review", "director_review", "completion_review", "director_opinion"].includes(tool) && typeof answer.score === "number") answer.score = 10;
  if (tool === "reader_evaluation" && typeof answer.score === "number") answer.score = 10;
  if (tool === "reader_evaluation_summary" && typeof answer.overallScore === "number") answer.overallScore = 10;
  return answer;
}

export async function startProvider(options: { delayMs?: number; chapters?: number; scenes?: number; words?: number; name?: string; timeline?: StubCall[]; behavior?: StubBehavior; pieceGapMs?: number; answers?: Partial<Record<string, (user: string, system: string) => unknown>>; prose?: (user: string, system: string) => string | undefined; approving?: boolean; usage?: (request: { system: string; user: string; tool?: string; raw: string }) => StubUsage } = {}): Promise<StubProvider> {
  const { createFakeAutopilotAi } = await engineModule("testing/index.js");
  const fake = createFakeAutopilotAi({ reviewVerdict: () => "approve", scenes: options.scenes ?? 1, words: options.words ?? 120, chapters: options.chapters ?? 1 });
  const asked: string[] = [];
  const calls: StubCall[] = [];
  const state = { delayMs: options.delayMs ?? 0, behavior: options.behavior ?? ({ kind: "ok" } as StubBehavior) };
  const server = createServer(async (request, response) => {
    response.setHeader("access-control-allow-origin", "*");
    response.setHeader("access-control-allow-headers", "*");
    if (request.method === "OPTIONS") { response.writeHead(204); response.end(); return; }
    if (request.method !== "POST") { response.writeHead(200, { "content-type": "application/json" }); response.end(JSON.stringify({ data: [] })); return; }
    let raw = "";
    for await (const piece of request) raw += piece;
    const body = JSON.parse(raw) as {
      model?: string; reasoning_effort?: string; stream?: unknown; store?: unknown; tool_choice?: unknown; max_output_tokens?: unknown; reasoning?: { effort?: string };
      messages?: Array<{ role: string; content: unknown }>; input?: Array<{ role: string; content: unknown }>; tools?: Array<{ type?: string; name?: string; parameters?: unknown; strict?: unknown; function?: { name: string; parameters?: unknown } }>;
    };
    const address = new URL(request.url ?? "/", "http://stub");
    const responses = address.pathname.endsWith("/responses");
    // The words of a message: a text, or the parts of the Responses API (`input_text`).
    const text = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("") : "");
    const messages = responses ? body.input : body.messages;
    const system = text(messages?.find((message) => message.role === "system" || message.role === "developer")?.content);
    const user = text([...(messages ?? [])].reverse().find((message) => message.role === "user")?.content);
    const tool = responses ? (body.tools?.[0]?.name ? { name: body.tools[0].name, parameters: body.tools[0].parameters } : undefined) : body.tools?.[0]?.function;
    const level = responses ? body.reasoning?.effort : body.reasoning_effort;
    asked.push(tool?.name ?? "prose");
    const call: StubCall = {
      provider: options.name ?? "stub",
      model: body.model ?? "",
      tool: tool?.name ?? "prose",
      ...(level ? { thinking: level } : {}),
      ...(responses ? { responses: { path: address.pathname, query: address.search, auth: String(request.headers["api-key"] ? "api-key" : request.headers.authorization ? "bearer" : "none"), store: body.store, stream: body.stream, toolChoice: body.tool_choice, toolForm: body.tools?.length ? (body.tools[0].function ? "nested" : "flat") : "none", strict: body.tools?.[0]?.strict, maxOutputTokens: body.max_output_tokens, inputRoles: (body.input ?? []).map((message) => message.role) } } : {}),
    };
    calls.push(call);
    options.timeline?.push(call);
    if (state.behavior.kind === "error") {
      response.writeHead(state.behavior.status, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { message: state.behavior.message, type: state.behavior.type ?? "invalid_request_error", ...(state.behavior.param ? { param: state.behavior.param } : {}), ...(state.behavior.code ? { code: state.behavior.code } : {}) } }));
      return;
    }
    if (state.behavior.kind === "refuse-thinking-with-tools" && tool && !responses) {
      const accepts = state.behavior.accepts ?? "omit";
      const takes = accepts === "omit" ? !level || level === "none" : accepts === "none" ? level === "none" : false;
      if (!takes) {
        response.writeHead(400, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: accepts === "nothing" && level === "none"
          ? { message: "Unsupported value: 'reasoning_effort' does not support 'none' with this model.", type: "invalid_request_error", param: "reasoning_effort", code: "unsupported_value" }
          : { message: `Function tools with reasoning_effort are not supported for ${body.model} in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'.`, type: "invalid_request_error", param: "reasoning_effort", code: null } }));
        return;
      }
    }
    const wait = state.behavior.kind === "slow" ? state.behavior.ms : state.delayMs;
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    // A spec may answer a schema itself (`answers`, by the name of the function, or `prose` for a plain text), from the request; the engine's fake answers the others.
    // The book memory's update (after each approved chapter) gets the answer of a model that finds nothing to change: the engine's fake knows no schema of it and would answer `{}`, which is a failed call.
    const own = tool ? options.answers?.[tool.name]?.(user, system) ?? (tool.name === "book_memory_patch" ? { summary: "Nothing to change.", ops: [] } : undefined) : undefined;
    const ownProse = tool ? undefined : options.prose?.(user, system);
    let answer = own !== undefined ? { text: JSON.stringify(own), json: own } : ownProse !== undefined ? { text: ownProse, json: undefined } : await fake.complete({ system, user, label: "e2e", ...(tool ? { json: { name: tool.name, parameters: tool.parameters } } : {}) } as never);
    if (tool && own === undefined && ownProse === undefined && answer.json !== undefined) {
      const json = e2eQualityAnswer(tool.name, answer.json, options.approving === true);
      answer = { text: JSON.stringify(json), json };
    }
    if (response.destroyed) return;
    if (responses) {
      await answerResponses(response, { stream: body.stream === true, tool: tool?.name, answer, gapMs: options.pieceGapMs ?? 0 });
      return;
    }
    const counted = options.usage?.({ system, user, ...(tool ? { tool: tool.name } : {}), raw });
    const usage = counted
      ? { prompt_tokens: counted.prompt_tokens, completion_tokens: counted.completion_tokens ?? 50, total_tokens: counted.prompt_tokens + (counted.completion_tokens ?? 50), ...(counted.cached_tokens ? { prompt_tokens_details: { cached_tokens: counted.cached_tokens } } : {}) }
      : { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 };
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ id: "cmpl-1", object: "chat.completion", model: "fake-model", usage, choices: [{ index: 0, finish_reason: tool ? "tool_calls" : "stop", message: tool ? { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: tool.name, arguments: JSON.stringify(answer.json) } }] } : { role: "assistant", content: answer.text } }] }));
  });
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  return {
    server,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    get requests() { return asked.length; },
    asked,
    calls,
    get delayMs() { return state.delayMs; },
    set delayMs(value: number) { state.delayMs = value; },
    get behavior() { return state.behavior; },
    set behavior(value: StubBehavior) { state.behavior = value; },
    close: () => new Promise<void>((closed) => { server.closeAllConnections(); server.close(() => closed()); }),
  };
}

/** The files of a book with an outline of `chapters` chapters and the brief the autopilot starts from. */
export async function bookFiles(idea: string, chapters = 1): Promise<Record<string, string>> {
  const { writeOutlineBrief } = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters }));
  await writeOutlineBrief(store, { idea, genre: "mystery", audience: "adults", wordsPerScene: 200, synopsis: "A glassmaker's daughter finds the lie." });
  return store.toObject();
}

export interface SeedBook {
  id: string;
  /** The id of its local repository. */
  repo: string;
  name: string;
  files: Record<string, string>;
  /**
   * A book on GitHub with its complete working copy on this device (a clone at `head-base`), instead of a book kept on this device. `token` is the default GitHub token of
   * the settings; without one the book has none of its own, and uses the GitHub connection of the device when `seed` is given one (`githubApp`).
   */
  github?: { owner: string; repo: string; branch: string; token?: string };
}

/** The tasks of the text router: what a model has to be tagged with to be asked for one, and the rows of its table. */
export const TEXT_TASKS = ["default", "editor-actions", "copilot", "brainstorming", "simple-tasks", "review", "wildcards", "chat-resume", "reader-evaluation", "reader-evaluation-summary", "rewrite-from-reader-feedback", "deep-research", "create-from-research", "audit", "autopilot", "director"];

const libraryOf = (books: readonly SeedBook[]) => ({
  ui: { language: "en", theme: "light" },
  repository: { autoFetchOnOpen: false, autoFetchIntervalMinutes: 0, autoPullWhenClean: false },
  books: books.map((book) => book.github
    ? { id: book.id, owner: book.github.owner, repo: book.github.repo, name: book.name, tokenIndex: null, activeBranch: book.github.branch, addedAt: "2026-11-20T00:00:00.000Z" }
    : { id: book.id, storageMode: "local-only", localRepositoryId: book.repo, owner: "", repo: "", name: book.name, tokenIndex: null, activeBranch: `local:${book.repo}`, addedAt: "2026-11-20T00:00:00.000Z" }),
});

export function settingsOf(providerUrl: string, books: readonly SeedBook[]) {
  return {
    ...libraryOf(books),
    aiIntegrations: [{ id: "fake-ai", name: "Fake AI", provider: "openai", endpoint: providerUrl, apiKey: KEY, streamMode: "off", chatModels: [{ id: "fake-model", name: "fake-model", capabilities: TEXT_TASKS, supportsToolCalls: true, supportsStreaming: false }] }],
  };
}

/** An integration of a routing spec: one OpenAI-compatible endpoint (a stub provider) with one model that every text task may use. */
export interface RoutedIntegration {
  id: string;
  name: string;
  model: string;
  url: string;
  /** The context window of its model, in tokens: absent, the model has none declared. */
  window?: number;
  /** The thinking level of the integration (`low`, `medium`, `high`, `xhigh` or `automatic`): absent, none is chosen. */
  thinking?: string;
  /** What is merged into its model (a protocol, an address, a price, streaming back on), for the specs that ask for them. */
  modelEntry?: Record<string, unknown>;
  /** What is merged into the integration (a provider, a version, streaming back on). */
  integrationEntry?: Record<string, unknown>;
}

/**
 * Two integrations and a route for every text task: the primary (`first`) and its one fallback (`second`), the way the Router writes them.
 * `startMs` is the start timeout of the AI Router (`aiTimeouts`, at least 30 s: the same for every model), and `extra` is merged into the settings.
 */
export function routedSettingsOf(first: RoutedIntegration, second: RoutedIntegration, books: readonly SeedBook[], options: { startMs?: number; extra?: Record<string, unknown> } = {}) {
  const integration = (entry: RoutedIntegration) => ({
    id: entry.id,
    name: entry.name,
    provider: "openai",
    endpoint: entry.url,
    apiKey: KEY,
    streamMode: "off",
    ...(entry.thinking ? { thinking: entry.thinking } : {}),
    ...(entry.integrationEntry ?? {}),
    chatModels: [{ id: entry.model, name: entry.model, capabilities: TEXT_TASKS, supportsToolCalls: true, supportsStreaming: false, ...(entry.window ? { maxInputTokens: entry.window } : {}), ...(entry.modelEntry ?? {}) }],
  });
  const target = (entry: RoutedIntegration) => ({ integrationId: entry.id, model: entry.model });
  return {
    ...libraryOf(books),
    aiIntegrations: [integration(first), integration(second)],
    taskRouting: Object.fromEntries(TEXT_TASKS.map((task) => [task, { primary: target(first), fallbacks: [target(second)] }])),
    routingExecution: { maxCandidates: 4, maxTokenAttempts: 200_000, maxEstimatedCost: 5 },
    ...(options.startMs !== undefined ? { aiTimeouts: { startMs: options.startMs }, aiRetryPolicy: { retries: 0 } } : {}),
    ...(options.extra ?? {}),
  };
}

/**
 * The signed-in local workspace, its settings, and the books of this browser in their local repositories, before the app starts; the Google reads
 * the settings load with. A request to the real OpenAI (the integration without its endpoint) fails the spec where it happens, with that reason.
 */
export async function seed(target: Page | BrowserContext, settingsInput: ReturnType<typeof settingsOf> | ReturnType<typeof routedSettingsOf>, booksInput: readonly SeedBook[], options: { /** The repository layout of the seeded books: 1 (default, or `LAYOUT` of the run) the repository is the book; 2 a project with the book in `books/book_001/`. */ layout?: SeedLayout; /** The library entries are written as the app wrote them before the repository became a project: no `root` (a layout-2 copy whose entry never learned its folder). */ entryWithoutRoot?: boolean; recordingOff?: string[]; marker?: string; githubApp?: { token: string; login: string; /** The account data of the device sync with narrarium.settings (off unless asked). */ accountSync?: boolean } } = {}): Promise<{ openAi: string[] }> {
  const layout = resolveLayout(options.layout);
  const laid = new Map<string, LaidOutBook>();
  for (const book of booksInput) laid.set(book.id, await layoutFiles(book.files, layout));
  const books = booksInput.map((book) => ({ ...book, files: laid.get(book.id)!.files }));
  const settings = options.entryWithoutRoot ? settingsInput : settingsWithRoots(settingsInput, laid);
  const openAi: string[] = [];
  await target.route("https://api.openai.com/**", (route) => { openAi.push(route.request().url()); return route.fulfill({ status: 599, json: { error: { message: "The spec's integration has no endpoint: the request went to api.openai.com." } } }); });
  await target.route("https://www.googleapis.com/**", async (route) => {
    const url = new URL(route.request().url());
    const q = url.searchParams.get("q") ?? "";
    const json = (body: unknown) => route.fulfill({ json: body });
    if (url.pathname === "/oauth2/v3/userinfo") return json({ sub: "e2e-google-user", name: "E2E User", email: "e2e@example.test", picture: "" });
    if (url.pathname === "/drive/v3/about") return json({ user: { permissionId: "e2e-google-user", emailAddress: "e2e@example.test" } });
    if (url.pathname === "/drive/v3/files/root") return json({ id: "e2e-root" });
    if (url.pathname === "/drive/v3/files" && q.includes("mimeType=")) return json({ files: [{ id: "e2e-folder", name: "Narrarium", createdTime: "2024-01-01T00:00:00.000Z", mimeType: "application/vnd.google-apps.folder", parents: ["e2e-root"], ownedByMe: true, trashed: false, appProperties: { narrariumAppFolder: "v1" } }] });
    if (url.pathname === "/drive/v3/files" && q.includes("settings.json")) return json({ files: [{ id: "e2e-settings", name: "settings.json", parents: ["e2e-folder"], trashed: false, ownedByMe: true, mimeType: "application/json", createdTime: "2024-01-01T00:00:00.000Z" }] });
    if (url.pathname === "/drive/v3/files/e2e-settings" && url.searchParams.has("alt")) return json({ version: 2, defaultGitHubToken: books.find((book) => book.github)?.github?.token ?? "", extraGitHubTokens: [], ...settings });
    if (url.pathname === "/drive/v3/files/e2e-settings") return json({ id: "e2e-settings", name: "settings.json", parents: ["e2e-folder"], trashed: false, ownedByMe: true, mimeType: "application/json", version: "1", modifiedTime: "2024-01-01T00:00:00.000Z" });
    if (url.pathname === "/drive/v3/files/e2e-folder" && route.request().method() === "PATCH") return json({ id: "e2e-folder" });
    if (url.pathname === "/drive/v3/files" && (q.includes("costs.json") || q.includes("clipboard.json"))) return json({ files: [] });
    if (url.pathname === "/drive/v3/files" && q.includes("'e2e-folder' in parents")) return json({ files: [], nextPageToken: null });
    return route.fulfill({ status: 500, json: { error: `Unexpected Google request in the autopilot specs: ${url.pathname}` } });
  });
  await target.addInitScript(({ settings, books, accountIdentity, workspaceId, recordingOff, marker, githubApp }) => {
    const target = window as unknown as { __seedReady?: Promise<void> };
    if (window.localStorage.getItem(marker)) { target.__seedReady = Promise.resolve(); return; }
    const now = Date.now();
    const user = { provider: "google", providerAccountId: "e2e-google-user", name: "E2E User", email: "e2e@example.test", picture: "" };
    window.localStorage.setItem(marker, "1");
    window.localStorage.setItem("narrarium-local-workspace-id-v1", workspaceId);
    window.localStorage.setItem("narrarium-account-scope-v1", accountIdentity);
    window.localStorage.setItem("narrarium-install-dismissed", "1");
    if (recordingOff.length) window.localStorage.setItem("narrarium.aiCalls.recording.v1", JSON.stringify(recordingOff));
    const keyOf = encodeURIComponent(`${user.provider}:${user.providerAccountId}`);
    window.localStorage.setItem(`narrarium-settings-cache-v2:${keyOf}`, JSON.stringify({ schemaVersion: 2, accountScope: `${user.provider}:${user.providerAccountId}`, baseRevision: "1", base: settings }));
    window.sessionStorage.setItem(`narrarium-settings-credentials-v1:${keyOf}`, JSON.stringify({ defaultGitHubToken: books.find((book) => book.github)?.github?.token ?? "", extraGitHubTokens: [], azureOpenAIApiKey: "", integrationApiKeys: Object.fromEntries(settings.aiIntegrations.map((entry) => [entry.id, entry.apiKey])), deepSearchApiKeys: { braveApiKey: "", tavilyApiKey: "" }, bookTokens: {} }));
    window.localStorage.setItem("narrarium-account-continuity-v1", JSON.stringify({ version: 1, accounts: { google: { version: 1, provider: "google", providerAccountId: user.providerAccountId, normalizedEmail: user.email, displayName: user.name, picture: user.picture, createdAt: 1704067200000, lastSeen: now } } }));
    window.sessionStorage.setItem("narrarium-auth-session-v1", JSON.stringify({ version: 1, state: { accessToken: "e2e-google-token", accessTokenExpiry: now + 3_600_000, provider: user.provider, providerAccountId: user.providerAccountId } }));

    async function sha256(value: string): Promise<string> {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
      return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    }
    function openDatabase(): Promise<IDBDatabase> {
      return new Promise((resolveOpen, reject) => {
        const request = indexedDB.open("narrarium-local-repositories", 12);
        request.onupgradeneeded = () => {
          const db = request.result;
          const ensureIndex = (store: IDBObjectStore, name: string, keyPath: string | string[]) => { if (!store.indexNames.contains(name)) store.createIndex(name, keyPath, { unique: false }); };
          const open = (name: string, storeOptions: IDBObjectStoreParameters) => (db.objectStoreNames.contains(name) ? request.transaction!.objectStore(name) : db.createObjectStore(name, storeOptions));
          const repositories = open("repositories", { keyPath: "id" });
          ensureIndex(repositories, "bookId", "bookId");
          ensureIndex(repositories, "remote", ["owner", "repo", "branch"]);
          const filesStore = open("files", { keyPath: "key" });
          ensureIndex(filesStore, "repoId", "repoId");
          ensureIndex(filesStore, "repoStatus", ["repoId", "status"]);
          for (const name of ["commits", "logs", "recoveries"]) ensureIndex(open(name, { keyPath: "id" }), "repoId", "repoId");
          for (const name of ["migrationJournals", "maintenanceFences", "removalJournals", "consumedBackupReceipts", "maintenanceTombstones", "maintenanceCompletions"]) {
            if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: name === "migrationJournals" ? "id" : name === "consumedBackupReceipts" ? "receiptId" : "repoId" });
          }
        };
        request.onsuccess = () => resolveOpen(request.result);
        request.onerror = () => reject(request.error);
      });
    }
    target.__seedReady = (async () => {
      const db = await openDatabase();
      const rows: Array<{ book: typeof books[number]; branch: string; repositoryId: string; prepared: Array<Record<string, unknown>> }> = [];
      for (const book of books) {
        const branch = book.github ? book.github.branch : `local:${book.repo}`;
        const repositoryId = `${accountIdentity}::${branch}`;
        const prepared = await Promise.all(Object.entries(book.files).map(async ([path, content], index) => {
          const hash = await sha256(content);
          return { key: `${repositoryId}::${path}`, repoId: repositoryId, path, kind: "text", text: content, baseSha: `blob-${index}`, baseHash: hash, currentHash: hash, status: "clean", committed: false, size: new TextEncoder().encode(content).byteLength, updatedAt: "2026-11-20T00:00:00.000Z" };
        }));
        rows.push({ book, branch, repositoryId, prepared });
      }
      await new Promise<void>((done, reject) => {
        const names = [...db.objectStoreNames];
        const transaction = db.transaction(names, "readwrite");
        for (const name of names) transaction.objectStore(name).clear();
        for (const { book, branch, repositoryId, prepared } of rows) {
          transaction.objectStore("repositories").put({ id: repositoryId, localInstanceId: "e2e-local-instance", bookId: book.id, repositoryKind: "book", ...(book.github ? { remoteKind: "github", owner: book.github.owner, repo: book.github.repo, remoteHeadSha: "head-base" } : { remoteKind: "none", localRepositoryId: book.repo, owner: "", repo: "", remoteHeadSha: "local:e2e-seed" }), branch, defaultBranch: branch, clonedAt: "2026-11-20T00:00:00.000Z", updatedAt: "2026-11-20T00:00:00.000Z", cloneComplete: true, cloneStatus: "complete", expectedFileCount: prepared.length, nextCommitOrder: 0, accountScope: accountIdentity, operationFence: 0 });
          for (const file of prepared) transaction.objectStore("files").put(file);
        }
        transaction.oncomplete = () => done();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error ?? new Error("E2E IndexedDB seed aborted"));
      });
      db.close();
      // The GitHub App's connection of this device: its token is the one a book without a token of its own uses.
      if (githubApp) {
        const account = await new Promise<IDBDatabase>((resolveOpen, reject) => {
          const request = indexedDB.open("narrarium-local-account", 1);
          request.onupgradeneeded = () => {
            const accountDb = request.result;
            for (const name of ["meta", "core", "deviceConfiguration"]) if (!accountDb.objectStoreNames.contains(name)) accountDb.createObjectStore(name, { keyPath: "key" });
            if (!accountDb.objectStoreNames.contains("chats")) accountDb.createObjectStore("chats", { keyPath: "id" });
            if (!accountDb.objectStoreNames.contains("segments")) accountDb.createObjectStore("segments", { keyPath: "key" }).createIndex("sessionId", "sessionId", { unique: false });
            if (!accountDb.objectStoreNames.contains("recoveries")) accountDb.createObjectStore("recoveries", { keyPath: "id" }).createIndex("createdAtUtc", "createdAtUtc", { unique: false });
          };
          request.onsuccess = () => resolveOpen(request.result);
          request.onerror = () => reject(request.error);
        });
        await new Promise<void>((done, reject) => {
          const transaction = account.transaction("deviceConfiguration", "readwrite");
          transaction.objectStore("deviceConfiguration").put({ key: "current", value: { github: { backend: "github", method: "github-app", credentialKind: "app", identity: { provider: "github", providerAccountId: "e2e-github-user", displayName: githubApp.login, username: githubApp.login }, token: githubApp.token, accessTokenExpiry: now + 7 * 3_600_000, rememberMe: true, accountSyncEnabled: githubApp.accountSync === true, repositoryName: "narrarium.settings", replica: githubApp.accountSync === true ? { enabled: true, autoMode: "inherit", status: "idle" } : { enabled: false, status: "disabled" } } } });
          transaction.oncomplete = () => done();
          transaction.onerror = () => reject(transaction.error);
        });
        account.close();
      }
    })();
  }, { settings, books, accountIdentity: ACCOUNT_IDENTITY, workspaceId: WORKSPACE_ID, recordingOff: options.recordingOff ?? [], marker: options.marker ?? "narrarium-e2e-autopilot-seeded-v1", githubApp: options.githubApp ?? null });
  return { openAi };
}

/** The page is the app with the seed in place. */
export async function openApp(page: Page): Promise<void> {
  await page.goto(".", { waitUntil: "domcontentloaded" });
  await page.evaluate(() => (window as unknown as { __seedReady: Promise<void> }).__seedReady);
}

export interface AutopilotFacts {
  status: string;
  phase: string;
  lastError: unknown;
  /** The steps of the log, `task:status`, oldest first. */
  steps: string[];
  /** The steps that succeeded, as `task:chapter:scene`, with the reviewer after it for participant-specific steps. */
  done: string[];
  /** Whether the engine is stopped at an exact Planning acknowledgement rather than at an ordinary pause. */
  planningWaiting: boolean;
  /** What the state counted of the run: the calls, their tokens and what they cost. */
  stats: { aiCalls: number; inputTokens: number; outputTokens: number; cost: number; usageUnknownCalls?: number; costUnknownCalls?: number } | null;
  /** The money cap the state holds (`options.budgetLimit`, 0: none) and the limit that stopped the run, with the numbers the stop compared. */
  budgetLimit: number;
  limitReached: { kind: string; used: number; limit: number } | null;
  /** The review policy the state holds (`options.review`), and the rounds of review each chapter kept (by chapter number). */
  review: Record<string, unknown> | null;
  rounds: Record<number, Array<Record<string, unknown>>>;
}

/** What the book's local repository says of its autopilot: its state and the log of its steps. */
export const autopilotFacts = (page: Page, repo: string) => page.evaluate((repo) => new Promise<AutopilotFacts | null>((resolveFacts) => {
  const open = indexedDB.open("narrarium-local-repositories");
  open.onsuccess = () => {
    const db = open.result;
    const all = db.transaction("files", "readonly").objectStore("files").getAll();
    all.onsuccess = () => {
      const files = (all.result as Array<{ repoId: string; path: string; text: string }>).filter((entry) => (entry.repoId.endsWith(`::local:${repo}`) || entry.repoId.endsWith(`::${repo}`))).map((entry) => ({ ...entry, path: entry.path.replace(/^books\/book_001\//, "") }));
      db.close();
      try {
        const state = JSON.parse(files.find((entry) => entry.path === "autopilot/state.json")?.text ?? "null") as { status: string; phase: string; lastError?: unknown; stats?: { aiCalls: number; inputTokens: number; outputTokens: number; cost: number; usageUnknownCalls?: number; costUnknownCalls?: number }; options?: { budgetLimit?: number; review?: Record<string, unknown> }; limitReached?: { kind: string; used: number; limit: number }; planning?: { gates?: Record<string, { status?: string }> }; plan?: { chapters?: Array<{ number: number; rounds?: Array<Record<string, unknown>> }> } } | null;
        const log = JSON.parse(files.find((entry) => entry.path === "autopilot/activity.json")?.text ?? "{\"activities\":[]}") as { activities: Array<{ task: string; status: string; chapterNumber?: number; sceneNumber?: number; reader?: string }> };
        resolveFacts(state ? {
          status: state.status,
          phase: state.phase,
          lastError: state.lastError ?? null,
          steps: log.activities.map((entry) => `${entry.task}:${entry.status}`),
          done: log.activities.filter((entry) => entry.status === "succeeded").map((entry) => `${entry.task}:${entry.chapterNumber ?? ""}:${entry.sceneNumber ?? ""}${entry.reader ? `:${entry.reader}` : ""}`),
          planningWaiting: Object.values(state.planning?.gates ?? {}).some((gate) => gate.status === "waiting-author"),
          stats: state.stats ?? null,
          budgetLimit: state.options?.budgetLimit ?? 0,
          limitReached: state.limitReached ?? null,
          review: state.options?.review ?? null,
          rounds: Object.fromEntries((state.plan?.chapters ?? []).map((chapter) => [chapter.number, chapter.rounds ?? []])),
        } : null);
      } catch { resolveFacts(null); }
    };
    all.onerror = () => { db.close(); resolveFacts(null); };
  };
  open.onerror = () => resolveFacts(null);
}), repo).catch(() => null);

/** The files of a book's local repository under a folder, with their text. */
export const filesUnder = (page: Page, repo: string, prefix: string) => page.evaluate(({ repo, prefix }) => new Promise<Array<{ path: string; text: string }>>((resolveFiles) => {
  const open = indexedDB.open("narrarium-local-repositories");
  open.onsuccess = () => {
    const db = open.result;
    const all = db.transaction("files", "readonly").objectStore("files").getAll();
    all.onsuccess = () => {
      db.close();
      resolveFiles((all.result as Array<{ repoId: string; path: string; text: string; status?: string }>).map((entry) => ({ ...entry, path: entry.path.replace(/^books\/book_001\//, "") })).filter((entry) => (entry.repoId.endsWith(`::local:${repo}`) || entry.repoId.endsWith(`::${repo}`)) && entry.path.startsWith(prefix) && entry.status !== "deleted").map((entry) => ({ path: entry.path, text: entry.text })));
    };
  };
}), { repo, prefix });

/**
 * Waits for the autopilot of a book to reach one of `statuses`, and fails with what the state says (its status, its last error and its steps) when it
 * does not: a run that ends in error says why in the failure itself.
 */
type AuthorGateAction = "resume" | "planning" | "quality" | "pending" | null;
const authorGateActions = new WeakMap<Page, Promise<AuthorGateAction>>();

async function visible(locator: Locator): Promise<boolean> {
  return locator.isVisible().catch(() => false);
}

async function continueVisibleAuthorGateNow(page: Page, { quality = true, allowResume = true }: { quality?: boolean; allowResume?: boolean } = {}): Promise<AuthorGateAction> {
  const dialogs = page.getByRole("dialog");
  const dialog = dialogs.last();
  if (await visible(dialog)) {
    const approve = dialog.getByRole("button", { name: "Approve and start writing" });
    if (await visible(approve)) {
      if (!(await approve.isEnabled().catch(() => false))) return "pending";
      for (const label of ["Director minimum", "Readers minimum (average and individual policy)", "Wildcards minimum"]) {
        const input = dialog.getByLabel(label);
        if (await visible(input) && await input.isEnabled().catch(() => false)) await input.fill("1");
      }
      await approve.click();
      await approve.waitFor({ state: "hidden", timeout: 30_000 });
      return "planning";
    }
    const override = dialog.getByRole("button", { name: "Authorize an exception and continue" });
    if (await visible(override)) {
      if (!quality) return null;
      if (!(await override.isEnabled().catch(() => false))) return "pending";
      await override.click();
      await override.waitFor({ state: "hidden", timeout: 30_000 });
      return "quality";
    }
    return null;
  }
  const reviewPlanning = page.getByRole("button", { name: "Review Planning and continue", exact: true }).first();
  if (await visible(reviewPlanning)) {
    try {
      await reviewPlanning.click({ timeout: 5_000 });
    } catch (error) {
      if (!(await visible(dialogs.last()))) throw error;
    }
    try {
      await dialogs.last().waitFor({ state: "visible", timeout: 5_000 });
    } catch {
      return allowResume ? "resume" : null;
    }
    return continueVisibleAuthorGateNow(page, { quality, allowResume });
  }
  if (!allowResume) return null;
  const resume = page.getByRole("button", { name: "Resume", exact: true }).first();
  if (await visible(resume)) {
    await resume.click();
    return "resume";
  }
  return null;
}

async function continueVisibleAuthorGate(page: Page, options?: { quality?: boolean; allowResume?: boolean }): Promise<AuthorGateAction> {
  const previous = authorGateActions.get(page) ?? Promise.resolve(null);
  const action = previous.catch(() => null).then(() => continueVisibleAuthorGateNow(page, options));
  authorGateActions.set(page, action);
  try {
    return await action;
  } finally {
    if (authorGateActions.get(page) === action) authorGateActions.delete(page);
  }
}

export function reviewChoices(review: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!review) return review;
  const { quality: _quality, ...choices } = review;
  return choices;
}

export async function waitForAutopilot(page: Page, repo: string, statuses: string[], timeout = 60_000): Promise<AutopilotFacts> {
  const started = Date.now();
  let facts: AutopilotFacts | null = null;
  while (Date.now() - started < timeout) {
    facts = await autopilotFacts(page, repo);
    if (facts?.planningWaiting) {
      let action = await continueVisibleAuthorGate(page, { quality: false, allowResume: false });
      if (!action) {
        await page.waitForTimeout(250);
        action = await continueVisibleAuthorGate(page, { quality: false, allowResume: false });
      }
      if (action) {
        await page.waitForTimeout(200);
        continue;
      }
    }
    if (facts && statuses.includes(facts.status)) return facts;
    if ((statuses.includes("completed") || statuses.includes("running")) && (facts?.status === "paused" || facts?.status === "waiting-author")) await continueVisibleAuthorGate(page);
    if (facts?.status === "error" && !statuses.includes("error")) break;
    await page.waitForTimeout(200);
  }
  throw new Error(`The autopilot of ${repo} did not reach ${statuses.join(" or ")}: ${JSON.stringify(facts)}`);
}

/**
 * The settings of the account are in the app with the AI integration's endpoint (they come from the account's store, which the cloud copy fills):
 * a run started before would send its first request to the default endpoint of the provider.
 */
export async function waitForAiSettings(page: Page, providerUrl: string): Promise<void> {
  await expect.poll(() => page.evaluate(async () => {
    if (!(await indexedDB.databases()).some((entry) => entry.name === "narrarium-local-account")) return null;
    return new Promise<string | null>((resolveEndpoint) => {
      const open = indexedDB.open("narrarium-local-account");
      open.onsuccess = () => {
        const db = open.result;
        if (!db.objectStoreNames.contains("core")) { db.close(); resolveEndpoint(null); return; }
        const get = db.transaction("core", "readonly").objectStore("core").getAll();
        get.onsuccess = () => { db.close(); resolveEndpoint((get.result[0]?.settings?.aiIntegrations ?? [])[0]?.endpoint ?? null); };
        get.onerror = () => { db.close(); resolveEndpoint(null); };
      };
      open.onerror = () => resolveEndpoint(null);
    });
  }).catch(() => null), { timeout: 20_000, message: "The settings of the account never had the AI integration's endpoint" }).toBe(providerUrl);
}

/**
 * A book with a description and `chapters` empty entries of the Synopsis: what the pilot works on (the autopilot makes everything else). The specs that need a run that goes on
 * for a while (pause, resume, a budget, a routing, a live panel) use it where they once started the classic pipeline.
 */
export async function entriesFiles(idea: string, chapters = 1): Promise<Record<string, string>> {
  const engine = await engineModule("index.js");
  const { MemoryBookStore, seedBookFiles } = await engineModule("testing/index.js");
  const store = new MemoryBookStore(seedBookFiles({ chapters: 0 }));
  await engine.writeOutlineBrief(store, { idea, genre: "mystery", audience: "adults", wordsPerScene: 200, synopsis: "A glassmaker's daughter finds the lie." });
  await store.commit(Array.from({ length: chapters }, (_, index) => ({ path: engine.outlineChapterPath(index + 1), content: engine.serializeOutlineChapter({ number: index + 1, origin: "autopilot", frontmatter: { uid: `ch-e2e${String(index + 1).padStart(8, "0")}` } }), expectedHash: null })), "The book");
  return store.toObject();
}

/**
 * Starts the pilot of the book as an author does: the Autopilot page, the main button of its card, the plan dialog with «The whole book on its own» (and the Director's consent), and
 * **Start**. The classic Start of the configuration is gone (the pilot replaced the classic chapter pipeline), so every spec that needs a run goes through here.
 */
export async function startAutopilot(page: Page, bookId: string, options: { preset?: string; budget?: number } = {}): Promise<void> {
  await page.goto(`app/books/${bookId}/autopilot`, { waitUntil: "domcontentloaded" });
  await page.locator("[data-next-action] [data-pilot-action]").first().click();
  const dialog = page.getByRole("dialog", { name: "Plan and start the pilot" });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await dialog.locator(`[data-pilot-preset='${options.preset ?? "auto-book"}'] input`).check();
  if (options.budget !== undefined) await dialog.locator("[data-pilot-budget]").fill(String(options.budget));
  const consent = dialog.locator("[data-pilot-consent]");
  if (await consent.count() && !(await consent.isChecked())) await consent.check();
  await expect(dialog.locator("[data-pilot-start]")).toBeEnabled();
  await dialog.locator("[data-pilot-start]").click();
  await expect(dialog).toBeHidden({ timeout: 60_000 });
}
