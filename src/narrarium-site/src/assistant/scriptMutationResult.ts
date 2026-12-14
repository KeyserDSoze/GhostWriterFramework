import type { CanonicalScriptMutationResult } from "@/narrarium/canonicalScriptMutationPlan";

export function describeCopilotScriptCreation(input: { title: string; chapterSlug: string; scriptPath: string; result: CanonicalScriptMutationResult; t: (key: string, vars?: Record<string, unknown>) => string }): string {
  const { t } = input;
  const summary = input.result.changedPaths.includes(input.scriptPath)
    ? t("script.created", { title: input.title, chapter: input.chapterSlug })
    : input.result.changedPaths.includes("state/script-ledger.md")
      ? t("script.repaired", { path: input.scriptPath })
      : t("script.current", { path: input.scriptPath });
  const warnings = input.result.checks.filter((check) => check.severity === "warning").map((check) => `${check.path}${check.line ? `:${check.line}` : ""}: ${check.message}`);
  return `${summary}${warnings.length ? `\n\n${t("script.warnings")}\n${warnings.map((warning) => `- ${warning}`).join("\n")}` : ""}`;
}
