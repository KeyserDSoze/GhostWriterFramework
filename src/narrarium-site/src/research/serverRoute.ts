import { readResearchArchiveEntry, researchProvider, type ResearchArchive, type ResearchProviderStatus, type ResearchProviderUsage, type ServerResearchAnswer, type ServerResearchRequest } from "narrarium-engine";
import { verifiedServer } from "@/autopilot/serverIdentity";
import { useAutopilotStore } from "@/autopilot/store";
import type { BookEntry, PersonalServerSettings } from "@/types/settings";

/**
 * The route of a deep research of the web app (B43, D17): through the personal server when the book is there — the server has the book, the paired
 * connection is online and proved its identity — so that Brave (with the owner's key, which never comes to the browser) and the pages of the results
 * are read there, through its guarded network; otherwise this browser's own route (the keyless providers and Tavily, no page). An AI-only or an
 * internal research never goes to the server: it needs no network, and the book's sources are freshest here. One engine either way: the server runs
 * the same research and saves its report in the book there; the same file is kept here too, so that the archive of this device has it at once.
 */

export interface ResearchServerRoute {
  connection: PersonalServerSettings;
  /** The book's id on the server (the same as here). */
  bookId: string;
}

/** The server route of a book, when there is one now: the connection online and the book on the server, ready. `null`: the browser's route. */
export function researchServerRouteOf(book: Pick<BookEntry, "id">): ResearchServerRoute | null {
  const server = useAutopilotStore.getState().server;
  if (server.status !== "online" || !server.connection) return null;
  return server.books.some((entry) => entry.bookId === book.id && entry.ready) ? { connection: server.connection, bookId: book.id } : null;
}

const STATUSES: ReadonlySet<string> = new Set(["ok", "empty", "rate-limited", "timeout", "network-error", "auth", "http-error", "malformed", "not-configured", "not-allowed", "unavailable"]);

/** What the server says of its providers, as the engine's records say it (the intent of each from the engine's own list of providers). */
export function providerUsageOf(answer: Pick<ServerResearchAnswer, "providers">): ResearchProviderUsage[] {
  return answer.providers.flatMap((entry) => {
    const provider = researchProvider(entry.provider as Parameters<typeof researchProvider>[0]);
    if (!provider) return [];
    const status = (STATUSES.has(entry.status) ? entry.status : "http-error") as ResearchProviderStatus;
    return [{ provider: provider.id, intent: provider.intent, status, ok: status === "ok", resultCount: entry.results, ...(entry.error ? { error: entry.error } : {}) }];
  });
}

/**
 * One research on the server: what it answered, and its report kept in this device's archive under the same name (created only where nothing is: a
 * report that is already here, synced meanwhile, is left as it is). A server that cannot be reached is an error of the route, never «no results».
 */
export async function researchOnServer(route: ResearchServerRoute, request: ServerResearchRequest, options: { archive?: ResearchArchive; signal?: AbortSignal } = {}): Promise<ServerResearchAnswer> {
  const { client } = await verifiedServer({ connection: route.connection, ...(options.signal ? { signal: options.signal } : {}) });
  const answer = await client.research(route.bookId, request, options.signal);
  if (options.archive && answer.path && answer.markdown && readResearchArchiveEntry(answer.path, answer.markdown)) {
    const kept = await options.archive.list().then((paths) => paths.includes(answer.path!), () => false);
    if (!kept) await options.archive.create(answer.path, answer.markdown, `Add research: ${answer.title ?? request.query}`).catch(() => undefined);
  }
  return answer;
}
