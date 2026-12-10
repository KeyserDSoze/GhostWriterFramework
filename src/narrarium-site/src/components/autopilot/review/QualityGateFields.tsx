import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ReviewQualityFormTarget } from "@/autopilot/reviewPolicy";

const SCORES = Array.from({ length: 19 }, (_, index) => String(1 + index / 2));

function ScoreField({ label, value, disabled, onChange }: { label: string; value: string; disabled: boolean; onChange: (value: string) => void }) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col justify-between gap-1.5">
      <Label htmlFor={id} className="text-xs leading-snug">{label}</Label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} className="h-9 [@media(pointer:coarse)]:h-11"><SelectValue /></SelectTrigger>
        <SelectContent>{SCORES.map((score) => <SelectItem key={score} value={score}>{score}/10</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
}

export function QualityGateFields({ scope, value, disabled, onChange }: {
  scope: "chapter" | "book";
  value: ReviewQualityFormTarget;
  disabled: boolean;
  onChange: (value: ReviewQualityFormTarget) => void;
}) {
  const { t } = useTranslation();
  const patch = (next: Partial<ReviewQualityFormTarget>) => onChange({ ...value, ...next });
  return (
    <section className="min-w-0 space-y-4 rounded-lg border p-4" data-quality-scope={scope}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">{t(`autopilot.qualityGate.${scope}.title`)}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">{t(`autopilot.qualityGate.${scope}.hint`)}</p>
        </div>
        <label className="flex min-h-9 cursor-pointer items-center gap-2 text-xs font-medium [@media(pointer:coarse)]:min-h-11">
          <input type="checkbox" checked={value.enabled} disabled={disabled} onChange={(event) => patch({ enabled: event.target.checked })} className="h-4 w-4 accent-primary" />
          {t("autopilot.qualityGate.enabled")}
        </label>
      </div>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3" data-quality-fields="">
        <ScoreField label={t("autopilot.qualityGate.director")} value={value.directorMinimum} disabled={disabled || !value.enabled} onChange={(directorMinimum) => patch({ directorMinimum })} />
        <ScoreField label={t("autopilot.qualityGate.readerAverage")} value={value.readersAverage} disabled={disabled || !value.enabled} onChange={(readersAverage) => patch({ readersAverage })} />
        <ScoreField label={t("autopilot.qualityGate.readerIndividual")} value={value.readersIndividual} disabled={disabled || !value.enabled} onChange={(readersIndividual) => patch({ readersIndividual })} />
        <ScoreField label={t("autopilot.qualityGate.wildcardAverage")} value={value.wildcardsAverage} disabled={disabled || !value.enabled} onChange={(wildcardsAverage) => patch({ wildcardsAverage })} />
        <ScoreField label={t("autopilot.qualityGate.wildcardIndividual")} value={value.wildcardsIndividual} disabled={disabled || !value.enabled} onChange={(wildcardsIndividual) => patch({ wildcardsIndividual })} />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Badge variant="outline">{t("autopilot.qualityGate.requiredAll")}</Badge>
        <span>{t("autopilot.qualityGate.blockingHint")}</span>
      </div>
    </section>
  );
}
