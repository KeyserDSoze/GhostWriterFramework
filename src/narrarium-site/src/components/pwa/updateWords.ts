import type { TFunction } from "i18next";
import type { UpdateCheckResult } from "@/lib/updateCheck";
import { INSTALL_RETRY_DELAYS_MS } from "@/store/appUpdateStore";
import "@/i18n/pwaUpdate";

/** A wait in words a person reads: seconds up to a minute and a half, then minutes. */
export function waitWords(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  return seconds < 90 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
}

/** The file that failed, as the page names it: the path, never the whole address. */
function fileOf(url: string | undefined): string {
  if (!url) return "";
  try {
    const { pathname } = new URL(url);
    return pathname.replace(/^\/+/, "") || "/";
  } catch {
    return url;
  }
}

/** What a check found, in a sentence: the version, the state of the install and, when something failed, which file and why. `retry`: when the install is tried again by itself (ms from now), or `null` when it is not. */
export function describeCheck(t: TFunction, result: UpdateCheckResult, retry: { in: number | null; gaveUp: boolean } = { in: null, gaveUp: false }): string {
  switch (result.kind) {
    case "unsupported": return t("pwaUpdate.result.unsupported");
    case "offline": return t("pwaUpdate.result.offline");
    case "site-unreachable": {
      const why = result.status !== undefined && !result.detail ? t("pwaUpdate.result.siteStatus", { status: result.status }) : result.detail ? t("pwaUpdate.result.siteDetail", { detail: result.detail }) : "";
      return t("pwaUpdate.result.siteUnreachable", { why });
    }
    case "up-to-date": return t("pwaUpdate.result.upToDate", { version: result.siteVersion });
    case "waiting": return t("pwaUpdate.result.waiting", { version: result.siteVersion });
    case "installing": return t(result.stalled ? "pwaUpdate.result.stalled" : "pwaUpdate.result.installing", { version: result.siteVersion });
    case "register-failed": return t("pwaUpdate.result.registerFailed", { why: result.detail ? t("pwaUpdate.result.siteDetail", { detail: result.detail }) : "" });
    case "install-failed": {
      const file = fileOf(result.url);
      const which = file ? t(`pwaUpdate.result.${result.reason ?? "other"}`, { file, status: result.status ?? 0 }) : "";
      const next = retry.in !== null ? t("pwaUpdate.retry.next", { time: waitWords(retry.in) }) : retry.gaveUp ? t("pwaUpdate.retry.gaveUp") : "";
      return t("pwaUpdate.result.installFailed", { version: result.siteVersion, which, next });
    }
  }
}

/** When the install that failed is tried again by itself (ms from `now`), or that it is not (the tries are used up). */
export function retryOf(retry: { made: number; at: number | null }, now: number): { in: number | null; gaveUp: boolean } {
  return { in: retry.at === null ? null : Math.max(0, retry.at - now), gaveUp: retry.at === null && retry.made >= INSTALL_RETRY_DELAYS_MS.length };
}
