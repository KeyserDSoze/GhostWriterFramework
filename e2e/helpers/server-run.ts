import { engineModule } from "./autopilot";
import type { TestPersonalServer } from "./personal-server";

// A run of the autopilot on a real personal server (in the process of the spec), as the owner has one: a book the server hosts, an AI that takes its time, and the calls
// that start it. What a spec reads is what the page shows of it.

/** The fake AI of the engine (the one the server's own tests use), slowed: each call takes `delayMs`, and a call that the run abandons ends. */
export async function slowAi(delayMs: number, chapters = 1) {
  const { createFakeAutopilotAi } = await engineModule("testing/index.js");
  const inner = createFakeAutopilotAi({ chapters, scenes: 1, reviewVerdict: () => "approve" });
  return {
    calls: inner.calls as unknown[],
    async complete(request: { signal?: AbortSignal; [key: string]: unknown }) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, delayMs);
        request.signal?.addEventListener("abort", () => { clearTimeout(timer); reject(request.signal?.reason); }, { once: true });
      });
      return inner.complete(request);
    },
  };
}

/** The options that keep a run to the director's plan and the prose: no readers, no specialists, no stop after the plan. */
const FAST = { readers: false, readersOnPlan: false, specialists: false, pauseAfterPlan: false, review: { quality: { version: 1, chapter: { directorMinimum: 1 }, book: { directorMinimum: 1 } } } };

/** Register a book of `chapters` chapter entries on the server and start its autopilot there; resolves once it was started. */
export async function startRunOnServer(server: TestPersonalServer, bookId: string, title: string, chapters = 1): Promise<void> {
  const engine = await engineModule("index.js");
  const testing = await engineModule("testing/index.js");
  const client = new engine.NarrariumServerClient({ baseUrl: server.url, token: server.pairing.token });
  await client.registerBook(bookId, { title, storage: { kind: "local" } });
  const files = Object.entries({ ...testing.seedBookFiles(), ...testing.outlineEntryFiles(chapters) }).map(([path, content]) => ({ path, content }));
  await client.commitFiles(bookId, files, "seed");
  await client.startAutopilot(bookId, { brief: { idea: "A harbor of glass", targetChapters: chapters, scenesPerChapter: 1, wordsPerScene: 300 }, options: FAST });
  const started = Date.now();
  while (Date.now() - started < 180_000) {
    const snapshot = await client.autopilot(bookId);
    const allGates = Object.values(snapshot.state?.planning?.gates ?? {}) as Array<{ kind: "synopsis-consolidated" | "plan-approved"; status: string; revision: number; contentDigest: string }>;
    const gates = allGates
      .filter((gate) => gate.status === "waiting-author");
    if (gates.length) {
      if (snapshot.running) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        continue;
      }
      for (const gate of gates) {
        await client.acknowledgeAutopilotPlanningGate(bookId, { gate: gate.kind, revision: gate.revision, contentDigest: gate.contentDigest });
      }
      await client.startAutopilot(bookId);
      return;
    }
    if (snapshot.running && allGates.length === 2 && allGates.every((gate) => gate.status === "acknowledged")) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`The planning gates for ${bookId} were not created`);
}

/** What the server says of the run of a book now: `running`, `completed`… (`unknown` before it knows the book). */
export async function runStatus(server: TestPersonalServer, bookId: string): Promise<string> {
  const response = await fetch(`${server.url}/api/v1/books/${encodeURIComponent(bookId)}/autopilot`, { headers: { authorization: `Bearer ${server.pairing.token}` } });
  const answer = await response.json() as { state?: { status?: string } };
  return answer.state?.status ?? "unknown";
}

/**
 * Pause the run of a book at once and wait until it is not running: the in-process server must not be closed while it broadcasts (it would write to the streams it just ended),
 * and the next spec must not hear a run it did not start.
 */
export async function stopRunOnServer(server: TestPersonalServer, bookId: string): Promise<void> {
  const engine = await engineModule("index.js");
  const client = new engine.NarrariumServerClient({ baseUrl: server.url, token: server.pairing.token });
  await client.pauseAutopilot(bookId, "now").catch(() => undefined);
  for (let waited = 0; waited < 10_000 && (await runStatus(server, bookId).catch(() => "unknown")) === "running"; waited += 200) await new Promise((resolve) => setTimeout(resolve, 200));
  // The last events of the run are told to whoever listens before the streams end.
  await new Promise((resolve) => setTimeout(resolve, 300));
}

/** The paths the server holds for a book under a folder (what its sync lists), sorted. */
export async function serverPaths(server: TestPersonalServer, bookId: string, prefix: string): Promise<string[]> {
  const response = await fetch(`${server.url}/api/v1/books/${encodeURIComponent(bookId)}/manifest`, { headers: { authorization: `Bearer ${server.pairing.token}` } });
  const answer = await response.json() as { files?: Array<{ path: string }> };
  return (answer.files ?? []).map((file) => file.path).filter((path) => path.startsWith(prefix)).sort();
}
