import { type AssistantMessage } from "@/assistant/store";
import { BookOpen, ClipboardCheck, FileText, GitBranch, Search, Sparkles, Users, Wand2 } from "lucide-react";
import { assistantActionToolId, policyTargetEnabled } from "@/assistant/toolPolicy";
import { bookStorageMode } from "@/types/settings";
import { isCopilotToolIdEnabled } from "@/assistant/tools/registry";
import { useMemo } from "react";
import { useSettingsStore } from "@/store/settingsStore";
import { QuickAction } from "./shared";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";

export function useQuickActions(c: PanelCtx) {
  const { bookId, currentSession, loadBranchDiff, loadingDiff, route, sendPrompt, settings, toast } = c;


  const contextActions = useMemo<QuickAction[]>(() => {
    const actions: QuickAction[] = [];
    const ask = (prompt: string) => () => void sendPrompt(prompt);
    const canonSection = route.kind === "canon" ? route.section : undefined;
    const hasChatMessages = Boolean(currentSession?.messages.length);

    if (route.kind === "paragraph" || route.kind === "paragraph-workspace") {
      actions.push({ id: "fix", labelKey: "assistant.actions.fixParagraph", icon: Wand2, run: ask("Improve the current paragraph while preserving all facts.") });
      actions.push({ id: "review", labelKey: "assistant.actions.review", icon: Sparkles, run: ask("Review this paragraph and give strengths, risks, and concrete next actions.") });
      actions.push({ id: "evaluation", labelKey: "assistant.actions.evaluation", icon: ClipboardCheck, run: ask("Write or refresh the evaluation for this paragraph.") });
      actions.push({ id: "resume", labelKey: "assistant.actions.resume", icon: FileText, run: ask("Write or refresh the resume for the current chapter.") });
    } else if (route.kind === "chapter" || route.kind === "chapter-workspace") {
      actions.push({ id: "summary", labelKey: "assistant.actions.summary", icon: Sparkles, run: ask("Summarize this chapter: what happens, who is present, and what matters next.") });
      actions.push({ id: "review", labelKey: "assistant.actions.review", icon: Sparkles, run: ask("Review this chapter and give strengths, risks, and concrete next actions.") });
      actions.push({ id: "resume", labelKey: "assistant.actions.resume", icon: FileText, run: ask("Write or refresh the resume for this chapter.") });
      actions.push({ id: "evaluation", labelKey: "assistant.actions.evaluation", icon: ClipboardCheck, run: ask("Write or refresh the evaluation for this chapter.") });
    } else if (canonSection === "characters") {
      actions.push({ id: "enrich", labelKey: "assistant.actions.enrichCharacter", icon: Users, run: ask("Enrich this character sheet: deepen motivation, voice, relationships, and arc while preserving canon.") });
      actions.push({ id: "consistency", labelKey: "assistant.actions.checkConsistency", icon: Sparkles, run: ask("Check this character against the loaded canon and flag contradictions or gaps.") });
      actions.push({ id: "appearances", labelKey: "assistant.actions.findAppearances", icon: Search, run: ask("Search the book for scenes and chapters where this character appears or is mentioned.") });
    } else if (canonSection === "locations") {
      actions.push({ id: "enrich", labelKey: "assistant.actions.enrichLocation", icon: BookOpen, run: ask("Enrich this location: atmosphere, sensory detail, story function, and risks, preserving canon.") });
      actions.push({ id: "consistency", labelKey: "assistant.actions.checkConsistency", icon: Sparkles, run: ask("Check this location against the loaded canon and flag contradictions or gaps.") });
      actions.push({ id: "appearances", labelKey: "assistant.actions.findAppearances", icon: Search, run: ask("Search the book for scenes set in or referencing this location.") });
    } else if (canonSection === "factions") {
      actions.push({ id: "enrich", labelKey: "assistant.actions.enrichFaction", icon: Users, run: ask("Enrich this faction: mission, ideology, methods, and alliances, preserving canon.") });
      actions.push({ id: "consistency", labelKey: "assistant.actions.checkConsistency", icon: Sparkles, run: ask("Check this faction against the loaded canon and flag contradictions or gaps.") });
      actions.push({ id: "appearances", labelKey: "assistant.actions.findAppearances", icon: Search, run: ask("Search the book for scenes and characters tied to this faction.") });
    } else if (canonSection === "items") {
      actions.push({ id: "enrich", labelKey: "assistant.actions.enrichItem", icon: BookOpen, run: ask("Enrich this item: appearance, purpose, significance, and limitations, preserving canon.") });
      actions.push({ id: "consistency", labelKey: "assistant.actions.checkConsistency", icon: Sparkles, run: ask("Check this item against the loaded canon and flag contradictions or gaps.") });
      actions.push({ id: "appearances", labelKey: "assistant.actions.findAppearances", icon: Search, run: ask("Search the book for scenes where this item appears or matters.") });
    } else if (canonSection === "secrets") {
      actions.push({ id: "reveal", labelKey: "assistant.actions.reviewReveal", icon: Sparkles, run: ask("Review this secret: holders, stakes, protection, and reveal timing, and flag leak risks.") });
      actions.push({ id: "consistency", labelKey: "assistant.actions.checkConsistency", icon: Sparkles, run: ask("Check this secret against the loaded canon and flag premature reveals or contradictions.") });
    } else if (canonSection === "timelines") {
      actions.push({ id: "enrich", labelKey: "assistant.actions.enrichTimeline", icon: BookOpen, run: ask("Enrich this timeline event: participants, significance, and consequences, preserving canon.") });
      actions.push({ id: "consistency", labelKey: "assistant.actions.checkConsistency", icon: Sparkles, run: ask("Check this event against the loaded canon and flag chronology contradictions.") });
    } else {
      actions.push({ id: "summary", labelKey: "assistant.actions.summary", icon: Sparkles, run: ask("Create a concise summary of where I am in this book and what matters next.") });
      actions.push({ id: "plot", labelKey: "assistant.actions.plot", icon: FileText, run: ask("Update plot.md for the current book.") });
      actions.push({ id: "search", labelKey: "assistant.actions.search", icon: Search, run: ask("Search the current book for relevant characters, paragraphs, or canon keywords.") });
    }

    actions.push({ id: "note", labelKey: "assistant.actions.saveNote", icon: FileText, run: ask("Create a writer note from the current context and save it."), disabled: !hasChatMessages });
    // Comparing branches needs a GitHub repository: a book kept on this device has none.
    const diffBook = bookId ? settings.books.find((entry) => entry.id === bookId) : undefined;
    if (diffBook && bookStorageMode(diffBook) !== "local-only") actions.push({ id: "diff", labelKey: "assistant.actions.syncDiff", icon: GitBranch, run: () => void loadBranchDiff(), disabled: loadingDiff });
    return actions;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, bookId, loadingDiff, currentSession?.messages.length]);

  function isAssistantActionEnabled(action: NonNullable<AssistantMessage["action"]>): boolean {
    const currentSettings = useSettingsStore.getState().settings;
    return policyTargetEnabled(assistantActionToolId(action), (toolId) => isCopilotToolIdEnabled(currentSettings, toolId));
  }

  function requireCopilotToolEnabled(toolId: string | null): boolean {
    if (toolId && isCopilotToolIdEnabled(useSettingsStore.getState().settings, toolId)) return true;
    const language = useSettingsStore.getState().settings.ui.language;
    toast({
      title: language === "it" ? "Tool del Copilota disabilitato" : "Copilot tool disabled",
      description: language === "it"
        ? "Puoi riattivarlo in Impostazioni > Tools for Copilot."
        : "You can enable it again under Settings > Tools for Copilot.",
      variant: "destructive",
    });
    return false;
  }

  function requireAssistantActionEnabled(action: NonNullable<AssistantMessage["action"]>): boolean {
    return requireCopilotToolEnabled(assistantActionToolId(action));
  }
  Object.assign(c, { contextActions, isAssistantActionEnabled, requireCopilotToolEnabled, requireAssistantActionEnabled });
}
