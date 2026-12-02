/**
 * Models that browse the web on their own (B41, D17). An AI-only research must not reach the web through the model either: a model that searches by
 * itself (OpenAI's `*-search-preview`, Perplexity's `sonar`, OpenRouter's `:online`, Groq's `compound`) is refused for it, as primary and as fallback.
 * The engine knows these by their names; the author may declare any other model (`webAccess: "native"` on the model of an integration). A model that
 * says nothing does not browse (the author's integration is trusted for what it does not declare).
 */
export const BROWSING_MODEL_PATTERNS: readonly RegExp[] = Object.freeze([
  /search-preview/i,
  /(?:^|[/:_-])search-api(?:$|[/:_-])/i,
  /(?:^|\/)sonar(?:$|[-.:/])/i,
  /(?:^|\/)perplexity(?:$|[-/])/i,
  /(?:^|[/-])pplx-/i,
  /:online$/i,
  /-online$/i,
  /(?:^|\/)compound(?:-beta)?(?:$|[-:])/i,
  /web-search/i,
  /deep-research/i,
]);

/** What a model of an integration says, or what a reply says of the model that wrote it. */
export interface ModelWebAccessInput {
  model: string;
  underlyingModel?: string;
  /** The author's declaration: `native` when the model searches the web by itself, `none` when it does not. */
  webAccess?: unknown;
  browsesWeb?: unknown;
}

/** Whether a model browses the web on its own: declared by the author, or known by its name (or the name of the model under it). */
export function modelBrowsesWeb(model: ModelWebAccessInput): { browses: boolean; why?: "declared" | "known-name" } {
  if (model.webAccess === "native" || model.browsesWeb === true) return { browses: true, why: "declared" };
  if (model.webAccess === "none" || model.browsesWeb === false) return { browses: false };
  const names = [model.model, model.underlyingModel].filter((name): name is string => typeof name === "string" && Boolean(name.trim()));
  return names.some((name) => BROWSING_MODEL_PATTERNS.some((pattern) => pattern.test(name.trim()))) ? { browses: true, why: "known-name" } : { browses: false };
}

interface ModelLike {
  name?: unknown;
  underlyingModel?: unknown;
  webAccess?: unknown;
  browsesWeb?: unknown;
}

interface IntegrationLike {
  id?: unknown;
  name?: unknown;
  chatModels?: ModelLike[];
  modelWriting?: unknown;
  modelReview?: unknown;
}

/**
 * The settings of the AI (the web app's, or the configuration a personal server keeps) without the models that browse the web on their own: what an
 * AI-only research is asked through. A route that names such a model keeps its place and cannot be called (the router skips it, fallbacks included); a
 * task with nothing left has no model (`AiUnavailableError`): the research is then unavailable, never sent to a model that searches. Nothing else changes.
 */
export function withoutBrowsingModels<T extends { aiIntegrations?: unknown }>(settings: T): { settings: T; removed: Array<{ integrationId: string; model: string; why: "declared" | "known-name" }> } {
  const removed: Array<{ integrationId: string; model: string; why: "declared" | "known-name" }> = [];
  const integrations = Array.isArray(settings.aiIntegrations) ? settings.aiIntegrations as IntegrationLike[] : [];
  const cleaned = integrations.map((integration) => {
    if (!integration || typeof integration !== "object") return integration;
    const integrationId = typeof integration.id === "string" ? integration.id : "";
    const next: IntegrationLike = { ...integration };
    if (Array.isArray(integration.chatModels)) {
      next.chatModels = integration.chatModels.filter((model) => {
        const name = typeof model?.name === "string" ? model.name : "";
        const verdict = modelBrowsesWeb({ model: name, ...(typeof model?.underlyingModel === "string" ? { underlyingModel: model.underlyingModel } : {}), webAccess: model?.webAccess, browsesWeb: model?.browsesWeb });
        if (verdict.browses) removed.push({ integrationId, model: name, why: verdict.why! });
        return !verdict.browses;
      });
    }
    for (const key of ["modelWriting", "modelReview"] as const) {
      const name = integration[key];
      if (typeof name === "string" && modelBrowsesWeb({ model: name }).browses) {
        removed.push({ integrationId, model: name, why: "known-name" });
        delete next[key];
      }
    }
    return next;
  });
  return { settings: { ...settings, aiIntegrations: cleaned }, removed };
}
