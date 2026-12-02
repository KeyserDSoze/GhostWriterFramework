import { useId, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Copy, ExternalLink, Loader2, RefreshCcw, RotateCcw, Save, Trash2, TriangleAlert, Undo2 } from "lucide-react";
import { RESEARCH_INTERNAL_KINDS, RESEARCH_MODES, RESEARCH_PROVIDER_IDS, RESEARCH_ROUTABLE_INTENTS, type EffectiveResearchPolicy, type ResearcherProfile } from "narrarium-engine";
import "@/i18n/researchers";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ResearchPolicyView } from "@/components/research/ResearchPolicyView";
import { validateResearcherForm, type ResearcherForm } from "@/research/researcherForm";
import type { ResearcherOriginKind } from "@/components/research/ResearcherList";

const FIELD = "h-10 w-full min-w-0 rounded-md border border-field bg-background px-3 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70";
const DEPTHS = ["low", "medium", "high"] as const;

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

/** A group of checkboxes for a list of values (modes, kinds of source, providers, the book's sources). */
function Checks<T extends string>({ legend, values, checked, label, onChange, hint }: { legend: string; values: readonly T[]; checked: readonly T[]; label: (value: T) => string; onChange: (next: T[]) => void; hint?: ReactNode }) {
  const id = useId();
  return (
    <fieldset className="min-w-0 space-y-2" aria-describedby={hint ? `${id}-hint` : undefined}>
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {values.map((value) => (
          <label key={value} className="flex min-h-9 min-w-0 items-start gap-2 rounded-lg border px-3 py-2 text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={checked.includes(value)} onChange={(event) => onChange(event.target.checked ? [...checked, value] : checked.filter((entry) => entry !== value))} />
            <span className="min-w-0 break-words">{label(value)}</span>
          </label>
        ))}
      </div>
      {hint ? <Hint id={`${id}-hint`}>{hint}</Hint> : null}
    </fieldset>
  );
}

export interface ResearcherEditorProps {
  profile: ResearcherProfile;
  form: ResearcherForm;
  origin: ResearcherOriginKind;
  /** What it can use in this browser, as the form is now. */
  policy: EffectiveResearchPolicy;
  dirty: boolean;
  busy: boolean;
  conflict: boolean;
  error?: string | null;
  canReset: boolean;
  onChange: (form: ResearcherForm) => void;
  onSave: () => void;
  onDiscard: () => void;
  onDuplicate: () => void;
  onReset: () => void;
  onDelete: () => void;
  onReload: () => void;
}

/**
 * The detail of a researcher: its name, mandate and fields, the modes it works in, the kinds of source and the providers it may use, whether it reads
 * result pages, the book's sources it may read and its access to the secrets, its depth and limits, its prompts, its AI Router task, whether it waits
 * for the author's authorisation, whether it is on — and what of all that it can use in this browser, with the reason for the rest.
 */
export function ResearcherEditor(props: ResearcherEditorProps) {
  const { profile, form, origin, policy, dirty, busy, conflict, error, canReset, onChange } = props;
  const { t } = useTranslation();
  const id = useId();
  const errors = validateResearcherForm(form);
  const invalid = Object.keys(errors).length > 0;
  const patch = (next: Partial<ResearcherForm>) => onChange({ ...form, ...next });
  const number = (key: keyof ResearcherForm, label: string, hint?: string) => (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={`${id}-${key}`}>{label}</Label>
      <Input id={`${id}-${key}`} inputMode="decimal" value={String(form[key])} aria-describedby={hint ? `${id}-${key}-hint` : undefined} onChange={(event) => patch({ [key]: event.target.value } as Partial<ResearcherForm>)} />
      {hint ? <Hint id={`${id}-${key}-hint`}>{hint}</Hint> : null}
    </div>
  );

  return (
    <section aria-label={t("researchers.editor")} className="min-w-0 space-y-5 rounded-2xl border border-layer bg-card p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 className="break-words text-xl font-semibold">{profile.name}</h2>
          <p className="break-all font-mono text-xs text-muted-foreground">{profile.id}</p>
          <div className="flex flex-wrap gap-1.5">
            <Badge variant="secondary">{t(`researchers.origin.${origin}`)}</Badge>
            {dirty ? <Badge variant="outline">{t("researchers.dirty")}</Badge> : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={props.onDuplicate} disabled={busy || dirty}><Copy className="mr-1.5 h-4 w-4" aria-hidden />{t("researchers.actions.duplicate")}</Button>
          {canReset ? <Button size="sm" variant="outline" onClick={props.onReset} disabled={busy}><RotateCcw className="mr-1.5 h-4 w-4" aria-hidden />{t("researchers.actions.reset")}</Button> : null}
          {origin === "own" || origin === "ownHere" ? <Button size="sm" variant="outline" onClick={props.onDelete} disabled={busy}><Trash2 className="mr-1.5 h-4 w-4 text-destructive" aria-hidden />{t("researchers.actions.delete")}</Button> : null}
        </div>
      </div>

      {conflict ? (
        <Alert role="alert">
          <TriangleAlert className="h-4 w-4" aria-hidden />
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <span>{t("researchers.errors.conflict")}</span>
            <Button size="sm" variant="outline" onClick={props.onReload}><RefreshCcw className="mr-1.5 h-4 w-4" aria-hidden />{t("researchers.retry")}</Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {error ? <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert> : null}
      {profile.warnings?.length ? (
        <Alert role="alert">
          <TriangleAlert className="h-4 w-4" aria-hidden />
          <AlertDescription>
            <p>{t("researchers.warnings")}</p>
            <ul className="mt-1 list-disc pl-5">{profile.warnings.map((warning) => <li key={warning} className="break-words">{warning}</li>)}</ul>
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="flex items-center gap-3">
        <Switch id={`${id}-enabled`} checked={form.enabled} onCheckedChange={(checked) => patch({ enabled: checked })} />
        <Label htmlFor={`${id}-enabled`}>{t("researchers.fields.enabled")}</Label>
      </div>

      <Fieldset legend={t("researchers.sections.identity")}>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-name`}>{t("researchers.fields.name")}</Label>
          <Input id={`${id}-name`} value={form.name} aria-invalid={errors.name ? true : undefined} aria-describedby={errors.name ? `${id}-name-error` : undefined} onChange={(event) => patch({ name: event.target.value })} />
          {errors.name ? <p id={`${id}-name-error`} className="text-xs font-medium text-destructive">{t(`researchers.errors.${errors.name}`)}</p> : null}
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-description`}>{t("researchers.fields.description")}</Label>
          <AutoTextarea id={`${id}-description`} value={form.description} minRows={2} className="text-sm leading-6" onChange={(event) => patch({ description: event.target.value })} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-mandate`}>{t("researchers.fields.mandate")}</Label>
          <AutoTextarea id={`${id}-mandate`} value={form.mandate} minRows={4} maxHeight={480} className="text-sm leading-6" aria-describedby={`${id}-mandate-hint`} onChange={(event) => patch({ mandate: event.target.value })} />
          <Hint id={`${id}-mandate-hint`}>{t("researchers.fields.mandateHint")}</Hint>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-domains`}>{t("researchers.fields.domains")}</Label>
          <Input id={`${id}-domains`} value={form.domains} aria-describedby={`${id}-domains-hint`} onChange={(event) => patch({ domains: event.target.value })} />
          <Hint id={`${id}-domains-hint`}>{t("researchers.fields.domainsHint")}</Hint>
        </div>
      </Fieldset>

      <Fieldset legend={t("researchers.sections.modes")}>
        <Checks legend={t("researchers.fields.modes")} values={RESEARCH_MODES} checked={form.modes} label={(mode) => `${t(`researchers.modes.${mode}`)} — ${t(`researchers.modeHelp.${mode}`)}`} onChange={(modes) => patch({ modes })} />
        {errors.modes ? <p className="text-xs font-medium text-destructive">{t(`researchers.errors.${errors.modes}`)}</p> : null}
        <div className="grid min-w-0 gap-1.5 sm:max-w-sm">
          <Label htmlFor={`${id}-default-mode`}>{t("researchers.fields.defaultMode")}</Label>
          <select id={`${id}-default-mode`} className={FIELD} value={form.defaultMode} onChange={(event) => patch({ defaultMode: event.target.value as ResearcherForm["defaultMode"] })}>
            {(form.modes.length ? form.modes : RESEARCH_MODES).map((mode) => <option key={mode} value={mode}>{t(`researchers.modes.${mode}`)}</option>)}
          </select>
        </div>
      </Fieldset>

      <Fieldset legend={t("researchers.sections.sources")}>
        <Checks legend={t("researchers.fields.intents")} values={RESEARCH_ROUTABLE_INTENTS} checked={form.intents} label={(intent) => t(`researchers.intents.${intent}`)} onChange={(intents) => patch({ intents })} />
        <Checks legend={t("researchers.fields.providers")} values={RESEARCH_PROVIDER_IDS} checked={form.providers} label={(provider) => t(`researchers.providers.${provider}`)} onChange={(providers) => patch({ providers })} hint={t("researchers.fields.providersHint")} />
        <label className="flex min-h-9 items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={form.fetchPages} onChange={(event) => patch({ fetchPages: event.target.checked })} />
          <span>{t("researchers.fields.fetchPages")}</span>
        </label>
      </Fieldset>

      <Fieldset legend={t("researchers.sections.book")}>
        <Checks legend={t("researchers.fields.internalSources")} values={RESEARCH_INTERNAL_KINDS} checked={form.internalSources} label={(kind) => t(`researchers.internal.${kind}`)} onChange={(internalSources) => patch({ internalSources })} hint={t("researchers.fields.internalHint")} />
        <div className="grid min-w-0 gap-1.5 sm:max-w-sm">
          <Label htmlFor={`${id}-secrets`}>{t("researchers.fields.secrets")}</Label>
          <select id={`${id}-secrets`} className={FIELD} value={form.secrets} onChange={(event) => patch({ secrets: event.target.value as ResearcherForm["secrets"] })}>
            <option value="never">{t("researchers.fields.secretsNever")}</option>
            <option value="author">{t("researchers.fields.secretsAuthor")}</option>
          </select>
        </div>
      </Fieldset>

      <Fieldset legend={t("researchers.sections.limits")}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor={`${id}-depth`}>{t("researchers.fields.depth")}</Label>
            <select id={`${id}-depth`} className={FIELD} value={form.depth} onChange={(event) => patch({ depth: event.target.value as ResearcherForm["depth"] })}>
              {DEPTHS.map((depth) => <option key={depth} value={depth}>{t(`researchers.depthLevel.${depth}`)}</option>)}
            </select>
          </div>
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor={`${id}-max-depth`}>{t("researchers.fields.maxDepth")}</Label>
            <select id={`${id}-max-depth`} className={FIELD} value={form.maxDepth} onChange={(event) => patch({ maxDepth: event.target.value as ResearcherForm["maxDepth"] })}>
              {DEPTHS.map((depth) => <option key={depth} value={depth}>{t(`researchers.depthLevel.${depth}`)}</option>)}
            </select>
          </div>
          {number("maxQueries", t("researchers.fields.maxQueries"))}
          {number("maxResultsPerQuery", t("researchers.fields.maxResultsPerQuery"))}
          {number("maxSources", t("researchers.fields.maxSources"))}
          {number("maxFetches", t("researchers.fields.maxFetches"))}
          {number("maxCalls", t("researchers.fields.maxCalls"))}
          {number("maxCost", t("researchers.fields.maxCost"), t("researchers.fields.maxCostHint"))}
          {number("timeoutSeconds", t("researchers.fields.timeout"))}
          {number("providerTimeoutSeconds", t("researchers.fields.providerTimeout"))}
        </div>
      </Fieldset>

      <Fieldset legend={t("researchers.sections.prompts")}>
        <Hint id={`${id}-prompts-hint`}>{t("researchers.fields.promptsHint")}</Hint>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-planning`}>{t("researchers.fields.planningPrompt")}</Label>
          <AutoTextarea id={`${id}-planning`} value={form.planningPrompt} minRows={2} className="text-sm leading-6" aria-describedby={`${id}-prompts-hint`} onChange={(event) => patch({ planningPrompt: event.target.value })} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-synthesis`}>{t("researchers.fields.synthesisPrompt")}</Label>
          <AutoTextarea id={`${id}-synthesis`} value={form.synthesisPrompt} minRows={2} className="text-sm leading-6" aria-describedby={`${id}-prompts-hint`} onChange={(event) => patch({ synthesisPrompt: event.target.value })} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor={`${id}-capability`}>{t("researchers.fields.capability")}</Label>
            <Input id={`${id}-capability`} value={form.capability} className="font-mono text-sm" aria-describedby={`${id}-capability-hint`} onChange={(event) => patch({ capability: event.target.value })} />
            <Hint id={`${id}-capability-hint`}>{t("researchers.fields.capabilityHint")}</Hint>
            <Link to="/app/settings/ai-router" className="inline-flex min-h-9 items-center gap-1 text-sm underline underline-offset-4"><ExternalLink className="h-3.5 w-3.5" aria-hidden />{t("researchers.fields.openRouter")}</Link>
          </div>
          <div className="grid min-w-0 content-start gap-1.5">
            <Label htmlFor={`${id}-approval`}>{t("researchers.fields.approval")}</Label>
            <select id={`${id}-approval`} className={FIELD} value={form.approval} onChange={(event) => patch({ approval: event.target.value as ResearcherForm["approval"] })}>
              <option value="never">{t("researchers.fields.approvalNever")}</option>
              <option value="always">{t("researchers.fields.approvalAlways")}</option>
            </select>
          </div>
        </div>
      </Fieldset>

      <ResearchPolicyView policy={policy} />

      <div className="flex flex-wrap gap-2 border-t border-layer pt-4">
        <Button onClick={props.onSave} disabled={busy || !dirty || invalid}>{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden /> : <Save className="mr-1.5 h-4 w-4" aria-hidden />}{t("researchers.actions.save")}</Button>
        <Button variant="outline" onClick={props.onDiscard} disabled={busy || !dirty}><Undo2 className="mr-1.5 h-4 w-4" aria-hidden />{t("researchers.actions.discard")}</Button>
      </div>
    </section>
  );
}
