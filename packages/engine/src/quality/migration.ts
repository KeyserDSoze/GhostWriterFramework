import { slugify } from "narrarium/slug";
import { DEFAULT_EVALUATION_STYLE_ID } from "../book/paths.js";
import type { EvaluationStyle } from "../profiles/evaluation-style.js";
import { builtinAuditors, type AuditorCriterion, type AuditorProfile } from "./auditors.js";
import { hashNumber } from "./util.js";

/**
 * The legacy evaluation styles (`evaluation-guidelines.md` and `evaluation-styles/<slug>.md`, selected by `evaluation_style` of `book.md`) as the
 * «editorial evaluation» auditor, without moving or rewriting any file: each style becomes an auditor that carries its title, its criteria and its body (the
 * critical method and the severity, as `methodology`), on the settings of the built-in editorial-evaluation auditor (or of the book's change of it). The
 * main style is the book's `auditor:editorial-evaluation`; a custom style is `auditor:evaluation-style:<slug>`, which no auditor file can be. Only the
 * selected style runs. A style with warnings makes an auditor with warnings, which is never run, as the autopilot never judges with such a style.
 */

export const EDITORIAL_EVALUATION_AUDITOR_ID = "auditor:editorial-evaluation";

/** The id of the auditor of an evaluation style: `auditor:editorial-evaluation` for the main one, `auditor:evaluation-style:<slug>` for a custom one. */
export function evaluationStyleAuditorId(styleId?: string | null): string {
  const id = (styleId ?? "").trim();
  if (!id || id === DEFAULT_EVALUATION_STYLE_ID) return EDITORIAL_EVALUATION_AUDITOR_ID;
  const custom = /^evaluation-style:custom:([A-Za-z0-9][A-Za-z0-9-]{0,79})$/.exec(id);
  const slug = custom ? custom[1].toLowerCase() : slugify(id).slice(0, 80) || "style";
  return `auditor:evaluation-style:${slug}`;
}

function editorialTemplate(language?: string): AuditorProfile {
  return builtinAuditors(language).find((profile) => profile.id === EDITORIAL_EVALUATION_AUDITOR_ID)!;
}

/**
 * The editorial-evaluation auditor of an evaluation style: the style's title as its name, its criteria as they are (each criterion's key as its id and
 * name, its description), the critical-evaluation criterion when the style has a method, and the style's body, untouched, as its methodology. The rest
 * comes from `template` (the built-in editorial-evaluation auditor by default). It is enabled when `selected` (the default) and the template is. Its version
 * is derived from the content of the style, so that a change of the style makes the findings of the old one stale.
 */
export function evaluationStyleAuditor(style: EvaluationStyle, options: { id?: string; selected?: boolean; template?: AuditorProfile; language?: string } = {}): AuditorProfile {
  const template = options.template ?? editorialTemplate(options.language);
  const styleId = style.id ?? DEFAULT_EVALUATION_STYLE_ID;
  const id = options.id ?? evaluationStyleAuditorId(styleId);
  const selected = options.selected ?? true;
  const criteria: AuditorCriterion[] = style.criteria.map((criterion) => ({ id: criterion.name, name: criterion.name, description: criterion.description }));
  const critical = style.criticalEvaluation;
  if (style.body.trim() && critical?.name && !criteria.some((criterion) => criterion.id === critical.name)) criteria.push({ id: critical.name, name: critical.name, description: critical.description });
  const version = hashNumber(JSON.stringify([template.version, template.mandate, style.title, style.criteria, critical?.description ?? "", style.body]));
  const { fields: _fields, hash: _hash, ...settings } = template;
  return {
    ...settings,
    id,
    slug: id === EDITORIAL_EVALUATION_AUDITOR_ID ? "editorial-evaluation" : id.replace(/^auditor:evaluation-style:/, "evaluation-style-"),
    version,
    name: style.title.trim() || template.name,
    criteria,
    categories: [...template.categories],
    methodology: style.body,
    scoring: true,
    enabled: template.enabled && selected,
    builtin: id === EDITORIAL_EVALUATION_AUDITOR_ID,
    source: "evaluation-style",
    path: style.path,
    warnings: [...new Set([...(template.evaluationStyle ? [] : template.warnings ?? []), ...style.warnings])],
    evaluationStyle: { id: styleId, path: style.path, selected },
  };
}

/**
 * The auditors with the book's evaluation styles in place of the built-in editorial-evaluation auditor, where it was: one auditor for each style, in the
 * order given, the selected one (`selectedStyleId`, else the main style, else the first) enabled as the editorial evaluation is, the others disabled.
 * The settings of the editorial evaluation (a book's change of it included) are kept for every style. Without styles the auditors are as they were. It
 * reads nothing and writes nothing: the files of the styles stay where they are, as they are.
 */
export function auditorsWithEvaluationStyles(profiles: readonly AuditorProfile[], styles: readonly EvaluationStyle[], selectedStyleId?: string | null): AuditorProfile[] {
  if (!styles.length) return [...profiles];
  const isEditorial = (profile: AuditorProfile) => profile.id === EDITORIAL_EVALUATION_AUDITOR_ID || Boolean(profile.evaluationStyle);
  const at = profiles.findIndex(isEditorial);
  const mapped = profiles.filter((profile) => profile.evaluationStyle);
  const own = profiles.find((profile) => profile.id === EDITORIAL_EVALUATION_AUDITOR_ID && !profile.evaluationStyle);
  let template: AuditorProfile;
  if (own) template = own;
  else if (mapped.length) {
    // Mapped before: the settings are those of every mapped auditor; it was on when one of them is.
    const first = mapped[0];
    const firstStyle = styles.find((style) => (style.id ?? DEFAULT_EVALUATION_STYLE_ID) === first.evaluationStyle!.id);
    const styleWarnings = new Set(firstStyle?.warnings ?? []);
    template = { ...first, enabled: mapped.some((profile) => profile.enabled), warnings: (first.warnings ?? []).filter((warning) => !styleWarnings.has(warning)), evaluationStyle: undefined };
  } else template = editorialTemplate(profiles[0]?.language);
  const key = (style: EvaluationStyle) => style.id ?? DEFAULT_EVALUATION_STYLE_ID;
  const wanted = selectedStyleId?.trim() || DEFAULT_EVALUATION_STYLE_ID;
  const chosen = styles.find((style) => key(style) === wanted) ?? styles.find((style) => key(style) === DEFAULT_EVALUATION_STYLE_ID) ?? styles[0];
  const evaluations = styles.map((style) => evaluationStyleAuditor(style, { selected: style === chosen, template }));
  const rest = profiles.filter((profile) => !isEditorial(profile));
  const position = at < 0 ? rest.length : profiles.slice(0, at).filter((profile) => !isEditorial(profile)).length;
  return [...rest.slice(0, position), ...evaluations, ...rest.slice(position)];
}
