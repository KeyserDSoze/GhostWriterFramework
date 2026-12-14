import i18n from "@/i18n";
import "@/i18n/copilotScopes";
import type { AppSettings } from "@/types/settings";
import { ensureBuiltinCopilotToolsRegistered } from "@/assistant/tools/builtinTools";
import { localizeCopilotToolArea, localizeCopilotToolText, localizeCopilotToolsLabel } from "@/assistant/tools/presentation";
import { copilotToolRegistry, isCopilotToolEnabled } from "@/assistant/tools/registry";
import type { AssistantMessage } from "@/assistant/store";
import { isExplicitNavigationPrompt, isHowToQuestion, isReaderEvaluationsNavigationPrompt, matchesToolKeyword } from "@/assistant/orchestratorRules";
import { classifyMutationIntent, mentionsMutationVerb, type MutationIntent } from "@/assistant/mutationIntent";
import type { CopilotToolContractResult } from "@/assistant/tools/runtimeContract";
import { capabilitiesAnswer, type Translate } from "@/assistant/scopes/describe";
import { asksForAllTools, helpQuestionLanguage, isScopeHelpQuestion } from "@/assistant/scopes/helpQuestion";
import type { ScopeDefinition } from "@/assistant/scopes/types";

export { isScopeHelpQuestion };

export interface OrchestratorToolContext {
  prompt: string;
  lowered: string;
  settings: AppSettings;
  spokenMode?: boolean;
  evaluateContract?: (tool: ReturnType<typeof copilotToolRegistry.list>[number]) => CopilotToolContractResult;
}

export type OrchestratorHandler = () => Promise<AssistantMessage>;
export type OrchestratorHandlerMap = Record<string, OrchestratorHandler>;

export interface OrchestratorToolMatch {
  toolId: string;
  handlerId: string;
  enabled: boolean;
  mutationIntent?: MutationIntent;
  missingRequirements: string[];
}


type CatalogueTools = ReturnType<typeof copilotToolRegistry.list>;

function availableCatalogueTools(settings: AppSettings, availableHandlerIds: ReadonlySet<string>, evaluateContract?: OrchestratorToolContext["evaluateContract"]): CatalogueTools {
  ensureBuiltinCopilotToolsRegistered();
  return copilotToolRegistry.list().filter((tool) => (
    isCopilotToolEnabled(settings, tool)
    && Boolean(tool.handlerId)
    && availableHandlerIds.has(tool.handlerId!)
    && (!evaluateContract || evaluateContract(tool).available)
  ));
}

function groupedByArea(tools: CatalogueTools, language: "it" | "en"): Map<string, string[]> {
  const grouped = new Map<string, string[]>();
  for (const tool of tools) {
    const area = localizeCopilotToolArea(tool.area, language);
    const name = localizeCopilotToolText(tool, "name", language);
    const description = localizeCopilotToolText(tool, "description", language);
    grouped.set(area, [...(grouped.get(area) ?? []), `- ${name}: ${description}`]);
  }
  return grouped;
}

function listOfTools(grouped: Map<string, string[]>, language: "it" | "en"): string {
  const sections = [...grouped.entries()].map(([area, lines]) => `**${area}**\n${lines.join("\n")}`).join("\n\n");
  return `${localizeCopilotToolsLabel("capabilitiesIntro", language, "I can help with these tool groups right now:")}\n\n${sections}`;
}

/** Every tool of the catalogue that is on now, grouped by area: what the Copilot can do everywhere in the book. */
export function buildCapabilitiesMessage(prompt: string, settings: AppSettings, availableHandlerIds: ReadonlySet<string>, evaluateContract?: OrchestratorToolContext["evaluateContract"]): AssistantMessage {
  const language = helpQuestionLanguage(prompt, settings.ui.language === "it" ? "it" : "en");
  const grouped = groupedByArea(availableCatalogueTools(settings, availableHandlerIds, evaluateContract), language);
  return { id: crypto.randomUUID(), role: "assistant", text: listOfTools(grouped, language) };
}

/**
 * The answer to «what can I do with you?»: what the Copilot is for on this page (its scope), then, last, what it can do everywhere in the book (the tool groups of
 * the catalogue that are on now; the whole list when the author asked for the tools themselves). No model is called.
 */
export function buildScopeHelpMessage(prompt: string, settings: AppSettings, availableHandlerIds: ReadonlySet<string>, scope: ScopeDefinition, hasBook: boolean, evaluateContract?: OrchestratorToolContext["evaluateContract"]): AssistantMessage {
  const language = helpQuestionLanguage(prompt, settings.ui.language === "it" ? "it" : "en");
  const t: Translate = (key, vars) => i18n.getFixedT(language)(key, vars) as string;
  const tools = availableCatalogueTools(settings, availableHandlerIds, evaluateContract);
  const grouped = groupedByArea(tools, language);
  const everywhere = hasBook && tools.length ? t("copilotScopes.help.everywhere", { areas: [...grouped.keys()].join(", "), count: tools.length }) : "";
  const editPage = copilotToolRegistry.get("edit-page");
  const availability = {
    hasBook,
    pageEditsEnabled: Boolean(editPage && isCopilotToolEnabled(settings, editPage)),
    toolEnabled: (id: string) => tools.some((tool) => tool.id === id),
  };
  const text = [capabilitiesAnswer(scope, t, availability, everywhere), asksForAllTools(prompt) && tools.length ? listOfTools(grouped, language) : ""].filter(Boolean).join("\n\n");
  return { id: crypto.randomUUID(), role: "assistant", text };
}

export function chooseToolHandlerId(context: OrchestratorToolContext, availableHandlerIds: Set<string>): string | null {
  const match = chooseToolMatch(context, availableHandlerIds);
  return match?.enabled && (!match.mutationIntent || match.mutationIntent === "positive") ? match.handlerId : null;
}

export function chooseToolMatch(context: OrchestratorToolContext, availableHandlerIds: Set<string>): OrchestratorToolMatch | null {
  ensureBuiltinCopilotToolsRegistered();
  const prompt = context.lowered;
  // A question of how to do something names what the author wants to learn («creare», «ricerca», «open»…): no tool is chosen by those words.
  if (isHowToQuestion(context.prompt)) return null;
  if (isReaderEvaluationsNavigationPrompt(prompt) && availableHandlerIds.has("open-reader-evaluations")) {
    const tool = copilotToolRegistry.get("open-reader-evaluations");
    if (tool?.handlerId) return { toolId: tool.id, handlerId: tool.handlerId, enabled: isCopilotToolEnabled(context.settings, tool), missingRequirements: context.evaluateContract?.(tool).missing ?? [] };
  }
  const explicitToolId = explicitIntentToolId(prompt);
  if (explicitToolId) {
    const tool = copilotToolRegistry.get(explicitToolId);
    if (tool?.handlerId && availableHandlerIds.has(tool.handlerId)) {
      return {
        toolId: tool.id,
        handlerId: tool.handlerId,
        enabled: isCopilotToolEnabled(context.settings, tool),
        missingRequirements: context.evaluateContract?.(tool).missing ?? [],
        mutationIntent: tool.mutatesData ? classifyMutationIntent(prompt, tool.id) : undefined,
      };
    }
  }
  let best: { tool: ReturnType<typeof copilotToolRegistry.list>[number]; score: number } | null = null;
  for (const tool of copilotToolRegistry.list()) {
    if (!tool.handlerId || !availableHandlerIds.has(tool.handlerId)) continue;
    // Destination words such as "chapter" or "research" are also common in
    // editorial questions. Navigation must be explicit, otherwise a question
    // is intercepted before it reaches the configured AI router.
    if (tool.handlerId === "navigate" && !isExplicitNavigationPrompt(prompt)) continue;
    let score = 0;
    for (const keyword of tool.keywords) {
      if (matchesToolKeyword(prompt, keyword)) score += Math.max(1, keyword.length);
    }
    if (score <= 0) continue;
    // Prefer local/non-LLM tools on ties to reduce token usage.
    if (!best || score > best.score || (score === best.score && isBetterTie(tool, best.tool, context.settings, prompt))) {
      best = { tool, score };
    }
  }
  if (!best?.tool.handlerId) return null;
  return {
    toolId: best.tool.id,
    handlerId: best.tool.handlerId,
    enabled: isCopilotToolEnabled(context.settings, best.tool),
    missingRequirements: context.evaluateContract?.(best.tool).missing ?? [],
    mutationIntent: best.tool.mutatesData ? classifyMutationIntent(prompt, best.tool.id) : undefined,
  };
}

function explicitIntentToolId(prompt: string): string | null {
  if (/\b(?:create|add|write|draft|crea|aggiungi|scrivi|genera)(?:\s+(?:a|an|the|uno?|il))?\s+(?:paragraph|scene|paragrafo|scena)\b/i.test(prompt)) return "create-paragraph";
  // «Scaletta» alone is the outline of the book now; the script of a scene is «script» or «scaletta della scena».
  if (/\b(?:create|add|write|crea|aggiungi|scrivi|genera)(?:\s+(?:a|an|the|uno?|il))?\s+(?:script|scene script|scaletta (?:della |di )?scena)\b/i.test(prompt)) return "create-script";
  if (!/\b(?:feedback|reader|readers|lettore|lettori)\b/i.test(prompt) && /\b(?:create|add|write|generate|crea|aggiungi|scrivi|genera)(?:\s+(?:a|an|the|una?|la))?\s+(?:draft|bozza)\b/i.test(prompt)) return "create-draft";
  if (/\b(?:write|create|refresh|update|save|scrivi|crea|aggiorna|salva)\b[\s\S]*\b(?:chapter resume|resume|riassunto del capitolo|riassunto)\b/i.test(prompt)) return "write-resume";
  if (/\b(?:create|open|make|submit|crea|apri|invia)(?:\s+(?:a|an|the|una?|la))?\s+(?:pull request|pr)\b/i.test(prompt)) return "create-pull-request";
  if (/\b(?:create|add|define|crea|aggiungi|definisci)(?:\s+(?:a|an|the|uno?|il))?\s+(?:(?:custom|simulated|personalizzato|simulato)\s+)?(?:reader|lettore)\b/i.test(prompt)) return "create-simulated-reader";
  if (/\b(?:summarize|compare|write|save|riassumi|sintetizza|confronta|scrivi|salva)\b[\s\S]*\b(?:reader evaluations?|reader reviews?|valutazioni (?:dei |del )?lettori|valutazioni (?:del )?lettore)\b/i.test(prompt)) return "summarize-reader-evaluations";
  if (/\b(?:evaluate|review|run|valuta|recensisci|esegui|fai valutare)\b[\s\S]*\b(?:with|using|con|usando)\s+(?:(?:the|i|dei)\s+)?(?:readers?|lettori)\b/i.test(prompt)) return "evaluate-with-readers";
  if (/\b(?:evaluate|review|valuta|recensisci)\b[\s\S]*\b(?:all|every|tutti|ogni)\b[\s\S]*\b(?:paragraphs?|scenes?|paragrafi|scene)\b/i.test(prompt)) return "evaluate-chapter-paragraphs";
  return null;
}

function isBetterTie(
  next: ReturnType<typeof copilotToolRegistry.list>[number],
  prev: ReturnType<typeof copilotToolRegistry.list>[number],
  settings: AppSettings,
  prompt: string,
): boolean {
  const nextEnabled = isCopilotToolEnabled(settings, next);
  const prevEnabled = isCopilotToolEnabled(settings, prev);
  if (nextEnabled !== prevEnabled) return !nextEnabled;
  // A word two tools share («riassunto» is a summary and a chapter resume) belongs to the one whose verb the author used, so that «non scrivere il riassunto» is refused as «don't write the resume» is.
  const nextAsked = next.mutatesData && mentionsMutationVerb(prompt, next.id);
  const prevAsked = prev.mutatesData && mentionsMutationVerb(prompt, prev.id);
  if (nextAsked !== prevAsked) return nextAsked;
  if (next.requiresLlm !== prev.requiresLlm) return !next.requiresLlm;
  if (next.mutatesData !== prev.mutatesData) return !next.mutatesData;
  return false;
}

