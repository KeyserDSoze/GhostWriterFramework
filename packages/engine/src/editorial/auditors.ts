import { auditorCapabilityOf } from "../ai/types.js";
import { loadEvaluationStyle } from "../book/context.js";
import { DEFAULT_EVALUATION_STYLE_ID, EVALUATION_GUIDELINES_FILE, EVALUATION_STYLES_DIRECTORY } from "../book/paths.js";
import type { BookStore } from "../book/store.js";
import { parseEvaluationStyle, type EvaluationStyle } from "../profiles/evaluation-style.js";
import { auditorFilePaths, builtinAuditors, mergeAuditors, parseAuditor, type AuditorContentType, type AuditorProfile, type AuditorScope } from "../quality/auditors.js";
import type { QualityFinding } from "../quality/findings.js";
import { auditorsWithEvaluationStyles } from "../quality/migration.js";
import { auditorPrompt, auditorTool, readAuditorReply } from "../quality/reply.js";
import { selectAuditors, type AuditorSelection } from "../quality/selection.js";
import type { EditorialMaterial } from "./material.js";
import { editorialPreset } from "./presets.js";
import { ideaFingerprintOf } from "./roles.js";
import type { EditorialAuditor } from "./steps.js";
import type { EditorialIdea, EditorialRunState } from "./types.js";

/**
 * The auditors of the Editorial Quality Engine (`quality/`) as the editorial loop calls them: the built-in ones (the Custodians included), the
 * author's account and the book's profiles (`auditors/<slug>.md`), and every evaluation style of the book as an auditor (A52: the main style as the
 * «editorial evaluation», each custom one as `auditor:evaluation-style:<slug>`; the selected one is on). Each is one call of its own with its
 * mandate, its evidence rule and its access to the secrets; its findings are anchored to the text under review (a quote that is not there becomes
 * general, never invented). An auditor never takes the place of a Guardian (B37): the auditors check, the Guardians take part.
 */

/** Every evaluation style of a book (the main one and those of `evaluation-styles/`), read as the files say, with the selected one's id. */
export async function loadBookEvaluationStyles(store: BookStore): Promise<{ styles: EvaluationStyle[]; selected: string | null }> {
  const selected = await loadEvaluationStyle(store);
  const paths = (await store.list()).map((entry) => entry.path);
  const styles: EvaluationStyle[] = [];
  const main = paths.includes(EVALUATION_GUIDELINES_FILE) ? await store.read(EVALUATION_GUIDELINES_FILE) : null;
  if (main) styles.push(parseEvaluationStyle(main.content, { path: EVALUATION_GUIDELINES_FILE, id: DEFAULT_EVALUATION_STYLE_ID }));
  for (const path of paths.filter((entry) => new RegExp(`^${EVALUATION_STYLES_DIRECTORY}/[A-Za-z0-9][A-Za-z0-9-]{0,79}\\.md$`).test(entry)).sort()) {
    const file = await store.read(path);
    if (file) styles.push(parseEvaluationStyle(file.content, { path, id: `evaluation-style:custom:${path.slice(EVALUATION_STYLES_DIRECTORY.length + 1, -3)}` }));
  }
  // The selected style as the book reads it (with the problem of a selection that cannot be read): it replaces its file's reading.
  if (selected) {
    const at = styles.findIndex((style) => (style.id ?? DEFAULT_EVALUATION_STYLE_ID) === (selected.id ?? DEFAULT_EVALUATION_STYLE_ID));
    if (at >= 0) styles[at] = selected;
    else styles.push(selected);
  }
  return { styles, selected: selected ? selected.id ?? DEFAULT_EVALUATION_STYLE_ID : null };
}

/** The auditors of a book: built-in, then the author's account, then the book's own files; every evaluation style as an auditor, the selected one on. */
export async function loadBookAuditors(store: BookStore, language: string, options: { account?: readonly AuditorProfile[] } = {}): Promise<AuditorProfile[]> {
  const paths = auditorFilePaths((await store.list()).map((entry) => entry.path));
  const files = (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
  const book = files.map((file) => parseAuditor(file.content, { path: file.path, hash: file.hash, source: "book" }));
  const merged = mergeAuditors({ builtins: builtinAuditors(language), account: options.account ?? [], book });
  const { styles, selected } = await loadBookEvaluationStyles(store);
  return styles.length ? auditorsWithEvaluationStyles(merged, styles, selected) : merged;
}

function scopeOf(state: EditorialRunState): AuditorScope {
  const kind = state.config.scope.kind;
  if (kind === "saga" || kind === "book" || kind === "chapter" || kind === "scene" || kind === "paragraph") return kind;
  return state.config.scope.chapter !== undefined ? "chapter" : "book";
}

function contentTypeOf(state: EditorialRunState): AuditorContentType {
  return editorialPreset(state.config.preset).contentType as AuditorContentType;
}

const SEVERITY: Record<QualityFinding["severity"], EditorialIdea["severity"]> = { critical: "critical", high: "major", medium: "major", low: "minor", informational: "minor" };

/** A finding of the quality engine as a finding of the loop (its quote as the evidence, its criteria and refs kept). */
function loopFinding(finding: QualityFinding, profile: AuditorProfile, stepKey: string, index: number): EditorialIdea {
  const title = finding.category ? `${finding.category}: ${finding.description.slice(0, 80)}` : finding.description.slice(0, 100);
  return {
    id: `${stepKey}#${index + 1}`,
    by: { role: "auditor", participant: profile.id, name: profile.name },
    title,
    idea: [finding.description, finding.correctionSuggestion ? `Suggestion: ${finding.correctionSuggestion}` : ""].filter(Boolean).join("\n"),
    why: finding.conflictExplanation ?? "",
    impact: "",
    refs: [...new Set([...finding.sources, ...finding.graphRefs])],
    kind: "finding",
    severity: SEVERITY[finding.severity],
    ...(finding.evidence ? { evidence: finding.evidence } : finding.anchor ? { evidence: finding.anchor.quote } : {}),
    fingerprint: ideaFingerprintOf(title, finding.description),
    quality: finding as unknown as Record<string, unknown>,
  };
}

/**
 * The auditors a run may call, keyed by the ids the run's configuration names (`auditor:<slug>`, `auditor:custom:<slug>` or the bare slug): only the
 * enabled ones without warnings that apply to the run's scope and content; the others are absent, and the step says it was skipped with the reason
 * (`editorialAuditorSkips`).
 */
export function editorialAuditors(profiles: readonly AuditorProfile[], state: EditorialRunState, material: Pick<EditorialMaterial, "visionText" | "language">): Map<string, EditorialAuditor> {
  const wanted = state.config.participants.auditors;
  if (!wanted.length) return new Map();
  const selection = runAuditorSelection(profiles, state);
  const map = new Map<string, EditorialAuditor>();
  for (const profile of selection.selected) {
    const prompt = auditorPrompt({ profile, target: state.config.scope.label, language: material.language, ...(material.visionText ? { constitution: material.visionText } : {}) });
    const auditor: EditorialAuditor = {
      id: profile.id,
      name: profile.name,
      capability: auditorCapabilityOf(profile.capability),
      system: `${prompt.system}\n\n${prompt.instructions}`,
      tool: auditorTool(profile),
      secrets: profile.secrets,
      read(json, input) {
        const reading = readAuditorReply(json, { profile, text: input.text, target: { bookId: "self", label: state.config.scope.label }, now: new Date(0).toISOString(), origin: { kind: "loop", runId: state.config.runId } });
        return {
          findings: reading.findings.map((finding, index) => loopFinding(finding, profile, input.stepKey, index)),
          proposals: reading.proposals.map((proposal, index) => ({
            id: `${input.stepKey}#p${index + 1}`,
            by: { role: "auditor" as const, participant: profile.id, name: profile.name },
            title: proposal.title,
            idea: proposal.idea,
            why: "",
            impact: "",
            refs: proposal.refs,
            kind: "idea" as const,
            fingerprint: ideaFingerprintOf(proposal.title, proposal.idea),
          })),
        };
      },
    };
    for (const key of new Set([profile.id, profile.slug, profile.id.replace(/^auditor:/, "")])) if (wanted.includes(key)) map.set(key, auditor);
  }
  return map;
}

/** The selection of the auditors a run names, with the reason of every one left out. */
function runAuditorSelection(profiles: readonly AuditorProfile[], state: EditorialRunState): AuditorSelection {
  const wanted = state.config.participants.auditors;
  return selectAuditors(profiles, { scope: scopeOf(state), contentType: contentTypeOf(state), mode: "loop", explicitIds: wanted.map((id) => (id.startsWith("auditor:") ? id : `auditor:${id}`)), maxCalls: wanted.length });
}

/**
 * Why each auditor a run names is not called, in words, keyed as the run names it (A42): unknown, off — an evaluation style that is not the book's
 * selected one says so —, a file with problems, not for this content.
 */
export function editorialAuditorSkips(profiles: readonly AuditorProfile[], state: EditorialRunState): Map<string, string> {
  const reasons = new Map<string, string>();
  if (!state.config.participants.auditors.length) return reasons;
  const selection = runAuditorSelection(profiles, state);
  for (const configured of state.config.participants.auditors) {
    const id = configured.startsWith("auditor:") ? configured : `auditor:${configured}`;
    const profile = profiles.find((entry) => entry.id === id || entry.slug === configured);
    const skip = selection.skipped.find((entry) => entry.id === (profile?.id ?? id));
    if (!skip) continue;
    const name = profile?.name ?? configured;
    const reason = skip.reason === "unknown"
      ? `There is no auditor «${configured}» in this book.`
      : skip.reason === "disabled"
        ? profile?.evaluationStyle && !profile.evaluationStyle.selected
          ? `The evaluation style «${name}» is not the book's selected style: select it to judge with it.`
          : `The auditor «${name}» is turned off.`
        : skip.reason === "invalid"
          ? `The auditor «${name}» has problems in its file: ${skip.detail ?? ""}`.trim()
          : skip.reason === "not_applicable"
            ? `The auditor «${name}» does not apply to this content.`
            : `The auditor «${name}» is not called (${skip.reason}).`;
    reasons.set(configured, reason);
  }
  return reasons;
}
