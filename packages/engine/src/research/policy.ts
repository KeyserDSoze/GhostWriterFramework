import { researchProvider } from "./providers/index.js";
import type { ResearcherProfile } from "./profiles.js";
import { RESEARCH_MODES, RESEARCH_PROVIDER_IDS, type ResearchInternalKind, type ResearchMode, type ResearchProviderId, type ResearchRoutableIntent } from "./types.js";

/**
 * What a host can do for a research, as the policy reads it: where it runs, whether it lends a network, reads pages, lends the book's sources, can
 * give an AI port without models that browse the web, which keys it has, and which providers it cannot reach (with the reason).
 */
export interface ResearchHostCapabilities {
  environment: "browser" | "server" | "test";
  network: boolean;
  pageFetch: boolean;
  internal: boolean;
  /** Whether an AI-only research can be asked here: a route of the researcher's task without the models that browse the web on their own. */
  noWebAi: boolean;
  keys: { brave?: boolean; tavily?: boolean };
  unavailable?: Partial<Record<ResearchProviderId, string>>;
}

/**
 * Why something cannot be used, as a code a host translates: `profile` (the researcher does not allow it), `host` (this host cannot: a browser
 * and Brave, a browser and pages, no network, no book, no model without the web), `no-key` (the provider's key is missing), `disabled` (the
 * researcher is off or its file has problems).
 */
export type ResearchPolicyReason = "profile" | "host" | "no-key" | "disabled";

export interface EffectiveResearchPolicy {
  /** Whether the researcher may run at all. */
  runnable: { allowed: boolean; reason?: ResearchPolicyReason; detail?: string };
  modes: Array<{ mode: ResearchMode; allowed: boolean; reason?: ResearchPolicyReason; detail?: string }>;
  providers: Array<{ id: ResearchProviderId; allowed: boolean; reason?: ResearchPolicyReason; detail?: string }>;
  intents: ResearchRoutableIntent[];
  pageFetch: { allowed: boolean; reason?: ResearchPolicyReason; detail?: string };
  internal: ResearchInternalKind[];
}

/**
 * What a researcher may use here, and why the rest cannot be used: the modes (its own, those this host can serve), the providers (its allowlist,
 * those this host reaches, those with their key), the pages, the book's sources. The same rules the run applies (`runResearch`), said before it runs,
 * so that a host shows a disabled mode or provider with its reason instead of hiding it.
 */
export function effectiveResearchPolicy(profile: ResearcherProfile, host: ResearchHostCapabilities): EffectiveResearchPolicy {
  const disabled = !profile.enabled ? `«${profile.name}» is turned off` : profile.warnings?.length ? `«${profile.name}» has problems in its file` : undefined;
  const modes = RESEARCH_MODES.map((mode) => {
    if (disabled) return { mode, allowed: false, reason: "disabled" as const, detail: disabled };
    if (!profile.modes.includes(mode)) return { mode, allowed: false, reason: "profile" as const, detail: `«${profile.name}» does not work in this mode` };
    if (mode === "deep" && !host.network) return { mode, allowed: false, reason: "host" as const, detail: "no network for the research here" };
    if (mode === "ai-only" && !host.noWebAi) return { mode, allowed: false, reason: "host" as const, detail: "no model of the route that does not browse the web on its own" };
    if (mode === "internal" && !host.internal) return { mode, allowed: false, reason: "host" as const, detail: "the book's sources cannot be read here" };
    return { mode, allowed: true };
  });
  const providers = RESEARCH_PROVIDER_IDS.map((id) => {
    const provider = researchProvider(id)!;
    if (!profile.providers.includes(id) || !profile.intents.includes(provider.intent)) return { id, allowed: false, reason: "profile" as const, detail: `«${profile.name}» does not use ${provider.label}` };
    const unreachable = host.unavailable?.[id] ?? (host.environment === "browser" && !provider.browser.ok ? provider.browser.reason : undefined);
    if (unreachable) return { id, allowed: false, reason: "host" as const, detail: unreachable };
    if (provider.requiresKey && !host.keys[id as "brave" | "tavily"]) return { id, allowed: false, reason: "no-key" as const, detail: `${provider.label} has no key` };
    return { id, allowed: true };
  });
  const pageFetch = !profile.fetchPages
    ? { allowed: false, reason: "profile" as const, detail: `«${profile.name}» does not read result pages` }
    : !host.pageFetch
      ? { allowed: false, reason: "host" as const, detail: host.environment === "browser" ? "a browser does not read result pages (most sites refuse it: CORS); the personal server does" : "this host does not read result pages" }
      : { allowed: true };
  return {
    runnable: disabled ? { allowed: false, reason: "disabled", detail: disabled } : { allowed: true },
    modes,
    providers,
    intents: [...profile.intents],
    pageFetch,
    internal: [...profile.internalSources],
  };
}
