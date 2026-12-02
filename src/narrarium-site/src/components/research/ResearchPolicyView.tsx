import { useTranslation } from "react-i18next";
import { CheckCircle2, CircleSlash } from "lucide-react";
import type { EffectiveResearchPolicy } from "narrarium-engine";
import "@/i18n/researchers";

const MODE_HOST: Record<string, string> = { deep: "researchers.policy.hostReason.deep", "ai-only": "researchers.policy.hostReason.aiOnly", internal: "researchers.policy.hostReason.internal" };

/**
 * What a researcher can use here, and why the rest cannot be used (the engine's `effectiveResearchPolicy`): its modes, its providers and the result
 * pages, each with «available» or its reason — a disabled mode or provider is shown with why, never hidden.
 */
export function ResearchPolicyView({ policy, title }: { policy: EffectiveResearchPolicy; title?: string }) {
  const { t } = useTranslation();
  const line = (key: string, label: string, allowed: boolean, reason: string | undefined, hostReason: string) => (
    <li key={key} className="flex min-w-0 items-start gap-1.5">
      {allowed ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden /> : <CircleSlash className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />}
      <span className="min-w-0 break-words">
        <span className="font-medium">{label}</span>
        {": "}
        {allowed ? t("researchers.policy.allowed") : reason === "host" ? t(hostReason) : t(`researchers.policy.reason.${reason ?? "host"}`)}
      </span>
    </li>
  );
  return (
    <section aria-label={title ?? t("researchers.policy.title")} className="space-y-2 rounded-xl border bg-muted/20 p-3 text-sm">
      <h3 className="font-medium">{title ?? t("researchers.policy.title")}</h3>
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("researchers.policy.modes")}</p>
          <ul className="mt-1 space-y-1">{policy.modes.map((entry) => line(entry.mode, t(`researchers.modes.${entry.mode}`), entry.allowed, entry.reason, MODE_HOST[entry.mode]))}</ul>
        </div>
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("researchers.policy.providers")}</p>
          <ul className="mt-1 space-y-1">{policy.providers.map((entry) => line(entry.id, t(`researchers.providers.${entry.id}`), entry.allowed, entry.reason, entry.id === "brave" ? "researchers.policy.hostReason.brave" : "researchers.policy.hostReason.provider"))}</ul>
        </div>
      </div>
      <ul>{line("pages", t("researchers.policy.pages"), policy.pageFetch.allowed, policy.pageFetch.reason, "researchers.policy.hostReason.pages")}</ul>
    </section>
  );
}
