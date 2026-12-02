import { useId, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Loader2, Settings2 } from "lucide-react";
import type { AuditorProfile } from "narrarium-engine";
import "@/i18n/auditors";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  auditorCallCount,
  auditorDisplayName,
  chosenAuditors,
  defaultAuditSelection,
  isEditorialAuditor,
  offeredAuditors,
  type AuditTargetScope,
} from "@/auditors/selection";

/**
 * The auditors of one standalone Audit: those that apply to its part of the book, the ones that run in the Audit chosen by default, and as many as the
 * author wants of the others; how many calls they make; and the auditors that cannot run here, with the engine's reason. The «Editorial evaluation» is
 * the complete-coverage audit.
 */
export function AuditorRunSelector({ bookId, scope, auditors, loading, error, chosenIds, onChange, chunkCount, hasText, disabled, language }: {
  bookId: string;
  scope: AuditTargetScope;
  auditors: readonly AuditorProfile[] | null;
  loading: boolean;
  error: string | null;
  chosenIds: readonly string[];
  onChange: (ids: string[]) => void;
  /** The calls of each auditor on the text of the target; unknown while the text is read. */
  chunkCount: number | null;
  hasText: boolean;
  disabled: boolean;
  language?: string;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const id = useId();
  const offered = useMemo(() => (auditors ? offeredAuditors(auditors, scope) : []), [auditors, scope]);
  const defaults = useMemo(() => (auditors ? defaultAuditSelection(auditors, scope) : null), [auditors, scope]);
  const unavailable = useMemo(() => (defaults?.skipped ?? []).filter((entry) => (entry.reason === "disabled" || entry.reason === "invalid" || entry.reason === "not_applicable") && !offered.some((profile) => profile.id === entry.id)), [defaults, offered]);
  const chosen = useMemo(() => (auditors ? chosenAuditors(auditors, scope, chosenIds).selected : []), [auditors, scope, chosenIds]);
  const chosenSet = new Set(chosen.map((profile) => profile.id));
  const calls = auditorCallCount(chosen, chunkCount ?? 1);
  const nameOf = (profile: AuditorProfile) => auditorDisplayName(profile, language);
  const toggle = (profile: AuditorProfile, on: boolean) => onChange(on ? [...chosenIds.filter((entry) => entry !== profile.id), profile.id] : chosenIds.filter((entry) => entry !== profile.id));

  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0 space-y-4 rounded-2xl border border-layer bg-card p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="text-lg font-semibold">{t("auditors.audit.selector.title")}</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{t("auditors.audit.selector.description")}</p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => navigate(`/app/books/${encodeURIComponent(bookId)}/auditors`)}><Settings2 className="mr-1.5 h-4 w-4" aria-hidden />{t("auditors.audit.selector.configure")}</Button>
      </div>
      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />{t("auditors.audit.selector.loading")}</p>
      ) : error ? (
        <Alert><AlertDescription>{t("auditors.audit.selector.loadFailed", { reason: error })}</AlertDescription></Alert>
      ) : auditors ? (
        <>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => onChange((defaults?.selected ?? []).map((profile) => profile.id))}>{t("auditors.audit.selector.defaults")}</Button>
            <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => onChange(offered.map((profile) => profile.id))}>{t("auditors.audit.selector.all")}</Button>
            <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => onChange([])}>{t("auditors.audit.selector.none")}</Button>
          </div>
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {offered.map((profile) => (
              <li key={profile.id} className="flex min-w-0 items-start gap-3 rounded-xl border p-3">
                <input
                  id={`${id}-${profile.slug}`}
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 shrink-0 accent-primary [@media(pointer:coarse)]:h-5 [@media(pointer:coarse)]:w-5"
                  checked={chosenSet.has(profile.id)}
                  disabled={disabled}
                  aria-describedby={profile.description ? `${id}-${profile.slug}-description` : undefined}
                  onChange={(event) => toggle(profile, event.target.checked)}
                />
                <div className="min-w-0">
                  <label htmlFor={`${id}-${profile.slug}`} className="block break-words text-sm font-medium">{nameOf(profile)}</label>
                  {profile.description ? <p id={`${id}-${profile.slug}-description`} className="mt-1 line-clamp-2 text-xs text-muted-foreground">{profile.description}</p> : null}
                </div>
              </li>
            ))}
          </ul>
          <p className="text-sm" aria-live="polite">
            <span className="font-medium">{t("auditors.audit.selector.count", { selected: chosen.length, available: offered.length })}</span>
            {" · "}
            <span>{t("auditors.audit.selector.calls", { count: calls })}</span>
          </p>
          {chosen.some(isEditorialAuditor) ? <p className="text-xs text-muted-foreground">{t("auditors.audit.selector.editorial")}</p> : null}
          {!chosen.length ? <p className="text-sm font-medium text-destructive">{t("auditors.audit.selector.empty")}</p> : null}
          {!hasText && chosen.some((profile) => !isEditorialAuditor(profile)) ? <p className="text-sm text-muted-foreground">{t("auditors.audit.selector.noText")}</p> : null}
          {unavailable.length ? (
            <details className="text-sm">
              <summary className="cursor-pointer font-medium">{t("auditors.audit.selector.unavailable")} ({unavailable.length})</summary>
              <ul className="mt-2 space-y-1">
                {unavailable.map((entry) => {
                  const profile = auditors.find((candidate) => candidate.id === entry.id);
                  return <li key={entry.id} className="break-words text-muted-foreground"><span className="text-foreground">{profile ? nameOf(profile) : entry.id}</span> — {t(`auditors.preview.reasons.${entry.reason}`)}</li>;
                })}
              </ul>
            </details>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
