import { MIN_SERVER_VERSION, serverUpdateRequired, type ServerInfo } from "narrarium-engine";
import i18n from "@/i18n";

/**
 * A personal server older than this release of Narrarium (`serverUpdateRequired` of the engine, against `MIN_SERVER_VERSION`): one sentence says it
 * everywhere (`serverUpdateText`), one notice shows it (`ServerUpdateNotice`), and no run starts on it until it is updated (`ServerUpdateRequiredError`,
 * thrown by the runtime before anything is sent to the server). The browser stays available, and what already runs there can be paused and brought back.
 */

/** Whether the server that answered (`info`) must be updated before a run starts on it. No server, no update. */
export function serverNeedsUpdate(info: Pick<ServerInfo, "serverVersion"> | null | undefined): boolean {
  return Boolean(info) && serverUpdateRequired(info?.serverVersion);
}

/** The sentence that says it, in the language of the interface: the version of the server (when it says one) and the one Narrarium needs. */
export function serverUpdateText(version: string | null | undefined, t: (key: string, options?: Record<string, unknown>) => string = (key, options) => i18n.t(key, options) as string): string {
  const said = version?.trim();
  return said
    ? t("personalServer.updateRequired.text", { version: said, required: MIN_SERVER_VERSION })
    : t("personalServer.updateRequired.textUnknown", { required: MIN_SERVER_VERSION });
}

/** A run was not started on the personal server, because it must be updated first. Nothing was sent to it. */
export class ServerUpdateRequiredError extends Error {
  constructor(readonly version: string | undefined) {
    super(serverUpdateText(version));
    this.name = "ServerUpdateRequiredError";
  }
}

/** Throws `ServerUpdateRequiredError` when the server that answered must be updated before a run starts on it. */
export function assertServerCurrent(info: Pick<ServerInfo, "serverVersion">): void {
  if (serverUpdateRequired(info.serverVersion)) throw new ServerUpdateRequiredError(info.serverVersion);
}
