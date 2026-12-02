import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { AUDITOR_CONTENT_TYPES, AUDITOR_SCOPES, selectAuditors, type AuditorContentType, type AuditorProfile, type AuditorRunMode, type AuditorScope } from "narrarium-engine";
import "@/i18n/auditors";

const FIELD = "h-10 w-full min-w-0 rounded-md border border-field bg-background px-3 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

/**
 * Where the auditors run: for a part of the book, a kind of content and a kind of run, the auditors the engine would call (`selectAuditors`), how many
 * calls that makes, and every auditor left out with the engine's reason.
 */
export function AuditorPreview({ auditors, names }: { auditors: readonly AuditorProfile[]; names: ReadonlyMap<string, string> }) {
  const { t } = useTranslation();
  const id = useId();
  const [scope, setScope] = useState<AuditorScope>("chapter");
  const [contentType, setContentType] = useState<AuditorContentType>("prose");
  const [mode, setMode] = useState<AuditorRunMode>("standalone");
  const selection = useMemo(() => selectAuditors(auditors, { scope, contentType, mode }), [auditors, scope, contentType, mode]);
  const nameOf = (profileId: string) => names.get(profileId) ?? auditors.find((profile) => profile.id === profileId)?.name ?? profileId;
  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0 space-y-4 rounded-2xl border border-layer bg-card p-4 shadow-sm sm:p-5">
      <div>
        <h2 id={`${id}-title`} className="text-lg font-semibold">{t("auditors.preview.title")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("auditors.preview.description")}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="grid min-w-0 gap-1.5">
          <label htmlFor={`${id}-scope`} className="text-sm font-medium">{t("auditors.preview.scope")}</label>
          <select id={`${id}-scope`} className={FIELD} value={scope} onChange={(event) => setScope(event.target.value as AuditorScope)}>
            {AUDITOR_SCOPES.map((value) => <option key={value} value={value}>{t(`auditors.scopes.${value}`)}</option>)}
          </select>
        </div>
        <div className="grid min-w-0 gap-1.5">
          <label htmlFor={`${id}-content`} className="text-sm font-medium">{t("auditors.preview.contentType")}</label>
          <select id={`${id}-content`} className={FIELD} value={contentType} onChange={(event) => setContentType(event.target.value as AuditorContentType)}>
            {AUDITOR_CONTENT_TYPES.map((value) => <option key={value} value={value}>{t(`auditors.contentTypes.${value}`)}</option>)}
          </select>
        </div>
        <div className="grid min-w-0 gap-1.5">
          <label htmlFor={`${id}-mode`} className="text-sm font-medium">{t("auditors.preview.mode")}</label>
          <select id={`${id}-mode`} className={FIELD} value={mode} onChange={(event) => setMode(event.target.value as AuditorRunMode)}>
            {(["standalone", "loop"] as const).map((value) => <option key={value} value={value}>{t(`auditors.preview.modes.${value}`)}</option>)}
          </select>
        </div>
      </div>
      <p className="text-sm font-semibold" aria-live="polite">{t("auditors.preview.calls", { count: selection.selected.length })}</p>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="min-w-0">
          <h3 id={`${id}-selected`} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("auditors.preview.selected")}</h3>
          {selection.selected.length ? (
            <ul aria-labelledby={`${id}-selected`} className="mt-2 space-y-1 text-sm">
              {selection.selected.map((profile) => <li key={profile.id} className="break-words">{nameOf(profile.id)}</li>)}
            </ul>
          ) : <p className="mt-2 text-sm text-muted-foreground">{t("auditors.preview.none")}</p>}
        </div>
        <div className="min-w-0">
          <h3 id={`${id}-skipped`} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("auditors.preview.skipped")}</h3>
          {selection.skipped.length ? (
            <ul aria-labelledby={`${id}-skipped`} className="mt-2 space-y-1 text-sm">
              {selection.skipped.map((entry) => (
                <li key={entry.id} className="break-words text-muted-foreground">
                  <span className="text-foreground">{nameOf(entry.id)}</span> — {t(`auditors.preview.reasons.${entry.reason}`)}
                </li>
              ))}
            </ul>
          ) : <p className="mt-2 text-sm text-muted-foreground">{t("auditors.preview.none")}</p>}
        </div>
      </div>
    </section>
  );
}
