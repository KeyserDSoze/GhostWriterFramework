import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";

// What a research may read and link (A61, B47, B48): only public web addresses. A result of a provider, a redirect or a report written by
// anyone can carry an address; none of them may make the app read a local service, the cloud's metadata or a private network, and no
// link of a report may run a script.

const PUBLIC = ["https://en.wikipedia.org/wiki/Roman_aqueduct", "https://example.org/a?b=c#d", "http://example.org/x", "https://www.wikidata.org/wiki/Q13218676"];
const INTERNAL = [
  "http://localhost:5173/",
  "https://localhost./",
  "https://app.localhost/",
  "http://127.0.0.1/",
  "http://2130706433/",
  "http://0x7f000001/",
  "http://0177.0.0.1/",
  "http://[::1]/",
  "http://[::ffff:127.0.0.1]/",
  "http://10.0.0.1/",
  "http://172.16.0.1/",
  "http://192.168.1.1/",
  "http://169.254.169.254/latest/meta-data/",
  "http://[fd00:ec2::254]/",
  "http://metadata.google.internal/computeMetadata/v1/",
  "http://printer.local/",
  "http://router/",
  "https://nas.home.arpa/",
  "https://8.8.8.8/",
  "https://user:pass@example.org/",
  "https://example.org:8443/",
  "javascript:alert(1)",
  "data:text/html,<script>alert(1)</script>",
  "file:///etc/passwd",
  "ftp://example.org/",
  "not a url",
];

test("only public web addresses can be read by a research: no local, private, metadata or non-web address (B48)", () => {
  for (const url of PUBLIC) assert.equal(engine.researchUrlProblem(url), null, url);
  for (const url of INTERNAL) assert.ok(engine.researchUrlProblem(url), `${url} must be refused`);
});

test("a link to a source is rendered only for an http or https address (F-R1, A61)", () => {
  for (const url of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "java\nscript:alert(1)", "data:text/html,x", "vbscript:msgbox(1)", "/app/books/x", "//evil.example/x", "", null, undefined, 42]) {
    assert.equal(engine.safeExternalHref(url), undefined, String(url));
  }
  assert.equal(engine.safeExternalHref("https://en.wikipedia.org/wiki/Rome"), "https://en.wikipedia.org/wiki/Rome");
  assert.equal(engine.safeExternalHref("http://example.org/x"), "http://example.org/x");
  assert.equal(engine.safeExternalHref("https://user:secret@example.org/"), undefined, "an address with credentials is not a source link");
});

/** A network of the personal server, faked at the boundary: answers by address, records every request. */
function serverNetwork(routes) {
  const requests = [];
  return {
    requests,
    network: {
      environment: "server",
      pageFetch: true,
      async fetch(url, init = {}) {
        requests.push({ url: String(url), init });
        const route = routes[String(url)];
        if (!route) throw new TypeError(`unexpected request to ${url}`);
        return route(init);
      },
    },
  };
}

const html = (text) => new Response(`<html><head><title>T</title><style>p{}</style><script>evil()</script></head><body><p>${text}</p></body></html>`, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
const redirect = (location, status = 302) => new Response(null, { status, headers: { location } });

test("a page is read only after its address is checked, and so is every redirect hop: a redirect to an internal address is refused before it is followed", async () => {
  const { network, requests } = serverNetwork({
    "https://news.example.org/story": () => redirect("http://169.254.169.254/latest/meta-data/"),
    "https://short.example.org/a": () => redirect("/b", 301),
    "https://short.example.org/b": () => redirect("https://final.example.org/page"),
    "https://final.example.org/page": () => html("The aqueduct carried water."),
  });
  const refused = await engine.fetchResearchPage("https://news.example.org/story", { network });
  assert.equal(refused.status, "redirect-refused");
  assert.match(refused.reason, /169\.254\.169\.254|internal|private|address/i);
  assert.deepEqual(requests.map((entry) => entry.url), ["https://news.example.org/story"], "the metadata address is never asked");
  assert.equal(requests[0].init.redirect, "manual", "the network never follows a redirect by itself");

  const followed = await engine.fetchResearchPage("https://short.example.org/a", { network });
  assert.equal(followed.status, "full");
  assert.equal(followed.finalUrl, "https://final.example.org/page");
  assert.match(followed.text, /The aqueduct carried water\./);
  assert.doesNotMatch(followed.text, /evil|p\{\}/, "scripts and styles are not text");
});

test("a page fetch refuses what is not a public web page: internal address, too many redirects, other content types; it upgrades http to https", async () => {
  const loop = {};
  for (let index = 0; index < 8; index += 1) loop[`https://loop.example.org/${index}`] = () => redirect(`https://loop.example.org/${index + 1}`);
  const { network, requests } = serverNetwork({
    ...loop,
    "https://files.example.org/archive.zip": () => new Response("PK", { status: 200, headers: { "content-type": "application/zip" } }),
    "https://plain.example.org/x": () => html("Upgraded."),
    "https://gone.example.org/x": () => new Response("no", { status: 404, headers: { "content-type": "text/plain" } }),
  });
  const internal = await engine.fetchResearchPage("http://localhost:11434/api/tags", { network });
  assert.equal(internal.status, "refused");
  assert.equal(requests.length, 0, "an internal address is never asked");
  assert.equal((await engine.fetchResearchPage("https://loop.example.org/0", { network, maxRedirects: 3 })).status, "redirect-refused");
  assert.equal(requests.length, 4, "the first request and three hops, no more");
  assert.equal((await engine.fetchResearchPage("https://files.example.org/archive.zip", { network })).status, "unsupported-type");
  const upgraded = await engine.fetchResearchPage("http://plain.example.org/x", { network });
  assert.equal(upgraded.status, "full");
  assert.equal(requests.at(-1).url, "https://plain.example.org/x", "an http address is read as https");
  const gone = await engine.fetchResearchPage("https://gone.example.org/x", { network });
  assert.equal(gone.status, "http-error");
  assert.equal(gone.httpStatus, 404);
});

test("a page fetch has its own time and size limits", async () => {
  const { network } = serverNetwork({
    "https://slow.example.org/": (init) => new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true })),
    "https://big.example.org/": () => new Response("<p>" + "word ".repeat(50_000) + "</p>", { status: 200, headers: { "content-type": "text/html" } }),
  });
  const started = Date.now();
  const slow = await engine.fetchResearchPage("https://slow.example.org/", { network, timeoutMs: 40 });
  assert.equal(slow.status, "timeout");
  assert.ok(Date.now() - started < 2_000);
  const big = await engine.fetchResearchPage("https://big.example.org/", { network, maxBytes: 10_000 });
  assert.equal(big.status, "full");
  assert.equal(big.truncated, true);
  assert.ok(big.text.length <= 10_000);
});

test("a host that cannot read pages (a browser: no CORS) never asks: the source stays a snippet, and says why", async () => {
  let asked = 0;
  const network = { environment: "browser", pageFetch: false, fetch: async () => { asked += 1; throw new TypeError("Failed to fetch"); } };
  const page = await engine.fetchResearchPage("https://en.wikipedia.org/wiki/Rome", { network });
  assert.equal(page.status, "skipped");
  assert.match(page.reason, /browser/i);
  assert.equal(asked, 0);
});
