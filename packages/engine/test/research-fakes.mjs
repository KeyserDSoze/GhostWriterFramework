// Shared fakes of the research tests: a network faked at the boundary (by host, every request recorded) and a scripted AI port (by label),
// as the hosts give them to the engine. Nothing here is the unit under test.

export const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
export const text = (value, status = 200, type = "text/plain") => new Response(value, { status, headers: { "content-type": type } });

/** A network at the boundary: `handlers[host](init, url)`; an unknown host fails as a browser does when it cannot connect. */
export function fakeNetwork(handlers = {}, { environment = "server", pageFetch = environment === "server", unavailable = {} } = {}) {
  const requests = [];
  const network = {
    environment,
    pageFetch,
    unavailable,
    async fetch(url, init = {}) {
      const parsed = new URL(String(url));
      requests.push({ url: String(url), host: parsed.hostname, init });
      const handler = handlers[`${parsed.hostname}${parsed.pathname}`] ?? handlers[parsed.hostname];
      if (!handler) throw new TypeError(`Failed to fetch ${url}`);
      return handler(init, parsed);
    },
  };
  return { network, requests, hosts: () => [...new Set(requests.map((request) => request.host))] };
}

/** A network that must never be used: any request is a failure of the test. */
export function forbiddenNetwork() {
  const requests = [];
  return {
    requests,
    network: {
      environment: "server",
      pageFetch: true,
      async fetch(url) {
        requests.push(String(url));
        throw new Error(`no network may be used, yet ${url} was asked`);
      },
    },
  };
}

/** Wikipedia's two endpoints for one article. */
export function wikipedia(key = "Roman_aqueduct", extract = "The Romans built aqueducts to bring water into cities.") {
  return (_init, url) => url.pathname.includes("/search/page")
    ? json({ pages: [{ key, title: key.replace(/_/g, " "), excerpt: key.replace(/_/g, " ") }] })
    : json({ title: key.replace(/_/g, " "), extract, content_urls: { desktop: { page: `https://en.wikipedia.org/wiki/${key}` } } });
}

/**
 * An AI port that answers by the label of the request (`plan`, `synthesize`, `ai-only`, `internal`): `replies[kind](request)` returns
 * `{ json }`, `{ text }`, an Error to throw, or `{ ..., model }` to say which model answered. Every request is recorded.
 */
export function scriptedAi(replies = {}) {
  const calls = [];
  return {
    calls,
    async complete(request) {
      calls.push(request);
      const kind = /^deep-research:([a-z-]+)/.exec(request.label)?.[1] ?? "other";
      const reply = replies[kind]?.(request) ?? defaultReply(kind, request);
      if (reply instanceof Error) throw reply;
      const base = { usage: { inputTokens: 100, outputTokens: 40, cachedInputTokens: 0 }, model: reply.model ?? "model-a", provider: "fake", cost: 0.01, costKnown: true, currency: "EUR" };
      return request.json ? { ...base, json: reply.json, text: JSON.stringify(reply.json) } : { ...base, text: reply.text };
    },
  };
}

function defaultReply(kind, request) {
  if (kind === "plan") return { json: { queries: ["Roman aqueduct"] } };
  if (kind === "synthesize") return { text: "# Roman aqueducts\n\nThe Romans brought water into cities [1].\n\n## Sources\n\n- https://en.wikipedia.org/wiki/Roman_aqueduct\n\n## Limits\n\nOne encyclopedia only.\n" };
  if (kind === "ai-only") return { json: { title: "Meals in Judea", answer: "The main meal was probably in the evening.", claims: [{ text: "The main meal was in the evening.", kind: "hypothesis" }], uncertainties: ["Practice varied by class."], to_verify: ["Rabbinic sources on meal times."] } };
  if (kind === "internal") return { text: "# What the book says\n\nMira is a glassmaker [characters/mira.md].\n" };
  return { text: request.json ? "{}" : "" };
}
