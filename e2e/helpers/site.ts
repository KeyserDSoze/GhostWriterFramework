import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";

// A static site as GitHub Pages serves one (a build of the app, `cache-control: max-age=600`, gzip, the 404 page for what is not a file) whose build can be switched while a browser
// is using it: the deployment of a new version, seen from a phone that already has the old one. A path can be made to fail, to see what the install of the new files does.

const TYPES: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".txt": "text/plain" };

export interface StubSite {
  /** The address of the site, with no path. */
  url: string;
  /** Serve this build from now on. */
  serve(root: string): void;
  /** Answer `status` (or drop the connection, `0`) for the requests of this path until `clear`. */
  fail(pathname: string, status: number): void;
  clear(): void;
  /** Answer every request after `ms` (a slow connection), until `clear`. */
  slow(ms: number): void;
  /**
   * Serve the worker of `version` (`/sw.js?v=<version>` and the manifest it imports) from `root` whatever build the site serves now. A real site serves its newest `sw.js` for every query, and a worker registered with an
   * old address then migrates to the newest release by itself (#133): the page that is being healed can be taken over by that migration before its own healing runs. A spec that is about the
   * healing pins the old address to the old build, so that the browser finds nothing new to install there and only the healing runs.
   */
  pinWorker(version: string, root: string): void;
  /** `METHOD /path`, in order. */
  requests: string[];
  close(): Promise<void>;
}

export async function startSite(initial: string): Promise<StubSite> {
  let root = initial;
  const faults = new Map<string, number>();
  const pinned = new Map<string, string>();
  const requests: string[] = [];
  let delay = 0;
  const server: Server = createServer((request, response) => {
    if (delay > 0) { setTimeout(() => respond(request, response), delay); return; }
    respond(request, response);
  });
  function respond(request: IncomingMessage, response: ServerResponse): void {
    const pathname = decodeURIComponent(new URL(request.url ?? "/", "http://x").pathname);
    requests.push(`${request.method} ${pathname}`);
    const fault = faults.get(pathname);
    if (fault === 0) { request.socket.destroy(); return; }
    if (fault !== undefined) { response.writeHead(fault, { "content-type": "text/plain" }); response.end(`fault ${fault}`); return; }
    const pin = /\/(sw|precache-manifest)\.js$/.test(pathname) ? pinned.get(new URL(request.url ?? "/", "http://x").searchParams.get("v") ?? "") : undefined;
    const base = pin ?? root;
    let file = join(base, pathname);
    let status = 200;
    if (!file.startsWith(base) || !existsSync(file) || statSync(file).isDirectory()) {
      const index = join(base, pathname, "index.html");
      if (existsSync(index) && pathname.endsWith("/")) file = index;
      else { file = join(base, "404.html"); status = 404; }
    }
    const body = readFileSync(file);
    const gzip = /\.(js|css|html|json|svg|webmanifest)$/.test(file) && String(request.headers["accept-encoding"] ?? "").includes("gzip");
    response.writeHead(status, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", ...(gzip ? { "content-encoding": "gzip" } : {}), "cache-control": "max-age=600" });
    response.end(gzip ? gzipSync(body) : body);
  }
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    serve: (next) => { root = next; },
    fail: (pathname, status) => { faults.set(pathname, status); },
    clear: () => { faults.clear(); pinned.clear(); delay = 0; },
    slow: (ms) => { delay = ms; },
    pinWorker: (version, pinnedRoot) => { pinned.set(version, pinnedRoot); },
    requests,
    close: () => new Promise<void>((closed) => { server.closeAllConnections(); server.close(() => closed()); }),
  };
}

/** The version a build says it is. */
export const versionOf = (root: string): string => (JSON.parse(readFileSync(join(root, "version.json"), "utf8")) as { version: string }).version;

/** The files the install of a build waits for (the pages of the app and the entry with what it imports), as its precache manifest lists them. */
export function criticalFilesOf(root: string): string[] {
  const source = readFileSync(join(root, "precache-manifest.js"), "utf8");
  return JSON.parse(/__NARRARIUM_CRITICAL__=(\[[^;]*\])/.exec(source)?.[1] ?? "[]") as string[];
}

function filesBelow(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesBelow(join(directory, entry.name)) : [join(directory, entry.name)]));
}

/**
 * The next release of a build: a copy of it whose version is `to`. The app says its version in its entry (the one the build defines), the site in `version.json`, the service worker's manifest in
 * `precache-manifest.js`: those are changed, and nothing else, so the copy is the same app one version later, which is what the author's phone meets after a deployment.
 * With `renameAssets` every file of `assets/` also gets a new name (the hash of a build changes with its content), so that the files of the build it was made from are not there any more:
 * what a deployment does to a phone that still runs the old pages.
 */
export function nextRelease(source: string, to: string, options: { renameAssets?: boolean } = {}): string {
  const from = versionOf(source);
  const target = mkdtempSync(join(tmpdir(), "narrarium-next-"));
  cpSync(source, target, { recursive: true });
  const literal = new RegExp(`(["'\`])${from.replace(/\./g, "\\.")}\\1`, "g");
  for (const file of filesBelow(target)) {
    if (!/\.(js|json|html)$/.test(file) || isServiceWorker(file)) continue;
    const text = readFileSync(file, "utf8");
    if (text.includes(from) && (file.endsWith("version.json") || file.endsWith("precache-manifest.js") || /assets\/index-[^/]+\.js$/.test(file))) writeFileSync(file, text.replace(literal, (_match, quote: string) => `${quote}${to}${quote}`));
  }
  if (versionOf(target) !== to) throw new Error(`The copy of the build says ${versionOf(target)}, not ${to}.`);
  if (options.renameAssets) renameAssetFiles(target);
  return target;
}

/** The service worker of the build (`sw.js` at its root), which keeps its name and what it says. A chunk whose hash happens to end in `sw` (`circle-check-BCX1KVsw.js`) is a chunk. */
const isServiceWorker = (file: string): boolean => basename(file) === "sw.js";

/** Gives every file of `assets/` a new name, and every place that names it (the pages, the entry, the chunks, the style sheets, the manifests) the new one. */
function renameAssetFiles(root: string): void {
  const names = new Map<string, string>();
  const assets = join(root, "assets");
  for (const entry of readdirSync(assets)) {
    const dot = entry.lastIndexOf(".");
    names.set(entry, `${entry.slice(0, dot)}x${entry.slice(dot)}`);
  }
  const token = /[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.(?:js|css|woff2?|png|svg|jpg|webp|json|ico|map|ttf|txt)/g;
  for (const file of filesBelow(root)) {
    if (!/\.(js|css|html|json|webmanifest)$/.test(file) || isServiceWorker(file)) continue;
    const text = readFileSync(file, "utf8");
    const next = text.replace(token, (match) => names.get(match) ?? match);
    if (next !== text) writeFileSync(file, next);
  }
  for (const [from, to] of names) renameSync(join(assets, from), join(assets, to));
}

export const distOfE2e = (): string => resolve(__dirname, "../../src/narrarium-site/dist-e2e");
