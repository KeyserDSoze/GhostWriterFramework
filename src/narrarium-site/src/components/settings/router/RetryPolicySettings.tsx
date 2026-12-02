import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { DEFAULT_AI_RETRY_POLICY, effectiveAiRetryPolicy, normalizeAiRetryPolicy } from "narrarium-engine";
import { Button } from "@/components/ui/button";
import { RetryEffectiveLine, RetryPolicyFields, useRetrySummary } from "@/components/settings/RetryPolicyFields";
import { integrationLink } from "@/components/settings/endpoint/anchor";
import { DEFAULT_SETTINGS, type AppSettings } from "@/types/settings";
import "@/i18n/aiRouter";

/**
 * The retries of the AI client, in the routing options of the AI Router: the global policy (how many times, how far apart, how the waits grow) that every integration inherits,
 * what it means for one model within the routing time, and the policy each integration is asked with (its own, set in its card in AI Integrations, or the global one). Empty fields are
 * the defaults (3 retries, 5 s apart, fixed); «Reset to defaults» forgets the global policy.
 */
export function RetryPolicySettings({ settings, patchSettings }: { settings: AppSettings; patchSettings: (patch: Partial<AppSettings>) => void }) {
  const { t } = useTranslation();
  const summary = useRetrySummary();
  // A reset clears what is being typed too: the fields start over.
  const [generation, setGeneration] = useState(0);
  const global = normalizeAiRetryPolicy(settings.aiRetryPolicy);
  const routingMs = (settings.routingExecution ?? DEFAULT_SETTINGS.routingExecution).maxTotalDurationMs;
  const effective = effectiveAiRetryPolicy({ retryPolicy: global }, undefined);
  const integrations = (settings.aiIntegrations ?? []).filter((integration) => integration.provider !== "m365_copilot");
  return (
    <section aria-labelledby="retry-policy-title" className="space-y-3 rounded-lg border bg-muted/10 p-3" data-retry-policy>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id="retry-policy-title" className="text-sm font-medium">{t("routing.retry.title")}</h3>
          <p className="text-xs text-muted-foreground">{t("routing.retry.description")}</p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!global}
          onClick={() => {
            setGeneration((value) => value + 1);
            patchSettings({ aiRetryPolicy: undefined });
          }}
        >
          {t("routing.retry.reset")}
        </Button>
      </div>
      <RetryPolicyFields key={generation} value={global} inherited={DEFAULT_AI_RETRY_POLICY} inheritedWord="default" onChange={(aiRetryPolicy) => patchSettings({ aiRetryPolicy })} />
      <RetryEffectiveLine policy={effective} routingMs={routingMs} prefix={t("routing.retry.effective")} />
      {integrations.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-medium">{t("routing.retry.perIntegration")}</p>
          <ul className="space-y-1 text-xs">
            {integrations.map((integration) => {
              const policy = effectiveAiRetryPolicy({ retryPolicy: global }, integration);
              const own = normalizeAiRetryPolicy(integration.retryPolicy) !== undefined;
              return (
                <li key={integration.id} data-retry-integration={integration.id} className="flex flex-wrap items-baseline gap-x-2 text-muted-foreground">
                  <Link className="font-medium text-foreground underline-offset-2 hover:underline" to={integrationLink(integration.id)}>{integration.name || integration.provider}</Link>
                  <span>{summary(policy)}</span>
                  <span>({t(own ? "routing.retry.own" : "routing.retry.inherits")})</span>
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-muted-foreground">{t("routing.retry.perIntegrationHint")}</p>
        </div>
      )}
    </section>
  );
}
