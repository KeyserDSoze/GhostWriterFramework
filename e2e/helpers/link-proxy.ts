import { createServer, connect, type Server, type Socket } from "node:net";

/**
 * A TCP proxy between a page and a server that a spec can cut the way a network does when a phone sleeps: `cut()` stops every open connection from carrying
 * anything, in both directions, WITHOUT closing it (nobody is told: the page's stream just goes quiet), and `down()` makes new connections fail at once, as when the
 * network is away; `up()` lets new connections through again. A connection made after `cut()` (and while the link is up) is not cut.
 */
export interface LinkProxy {
  /** The address a page uses instead of the server's. */
  url: string;
  cut(): void;
  down(): void;
  up(): void;
  /**
   * The next request whose first line matches (`GET /api/v1/books/…`) goes out and nothing comes back, and its connection is cut: a request that the network drops while it is in flight.
   * Only that request: the rest of the page's connections go on until `cut()`.
   */
  swallowNext(requestLine: RegExp): void;
  /** How many requests `swallowNext` swallowed. */
  readonly swallowed: number;
  /** How many connections were made through it (a page that connects again shows here). */
  readonly connections: number;
  close(): Promise<void>;
}

export async function startLinkProxy(target: string): Promise<LinkProxy> {
  const to = new URL(target);
  const open = new Set<{ client: Socket; upstream: Socket; cut: boolean }>();
  let hostLine = /^$/;
  let refusing = false;
  let made = 0;
  let swallowing: RegExp | null = null;
  let swallowed = 0;
  const server: Server = createServer((client) => {
    if (refusing) {
      client.destroy();
      return;
    }
    made += 1;
    const upstream = connect({ host: to.hostname, port: Number(to.port) });
    const pair = { client, upstream, cut: false };
    open.add(pair);
    // The server answers only a request that names its own address: the page's request names the proxy's, and is made to name the server's.
    client.on("data", (chunk: Buffer) => {
      if (pair.cut) return;
      if (swallowing?.test(chunk.toString("latin1").split("\r\n")[0])) {
        swallowing = null;
        swallowed += 1;
        pair.cut = true;
        return;
      }
      upstream.write(Buffer.from(chunk.toString("latin1").replace(hostLine, `Host: ${to.host}\r\n`), "latin1"));
    });
    upstream.on("data", (chunk) => { if (!pair.cut) client.write(chunk); });
    const end = () => { if (!pair.cut) { client.destroy(); upstream.destroy(); open.delete(pair); } };
    client.on("close", end);
    upstream.on("close", end);
    client.on("error", end);
    upstream.on("error", end);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  hostLine = new RegExp(`Host: 127\\.0\\.0\\.1:${port}\\r\\n`, "i");
  return {
    url: `http://127.0.0.1:${port}`,
    cut: () => { for (const pair of open) pair.cut = true; },
    swallowNext: (requestLine) => { swallowing = requestLine; },
    get swallowed() { return swallowed; },
    down: () => { refusing = true; },
    up: () => { refusing = false; },
    get connections() { return made; },
    close: async () => {
      for (const pair of open) { pair.client.destroy(); pair.upstream.destroy(); }
      open.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
