import type { ResearchDepth, ResearchInternalKind, ResearchMode, ResearchProviderId, ResearchRoutableIntent, ResearcherApproval, ResearcherProfile } from "narrarium-engine";

/** A researcher as the Researchers page edits it: texts as they are typed (numbers too, so an empty field stays empty), lists as lists. */
export interface ResearcherForm {
  name: string;
  description: string;
  mandate: string;
  domains: string;
  modes: ResearchMode[];
  defaultMode: ResearchMode;
  intents: ResearchRoutableIntent[];
  providers: ResearchProviderId[];
  fetchPages: boolean;
  internalSources: ResearchInternalKind[];
  secrets: "never" | "author";
  depth: ResearchDepth;
  maxDepth: ResearchDepth;
  maxQueries: string;
  maxResultsPerQuery: string;
  maxSources: string;
  maxFetches: string;
  maxCalls: string;
  maxCost: string;
  timeoutSeconds: string;
  providerTimeoutSeconds: string;
  planningPrompt: string;
  synthesisPrompt: string;
  capability: string;
  approval: ResearcherApproval;
  enabled: boolean;
}

export type ResearcherFormErrors = Partial<Record<"name" | "modes", "noName" | "noMode">>;

export function formOfResearcher(profile: ResearcherProfile): ResearcherForm {
  return {
    name: profile.name,
    description: profile.description,
    mandate: profile.mandate,
    domains: profile.domains.join(", "),
    modes: [...profile.modes],
    defaultMode: profile.defaultMode,
    intents: [...profile.intents],
    providers: [...profile.providers],
    fetchPages: profile.fetchPages,
    internalSources: [...profile.internalSources],
    secrets: profile.secrets,
    depth: profile.depth,
    maxDepth: profile.maxDepth,
    maxQueries: String(profile.limits.maxQueries),
    maxResultsPerQuery: String(profile.limits.maxResultsPerQuery),
    maxSources: String(profile.limits.maxSources),
    maxFetches: String(profile.limits.maxFetches),
    maxCalls: String(profile.limits.maxCalls),
    maxCost: profile.limits.maxCost === undefined ? "" : String(profile.limits.maxCost),
    timeoutSeconds: String(Math.round(profile.limits.timeoutMs / 1000)),
    providerTimeoutSeconds: String(Math.round(profile.limits.providerTimeoutMs / 1000)),
    planningPrompt: profile.prompts.planning ?? "",
    synthesisPrompt: profile.prompts.synthesis ?? "",
    capability: profile.capability,
    approval: profile.approval,
    enabled: profile.enabled,
  };
}

const whole = (text: string, fallback: number, min: number, max: number) => {
  const value = Number(text.trim().replace(",", "."));
  return Number.isFinite(value) && text.trim() ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
};

/** The profile a form makes over the one in force (the engine writes only what differs from the built-in one). */
export function researcherOfForm(form: ResearcherForm, profile: ResearcherProfile): ResearcherProfile {
  const cost = Number(form.maxCost.trim().replace(",", "."));
  const limits = {
    maxQueries: whole(form.maxQueries, profile.limits.maxQueries, 1, 12),
    maxResultsPerQuery: whole(form.maxResultsPerQuery, profile.limits.maxResultsPerQuery, 1, 20),
    maxSources: whole(form.maxSources, profile.limits.maxSources, 1, 60),
    maxFetches: whole(form.maxFetches, profile.limits.maxFetches, 0, 20),
    maxCalls: whole(form.maxCalls, profile.limits.maxCalls, 1, 20),
    ...(form.maxCost.trim() && Number.isFinite(cost) && cost >= 0 ? { maxCost: cost } : {}),
    timeoutMs: whole(form.timeoutSeconds, profile.limits.timeoutMs / 1000, 10, 3600) * 1000,
    providerTimeoutMs: whole(form.providerTimeoutSeconds, profile.limits.providerTimeoutMs / 1000, 1, 120) * 1000,
  };
  const prompts = { ...(form.planningPrompt.trim() ? { planning: form.planningPrompt.trim() } : {}), ...(form.synthesisPrompt.trim() ? { synthesis: form.synthesisPrompt.trim() } : {}) };
  return {
    ...profile,
    name: form.name.trim(),
    description: form.description.trim(),
    mandate: form.mandate.trim(),
    domains: form.domains.split(",").map((entry) => entry.trim()).filter(Boolean),
    modes: [...form.modes],
    defaultMode: form.modes.includes(form.defaultMode) ? form.defaultMode : form.modes[0] ?? form.defaultMode,
    intents: [...form.intents],
    providers: [...form.providers],
    fetchPages: form.fetchPages,
    internalSources: [...form.internalSources],
    secrets: form.secrets,
    depth: form.depth,
    maxDepth: form.maxDepth,
    limits,
    prompts,
    capability: form.capability.trim() || profile.capability,
    approval: form.approval,
    enabled: form.enabled,
  };
}

export function sameResearcherForm(left: ResearcherForm, right: ResearcherForm): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function validateResearcherForm(form: ResearcherForm): ResearcherFormErrors {
  return { ...(form.name.trim() ? {} : { name: "noName" as const }), ...(form.modes.length ? {} : { modes: "noMode" as const }) };
}
