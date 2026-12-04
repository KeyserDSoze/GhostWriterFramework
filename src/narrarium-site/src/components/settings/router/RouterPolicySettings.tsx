import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { DEFAULT_ROUTING_EXECUTION, normalizeAiLoopPolicy, normalizeAiRetryPolicy, normalizeAiTimeouts, DEFAULT_AI_RETRY_POLICY, type AiLoopPolicy } from "narrarium-engine";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { RetryPolicyFields, retrySeconds, useRetrySummary } from "@/components/settings/RetryPolicyFields";
import { LIMIT_BOUNDS, LOOP_BOUNDS, TIMEOUT_BOUNDS, loopPauseMs, routerPolicyView, worstCaseMs } from "@/components/settings/router/routerPolicyModel";
import { formatDateTime, formatWhole } from "@/autopilot/format";
import { formatMoney } from "@/costs/money";
import { clearFallbackAcknowledgements } from "@/assistant/fallbackDisclosure";
import { forgetRaise, restoredLimits, type RoutingLimitKey } from "@/assistant/routingLimitRaise";
import type { AppSettings, RoutingExecutionLimits } from "@/types/settings";
import "@/i18n/aiRouter";

type Patch = (patch: Partial<AppSettings>) => void;

/** What was typed in a field, read as the number it keeps: `undefined` for an empty field, `null` when it is not valid. */
type Read = (raw: string) => number | undefined | null;

interface NumberFieldProps {
  label: string;
  hint: string;
  invalidText: string;
  /** The value as the field shows it (a number the page converted to its unit), `undefined` when empty. */
  value: number | undefined;
  placeholder: string;
  inputMode: "numeric" | "decimal";
  read: Read;
  onChange: (value: number | undefined) => void;
  disabled?: boolean;
}

/** A number of the policy: what is typed stays in the field until it is left; a value that is not valid is said at once and never saved; an empty field is the default. */
function NumberField({ label, hint, invalidText, value, placeholder, inputMode, read, onChange, disabled }: NumberFieldProps) {
  const id = useId();
  const [typing, setTyping] = useState<{ raw: string; kept: number | undefined | null } | null>(null);
  const invalid = typing !== null && typing.kept === null;
  const shown = value === undefined ? "" : String(value);
  return (
    <div className="grid content-start gap-1">
      <Label htmlFor={id} className="text-sm">{label}</Label>
      <Input
        id={id}
        type="text"
        inputMode={inputMode}
        disabled={disabled}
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
        className="min-h-11 text-sm"
      />
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>
      {invalid && <p id={`${id}-invalid`} role="alert" className="text-xs text-destructive">{invalidText}</p>}
    </div>
  );
}

/** A number typed as the page's unit (seconds or whole), kept within bounds: `undefined` when empty, `null` when it is not a number in range. */
function readNumber(raw: string, min: number, max: number, whole: boolean): number | undefined | null {
  const text = raw.trim().replace(",", ".");
  if (!text) return undefined;
  const value = Number(text);
  if (!Number.isFinite(value) || value < min || value > max) return null;
  if (whole && !Number.isInteger(value)) return null;
  return value;
}

const seconds = (ms: number) => ms / 1000;

function Card({ title, description, children, id }: { title: string; description?: string; children: ReactNode; id?: string }) {
  const titleId = useId();
  return (
    <section id={id} aria-labelledby={titleId} className="space-y-3 rounded-lg border bg-muted/10 p-3">
      <div className="min-w-0">
        <h3 id={titleId} className="text-sm font-medium">{title}</h3>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}

function SwitchRow({ label, hint, checked, onChange, disabled }: { label: string; hint: string; checked: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-center justify-between gap-4">
      <div className="min-w-0">
        <Label htmlFor={id} className="text-sm">{label}</Label>
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <Switch id={id} aria-describedby={`${id}-hint`} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}

/** A safety limit: a number, or «No limit». Switching the limit on again puts back the default. */
function LimitField({ label, hint, value, defaultValue, bounds, whole, money, onChange }: {
  label: string;
  hint: string;
  value: number | null;
  defaultValue: number;
  bounds: { min: number; max: number };
  whole: boolean;
  money?: boolean;
  onChange: (value: number | null) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const unlimited = value === null;
  return (
    <div className="grid content-start gap-1" data-limit-field>
      <NumberField
        label={label}
        hint={hint}
        invalidText={t(money ? "routing.policy.invalidMoney" : "routing.policy.invalidWhole", { min: bounds.min, max: bounds.max })}
        value={value ?? undefined}
        placeholder={unlimited ? t("routing.noLimit") : String(defaultValue)}
        inputMode={whole ? "numeric" : "decimal"}
        disabled={unlimited}
        read={(raw) => readNumber(raw, bounds.min, bounds.max, whole)}
        onChange={(next) => onChange(next === undefined ? defaultValue : next)}
      />
      <div className="flex min-h-11 items-center gap-2">
        <Switch id={`${id}-none`} checked={unlimited} onCheckedChange={(on) => onChange(on ? null : defaultValue)} aria-label={t("routing.noLimitFor", { limit: label })} />
        <Label htmlFor={`${id}-none`} className="text-sm">{t("routing.noLimit")}</Label>
      </div>
    </div>
  );
}

/**
 * «Timeouts, retries and fallback»: the one policy of the AI Router for every call to a model, whoever asks. The two timeouts (start and idle), the retries of a model before the next one of
 * the route (the same for every model), the loop over the whole route, what may cross an account boundary, the safety limits (each may be «No limit»), and a live summary of what is in use
 * with the worst case and the typical one. A refusal of the Copilot or of the autopilot links here (`#timeouts-retries-fallback`): the section comes into view and takes the focus.
 */
export function RouterPolicySettings({ settings, patchSettings }: { settings: AppSettings; patchSettings: Patch }) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const view = routerPolicyView(settings);
  const retrySummary = useRetrySummary();
  const [generation, setGeneration] = useState(0);
  const location = useLocation();
  const heading = useRef<HTMLDivElement>(null);
  const followed = useRef("");
  useEffect(() => {
    if (location.hash.replace(/^#/, "") !== "timeouts-retries-fallback" || followed.current === location.key) return;
    followed.current = location.key;
    heading.current?.scrollIntoView?.({ block: "center" });
    heading.current?.focus({ preventScroll: true });
  }, [location.hash, location.key]);

  const own = settings.aiTimeouts ?? {};
  const setTimeouts = (patch: { startMs?: number | undefined; idleMs?: number | undefined }) => {
    const next: Record<string, unknown> = { ...own, ...patch };
    for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
    patchSettings({ aiTimeouts: normalizeAiTimeouts(next) });
  };
  const loopOwn = settings.aiLoop ?? view.loop;
  const setLoop = (patch: Partial<AiLoopPolicy>) => {
    const next = { ...view.loop, ...patch };
    patchSettings({ aiLoop: normalizeAiLoopPolicy({ enabled: next.enabled, maxRounds: next.maxRounds, pauseMs: next.pauseMs, pauseStrategy: next.pauseStrategy, pauseMaxMs: next.pauseMaxMs }) });
  };
  const limits = view.limits;
  const setLimit = (key: RoutingLimitKey | "maxCandidates", value: number | null) => {
    const base: RoutingExecutionLimits = key === "maxCandidates" ? limits : forgetRaise(limits, key);
    patchSettings({ routingExecution: { ...base, [key]: value } });
  };
  const raisedFrom = limits.raisedFrom;
  const limitText = (key: RoutingLimitKey, value: number) => (key === "maxTokenAttempts" ? formatWhole(value) : formatMoney(value, settings.costCurrency || "USD"));
  const retryGlobal = normalizeAiRetryPolicy(settings.aiRetryPolicy);

  const worst = worstCaseMs(view);
  const retryWords = retrySummary(view.retry);
  const loopWords = view.loop.enabled
    ? t(view.loop.maxRounds === null ? "routing.policy.summary.loopOnUnlimited" : "routing.policy.summary.loopOn", { wait: retrySeconds(view.loop.pauseMs, language), rounds: view.loop.maxRounds ?? 0 })
    : t("routing.policy.summary.loopOff");
  const limitWords = (key: "maxCandidates" | "maxTokenAttempts" | "maxEstimatedCost") => {
    const value = limits[key];
    if (value === null) return t("routing.noLimit");
    return key === "maxCandidates" ? String(value) : key === "maxTokenAttempts" ? formatWhole(value) : formatMoney(value, settings.costCurrency || "USD");
  };

  return (
    <section id="timeouts-retries-fallback" aria-labelledby="router-policy-title" className="space-y-4 rounded-lg border border-layer bg-card p-3" data-router-policy>
      <div ref={heading} tabIndex={-1} className="min-w-0 focus-visible:outline-none">
        <h2 id="router-policy-title" className="text-base font-semibold">{t("routing.policy.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("routing.policy.description")}</p>
      </div>

      <Card title={t("routing.policy.timeouts.title")} description={t("routing.policy.timeouts.description")}>
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberField
            label={t("routing.policy.timeouts.start")}
            hint={t("routing.policy.timeouts.startHint", { min: seconds(TIMEOUT_BOUNDS.start.min), max: seconds(TIMEOUT_BOUNDS.start.max) })}
            invalidText={t("routing.policy.timeouts.invalid", { min: seconds(TIMEOUT_BOUNDS.start.min), max: seconds(TIMEOUT_BOUNDS.start.max) })}
            value={own.startMs === undefined ? undefined : seconds(own.startMs)}
            placeholder={t("routing.policy.defaultValue", { value: retrySeconds(view.timeouts.startMs, language) })}
            inputMode="numeric"
            read={(raw) => readNumber(raw, seconds(TIMEOUT_BOUNDS.start.min), seconds(TIMEOUT_BOUNDS.start.max), true)}
            onChange={(value) => setTimeouts({ startMs: value === undefined ? undefined : value * 1000 })}
          />
          <NumberField
            label={t("routing.policy.timeouts.idle")}
            hint={t("routing.policy.timeouts.idleHint", { min: seconds(TIMEOUT_BOUNDS.idle.min), max: seconds(TIMEOUT_BOUNDS.idle.max) })}
            invalidText={t("routing.policy.timeouts.invalid", { min: seconds(TIMEOUT_BOUNDS.idle.min), max: seconds(TIMEOUT_BOUNDS.idle.max) })}
            value={own.idleMs === undefined ? undefined : seconds(own.idleMs)}
            placeholder={t("routing.policy.defaultValue", { value: retrySeconds(view.timeouts.idleMs, language) })}
            inputMode="numeric"
            read={(raw) => readNumber(raw, seconds(TIMEOUT_BOUNDS.idle.min), seconds(TIMEOUT_BOUNDS.idle.max), true)}
            onChange={(value) => setTimeouts({ idleMs: value === undefined ? undefined : value * 1000 })}
          />
        </div>
        <p className="text-xs text-muted-foreground">{t("routing.policy.timeouts.cap")}</p>
      </Card>

      <Card title={t("routing.retry.title")} description={t("routing.retry.description")}>
        <div className="flex justify-end">
          <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={!retryGlobal} onClick={() => { setGeneration((value) => value + 1); patchSettings({ aiRetryPolicy: undefined }); }}>
            {t("routing.retry.reset")}
          </Button>
        </div>
        <RetryPolicyFields key={generation} value={retryGlobal} inherited={DEFAULT_AI_RETRY_POLICY} onChange={(aiRetryPolicy) => patchSettings({ aiRetryPolicy })} />
      </Card>

      <Card title={t("routing.policy.loop.title")} description={t("routing.policy.loop.description")} id="router-loop">
        <SwitchRow label={t("routing.policy.loop.enable")} hint={t("routing.policy.loop.enableHint")} checked={view.loop.enabled} onChange={(enabled) => setLoop({ enabled })} />
        {view.loop.enabled && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid content-start gap-1">
              <NumberField
                label={t("routing.policy.loop.maxRounds")}
                hint={t("routing.policy.loop.maxRoundsHint", { max: LOOP_BOUNDS.maxRounds.max })}
                invalidText={t("routing.policy.invalidWhole", { min: LOOP_BOUNDS.maxRounds.min, max: LOOP_BOUNDS.maxRounds.max })}
                value={view.loop.maxRounds ?? undefined}
                placeholder={t("routing.policy.loop.unlimited")}
                inputMode="numeric"
                disabled={view.loop.maxRounds === null}
                read={(raw) => readNumber(raw, LOOP_BOUNDS.maxRounds.min, LOOP_BOUNDS.maxRounds.max, true)}
                onChange={(maxRounds) => setLoop({ maxRounds: maxRounds ?? null })}
              />
              <SwitchRow label={t("routing.policy.loop.unlimited")} hint={t("routing.policy.loop.unlimitedHint")} checked={view.loop.maxRounds === null} onChange={(on) => setLoop({ maxRounds: on ? null : 5 })} />
            </div>
            <NumberField
              label={t("routing.policy.loop.pause")}
              hint={t("routing.policy.loop.pauseHint", { min: seconds(LOOP_BOUNDS.pauseMs.min), max: formatWhole(seconds(LOOP_BOUNDS.pauseMs.max)) })}
              invalidText={t("routing.policy.loop.invalidPause", { min: seconds(LOOP_BOUNDS.pauseMs.min), max: formatWhole(seconds(LOOP_BOUNDS.pauseMs.max)) })}
              value={seconds(loopOwn.pauseMs)}
              placeholder={String(seconds(view.loop.pauseMs))}
              inputMode="numeric"
              read={(raw) => readNumber(raw, seconds(LOOP_BOUNDS.pauseMs.min), seconds(LOOP_BOUNDS.pauseMs.max), true)}
              onChange={(value) => setLoop({ pauseMs: (value ?? seconds(view.loop.pauseMs)) * 1000 })}
            />
            <div className="grid content-start gap-1">
              <LoopStrategy loop={view.loop} onChange={(pauseStrategy) => setLoop({ pauseStrategy })} />
            </div>
            {view.loop.pauseStrategy === "exponential" && (
              <NumberField
                label={t("routing.policy.loop.pauseMax")}
                hint={t("routing.policy.loop.pauseMaxHint")}
                invalidText={t("routing.policy.loop.invalidPause", { min: seconds(LOOP_BOUNDS.pauseMs.min), max: formatWhole(seconds(LOOP_BOUNDS.pauseMs.max)) })}
                value={seconds(loopOwn.pauseMaxMs)}
                placeholder={String(seconds(view.loop.pauseMaxMs))}
                inputMode="numeric"
                read={(raw) => readNumber(raw, seconds(LOOP_BOUNDS.pauseMs.min), seconds(LOOP_BOUNDS.pauseMs.max), true)}
                onChange={(value) => setLoop({ pauseMaxMs: (value ?? seconds(view.loop.pauseMaxMs)) * 1000 })}
              />
            )}
          </div>
        )}
        <ol data-router-order className="list-decimal space-y-1 pl-5 text-sm">
          <li>{t("routing.policy.order.first", { retries: view.retry.retries, wait: retrySeconds(view.retry.waitMs, language) })}</li>
          <li>{t("routing.policy.order.next")}</li>
          <li>{view.loop.enabled
            ? t(view.loop.maxRounds === null ? "routing.policy.order.loopUnlimited" : "routing.policy.order.loop", { wait: retrySeconds(loopPauseMs(view.loop, 2), language), rounds: view.loop.maxRounds ?? 0 })
            : t("routing.policy.order.noLoop")}</li>
        </ol>
      </Card>

      <Card title={t("routing.policy.boundary.title")}>
        <SwitchRow label={t("routing.sameBoundaryOnly")} hint={t("routing.sameBoundaryOnlyHint")} checked={settings.fallbackDisclosure?.sameBoundaryOnly ?? false} onChange={(sameBoundaryOnly) => patchSettings({ fallbackDisclosure: { ...settings.fallbackDisclosure, sameBoundaryOnly } })} />
        <SwitchRow label={t("routing.requireAcknowledgement")} hint={t("routing.requireAcknowledgementHint")} checked={settings.fallbackDisclosure?.requireAcknowledgement ?? false} onChange={(requireAcknowledgement) => { clearFallbackAcknowledgements(); patchSettings({ fallbackDisclosure: { ...settings.fallbackDisclosure, requireAcknowledgement } }); }} />
      </Card>

      <Card title={t("routing.policy.limits.title")} description={t("routing.policy.limits.description")} id="routing-limits">
        <div className="grid gap-3 sm:grid-cols-2">
          <LimitField label={t("routing.maxCandidates")} hint={t("routing.maxCandidatesHint")} value={limits.maxCandidates} defaultValue={DEFAULT_ROUTING_EXECUTION.maxCandidates ?? 4} bounds={LIMIT_BOUNDS.maxCandidates} whole onChange={(value) => setLimit("maxCandidates", value)} />
          <LimitField label={t("routing.maxTokenAttempts")} hint={t("routing.maxTokenAttemptsHint")} value={limits.maxTokenAttempts} defaultValue={DEFAULT_ROUTING_EXECUTION.maxTokenAttempts ?? 200_000} bounds={LIMIT_BOUNDS.maxTokenAttempts} whole onChange={(value) => setLimit("maxTokenAttempts", value)} />
          <LimitField label={t("routing.maxEstimatedCost")} hint={t("routing.maxEstimatedCostHint")} value={limits.maxEstimatedCost} defaultValue={DEFAULT_ROUTING_EXECUTION.maxEstimatedCost ?? 5} bounds={LIMIT_BOUNDS.maxEstimatedCost} whole={false} money onChange={(value) => setLimit("maxEstimatedCost", value)} />
        </div>
        <p className="text-xs text-muted-foreground" data-limits-explain>{t("routing.policy.limits.explainTokens")}</p>
        {raisedFrom && (["maxTokenAttempts", "maxEstimatedCost"] as const).filter((key) => raisedFrom[key] !== undefined).map((key) => (
          <p key={key} data-raised-limit={key} className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>{t(`routing.${key}`)}: {t("routing.raised.previous", { value: limitText(key, raisedFrom[key]!), date: formatDateTime(raisedFrom.at) })}</span>
            <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={() => patchSettings({ routingExecution: restoredLimits(limits, key) })}>{t("routing.raised.restore", { value: limitText(key, raisedFrom[key]!) })}</Button>
          </p>
        ))}
      </Card>

      <div data-router-summary role="status" className="space-y-1 rounded-lg border bg-muted/20 p-3 text-sm">
        <p>
          <span className="font-medium">{t("routing.retry.effective")}</span>{" "}
          {t("routing.policy.summary.line", {
            start: retrySeconds(view.timeouts.startMs, language),
            idle: retrySeconds(view.timeouts.idleMs, language),
            retries: retryWords,
            loop: loopWords,
            candidates: limitWords("maxCandidates"),
            tokens: limitWords("maxTokenAttempts"),
            cost: limitWords("maxEstimatedCost"),
          })}
        </p>
        <p className="text-xs text-muted-foreground">{t("routing.policy.summary.typical")}</p>
        <p className="text-xs text-muted-foreground">{t("routing.policy.summary.worstCase", { attempts: worst.attempts, start: retrySeconds(view.timeouts.startMs, language), waits: retrySeconds(worst.waitsMs, language) })}</p>
      </div>
    </section>
  );
}

function LoopStrategy({ loop, onChange }: { loop: AiLoopPolicy; onChange: (strategy: AiLoopPolicy["pauseStrategy"]) => void }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <>
      <Label htmlFor={id} className="text-sm">{t("routing.policy.loop.strategy")}</Label>
      <Select value={loop.pauseStrategy} onValueChange={(next) => onChange(next as AiLoopPolicy["pauseStrategy"])}>
        <SelectTrigger id={id} aria-describedby={`${id}-hint`} className="min-h-11 text-sm"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="fixed">{t("routing.retry.fixed")}</SelectItem>
          <SelectItem value="exponential">{t("routing.retry.exponential")}</SelectItem>
        </SelectContent>
      </Select>
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">{t("routing.policy.loop.strategyHint")}</p>
    </>
  );
}
