import type { ServerUpdateInfo, ServerUpdateResult } from "narrarium-engine";
import { ServerIdentityError, verifiedServer } from "@/autopilot/serverIdentity";
import { ServerAddressError } from "@/autopilot/serverAddress";
import type { PersonalServerSettings } from "@/types/settings";

export class ServerUpdateUnavailableError extends Error {
  constructor(readonly reason: string, readonly updates?: ServerUpdateInfo) {
    super(updates?.message || reason);
    this.name = "ServerUpdateUnavailableError";
  }
}

export class ServerUpdateTimeoutError extends Error {
  constructor(readonly target: string) {
    super(`The server did not restart on ${target} before the update deadline.`);
    this.name = "ServerUpdateTimeoutError";
  }
}

const sleep = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
  const controller = () => { clearTimeout(timer); reject(signal.reason ?? new DOMException("The operation was aborted.", "AbortError")); };
  const timer = setTimeout(() => { signal.removeEventListener("abort", controller); resolve(); }, ms);
  if (signal.aborted) controller();
  else signal.addEventListener("abort", controller, { once: true });
});

/** Request the server's verified updater, then poll its version with a finite deadline. The update itself cannot be undone by cancelling the wait. */
export async function updatePersonalServer(connection: PersonalServerSettings, options: { signal?: AbortSignal; waitMs?: number; pollMs?: number } = {}): Promise<{ from: string; to: string }> {
  const signal = options.signal ?? new AbortController().signal;
  const { client, info } = await verifiedServer({ connection, signal });
  const updates = await client.updates();
  const target = updates.latestVersion;
  if (!target || !updates.canRequest) throw new ServerUpdateUnavailableError(updates.reason ?? "unavailable", updates);
  await client.requestUpdate(target, updates.installedVersion);
  const previousRequestId = updates.lastUpdate?.requestId;
  const deadline = Date.now() + (options.waitMs ?? 5 * 60_000);
  while (Date.now() < deadline) {
    await sleep(options.pollMs ?? 3_000, signal);
    try {
      const verified = await verifiedServer({ connection, signal });
      const current = await verified.client.info();
      if (current.serverVersion === target) return { from: info.serverVersion, to: target };
      const last: ServerUpdateResult | undefined = (await verified.client.updates()).lastUpdate;
      if (last && last.state === "failed" && last.version === target && last.requestId !== previousRequestId) {
        throw new ServerUpdateUnavailableError(`update_${last.outcome}`, { ...updates, lastUpdate: last });
      }
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof ServerUpdateUnavailableError || error instanceof ServerIdentityError || error instanceof ServerAddressError) throw error;
      // A restart is expected; the next bounded poll checks the identity again.
    }
  }
  throw new ServerUpdateTimeoutError(target);
}
