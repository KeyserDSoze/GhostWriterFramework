import { AUDIT_CATEGORIES, type AuditCertainty, type AuditFindingStatus, type AuditSeverity, type AuditTarget, auditTargetHref, loadAuditReport, resolveAuditTarget, updateAuditFinding } from "@/narrarium/audit";
import { type AssistantActionProvenance, type AssistantMessage } from "@/assistant/store";
import { type BookEntry } from "@/types/settings";
import { auditRunBlocker } from "@/narrarium/auditAvailability";
import { resolveRepositoryHeadForMutation } from "@/repository/safeRepositoryMutation";
import { type PromptInput } from "./promptInput";
import { actionProvenance } from "./immediate";
import { chapterTargetResolution, paragraphTargetResolution, unresolvedTargetMessage } from "./targets";
import { makeAssistantMessage, mutationMessage } from "./messages";
import { routeChapterTarget } from "./feedbackRewrite";

export function auditTargetFromPrompt(input: PromptInput & { book: BookEntry }): AuditTarget | null {
  const lower = input.prompt.toLowerCase();
  const wantsParagraph = /\b(paragraph|paragrafo|scene|scena)\b/.test(lower);
  const wantsChapter = /\b(chapter|capitolo)\b/.test(lower);
  const wantsBook = /\b(book|libro)\b/.test(lower);
  const chapterResolution = chapterTargetResolution(input);
  const paragraphResolution = paragraphTargetResolution(input);

  if (wantsParagraph) {
    const resolved = paragraphResolution.value;
    return resolved ? { scope: "paragraph", bookId: input.book.id, chapterId: resolved.chapter.slug, paragraphNum: resolved.paragraph.number } : null;
  }
  if (wantsChapter) {
    const chapter = chapterResolution.value;
    return chapter ? { scope: "chapter", bookId: input.book.id, chapterId: chapter.slug } : null;
  }
  if (wantsBook) return { scope: "book", bookId: input.book.id };
  if (input.context.paragraph && input.context.chapter) {
    return { scope: "paragraph", bookId: input.book.id, chapterId: input.context.chapter.slug, paragraphNum: input.context.paragraph.number };
  }
  if (input.context.chapter) return { scope: "chapter", bookId: input.book.id, chapterId: input.context.chapter.slug };
  return { scope: "book", bookId: input.book.id };
}

export function auditFiltersFromPrompt(prompt: string): URLSearchParams {
  const lower = prompt.toLowerCase();
  const params = new URLSearchParams();
  const severityPatterns: Array<[AuditSeverity, RegExp]> = [
    ["critical", /\b(critical|critico|critica|critici|critiche)\b/],
    ["high", /\b(high|alto|alta|alti|alte)\b/],
    ["medium", /\b(medium|medio|media|medi|medie)\b/],
    ["low", /\b(low|basso|bassa|bassi|basse)\b/],
    ["informational", /\b(informational|informativo|informativa|informativi|informative)\b/],
  ];
  const certaintyPatterns: Array<[AuditCertainty, RegExp]> = [
    ["confirmed", /\b(confirmed|confermato|confermata|confermati|confermate)\b/],
    ["probable", /\b(probable|probabile|probabili)\b/],
    ["possible", /\b(possible|possibile|possibili)\b/],
    ["needs-context", /\b(needs context|richiede contesto|da contestualizzare)\b/],
  ];
  const severity = severityPatterns.find(([, pattern]) => pattern.test(lower))?.[0];
  const certainty = certaintyPatterns.find(([, pattern]) => pattern.test(lower))?.[0];
  if (severity) params.set("severity", severity);
  if (certainty) params.set("certainty", certainty);

  const status: AuditFindingStatus | undefined = /\b(false positive|falso positivo|falsa positiva)\b/.test(lower)
    ? "false-positive"
    : /\b(needs review|need review|da verificare|richiede revisione)\b/.test(lower)
      ? "needs-review"
      : /\b(resolved|risolto|risolta|risolti|risolte)\b/.test(lower)
        ? "resolved"
        : /\b(ignored|ignorato|ignorata|ignorati|ignorate)\b/.test(lower)
          ? "ignored"
          : /\b(open findings?|unresolved findings?|problemi aperti|segnalazioni aperte|stato aperto)\b/.test(lower)
            ? "open"
            : undefined;
  if (status) params.set("status", status);

  const categoryAliases: Partial<Record<(typeof AUDIT_CATEGORIES)[number], string[]>> = {
    character: ["character", "personaggio"],
    location: ["location", "luogo"],
    item: ["item", "oggetto"],
    faction: ["faction", "fazione"],
    secret: ["secret", "segreto"],
    plot: ["plot", "trama"],
    timeline: ["timeline"],
    terminology: ["terminology", "terminologia"],
    metadata: ["metadata", "metadati"],
  };
  const category = AUDIT_CATEGORIES.find((value) => [value.replace(/-/g, " "), ...(categoryAliases[value] ?? [])].some((alias) => lower.includes(alias)));
  if (category) params.set("category", category);
  return params;
}

export async function auditNavigationFromPrompt(input: PromptInput & { book: BookEntry; branch: string; token: string }, operation: "run" | "open" | "update" | "delete"): Promise<AssistantMessage> {
  const structure = input.context.structure;
  if (!structure && operation === "open") {
    const routeTarget = routeChapterTarget(input.context);
    const base = `/app/books/${input.book.id}`;
    const to = routeTarget?.paragraphNum
      ? `${base}/chapters/${routeTarget.chapterId}/paragraphs/${routeTarget.paragraphNum}/audit`
      : routeTarget ? `${base}/chapters/${routeTarget.chapterId}/audit` : `${base}/audit`;
    return { id: crypto.randomUUID(), role: "assistant", text: "Opening Audit.", action: { kind: "navigate", to, label: "Audit" } };
  }
  if (!structure) return makeAssistantMessage("assistant", "Open a book first so I can resolve the audit target.");
  const unresolved = unresolvedTargetMessage(input);
  if (unresolved) return unresolved;
  const target = auditTargetFromPrompt(input);
  if (!target) return makeAssistantMessage("assistant", "Open or name the chapter or paragraph whose audit you want to use.");
  let resolved;
  try {
    resolved = resolveAuditTarget(structure, target);
  } catch (error) {
    return makeAssistantMessage("assistant", `I could not resolve that audit target: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (operation === "run" || operation === "update") {
    const blocker = auditRunBlocker(input.book, input.settings);
    if (blocker === "disabled") {
      return {
        id: crypto.randomUUID(),
        role: "assistant",
        text: "Audit is disabled for this book. Enable it in the book settings before running or updating a report.",
        action: { kind: "navigate", to: `/app/books/${encodeURIComponent(input.book.id)}/settings`, label: "Book settings" },
      };
    }
    if (blocker === "missing-model") {
      return {
        id: crypto.randomUUID(),
        role: "assistant",
        text: "No executable AI model is configured for the Audit task. Add one in AI Integrations (or route the task in AI Router) before running the audit.",
        action: { kind: "navigate", to: "/app/settings/ai-integrations", label: "AI Integrations" },
      };
    }
  }
  if (operation === "delete" && !structure.auditFiles.some((file) => file.path === resolved.reportPath)) {
    return makeAssistantMessage("assistant", `There is no saved audit report for **${resolved.title}** to delete.`);
  }
  const params = operation === "open" ? auditFiltersFromPrompt(input.prompt) : new URLSearchParams();
  const query = params.toString();
  const href = `${auditTargetHref(structure, target)}${query ? `?${query}` : ""}`;
  const verb = operation === "delete" ? "Opening the audit for explicit deletion confirmation for" : operation === "open" ? "Opening the audit for" : operation === "update" ? "Opening the audit so you can explicitly update" : "Opening the audit so you can explicitly run";
  const toolId = operation === "run" ? "run-audit" : operation === "open" ? "open-audit" : operation === "update" ? "update-audit" : "delete-audit";
  if (operation === "open") {
    return { id: crypto.randomUUID(), role: "assistant", text: `${verb} **${resolved.title}**.`, action: { kind: "navigate", to: href, label: "Audit" } };
  }
  let provenance: AssistantActionProvenance;
  try {
    // The action is bound to the report it opens, read from the working copy: the audit of a book kept on this device, or offline, is prepared all the same.
    provenance = await actionProvenance(input, toolId, [resolved.reportPath]);
  } catch (error) {
    return makeAssistantMessage("assistant", `I could not prepare the audit action safely: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { id: crypto.randomUUID(), role: "assistant", text: `${verb} **${resolved.title}**.`, action: { ...provenance, kind: "navigate", to: href, label: "Audit" } };
}

export function auditFindingStatusFromPrompt(prompt: string): AuditFindingStatus | null {
  const lower = prompt.toLowerCase();
  if (/\b(false positive|falso positivo|falsa positiva)\b/.test(lower)) return "false-positive";
  if (/\b(needs review|need review|da verificare|richiede revisione)\b/.test(lower)) return "needs-review";
  if (/\b(resolved|risolto|risolta)\b/.test(lower)) return "resolved";
  if (/\b(ignored|ignorato|ignorata)\b/.test(lower)) return "ignored";
  if (/\b(open|aperto|aperta)\b/.test(lower)) return "open";
  return null;
}

export async function setAuditFindingStatusFromPrompt(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const structure = input.context.structure;
  if (!structure) return makeAssistantMessage("assistant", "Open a book first so I can resolve the audit report.");
  const unresolved = unresolvedTargetMessage(input);
  if (unresolved) return unresolved;
  const target = auditTargetFromPrompt(input);
  if (!target) return makeAssistantMessage("assistant", "Open or name the chapter or paragraph that owns the audit finding.");
  const findingId = input.prompt.match(/\baudit-[a-f0-9]{20}\b/i)?.[0].toLowerCase();
  if (!findingId) return makeAssistantMessage("assistant", "Include the complete finding ID, for example `audit-0123456789abcdef0123`. No finding was changed.");
  const status = auditFindingStatusFromPrompt(input.prompt);
  if (!status) return makeAssistantMessage("assistant", "Specify one status: open, resolved, ignored, false positive, or needs review. No finding was changed.");
  const expectedRemoteHeadSha = await resolveRepositoryHeadForMutation(input);
  let report;
  try {
    report = await loadAuditReport({ token: input.token, book: input.book, branch: input.branch, structure, target });
  } catch (error) {
    return makeAssistantMessage("assistant", `I could not safely load that audit report: ${error instanceof Error ? error.message : String(error)}. No finding was changed.`);
  }
  if (!report) return makeAssistantMessage("assistant", "No saved audit report exists for that target. No finding was changed.");
  if (!report.findings.some((finding) => finding.id === findingId)) {
    return makeAssistantMessage("assistant", `Finding \`${findingId}\` does not exist in the resolved report. No finding was changed.`);
  }
  await updateAuditFinding({ token: input.token, book: input.book, branch: input.branch, structure, target, findingId, status, expectedRemoteHeadSha, signal: input.signal });
  return mutationMessage(`Updated finding \`${findingId}\` to **${status}**.`, [resolveAuditTarget(structure, target).reportPath]);
}
