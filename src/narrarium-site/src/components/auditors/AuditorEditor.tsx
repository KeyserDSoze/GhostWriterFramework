import { useId, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Copy, ExternalLink, Loader2, Plus, RefreshCcw, RotateCcw, Save, Trash2, TriangleAlert, Undo2, X } from "lucide-react";
import {
  AUDITOR_CONTENT_TYPES,
  AUDITOR_EVIDENCE_KINDS,
  AUDITOR_MAX_FINDINGS,
  AUDITOR_MODES,
  AUDITOR_SCOPES,
  AUDITOR_SECRETS_ACCESS,
  QUALITY_SEVERITIES,
  type AuditorProfile,
} from "narrarium-engine";
import "@/i18n/auditors";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ProfileWarnings } from "@/components/book/ProfileWarnings";
import { AuditorSummary } from "@/components/auditors/AuditorList";
import { validateForm, type AuditorForm, type AuditorFormErrors } from "@/auditors/form";
import type { AuditorOrigin } from "@/auditors/selection";
import "@/i18n/audit";

const FIELD = "h-10 w-full min-w-0 rounded-md border border-field bg-background px-3 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70";

export interface AuditorEditorProps {
  /** The auditor as it is in force (its id, version, problems). */
  profile: AuditorProfile;
  form: AuditorForm;
  name: string;
  origin: AuditorOrigin;
  bookId: string;
  dirty: boolean;
  busy: boolean;
  /** The file changed elsewhere since it was read: nothing was written. */
  conflict: boolean;
  /** Another problem of the last save, in words. */
  error?: string | null;
  canReset: boolean;
  onChange: (form: AuditorForm) => void;
  onSave: () => void;
  onDiscard: () => void;
  onDuplicate: () => void;
  onReset: () => void;
  onDelete: () => void;
  onReload: () => void;
}

function Fieldset({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0 space-y-3 border-t border-layer pt-4">
      <legend className="pr-2 text-base font-semibold">{legend}</legend>
      {children}
    </fieldset>
  );
}

function Hint({ id, children }: { id: string; children: ReactNode }) {
  return <p id={id} className="text-xs text-muted-foreground">{children}</p>;
}

function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? <p id={id} className="text-xs font-medium text-destructive">{message}</p> : null;
}

/**
 * The detail of an auditor: every field of its definition (mandate, criteria, method, evidence, severity, scopes, content types, access to the secrets,
 * where it runs by itself, mode, limit of findings, blocking policy, scores and weight, genres, priority) and whether it is on. The book's evaluation style
 * gives the name, the criteria and the method of the «Editorial evaluation»: they are shown here and changed in the style.
 */
export function AuditorEditor(props: AuditorEditorProps) {
  const { profile, form, name, origin, bookId, dirty, busy, conflict, error, canReset, onChange } = props;
  const { t } = useTranslation();
  const id = useId();
  const fromStyle = origin === "evaluation-style";
  const errors: AuditorFormErrors = validateForm(form);
  const invalid = Object.keys(errors).length > 0;
  const patch = (next: Partial<AuditorForm>) => onChange({ ...form, ...next });
  const errorText = (key?: string) => (key ? t(`auditors.errors.${key}`, { max: AUDITOR_MAX_FINDINGS }) : undefined);
  const described = (...ids: Array<string | false | undefined>) => ids.filter(Boolean).join(" ") || undefined;
  const toggleIn = <T extends string>(values: readonly T[], value: T, on: boolean): T[] => (on ? [...values, value] : values.filter((entry) => entry !== value));

  return (
    <section aria-label={t("auditors.editor")} className="min-w-0 space-y-5 rounded-2xl border border-layer bg-card p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 className="break-words text-xl font-semibold">{name}</h2>
          {fromStyle ? <p className="break-words text-sm text-muted-foreground">{t("auditors.styleTitle", { title: profile.name })}</p> : null}
          <p className="break-all font-mono text-xs text-muted-foreground">{profile.id}</p>
          <div className="flex flex-wrap gap-1.5">
            <Badge variant="secondary">{t(`auditors.origin.${origin}`)}</Badge>
            {!fromStyle ? <Badge variant="outline">{t("auditors.version", { version: profile.version })}</Badge> : null}
            {dirty ? <Badge variant="outline">{t("auditors.unsaved")}</Badge> : null}
          </div>
          <AuditorSummary profile={profile} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={props.onDuplicate} disabled={busy || dirty}><Copy className="mr-1.5 h-4 w-4" aria-hidden />{t("auditors.actions.duplicate")}</Button>
          {canReset ? <Button size="sm" variant="outline" onClick={props.onReset} disabled={busy}><RotateCcw className="mr-1.5 h-4 w-4" aria-hidden />{t("auditors.actions.reset")}</Button> : null}
          {origin === "custom" ? <Button size="sm" variant="outline" onClick={props.onDelete} disabled={busy}><Trash2 className="mr-1.5 h-4 w-4 text-destructive" aria-hidden />{t("auditors.actions.delete")}</Button> : null}
        </div>
      </div>

      {conflict ? (
        <Alert role="alert">
          <TriangleAlert className="h-4 w-4" aria-hidden />
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <span>{t("auditors.errors.conflict")}</span>
            <Button size="sm" variant="outline" onClick={props.onReload}><RefreshCcw className="mr-1.5 h-4 w-4" aria-hidden />{t("auditors.actions.reload")}</Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {error ? <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert> : null}
      <ProfileWarnings warnings={profile.warnings} />
      {fromStyle ? (
        <Alert>
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <span>{t("auditors.fromStyle")}</span>
            <Button asChild size="sm" variant="outline"><Link to={`/app/books/${encodeURIComponent(bookId)}/evaluation-style`}><ExternalLink className="mr-1.5 h-4 w-4" aria-hidden />{t("auditors.openStyle")}</Link></Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="flex items-start gap-3">
        <Switch id={`${id}-enabled`} checked={form.enabled} onCheckedChange={(checked) => patch({ enabled: checked })} aria-describedby={`${id}-enabled-hint`} />
        <div className="space-y-1">
          <Label htmlFor={`${id}-enabled`}>{t("auditors.fields.enabled")}</Label>
          <Hint id={`${id}-enabled-hint`}>{t("auditors.fields.enabledHint")}</Hint>
        </div>
      </div>

      <Fieldset legend={t("auditors.sections.identity")}>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-name`}>{t("auditors.fields.name")}</Label>
          <Input id={`${id}-name`} value={fromStyle ? name : form.name} disabled={fromStyle} aria-invalid={Boolean(errors.name) || undefined} aria-describedby={described(errors.name && `${id}-name-error`)} onChange={(event) => patch({ name: event.target.value })} />
          <FieldError id={`${id}-name-error`} message={fromStyle ? undefined : errorText(errors.name)} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-description`}>{t("auditors.fields.description")}</Label>
          <AutoTextarea id={`${id}-description`} value={form.description} minRows={2} className="text-sm leading-6" onChange={(event) => patch({ description: event.target.value })} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-mandate`}>{t("auditors.fields.mandate")}</Label>
          <AutoTextarea id={`${id}-mandate`} value={form.mandate} minRows={5} maxHeight={480} className="text-sm leading-6" aria-describedby={`${id}-mandate-hint`} onChange={(event) => patch({ mandate: event.target.value })} />
          <Hint id={`${id}-mandate-hint`}>{t("auditors.fields.mandateHint")}</Hint>
        </div>
      </Fieldset>

      <Fieldset legend={t("auditors.sections.method")}>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-methodology`}>{t("auditors.fields.methodology")}</Label>
          <AutoTextarea id={`${id}-methodology`} value={form.methodology} disabled={fromStyle} minRows={3} maxHeight={480} className="text-sm leading-6" onChange={(event) => patch({ methodology: event.target.value })} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-categories`}>{t("auditors.fields.categories")}</Label>
          <Input id={`${id}-categories`} value={form.categories} disabled={fromStyle} aria-describedby={`${id}-categories-hint`} onChange={(event) => patch({ categories: event.target.value })} />
          <Hint id={`${id}-categories-hint`}>{t("auditors.fields.categoriesHint")}</Hint>
        </div>
        <div className="space-y-2">
          <p id={`${id}-criteria`} className="text-sm font-medium">{t("auditors.fields.criteria")}</p>
          <Hint id={`${id}-criteria-hint`}>{t("auditors.fields.criteriaHint")}</Hint>
          {form.criteria.length ? (
            <ul aria-labelledby={`${id}-criteria`} className="space-y-2">
              {form.criteria.map((criterion, index) => (
                <li key={index} className="min-w-0 rounded-xl border bg-muted/20 p-3">
                  {fromStyle ? (
                    <div className="min-w-0 text-sm">
                      <p className="break-words font-medium">{criterion.name}</p>
                      {criterion.description ? <p className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">{criterion.description}</p> : null}
                    </div>
                  ) : (
                    <div className="grid gap-2 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto] sm:items-start">
                      <Input aria-label={t("auditors.fields.criterionId", { index: index + 1 })} value={criterion.id} className="font-mono text-xs" onChange={(event) => patch({ criteria: form.criteria.map((entry, at) => (at === index ? { ...entry, id: event.target.value } : entry)) })} />
                      <div className="grid min-w-0 gap-2">
                        <Input aria-label={t("auditors.fields.criterionName", { index: index + 1 })} value={criterion.name} onChange={(event) => patch({ criteria: form.criteria.map((entry, at) => (at === index ? { ...entry, name: event.target.value } : entry)) })} />
                        <AutoTextarea aria-label={t("auditors.fields.criterionDescription", { index: index + 1 })} value={criterion.description} minRows={2} className="text-sm" onChange={(event) => patch({ criteria: form.criteria.map((entry, at) => (at === index ? { ...entry, description: event.target.value } : entry)) })} />
                      </div>
                      <Button type="button" size="icon" variant="ghost" aria-label={t("auditors.fields.removeCriterion", { index: index + 1 })} onClick={() => patch({ criteria: form.criteria.filter((_, at) => at !== index) })}><X className="h-4 w-4" aria-hidden /></Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">{t("auditors.fields.noCriteria")}</p>}
          {!fromStyle ? <Button type="button" size="sm" variant="outline" onClick={() => patch({ criteria: [...form.criteria, { id: "", name: "", description: "" }] })}><Plus className="mr-1.5 h-4 w-4" aria-hidden />{t("auditors.fields.addCriterion")}</Button> : null}
        </div>
      </Fieldset>

      <Fieldset legend={t("auditors.sections.evidence")}>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor={`${id}-evidence`}>{t("auditors.fields.evidence")}</Label>
            <select id={`${id}-evidence`} className={FIELD} value={form.evidence} onChange={(event) => patch({ evidence: event.target.value as AuditorForm["evidence"] })}>
              {AUDITOR_EVIDENCE_KINDS.map((value) => <option key={value} value={value}>{t(`auditors.evidence.${value}`)}</option>)}
            </select>
          </div>
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor={`${id}-severity`}>{t("auditors.fields.severity")}</Label>
            <select id={`${id}-severity`} className={FIELD} value={form.severity} onChange={(event) => patch({ severity: event.target.value as AuditorForm["severity"] })}>
              {QUALITY_SEVERITIES.map((value) => <option key={value} value={value}>{t(`audit.severities.${value}`)}</option>)}
            </select>
          </div>
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor={`${id}-blocking-from`}>{t("auditors.fields.blockingFrom")}</Label>
            <select id={`${id}-blocking-from`} className={FIELD} value={form.blockingFrom} onChange={(event) => patch({ blockingFrom: event.target.value as AuditorForm["blockingFrom"] })}>
              <option value="">{t("auditors.fields.blockingFromNone")}</option>
              {QUALITY_SEVERITIES.map((value) => <option key={value} value={value}>{t(`audit.severities.${value}`)}</option>)}
            </select>
          </div>
        </div>
        <div className="flex items-start gap-3">
          <Switch id={`${id}-blocking`} checked={form.blocking} onCheckedChange={(checked) => patch({ blocking: checked })} aria-describedby={`${id}-blocking-hint`} />
          <div className="space-y-1">
            <Label htmlFor={`${id}-blocking`}>{t("auditors.fields.blocking")}</Label>
            <Hint id={`${id}-blocking-hint`}>{t("auditors.fields.blockingHint")}</Hint>
          </div>
        </div>
      </Fieldset>

      <Fieldset legend={t("auditors.sections.where")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <fieldset className="min-w-0 space-y-2" aria-describedby={described(errors.scopes && `${id}-scopes-error`)}>
            <legend className="text-sm font-medium">{t("auditors.fields.scopes")}</legend>
            {AUDITOR_SCOPES.map((scope) => (
              <label key={scope} className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 accent-primary [@media(pointer:coarse)]:h-5 [@media(pointer:coarse)]:w-5" checked={form.scopes.includes(scope)} onChange={(event) => patch({ scopes: toggleIn(form.scopes, scope, event.target.checked) })} />
                {t(`auditors.scopes.${scope}`)}
              </label>
            ))}
            <FieldError id={`${id}-scopes-error`} message={errorText(errors.scopes)} />
          </fieldset>
          <fieldset className="min-w-0 space-y-2" aria-describedby={described(errors.contentTypes && `${id}-types-error`)}>
            <legend className="text-sm font-medium">{t("auditors.fields.contentTypes")}</legend>
            {AUDITOR_CONTENT_TYPES.map((type) => (
              <label key={type} className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 accent-primary [@media(pointer:coarse)]:h-5 [@media(pointer:coarse)]:w-5" checked={form.contentTypes.includes(type)} onChange={(event) => patch({ contentTypes: toggleIn(form.contentTypes, type, event.target.checked) })} />
                {t(`auditors.contentTypes.${type}`)}
              </label>
            ))}
            <FieldError id={`${id}-types-error`} message={errorText(errors.contentTypes)} />
          </fieldset>
        </div>
        <fieldset className="min-w-0 space-y-2">
          <legend className="text-sm font-medium">{t("auditors.fields.activation")}</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-primary [@media(pointer:coarse)]:h-5 [@media(pointer:coarse)]:w-5" checked={form.standalone} onChange={(event) => patch({ standalone: event.target.checked })} />
            {t("auditors.fields.standalone")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-primary [@media(pointer:coarse)]:h-5 [@media(pointer:coarse)]:w-5" checked={form.loop} onChange={(event) => patch({ loop: event.target.checked })} />
            {t("auditors.fields.loop")}
          </label>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor={`${id}-genres`}>{t("auditors.fields.genres")}</Label>
            <Input id={`${id}-genres`} value={form.genres} aria-describedby={`${id}-genres-hint`} onChange={(event) => patch({ genres: event.target.value })} />
            <Hint id={`${id}-genres-hint`}>{t("auditors.fields.genresHint")}</Hint>
          </div>
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor={`${id}-order`}>{t("auditors.fields.order")}</Label>
            <Input id={`${id}-order`} inputMode="numeric" value={form.order} aria-invalid={Boolean(errors.order) || undefined} aria-describedby={described(`${id}-order-hint`, errors.order && `${id}-order-error`)} onChange={(event) => patch({ order: event.target.value })} />
            <Hint id={`${id}-order-hint`}>{t("auditors.fields.orderHint")}</Hint>
            <FieldError id={`${id}-order-error`} message={errorText(errors.order)} />
          </div>
        </div>
      </Fieldset>

      <Fieldset legend={t("auditors.sections.output")}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor={`${id}-mode`}>{t("auditors.fields.mode")}</Label>
            <select id={`${id}-mode`} className={FIELD} value={form.mode} onChange={(event) => patch({ mode: event.target.value as AuditorForm["mode"] })}>
              {AUDITOR_MODES.map((value) => <option key={value} value={value}>{t(`auditors.modes.${value}`)}</option>)}
            </select>
          </div>
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor={`${id}-secrets`}>{t("auditors.fields.secrets")}</Label>
            <select id={`${id}-secrets`} className={FIELD} value={form.secrets} onChange={(event) => patch({ secrets: event.target.value as AuditorForm["secrets"] })}>
              {AUDITOR_SECRETS_ACCESS.map((value) => <option key={value} value={value}>{t(`auditors.secrets.${value}`)}</option>)}
            </select>
          </div>
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor={`${id}-max`}>{t("auditors.fields.maxFindings")}</Label>
            <Input id={`${id}-max`} inputMode="numeric" value={form.maxFindings} aria-invalid={Boolean(errors.maxFindings) || undefined} aria-describedby={described(`${id}-max-hint`, errors.maxFindings && `${id}-max-error`)} onChange={(event) => patch({ maxFindings: event.target.value })} />
            <Hint id={`${id}-max-hint`}>{t("auditors.fields.maxFindingsHint", { max: AUDITOR_MAX_FINDINGS })}</Hint>
            <FieldError id={`${id}-max-error`} message={errorText(errors.maxFindings)} />
          </div>
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor={`${id}-weight`}>{t("auditors.fields.weight")}</Label>
            <Input id={`${id}-weight`} inputMode="decimal" value={form.weight} aria-invalid={Boolean(errors.weight) || undefined} aria-describedby={described(`${id}-weight-hint`, errors.weight && `${id}-weight-error`)} onChange={(event) => patch({ weight: event.target.value })} />
            <Hint id={`${id}-weight-hint`}>{t("auditors.fields.weightHint")}</Hint>
            <FieldError id={`${id}-weight-error`} message={errorText(errors.weight)} />
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Switch id={`${id}-scoring`} checked={form.scoring} disabled={fromStyle} onCheckedChange={(checked) => patch({ scoring: checked })} />
          <Label htmlFor={`${id}-scoring`}>{t("auditors.fields.scoring")}</Label>
        </div>
      </Fieldset>

      <div className="flex flex-wrap gap-2 border-t border-layer pt-4">
        <Button onClick={props.onSave} disabled={busy || !dirty || invalid}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : <Save className="mr-2 h-4 w-4" aria-hidden />}{t("auditors.actions.save")}
        </Button>
        <Button variant="outline" onClick={props.onDiscard} disabled={busy || !dirty}><Undo2 className="mr-2 h-4 w-4" aria-hidden />{t("auditors.actions.discard")}</Button>
      </div>
    </section>
  );
}
