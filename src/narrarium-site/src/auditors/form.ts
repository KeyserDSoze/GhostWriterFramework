import {
  AUDITOR_MAX_FINDINGS,
  slugifyAny,
  type AuditorContentType,
  type AuditorCriterion,
  type AuditorEvidence,
  type AuditorMode,
  type AuditorProfile,
  type AuditorScope,
  type AuditorSecretsAccess,
  type QualitySeverity,
} from "narrarium-engine";

/**
 * The form of the Auditors page: every field of a profile as the author types it (lists as text separated by commas, numbers as text, so that a value
 * being typed is never thrown away), turned back into a profile for the engine to write. What a field cannot be is said next to it, and the profile is
 * not saved while it is so.
 */

export interface AuditorForm {
  name: string;
  description: string;
  mandate: string;
  methodology: string;
  categories: string;
  criteria: AuditorCriterion[];
  evidence: AuditorEvidence;
  severity: QualitySeverity;
  /** "" for never. */
  blockingFrom: QualitySeverity | "";
  blocking: boolean;
  scopes: AuditorScope[];
  contentTypes: AuditorContentType[];
  standalone: boolean;
  loop: boolean;
  genres: string;
  order: string;
  mode: AuditorMode;
  maxFindings: string;
  secrets: AuditorSecretsAccess;
  scoring: boolean;
  weight: string;
  enabled: boolean;
}

export type AuditorFormField = "name" | "scopes" | "contentTypes" | "maxFindings" | "weight" | "order";
export type AuditorFormErrors = Partial<Record<AuditorFormField, string>>;

const list = (values: readonly string[] | undefined) => (values ?? []).join(", ");

export function formOf(profile: AuditorProfile): AuditorForm {
  return {
    name: profile.name,
    description: profile.description,
    mandate: profile.mandate,
    methodology: profile.methodology,
    categories: list(profile.categories),
    criteria: profile.criteria.map((criterion) => ({ ...criterion })),
    evidence: profile.evidence,
    severity: profile.severity.default,
    blockingFrom: profile.severity.blockingFrom ?? "",
    blocking: profile.blocking,
    scopes: [...profile.scopes],
    contentTypes: [...profile.contentTypes],
    standalone: profile.activation.standalone,
    loop: profile.activation.loop,
    genres: list(profile.genres),
    order: String(profile.order),
    mode: profile.mode,
    maxFindings: String(profile.maxFindings),
    secrets: profile.secrets,
    scoring: profile.scoring,
    weight: profile.weight === undefined ? "" : String(profile.weight),
    enabled: profile.enabled,
  };
}

const items = (text: string) => text.split(",").map((entry) => entry.trim()).filter(Boolean);
const number = (text: string) => (text.trim() === "" ? Number.NaN : Number(text.trim().replace(",", ".")));

/** The error key (in `auditors.errors`) of each field that cannot be saved as it is. */
export function validateForm(form: AuditorForm): AuditorFormErrors {
  const errors: AuditorFormErrors = {};
  if (!form.name.trim()) errors.name = "nameRequired";
  if (!form.scopes.length) errors.scopes = "scopesRequired";
  if (!form.contentTypes.length) errors.contentTypes = "contentTypesRequired";
  const max = number(form.maxFindings);
  if (!Number.isInteger(max) || max < 1 || max > AUDITOR_MAX_FINDINGS) errors.maxFindings = "maxFindings";
  if (form.weight.trim() && !(number(form.weight) > 0)) errors.weight = "weight";
  if (!Number.isFinite(number(form.order))) errors.order = "order";
  return errors;
}

/** The profile the form makes over the one it was opened from: what the form does not show (its id, its version, its keys of a newer app) is kept. */
export function profileOf(form: AuditorForm, base: AuditorProfile): AuditorProfile {
  const weight = number(form.weight);
  const genres = items(form.genres);
  const criteria = form.criteria
    .map((criterion) => ({ id: (criterion.id.trim() || slugifyAny(criterion.name, "criterion", true)).slice(0, 80), name: criterion.name.trim(), description: criterion.description.trim() }))
    .filter((criterion) => criterion.name || criterion.description);
  const next: AuditorProfile = {
    ...base,
    name: form.name.trim(),
    description: form.description.trim(),
    mandate: form.mandate.trim(),
    methodology: form.methodology.trim(),
    categories: [...new Set(items(form.categories).map((category) => category.toLowerCase().replace(/[\s_]+/g, "-")))],
    criteria: criteria.map((criterion) => ({ ...criterion, name: criterion.name || criterion.id })),
    evidence: form.evidence,
    severity: { default: form.severity, ...(form.blockingFrom ? { blockingFrom: form.blockingFrom } : {}) },
    blocking: form.blocking,
    scopes: [...form.scopes],
    contentTypes: [...form.contentTypes],
    activation: { standalone: form.standalone, loop: form.loop },
    mode: form.mode,
    maxFindings: number(form.maxFindings),
    secrets: form.secrets,
    scoring: form.scoring,
    order: number(form.order),
    enabled: form.enabled,
  };
  if (form.weight.trim() && weight > 0) next.weight = weight;
  else delete next.weight;
  if (genres.length) next.genres = genres;
  else delete next.genres;
  return next;
}

export function sameForm(left: AuditorForm, right: AuditorForm): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
