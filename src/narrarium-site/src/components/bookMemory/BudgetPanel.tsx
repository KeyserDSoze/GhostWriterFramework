import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, RefreshCw, Wallet } from "lucide-react";
import type { MemoryBudgetReport, MemoryLimits } from "narrarium-engine";
import "@/i18n/bookMemory";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMoney } from "@/costs/useMoney";

const TARGET = "[@media(pointer:coarse)]:min-h-11";

/** A limit as the person wrote it: empty is none, otherwise a number of zero or more. `undefined` for a text that is not one. */
export function parseLimit(text: string): { value?: number } | undefined {
  const clean = text.trim().replace(",", ".");
  if (!clean) return {};
  const value = Number(clean);
  return Number.isFinite(value) && value >= 0 ? { value } : undefined;
}

export interface BudgetPanelProps {
  report: MemoryBudgetReport;
  /** The currency the limits are written in. */
  currency: string;
  busy: boolean;
  updating: boolean;
  stale: number;
  onSave: (limits: MemoryLimits) => Promise<void>;
  onUpdate: () => Promise<void>;
}

/** What the memory spent this month, the limits, the last update, and how far behind it is when a limit stopped it, with «Update now». */
export function BudgetPanel({ report, currency, busy, updating, stale, onSave, onUpdate }: BudgetPanelProps) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const id = useId();
  const locale = i18n.resolvedLanguage || i18n.language;
  const [monthly, setMonthly] = useState(report.limits.monthly?.toString() ?? "");
  const [perUpdate, setPerUpdate] = useState(report.limits.perUpdate?.toString() ?? "");
  const [invalid, setInvalid] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setMonthly(report.limits.monthly?.toString() ?? "");
    setPerUpdate(report.limits.perUpdate?.toString() ?? "");
  }, [report.limits.monthly, report.limits.perUpdate]);

  const submit = async () => {
    const month = parseLimit(monthly);
    const one = parseLimit(perUpdate);
    if (!month || !one) {
      setInvalid(true);
      setSaved(false);
      return;
    }
    setInvalid(false);
    await onSave({ ...(month.value !== undefined ? { monthly: month.value } : {}), ...(one.value !== undefined ? { perUpdate: one.value } : {}), currency });
    setSaved(true);
  };

  const last = report.lastUpdate;
  const behind = report.behind;
  return (
    <section aria-labelledby={`${id}-title`} data-book-memory-budget="" className="space-y-3 rounded-xl border border-layer bg-card p-3 text-sm">
      <h2 id={`${id}-title`} className="flex items-center gap-2 font-medium"><Wallet className="h-4 w-4 text-primary" aria-hidden="true" />{t("bookMemory.budget.title")}</h2>
      <p className="max-w-3xl text-muted-foreground">{t("bookMemory.budget.intro")}</p>

      <dl className="grid gap-1 sm:grid-cols-2">
        <div>
          <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("bookMemory.budget.thisMonth")}</dt>
          <dd className="tabular-nums">{t("bookMemory.budget.spent", { amount: money.amount(report.spent, report.currency ?? currency, { zero: "amount" }) })} · {t("bookMemory.budget.updates", { count: report.updates })}</dd>
        </div>
        <div>
          <dd className="text-muted-foreground">
            {last
              ? t("bookMemory.budget.lastUpdate", { when: new Date(last.at).toLocaleString(locale), cost: last.cost ? money.amount(last.cost, last.currency) : last.costKnown === false ? t("bookMemory.budget.costUnknown") : money.amount(0, currency, { zero: "amount" }) })
              : t("bookMemory.budget.neverUpdated")}
          </dd>
        </div>
      </dl>

      <div role="status" data-book-memory-behind={behind ? "" : undefined} className="space-y-2">
        {behind ? (
          <p className="font-medium text-amber-800 dark:text-amber-300">{t(behind.reason === "failed" ? "bookMemory.budget.behindFailed" : "bookMemory.budget.behind", { count: behind.events })}</p>
        ) : (
          <p className="text-muted-foreground">{stale > 0 ? t("bookMemory.stale", { count: stale }) : t("bookMemory.budget.upToDate")}</p>
        )}
        {(behind || stale > 0) && (
          <Button type="button" size="sm" className={TARGET} disabled={busy} onClick={() => void onUpdate()}>
            {updating ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}{t("bookMemory.budget.updateNow")}
          </Button>
        )}
      </div>

      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void submit(); }} noValidate>
        <div className="space-y-1">
          <label htmlFor={`${id}-monthly`} className="block font-medium">{t("bookMemory.budget.monthly", { currency })}</label>
          <Input id={`${id}-monthly`} inputMode="decimal" value={monthly} placeholder={t("bookMemory.budget.noLimit")} aria-invalid={invalid || undefined} onChange={(event) => { setMonthly(event.target.value); setSaved(false); }} />
        </div>
        <div className="space-y-1">
          <label htmlFor={`${id}-one`} className="block font-medium">{t("bookMemory.budget.perUpdate", { currency })}</label>
          <Input id={`${id}-one`} inputMode="decimal" value={perUpdate} placeholder={t("bookMemory.budget.noLimit")} aria-invalid={invalid || undefined} onChange={(event) => { setPerUpdate(event.target.value); setSaved(false); }} />
        </div>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" size="sm" variant="outline" className={TARGET} disabled={busy}>{t("bookMemory.budget.save")}</Button>
          {invalid && <p role="alert" className="text-destructive">{t("bookMemory.budget.invalid")}</p>}
          {saved && !invalid && <p role="status" className="text-muted-foreground">{t("bookMemory.budget.saved")}</p>}
        </div>
      </form>
    </section>
  );
}
