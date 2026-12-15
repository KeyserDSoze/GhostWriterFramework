import { MIN_SERVER_VERSION, serverSupportsLayout2, serverUpdateRequired, type ServerInfo } from "narrarium-engine";
import i18n from "@/i18n";
import { bookRoot } from "@/repository/bookLocator";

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

/** The sentence for a book of a project (layout 2) that a personal server without the feature would take for a book at the root of its repository. */
export function serverLayoutText(version: string | null | undefined, t: (key: string, options?: Record<string, unknown>) => string = (key, options) => i18n.t(key, options) as string): string {
  const said = version?.trim();
  return t("personalServer.updateRequired.layoutText", { version: said || "?" });
}

/** A run was not started on the personal server, because it must be updated first. Nothing was sent to it. */
export class ServerUpdateRequiredError extends Error {
  constructor(readonly version: string | undefined, readonly reason?: "layout") {
    super(reason === "layout" ? serverLayoutText(version) : serverUpdateText(version));
    this.name = "ServerUpdateRequiredError";
  }
}

/** Throws `ServerUpdateRequiredError` when the server that answered must be updated before a run starts on it. */
export function assertServerCurrent(info: Pick<ServerInfo, "serverVersion">): void {
  if (serverUpdateRequired(info.serverVersion)) throw new ServerUpdateRequiredError(info.serverVersion);
}

/** Throws `ServerUpdateRequiredError` when the book lives inside a project (layout 2) and the server does not announce the layout: it would host the repository's root as the book. */
export function assertServerHandlesLayout(info: Pick<ServerInfo, "serverVersion" | "features">, book: { root?: string }): void {
  if (bookRoot(book) && !serverSupportsLayout2(info)) throw new ServerUpdateRequiredError(info.serverVersion, "layout");
}
