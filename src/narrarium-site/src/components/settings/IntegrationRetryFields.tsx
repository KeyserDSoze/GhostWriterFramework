import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { effectiveAiRetryPolicy, normalizeAiRetryPolicy } from "narrarium-engine";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { RetryEffectiveLine, RetryPolicyFields } from "@/components/settings/RetryPolicyFields";
import type { AIIntegration, AppSettings } from "@/types/settings";
import "@/i18n/aiRouter";

/**
 * How this integration is asked again after a failure of the moment, in its card in AI Integrations: the global policy of the AI Router (inherited), or a policy of its own, whether
 * the integration is a primary or a fallback of a route. Its own fields show the inherited values while they are empty; «Use the global policy again» forgets them. The policy it
 * is asked with is always said.
 */
export function IntegrationRetryFields({ integration, settings, onChange }: { integration: Pick<AIIntegration, "retryPolicy">; settings: Pick<AppSettings, "aiRetryPolicy" | "routingExecution">; onChange: (patch: Partial<AIIntegration>) => void }) {
  const { t } = useTranslation();
  const id = useId();
  // An own policy that says nothing yet still is one: the switch is the author's choice, and the fields are empty until a value is typed.
  const [ownOpen, setOwnOpen] = useState(false);
  const [generation, setGeneration] = useState(0);
  const own = normalizeAiRetryPolicy(integration.retryPolicy);
  const showOwn = own !== undefined || ownOpen;
  const inherited = effectiveAiRetryPolicy({ retryPolicy: settings.aiRetryPolicy }, undefined);
  const effective = effectiveAiRetryPolicy({ retryPolicy: settings.aiRetryPolicy }, integration);
  return (
    <div className="space-y-3 rounded-md border px-3 py-3 sm:col-span-2" data-integration-retry>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Label htmlFor={`${id}-own`} className="text-xs font-medium">{t("routing.retry.integrationTitle")}</Label>
          <p id={`${id}-own-hint`} className="text-xs text-muted-foreground">{t("routing.retry.integrationHint")}</p>
        </div>
        <Switch
          id={`${id}-own`}
          aria-describedby={`${id}-own-hint`}
          checked={showOwn}
          onCheckedChange={(checked) => {
            setOwnOpen(checked);
            if (!checked) {
              setGeneration((value) => value + 1);
              onChange({ retryPolicy: undefined });
            }
          }}
        />
      </div>
      {showOwn && (
        <>
          <RetryPolicyFields key={generation} value={own} inherited={inherited} inheritedWord="inherited" onChange={(retryPolicy) => onChange({ retryPolicy })} />
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setOwnOpen(false);
              setGeneration((value) => value + 1);
              onChange({ retryPolicy: undefined });
            }}
          >
            {t("routing.retry.useGlobal")}
          </Button>
        </>
      )}
      <RetryEffectiveLine policy={effective} routingMs={settings.routingExecution?.maxTotalDurationMs} prefix={t(own ? "routing.retry.effectiveOwn" : "routing.retry.effectiveInherited")} />
    </div>
  );
}
