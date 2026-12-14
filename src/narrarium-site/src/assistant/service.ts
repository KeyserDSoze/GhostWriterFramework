import { type AppSettings, type BookEntry, type ChatCapability } from "@/types/settings";
import { type AssistantAttachment, type AssistantMessage } from "@/assistant/store";
import { type AttachmentImportTarget } from "@/assistant/attachmentImport";
import { type CatalogueArgs, catalogueArgsLine } from "@/assistant/catalogueArgs";
import { resolveReadAloudAction } from "@/assistant/planner";
import { type LiveReadingState, detectLiveVoiceCommand, plainConfirmation } from "@/assistant/liveStrofe";
import { type CopilotToolRuntimeContext, assertToolExecutionResult, evaluateToolContract, missingToolRequirementsMessage } from "@/assistant/tools/runtimeContract";
import { ENVIRONMENT_TOOL_IDS, isEnvironmentToolId } from "@/assistant/environment/ids";
import { type LoadedWriterContext } from "@/assistant/context";
import { type MutationIntent, classifyMutationIntent, mentionsMutationVerb } from "@/assistant/mutationIntent";
import { assertExecutableHandlerMap } from "@/assistant/handlerCatalog";
import { attachedMaterial, selectedAttachmentTokenBudget } from "@/assistant/attachmentText";
import { buildScopeHelpMessage, chooseToolMatch, isScopeHelpQuestion } from "@/assistant/orchestrator";
import { isHowToQuestion } from "@/assistant/orchestratorRules";
import { constrainAttachmentsToTokenBudget } from "@/assistant/attachments";
import { copilotToolRegistry, isCopilotHandlerEnabled, isCopilotToolEnabled } from "@/assistant/tools/registry";
import { ensureBuiltinCopilotToolsRegistered } from "@/assistant/tools/builtinTools";
import { isCreateFromResearchPrompt } from "@/assistant/researchTarget";
import { isEditorialReviewPrompt } from "@/assistant/intentRules";
import { isRoutingLimitError } from "@/assistant/routingExecutionBudget";
import { resolveChapterReference } from "@/assistant/outlineTarget";
import { scopeById, scopeForRoute } from "@/assistant/scopes";
import { splitPrompt } from "@/assistant/promptMaterial";
import { type PromptInput } from "@/assistant/writers/promptInput";
import { ambiguousMutationMessage, disabledCopilotToolMessage, handlerMutationIntent, nonPositiveMutationMessage, runImmediateHandler, writeAtOnce } from "@/assistant/writers/immediate";
import { answerFromContext, reviewCurrentContext, summarizeCurrentContext } from "@/assistant/writers/contextAnswers";
import { auditNavigationFromPrompt, setAuditFindingStatusFromPrompt } from "@/assistant/writers/audit";
import { buildSystemMessage, buildUserMessage } from "@/assistant/writers/prompt";
import { cancelFeedbackRewrite, feedbackRewriteNavigation } from "@/assistant/writers/feedbackRewrite";
import { createChapterFromPrompt, createDraftFromPrompt, createEntityFromPrompt, createParagraphFromPrompt, createScriptFromPrompt, importAttachmentsIntoBook, proposeEntityFromResearch, runDeepResearchFromPrompt } from "@/assistant/writers/create";
import { createContextNote, searchCurrentBook } from "@/assistant/writers/notes";
import { createPullRequestFromPrompt, listBranchesMessage, listCommitsMessage, liveVoiceCommandMessage, listPullRequestsMessage, navigateFromPrompt, openReaderNavigation, readCurrentPageFromPrompt, showBranchDiffMessage, switchBookBranchFromPrompt } from "@/assistant/writers/repository";
import { createSimulatedReaderFromPrompt, evaluateWithReadersFromPrompt, listSimulatedReaders, openReaderEvaluationsFromContext, summarizeReaderEvaluationsFromPrompt, toggleSimulatedReaderFromPrompt } from "@/assistant/writers/readers";
import { getBodyInfo, getBookInfo, getCanonEntityInfo, getChapterInfo, getFrontmatterInfo, getParagraphInfo, requestDeleteEntity, requestDeleteNote, requestDeleteParagraph, requestDeleteReaderEvaluation } from "@/assistant/writers/info";
import { makeAssistantMessage, promptIsItalian } from "@/assistant/writers/messages";
import { writerText } from "@/assistant/writers/writerText";
import { createPlainSpokenStream, type SpokenTurnEvents } from "@/assistant/spokenTurn";
import { proposeMultiFileUpdates, proposeOutlineEditFromPrompt, rewriteCurrentParagraph, whichChapterMessage, writePlotUpdate } from "@/assistant/writers/edit";
import { resolveChapterFromPrompt, resolveParagraphFromPrompt, resolveTargetBody, unresolvedTargetMessage } from "@/assistant/writers/targets";
import { writeAllParagraphEvaluations, writeEvaluation } from "@/assistant/writers/evaluation";
import { writeResume } from "@/assistant/writers/resume";

type AssistantPromptInput = {
  prompt: string;
  context: LoadedWriterContext;
  settings: AppSettings;
  book: BookEntry | null;
  branch: string;
  token: string;
  history: AssistantMessage[];
  compactSummary: string;
  compactedMessageCount: number;
  attachments: AssistantAttachment[];
    attachmentTarget?: AttachmentImportTarget;
    spokenMode?: boolean;
    /** A voice turn (default: the turn is spoken when `spokenMode` is): the Copilot also gives what is to be said, apart from the written answer. */
    voice?: boolean;
    signal?: AbortSignal;
    onText?: (text: string) => void;
    /** The text channel of the Copilot's tool loop, apart from `onText` (see `PromptInput.loopText`): set by `runAssistantPrompt` of a voice turn. */
    loopText?: (text: string) => void;
    requestOwner?: { requestId: string; sessionId: string };
    accountScope: string | null;
    capability?: ChatCapability;
    /** What the author is listening to now (see `PromptInput.liveReading`): given by the panel, which holds the reading. */
    liveReading?: LiveReadingState;
} & SpokenTurnEvents;

/**
 * One turn of the Copilot. A voice turn (`voice`, or `spokenMode` as the panel still asks it) also gives what is to be said (`onSpoken`: streamed, one segment per round) and leaves
 * `spoken`, `via` and `awaiting` on its message; a text turn is asked and answered exactly as ever.
 */
export async function runAssistantPrompt(input: AssistantPromptInput): Promise<AssistantMessage> {
  if (!(input.voice ?? input.spokenMode)) return runPrompt(input);
  const stream = createPlainSpokenStream({ ...(input.onText ? { onText: input.onText } : {}), ...(input.onSpoken ? { onSpoken: input.onSpoken } : {}), language: promptIsItalian(input.prompt, input.settings) ? "it" : "en" });
  const message = await runPrompt({ ...input, voice: true, loopText: input.onText ?? (() => {}), onText: stream.onText });
  return stream.finish(message);
}

async function runPrompt(input: AssistantPromptInput): Promise<AssistantMessage> {
  const {
    prompt: message,
    context,
    settings,
    book: selectedBook,
    branch,
    token,
    history,
    compactSummary,
    compactedMessageCount,
    attachments: rawAttachments,
    attachmentTarget,
    spokenMode,
    voice,
    signal,
    onText,
    loopText,
    onSpoken,
    onToolCall,
    requestOwner,
    accountScope,
    capability,
    liveReading,
  } = input;
  // A text the author pasted and set apart as material («Use this text as material») is not an attachment of the limits of the files: it is material, as one pasted in the message.
  const attachments = constrainAttachmentsToTokenBudget(rawAttachments.filter((attachment) => !attachment.material), selectedAttachmentTokenBudget(settings));
  const priorHistory = priorConversation(history, message);
  // What the author asks, apart from what they pasted to be read: every rule below (the intent of a change, the keywords of the tools, the rules of the pages,
  // the chapters a request names) reads the instruction only, and the model reads the material as data. A short message is all instruction, as it always was.
  const split = splitPrompt(message);
  const prompt = split.instruction;
  const material = [split.material, attachedMaterial(rawAttachments)].filter(Boolean).join("\n\n");
  const lowered = prompt.toLowerCase();
  // The page the author is on, when it has a contract with the Copilot: what the Copilot sees of it goes with every request made there. The contracts are
  // loaded with the first request: this module is part of the app's shell, they are not.
  const page = context.route && ((selectedBook && context.structure) || scopeForRoute(context.route)?.pack === "saga") ? await (await import("@/assistant/pages/registry")).loadPage({ context, settings, book: selectedBook, branch, token, prompt, accountScope, signal }, { lazyState: true }) : null;
  const promptInput: PromptInput = {
    prompt,
    context,
    settings,
    history: priorHistory,
    compactSummary,
    compactedMessageCount,
    attachments,
    attachmentTarget,
    branch,
    signal,
    onText,
    requestOwner,
    accountScope,
    page,
    ...(voice ? { voice, ...(loopText ? { loopText } : {}), ...(onSpoken ? { onSpoken } : {}), ...(onToolCall ? { onToolCall } : {}) } : {}),
    ...(capability ? { capability } : {}),
    ...(material ? { material } : {}),
    ...(liveReading ? { liveReading } : {}),
  };
  // Handlers are not invoked until prerequisite checks pass; constructing them here lets capability reporting use the real map.
  const book = selectedBook as BookEntry;

  const handlers = {
    "search-book": () => searchCurrentBook({ ...promptInput, book, token }),
    "switch-branch": () => switchBookBranchFromPrompt({ ...promptInput, book, branch, token }),
    "import-attachments": () => writeAtOnce("import-attachments", { ...promptInput, book, branch, token }, (input) => importAttachmentsIntoBook(input)),
    "create-chapter": () => writeAtOnce("create-chapter", { ...promptInput, book, branch, token }, (input) => createChapterFromPrompt(input)),
    "create-paragraph": () => writeAtOnce("create-paragraph", { ...promptInput, book, branch, token }, (input) => createParagraphFromPrompt(input)),
    "create-entity": () => writeAtOnce("create-entity", { ...promptInput, book, branch, token }, (input) => createEntityFromPrompt(input)),
    "create-script": () => writeAtOnce("create-script", { ...promptInput, book, branch, token }, (input) => createScriptFromPrompt(input)),
    "create-draft": () => writeAtOnce("create-draft", { ...promptInput, book, branch, token }, (input) => createDraftFromPrompt(input)),
    "update-plot": () => writeAtOnce("update-plot", { ...promptInput, book, branch, token }, (input) => writePlotUpdate(input)),
    "write-resume": () => writeAtOnce("write-resume", { ...promptInput, book, branch, token }, (input) => writeResume(input)),
    "write-evaluation": () => writeAtOnce("write-evaluation", { ...promptInput, book, branch, token }, (input) => writeEvaluation(input)),
    "evaluate-chapter-paragraphs": () => writeAtOnce("evaluate-chapter-paragraphs", { ...promptInput, book, branch, token }, (input) => writeAllParagraphEvaluations(input)),
    "rewrite-paragraph": () => rewriteCurrentParagraph({ ...promptInput, book, branch, token }),
    "create-note": () => writeAtOnce("create-note", { ...promptInput, book, branch, token }, (input) => createContextNote(input)),
    "review-context": () => reviewCurrentContext({ ...promptInput, book, token }),
    "summarize-context": () => summarizeCurrentContext(promptInput, token),
    "answer-from-context": () => answerFromContext({ ...promptInput, book, token }),
    "open-reader": () => openReaderNavigation({ ...promptInput, book }),
    "navigate": () => navigateFromPrompt({ ...promptInput, book: selectedBook }),
    "read-aloud": () => readCurrentPageFromPrompt({ ...promptInput, book }),
    "repeat-strofe": () => liveVoiceCommandMessage("repeat-strofe", promptInput),
    "rewrite-strofe": () => liveVoiceCommandMessage("rewrite-strofe", promptInput),
    "list-simulated-readers": () => listSimulatedReaders({ ...promptInput, book, branch, token }),
    "create-simulated-reader": () => writeAtOnce("create-simulated-reader", { ...promptInput, book, branch, token }, (input) => createSimulatedReaderFromPrompt(input)),
    "toggle-simulated-reader": () => writeAtOnce("toggle-simulated-reader", { ...promptInput, book, branch, token }, (input) => toggleSimulatedReaderFromPrompt(input)),
    "evaluate-with-readers": () => writeAtOnce("evaluate-with-readers", { ...promptInput, book, branch, token }, (input) => evaluateWithReadersFromPrompt(input)),
    "summarize-reader-evaluations": () => writeAtOnce("summarize-reader-evaluations", { ...promptInput, book, branch, token }, (input) => summarizeReaderEvaluationsFromPrompt(input)),
    "open-reader-evaluations": () => openReaderEvaluationsFromContext({ ...promptInput, book }),
    "generate-draft-from-feedback": () => feedbackRewriteNavigation({ ...promptInput, book, branch, token }, "generate"),
    "restore-previous-drafts": () => feedbackRewriteNavigation({ ...promptInput, book }, "restore"),
    "feedback-rewrite-status": () => feedbackRewriteNavigation({ ...promptInput, book }, "status"),
    "cancel-feedback-rewrite": () => cancelFeedbackRewrite({ ...promptInput, book }),
    "run-audit": () => auditNavigationFromPrompt({ ...promptInput, book, branch, token }, "run"),
    "open-audit": () => auditNavigationFromPrompt({ ...promptInput, book, branch, token }, "open"),
    "update-audit": () => auditNavigationFromPrompt({ ...promptInput, book, branch, token }, "update"),
    "delete-audit": () => auditNavigationFromPrompt({ ...promptInput, book, branch, token }, "delete"),
    "set-audit-finding-status": () => writeAtOnce("set-audit-finding-status", { ...promptInput, book, branch, token }, (input) => setAuditFindingStatusFromPrompt(input)),
    "list-branches": () => listBranchesMessage({ ...promptInput, book, token }),
    "show-branch-diff": () => showBranchDiffMessage({ ...promptInput, book, branch, token }),
    "list-commits": () => listCommitsMessage({ ...promptInput, book, branch, token }),
    "list-pull-requests": () => listPullRequestsMessage({ ...promptInput, book, token }),
    "create-pull-request": () => createPullRequestFromPrompt({ ...promptInput, book, branch, token }),
    "get-book": () => getBookInfo({ ...promptInput, book }),
    "get-chapter": () => getChapterInfo({ ...promptInput, book, token }),
    "get-paragraph": () => getParagraphInfo({ ...promptInput, book, branch, token }),
    "get-character": () => getCanonEntityInfo("characters", { ...promptInput, book, branch, token }),
    "get-location": () => getCanonEntityInfo("locations", { ...promptInput, book, branch, token }),
    "get-faction": () => getCanonEntityInfo("factions", { ...promptInput, book, branch, token }),
    "get-item": () => getCanonEntityInfo("items", { ...promptInput, book, branch, token }),
    "get-secret": () => getCanonEntityInfo("secrets", { ...promptInput, book, branch, token }),
    "get-timeline-event": () => getCanonEntityInfo("timelines", { ...promptInput, book, branch, token }),
    "get-body": () => getBodyInfo({ ...promptInput, book, branch, token }),
    "get-frontmatter": () => getFrontmatterInfo({ ...promptInput, book, branch, token }),
    "delete-current-note": () => requestDeleteNote({ ...promptInput, book, branch, token }),
    "delete-current-paragraph": () => requestDeleteParagraph({ ...promptInput, book, branch, token }),
    "delete-current-entity": () => requestDeleteEntity({ ...promptInput, book, branch, token }),
    "delete-reader-evaluation": () => requestDeleteReaderEvaluation({ ...promptInput, book, branch, token }),
    "deep-research": () => writeAtOnce("deep-research", { ...promptInput, book, branch, token }, (input) => runDeepResearchFromPrompt(input)),
    "create-from-research": () => proposeEntityFromResearch({ ...promptInput, book, branch, token }),
    "multi-file-edit": () => proposeMultiFileUpdates({ ...promptInput, book, branch, token }),
    "edit-outline": () => proposeOutlineEditFromPrompt({ ...promptInput, book, branch, token }),
    // The Provocateurs, or the Guardians, on the chapter or the scene the request is about: loaded with the first such request.
    ...Object.fromEntries((["provocateur", "guardian"] as const).map((family) => [family === "guardian" ? "ask-guardians" : "ask-provocateurs", async () => {
      const unresolved = unresolvedTargetMessage(promptInput);
      if (unresolved) return unresolved;
      const chapter = resolveChapterFromPrompt(promptInput);
      const paragraph = resolveParagraphFromPrompt(promptInput);
      const { askTeamFromPrompt } = await import("@/wildcards/copilotRoom");
      return askTeamFromPrompt({ family, prompt, settings, book, branch, structure: context.structure, token, accountScope, signal, ...(promptInput.onText ? { onText: promptInput.onText } : {}), ...(chapter ? { chapterSlug: chapter.slug } : {}), ...(paragraph ? { paragraphSlug: paragraph.paragraph.path.split("/").pop()?.replace(/\.md$/i, "") } : {}) });
    }])),
    // The batch of a page (its own tool, loaded with it) for a model that cannot call tools: the keyword rules reach it.
    "edit-page": async () => (await import("@/assistant/pages/fallback")).pageChanges(page, { context, settings, book: selectedBook, branch, token, prompt, accountScope, signal }),
    // The tools of the three environments, for a model that cannot call tools: their arguments read from the author's words (a model that calls tools calls
    // them with their arguments in the loop). Loaded with the first such request.
    ...Object.fromEntries(ENVIRONMENT_TOOL_IDS.map((id) => [id, async () => (await import("@/assistant/environment/run")).runEnvironmentFromPrompt(id, { context, settings, book: selectedBook, branch, token, prompt, accountScope, signal })])),
  } as const;
  assertExecutableHandlerMap(handlers);

  const availableHandlerIds = new Set(Object.keys(handlers));
  const runtime: CopilotToolRuntimeContext = { settings, book: selectedBook, token, branch, context, attachments, attachmentTarget, ...(liveReading ? { liveReading } : {}) };
  const executeTool = async (toolId: string, mutationIntent?: MutationIntent, toolArgs?: CatalogueArgs): Promise<AssistantMessage> => {
    ensureBuiltinCopilotToolsRegistered();
    const tool = copilotToolRegistry.get(toolId);
    if (!tool?.handlerId || !(tool.handlerId in handlers)) throw new Error(`Copilot tool ${toolId} has no runtime handler.`);
    if (!isCopilotHandlerEnabled(settings, tool.handlerId)) return disabledCopilotToolMessage(settings, tool.id);
    const intent = mutationIntent ?? (tool.mutatesData ? classifyMutationIntent(prompt, tool.id) : undefined);
    // With material the request is never refused by its words alone: what they do not ask clearly, the model answers from the material, and changes nothing.
    if (material && intent !== undefined && intent !== "positive" && tool.id !== "answer-from-context") return executeTool("answer-from-context");
    if (intent === "ambiguous") return ambiguousMutationMessage(settings, tool.id, prompt);
    if (intent === "negated" || intent === "read-only") return nonPositiveMutationMessage(settings, tool.id, intent, prompt);
    const contract = evaluateToolContract(tool, runtime);
    if (!contract.available) {
      const text = contract.missing.includes("configured compatible AI model")
        ? `${writerText({ prompt, settings })("noModelFor", { tool: tool.name })} ${missingToolRequirementsMessage(tool, contract.missing, settings.ui.language)}`
        : missingToolRequirementsMessage(tool, contract.missing, settings.ui.language);
      const message = makeAssistantMessage("assistant", text);
      return contract.missing.includes("configured compatible AI model")
        ? { ...message, action: { kind: "navigate", to: "/app/settings/ai-integrations", label: writerText({ prompt, settings })("aiIntegrationsLabel") } }
        : message;
    }
    // What the page shows is read only now that the request is going to be run: a request refused for its words never reads the book.
    await page?.readState?.();
    // What the model said of the target is read by the target rules for this call only; the intent above was decided by the author's own words.
    promptInput.toolArgs = toolArgs;
    let message: AssistantMessage;
    try {
      message = await runImmediateHandler(handlers[tool.handlerId as keyof typeof handlers], { prompt, settings });
    } finally {
      promptInput.toolArgs = undefined;
    }
    assertToolExecutionResult(tool, message);
    if (message.mutation && selectedBook) await adoptStructureOfTurn(message);
    return message;
  };
  // A write of the turn can change what the book has (a new chapter, a new scene): the calls that follow in the same turn must find it, so the structure they work
  // on (the context, the page's and the loop's environment) is the one the write left, not the one the turn began with.
  const adoptStructureOfTurn = async (written: AssistantMessage): Promise<void> => {
    const changed = written.mutation?.changedPaths ?? [];
    if (!selectedBook || !context.structure || !changed.some((path) => /^chapters\//.test(path) || /^(?:characters|locations|factions|items|secrets|timelines)\//.test(path) || path === "book.md")) return;
    const fresh = await import("@/assistant/mutationRefresh").then(({ reloadStructureAfterWrite }) => reloadStructureAfterWrite({ book: selectedBook, token, branch })).catch(() => null);
    if (!fresh) return;
    context.structure = fresh;
    if (context.chapter) context.chapter = fresh.chapters.find((chapter) => chapter.slug === context.chapter?.slug) ?? context.chapter;
    if (context.paragraph) {
      const path = context.paragraph.path;
      context.paragraph = fresh.chapters.flatMap((chapter) => chapter.paragraphs).find((paragraph) => paragraph.path === path) ?? context.paragraph;
    }
    if (page) page.env.structure = fresh;
  };
  // An explicit shell request (for example repository merge recovery) is a read-only proposal for one turn.
  // It deliberately bypasses keyword/tool selection so the supplied task route and cost label are authoritative.
  if (capability) {
    await page?.readState?.();
    return answerFromContext({ ...promptInput, book: selectedBook, token });
  }
  // «What can I do with you?» is answered from the scope of the page, with no model: the same on any route, offline.
  if (isScopeHelpQuestion(prompt)) {
    const scope = (context.route ? scopeForRoute(context.route) : undefined) ?? scopeById("app")!;
    return buildScopeHelpMessage(prompt, settings, availableHandlerIds, scope, Boolean(selectedBook), (tool) => evaluateToolContract(tool, runtime));
  }
  if (isCreateFromResearchPrompt(prompt)) {
    return executeTool("create-from-research");
  }
  // «Chapter» on the Outline and on the autopilot's pages is the entry of the outline; «scaletta»/«outline» is the outline anywhere.
  const chapterReference = selectedBook && context.route ? resolveChapterReference(prompt, context.route) : null;
  if (chapterReference?.target === "ask") return whichChapterMessage(prompt, settings);
  if (chapterReference?.target === "outline" && classifyMutationIntent(prompt, "edit-outline") === "positive") return executeTool("edit-outline", "positive");
  // A model that calls tools chooses them itself (the page's first); the keyword rules below choose for one that cannot.
  const looped = await runWithTools({ ...promptInput, book: selectedBook, token }, executeTool, (tool) => isCopilotToolEnabled(settings, tool) && evaluateToolContract(tool, runtime).available);
  if (looped) return looped;
  // «How do I…?» is for the guides of the app, never for a tool that does the thing it names: a model without tool calls gets the guides' own words (the tool `help-how-to`, without the model).
  if (isHowToQuestion(prompt)) {
    const { findHowTo, howToAction, howToForAuthor } = await import("@/assistant/howTo/find");
    const found = await findHowTo(prompt, promptIsItalian(prompt, settings) ? "it" : "en");
    const action = howToAction(found);
    return { ...makeAssistantMessage("assistant", howToForAuthor(found)), ...(action ? { action } : {}) };
  }
  // The commands of the live reading (repeat the last stanzas, rewrite them, answer the proposal) for a model that cannot call tools: the same tools, chosen by their words.
  const live = liveReading ? detectLiveVoiceCommand(prompt, liveReading) : null;
  if (live && (live.command.op !== "answer" || plainConfirmation(prompt))) return executeTool(live.tool);
  // «Read chapter 3», «leggi questo paragrafo»: the same, for the reading (the keywords of the tool alone do not name a chapter).
  if (selectedBook && resolveReadAloudAction(prompt, context, selectedBook.id)) return executeTool("read-aloud");
  // The page's own rule comes before the general ones.
  const pageToolId = page?.capability.fallbackToolId?.(prompt);
  // A page that works without a book (the library, a saga) proposes its changes with no book open: the contract of the tool, which needs one, is not the check there; the switch is.
  if (pageToolId === "edit-page" && page?.capability.appLevel) {
    ensureBuiltinCopilotToolsRegistered();
    if (!isCopilotHandlerEnabled(settings, "edit-page")) return disabledCopilotToolMessage(settings, "edit-page");
    return handlers["edit-page"]();
  }
  if (pageToolId) return executeTool(pageToolId);
  const match = chooseToolMatch({ prompt, lowered, settings, spokenMode, evaluateContract: (tool) => evaluateToolContract(tool, runtime) }, availableHandlerIds);
  if (match && !match.enabled) return disabledCopilotToolMessage(settings, match.toolId);
  if (match?.toolId === "update-plot" && match.mutationIntent === "read-only") return executeTool("answer-from-context");
  if (match) {
    const done = await executeTool(match.toolId, match.mutationIntent);
    // A tool that found nothing to do (no destination in the words) leaves the request to the model's plain answer, when there is a book to answer from.
    return done.nothingDone && selectedBook ? executeTool("answer-from-context") : done;
  }

  // Fallback while the registry coverage is still growing. Keep existing behavior for unmatched prompts.
  let legacyHandlerId: keyof typeof handlers | null = null;
  if (looksLikeSearch(lowered)) legacyHandlerId = "search-book";
  else if (looksLikeBranchSwitch(lowered)) legacyHandlerId = "switch-branch";
  else if (looksLikeImportAttachment(lowered)) legacyHandlerId = "import-attachments";
  else if (looksLikeCreateChapter(lowered)) legacyHandlerId = "create-chapter";
  else if (looksLikeCreateParagraph(lowered)) legacyHandlerId = "create-paragraph";
  else if (looksLikeCreateEntity(lowered)) legacyHandlerId = "create-entity";
  else if (looksLikeCreateScript(lowered)) legacyHandlerId = "create-script";
  else if (looksLikeCreateDraft(lowered)) legacyHandlerId = "create-draft";
  else if (looksLikeUpdatePlot(lowered)) legacyHandlerId = "update-plot";
  else if (looksLikeWriteResume(lowered)) legacyHandlerId = "write-resume";
  else if (looksLikeRewrite(lowered)) legacyHandlerId = "rewrite-paragraph";
  else if (looksLikeNote(lowered)) legacyHandlerId = "create-note";
  else if (looksLikeReview(lowered)) legacyHandlerId = "review-context";
  else if (looksLikeSummary(lowered)) legacyHandlerId = "summarize-context";

  if (legacyHandlerId) {
    const tool = copilotToolRegistry.list().find((entry) => entry.handlerId === legacyHandlerId);
    if (!tool) throw new Error(`Copilot handler ${legacyHandlerId} has no tool descriptor.`);
    return executeTool(tool.id, handlerMutationIntent(lowered, legacyHandlerId) ?? undefined);
  }
  // A change that no rule recognised, made on a page that proposes its own changes, is about that page.
  if (page?.capability.proposeToolId && classifyMutationIntent(prompt, "edit-page") === "positive") return executeTool("edit-page", "positive");
  return executeTool("answer-from-context");
}

/**
 * The turn with the Copilot's tool loop (`@/assistant/copilotLoop`, loaded with it), when its route has a model that calls tools: `null` otherwise, and when the
 * loop failed before any tool of the catalogue ran (the keyword rules answer instead). What a tool of the catalogue throws is the turn's error, as it always was.
 */
async function runWithTools(input: PromptInput & { book: BookEntry | null; token: string }, executeTool: (toolId: string, mutationIntent?: MutationIntent, toolArgs?: CatalogueArgs) => Promise<AssistantMessage>, available: (tool: ReturnType<typeof copilotToolRegistry.list>[number]) => boolean): Promise<AssistantMessage | null> {
  const [{ routeCallsTools, runCopilotLoop }, { bookEnv }] = await Promise.all([import("@/assistant/copilotLoop"), import("@/assistant/pages/registry")]);
  // A request that names a chapter or a paragraph the book does not have is answered by the keyword rules, as it always was. On the Synopsis (and whenever
  // the request names it) «chapter N» is an entry of the Synopsis, which a planned chapter has before it is written: that is no missing chapter.
  const outlineChapter = input.context.route ? resolveChapterReference(input.prompt, input.context.route)?.target === "outline" : false;
  // A request that asks to create the chapter (or the scene) it names does not have it yet: the calls that follow it in the turn find it once it is written.
  const createsTarget = classifyMutationIntent(input.prompt, "create-chapter") === "positive" || classifyMutationIntent(input.prompt, "create-paragraph") === "positive";
  if (!routeCallsTools(input.settings, input.voice ? "voice" : "copilot") || (!outlineChapter && !createsTarget && unresolvedTargetMessage(input))) return null;
  ensureBuiltinCopilotToolsRegistered();
  await input.page?.readState?.();
  // The tools of the three environments take arguments (the units, the preset, the text of an instruction): the model calls them with them, and a tool turned
  // off in Settings, or without what it needs, is not offered.
  const environment = input.book && input.context.structure ? (await import("@/assistant/environment/registry")).ENVIRONMENT_TOOLS.filter((tool) => {
    const descriptor = copilotToolRegistry.get(tool.id);
    return Boolean(descriptor && available(descriptor));
  }) : [];
  // The tools of a page that works without a book run on that page's own environment (the page's tools); what the other pages' tools work on is the book, or nothing.
  const env = input.page && !input.page.capability.appLevel ? input.page.env : bookEnv({ ...input, book: input.book });
  let ran = false;
  try {
    return await runCopilotLoop({
      settings: input.settings,
      accountScope: input.accountScope,
      signal: input.signal,
      onText: input.loopText ?? input.onText,
      ...(input.voice ? { voice: true, ...(input.onSpoken ? { onSpoken: input.onSpoken } : {}), ...(input.onToolCall ? { onToolCall: input.onToolCall } : {}) } : {}),
      italian: promptIsItalian(input.prompt, input.settings),
      page: input.page ?? null,
      scope: input.context.route ? scopeForRoute(input.context.route) ?? null : null,
      env,
      // The plain answer is the turn's reply, and the batch of a page is its own tool's: neither is a tool of the catalogue in the loop. The tools of the
      // environments are there with their arguments (`bookTools`).
      catalogue: copilotToolRegistry.list().filter((tool) => tool.handlerId && tool.id !== "answer-from-context" && tool.id !== "edit-page" && !isEnvironmentToolId(tool.id) && available(tool)).map((tool) => ({ id: tool.id, name: tool.name, description: tool.description, keywords: tool.keywords, args: catalogueArgsLine(tool.id) ?? undefined })),
      bookTools: environment,
      prompt: input.prompt,
      target: input.token ? await resolveTargetBody(input, input.token) : null,
      messages: (instruction, request) => [buildSystemMessage(input, instruction, undefined, "tool"), buildUserMessage(input, request)],
      runCatalogueTool: async (toolId, args) => {
        ran = true;
        const message = await executeTool(toolId, undefined, args);
        // What an earlier call of the turn wrote (a new chapter) is in the structure the next call works on.
        if (env && input.context.structure) env.structure = input.context.structure;
        return message;
      },
    });
  } catch (error) {
    // A limit of the router or of the window refuses every call alike: the author is told which one, rather than answered by the keyword rules as if nothing was asked.
    if (ran || input.signal?.aborted || isRoutingLimitError(error)) throw error;
    return null;
  }
}

export function priorConversation(history: AssistantMessage[], currentPrompt: string): AssistantMessage[] {
  const last = history[history.length - 1];
  return last?.role === "user" && last.text.trim() === currentPrompt.trim() ? history.slice(0, -1) : history;
}

function looksLikeSummary(prompt: string): boolean { return /\b(summary|summar|riassunt|recap|overview)\b/.test(prompt); }

function looksLikeBranchSwitch(prompt: string): boolean { return /\b(branch)\b/.test(prompt) && /\b(switch|checkout|go to|usa il branch|vai sul branch|cambia branch|create|crea|new)\b/.test(prompt); }

function looksLikeWriteResume(prompt: string): boolean { return /\b(resume|riassunto|riassunti)\b/.test(prompt) && mentionsMutationVerb(prompt, "write-resume"); }

function looksLikeUpdatePlot(prompt: string): boolean { return /\b(plot|trama)\b/.test(prompt) && mentionsMutationVerb(prompt, "update-plot"); }

function looksLikeReview(prompt: string): boolean { return isEditorialReviewPrompt(prompt); }

function looksLikeNote(prompt: string): boolean { return /\b(note|notes|appunto|appunti|memo)\b/.test(prompt); }

function looksLikeRewrite(prompt: string): boolean { return /\b(rewrite|revise|fix|improve|polish|sistema|riscrivi|migliora|paragrafo)\b/.test(prompt); }

function looksLikeSearch(prompt: string): boolean { return /\b(search|find|lookup|cerca|trova|keyword|keywords|search for)\b/.test(prompt); }

function looksLikeCreateChapter(prompt: string): boolean { return mentionsMutationVerb(prompt, "create-chapter") && /\b(chapter|capitolo|capitoli|chapters)\b/.test(prompt); }

function looksLikeCreateParagraph(prompt: string): boolean { return mentionsMutationVerb(prompt, "create-paragraph") && /\b(paragraph|paragrafo|scene|scena|paragraphs|paragrafi|scenes)\b/.test(prompt); }

function looksLikeCreateEntity(prompt: string): boolean { return mentionsMutationVerb(prompt, "create-entity") && /\b(character|personaggio|personaggi|location|luogo|luoghi|faction|fazione|fazioni|item|oggetto|oggetti|secret|segreto|segreti|timeline|evento|eventi)\b/.test(prompt); }

function looksLikeCreateScript(prompt: string): boolean { return mentionsMutationVerb(prompt, "create-script") && /\b(script|scene script|scaletta scena)\b/.test(prompt); }

function looksLikeCreateDraft(prompt: string): boolean { return mentionsMutationVerb(prompt, "create-draft") && /\b(draft|bozza|drafts|bozze)\b/.test(prompt); }

function looksLikeImportAttachment(prompt: string): boolean { return /\b(import|attachment|allega|usa allegat|mettilo come|mettilo nel libro)\b/.test(prompt); }

export { applyParagraphRewrite } from "@/assistant/writers/contextAnswers";
export { targetReferenceMatchesSlug } from "@/assistant/writers/feedbackRewrite";
export { findCanonFileByPrompt } from "@/assistant/writers/targets";
export { draftImportChangedPaths } from "@/assistant/writers/create";
export { type EvaluationCriterionScore, extractEvaluationCriteria, resolveEvaluationCriteria, validateEvaluationScores, scoreEvaluationRouted } from "@/assistant/writers/evaluation";
export { appendAssistantNote } from "@/assistant/writers/notes";
export { systemContextBundle, pageStateBlock, userContextParts, userContextBundle, untrustedBlock, boundedUserParts, materialBlock, boundedUserPrompt } from "@/assistant/writers/prompt";
export { mutationMessage } from "@/assistant/writers/messages";
