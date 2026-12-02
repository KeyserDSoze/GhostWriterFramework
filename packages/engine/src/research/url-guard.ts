/**
 * Which addresses a research may read and link (A61, B47, B48). A result of a provider, a redirect, a report written by anyone may carry an address:
 * none may make a host read a local service, the cloud's metadata or a private network, and no link may run a script. The engine checks the address
 * itself (scheme, credentials, port, IP literal, local names); the personal server's network also resolves the name and refuses a private address,
 * which is what stops a public name that points inside (the engine has no DNS).
 */

/** Names that never belong to the public web: this computer, a local network, a cloud's internal services, the special-use domains. */
const LOCAL_SUFFIXES = ["localhost", "local", "internal", "home.arpa", "lan", "intranet", "corp", "private", "test", "invalid", "onion"];

function parse(value: unknown): URL | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** The host without the brackets of an IPv6 literal and without the trailing dots of a fully qualified name. */
function hostOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
}

const isIpLiteral = (url: URL): boolean => url.hostname.startsWith("[") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(url.hostname.replace(/\.+$/, ""));

/**
 * Why a research must not read `value` (`null`: it may): not a web address, credentials in it, a port other than the scheme's, an IP literal
 * (every one: a source is named, and a numeric address is how a request is sent inside), a name of this computer, of a local network or a
 * special-use domain, a name of one label (an intranet's).
 */
export function researchUrlProblem(value: unknown): string | null {
  const url = parse(value);
  if (!url) return "it is not a web address";
  if (url.protocol !== "https:" && url.protocol !== "http:") return `${url.protocol.replace(/:$/, "")} is not a web address (only http and https are read)`;
  if (url.username || url.password) return "it carries a user name or a password";
  if (url.port) return `its port ${url.port} is not the standard one of ${url.protocol.replace(/:$/, "")}`;
  const host = hostOf(url);
  if (!host) return "it has no host";
  if (isIpLiteral(url)) return `${host} is a numeric address: a research reads only named public sites (a numeric address may be this computer, a private network or a cloud's metadata)`;
  if (!host.includes(".")) return `${host} is a local name, not a public site`;
  if (LOCAL_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))) return `${host} is an internal or reserved name, not a public site`;
  return null;
}

/** The same address read over https (what `upgrade-insecure-requests` does): a research never reads a page in clear. Anything else is returned as it is. */
export function upgradeToHttps(value: string): string {
  const url = parse(value);
  if (!url || url.protocol !== "http:") return value;
  url.protocol = "https:";
  return url.href;
}

/**
 * The address a link of a source may have, or `undefined` when it must be shown as text: only an absolute http or https address without
 * credentials. `javascript:`, `data:`, `vbscript:`, relative and protocol-relative addresses are never links (a report is data written by
 * providers, models and anyone who can commit to the book).
 */
export function safeExternalHref(value: unknown): string | undefined {
  const url = parse(value);
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || !url.hostname) return undefined;
  return url.href;
}
