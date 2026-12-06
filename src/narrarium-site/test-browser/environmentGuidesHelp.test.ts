import { beforeAll, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import "@/i18n/aiRouter";
import "@/i18n/brainstorm";
import "@/i18n/compare";
import "@/i18n/copilotSelection";
import "@/i18n/deepResearch";
import "@/i18n/editorial";
import "@/i18n/environmentCopilot";
import "@/i18n/environments";
import "@/i18n/environmentSwitcher";
import "@/i18n/memory";
import "@/i18n/outline";
import "@/i18n/researchers";
import "@/i18n/researchOrigin";
import "@/i18n/researchRuns";
import "@/i18n/script";
import "@/i18n/scriptEditor";
import "@/i18n/scripting";
import "@/i18n/selectiveRun";
import "@/i18n/team";
import "@/i18n/versionActions";
import "@/i18n/webAccess";
import "@/i18n/writing";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { appDocEntries } from "@/lib/appDocs";
import { guideText, loadGuides } from "./helpers/guides";

type Language = "en" | "it";
type Label = string | [string, Record<string, unknown>];

beforeAll(async () => {
  await Promise.all([loadGuides(), loadAutopilotTranslations()]);
});

const VERSION_BAR = ["versionActions.actions.keep", "versionActions.actions.use", "versionActions.actions.director", "versionActions.actions.readers", "versionActions.actions.regenerate", "versionActions.actions.merge"];

/**
 * What each guide of the three environments, of the comparison, of the editorial team and of the Researchers names in bold, and what the guides they changed
 * name too: the help must call every control by the words of the page, in both languages (mandate 2 §29: usage instructions for every area).
 */
const LABELS: Record<string, Label[]> = {
  "three-environments": [
    "nav.groupDesign", "nav.groupScripting", "nav.groupWriting", "nav.scriptingHub", "nav.writingHub", "nav.outline", "nav.bible", "nav.studio", "nav.network", "nav.memory", "nav.autopilotSettings", "nav.autopilotLive", "audit.title",
    ...["todo", "working", "review", "decision", "consolidated", "reopened"].map((phase) => `environments.phase.design.${phase}`),
    ...["modified", "stale", "upstreamReopened", "proposal"].map((flag) => `environments.flag.${flag}`),
    ...["approve", "approveAgain", "reopen", "selectShown", "approveSelected", "reopenSelected", "filterLabel", "filter.all", "filter.toApprove", "autopilotSelected"].map((key) => `environments.consolidation.${key}`),
    "environments.approval.title", ["environments.approval.approve_other", { count: "N" }],
    "scripting.synopsis.approve", "scripting.actions.approve", "scripting.actions.approveAgain", "scripting.actions.reopen", "scripting.scene.approve", "scripting.scene.reopen", "scripting.hub.generateConsolidated",
    "writing.chapter.consolidate", "writing.chapter.reconsolidate", "writing.chapter.reopen",
    ...["title", "bookTitle", "add", "scopeLabel", "save", "edit", "disable", "enable", "conflictConfirm"].map((key) => `environments.instructions.${key}`),
    ...["action", "generate", "compare", "keep", "keepBook"].map((key) => `environments.regenerate.${key}`),
    "outline.book.regenerate",
    ...["tab", "title", "phases", "wholeCycle", "units", "book", "prompt", "room", "readers", "rounds", "budget", "finalDecision", "perPhase", "decision", "gating", "includeConsolidated", "prepare", "again"].map((key) => `selectiveRun.${key}`),
    ["selectiveRun.start", { count: "N" }],
  ],
  "scene-scripts": [
    "nav.groupScripting", "nav.scriptingHub",
    "scripting.synopsis.title", "scripting.synopsis.show", "scripting.synopsis.open", "scripting.synopsis.approve", "scripting.page.expandAll", "scripting.page.writing",
    ...["show", "editHere", "openWorkspace", "generate", "regenerate", "approve", "reopen", "save", "prose.none", "prose.written", "prose.stale"].map((key) => `scripting.scene.${key}`),
    "scripting.proposals.title", "scripting.proposals.compare",
    ...["pending", "stale", "applied", "kept_current", "discarded", "generating", "failed"].map((state) => `scripting.proposals.state.${state}`),
    "scripting.evaluations.title",
    ...["events", "staging", "coherence", "rhythm", "clarity", "tension", "dialogue_intent", "credibility", "emotional_progression"].map((criterion) => `scripting.evaluations.criteria.${criterion}`),
    ...["generate", "approve", "reopen", "run", "askReaders", "askDirector", "moreLabel"].map((key) => `scripting.actions.${key}`),
    "scripting.generate.scope", "scripting.generate.missing", "scripting.generate.prompt", "scripting.generate.start", "scripting.hub.generateConsolidated", "scripting.compare.confirmUse",
    ...["regenerate", "explain", "askDirector", "askReaders", "use", "discard"].map((key) => `scripting.block.${key}`),
    "scriptEditor.modes.blocks", "scriptEditor.modes.text", "scriptEditor.add.block", "scriptEditor.add.inside", "scriptEditor.block.duplicate", "scriptEditor.block.delete", "scriptEditor.block.addAfter", "scriptEditor.block.lock",
    "scriptEditor.problems.title", "scriptEditor.undo", "scriptEditor.redo", "scriptEditor.unsure.action", "script.generateFromProse",
    ...VERSION_BAR,
    "editorialRuns.section.new", "editorialRuns.preset.scene-scripting.label", "editorialRuns.preset.chapter-scripting.label", "editorialRuns.dialog.mode.label", "editorialRuns.run.compareScripts",
    "writing.chapter.draftFromScript", "writing.chapter.fromScript",
  ],
  "writing-workflow": [
    "nav.groupWriting", "nav.writingHub", "feedbackRewrite.generate",
    ...["draft", "final", "proposals", "editDraft", "openScene", "compare", "script.approved", "script.suggestion", "fromDraft", "draftFromScript", "fromScript", "chapterProposals", "consolidate", "reconsolidate", "reopen"].map((key) => `writing.chapter.${key}`),
    "writing.hub.open", "writing.hub.design", "writing.hub.scripting", "writing.dialog.ghostwriter", "writing.dialog.prompt", "writing.dialog.generate", "writing.dialog.stop",
    "writing.maintenance.title", "writing.maintenance.refresh", "writing.maintenance.stop",
    "compare.prose.title", ...["keep", "useAll", "useAllDraft", "useScene", "useSceneDraft", "replaceDraft", "continue", "compareAgain", "remake"].map((key) => `compare.prose.actions.${key}`),
    "compare.prose.upstream.open", "compare.actions.diff", "compare.actions.director", "compare.prose.legacy.move",
    "versionActions.actions.readers", "versionActions.actions.regenerate", "versionActions.actions.merge", "editorialMemory.changeSets.title",
  ],
  "compare-merge": [
    "compare.synopsis.title", "compare.actions.keep", "compare.actions.use", "compare.prose.actions.keep", "compare.prose.actions.useAll", "scripting.proposals.compare", "writing.chapter.compare",
    "versionActions.brainstorm.title", "versionActions.brainstorm.setAside", "versionActions.brainstorm.adopt", "versionActions.brainstorm.pickA", "versionActions.brainstorm.pickB", "versionActions.brainstorm.director.adopt",
    ...VERSION_BAR,
    "versionActions.readers.title", "versionActions.regenerate.label", "versionActions.regenerate.submit",
    ...["withLabel", "mode", "instructed", "promptLabel", "creative", "wishLabel", "brainstormer", "submit"].map((key) => `versionActions.merge.${key}`),
    "versionActions.provenance.title", "versionActions.provenance.valid", "versionActions.provenance.invalid", "versionActions.confirm.button", "versionActions.pending.title", "versionActions.pending.continue",
    "editorialRuns.run.details", "selectiveRun.tab", "routing.task.merge", "settingsSection.aiRouterTitle",
  ],
  "provocateurs-guardians": [
    "routing.task.provocateurs", "routing.task.guardians", "nav.groupProfiles", "wildcardsMenu.ideas", "wildcardsMenu.selection", "routing.task.wildcards", "nav.autopilotSettings", "settingsSection.aiRouterTitle",
    "team.source.builtin", "team.source.account", "team.source.book", "team.filters.label", "team.filters.all", "team.filters.on", "team.filters.mine",
    ...["name", "mandate", "temperament", "canonRespect", "outputFormat", "domain", "secrets", "workflows", "prompt"].map((field) => `team.fields.${field}`),
    "team.route.label", "team.route.open", "team.scope.label", "team.scope.book", "team.scope.account", "team.reset", "team.provocateur.new", "team.guardian.new", "team.duplicate", "team.export", "team.import", "team.copyToBook", "team.copyToAccount",
    ...["title", "who", "custom", "question", "ask"].map((key) => `team.dialog.${key}`),
    ...["title", "accept", "skip", "acceptAll", "skipAll", "applySelection", "applyParagraph", "applyChapter"].map((key) => `team.review.${key}`),
    "team.presets.creative-room", "team.presets.pre-mortem", "team.presets.defence", "team.migration.title", "team.migration.move",
    "brainstorm.starters.change.room.label", "editorialRuns.dialog.participants.legend", "editorialRuns.dialog.participants.guardianDialogue",
    "autopilot.config.tabs.review", "autopilot.review.wildcards.title", "autopilot.review.wildcards.plateau.label",
  ],
  "deep-research": [
    "nav.researchers", "research.title", "nav.groupTools", "nav.groupProfiles", "settings.title", "settingsSection.deepSearchTitle", "settingsSection.aiIntegrationsTitle", "routing.task.deep-research",
    "researchers.modes.deep", "researchers.modes.ai-only", "researchers.modes.internal", "researchers.layer.label", "researchers.layer.book", "researchers.layer.account",
    ...["identity", "modes", "sources", "book", "limits", "prompts"].map((section) => `researchers.sections.${section}`),
    ...["modes", "defaultMode", "intents", "providers", "fetchPages", "internalSources", "secrets", "secretsNever", "secretsAuthor", "limits", "capability", "approval", "approvalNever", "approvalAlways"].map((field) => `researchers.fields.${field}`),
    "researchers.actions.new", "researchers.actions.duplicate", "researchers.actions.reset", "researchers.actions.delete", "researchers.policy.title",
    "researchRun.researcher", "researchRun.mode", "researchRun.filters.title", "researchRuns.generalResearcher", "researchRuns.approval.approve", "researchRuns.approval.refuse",
    "research.new", "research.runResearch", "research.deepen",
    "researchOrigin.title", "researchOrigin.filter", "researchOrigin.kind.author", "researchOrigin.kind.copilot", "researchOrigin.kind.director",
    "editorialRuns.dialog.participants.researcher", "editorialRuns.dialog.participants.researchMax", "editorialRuns.status.awaiting_research",
    "webAccess.label", "webAccess.auto", "webAccess.native", "webAccess.none",
  ],
  "copilot-tools": [
    "copilotTools.areas.environments",
    ...["unit-status", "compare-versions", "query-network", "query-memory", "consolidate-units", "reopen-units", "set-instruction", "decide-proposal", "start-editorial-run", "generate-script-proposal", "generate-prose-proposal", "merge-versions", "regenerate-with-prompt", "ask-readers", "ask-director"].map((tool) => `copilotTools.tools.${tool}.name`),
    "environmentCopilot.card.label", "environmentCopilot.card.instructions", "environmentCopilot.card.warnings", "environmentCopilot.card.cancel",
    "copilotSelection.group", "copilotSelection.ask", "copilotSelection.explain", "copilotSelection.edit", "copilotSelection.regenerate", "copilotSelection.merge",
    "routing.task.provocateurs", "routing.task.guardians",
  ],
  "editorial-work": [
    "editorialRuns.dialog.participants.provocateurs", "editorialRuns.dialog.participants.guardians", "editorialRuns.dialog.participants.guardianDialogue", "editorialRuns.dialog.participants.readers", "editorialRuns.dialog.participants.researcher",
    "editorialRuns.status.awaiting_research", "editorialRuns.status.awaiting_human", "editorialRuns.status.awaiting_agent", "editorialRuns.run.continue", "editorialRuns.run.resume", "editorialRuns.run.compareScripts",
    "researchRuns.approval.approve", "researchRuns.approval.refuse", "compare.prose.title", "compare.prose.actions.keep", "compare.prose.actions.useAll", "compare.prose.actions.useScene", "nav.groupDesign",
    "editorialRuns.dialog.targets.legend", "editorialRuns.dialog.targets.score", "editorialRuns.dialog.targets.criteria", "editorialRuns.view.criteria",
  ],
  outline: [
    "nav.groupDesign", "environments.consolidation.approve", "environments.consolidation.approveAgain", "environments.consolidation.selectShown", "environments.consolidation.approveSelected", "environments.consolidation.reopenSelected",
    "environments.consolidation.filterLabel", "environments.consolidation.filter.toApprove", "environments.consolidation.autopilotSelected", "environments.approval.title", ["environments.approval.approve_other", { count: "N" }], "environments.regenerate.action", "outline.book.regenerate", "outline.entry.moreLabel", "selectiveRun.tab",
    "versionActions.actions.readers", "versionActions.actions.regenerate", "versionActions.actions.merge",
  ],
  autopilot: [
    "autopilot.config.tabs.selective", "autopilot.review.wildcards.title", "autopilot.review.wildcards.plateau.label", "autopilot.checkpoint.title", "autopilot.failure.kind.persistence.title", "routing.policy.title", "routing.groups.team",
  ],
  "ai-router": [
    "routing.groups.team", "routing.task.brainstormer", "routing.task.ghostwriter", "routing.task.autopilot", "routing.task.provocateurs", "routing.task.guardians", "routing.task.wildcards", "routing.task.review",
    "routing.task.researchers", "routing.task.deep-research", "routing.task.auditors", "routing.task.script", "routing.task.merge", "routing.table.defaultRow",
    "webAccess.label", "webAccess.auto", "webAccess.native", "webAccess.none",
  ],
};

/** The guides written for the areas that had none: each one ends with what to do when something goes wrong. */
const NEW_GUIDES = ["three-environments", "scene-scripts", "compare-merge", "provocateurs-guardians", "deep-research"];

describe.each<Language>(["en", "it"])("the guides of the three environments, of the comparison, of the team and of the Researchers (%s)", (language) => {
  const t = (label: Label) => (typeof label === "string" ? i18n.t(label, { lng: language }) : i18n.t(label[0], { lng: language, ...label[1] })) as string;

  it.each(Object.keys(LABELS))("the guide %s names the controls the way the pages do", (slug) => {
    const help = guideText(slug, language);
    const labels = LABELS[slug];
    // A key the texts do not have would be compared as itself: it must exist, in this language.
    expect(labels.filter((label) => !i18n.exists(typeof label === "string" ? label : label[0], { lng: language }))).toEqual([]);
    expect(labels.map((label) => t(label)).filter((text) => !help.includes(`**${text}**`))).toEqual([]);
  });

  it("lists every new guide in the help, with a title and a summary of its own in this language", () => {
    for (const slug of NEW_GUIDES) {
      const entry = appDocEntries.find((candidate) => candidate.slug === slug);
      expect(entry, slug).toBeDefined();
      expect(entry?.group, slug).toBe("guides");
      expect(entry?.translations[language]?.summary.length ?? 0, slug).toBeGreaterThan(40);
      expect(entry?.translations.en?.title, slug).not.toBe(entry?.translations.it?.title);
      expect(guideText(slug, language), slug).toContain(language === "en" ? "\n## When something goes wrong\n" : "\n## Quando qualcosa va storto\n");
    }
  });

  it("names the old container of the team only where the guide says what became of it", () => {
    const named = appDocEntries.filter((entry) => /fuori dal coro|wildcards?\b|sentinel|sentinell[ae]/i.test(guideText(entry.slug, language))).map((entry) => entry.slug);
    expect(named.sort()).toEqual(["book-mcp", "provocateurs-guardians"]);
  });
});
