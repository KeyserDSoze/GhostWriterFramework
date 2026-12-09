import { Suspense, lazy, useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import "@/i18n/pilot";
import { autopilotLiveHref } from "@/autopilot/pageRoute";
import { usePagePilot } from "@/autopilot/usePilot";

const PilotPlanEditor = lazy(() => import("@/components/autopilot/pilot/PilotPlanEditor"));

const FAMILIES = ["design", "scripting", "writing"] as const;

/**
 * «Pilot plan» in the configuration (docs-internal/autopilot-squads-spec.md §7.1): the same form as the plan dialog, with the plan saved here and started from here. The address can preselect the chapters and the
 * families (`?units=3,8,11&phases=design`, as the Synopsis and the environments link here): those chapters, the two stages of each family asked on, the rest off.
 */
export default function PilotPlanTab({ bookId, existing }: { bookId: string; existing?: unknown }) {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { pilot, loading } = usePagePilot(bookId);
  const preset = useMemo(() => {
    const units = (params.get("units") ?? "").split(",").map(Number).filter((number) => Number.isSafeInteger(number) && number >= 1).sort((left, right) => left - right);
    const families = (params.get("phases") ?? "").split(",").filter((family): family is (typeof FAMILIES)[number] => (FAMILIES as readonly string[]).includes(family));
    return units.length || families.length ? { units, families: families.length ? families : (["design"] as Array<(typeof FAMILIES)[number]>) } : undefined;
  }, [params]);
  return (
    <section aria-labelledby="autopilot-pilot-title" data-pilot-plan-tab="" className="space-y-3">
      <div className="space-y-1">
        <h3 id="autopilot-pilot-title" className="text-sm font-semibold">{t("pilot.config.title")}</h3>
        <p className="text-xs text-muted-foreground">{t("pilot.config.hint")}</p>
      </div>
      {!pilot ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">{loading && <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />}{loading ? t("pilot.loading") : t("pilot.config.unavailable")}</p>
      ) : (
        <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">{t("pilot.loading")}</p>}>
          <PilotPlanEditor key={`${bookId}:${preset ? "link" : "plan"}`} bookId={bookId} mode={preset || !pilot.plan ? "start" : "edit"} pilot={pilot} allowSave existing={existing} {...(preset ? { preset } : {})} onDone={(outcome) => { if (outcome === "started") navigate(autopilotLiveHref(bookId)); }} />
        </Suspense>
      )}
    </section>
  );
}
