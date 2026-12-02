import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { AI_RETRY_LIMITS, aiRetryWaitMs, normalizeAiRetryPolicy, type AiEffectiveRetryPolicy, type AiRetryPolicy, type AiRetryPolicyOverride } from "narrarium-engine";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import "@/i18n/aiRouter";

/** A duration of a policy in the words of the page: `5 s`, `1.5 s`, `2 min`. */
export function retrySeconds(milliseconds: number, language: string): string {
  const seconds = milliseconds / 1000;
  if (seconds >= 60 && seconds % 60 === 0) return `${new Intl.NumberFormat(language).format(seconds / 60)} min`;
  return `${new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(seconds)} s`;
}

/** The waits of every retry of a policy together (without the jitter): what the routing time has to leave room for. */
export function totalRetryWaitMs(policy: AiRetryPolicy): number {
  let total = 0;
  for (let retry = 1; retry <= policy.retries; retry += 1) total += aiRetryWaitMs({ ...policy, jitter: false }, retry);
  return total;
}

/** A policy in one sentence: how many retries, how far apart, how the waits grow. */
export function useRetrySummary(): (policy: AiRetryPolicy) => string {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  return (policy) => {
    if (policy.retries === 0) return t("routing.retry.summaryNone");
    const wait = retrySeconds(policy.waitMs, language);
    return policy.strategy === "exponential"
      ? t("routing.retry.summaryExponential", { count: policy.retries, wait, cap: retrySeconds(Math.max(policy.waitMs, policy.maxWaitMs), language), jitter: policy.jitter ? t("routing.retry.withJitter") : "" }).trim()
      : t("routing.retry.summaryFixed", { count: policy.retries, wait, jitter: policy.jitter ? t("routing.retry.withJitter") : "" }).trim();
  };
}

type NumberKey = "retries" | "waitMs" | "maxWaitMs";

/** What was typed in a field, read as the value the policy keeps: a whole number of retries from 0 to 10, or seconds from 0 to 120 kept as milliseconds. `undefined`: empty, inherit. `null`: not valid. */
function readTyped(key: NumberKey, raw: string, waitMs: number): number | undefined | null {
  const text = raw.trim().replace(",", ".");
  if (!text) return undefined;
  const value = Number(text);
  if (!Number.isFinite(value)) return null;
  if (key === "retries") return Number.isInteger(value) && value >= 0 && value <= AI_RETRY_LIMITS.maxRetries ? value : null;
  const milliseconds = Math.round(value * 1000);
  if (milliseconds < 0 || milliseconds > AI_RETRY_LIMITS.maxWaitMs) return null;
  if (key === "maxWaitMs" && milliseconds < waitMs) return null;
  return milliseconds;
}

interface FieldProps {
  id: string;
  label: string;
  hint: string;
  value: number | undefined;
  /** What an empty field means: the inherited value, as the page shows it. */
  placeholder: string;
  unit: "count" | "seconds";
  invalidText: string;
  onChange: (value: number | undefined) => void;
  read: (raw: string) => number | undefined | null;
}

/** A number of the policy: what is typed stays in the field until it is left, a value that is not valid is said and never saved, an empty field inherits. */
function PolicyNumber({ id, label, hint, value, placeholder, unit, invalidText, onChange, read }: FieldProps) {
  const shown = value === undefined ? "" : unit === "seconds" ? String(value / 1000) : String(value);
  const [typing, setTyping] = useState<{ raw: string; kept: number | undefined | null } | null>(null);
  const invalid = typing !== null && typing.kept === null;
  return (
    <div className="grid content-start gap-1">
      <Label htmlFor={id} className="text-xs">{label}</Label>
      <Input
        id={id}
        type="text"
        inputMode={unit === "seconds" ? "decimal" : "numeric"}
        value={typing && (typing.kept === null || typing.kept === value) ? typing.raw : shown}
        placeholder={placeholder}
        aria-invalid={invalid || undefined}
        aria-describedby={`${id}-hint${invalid ? ` ${id}-invalid` : ""}`}
        onChange={(event) => {
          const raw = event.target.value;
          const kept = read(raw);
          setTyping({ raw, kept });
          if (kept !== null) onChange(kept);
        }}
        onBlur={() => setTyping((current) => (current && current.kept === null ? current : null))}
        className="h-8 text-sm"
      />
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>
      {invalid && <p id={`${id}-invalid`} role="alert" className="text-xs text-destructive">{invalidText}</p>}
    </div>
  );
}

/**
 * The fields of a retry policy: the retries before the fallback, the wait between them, the strategy, and for the exponential one its longest wait and the jitter. `value` is what this
 * level says (the global policy of the AI settings, or an integration's own); `inherited` is what an empty field means (the defaults, or the global policy), shown in it. Every change
 * gives the override that is left (`undefined` when nothing is said any more, which inherits everything).
 */
export function RetryPolicyFields({ value, inherited, inheritedWord, onChange }: { value: AiRetryPolicyOverride | undefined; inherited: AiRetryPolicy; inheritedWord: "default" | "inherited"; onChange: (next: AiRetryPolicyOverride | undefined) => void }) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const own = value ?? {};
  const effective: AiRetryPolicy = { ...inherited, ...normalizeAiRetryPolicy(own) };
  const set = (patch: AiRetryPolicyOverride) => {
    const next: Record<string, unknown> = { ...own, ...patch };
    for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
    onChange(normalizeAiRetryPolicy(next));
  };
  const placeholder = (text: string) => t(inheritedWord === "default" ? "routing.retry.defaultValue" : "routing.retry.inheritedValue", { value: text });
  const strategyChoice = own.strategy ?? "__inherit__";
  const jitterOn = own.jitter ?? inherited.jitter;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <PolicyNumber
        id={`${id}-retries`}
        label={t("routing.retry.retries")}
        hint={t("routing.retry.retriesHint", { max: AI_RETRY_LIMITS.maxRetries })}
        value={own.retries}
        placeholder={placeholder(String(inherited.retries))}
        unit="count"
        invalidText={t("routing.retry.invalidRetries", { max: AI_RETRY_LIMITS.maxRetries })}
        read={(raw) => readTyped("retries", raw, effective.waitMs)}
        onChange={(retries) => set({ retries })}
      />
      <PolicyNumber
        id={`${id}-wait`}
        label={t("routing.retry.wait")}
        hint={t("routing.retry.waitHint", { max: AI_RETRY_LIMITS.maxWaitMs / 1000 })}
        value={own.waitMs}
        placeholder={placeholder(retrySeconds(inherited.waitMs, language))}
        unit="seconds"
        invalidText={t("routing.retry.invalidWait", { max: AI_RETRY_LIMITS.maxWaitMs / 1000 })}
        read={(raw) => readTyped("waitMs", raw, 0)}
        onChange={(waitMs) => set({ waitMs })}
      />
      <div className="grid content-start gap-1">
        <Label htmlFor={`${id}-strategy`} className="text-xs">{t("routing.retry.strategy")}</Label>
        <Select value={strategyChoice} onValueChange={(next) => set({ strategy: next === "__inherit__" ? undefined : next as AiRetryPolicy["strategy"] })}>
          <SelectTrigger id={`${id}-strategy`} aria-describedby={`${id}-strategy-hint`} className="h-8 text-sm"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__inherit__">{placeholder(t(`routing.retry.${inherited.strategy}`))}</SelectItem>
            <SelectItem value="fixed">{t("routing.retry.fixed")}</SelectItem>
            <SelectItem value="exponential">{t("routing.retry.exponential")}</SelectItem>
          </SelectContent>
        </Select>
        <p id={`${id}-strategy-hint`} className="text-xs text-muted-foreground">{t("routing.retry.strategyHint")}</p>
      </div>
      {effective.strategy === "exponential" && (
        <PolicyNumber
          id={`${id}-cap`}
          label={t("routing.retry.cap")}
          hint={t("routing.retry.capHint")}
          value={own.maxWaitMs}
          placeholder={placeholder(retrySeconds(Math.max(inherited.maxWaitMs, effective.waitMs), language))}
          unit="seconds"
          invalidText={t("routing.retry.invalidCap", { min: effective.waitMs / 1000, max: AI_RETRY_LIMITS.maxWaitMs / 1000 })}
          read={(raw) => readTyped("maxWaitMs", raw, effective.waitMs)}
          onChange={(maxWaitMs) => set({ maxWaitMs })}
        />
      )}
      {effective.strategy === "exponential" && (
        <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 sm:col-span-2">
          <div className="min-w-0">
            <Label htmlFor={`${id}-jitter`} className="text-xs">{t("routing.retry.jitter")}</Label>
            <p id={`${id}-jitter-hint`} className="text-xs text-muted-foreground">{t("routing.retry.jitterHint")}</p>
          </div>
          <Switch id={`${id}-jitter`} aria-describedby={`${id}-jitter-hint`} checked={jitterOn} onCheckedChange={(jitter) => set({ jitter })} />
        </div>
      )}
    </div>
  );
}

/** What a policy means for one model: its attempts and the waits between them, and, when they do not fit the routing time, that the retries are cut. */
export function RetryEffectiveLine({ policy, routingMs, prefix }: { policy: AiEffectiveRetryPolicy | AiRetryPolicy; routingMs?: number; prefix: string }) {
  const { t, i18n } = useTranslation();
  const summary = useRetrySummary();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const waits = totalRetryWaitMs(policy);
  const beyond = routingMs !== undefined && policy.retries > 0 && waits >= routingMs;
  return (
    <div className="space-y-1 text-xs" data-retry-effective>
      <p className="text-muted-foreground"><span className="font-medium text-foreground">{prefix}</span> {summary(policy)}</p>
      {policy.retries > 0 && <p className="text-muted-foreground">{t("routing.retry.worstCase", { attempts: policy.retries + 1, waits: retrySeconds(waits, language) })}</p>}
      {beyond && <p role="status" className="text-amber-800 dark:text-amber-300">{t("routing.retry.beyondRouting", { waits: retrySeconds(waits, language), routing: retrySeconds(routingMs!, language) })}</p>}
    </div>
  );
}
