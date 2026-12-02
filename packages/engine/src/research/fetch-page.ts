import { isAbortError, linkedSignal } from "../util/abort.js";
import type { ResearchNetwork } from "./types.js";
import { researchUrlProblem, upgradeToHttps } from "./url-guard.js";

/** The most bytes of a page a research reads (the rest is left: a page is a source, not a download). */
export const RESEARCH_PAGE_MAX_BYTES = 2_000_000;
/** The most redirects a page may take, each one checked like the first address. */
export const RESEARCH_PAGE_MAX_REDIRECTS = 3;
export const RESEARCH_PAGE_TIMEOUT_MS = 15_000;
/** The most characters of a page's text a research keeps for its synthesis. */
export const RESEARCH_PAGE_MAX_CHARS = 12_000;

/**
 * What reading a page gave: its text (`full`), or why there is none — the host does not read pages (`skipped`: a browser), its address or a
 * redirect is not a public site (`refused`, `redirect-refused`), it took too long, its server answered an error, it is not a page of text.
 */
export interface ResearchPageResult {
  url: string;
  finalUrl?: string;
  status: "full" | "skipped" | "refused" | "redirect-refused" | "timeout" | "http-error" | "unsupported-type" | "empty" | "network-error";
  text?: string;
  /** The page was longer than the limit: `text` is its beginning. */
  truncated?: boolean;
  httpStatus?: number;
  reason?: string;
}

export interface ResearchPageOptions {
  network: ResearchNetwork;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  maxChars?: number;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };

/** The text of an HTML page, without a DOM (the engine runs in a browser and in Node): no scripts, no styles, no tags, entities decoded, spaces collapsed. */
export function htmlToText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|svg|head)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
      if (entity[0] === "#") {
        const code = entity[1] === "x" || entity[1] === "X" ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : " ";
      }
      return ENTITIES[entity.toLowerCase()] ?? match;
    })
    .replace(/[ \t\f\v\r]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/** The body of a response up to `maxBytes`: what is beyond is never read (the stream is cancelled). */
async function boundedText(response: Response, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
  if (!response.body) {
    const text = await response.text();
    return text.length > maxBytes ? { text: text.slice(0, maxBytes), truncated: true } : { text, truncated: false };
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const room = maxBytes - bytes;
    if (value.byteLength > room) {
      text += decoder.decode(value.subarray(0, Math.max(0, room)), { stream: true });
      truncated = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    bytes += value.byteLength;
    text += decoder.decode(value, { stream: true });
  }
  return { text: text + decoder.decode(), truncated };
}

/**
 * Reads a result's page for a research, through the host's network and never around it: the address is checked first (`researchUrlProblem`; an
 * http address is read as https), the network is asked never to follow a redirect (`redirect: "manual"`), and every hop is checked like the first
 * address before it is asked — a redirect to an internal address is refused, never followed. Its own time limit, a size limit, text and HTML only.
 * A host that does not read pages (a browser) is never asked: the result keeps its snippet, and the report says so.
 */
export async function fetchResearchPage(url: string, options: ResearchPageOptions): Promise<ResearchPageResult> {
  if (!options.network.pageFetch) return { url, status: "skipped", reason: "pages are not read from a browser (most sites refuse it: CORS); the snippet of the result is used" };
  const maxRedirects = options.maxRedirects ?? RESEARCH_PAGE_MAX_REDIRECTS;
  const maxBytes = options.maxBytes ?? RESEARCH_PAGE_MAX_BYTES;
  const maxChars = options.maxChars ?? RESEARCH_PAGE_MAX_CHARS;
  let current = upgradeToHttps(url);
  const first = researchUrlProblem(current);
  if (first) return { url, status: "refused", reason: first };
  const limit = linkedSignal(options.signal, options.timeoutMs ?? RESEARCH_PAGE_TIMEOUT_MS);
  try {
    for (let hop = 0; ; hop += 1) {
      let response: Response;
      try {
        response = await options.network.fetch(current, { method: "GET", redirect: "manual", signal: limit.signal, headers: { Accept: "text/html, text/plain;q=0.9, application/xhtml+xml;q=0.8" } });
      } catch (error) {
        if (limit.timedOut()) return { url, finalUrl: current, status: "timeout", reason: "the page took too long" };
        if (isAbortError(error) || options.signal?.aborted) throw error;
        return { url, finalUrl: current, status: "network-error", reason: error instanceof Error ? error.message : String(error) };
      }
      if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400 && response.status !== 304)) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => undefined);
        if (!location || response.type === "opaqueredirect") return { url, finalUrl: current, status: "redirect-refused", reason: "the page redirects to an address that cannot be checked" };
        if (hop >= maxRedirects) return { url, finalUrl: current, status: "redirect-refused", reason: `more than ${maxRedirects} redirects` };
        let next: string;
        try {
          next = upgradeToHttps(new URL(location, current).href);
        } catch {
          return { url, finalUrl: current, status: "redirect-refused", reason: "the redirect is not an address" };
        }
        const problem = researchUrlProblem(next);
        if (problem) return { url, finalUrl: current, status: "redirect-refused", reason: `the page redirects to ${next}: ${problem}` };
        current = next;
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return { url, finalUrl: current, status: "http-error", httpStatus: response.status, reason: `the site answered ${response.status}` };
      }
      const type = (response.headers.get("content-type") ?? "").toLowerCase();
      const html = /text\/html|application\/xhtml\+xml/.test(type);
      if (!html && !type.startsWith("text/plain")) {
        await response.body?.cancel().catch(() => undefined);
        return { url, finalUrl: current, status: "unsupported-type", reason: `it is not a page of text (${type || "no content type"})` };
      }
      let read: { text: string; truncated: boolean };
      try {
        read = await boundedText(response, maxBytes);
      } catch (error) {
        if (limit.timedOut()) return { url, finalUrl: current, status: "timeout", reason: "the page took too long" };
        throw error;
      }
      const plain = html ? htmlToText(read.text) : read.text.replace(/\s+/g, " ").trim();
      if (!plain) return { url, finalUrl: current, status: "empty", reason: "the page has no text" };
      const cut = plain.length > maxChars;
      return { url, finalUrl: current, status: "full", text: cut ? plain.slice(0, maxChars) : plain, ...(read.truncated || cut ? { truncated: true } : {}) };
    }
  } finally {
    limit.dispose();
  }
}
