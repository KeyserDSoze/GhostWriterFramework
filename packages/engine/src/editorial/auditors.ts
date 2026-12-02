import { auditorCapabilityOf } from "../ai/types.js";
import { loadEvaluationStyle } from "../book/context.js";
import type { BookStore } from "../book/store.js";
import { auditorFilePaths, builtinAuditors, mergeAuditors, parseAuditor, type AuditorContentType, type AuditorProfile, type AuditorScope } from "../quality/auditors.js";
import type { QualityFinding } from "../quality/findings.js";
import { auditorsWithEvaluationStyles } from "../quality/migration.js";
import { auditorPrompt, auditorTool, readAuditorReply } from "../quality/reply.js";
import { selectAuditors } from "../quality/selection.js";
import type { EditorialMaterial } from "./material.js";
import type { EditorialPlannerContext } from "./planner.js";
import { editorialPreset } from "./presets.js";
import { ideaFingerprintOf } from "./roles.js";
import type { EditorialAuditor } from "./steps.js";
import type { EditorialIdea, EditorialRunState } from "./types.js";

/**
 * The auditors of the Editorial Quality Engine (`quality/`) as the editorial loop calls them: the built-in ones (the Custodians included), the
 * author's account and the book's profiles (`auditors/<slug>.md`), and the book's evaluation style as the «editorial evaluation» auditor. Each is
 * one call of its own with its mandate, its evidence rule and its access to the secrets; its findings are anchored to the text under review (a
 * quote that is not there becomes general, never invented). A sentinel whose job a selected auditor does is not called twice.
 */

/** The auditors of a book: built-in, then the author's account, then the book's own files; the evaluation style in place of the editorial evaluation. */
export async function loadBookAuditors(store: BookStore, language: string, options: { account?: readonly AuditorProfile[] } = {}): Promise<AuditorProfile[]> {
  const paths = auditorFilePaths((await store.list()).map((entry) => entry.path));
  const files = (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
  const book = files.map((file) => parseAuditor(file.content, { path: file.path, hash: file.hash, source: "book" }));
  const merged = mergeAuditors({ builtins: builtinAuditors(language), account: options.account ?? [], book });
  const style = await loadEvaluationStyle(store);
  return style ? auditorsWithEvaluationStyles(merged, [style], style.id) : merged;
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
 * enabled ones without warnings that apply to the run's scope and content; the others are absent, and the step says it was skipped with the reason.
 */
export function editorialAuditors(profiles: readonly AuditorProfile[], state: EditorialRunState, material: Pick<EditorialMaterial, "visionText" | "language">): Map<string, EditorialAuditor> {
  const wanted = state.config.participants.auditors;
  if (!wanted.length) return new Map();
  const selection = selectAuditors(profiles, { scope: scopeOf(state), contentType: contentTypeOf(state), mode: "loop", explicitIds: wanted.map((id) => (id.startsWith("auditor:") ? id : `auditor:${id}`)), maxCalls: wanted.length });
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

/** What the planner must know of the auditors: the sentinels whose job a selected auditor does (keyed as the run names the auditor). */
export function auditorPlannerContext(profiles: readonly AuditorProfile[], state: EditorialRunState): EditorialPlannerContext {
  const covered = new Map<string, string>();
  for (const configured of state.config.participants.auditors) {
    const id = configured.startsWith("auditor:") ? configured : `auditor:${configured}`;
    const profile = profiles.find((entry) => entry.id === id || entry.slug === configured);
    if (!profile || !profile.enabled || profile.warnings?.length) continue;
    for (const slug of profile.covers ?? []) if (!covered.has(slug)) covered.set(slug, configured);
  }
  return covered.size ? { covered } : {};
}
