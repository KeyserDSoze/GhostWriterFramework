import { Fragment, Suspense, lazy, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { chooseBranch } from "@/branches/memoryEdits";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  Bot,
  BookOpen,
  ChevronDown,
  ClipboardCheck,
  Copy,
  Download,
  FileText,
  Ghost,
  GitBranch,
  History,
  Loader2,
  LocateFixed,
  MessageSquarePlus,
  Mic,
  Paperclip,
  Pause,
  Plane,
  Play,
  Search,
  Send,
  Sparkles,
  Square,
  Trash2,
  Users,
  Volume2,
  Wand2,
  X,
} from "lucide-react";
import {
  createEmptyAssistantSession,
  invalidateAssistantSecretContext,
  useAssistantStore,
  type AssistantAttachment,
  type AssistantFileUpdate,
  type AssistantMessage,
  type AssistantSession,
  type AssistantSessionMeta,
  type ContextCompaction,
} from "@/assistant/store";
import { appendAssistantNote, applyParagraphRewrite, runAssistantPrompt } from "@/assistant/service";
import { attachedMaterial, attachmentTextCut } from "@/assistant/attachmentText";
import { MATERIAL_CHARS, splitPrompt } from "@/assistant/promptMaterial";
import { assistantMarkdownToRichPlainText, buildAssistantSessionMarkdown, buildAssistantSessionPdfBlob, hasAssistantSessionArchiveContent, renderAssistantMarkdownHtml } from "@/assistant/chatArtifacts";
import { AssistantArchiveProvenance } from "@/components/assistant/AssistantArchiveProvenance";
import { loadWriterContext, parseAppRoute } from "@/assistant/context";
import { bindReadAloudActionProvenance, readAloudReplaySource, resolveNavigateAction, resolveReadAloudAction, type ReadAloudAction } from "@/assistant/planner";
import { hydrateAssistantSessionArchive } from "@/assistant/chatCloud";
import { refreshAssistantSessionIndex } from "@/assistant/sessionIndex";
import { assistantSessionSaveQueue, assistantSessionSaveFingerprint, assistantSessionSaveRetryPlan, clearFailedAssistantSessionSaveFingerprint, upsertAssistantSessionMeta } from "@/assistant/sessionAutosave";
import { archiveForStorage, mergeAssistantSessionCompaction, storageArchiveCount } from "@/assistant/sessionCompaction";
import { activeCompaction, canUndoCompaction, chatCapability, chooseKeep, compactionCover, conversationToSend, KEEP_RECENT, summarizeConversation, summaryInForce, withCompaction, withNextUncompacted } from "@/assistant/contextCompaction";
import { attachmentsKey, chatContextOf, doesNotFit, estimateWithKept, summaryInputChars, summaryKey, wantsCompaction } from "@/assistant/chatContext";
import { listenToTurn, type TurnRequest, type TurnUsage } from "@/assistant/turnContext";
import { ContextRing, SlashMenu, slashCommandOf, useSlashMenu, type SlashCommandName } from "@/components/assistant/context/ContextRing";
import type { TooLargeNoticeData } from "@/components/assistant/context/ContextParts";
import { isAssistantRequestOwned, isConfirmedMutationOwned, type AssistantRequestOwner } from "@/assistant/sessionOwnership";
import { resolveChatNoteDestination, reusableChatNoteOperation, type ChatNoteDestination } from "@/assistant/chatNoteSave";
import { isMediaOperationOwned, stopMediaStreamTracks } from "@/assistant/mediaOwnership";
import { assistantActionToolId, policyTargetEnabled, quickActionToolId } from "@/assistant/toolPolicy";
import { hasAssistantActionProvenance, isBibleProposal, isOutlineProposal, isWholeProposal, OUTLINE_FILE, sourceRevisionFromFiles, validateAssistantAction } from "@/assistant/actionValidation";
import "@/i18n/outlineCopilot";
import "@/i18n/pageCopilot";
import "@/i18n/copilotScopes";
import "@/i18n/copilotApply";
import "@/i18n/bibleStudio";
import { conflictsOfChanges } from "@/assistant/decisionHold";
import { pageIdForRoute } from "@/assistant/pages/registry";
import { scopeById, scopeForRoute } from "@/assistant/scopes";
import { ModeToggle } from "@/components/assistant/scope/ModeToggle";
import { ScopeEmpty } from "@/components/assistant/scope/ScopeEmpty";
import { HEADER_BUTTON, ScopeHeader } from "@/components/assistant/scope/ScopeHeader";
import "@/i18n/localFirst";
import { FrozenProposalNotice } from "@/components/frozen/FrozenProposalNotice";
import { copilotToolRegistry, isCopilotToolIdEnabled } from "@/assistant/tools/registry";
import { ensureBuiltinCopilotToolsRegistered } from "@/assistant/tools/builtinTools";
import { ATTACHMENT_LIMITS, parseAttachments } from "@/assistant/attachments";
import type { AttachmentImportTarget } from "@/assistant/attachmentImport";
import { useSettings } from "@/drive/useSettings";
import { useSettingsStore } from "@/store/settingsStore";
import { useBooksStore } from "@/store/booksStore";
import { useAuthStore } from "@/store/authStore";
import { useFeedbackRewriteWorkflowStore } from "@/store/feedbackRewriteWorkflowStore";
import { useToast } from "@/components/ui/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { applyFailureText, conflictKindOf, deliveryNotice, withoutUpdate } from "@/assistant/applyDelivery";
import { useRepositorySyncStore } from "@/store/repositorySyncStore";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AutopilotAssistantTab } from "@/components/autopilot/AutopilotAssistantTab";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { bookStorageMode, resolveBookExportSettings, resolveWorkingCopyToken, type BookEntry, type ChatCapability } from "@/types/settings";
import { githubRemoteAvailability } from "@/github/remoteAvailability";
import { githubNeededMessage } from "@/assistant/tools/runtimeContract";
import { branchRevision } from "@/assistant/branchRevision";
import {
  compareBranches,
  createBranchFromBase,
  createPullRequest,
  deleteFile,
  getDefaultBranch,
  isGitHubFileNotFoundError,
  listBranchCommits,
  listBranches,
  listOpenPullRequests,
  loadFileContent,
  readFileWithSha,
  reorderParagraphsInChapter,
  type BranchDiffFile,
} from "@/github/githubClient";
import { confirmPullRequestProposal } from "@/assistant/pullRequestProposal";
import { GoogleFolderAccessError, uploadDriveFile } from "@/drive/exportDriveClient";
import "@/i18n/googleAccess";
import { createAssistantChatArchive, serializeAssistantChatArchive } from "@/assistant/chatArchive";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { speakText, splitIntoStrofe, transcribeAudio, type SpeechController } from "@/assistant/speech";
import { classifyConfirmationRouted, completeTextRouted, sttMode } from "@/assistant/router";
import { describeAiFailure } from "@/assistant/aiFailure";
import { saveRoutingLimitRaise, saveRoutingLimitRestore } from "@/assistant/routingLimitSave";
import { formatWhole } from "@/autopilot/format";
import { formatMoney } from "@/costs/money";
import { listenToRetries, retryNoticeText } from "@/assistant/retryNotice";
import { listenToPromptCuts, promptCutNote, type PromptCut } from "@/assistant/promptCut";
import { currentRequest, untrustedData } from "@/assistant/promptTrust";
import { FileDiff, PatchDiff } from "@/components/diff/DiffView";
import { commitAndPushTextFileMutation, RepositoryConflictError, resolveRepositoryHeadForMutation, sha256Text, type MutationDelivery } from "@/repository/safeRepositoryMutation";
import { applyCanonicalRevisionResults, currentRevisionToken, fileRevisionMatches, fileUpdateCounts, markFileUpdatesApplied, markFileUpdatesFailed, markFileUpdatesUndone, pendingFileUpdates, type AppliedFileUpdateResult } from "@/assistant/multiFileOperation";
import { buildCanonEntityDocument } from "@/narrarium/canon";
import { BrowserSpeechFallbackRequired } from "@/assistant/mediaFallback";
import { optionalRepositoryRead, repositoryErrorDescription } from "@/repository/repositoryError";
import { hasOpenFloatingLayer } from "@/lib/floatingLayer";
import { refreshBookAfterMutation, runPromptWithMutationRefresh } from "@/assistant/mutationRefresh";
import { captureLiveVoiceRewriteSnapshot, generateLiveVoiceRewrite, liveVoiceRewriteMatches, persistLiveVoiceRewrite, resolveLiveVoiceRewrite, type LiveVoiceRewriteContext, type LiveVoiceSource, type PendingLiveVoiceRewrite } from "@/assistant/liveVoiceRewrite";
import { commitCanonicalScriptMutation } from "@/narrarium/scriptLedger";
import { directSecretPath } from "@/assistant/secretPolicy";
import { deleteLocalChatSession, loadLocalChatSession, saveLocalChatSession } from "@/assistant/chatLocal";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { scrollBehavior } from "@/lib/motion";
import { beginUsageTask } from "@/costs/usageTasks";
import { onCopilotRequest, takeCopilotRequest } from "@/assistant/composerRequest";
import { EnvironmentActionCard } from "@/components/assistant/EnvironmentActionCard";
import "@/i18n/assistant";

ensureBuiltinCopilotToolsRegistered();

const ATTACHMENT_TARGETS = [
  { value: "paragraph", labelKey: "assistant.importParagraph" },
  { value: "chapter", labelKey: "assistant.importChapter" },
  { value: "note", labelKey: "assistant.importNote" },
  { value: "character", labelKey: "assistant.importCharacter" },
  { value: "location", labelKey: "assistant.importLocation" },
  { value: "faction", labelKey: "assistant.importFaction" },
  { value: "item", labelKey: "assistant.importItem" },
  { value: "secret", labelKey: "assistant.importSecret" },
  { value: "timeline", labelKey: "assistant.importTimeline" },
  { value: "script", labelKey: "assistant.importScript" },
  { value: "draft", labelKey: "assistant.importDraft" },
] as const;

type QuickAction = {
  id: string;
  labelKey: string;
  icon: typeof Sparkles;
  run: () => void;
  disabled?: boolean;
};

type MediaOperation = { generation: number; signal: AbortSignal };
type ConfirmedMutationOperation = { id: string; controller: AbortController; account: string | null; sessionId: string; bookId: string; branch: string; pathname: string };
type PendingDiffRevert = {
  file: BranchDiffFile;
  sourceBranch: string;
  destinationBranch: string;
  sourceHash: string | null;
  destinationHash: string | null;
};

export function speechRecognitionResultDelta(results: ArrayLike<{ 0?: { transcript?: string }; isFinal?: boolean }>, resultIndex: number) {
  const all = Array.from(results).map((result) => result[0]?.transcript ?? "").join(" ").trim();
  let hasFinal = false;
  const delta = Array.from(results).slice(resultIndex).map((result) => {
    if (result.isFinal) hasFinal = true;
    return result[0]?.transcript ?? "";
  }).join(" ").trim();
  return { all, delta, hasFinal };
}

export function diffRevertRevisionsMatch(pending: { sourceHash: string | null; destinationHash: string | null }, sourceHash: string | null, destinationHash: string | null) {
  return pending.sourceHash === sourceHash && pending.destinationHash === destinationHash;
}

/**
 * Where the Outline page reads and saves the outline (the book's working copy: one local commit, published with the book), for a proposal of the
 * Copilot for it. Loaded with the first such proposal the author applies, undoes or compares, not with the panel.
 */
async function outlineWorkingCopy(book: BookEntry, branch: string, journal: { by: "author" | "brainstorming"; language?: string }) {
  const [{ browserOutlineSource, outlineFilesAt }, { commitWithJournal }] = await Promise.all([import("@/outline/outlineSource"), import("@/outline/outlineJournal")]);
  const source = browserOutlineSource(book, branch);
  // A proposal applied, or taken back, is a series of the journal of the Synopsis too, in the same commit: the author's, or Brainstorming's.
  return { read: (paths: readonly string[]) => outlineFilesAt(source, paths), readOther: async (path: string) => (await source.readFiles([path]))[0]?.content ?? null, commit: (changes: Parameters<typeof commitWithJournal>[1], message: string) => commitWithJournal(source, changes, message, journal) };
}

/** Story Bible proposals use the same local working copy as the Synopsis, but do not add an outline journal entry. */
async function bibleWorkingCopy(book: BookEntry, branch: string) {
  const { browserOutlineSource } = await import("@/outline/outlineSource");
  const source = browserOutlineSource(book, branch);
  return {
    read: async (paths: readonly string[]) => {
      const files = new Map((await source.readFiles([...paths])).map((file) => [file.path, { content: file.content, sha: file.hash }]));
      return paths.map((path) => files.get(path) ?? null);
    },
    readOther: async (path: string) => (await source.readFiles([path]))[0]?.content ?? null,
    commit: (changes: Parameters<typeof source.commit>[0], message: string) => source.commit(changes, message),
  };
}

// Brainstorming's own parts (the Copilot's mode on the Planning pages): loaded the first time the panel is in that mode, and only the Planning pages enter it.
const brainstormParts = () => import("@/components/assistant/brainstorm/BrainstormPanelParts");
const BrainstormIdentity = lazy(() => brainstormParts().then((module) => ({ default: module.BrainstormIdentity })));
const BrainstormEmpty = lazy(() => brainstormParts().then((module) => ({ default: module.BrainstormEmpty })));
const BrainstormProposal = lazy(() => brainstormParts().then((module) => ({ default: module.BrainstormProposal })));
const BrainstormCapture = lazy(() => brainstormParts().then((module) => ({ default: module.BrainstormCapture })));
/** The review of a proposal for a page (the readers' batch…), loaded with the first one. */
const PageChangesReview = lazy(() => import("@/components/assistant/PageChangesReview"));
const SettingsActionCard = lazy(() => import("@/components/assistant/SettingsActionCard").then((module) => ({ default: module.SettingsActionCard })));
/** The choice between the author's version and the proposal's, for a file that changed after the proposal was made. */
const ApplyConflict = lazy(() => import("@/components/assistant/ApplyConflict"));
/** The change a locked decision of the book holds back, and the author's choice. */
const ApplyHold = lazy(() => import("@/components/assistant/ApplyHold"));

// The parts of the context of a chat shown only when there is something to show (#122): the marker of a compaction, a message that does not fit, the archived messages.
const contextParts = () => import("@/components/assistant/context/ContextParts");
const CompactionMarker = lazy(() => contextParts().then((module) => ({ default: module.CompactionMarker })));
const TooLargeNotice = lazy(() => contextParts().then((module) => ({ default: module.TooLargeNotice })));
const ArchivedMessages = lazy(() => contextParts().then((module) => ({ default: module.ArchivedMessages })));

/** The chat the ring measures before there is one: empty, in the mode of the panel. */
function emptyChat(brainstorming: boolean): Pick<AssistantSession, "mode" | "messages" | "attachments" | "archive" | "compactSummary"> {
  return { ...(brainstorming ? { mode: "brainstorming" as const } : {}), messages: [], attachments: [], compactSummary: "" };
}

/** What a turn told of its requests (`turnContext.ts`): the first request of the chat's own task, the provider's count of it, and of the whole turn. */
interface TurnRecord {
  request?: TurnRequest;
  usage?: TurnUsage;
  total: { inputTokens: number; cachedInputTokens: number; outputTokens: number };
}

/** What the request of a turn carried that tells whether the next one starts the same way (the cached share, `chatContext.ts`), and whether it set the last compaction aside. */
interface SentKeys {
  attachmentsKey: string;
  summaryKey: string;
  pasted: boolean;
  undone: boolean;
}

/** The conversation the model reads with a request: every message but the request itself, and, for a request sent again, only what came before it. */
function conversationBefore(messages: readonly AssistantMessage[], requestId: string, again: boolean): AssistantMessage[] {
  if (!again) return messages.filter((message) => message.id !== requestId);
  const at = messages.findIndex((message) => message.id === requestId);
  return at < 0 ? messages.filter((message) => message.id !== requestId) : messages.slice(0, at);
}

export function AssistantPanel() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const route = useMemo(() => parseAppRoute(location.pathname), [location.pathname]);
  const bookId = "bookId" in route ? route.bookId : undefined;
  const { branch } = useWorkingBranch(bookId);
  const { settings, patchSettings } = useSettingsStore();
  const bookEntryOf = (id: string) => settings.books.find((entry) => entry.id === id);
  const { structures, workingBranches, clearBook } = useBooksStore();
  const { save } = useSettings();
  const { user, accessToken } = useAuthStore();
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const composerCapabilityRef = useRef<ChatCapability | null>(null);
  const requestCapabilitiesRef = useRef(new Map<string, ChatCapability>());
  const workingOnId = useId();
  // A request a routing limit refused, to send again once the raised limit is in the settings (see `raiseRoutingLimitAndSend`).
  const [sendAgain, setSendAgain] = useState<{ prompt: string; messageId: string; capability?: ChatCapability } | null>(null);
  // The scope of the page: what the Copilot is for here (see `@/assistant/scopes`); every page has one, the pages that have a pack also name the page it works on first.
  const scope = useMemo(() => scopeForRoute(route) ?? scopeById("app")!, [route]);
  const workingOn = useMemo(() => {
    const id = pageIdForRoute(route);
    const title = id ? t(`pageCopilot.pages.${id}`, { defaultValue: t(scope.title) }) : t(scope.title);
    if (route.kind !== "canon" || !id) return { id: id ?? scope.id, label: title };
    const structure = structures[route.bookId];
    const entries = structure ? [...structure.characters, ...structure.locations, ...structure.factions, ...structure.items] : [];
    const name = entries.find((entry) => entry.path.endsWith(`/${route.slug}.md`))?.name ?? route.slug;
    return { id, label: `${title} · ${name}` };
  }, [route, scope, structures, t]);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const speechRecognitionRef = useRef<any>(null);
  const speechRecognitionTranscriptRef = useRef("");
  const speechRecognitionSentRef = useRef(false);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioContextRef = useRef<AudioContext | null>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const voiceModeRef = useRef(false);
  const waitingToneTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const notHeardTimerRef = useRef<number | null>(null);
  const waitingCueContextsRef = useRef(new Set<AudioContext>());
  const waitingCueTimersRef = useRef(new Set<number>());
  const mediaGenerationRef = useRef(0);
  const mediaAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const localAudioHandledRef = useRef(false);
  const localAudioDoneRef = useRef<Promise<void> | null>(null);
  // Live "strofe" memory: every spoken segment of the current reading, the live index,
  // and a pending rewrite proposal awaiting a spoken "yes"/"no" confirmation.
  const liveStrofeRef = useRef<string[]>([]);
  const liveStrofeSourcesRef = useRef<Array<LiveVoiceSource | null>>([]);
  const liveStrofeIndexRef = useRef(0);
  const speechControllerRef = useRef<SpeechController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const manualEndRef = useRef(false);
  const pendingRewriteRef = useRef<PendingLiveVoiceRewrite | null>(null);
  const activeBookIdRef = useRef(bookId);
  const activeBranchRef = useRef(branch);
  const activePathnameRef = useRef(location.pathname);
  const activeSecretPath = directSecretPath(route);
  const contextAccessGenerationRef = useRef(0);
  // The book's structure being loaded again by a request of its own (after a change it made, or after it failed, see `runPromptWithMutationRefresh`): not a change of the
  // context the request was made in, which would drop its reply, or the words of its failure, in silence.
  const ownRefreshRef = useRef(0);
  const contextAccessSnapshotRef = useRef({ pathname: location.pathname, bookId, branch, secretPath: activeSecretPath, settings, structures, workingBranches });
  const settingsRef = useRef(settings);
  const sessionSaveQueueRef = useRef(assistantSessionSaveQueue);
  const savedSessionFingerprintsRef = useRef(new Map<string, string>());
  const pendingSessionFingerprintsRef = useRef(new Map<string, string>());
  const autosaveAttemptsRef = useRef(new Map<string, { fingerprint: string; failedAttempts: number }>());
  const autosaveRetryTimerRef = useRef<number | null>(null);
  const [autosaveRetry, setAutosaveRetry] = useState(0);
  const [autosaveStatus, setAutosaveStatus] = useState<{ sessionId: string; kind: "retrying" | "stopped"; attempt?: number; message: string; retryable?: boolean } | null>(null);
  const compactionRunRef = useRef(0);
  // The compaction of the context (#122): one at a time, stopped with the panel; an automatic one once for each new message of a chat.
  const [compacting, setCompacting] = useState(false);
  const compactingRef = useRef(false);
  const compactionAbortRef = useRef<AbortController | null>(null);
  const compactionRunningRef = useRef<Promise<boolean> | null>(null);
  const autoCompactedRef = useRef<{ sessionId: string; messages: number } | null>(null);
  const [tooLarge, setTooLarge] = useState<TooLargeNoticeData | null>(null);
  const activePromptRef = useRef<(AssistantRequestOwner & { controller: AbortController }) | null>(null);
  const confirmedMutationRef = useRef<ConfirmedMutationOperation | null>(null);
  const attachmentRunRef = useRef(0);
  const activeAttachmentRunRef = useRef<number | null>(null);
  const attachmentAbortRef = useRef<AbortController | null>(null);
  const openSessionRunRef = useRef(0);
  const activeOpenSessionRunRef = useRef<number | null>(null);
  const openSessionAbortRef = useRef<AbortController | null>(null);
  const cloudAccountAbortRef = useRef(new AbortController());
  const {
    open,
    setOpen,
    launchMode,
    consumeLaunchMode,
    sessions,
    setSessions,
    currentSession,
    setCurrentSession,
    updateCurrentSession,
    busy,
    setBusy,
  } = useAssistantStore();
  // Brainstorming, the Copilot's mode on the Planning pages: its own chats, of its book only, and its own tools (`@/assistant/brainstorm`). The mode follows the page
  // (`useBrainstormModeSync`, in the launcher of the shell) and the toggle of the panel (`planningMode`).
  const brainstorming = useAssistantStore((state) => state.brainstorming);
  const planningMode = useAssistantStore((state) => state.planningMode);
  activeBookIdRef.current = bookId;
  activeBranchRef.current = branch;
  activePathnameRef.current = location.pathname;
  settingsRef.current = settings;

  const [draft, setDraft] = useState("");
  // How full the context of the chat is with what the author is writing (#122): the ring next to Send. Measured on the draft a moment behind the keys, never in their way.
  const deferredDraft = useDeferredValue(draft);
  const ringSession = currentSession ?? emptyChat(Boolean(brainstorming));
  const chatContext = useMemo(() => chatContextOf({ session: ringSession, settings, draft: deferredDraft, compacting }), [ringSession, settings, deferredDraft, compacting]);
  const canCompactNow = Boolean(currentSession && !busy && !compacting && compactionCover(currentSession, 1));
  const slashMenu = useSlashMenu(draft, (command) => void runSlashCommand(command), (command) => setDraft(command));
  // The notice of a message that did not fit is about the chat it was written in.
  useEffect(() => setTooLarge(null), [currentSession?.id]);
  const [contextLabel, setContextLabel] = useState("Narrarium");
  const [contextSummary, setContextSummary] = useState("");
  const [contextFiles, setContextFiles] = useState<string[]>([]);
  const [sessionContext, setSessionContext] = useState<ChatNoteDestination | undefined>();
  const [availableCount, setAvailableCount] = useState(0);
  const loadingSessions = useAssistantStore((state) => state.sessionsLoading);
  const [syncOpen, setSyncOpen] = useState(false);
  const [diffFiles, setDiffFiles] = useState<BranchDiffFile[]>([]);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [attachmentTarget, setAttachmentTarget] = useState<AttachmentImportTarget>("paragraph");
  const [fullScreen, setFullScreen] = useState(false);
  const [listening, setListening] = useState(false);
  const [autoSend, setAutoSend] = useState(false);
  const [speechController, setSpeechController] = useState<SpeechController | null>(null);
  const [voiceMode, setVoiceMode] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<"idle" | "listening" | "thinking" | "speaking" | "paused" | "not-heard">("idle");
  const [lastVoiceTranscript, setLastVoiceTranscript] = useState("");
  const [manualEnd, setManualEnd] = useState(false);
  const [livePaused, setLivePaused] = useState(false);
  const [liveStrofeCount, setLiveStrofeCount] = useState(0);
  const [liveStrofeIndex, setLiveStrofeIndex] = useState(0);
  const [diffMode, setDiffMode] = useState<Record<string, boolean>>({});
  const [previousContents, setPreviousContents] = useState<Record<string, string>>({});
  const [loadingDiffPath, setLoadingDiffPath] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"chat" | "history" | "autopilot">("chat");
  const [isMobile, setIsMobile] = useState(false);
  const [pendingDiffRevert, setPendingDiffRevert] = useState<PendingDiffRevert | null>(null);
  const [requestStatus, setRequestStatus] = useState("");
  /** What the chat says while the Copilot waits to ask a model again after a passing error; it takes the place of «Thinking…» until the reply is being written. */
  const [retryNotice, setRetryNotice] = useState<string | null>(null);
  /** The message whose change of the environments is being carried out now (its card shows it working). */
  const [runningEnvironmentAction, setRunningEnvironmentAction] = useState<string | null>(null);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 1023px)");
    const update = () => setIsMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (open && isMobile) setFullScreen(true);
  }, [open, isMobile]);

  useEffect(() => {
    voiceModeRef.current = voiceMode;
  }, [voiceMode]);

  useEffect(() => {
    if (!open) cancelMediaOperations({ disableVoice: true });
  }, [open]);

  useEffect(() => {
    cancelMediaOperations({ disableVoice: true });
    return () => cancelMediaOperations({ disableVoice: true, updateUi: false });
  }, [user?.provider, user?.email, accessToken]);

  useEffect(() => {
    manualEndRef.current = manualEnd;
  }, [manualEnd]);

  useLayoutEffect(() => {
    const previous = contextAccessSnapshotRef.current;
    if (previous.pathname !== location.pathname
      || previous.bookId !== bookId
      || previous.branch !== branch
      || previous.secretPath !== activeSecretPath
      || previous.settings !== settings
      || previous.structures !== structures
      || previous.workingBranches !== workingBranches) {
      const ownRefresh = ownRefreshRef.current > 0 && previous.structures !== structures && previous.pathname === location.pathname && previous.bookId === bookId && previous.branch === branch
        && previous.secretPath === activeSecretPath && previous.settings === settings && previous.workingBranches === workingBranches;
      contextAccessSnapshotRef.current = { pathname: location.pathname, bookId, branch, secretPath: activeSecretPath, settings, structures, workingBranches };
      if (!ownRefresh) {
        contextAccessGenerationRef.current += 1;
        activePromptRef.current?.controller.abort(new DOMException("The assistant context changed.", "AbortError"));
      }
    }
    pendingRewriteRef.current = resolveLiveVoiceRewrite(pendingRewriteRef.current, "source-switch").pending;
    confirmedMutationRef.current?.controller.abort(new DOMException("The confirmed mutation context changed.", "AbortError"));
  }, [currentSession?.id, bookId, branch, location.pathname, activeSecretPath, settings, structures, workingBranches]);

  useEffect(() => {
    cloudAccountAbortRef.current.abort();
    cloudAccountAbortRef.current = new AbortController();
    sessionSaveQueueRef.current.reset();
    savedSessionFingerprintsRef.current.clear();
    pendingSessionFingerprintsRef.current.clear();
    autosaveAttemptsRef.current.clear();
    if (autosaveRetryTimerRef.current !== null) window.clearTimeout(autosaveRetryTimerRef.current);
    autosaveRetryTimerRef.current = null;
    setAutosaveStatus(null);
    return () => {
      const session = useAssistantStore.getState().currentSession;
      if (session) void saveLocalChatSession(session).catch(() => undefined);
      cloudAccountAbortRef.current.abort();
      sessionSaveQueueRef.current.reset();
      savedSessionFingerprintsRef.current.clear();
      pendingSessionFingerprintsRef.current.clear();
      autosaveAttemptsRef.current.clear();
      if (autosaveRetryTimerRef.current !== null) window.clearTimeout(autosaveRetryTimerRef.current);
      autosaveRetryTimerRef.current = null;
      cancelSessionOperations();
    };
  }, [user?.provider, user?.email, accessToken]);

  const lastMessageText = currentSession?.messages[currentSession.messages.length - 1]?.text;
  useEffect(() => {
    if (busy) messagesEndRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "end" });
  }, [busy, lastMessageText]);

  useEffect(() => {
    let active = true;
    void loadWriterContext(location.pathname, settings, settings.books, structures, workingBranches, branch).then((ctx) => {
      if (!active) return;
      setContextLabel(ctx.title);
      setContextSummary(ctx.summary);
      setContextFiles(ctx.loadedFilePaths);
      setAvailableCount(ctx.availableFiles.length);
      setSessionContext(ctx.book && ctx.branch && ctx.noteTargetPath ? { bookId: ctx.book.id, owner: ctx.book.owner, repo: ctx.book.repo, branch: ctx.branch, noteTargetPath: ctx.noteTargetPath } : undefined);
    }).catch((error) => {
      if (!active) return;
      setContextFiles([]);
      setSessionContext(undefined);
      toast({ title: settings.ui.language === "it" ? "Impossibile caricare il contesto repository" : "Could not load repository context", description: String(error), variant: "destructive" });
    });
    return () => {
      active = false;
    };
  }, [branch, location.pathname, settings, structures, workingBranches]);

  useEffect(() => {
    if (!currentSession) return;
    const safe = invalidateAssistantSecretContext(currentSession, directSecretPath(route));
    if (safe !== currentSession) setCurrentSession(safe);
  }, [route, currentSession, setCurrentSession]);

  useEffect(() => {
    if (!open) return;
    void refreshAssistantSessionIndex(localWorkspaceScope())
      .catch((err) => {
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          toast({ title: t("assistant.toastLoadChatsFailed"), description: String(err), variant: "destructive" });
        }
      });
  }, [open, user, accessToken, setSessions, toast]);

  useEffect(() => {
    if (!currentSession) return;
    const fingerprint = assistantSessionSaveFingerprint(currentSession);
    const previousAttempt = autosaveAttemptsRef.current.get(currentSession.id);
    if (previousAttempt && previousAttempt.fingerprint !== fingerprint) {
      autosaveAttemptsRef.current.delete(currentSession.id);
      if (autosaveRetryTimerRef.current !== null) window.clearTimeout(autosaveRetryTimerRef.current);
      autosaveRetryTimerRef.current = null;
      setAutosaveStatus(null);
    }
    if (savedSessionFingerprintsRef.current.get(currentSession.id) === fingerprint || pendingSessionFingerprintsRef.current.get(currentSession.id) === fingerprint) return;
    const timer = setTimeout(() => {
      pendingSessionFingerprintsRef.current.set(currentSession.id, fingerprint);
      void saveLocalChatSession(currentSession)
        .then(() => {
          clearFailedAssistantSessionSaveFingerprint(pendingSessionFingerprintsRef.current, currentSession.id, fingerprint);
          savedSessionFingerprintsRef.current.set(currentSession.id, fingerprint);
          autosaveAttemptsRef.current.delete(currentSession.id);
          setAutosaveStatus(null);
          const state = useAssistantStore.getState();
          state.setSessions(upsertAssistantSessionMeta(state.sessions, currentSession, { fileId: currentSession.id }));
        })
        .catch((err) => {
          const failedAttempts = autosaveAttemptsRef.current.get(currentSession.id)?.fingerprint === fingerprint
            ? autosaveAttemptsRef.current.get(currentSession.id)!.failedAttempts
            : 0;
          const plan = assistantSessionSaveRetryPlan(err, failedAttempts);
          if (plan.kind === "retry") {
            if (!clearFailedAssistantSessionSaveFingerprint(pendingSessionFingerprintsRef.current, currentSession.id, fingerprint)) return;
            autosaveAttemptsRef.current.set(currentSession.id, { fingerprint, failedAttempts: plan.attempt });
            setAutosaveStatus({ sessionId: currentSession.id, kind: "retrying", attempt: plan.attempt, message: String(err) });
            autosaveRetryTimerRef.current = window.setTimeout(() => {
              autosaveRetryTimerRef.current = null;
              setAutosaveRetry((value) => value + 1);
            }, plan.delayMs);
          } else {
            setAutosaveStatus({ sessionId: currentSession.id, kind: "stopped", message: String(err), retryable: plan.reason === "exhausted" });
          }
          toast({ title: t("assistant.toastSaveChatFailed"), description: String(err), variant: "destructive" });
        });
    }, 100);
    return () => clearTimeout(timer);
  }, [currentSession, user, accessToken, toast, autosaveRetry]);

  // A chat that leaves the panel without the panel's own switch (Brainstorming starts or ends from the page, or from the launcher) is saved as it is.
  const previousSessionRef = useRef(currentSession);
  useEffect(() => {
    const previous = previousSessionRef.current;
    previousSessionRef.current = currentSession;
    if (!previous || previous.id === currentSession?.id) return;
    const fingerprint = assistantSessionSaveFingerprint(previous);
    if (savedSessionFingerprintsRef.current.get(previous.id) === fingerprint) return;
    void saveLocalChatSession(previous).then(() => {
      savedSessionFingerprintsRef.current.set(previous.id, fingerprint);
      const state = useAssistantStore.getState();
      state.setSessions(upsertAssistantSessionMeta(state.sessions, previous, { fileId: previous.id }));
    }).catch(() => undefined);
  }, [currentSession]);

  // Brainstorming opens the latest chat of its book, or a new one, once the list of the chats is read.
  const brainstormingBookId = brainstorming?.bookId;
  const needsBrainstormChat = Boolean(brainstorming) && !currentSession;
  useEffect(() => {
    if (!brainstormingBookId || !needsBrainstormChat) return;
    let active = true;
    void refreshAssistantSessionIndex(localWorkspaceScope()).catch(() => undefined).then(async () => {
      const state = useAssistantStore.getState();
      if (!active || state.brainstorming?.bookId !== brainstormingBookId || state.currentSession) return;
      const latest = state.sessions.find((session) => session.mode === "brainstorming" && session.bookId === brainstormingBookId);
      const loaded = latest ? await loadLocalChatSession(latest.fileId ?? latest.id).catch(() => null) : null;
      const now = useAssistantStore.getState();
      if (!active || now.brainstorming?.bookId !== brainstormingBookId || now.currentSession) return;
      now.setCurrentSession(loaded ?? createEmptyAssistantSession(now.brainstorming.title, undefined, { bookId: brainstormingBookId }));
      setActiveTab("chat");
    });
    return () => { active = false; };
  }, [brainstormingBookId, needsBrainstormChat]);

  // A chat keeps every message (#122): only one too large to keep moves to its lossless archive what its compaction in force already summarised (`storageArchiveCount`).
  useEffect(() => {
    if (!currentSession || busy || compacting) return;
    const count = storageArchiveCount(currentSession);
    if (!count) return;
    const sourceSession = currentSession;
    const runId = ++compactionRunRef.current;
    let cancelled = false;
    void archiveForStorage(sourceSession, count)
      .then((archived) => {
        if (cancelled || compactionRunRef.current !== runId) return;
        const state = useAssistantStore.getState();
        const merged = mergeAssistantSessionCompaction(state.currentSession, sourceSession.id, archived);
        if (merged && merged !== state.currentSession) state.setCurrentSession(merged);
      })
      .catch((err) => {
        if (!cancelled && compactionRunRef.current === runId) toast({ title: t("assistant.toastCompactionFailed"), description: String(err), variant: "destructive" });
      });
    return () => { cancelled = true; };
  }, [currentSession?.id, currentSession?.messages.length, currentSession?.contextCompactions?.length, busy, compacting, toast]);

  // After a turn, the chat compacts by itself when its next request would reach the threshold of the window (once for each new message: a chat that stays full after a
  // compaction is not compacted again until it has a new message).
  useEffect(() => {
    if (!currentSession || busy || compacting) return;
    // The author undid the last compaction for the next message: that message goes as they asked.
    if (activeCompaction(currentSession)?.skipNext && canUndoCompaction(currentSession)) return;
    if (!wantsCompaction(chatContextOf({ session: currentSession, settings, draft: "" }))) return;
    const last = autoCompactedRef.current;
    if (last && last.sessionId === currentSession.id && last.messages === currentSession.messages.length) return;
    autoCompactedRef.current = { sessionId: currentSession.id, messages: currentSession.messages.length };
    void compactContext("auto");
    // The panel's render of the moment compacts, with its settings: `compactContext` reads the chat from the store.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSession?.id, currentSession?.messages.length, currentSession?.contextLast?.at, settings, busy, compacting]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      compactionAbortRef.current?.abort();
      attachmentAbortRef.current?.abort(new DOMException("Attachment extraction cancelled.", "AbortError"));
      cancelMediaOperations({ disableVoice: true, updateUi: false });
    };
  }, []);

  function playWaitTick() {
    try {
      const context = new AudioContext();
      waitingCueContextsRef.current.add(context);
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = 660;
      gain.gain.value = 0.035;
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      const timer = window.setTimeout(() => {
        waitingCueTimersRef.current.delete(timer);
        oscillator.stop();
        waitingCueContextsRef.current.delete(context);
        void context.close().catch(() => undefined);
      }, 120);
      waitingCueTimersRef.current.add(timer);
    } catch {
      // Audio cues are best-effort only.
    }
  }

  function startWaitingTone() {
    stopWaitingTone();
    playWaitTick();
    waitingToneTimerRef.current = setInterval(playWaitTick, 1500);
  }

  function stopWaitingTone() {
    if (waitingToneTimerRef.current) {
      clearInterval(waitingToneTimerRef.current);
      waitingToneTimerRef.current = null;
    }
  }

  function ensureSession() {
    const existing = useAssistantStore.getState().currentSession;
    const brainstormingNow = useAssistantStore.getState().brainstorming;
    if (existing) {
      const safe = invalidateAssistantSecretContext(existing, directSecretPath(route));
      if (safe !== existing) {
        setCurrentSession(safe);
        return safe;
      }
      if (!existing.provenance && !existing.messages.length && sessionContext && existing.mode !== "brainstorming") {
        const bound = { ...existing, provenance: sessionContext };
        setCurrentSession(bound);
        return bound;
      }
      return existing;
    }
    const next = brainstormingNow
      ? createEmptyAssistantSession(brainstormingNow.title, undefined, { bookId: brainstormingNow.bookId })
      : createEmptyAssistantSession(contextLabel, sessionContext);
    setCurrentSession(next);
    return next;
  }

  function retryStoppedAutosave() {
    const sessionId = autosaveStatus?.sessionId;
    if (!sessionId) return;
    pendingSessionFingerprintsRef.current.delete(sessionId);
    autosaveAttemptsRef.current.delete(sessionId);
    setAutosaveStatus(null);
    setAutosaveRetry((value) => value + 1);
  }

  function cancelSessionOperations() {
    let releasedBusy = false;
    if (activePromptRef.current) {
      activePromptRef.current.controller.abort();
      activePromptRef.current = null;
      releasedBusy = true;
    }
    if (activeAttachmentRunRef.current !== null) {
      attachmentAbortRef.current?.abort(new DOMException("Attachment extraction cancelled.", "AbortError"));
      attachmentAbortRef.current = null;
      attachmentRunRef.current += 1;
      activeAttachmentRunRef.current = null;
      releasedBusy = true;
    }
    if (activeOpenSessionRunRef.current !== null) {
      openSessionAbortRef.current?.abort();
      openSessionAbortRef.current = null;
      openSessionRunRef.current += 1;
      activeOpenSessionRunRef.current = null;
      releasedBusy = true;
    }
    if (confirmedMutationRef.current) {
      confirmedMutationRef.current.controller.abort(new DOMException("The confirmed mutation was cancelled.", "AbortError"));
      confirmedMutationRef.current = null;
      releasedBusy = true;
    }
    if (releasedBusy) setBusy(false);
  }

  function beginConfirmedMutation(targetBookId: string, _expectedAccount: string | null): ConfirmedMutationOperation | null {
    const sessionId = useAssistantStore.getState().currentSession?.id;
    if (!sessionId) return null;
    confirmedMutationRef.current?.controller.abort(new DOMException("A newer confirmed mutation started.", "AbortError"));
    const operation = { id: crypto.randomUUID(), controller: new AbortController(), account: localWorkspaceScope(), sessionId, bookId: targetBookId, branch: activeBranchRef.current, pathname: activePathnameRef.current };
    confirmedMutationRef.current = operation;
    return operation;
  }

  function ownsConfirmedMutation(operation: ConfirmedMutationOperation): boolean {
    const currentSessionId = useAssistantStore.getState().currentSession?.id;
    const currentBookId = activeBookIdRef.current;
    if (confirmedMutationRef.current?.id !== operation.id || !currentSessionId || !currentBookId) return false;
    return isConfirmedMutationOwned(operation, {
      account: localWorkspaceScope(),
      sessionId: currentSessionId,
      bookId: currentBookId,
      branch: activeBranchRef.current,
      pathname: activePathnameRef.current,
    }, operation.controller.signal.aborted);
  }

  function finishConfirmedMutation(operation: ConfirmedMutationOperation): void {
    if (confirmedMutationRef.current?.id !== operation.id) return;
    confirmedMutationRef.current = null;
    setBusy(false);
  }

  function beginMediaOperation(): { generation: number; signal: AbortSignal } {
    cancelMediaOperations();
    const controller = new AbortController();
    mediaAbortRef.current = controller;
    return { generation: mediaGenerationRef.current, signal: controller.signal };
  }

  function currentMediaOperation(): { generation: number; signal: AbortSignal } {
    const current = mediaAbortRef.current;
    if (current && !current.signal.aborted) return { generation: mediaGenerationRef.current, signal: current.signal };
    return beginMediaOperation();
  }

  function ownsMediaOperation(generation: number, signal: AbortSignal): boolean {
    return mountedRef.current && isMediaOperationOwned(mediaGenerationRef.current, generation, signal.aborted);
  }

  function cancelMediaOperations(options: { disableVoice?: boolean; updateUi?: boolean } = {}) {
    mediaGenerationRef.current += 1;
    mediaAbortRef.current?.abort();
    mediaAbortRef.current = null;
    stopWaitingTone();
    stopSilenceMonitor();
    if (notHeardTimerRef.current) {
      clearTimeout(notHeardTimerRef.current);
      notHeardTimerRef.current = null;
    }
    for (const timer of waitingCueTimersRef.current) clearTimeout(timer);
    waitingCueTimersRef.current.clear();
    for (const context of waitingCueContextsRef.current) void context.close().catch(() => undefined);
    waitingCueContextsRef.current.clear();

    const recognition = speechRecognitionRef.current;
    speechRecognitionRef.current = null;
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try { recognition.abort?.(); } catch {}
      try { recognition.stop?.(); } catch {}
    }
    speechRecognitionTranscriptRef.current = "";
    speechRecognitionSentRef.current = true;

    const recorder = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      if (recorder.state === "recording") {
        try { recorder.stop(); } catch {}
      }
    }
    stopMediaStreamTracks(mediaStreamRef.current);
    mediaStreamRef.current = null;
    audioChunksRef.current = [];

    speechControllerRef.current?.stop();
    speechControllerRef.current = null;
    window.speechSynthesis?.cancel();
    localAudioHandledRef.current = false;
    localAudioDoneRef.current = null;
    pendingRewriteRef.current = resolveLiveVoiceRewrite(pendingRewriteRef.current, "interrupt").pending;
    if (options.disableVoice) voiceModeRef.current = false;

    if (options.updateUi !== false && mountedRef.current) {
      setListening(false);
      setSpeechController(null);
      setLivePaused(false);
      setVoiceStatus("idle");
      if (options.disableVoice) setVoiceMode(false);
    }
  }

  async function flushCurrentSessionBeforeSwitch(): Promise<boolean> {
    const session = useAssistantStore.getState().currentSession;
    if (!session) return true;
    const fingerprint = assistantSessionSaveFingerprint(session);
    if (savedSessionFingerprintsRef.current.get(session.id) === fingerprint) return true;
    try {
      await saveLocalChatSession(session);
      savedSessionFingerprintsRef.current.set(session.id, fingerprint);
      const state = useAssistantStore.getState();
      state.setSessions(upsertAssistantSessionMeta(state.sessions, session, { fileId: session.id }));
      return true;
    } catch (error) {
      toast({ title: t("assistant.toastSaveChatFailed"), description: String(error), variant: "destructive" });
      return false;
    }
  }

  async function newChat() {
    cancelSessionOperations();
    if (!await flushCurrentSessionBeforeSwitch()) return;
    const brainstormingNow = useAssistantStore.getState().brainstorming;
    setCurrentSession(brainstormingNow
      ? createEmptyAssistantSession(brainstormingNow.title, undefined, { bookId: brainstormingNow.bookId })
      : createEmptyAssistantSession(contextLabel, sessionContext));
    setActiveTab("chat");
    setOpen(true);
  }

  /**
   * The toggle «Brainstorm | Copilot» of the Planning pages. To the Copilot: Brainstorming's chat is saved and stays in the history of its book, and the Copilot's comes
   * back as it was. To Brainstorm: the Copilot's chat waits aside and the book's latest chat of Brainstorming opens. The mode itself is started by the shell.
   */
  async function switchMode(next: "brainstorm" | "copilot") {
    cancelSessionOperations();
    if (!await flushCurrentSessionBeforeSwitch()) return;
    useAssistantStore.getState().setPlanningMode(next, bookId);
    setActiveTab("chat");
  }

  function handleDragOver(event: React.DragEvent<HTMLDivElement>) {
    if (event.dataTransfer.types.includes("Files")) event.preventDefault();
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    void attachFiles(event.dataTransfer.files);
  }

  async function attachFiles(files: FileList | null) {
    if (!files?.length) return;
    const session = ensureSession();
    attachmentAbortRef.current?.abort(new DOMException("Attachment extraction replaced.", "AbortError"));
    const controller = new AbortController();
    attachmentAbortRef.current = controller;
    const runId = ++attachmentRunRef.current;
    activeAttachmentRunRef.current = runId;
    setBusy(true);
    try {
      const parsed: AssistantAttachment[] = await parseAttachments(Array.from(files), session.attachments, controller.signal);
      if (activeAttachmentRunRef.current !== runId) return;
      useAssistantStore.getState().updateSession(session.id, (current) => ({
        ...current,
        updatedAt: new Date().toISOString(),
        attachments: [...current.attachments, ...parsed],
      }));
      if (!session.messages.length) setOpen(true);
    } catch (err) {
      if (activeAttachmentRunRef.current === runId) {
        toast({ title: t("assistant.toastAttachFailed"), description: String(err), variant: "destructive" });
      }
    } finally {
      if (activeAttachmentRunRef.current === runId) {
        attachmentAbortRef.current = null;
        activeAttachmentRunRef.current = null;
        setBusy(false);
      }
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  /**
   * «Use this text as material»: what the box holds becomes material set apart (a text attachment marked `material`, read as data and never cut by the limits of the files), and the
   * box keeps only the words that ask (the instruction `splitPrompt` finds, else nothing), so that the request is a line the author can read and change.
   */
  function takeDraftAsMaterial() {
    const { instruction, material } = splitPrompt(draft);
    const text = (material || draft).trim();
    if (!text) return;
    const session = ensureSession();
    if (session.attachments.length >= ATTACHMENT_LIMITS.count) {
      toast({ title: t("assistant.toastAttachFailed"), description: t("pageCopilot.material.full", { count: ATTACHMENT_LIMITS.count }), variant: "destructive" });
      return;
    }
    const attachment: AssistantAttachment = {
      id: crypto.randomUUID(),
      name: t("pageCopilot.material.name", { characters: formatWhole(text.length) }),
      mimeType: "text/plain",
      kind: "text",
      sizeBytes: new TextEncoder().encode(text).length,
      textContent: text,
      estimatedTokens: Math.ceil(text.length / 4),
      material: true,
    };
    useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, updatedAt: new Date().toISOString(), attachments: [...current.attachments, attachment] }));
    setDraft(material ? instruction : "");
    composerRef.current?.focus();
  }

  function removeAttachment(id: string) {
    updateCurrentSession((current) => ({
      ...current,
      updatedAt: new Date().toISOString(),
      attachments: current.attachments.filter((attachment) => attachment.id !== id),
    }));
  }

  function appendDraftText(text: string) {
    setDraft((current) => current ? current + " " + text : text);
  }

  function stopSilenceMonitor() {
    if (silenceTimerRef.current) {
      clearInterval(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (audioContextRef.current) {
      void audioContextRef.current.close().catch(() => undefined);
      audioContextRef.current = null;
    }
  }

  function monitorSilence(stream: MediaStream) {
    const AudioContextCtor = window.AudioContext ?? (window as any).webkitAudioContext;
    if (!AudioContextCtor) return;
    const context: AudioContext = new AudioContextCtor();
    audioContextRef.current = context;
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    const buffer = new Uint8Array(analyser.frequencyBinCount);

    const SILENCE_THRESHOLD = 0.012;
    const SILENCE_MS = 1800;
    let hasSpoken = false;
    let silenceStart = 0;

    silenceTimerRef.current = setInterval(() => {
      analyser.getByteTimeDomainData(buffer);
      let sumSquares = 0;
      for (const value of buffer) {
        const normalized = (value - 128) / 128;
        sumSquares += normalized * normalized;
      }
      const rms = Math.sqrt(sumSquares / buffer.length);
      const now = Date.now();
      if (rms >= SILENCE_THRESHOLD) {
        hasSpoken = true;
        silenceStart = now;
      } else if (hasSpoken) {
        if (!silenceStart) silenceStart = now;
        if (now - silenceStart >= SILENCE_MS && mediaRecorderRef.current?.state === "recording") {
          mediaRecorderRef.current.stop();
        }
      }
    }, 150);
  }

  async function startSpeechToText(forceBrowser = false, candidateIndex = 0) {
    if (listening && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      return;
    }

    const operation = voiceModeRef.current ? currentMediaOperation() : beginMediaOperation();

    const mode = sttMode(settings, candidateIndex);
    if (!forceBrowser && mode === "none") {
      toast({ title: t("assistant.toastSttUnavailable"), description: t("assistant.sttBrowserUnsupported"), variant: "destructive" });
      return;
    }
    if (!forceBrowser && mode === "ai") {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!ownsMediaOperation(operation.generation, operation.signal)) {
          stopMediaStreamTracks(stream);
          return;
        }
        const recorder = new MediaRecorder(stream);
        mediaStreamRef.current = stream;
        audioChunksRef.current = [];
        mediaRecorderRef.current = recorder;
        setListening(true);
        if (voiceModeRef.current) setVoiceStatus("listening");
        // Manual mode: keep recording until the user explicitly presses "Done".
        if (!manualEndRef.current) monitorSilence(stream);
        recorder.ondataavailable = (event) => {
          if (!ownsMediaOperation(operation.generation, operation.signal)) return;
          if (event.data.size > 0) audioChunksRef.current.push(event.data);
        };
        recorder.onstop = async () => {
          stopSilenceMonitor();
          stopMediaStreamTracks(stream);
          if (mediaStreamRef.current === stream) mediaStreamRef.current = null;
          if (!ownsMediaOperation(operation.generation, operation.signal)) return;
          setListening(false);
          mediaRecorderRef.current = null;
          if (voiceModeRef.current) setVoiceStatus("thinking");
          try {
            const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || "audio/webm" });
            const transcript = (await transcribeAudio(blob, settings, operation.signal, candidateIndex, localWorkspaceScope())).trim();
            if (!ownsMediaOperation(operation.generation, operation.signal)) return;
            if (transcript) {
              if (voiceModeRef.current) void handleVoiceTranscript(transcript, operation.generation, operation.signal);
              else if (autoSend) void sendPrompt(transcript, { signal: operation.signal });
              else appendDraftText(transcript);
            } else if (voiceModeRef.current) {
              setLastVoiceTranscript(t("assistant.noSpeechHeard"));
              setVoiceStatus("idle");
            }
          } catch (err) {
            if (!ownsMediaOperation(operation.generation, operation.signal)) return;
            if (err instanceof BrowserSpeechFallbackRequired) {
              await startSpeechToText(true, err.nextCandidateIndex);
              return;
            }
            if (voiceModeRef.current) setVoiceStatus("idle");
            toast({ title: t("assistant.toastSttFailed"), description: String(err), variant: "destructive" });
          }
        };
        recorder.start();
      } catch (err) {
        if (!ownsMediaOperation(operation.generation, operation.signal)) return;
        stopSilenceMonitor();
        setListening(false);
        toast({ title: t("assistant.toastMicUnavailable"), description: String(err), variant: "destructive" });
      }
      return;
    }

    const browserFallbackIndex = forceBrowser ? candidateIndex : candidateIndex + 1;
    const SpeechRecognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      if (sttMode(settings, browserFallbackIndex) === "ai") {
        await startSpeechToText(false, browserFallbackIndex);
        return;
      }
      toast({ title: t("assistant.toastSttUnavailable"), description: t("assistant.sttBrowserUnsupported"), variant: "destructive" });
      return;
    }
    const recognition = new SpeechRecognition();
    speechRecognitionRef.current = recognition;
    speechRecognitionTranscriptRef.current = "";
    speechRecognitionSentRef.current = false;
    recognition.lang = settings.ui.language === "it" ? "it-IT" : "en-US";
    recognition.continuous = manualEndRef.current ? true : false;
    recognition.interimResults = voiceModeRef.current;
    let recognitionFailed = false;
    setListening(true);
    if (voiceModeRef.current) setVoiceStatus("listening");
    recognition.onresult = (event: any) => {
      if (!ownsMediaOperation(operation.generation, operation.signal)) return;
      const { all: transcript, delta: newTranscript, hasFinal } = speechRecognitionResultDelta(event.results, event.resultIndex ?? 0);
      if (transcript) speechRecognitionTranscriptRef.current = transcript;
      if (newTranscript) {
        // Manual mode: never auto-submit on a final result; wait for the Done button.
        if (voiceModeRef.current && hasFinal && !speechRecognitionSentRef.current && !manualEndRef.current) {
          speechRecognitionSentRef.current = true;
          try { recognition.stop(); } catch {}
          void handleVoiceTranscript(transcript, operation.generation, operation.signal);
        }
        else if (autoSend && !manualEndRef.current) void sendPrompt(transcript, { signal: operation.signal });
        else if (!voiceModeRef.current) appendDraftText(newTranscript);
      }
    };
    recognition.onerror = () => {
      if (!ownsMediaOperation(operation.generation, operation.signal)) return;
      recognitionFailed = true;
      speechRecognitionRef.current = null;
      speechRecognitionTranscriptRef.current = "";
      setListening(false);
      if (voiceModeRef.current) setVoiceStatus("idle");
      if (sttMode(settings, browserFallbackIndex) === "ai") void startSpeechToText(false, browserFallbackIndex);
      else toast({ title: t("assistant.toastSttFailed"), description: t("assistant.sttBrowserUnsupported"), variant: "destructive" });
    };
    recognition.onend = () => {
      if (!ownsMediaOperation(operation.generation, operation.signal)) return;
      if (recognitionFailed) return;
      speechRecognitionRef.current = null;
      setListening(false);
      const transcript = speechRecognitionTranscriptRef.current.trim();
      if (voiceModeRef.current && transcript && !speechRecognitionSentRef.current) {
        speechRecognitionSentRef.current = true;
        void handleVoiceTranscript(transcript, operation.generation, operation.signal);
        return;
      }
      if (voiceModeRef.current) {
        setLastVoiceTranscript(t("assistant.noSpeechHeard"));
        setVoiceStatus("not-heard");
        notHeardTimerRef.current = window.setTimeout(() => {
          notHeardTimerRef.current = null;
          if (ownsMediaOperation(operation.generation, operation.signal) && voiceModeRef.current) setVoiceStatus("idle");
        }, 1800);
      }
    };
    if (ownsMediaOperation(operation.generation, operation.signal)) {
      try {
        recognition.start();
      } catch (error) {
        speechRecognitionRef.current = null;
        setListening(false);
        if (sttMode(settings, browserFallbackIndex) === "ai") await startSpeechToText(false, browserFallbackIndex);
        else toast({ title: t("assistant.toastSttFailed"), description: String(error), variant: "destructive" });
      }
    }
  }

  function stopReading() {
    speechControllerRef.current?.stop();
    speechControllerRef.current = null;
    setSpeechController(null);
    setLivePaused(false);
  }

  function setLiveController(controller: SpeechController | null) {
    speechControllerRef.current = controller;
    setSpeechController(controller);
    setLivePaused(controller?.isPaused() ?? false);
  }

  /** Read prose as sentence-level "strofe", tracking the live index and heard count. */
  async function readText(text: string, opts?: { startIndex?: number; segments?: string[]; sources?: Array<LiveVoiceSource | null>; operation?: MediaOperation; trackLiveSource?: boolean }): Promise<SpeechController | null> {
    const operation = opts?.operation ?? (voiceModeRef.current ? currentMediaOperation() : beginMediaOperation());
    if (!ownsMediaOperation(operation.generation, operation.signal)) return null;
    stopReading();
    const segments = opts?.segments ?? splitIntoStrofe(text);
    const trackLiveSource = opts?.trackLiveSource !== false;
    if (trackLiveSource) {
      pendingRewriteRef.current = resolveLiveVoiceRewrite(pendingRewriteRef.current, "source-switch").pending;
      liveStrofeRef.current = segments;
      liveStrofeSourcesRef.current = opts?.sources?.length === segments.length ? opts.sources : segments.map(() => null);
      setLiveStrofeCount(segments.length);
    }
    const startIndex = Math.max(0, opts?.startIndex ?? 0);
    if (trackLiveSource) {
      liveStrofeIndexRef.current = startIndex;
      setLiveStrofeIndex(startIndex);
    }
    try {
      const controller = await speakText(text, settings, {
        accountScope: localWorkspaceScope(),
        segments,
        startIndex,
        signal: operation.signal,
        onSegment: (index) => {
          if (!ownsMediaOperation(operation.generation, operation.signal)) return;
          if (trackLiveSource) {
            liveStrofeIndexRef.current = index;
            setLiveStrofeIndex(index);
          }
        },
        onError: (error) => {
          if (!ownsMediaOperation(operation.generation, operation.signal)) return;
          toast({ title: t("assistant.toastTtsFailed"), description: String(error), variant: "destructive" });
        },
      });
      if (!ownsMediaOperation(operation.generation, operation.signal)) {
        controller.stop();
        return null;
      }
      setLiveController(controller);
      const clearController = () => {
        if (mountedRef.current && speechControllerRef.current === controller) {
          speechControllerRef.current = null;
          setSpeechController(null);
          setLivePaused(false);
        }
      };
      void controller.done.then(clearController, clearController);
      return controller;
    } catch (err) {
      if (!ownsMediaOperation(operation.generation, operation.signal)) return null;
      toast({ title: t("assistant.toastTtsFailed"), description: String(err), variant: "destructive" });
      return null;
    }
  }

  function pauseReading() {
    const controller = speechControllerRef.current;
    if (!controller) return;
    controller.pause();
    setLivePaused(true);
    if (voiceModeRef.current) setVoiceStatus("paused");
  }

  function resumeReading() {
    const controller = speechControllerRef.current;
    if (!controller) return;
    controller.resume();
    setLivePaused(false);
    if (voiceModeRef.current) setVoiceStatus("speaking");
  }

  function togglePauseReading() {
    const controller = speechControllerRef.current;
    if (!controller) return;
    if (controller.isPaused()) resumeReading();
    else pauseReading();
  }

  function lastAssistantReply(): AssistantMessage | undefined {
    return [...(currentSession?.messages ?? [])].reverse().find((message) => message.role === "assistant" && message.text.trim());
  }

  async function readLastAssistantReply() {
    const reply = lastAssistantReply();
    if (!reply) {
      toast({ title: t("assistant.noLastReply") });
      return;
    }
    await readText(reply.text);
  }

  async function copyAssistantMessage(text: string, mode: "markdown" | "formatted" = "markdown") {
    try {
      if (mode === "formatted" && "ClipboardItem" in window && navigator.clipboard.write) {
        const html = renderAssistantMarkdownHtml(text);
        const plain = assistantMarkdownToRichPlainText(text);
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": new Blob([plain], { type: "text/plain" }),
            "text/html": new Blob([html], { type: "text/html" }),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(mode === "markdown" ? text : assistantMarkdownToRichPlainText(text));
      }
      toast({ title: mode === "markdown" ? t("assistant.copiedMarkdown") : t("assistant.copiedFormatted") });
    } catch (err) {
      toast({ title: t("assistant.copyFailed"), description: String(err), variant: "destructive" });
    }
  }

  function downloadBlob(fileName: string, blob: Blob) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
  }

  function sessionFileBaseName(session: NonNullable<typeof currentSession>) {
    return (session.title || session.contextTitle || "chat")
      .toLowerCase()
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-+|-+$/g, "") || "chat";
  }

  async function summarizeLatestAssistantReplyText(text: string): Promise<string | null> {
    try {
      return await completeTextRouted(settings, [
        {
          role: "system",
          content: `Summarize the assistant reply below as a concise writer note in markdown. Keep only the useful takeaways and next actions. No frontmatter, no wrapper commentary. Respond in ${settings.ui.language === "it" ? "Italian" : "English"}.`,
        },
        { role: "user", content: `${currentRequest("Summarize this assistant reply.")}\n\n${untrustedData("prior_transcript", text)}` },
      ], "chat-resume", { accountScope: localWorkspaceScope(), label: "assistant:reply-summary" });
    } catch (err) {
      toast({ title: t("assistant.toastChatSummaryFailed"), description: String(err), variant: "destructive" });
      return null;
    }
  }

  async function saveCurrentChatAsNote(options: { mode: "full" | "reply-summary"; deleteAfter?: boolean }) {
    if (!currentSession?.messages.length) return;
    const sourceSessionId = currentSession.id;
    const resolved = resolveChatNoteDestination(currentSession, sessionContext);
    if (!resolved) {
      toast({ title: t("assistant.toastNoNoteTarget"), variant: "destructive" });
      return;
    }
    const destination = resolved.destination;
    const book = settings.books.find((entry) => entry.id === destination.bookId && entry.owner === destination.owner && entry.repo === destination.repo);
    if (!book) {
      toast({ title: t("assistant.toastNoNoteTarget"), variant: "destructive" });
      return;
    }
    const token = resolveWorkingCopyToken(book, settings);
    const language = settings.ui.language;
    const warning = resolved.legacyOrCrossBook
      ? language === "it" ? "La chat non appartiene al libro attualmente aperto o non ha una provenienza salvata. Conferma esplicitamente la destinazione." : "This chat does not belong to the currently open book or has no saved provenance. Explicitly confirm the destination."
      : language === "it" ? "Conferma la destinazione esatta della nota." : "Confirm the exact note destination.";
    const destinationLabel = `${book.name} (${destination.owner}/${destination.repo})\n${language === "it" ? "Ramo" : "Branch"}: ${destination.branch}\n${language === "it" ? "Percorso" : "Path"}: ${destination.noteTargetPath}`;
    if (!window.confirm(`${warning}\n\n${destinationLabel}`)) return;
    if (options.deleteAfter) {
      const lossyWarning = language === "it"
        ? "La nota non è un backup completo: omette contenuti degli allegati, payload completi di azioni/proposte, contenuti file proposti, snapshot di annullamento e identità cloud. Eliminare comunque la chat?"
        : "The note is not a complete backup: it omits attachment contents, full action/proposal payloads, proposed file contents, undo snapshots, and cloud identity. Delete the chat anyway?";
      if (!window.confirm(lossyWarning)) return;
    }
    const mutationOperation = beginConfirmedMutation(activeBookIdRef.current ?? destination.bookId, localWorkspaceScope());
    if (!mutationOperation) return;
    const latestReply = [...currentSession.messages].reverse().find((message) => message.role === "assistant" && message.text.trim());
    let noteBody = "";
    if (options.mode === "full") {
      noteBody = [`**Chat:** ${currentSession.title}`, "", buildAssistantSessionMarkdown(currentSession)].join("\n");
    } else {
      if (!latestReply?.text.trim()) {
        toast({ title: t("assistant.noLastReply"), variant: "destructive" });
        return;
      }
      const summary = await summarizeLatestAssistantReplyText(latestReply.text);
      if (!summary) return;
      noteBody = [`**Chat:** ${currentSession.title}`, "", summary.trim()].join("\n");
    }
    setBusy(true);
    let retired = false;
    try {
      await sessionSaveQueueRef.current.retire(sourceSessionId);
      retired = true;
      const latest = useAssistantStore.getState().currentSession;
      if (!latest || latest.id !== sourceSessionId) throw new Error("The selected chat changed before it could be archived.");
      const reusable = reusableChatNoteOperation(latest, options.mode, destination, Boolean(options.deleteAfter));
      const operation = reusable ?? { id: crypto.randomUUID(), mode: options.mode, destination, status: "pending" as const, deleteAfter: Boolean(options.deleteAfter), updatedAt: new Date().toISOString() };

      // A prior ambiguous delete may already have removed the cloud file. Never save it again before retrying deletion.
      if (!(options.deleteAfter && (operation.status === "note-saved" || operation.status === "delete-failed"))) {
        const pending = { ...latest, noteSaveOperation: { ...operation, status: "pending" as const, updatedAt: new Date().toISOString() } };
        await saveLocalChatSession(pending);
        if (!ownsConfirmedMutation(mutationOperation)) return;
        useAssistantStore.getState().setCurrentSession(pending);
        await appendAssistantNote({
          token,
          owner: book.owner,
          repo: book.repo,
          branch: destination.branch,
          path: destination.noteTargetPath,
          noteBody,
          idempotencyKey: operation.id,
          signal: mutationOperation.controller.signal,
        });
        if (!ownsConfirmedMutation(mutationOperation)) return;
        const noteSaved = { ...useAssistantStore.getState().currentSession!, noteSaveOperation: { ...operation, status: options.deleteAfter ? "note-saved" as const : "complete" as const, updatedAt: new Date().toISOString() } };
        await saveLocalChatSession(noteSaved);
        if (!ownsConfirmedMutation(mutationOperation)) return;
        useAssistantStore.getState().setCurrentSession(noteSaved);
      }
      await refreshBookAfterMutation({ book, token, branch: destination.branch });
      if (!ownsConfirmedMutation(mutationOperation)) return;
      if (options.deleteAfter) {
        const saved = useAssistantStore.getState().currentSession;
        await deleteLocalChatSession(sourceSessionId);
        const state = useAssistantStore.getState();
        state.setSessions(state.sessions.filter((entry) => entry.id !== sourceSessionId && entry.fileId !== saved?.fileId));
        state.setCurrentSession(null);
      } else {
        sessionSaveQueueRef.current.resume(sourceSessionId);
        retired = false;
      }
      toast({ title: t("assistant.toastChatNoteSaved") });
    } catch (err) {
      const state = useAssistantStore.getState();
      if (options.deleteAfter && state.currentSession?.id === sourceSessionId && state.currentSession.noteSaveOperation?.status === "note-saved") {
        state.setCurrentSession({ ...state.currentSession, noteSaveOperation: { ...state.currentSession.noteSaveOperation, status: "delete-failed", updatedAt: new Date().toISOString() } });
        // Keep the queue retired: the delete response may be ambiguous, so autosave must not recreate the file.
      } else if (retired) {
        sessionSaveQueueRef.current.resume(sourceSessionId);
      }
      if (ownsConfirmedMutation(mutationOperation)) toast({ title: t("assistant.toastChatNoteSaveFailed"), description: String(err), variant: "destructive" });
    } finally {
      finishConfirmedMutation(mutationOperation);
    }
  }

  async function exportCurrentChat(options: { format: "json" | "markdown" | "pdf"; destination: "download" | "drive" }) {
    if (!currentSession) return;
    const baseName = sessionFileBaseName(currentSession);
    setBusy(true);
    try {
      const exportSession = currentSession.losslessArchive?.head && !currentSession.losslessSegments?.length && user && accessToken
        ? await hydrateAssistantSessionArchive(user.provider, accessToken, currentSession, cloudAccountAbortRef.current.signal)
        : currentSession;
      const markdown = options.format === "markdown" ? buildAssistantSessionMarkdown(exportSession) : "";
      const artifact = options.format === "json"
        ? (() => {
            return { fileName: `${baseName}.narrarium-chat.json`, mimeType: "application/json", archive: createAssistantChatArchive(exportSession, user?.provider ?? "local", user?.providerAccountId ?? localWorkspaceScope()) };
          })()
        : options.format === "markdown"
        ? { fileName: `${baseName}.md`, mimeType: "text/markdown", blob: new Blob([markdown], { type: "text/markdown;charset=utf-8" }) }
        : { fileName: `${baseName}.pdf`, mimeType: "application/pdf", blob: await buildAssistantSessionPdfBlob(exportSession) };
      const blob = "archive" in artifact
        ? new Blob([await serializeAssistantChatArchive(artifact.archive)], { type: "application/json;charset=utf-8" })
        : artifact.blob;

      if (options.destination === "download") {
        downloadBlob(artifact.fileName, blob);
      } else {
        if (!bookId) throw new Error(t("assistant.toastChatDriveBookRequired"));
        const book = settings.books.find((entry) => entry.id === bookId);
        if (!book || !user || !accessToken) throw new Error(t("assistant.toastChatDriveUnavailable"));
        const exportSettings = resolveBookExportSettings(book);
        if (user.provider === "google" && !exportSettings.googleDriveFolderId) throw new Error(t("assistant.toastChatDriveTargetMissing"));
        if (user.provider === "microsoft" && !exportSettings.microsoftDriveFolderPath) throw new Error(t("assistant.toastChatDriveTargetMissing"));
        await uploadDriveFile(user.provider, accessToken, {
          googleFolderId: exportSettings.googleDriveFolderId,
          microsoftFolderPath: exportSettings.microsoftDriveFolderPath,
          fileName: artifact.fileName,
          mimeType: artifact.mimeType,
          blob,
        });
      }
      toast({ title: options.destination === "download" ? t("assistant.toastChatExported") : t("assistant.toastChatSavedToDrive") });
    } catch (err) {
      toast({ title: t("assistant.toastChatExportFailed"), description: err instanceof GoogleFolderAccessError ? t("googleAccess.folderAccess.body") : String(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  async function handleVoiceTranscript(transcript: string, generation: number, signal: AbortSignal) {
    if (!ownsMediaOperation(generation, signal)) return;
    setLastVoiceTranscript(transcript);
    setVoiceStatus("thinking");
    startWaitingTone();
    const reply = await sendPrompt(transcript, { spokenMode: true, signal });
    if (!ownsMediaOperation(generation, signal)) return;
    stopWaitingTone();
    if (!voiceModeRef.current) return;
    if (localAudioHandledRef.current) {
      await localAudioDoneRef.current?.catch(() => undefined);
      if (!ownsMediaOperation(generation, signal)) return;
      localAudioHandledRef.current = false;
      localAudioDoneRef.current = null;
      if (voiceModeRef.current) setVoiceStatus("idle");
      return;
    }
    if (reply?.text && !localAudioHandledRef.current) {
      setVoiceStatus("speaking");
      const controller = await readText(reply.text);
      await controller?.done.catch(() => undefined);
      if (!ownsMediaOperation(generation, signal)) return;
    }
    localAudioHandledRef.current = false;
    if (voiceModeRef.current) setVoiceStatus("idle");
  }

  function toggleVoiceMode() {
    setVoiceMode((enabled) => {
      const next = !enabled;
      voiceModeRef.current = next;
      if (!next) {
        cancelMediaOperations();
        setVoiceStatus("idle");
      } else {
        beginMediaOperation();
        setOpen(true);
        setVoiceStatus("idle");
      }
      return next;
    });
  }

  async function startVoiceTurn() {
    if (listening) {
      // Pressing while listening submits the current turn (works for manual mode too).
      if (mediaRecorderRef.current?.state === "recording") mediaRecorderRef.current.stop();
      speechRecognitionRef.current?.stop?.();
      return;
    }
    // While paused, let the user talk over the pause to issue strofe commands
    // WITHOUT tearing down the paused playback (resume can continue afterwards).
    if (voiceStatus === "paused") {
      await startSpeechToText();
      return;
    }
    if (voiceStatus === "thinking" || voiceStatus === "speaking") {
      interruptLiveVoice();
      return;
    }
    if (!voiceModeRef.current) {
      setVoiceMode(true);
      voiceModeRef.current = true;
    }
    await startSpeechToText();
  }

  /** Manual-mode "Done": stop capturing and submit whatever was heard. */
  function finishTurn() {
    if (!listening) return;
    if (mediaRecorderRef.current?.state === "recording") mediaRecorderRef.current.stop();
    speechRecognitionRef.current?.stop?.();
  }

  function interruptLiveVoice() {
    cancelMediaOperations();
  }

  function closeAssistant() {
    cancelMediaOperations({ disableVoice: true });
    cancelSessionOperations();
    setOpen(false);
  }

  function openAssistantChat() {
    cancelMediaOperations({ disableVoice: true });
    setOpen(true);
  }

  function openAssistantVoice() {
    cancelMediaOperations();
    voiceModeRef.current = true;
    setVoiceMode(true);
    beginMediaOperation();
    setOpen(true);
  }

  useEffect(() => {
    if (!launchMode) return;
    if (launchMode === "voice") openAssistantVoice();
    else openAssistantChat();
    consumeLaunchMode();
  }, [consumeLaunchMode, launchMode]);

  // A request made from the menu of a selection («Explain this», «Edit with a prompt…»): it waits in the composer for the author to complete and send it.
  useEffect(() => {
    const take = () => {
      const request = takeCopilotRequest();
      if (!request) return;
      composerCapabilityRef.current = request.capability ?? null;
      setDraft(request.text);
      window.requestAnimationFrame(() => {
        const field = composerRef.current;
        field?.focus();
        field?.setSelectionRange(field.value.length, field.value.length);
      });
    };
    take();
    return onCopilotRequest(take);
  }, []);

  /**
   * Compacts the context of the chat (#122): the older part of its conversation summarised (by the `chat-resume` route, else without a model), every message kept. Automatic
   * (`auto`: as many of the last messages kept as leave the next request under the threshold) or asked for (`manual`: the last ones kept as they are). `exclude` is a request on
   * its way, never summarised; `draft` the text it adds. Whether a compaction was made.
   */
  function compactContext(trigger: ContextCompaction["trigger"], options: { draft?: string; exclude?: string; signal?: AbortSignal } = {}): Promise<boolean> {
    if (compactingRef.current) return Promise.resolve(false);
    const running = runCompaction(trigger, options);
    compactionRunningRef.current = running;
    void running.finally(() => { if (compactionRunningRef.current === running) compactionRunningRef.current = null; });
    return running;
  }

  async function runCompaction(trigger: ContextCompaction["trigger"], options: { draft?: string; exclude?: string; signal?: AbortSignal }): Promise<boolean> {
    const session = useAssistantStore.getState().currentSession;
    if (!session || compactingRef.current || options.signal?.aborted) return false;
    const view = (source: AssistantSession): AssistantSession => (options.exclude ? { ...source, messages: source.messages.filter((message) => message.id !== options.exclude) } : source);
    const base = view(session);
    const before = chatContextOf({ session: base, settings, draft: options.draft ?? "" });
    const keep = trigger === "manual"
      ? [KEEP_RECENT, 2, 1].find((value) => compactionCover(base, value)) ?? -1
      : chooseKeep(base, (kept) => estimateWithKept(before, kept) < before.estimate.compactAt);
    const cover = keep < 0 ? null : compactionCover(base, keep);
    if (!cover) return false;
    const inForce = activeCompaction(session)?.id;
    compactingRef.current = true;
    setCompacting(true);
    const controller = new AbortController();
    compactionAbortRef.current = controller;
    const abort = () => controller.abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    setRequestStatus(t("pageCopilot.context.status.compacting"));
    try {
      const result = await summarizeConversation({ settings, accountScope: localWorkspaceScope(), signal: controller.signal, previous: summaryInForce(base), covered: cover.covered, italian: settings.ui.language === "it", maxChars: summaryInputChars(settings) });
      const latest = useAssistantStore.getState().currentSession;
      const stillThere = (current: AssistantSession) => current.messages.some((message) => message.id === cover.through.id) && activeCompaction(current)?.id === inForce;
      if (controller.signal.aborted || !latest || latest.id !== session.id || !stillThere(latest)) return false;
      const record: ContextCompaction = { id: crypto.randomUUID(), throughMessageId: cover.through.id, messageCount: cover.messageCount, coveredCount: cover.covered.length, summary: result.summary, source: result.source, trigger, at: new Date().toISOString(), beforeTokens: before.estimate.total, afterTokens: 0 };
      const after = chatContextOf({ session: view(withCompaction(latest, record)), settings, draft: options.draft ?? "" });
      const compaction = { ...record, afterTokens: after.estimate.total };
      useAssistantStore.getState().updateSession(session.id, (current) => (stillThere(current) ? withCompaction(current, compaction) : current));
      setRequestStatus(t("pageCopilot.context.status.compacted", { count: cover.covered.length }));
      return true;
    } catch {
      // Only a stop ends a compaction without a summary (`summarizeConversation` makes one without a model otherwise).
      return false;
    } finally {
      options.signal?.removeEventListener("abort", abort);
      if (compactionAbortRef.current === controller) compactionAbortRef.current = null;
      compactingRef.current = false;
      setCompacting(false);
    }
  }

  /**
   * Before a request goes (#122): the chat compacts when the request would reach the threshold, and a request that would not fit the window even then is not sent: the chat says
   * so with the numbers, and what the author can do. Whether the request may go.
   */
  async function prepareContext(requestId: string, text: string, signal: AbortSignal): Promise<boolean> {
    const view = (source: AssistantSession): AssistantSession => ({ ...source, messages: source.messages.filter((message) => message.id !== requestId) });
    // A compaction on its way (the one after the last turn) is waited for: the request goes with what it leaves.
    if (compactionRunningRef.current) await compactionRunningRef.current.catch(() => false);
    if (signal.aborted) return true;
    let session = useAssistantStore.getState().currentSession;
    if (!session) return true;
    let context = chatContextOf({ session: view(session), settings, draft: text });
    // «Undo for the next message»: this request carries what the last compaction summarised, as it is; it is not compacted again on the way.
    const undone = Boolean(activeCompaction(session)?.skipNext && canUndoCompaction(session));
    if (!undone && wantsCompaction(context)) {
      await compactContext("auto", { draft: text, exclude: requestId, signal });
      session = useAssistantStore.getState().currentSession;
      if (!session || signal.aborted) return true;
      context = chatContextOf({ session: view(session), settings, draft: text });
    }
    if (!doesNotFit(context.estimate)) return true;
    setTooLarge({
      total: context.estimate.total,
      budget: context.estimate.inputBudget,
      window: context.estimate.window.tokens,
      source: context.estimate.window.source,
      model: context.model?.model ?? t("pageCopilot.context.tooLarge.anyModel"),
      message: context.estimate.parts.request,
      compacted: Boolean(context.conversation.compaction),
      undone,
      canCompact: Boolean(compactionCover(view(session), 1)),
    });
    return false;
  }

  /** What a turn's first request carried and what its provider counted, kept with the chat: what the ring measures the next message against. The last compaction is back in force after a message that set it aside. */
  function recordTurn(sessionId: string, turn: TurnRecord, sent: SentKeys | null) {
    const request = turn.request;
    if (!sent) return;
    useAssistantStore.getState().updateSession(sessionId, (current) => {
      if (!request) return sent.undone ? withNextUncompacted(current, false) : current;
      const next: AssistantSession = {
        ...current,
        contextLast: {
          integrationId: request.integrationId,
          model: request.model,
          shape: request.shape,
          ...(turn.usage ? { usage: { inputTokens: turn.usage.inputTokens, cachedInputTokens: turn.usage.cachedInputTokens, outputTokens: turn.usage.outputTokens } } : {}),
          ...(turn.total.inputTokens > 0 ? { turn: { ...turn.total } } : {}),
          attachmentsKey: sent.attachmentsKey,
          summaryKey: sent.summaryKey,
          ...(sent.pasted ? { pasted: true } : {}),
          at: new Date().toISOString(),
        },
      };
      return sent.undone ? withNextUncompacted(next, false) : next;
    });
  }

  /** The keys of what a request carries (see `SentKeys`), taken when it goes. */
  function sentKeysOf(session: AssistantSession, prompt: string): SentKeys {
    const conversation = conversationToSend(session);
    const last = activeCompaction(session);
    return { attachmentsKey: attachmentsKey(session.attachments), summaryKey: summaryKey(conversation), pasted: Boolean(splitPrompt(prompt).material), undone: Boolean(last?.skipNext && conversation.compaction?.id !== last.id) };
  }

  /** The slash commands of the chat (#122): `/compact` compacts now, `/context` prints in the chat what the next message carries (a note of the chat, never sent). */
  async function runSlashCommand(command: SlashCommandName) {
    setDraft("");
    if (command === "/compact") {
      if (useAssistantStore.getState().busy || compactingRef.current) return;
      if (!(await compactContext("manual"))) {
        setRequestStatus(t("pageCopilot.context.status.nothing"));
        toast({ title: t("pageCopilot.context.status.nothing") });
      }
      composerRef.current?.focus();
      return;
    }
    const session = ensureSession();
    const latest = useAssistantStore.getState().currentSession ?? session;
    const context = chatContextOf({ session: latest, settings, draft: "" });
    const { contextReport } = await contextParts();
    const note: AssistantMessage = { id: crypto.randomUUID(), role: "system", text: contextReport(t, context, settings.costCurrency || "USD") };
    useAssistantStore.getState().updateSession(latest.id, (current) => ({ ...current, messages: [...current.messages, note] }));
    composerRef.current?.focus();
  }

  /**
   * Sends a request. `again` sends once more the author's message `again` (a request a routing limit refused, after the limit was raised): it is not added to the chat a second
   * time, and the model reads the conversation as it was before it.
   */
  async function sendPrompt(prompt: string, options?: { spokenMode?: boolean; signal?: AbortSignal; attachmentTarget?: AttachmentImportTarget; again?: string; capability?: ChatCapability }): Promise<AssistantMessage | null> {
    const accountScope = localWorkspaceScope();
    const requestCapability = options?.capability ?? composerCapabilityRef.current ?? undefined;
    composerCapabilityRef.current = null;
    const trimmed = prompt.trim();
    const command = options?.spokenMode || options?.again ? null : slashCommandOf(trimmed);
    if (command) {
      await runSlashCommand(command);
      return null;
    }
    if (!trimmed || useAssistantStore.getState().busy) return null;
    const session = ensureSession();
    const requestId = crypto.randomUUID();
    const controller = new AbortController();
    const requestOwner: AssistantRequestOwner = {
      requestId,
      sessionId: session.id,
      contextGeneration: contextAccessGenerationRef.current,
      pathname: location.pathname,
      bookId: bookId ?? null,
      branch,
      secretPath: activeSecretPath,
    };
    const abortFromCaller = () => controller.abort();
    if (options?.signal?.aborted) controller.abort();
    else options?.signal?.addEventListener("abort", abortFromCaller, { once: true });
    if (controller.signal.aborted) return null;
    activePromptRef.current = { ...requestOwner, controller };
    // The whole turn, its tools included, is one task of the Copilot in the costs: every call it makes carries this signal.
    const endUsageTask = beginUsageTask(controller.signal, { task: `copilot-${requestId}`, origin: "copilot" });
    const ownsRequest = () => isAssistantRequestOwned(
      activePromptRef.current,
      requestOwner,
      useAssistantStore.getState().currentSession?.id,
      {
        contextGeneration: contextAccessGenerationRef.current,
        pathname: activePathnameRef.current,
        bookId: activeBookIdRef.current ?? null,
        branch: activeBranchRef.current,
        secretPath: directSecretPath(parseAppRoute(activePathnameRef.current)),
      },
      controller.signal.aborted,
    );
    const mediaOperation = options?.spokenMode && options.signal
      ? { generation: mediaGenerationRef.current, signal: options.signal }
      : undefined;
    setBusy(true);
    setRequestStatus(t("assistant.thinking"));
    // Once for each retry, and only for this request: the status line says it quietly, and the region for the screen readers (polite) is told once.
    const stopListeningToRetries = listenToRetries(controller.signal, (notice) => {
      if (!ownsRequest()) return;
      const text = retryNoticeText(notice, t);
      setRetryNotice(text);
      setRequestStatus(text);
    });
    // What the router cut from this request to fit a model's window: the reply says it, with how much (`promptCut.ts`).
    const cuts: PromptCut[] = [];
    const stopListeningToCuts = listenToPromptCuts(controller.signal, (cut) => cuts.push(cut));
    // What the requests of this turn carried and what the provider counted (#122): the first request of the chat's own task is what its ring measures the next message against.
    const capability = chatCapability(session.mode);
    const turn: TurnRecord = { total: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 } };
    let sentKeys: SentKeys | null = null;
    const stopListeningToTurn = listenToTurn(controller.signal, {
      request: (request) => {
        if (request.capability === capability && !turn.request) turn.request = request;
      },
      usage: (usage) => {
        if (usage.capability !== capability) return;
        turn.usage ??= usage;
        turn.total.inputTokens += usage.inputTokens;
        turn.total.cachedInputTokens += usage.cachedInputTokens;
        turn.total.outputTokens += usage.outputTokens;
      },
    });
    // The text of the attached files that the limits of the attachments left out, said the same way (the Copilot's turn only: Brainstorming reads no files).
    let filesCut: { sent: number; total: number } | null = null;
    const withCuts = (text: string) => {
      const notes = [promptCutNote(cuts, t, formatWhole), filesCut ? t("pageCopilot.material.filesCut", { sent: formatWhole(filesCut.sent), total: formatWhole(filesCut.total) }) : ""].filter(Boolean);
      return notes.length ? `${text}\n\n${notes.join("\n\n")}` : text;
    };
    localAudioHandledRef.current = false;
    let streamedMessageId: string | null = null;
    // Whether this request loaded its book again (`ownRefreshRef`): until it ends, that is not a change of its context.
    let refreshedOwnBook = false;
    const updateStreamedReply = (text: string) => {
      if (!ownsRequest()) return;
      if (text) setRetryNotice(null);
      if (!text && !streamedMessageId) return;
      if (!streamedMessageId) {
        streamedMessageId = crypto.randomUUID();
        const streamedMessage: AssistantMessage = { id: streamedMessageId, role: "assistant", text, branch };
        useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, updatedAt: new Date().toISOString(), messages: [...current.messages, streamedMessage] }));
      } else {
        useAssistantStore.getState().updateSessionMessage(session.id, streamedMessageId, { text });
      }
    };
    try {
      if (session.mode === "brainstorming") return await askBrainstorming(trimmed, session, controller.signal, ownsRequest, accountScope, { onText: updateStreamedReply, streamedId: () => streamedMessageId, finish: withCuts, sent: (keys) => { sentKeys = keys; } }, options?.again);
      const booksState = useBooksStore.getState();
      const routeContext = await loadWriterContext(location.pathname, settings, settings.books, booksState.structures, booksState.workingBranches, branch);
      if (!ownsRequest()) return null;
      const book = routeContext.book;
      const token = book ? resolveWorkingCopyToken(book, settings) : "";
      const userMessage = { id: options?.again ?? crypto.randomUUID(), role: "user" as const, text: trimmed };
      if (requestCapability) requestCapabilitiesRef.current.set(userMessage.id, requestCapability);
      const secretPath = routeContext.route ? directSecretPath(routeContext.route) : null;
      useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, contextTitle: routeContext.title, updatedAt: new Date().toISOString(), messages: options?.again ? current.messages : [...current.messages, userMessage], sensitiveSecretPaths: secretPath ? [...new Set([...(current.sensitiveSecretPaths ?? []), secretPath])] : current.sensitiveSecretPaths }));
      setDraft("");
      const strofaReply = await tryHandleStrofaCommand(trimmed, mediaOperation);
      if (!ownsRequest()) return null;
      if (strofaReply) {
        const ownedReply = { ...strofaReply, branch: routeContext.branch };
        useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, contextTitle: routeContext.title, updatedAt: new Date().toISOString(), messages: [...current.messages, ownedReply] }));
        setOpen(true);
        setRequestStatus("");
        return ownedReply;
      }
      const localReply = await tryHandleLocalVoiceTool(trimmed, { context: routeContext, book, token, spokenMode: options?.spokenMode, operation: mediaOperation });
      if (!ownsRequest()) return null;
      if (localReply) {
        const ownedReply = { ...localReply, branch: routeContext.branch, action: localReply.action ? { ...localReply.action, branch: localReply.action.branch ?? routeContext.branch } : undefined };
        useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, contextTitle: routeContext.title, updatedAt: new Date().toISOString(), messages: [...current.messages, ownedReply] }));
        setOpen(true);
        setRequestStatus("");
        return ownedReply;
      }
      // The chat compacts first when the request would reach the threshold of the window, and a request that would not fit even then is not sent (#122).
      if (!(await prepareContext(userMessage.id, trimmed, controller.signal))) {
        if (!ownsRequest()) return null;
        if (!options?.again) useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, messages: current.messages.filter((message) => message.id !== userMessage.id) }));
        setDraft(trimmed);
        setRequestStatus(t("pageCopilot.context.tooLarge.title"));
        return null;
      }
      if (!ownsRequest()) return null;
      setTooLarge(null);
      const latestSession = useAssistantStore.getState().currentSession;
      if (!latestSession || latestSession.id !== session.id) return null;
      filesCut = attachmentTextCut(settings, latestSession.attachments);
      // What the request carries of the conversation: the summary in force and every message after it (#122).
      const toSend = conversationToSend(latestSession);
      sentKeys = sentKeysOf(latestSession, trimmed);
      const reply = await runPromptWithMutationRefresh(() => runAssistantPrompt({
        prompt: trimmed,
        context: routeContext,
        settings,
        book,
        branch,
        token,
        history: conversationBefore(toSend.messages, userMessage.id, Boolean(options?.again)),
        compactSummary: toSend.summary,
        compactedMessageCount: latestSession.compactedMessageCount,
        attachments: latestSession.attachments,
        attachmentTarget: options?.attachmentTarget,
        spokenMode: options?.spokenMode,
        signal: controller.signal,
        onText: updateStreamedReply,
        requestOwner: { requestId, sessionId: session.id },
        accountScope,
        ...(requestCapability ? { capability: requestCapability } : {}),
      }), async () => {
        if (!book) return;
        if (!refreshedOwnBook) ownRefreshRef.current += 1;
        refreshedOwnBook = true;
        await refreshBookAfterMutation({ book, token, branch: routeContext.branch ?? branch });
      });
      if (!ownsRequest()) return null;
      const actionBranch = reply.action?.kind === "read-aloud" ? routeContext.structure?.loadedBranch ?? branch : routeContext.branch;
      const ownedReply = { ...reply, text: withCuts(reply.text), branch: routeContext.branch, action: reply.action ? { ...reply.action, branch: reply.action.branch ?? actionBranch } : undefined };
      const finalReply = streamedMessageId ? { ...ownedReply, id: streamedMessageId } : ownedReply;
      if (streamedMessageId) {
        useAssistantStore.getState().updateSessionMessage(session.id, streamedMessageId, { text: ownedReply.text, action: ownedReply.action, branch: ownedReply.branch, mutation: ownedReply.mutation });
      } else {
        useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, contextTitle: routeContext.title, updatedAt: new Date().toISOString(), messages: [...current.messages, ownedReply] }));
      }
      setOpen(true);
      if (reply.action?.kind === "navigate" && isAssistantActionEnabled(reply.action)) {
        await executeNavigationAction(reply.action);
      } else if (reply.action?.kind === "read-aloud" && book && token && isAssistantActionEnabled(reply.action)) {
        const readBranch = routeContext.structure?.loadedBranch ?? branch;
        const spokenAction = await speakReadAloud(ownedReply.action as ReadAloudAction, book, token, readBranch, mediaOperation);
        if (spokenAction) useAssistantStore.getState().updateSessionMessage(session.id, finalReply.id, { action: spokenAction });
      }
      setRequestStatus("");
      return finalReply;
    } catch (err) {
      if (!ownsRequest()) return null;
      const failure = describeAiFailure(err, t, useSettingsStore.getState().settings);
      const errorMessage = { id: streamedMessageId ?? crypto.randomUUID(), role: "assistant" as const, text: failure?.text ?? (err instanceof Error ? err.message : t("assistant.requestFailed")), ...(failure?.action ? { action: failure.action } : {}), branch };
      if (streamedMessageId) useAssistantStore.getState().updateSessionMessage(session.id, streamedMessageId, { text: errorMessage.text, branch, ...(failure?.action ? { action: failure.action } : {}) });
      else useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, updatedAt: new Date().toISOString(), messages: [...current.messages, errorMessage] }));
      setRequestStatus(errorMessage.text);
      return errorMessage;
    } finally {
      options?.signal?.removeEventListener("abort", abortFromCaller);
      stopListeningToRetries();
      stopListeningToCuts();
      stopListeningToTurn();
      recordTurn(session.id, turn, sentKeys);
      if (refreshedOwnBook) ownRefreshRef.current -= 1;
      endUsageTask();
      setRetryNotice(null);
      if (controller.signal.aborted) setRequestStatus("");
      if (activePromptRef.current?.requestId === requestId) {
        activePromptRef.current = null;
        setBusy(false);
      }
    }
  }

  // A request a routing limit refused, sent again once the raised limit is in the settings (the render after the click has them).
  useEffect(() => {
    if (!sendAgain) return;
    setSendAgain(null);
    void sendPrompt(sendAgain.prompt, { again: sendAgain.messageId, capability: sendAgain.capability });
    // The request is sent by the render that has the new settings, once: `sendPrompt` is that render's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendAgain]);

  /** The limit of a refusal, as the chat says it: tokens with the separators of the app's language, a cost in the currency of the settings. */
  function routingLimitValue(key: "maxTokenAttempts" | "maxEstimatedCost", value: number): string {
    return key === "maxTokenAttempts" ? formatWhole(value) : formatMoney(value, settings.costCurrency || "USD");
  }

  /** «Raise the limit and send»: the limit is raised in the settings (the one it replaces remembered), the message says so, and the author's request is sent again. */
  function raiseRoutingLimitAndSend(message: AssistantMessage) {
    const action = message.action;
    if (action?.kind !== "raise-routing-limit" || action.raised) return;
    const session = useAssistantStore.getState().currentSession;
    const at = session?.messages.findIndex((entry) => entry.id === message.id) ?? -1;
    const request = at > 0 ? [...session!.messages.slice(0, at)].reverse().find((entry) => entry.role === "user") : undefined;
    void saveRoutingLimitRaise(action);
    useAssistantStore.getState().updateMessage(message.id, { action: { ...action, raised: true }, text: `${message.text}\n\n${t("autopilot.failure.routingLimit.raised", { from: routingLimitValue(action.key, action.from), to: routingLimitValue(action.key, action.to) })}` });
    // Sent once the settings are the new ones (the next render has them).
    const capability = requestCapabilitiesRef.current.get(request?.id ?? "");
    if (request) setSendAgain({ prompt: request.text, messageId: request.id, ...(capability ? { capability } : {}) });
  }

  /** «Put back»: the limit a refusal raised is back to the value the author had. */
  function restoreRoutingLimit(message: AssistantMessage) {
    const action = message.action;
    if (action?.kind !== "raise-routing-limit" || !action.raised) return;
    void saveRoutingLimitRestore(action.key, action.from);
    useAssistantStore.getState().updateMessage(message.id, { action: undefined, text: `${message.text}\n\n${t("autopilot.failure.routingLimit.restored", { value: routingLimitValue(action.key, action.from) })}` });
  }

  /** Adds what a proposal kept aside (the author's own entries of the Synopsis, `review.optional`) to what Apply writes: nothing is written by this, only the proposal changes. */
  function includeOptionalUpdates(message: AssistantMessage) {
    const action = message.action;
    if (action?.kind !== "apply-file-updates" || !action.review?.optional) return;
    const { optional, ...review } = action.review;
    const sourceRevisions = { ...action.sourceRevisions, ...optional.sourceRevisions };
    const added = new Set(optional.rows);
    useAssistantStore.getState().updateMessage(message.id, {
      action: {
        ...action,
        updates: [...action.updates, ...optional.updates],
        sourceRevisions,
        sourceRevision: sourceRevisionFromFiles(sourceRevisions),
        review: { ...review, rows: review.rows.map((row) => (added.has(row.id) ? { ...row, change: "edited" as const, kind: undefined } : row)) },
      },
    });
  }

  /**
   * A request to Brainstorming: its own runner (loaded with its first request), with only its own tools and the Synopsis of its book as its context.
   * None of the Copilot's tools, local commands or voice commands is reached from here.
   */
  async function askBrainstorming(prompt: string, session: AssistantSession, signal: AbortSignal, ownsRequest: () => boolean, accountScope: string | null, stream: { onText: (text: string) => void; streamedId: () => string | null; finish: (text: string) => string; sent: (keys: SentKeys) => void }, again?: string): Promise<AssistantMessage | null> {
    const book = session.bookId ? settings.books.find((entry) => entry.id === session.bookId) ?? null : null;
    const userMessage: AssistantMessage = { id: again ?? crypto.randomUUID(), role: "user", text: prompt };
    if (!again) useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, updatedAt: new Date().toISOString(), messages: [...current.messages, userMessage] }));
    setDraft("");
    // As the Copilot: compacted first when the request would reach the threshold, and not sent when it would not fit even then (#122).
    if (!(await prepareContext(userMessage.id, prompt, signal))) {
      if (!ownsRequest()) return null;
      if (!again) useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, messages: current.messages.filter((message) => message.id !== userMessage.id) }));
      setDraft(prompt);
      setRequestStatus(t("pageCopilot.context.tooLarge.title"));
      return null;
    }
    setTooLarge(null);
    const { runBrainstormPrompt } = await import("@/assistant/brainstorm/runner");
    const latest = useAssistantStore.getState().currentSession;
    if (!ownsRequest() || !latest || latest.id !== session.id) return null;
    const toSend = conversationToSend(latest);
    stream.sent(sentKeysOf(latest, prompt));
    // What the Design tools of the Studio work on, as the Copilot's tools have it: the book of the request. Without it (no book, an unreadable one) only Brainstorming's own tools are there.
    const pageEnv = book ? await brainstormPageEnv(book, prompt, accountScope, signal) : null;
    const reply = await runBrainstormPrompt({
      prompt,
      settings,
      book,
      branch,
      structure: book ? useBooksStore.getState().structures[book.id] : undefined,
      history: conversationBefore(toSend.messages, userMessage.id, Boolean(again)),
      ...(toSend.summary ? { summary: toSend.summary } : {}),
      signal,
      accountScope,
      onText: stream.onText,
      ...(attachedMaterial(latest.attachments) ? { material: attachedMaterial(latest.attachments) } : {}),
      scope,
      pageEnv,
    });
    if (!ownsRequest()) return null;
    // A turn that said what it was doing (the chapters of a pasted synopsis it read) ends in the same message.
    const streamed = stream.streamedId();
    const owned: AssistantMessage = { ...reply, text: stream.finish(reply.text), ...(streamed ? { id: streamed } : {}), branch, ...(reply.action ? { action: { ...reply.action, branch: reply.action.branch ?? branch } } : {}) };
    if (streamed) useAssistantStore.getState().updateSessionMessage(session.id, streamed, { text: owned.text, action: owned.action, branch });
    else useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, updatedAt: new Date().toISOString(), messages: [...current.messages, owned] }));
    setRequestStatus("");
    return owned;
  }

  async function brainstormPageEnv(book: BookEntry, prompt: string, accountScope: string | null, signal: AbortSignal) {
    try {
      const booksState = useBooksStore.getState();
      const [context, { bookEnv }] = await Promise.all([
        loadWriterContext(location.pathname, settings, settings.books, booksState.structures, booksState.workingBranches, branch),
        import("@/assistant/pages/registry"),
      ]);
      return bookEnv({ context, settings, book, branch, token: resolveWorkingCopyToken(book, settings), prompt, accountScope, signal });
    } catch {
      return null;
    }
  }

  async function tryHandleLocalVoiceTool(
    prompt: string,
    input: {
      context: Awaited<ReturnType<typeof loadWriterContext>>;
      book: Awaited<ReturnType<typeof loadWriterContext>>["book"];
      token: string;
      spokenMode?: boolean;
      operation?: MediaOperation;
    },
  ): Promise<AssistantMessage | null> {
    // No-LLM navigation: "apri il reader", "vai al capitolo 3", "open research".
    const navAction = resolveNavigateAction(prompt, input.context, input.book?.id ?? null);
    if (navAction && isAssistantActionEnabled(navAction)) {
      navigate(navAction.to);
      const reply = makeAssistantReply(t("assistant.navigatingTo", { target: navAction.label ?? navAction.to }));
      reply.action = navAction;
      return reply;
    }

    // No-LLM read-aloud: "leggi questo paragrafo", "read chapter 3".
    if (!input.book || !input.token || !input.context.structure) return null;
    const readAction = resolveReadAloudAction(prompt, input.context, input.book.id);
    if (readAction && isAssistantActionEnabled(readAction)) {
      const sourceAction = { ...readAction, branch: input.context.structure.loadedBranch };
      const spokenAction = await speakReadAloud(sourceAction, input.book, input.token, sourceAction.branch, input.operation);
      if (!spokenAction) return makeAssistantReply(t("assistant.readTargetEmpty"));
      const reply = makeAssistantReply(t("assistant.readingTarget", { title: readAction.title }));
      reply.action = spokenAction;
      return reply;
    }

    return null;
  }

  /** Load the read-aloud target paths and speak them via TTS. Returns false when there is nothing to read. */
  async function speakReadAloud(
    action: ReadAloudAction,
    book: NonNullable<Awaited<ReturnType<typeof loadWriterContext>>["book"]>,
    token: string,
    readBranch: string,
    requestedOperation?: MediaOperation,
  ): Promise<ReadAloudAction | null> {
    const operation = requestedOperation ?? (voiceModeRef.current ? currentMediaOperation() : beginMediaOperation());
    if (!ownsMediaOperation(operation.generation, operation.signal)) return null;
    const raws = await Promise.all(action.paths.map((path) => loadFileContent(token, book.owner, book.repo, path, readBranch)));
    if (!ownsMediaOperation(operation.generation, operation.signal)) return null;
    const documents = await Promise.all(raws.map(async (raw, index) => {
      const text = action.includeFrontmatter ? raw.trim() : stripFrontmatterForSpeech(raw);
      const source = {
        bookId: book.id,
        owner: book.owner,
        repo: book.repo,
        branch: readBranch,
        path: action.paths[index],
        sourceHash: await sha256Text(raw),
        sourceContent: raw,
      };
      const segments = splitIntoStrofe(text);
      return { text, segments, source, sources: segments.map(() => source) };
    }));
    const text = documents.map((document) => document.text).filter(Boolean).join("\n\n");
    const segments = documents.flatMap((document) => document.segments);
    const sources = documents.flatMap((document) => document.sources);
    if (!text.trim()) return null;
    const sourceRevisions = Object.fromEntries(documents.map((document, index) => [action.paths[index], document.source.sourceHash]));
    const boundAction = bindReadAloudActionProvenance(action, { owner: book.owner, repo: book.repo, branch: readBranch, sourceRevisions });
    localAudioHandledRef.current = true;
    setVoiceStatus("speaking");
    const controller = await readText(text, { operation, segments, sources });
    if (!controller) return null;
    if (!ownsMediaOperation(operation.generation, operation.signal)) {
      controller.stop();
      return null;
    }
    localAudioDoneRef.current = controller.done;
    return boundAction;
  }

  /** Re-run a read-aloud action attached to a rendered message (manual "play" button). */
  async function replayReadAloud(messageIndex: number) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "read-aloud") return;
    const action = message.action;
    if (!requireAssistantActionEnabled(action)) return;
    const source = readAloudReplaySource(action);
    const book = source ? settings.books.find((entry) => entry.id === source.bookId && entry.owner === source.owner && entry.repo === source.repo) : undefined;
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!source || !book || !token) {
      toast({ title: t("assistant.rewriteSourceChanged") });
      return;
    }
    localAudioHandledRef.current = false;
    const spokenAction = await speakReadAloud(action, book, token, source.branch);
    if (!spokenAction) toast({ title: t("assistant.readTargetEmpty") });
  }

  function makeAssistantReply(text: string): AssistantMessage {
    return { id: crypto.randomUUID(), role: "assistant", text };
  }

  /** The strofa currently being spoken (or last one if playback already finished). */
  function liveStrofaIndex(): number {
    const total = liveStrofeRef.current.length;
    if (!total) return -1;
    return Math.min(liveStrofeIndexRef.current, total - 1);
  }

  /** Parse "ultime N", "ultima", "N strofe fa" → inclusive [from, to] window of indices. */
  function parseStrofaWindow(lower: string): { from: number; to: number } | null {
    const live = liveStrofaIndex();
    if (live < 0) return null;
    const numberWords: Record<string, number> = {
      una: 1, uno: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6,
      one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
    };
    const readWord = (raw?: string): number | null => {
      if (!raw) return null;
      const digits = raw.match(/\d+/);
      if (digits) return Math.max(1, parseInt(digits[0], 10));
      const word = raw.trim().toLowerCase();
      return numberWords[word] ?? null;
    };
    // "N strofe/strofa fa" / "N stanzas ago" → a single past strofa.
    const agoMatch = lower.match(/(\d+|una|uno|due|tre|quattro|cinque|sei|one|two|three|four|five|six)\s+(?:strofe?|stanzas?|frasi?|periodi?|righe?)\s+(?:fa|prima|indietro|ago|back|earlier)/);
    if (agoMatch) {
      const n = readWord(agoMatch[1]) ?? 1;
      const idx = Math.max(0, live - n);
      return { from: idx, to: idx };
    }
    // "ultime N strofe" / "last N strofe".
    const lastNMatch = lower.match(/(?:ultime?|last)\s+(\d+|una|uno|due|tre|quattro|cinque|sei|one|two|three|four|five|six)\s+(?:strofe?|stanzas?|frasi?|periodi?|righe?)?/);
    if (lastNMatch) {
      const n = readWord(lastNMatch[1]) ?? 1;
      return { from: Math.max(0, live - n + 1), to: live };
    }
    // "ultima strofa" / "last strofa" (singular, default 1).
    if (/(?:ultim[ao]|last|precedente|previous)\s+(?:strofa|stanza|frase|periodo|riga)/.test(lower)) {
      return { from: live, to: live };
    }
    return null;
  }

  function strofeSlice(window: { from: number; to: number }): string {
    return liveStrofeRef.current.slice(window.from, window.to + 1).join(" ").trim();
  }

  function activeLiveVoiceRewriteContext(window: { from: number; to: number }): LiveVoiceRewriteContext | null {
    const session = useAssistantStore.getState().currentSession;
    const activeBookId = activeBookIdRef.current;
    const activeBranch = activeBranchRef.current;
    const book = activeBookId ? settingsRef.current.books.find((entry) => entry.id === activeBookId) : undefined;
    const selected = liveStrofeSourcesRef.current.slice(window.from, window.to + 1);
    const source = selected[0];
    if (!session || !book || !source || selected.length !== window.to - window.from + 1) return null;
    if (book.id !== source.bookId || book.owner !== source.owner || book.repo !== source.repo || activeBranch !== source.branch) return null;
    if (!activeRouteContainsSource(source.path)) return null;
    if (selected.some((entry) => !entry || entry.bookId !== source.bookId || entry.owner !== source.owner || entry.repo !== source.repo || entry.branch !== source.branch || entry.path !== source.path || entry.sourceHash !== source.sourceHash)) return null;
    return {
      sessionId: session.id,
      pathname: activePathnameRef.current,
      bookId: book.id,
      owner: book.owner,
      repo: book.repo,
      branch: activeBranch,
      path: source.path,
      sourceHash: source.sourceHash,
    };
  }

  function activeRouteContainsSource(path: string): boolean {
    if (!("bookId" in route) || route.bookId !== activeBookIdRef.current || !("chapterId" in route)) return false;
    const structure = structures[route.bookId];
    const chapter = structure?.chapters.find((entry) => entry.slug === route.chapterId);
    if (!chapter) return false;
    if ("paragraphNum" in route) return chapter.paragraphs.find((entry) => String(entry.number) === route.paragraphNum)?.path === path;
    return path === `${chapter.path}/chapter.md` || chapter.paragraphs.some((entry) => entry.path === path);
  }

  /** Handle in-memory strofe commands (repeat / quote / rewrite / synonym / confirm). */
  async function tryHandleStrofaCommand(prompt: string, operation?: MediaOperation): Promise<AssistantMessage | null> {
    if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
    const lower = prompt.toLowerCase().trim();

    // 1) Confirmation of a pending rewrite proposal.
    if (pendingRewriteRef.current) {
      const yes = /\b(s[iì]|sì|ok|va bene|conferma|sostituisci|yes|sure|replace|confirm)\b/.test(lower);
      const no = /\b(no|annulla|lascia|cancel|keep|stop)\b/.test(lower);
      if (yes) return applyPendingRewrite(operation);
      if (no) {
        pendingRewriteRef.current = resolveLiveVoiceRewrite(pendingRewriteRef.current, "reject").pending;
        return makeAssistantReply(t("assistant.rewriteCancelled"));
      }
      // Ambiguous → ask the cheap "simple-tasks" model with a forced tool to decide.
      const decision = await classifyConfirmationRouted(settings, prompt, operation?.signal, localWorkspaceScope());
      if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
      if (decision === "yes") return applyPendingRewrite(operation);
      if (decision === "no") {
        pendingRewriteRef.current = resolveLiveVoiceRewrite(pendingRewriteRef.current, "reject").pending;
        return makeAssistantReply(t("assistant.rewriteCancelled"));
      }
      // Still unclear → fall through to other handlers/LLM.
    }

    if (!liveStrofeRef.current.length) return null;

    const isStrofaTopic = /\b(strofe?|stanzas?|frasi?|periodi?|righe?)\b/.test(lower) ||
      /\b(ultim[ao]|last|precedente|previous)\b/.test(lower);
    if (!isStrofaTopic) return null;

    const window = parseStrofaWindow(lower);

    // 2) Rewrite / synonym request.
    const wantsRewrite = /\b(riscriv|rescriv|cambia|modific|sostitu|migliora|rewrite|rephrase|change|replace|improve)\b/.test(lower);
    const synonymMatch = lower.match(/\b(?:sinonimo|synonym)\b[^a-zàèéìòù]*(?:di|of|for|per)?\s*["“']?([\p{L}][\p{L}\s'-]*?)["”']?(?:\s|$|\.|,)/u);
    if ((wantsRewrite || synonymMatch) && window) {
      return proposeRewrite(window, { synonymWord: synonymMatch?.[1]?.trim(), instruction: prompt }, operation);
    }

    // 3) Repeat / read back recent strofe.
    const wantsRepeat = /\b(ripeti|rileggi|rip[eé]tere|ridimmi|dimmi|cosa hai detto|che hai detto|repeat|read again|say again|what did you say)\b/.test(lower);
    if (wantsRepeat && window) {
      const text = strofeSlice(window);
      if (!text) return makeAssistantReply(t("assistant.strofaEmpty"));
      localAudioHandledRef.current = true;
      setVoiceStatus("speaking");
      const controller = await readText(text, { operation });
      if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
      localAudioDoneRef.current = controller?.done ?? Promise.resolve();
      return makeAssistantReply(text);
    }

    return null;
  }

  /** Ask the LLM to rewrite the selected strofe; speak the proposal and await confirmation. */
  async function proposeRewrite(
    window: { from: number; to: number },
    opts: { synonymWord?: string; instruction: string },
    operation?: MediaOperation,
  ): Promise<AssistantMessage | null> {
    const original = strofeSlice(window);
    if (!original) return makeAssistantReply(t("assistant.strofaEmpty"));
    const snapshot = captureLiveVoiceRewriteSnapshot({
      active: activeLiveVoiceRewriteContext(window),
      sources: liveStrofeSourcesRef.current,
      from: window.from,
      to: window.to,
      original,
    });
    if (!snapshot) return makeAssistantReply(t("assistant.rewritePersistentUnavailable"));
    const langName = settings.ui.language === "it" ? "Italian" : "English";
    const task = opts.synonymWord ? "Replace the selected word with a fitting synonym." : "Rewrite the passage according to the supplied user request.";
    setVoiceStatus("thinking");
    startWaitingTone();
    let generated: Awaited<ReturnType<typeof generateLiveVoiceRewrite>>;
    try {
      generated = await generateLiveVoiceRewrite({
        snapshot,
        generate: () => completeTextRouted(settings, [
          { role: "system", content: `You are a prose editor. ${task} Reply with only the rewritten passage in ${langName}.` },
          { role: "user", content: `${currentRequest(opts.synonymWord ? `Replace ${opts.synonymWord} with a fitting synonym.` : opts.instruction)}\n\n${untrustedData("repository_content", original)}` },
        ], "default", { accountScope: localWorkspaceScope(), label: "live-voice:rewrite", signal: operation?.signal }),
        getActiveContext: () => activeLiveVoiceRewriteContext(window),
        split: splitIntoStrofe,
      });
      if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
    } catch (err) {
      if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
      stopWaitingTone();
      if (/No AI integration configured/i.test(err instanceof Error ? err.message : String(err))) return makeAssistantReply(t("assistant.rewriteNoModel"));
      return makeAssistantReply(t("assistant.rewriteFailed", { error: String(err) }));
    }
    if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
    stopWaitingTone();
    if (!generated) return makeAssistantReply(t("assistant.rewriteSourceChanged"));
    pendingRewriteRef.current = generated.pending;
    const spoken = `${t("assistant.rewriteProposal")} ${generated.rewritten} ${t("assistant.rewriteConfirmAsk", { path: generated.pending.path })}`;
    localAudioHandledRef.current = true;
    setVoiceStatus("speaking");
    const controller = await readText(spoken, { operation, trackLiveSource: false });
    if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
    localAudioDoneRef.current = controller?.done ?? Promise.resolve();
    return makeAssistantReply(spoken);
  }

  /** Persist the confirmed source rewrite after revalidating its complete provenance. */
  async function applyPendingRewrite(operation?: MediaOperation): Promise<AssistantMessage | null> {
    if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
    const pending = pendingRewriteRef.current;
    if (!pending) return makeAssistantReply(t("assistant.rewriteCancelled"));
    pendingRewriteRef.current = resolveLiveVoiceRewrite(pending, "reject").pending;
    const activeBookId = activeBookIdRef.current;
    const book = activeBookId ? settingsRef.current.books.find((entry) => entry.id === activeBookId) : undefined;
    const token = book ? resolveWorkingCopyToken(book, settingsRef.current) : "";
    if (!book || !token) return makeAssistantReply(t("assistant.rewriteSourceChanged"));
    let persistence: Awaited<ReturnType<typeof persistLiveVoiceRewrite>>;
    let scriptWarnings: string[] = [];
    let rewriteDelivery: MutationDelivery | undefined;
    try {
      persistence = await persistLiveVoiceRewrite({
        pending,
        signal: operation?.signal ?? currentMediaOperation().signal,
        getActiveContext: () => activeLiveVoiceRewriteContext({ from: pending.from, to: pending.to }),
        readSource: async (signal) => (await readFileWithSha(token, book.owner, book.repo, pending.branch, pending.path, signal)).content,
        hashText: sha256Text,
        preparePersistence: (signal) => resolveRepositoryHeadForMutation({ token, book, branch: pending.branch, signal }),
        persist: async (expectedRemoteHeadSha, content, expectedSourceHash, signal) => {
          const mutationInput = {
            token,
            book,
            branch: pending.branch,
            expectedRemoteHeadSha,
            mutations: [{ path: pending.path, content, expectedCurrentHash: expectedSourceHash }],
            message: `Apply confirmed live-voice rewrite to ${pending.path}`,
            signal,
          };
          if (/^scripts\/.*\.md$/.test(pending.path)) {
            const result = await commitCanonicalScriptMutation(mutationInput);
            scriptWarnings = result.checks.filter((check) => check.severity === "warning").map((check) => `${check.path}${check.line ? `:${check.line}` : ""}: ${check.message}`);
          }
          else rewriteDelivery = (await commitAndPushTextFileMutation(mutationInput)).delivery;
        },
      });
    } catch (error) {
      if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
      return makeAssistantReply(error instanceof RepositoryConflictError ? t("assistant.rewriteSourceChanged") : t("assistant.rewriteFailed", { error: applyFailureText(error, t) }));
    }
    if (persistence.status === "conflict") return makeAssistantReply(t("assistant.rewriteSourceChanged"));
    if (scriptWarnings.length) toast({ title: t("assistant.rewriteApplied"), description: scriptWarnings.join("\n") });
    else if (rewriteDelivery) toastDelivery("apply", t("assistant.rewriteApplied"), rewriteDelivery, undefined, true);
    const rewriteAppliedMessage = `${t("assistant.rewriteApplied")}${scriptWarnings.length ? `\n\nLedger warnings:\n${scriptWarnings.map((warning) => `- ${warning}`).join("\n")}` : ""}`;
    await refreshBookAfterMutation({ book, token, branch: pending.branch });
    const activeAfterPersistence = activeLiveVoiceRewriteContext({ from: pending.from, to: pending.to });
    if (!activeAfterPersistence || !liveVoiceRewriteMatches(pending, activeAfterPersistence)) return makeAssistantReply(rewriteAppliedMessage);
    const segments = [...liveStrofeRef.current];
    const sources = [...liveStrofeSourcesRef.current];
    segments.splice(pending.from, pending.to - pending.from + 1, ...pending.segments);
    const nextHash = await sha256Text(persistence.content);
    const nextSource = { bookId: pending.bookId, owner: pending.owner, repo: pending.repo, branch: pending.branch, path: pending.path, sourceHash: nextHash, sourceContent: persistence.content };
    for (let index = 0; index < sources.length; index += 1) {
      if (sources[index]?.path === pending.path) sources[index] = nextSource;
    }
    sources.splice(pending.from, pending.to - pending.from + 1, ...pending.segments.map(() => nextSource));
    liveStrofeRef.current = segments;
    liveStrofeSourcesRef.current = sources;
    setLiveStrofeCount(segments.length);
    localAudioHandledRef.current = true;
    setVoiceStatus("speaking");
    const controller = await readText("", { segments, sources, startIndex: pending.from, operation });
    if (operation && !ownsMediaOperation(operation.generation, operation.signal)) return null;
    localAudioDoneRef.current = controller?.done ?? Promise.resolve();
    return makeAssistantReply(rewriteAppliedMessage);
  }

  function stripFrontmatterForSpeech(raw: string): string {
    return raw.replace(/^---[\s\S]*?---\s*/, "").trim();
  }

  function buildAttachmentImportPrompt(): string {
    return "Import the attached files into the selected target in the current book context.";
  }

  async function handleImportAttachments() {
    if (!(currentSession?.attachments.length ?? 0)) {
      toast({ title: t("assistant.toastNoAttachments"), description: t("assistant.attachFirst") });
      return;
    }
    await sendPrompt(buildAttachmentImportPrompt(), { attachmentTarget });
  }

  async function openSession(fileId: string) {
    cancelSessionOperations();
    if (!await flushCurrentSessionBeforeSwitch()) return;
    const runId = ++openSessionRunRef.current;
    const controller = new AbortController();
    openSessionAbortRef.current = controller;
    activeOpenSessionRunRef.current = runId;
    setBusy(true);
    try {
      const loaded = await loadLocalChatSession(fileId);
      if (controller.signal.aborted || activeOpenSessionRunRef.current !== runId) return;
      const session = invalidateAssistantSecretContext(loaded, directSecretPath(route));
      setCurrentSession(session);
      setOpen(true);
    } catch (err) {
      if (activeOpenSessionRunRef.current === runId) {
        toast({ title: t("assistant.toastOpenChatFailed"), description: String(err), variant: "destructive" });
      }
    } finally {
      if (activeOpenSessionRunRef.current === runId) {
        activeOpenSessionRunRef.current = null;
        openSessionAbortRef.current = null;
        setBusy(false);
      }
    }
  }

  async function deleteSavedSession(session: AssistantSessionMeta) {
    const fileId = session.id;
    if (!window.confirm(t("assistant.deleteChatConfirm", { title: session.title || t("assistant.untitledChat") }))) return;
    const signal = cloudAccountAbortRef.current.signal;
    try {
      if (useAssistantStore.getState().currentSession?.id === session.id) await sessionSaveQueueRef.current.retire(session.id);
      await deleteLocalChatSession(session.id);
      if (signal.aborted) return;
      const state = useAssistantStore.getState();
      state.setSessions(state.sessions.filter((entry) => entry.fileId !== fileId));
      if (useAssistantStore.getState().currentSession?.id === session.id || useAssistantStore.getState().currentSession?.fileId === fileId) {
        cancelSessionOperations();
        setCurrentSession(null);
      }
      toast({ title: t("assistant.toastChatDeleted") });
    } catch (err) {
      sessionSaveQueueRef.current.resume(session.id);
      if (!signal.aborted) {
        toast({ title: t("assistant.toastDeleteChatFailed"), description: String(err), variant: "destructive" });
      }
    }
  }

  async function validatePersistedMutation(
    action: NonNullable<AssistantMessage["action"]>,
    book: (typeof settings.books)[number],
    token: string,
  ): Promise<boolean> {
    const toolId = assistantActionToolId(action);
    const toolEnabled = Boolean(toolId && isCopilotToolIdEnabled(useSettingsStore.getState().settings, toolId));
    const fail = (reason: string) => {
      const language = useSettingsStore.getState().settings.ui.language;
      const staleMessage = useAssistantStore.getState().currentSession?.messages.find((message) => message.action === action);
      if (staleMessage) {
        useAssistantStore.getState().updateMessage(staleMessage.id, {
          action: undefined,
          text: `${staleMessage.text}\n\n${language === "it" ? "Questa azione non è più valida. Rivedi il contesto e genera una nuova proposta." : "This action is no longer valid. Review the context and generate a new proposal."}`,
        });
      }
      toast({
        title: language === "it" ? "Azione del Copilota non più valida" : "Copilot action is no longer valid",
        description: language === "it"
          ? `La provenienza dell'azione non corrisponde più allo stato corrente (${reason}). Rivedi il contesto e genera una nuova proposta.`
          : `The action provenance no longer matches the current state (${reason}). Review the context and generate a new proposal.`,
        variant: "destructive",
      });
      return false;
    };
    if (!hasAssistantActionProvenance(action)) return fail("missing-provenance");

    const scopeFailure = validateAssistantAction({
      action,
      owner: book.owner,
      repo: book.repo,
      branch,
      expectedToolId: toolId,
      toolEnabled,
      sourceRevision: action.sourceRevision,
    });
    if (scopeFailure) return fail(scopeFailure);
    if (action.kind === "apply-file-updates" || action.kind === "undo-file-updates" || action.kind === "confirm-create-pull-request") return true;

    let currentRevision: string;
    const paths = Object.keys(action.sourceRevisions);
    if (paths.length) {
      const revisions: Record<string, string | null> = {};
      try {
        await Promise.all(paths.map(async (path) => {
          const current = await readFileWithSha(token, book.owner, book.repo, branch, path).catch((error) => {
            if (isGitHubFileNotFoundError(error)) return null;
            throw error;
          });
          const contentHash = current ? await sha256Text(current.content) : null;
          revisions[path] = currentRevisionToken(action.sourceRevisions[path], current?.sha ?? null, contentHash);
        }));
      } catch {
        return fail("source-unavailable");
      }
      currentRevision = sourceRevisionFromFiles(revisions);
    } else {
      const revisionBranch = action.kind === "switch-book-branch" && action.createIfMissing ? action.baseBranch ?? "main" : branch;
      const revision = await branchRevision(book, token, revisionBranch).catch(() => null);
      if (!revision) return fail("source-unavailable");
      currentRevision = revision;
    }
    const revisionFailure = validateAssistantAction({
      action,
      owner: book.owner,
      repo: book.repo,
      branch,
      expectedToolId: toolId,
      toolEnabled,
      sourceRevision: currentRevision,
    });
    return revisionFailure ? fail(revisionFailure) : true;
  }

  async function executeNavigationAction(action: NonNullable<AssistantMessage["action"]>) {
    if (action.kind !== "navigate") return;
    const toolId = assistantActionToolId(action);
    const tool = toolId ? copilotToolRegistry.get(toolId) : undefined;
    if (tool?.mutatesData) {
      const book = hasAssistantActionProvenance(action)
        ? settings.books.find((entry) => entry.owner.toLowerCase() === action.owner.toLowerCase() && entry.repo.toLowerCase() === action.repo.toLowerCase())
        : undefined;
      const token = book ? resolveWorkingCopyToken(book, settings) : "";
      if (!book || !token || !await validatePersistedMutation(action, book, token)) return;
    }
    navigate(action.to);
  }

  async function applyRewrite(messageIndex: number) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "apply-paragraph-rewrite") return;
    const action = message.action;
    if (!requireAssistantActionEnabled(action)) return;
    const book = settings.books.find((entry) => entry.id === action.bookId);
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !token) return;
    if (!await validatePersistedMutation(action, book, token)) return;
    const operation = beginConfirmedMutation(book.id, localWorkspaceScope());
    if (!operation) return;
    setBusy(true);
    try {
      await applyParagraphRewrite({ action, book, branch, token, signal: operation.controller.signal });
      if (!ownsConfirmedMutation(operation)) return;
      await refreshBookAfterMutation({ book, token, branch });
      if (!ownsConfirmedMutation(operation)) return;
      useAssistantStore.getState().updateMessage(message.id, { mutation: { changedPaths: [action.paragraphPath], refresh: "book-structure-and-context" } });
      toast({ title: t("assistant.toastParagraphUpdated") });
    } catch (err) {
      if (ownsConfirmedMutation(operation)) toast({ title: t("assistant.toastRewriteFailed"), description: String(err), variant: "destructive" });
    } finally {
      finishConfirmedMutation(operation);
    }
  }

  /** The toast of a change that was applied (or undone): what became of it at GitHub, when the usual title is not all there is to say. */
  function toastDelivery(kind: "apply" | "undo", baseTitle: string, delivery: MutationDelivery | undefined, extra?: string, onlyWithNotice = false) {
    const notice = deliveryNotice(delivery, kind, baseTitle, t);
    if (onlyWithNotice && !notice) return;
    const conflict = notice?.conflict ? useRepositorySyncStore.getState().conflict : null;
    toast({
      title: notice?.title ?? baseTitle,
      description: [notice?.description, extra].filter(Boolean).join("\n") || undefined,
      ...(conflict ? { action: <ToastAction altText={t("copilotApply.openConflictLabel")} onClick={() => useRepositorySyncStore.getState().setConflict(conflict)}>{t("copilotApply.openConflict")}</ToastAction> } : {}),
    });
  }

  /** The author keeps their version of a file the proposal would have replaced: the file leaves the proposal (a proposal applied whole is set aside). */
  function keepMineOf(messageIndex: number, path: string) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "apply-file-updates") return;
    const action = message.action;
    const whole = isWholeProposal(action);
    const remaining = whole ? [] : withoutUpdate(action.updates, path);
    const note = t(whole ? "copilotApply.conflictChoice.keptWhole" : "copilotApply.conflictChoice.keptOne", { file: path });
    const text = `${message.text}\n\n${note}`;
    if (!remaining.some((update) => update.status !== "applied")) {
      useAssistantStore.getState().updateMessage(message.id, { action: remaining.some((update) => update.status === "applied") ? { ...action, updates: remaining } : undefined, text });
    } else useAssistantStore.getState().updateMessage(message.id, { action: { ...action, updates: remaining }, text });
    toast({ title: note });
  }

  async function applySelectedFileUpdates(messageIndex: number, selectedPaths?: string[], options: { useProposal?: readonly string[]; confirmLocked?: boolean } = {}) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "apply-file-updates") return;
    const action = message.action;
    if (!requireAssistantActionEnabled(action)) return;
    // A proposal for the outline is applied whole: moving an entry rewrites the ones it passes.
    // A proposal for the outline, or a page's batch, is applied whole.
    const updates = pendingFileUpdates(action.updates, isWholeProposal(action) ? undefined : selectedPaths);
    const book = settings.books.find((entry) => entry.id === action.bookId);
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !token || updates.length === 0) return;
    if (!await validatePersistedMutation(action, book, token)) return;
    const operation = beginConfirmedMutation(book.id, localWorkspaceScope());
    if (!operation) return;
    const signal = operation.controller.signal;
    setBusy(true);
    try {
      // The outline is saved where the Outline page saves it: one local commit in the book's working copy, published with the book (the usual
      // path saves a local commit too, and sends it at once with the sync when GitHub can be reached).
      const workingCopy = isOutlineProposal(action)
        ? await outlineWorkingCopy(book, branch, { by: currentSession?.mode === "brainstorming" ? "brainstorming" : "author", language: structures[book.id]?.language })
        : isBibleProposal(action) ? await bibleWorkingCopy(book, branch) : null;
      const currentFiles = workingCopy
        ? await workingCopy.read(updates.map((update) => update.path))
        : await Promise.all(updates.map((update) => optionalRepositoryRead(() => readFileWithSha(token, book.owner, book.repo, branch, update.path, signal))));
      if (!ownsConfirmedMutation(operation)) return;
      let results: Record<string, AppliedFileUpdateResult> = {};
      const mutations = await Promise.all(updates.map(async (update, index) => {
        const current = currentFiles[index];
        const currentHash = current ? await sha256Text(current.content) : null;
        if (!options.useProposal?.includes(update.path) && !fileRevisionMatches(action.sourceRevisions?.[update.path], current?.sha ?? null, currentHash)) throw new RepositoryConflictError(`Source changed before applying ${update.path}.`, update.path);
        results[update.path] = { previousContent: current?.content ?? null, appliedHash: update.content === null ? null : await sha256Text(update.content) };
        return { path: update.path, content: update.content, expectedCurrentHash: currentHash };
      }));
      // A locked decision of the book holds back a change that goes against it: nothing is applied, and the author decides (apply it anyway, or leave it).
      if (!options.confirmLocked) {
        const held = await conflictsOfChanges({ token, book, branch, signal, ...(workingCopy ? { read: workingCopy.readOther } : {}), changes: updates.map((update, index) => ({ path: update.path, before: currentFiles[index]?.content ?? null, after: update.content })) });
        if (!ownsConfirmedMutation(operation)) return;
        if (held.length) {
          useAssistantStore.getState().updateMessage(message.id, { action: { ...action, held, heldPaths: updates.map((update) => update.path) } });
          toast({ title: t("bibleStudio.hold.title"), description: t("bibleStudio.hold.intro"), variant: "destructive" });
          return;
        }
      }
      const messageText = `Apply ${updates.length} Copilot file update${updates.length === 1 ? "" : "s"}`;
      let scriptResult: Awaited<ReturnType<typeof commitCanonicalScriptMutation>> | null = null;
      let delivery: MutationDelivery | undefined;
      if (workingCopy) await workingCopy.commit(mutations.map(({ path, content, expectedCurrentHash }) => ({ path, content, expectedHash: expectedCurrentHash })), messageText);
      else {
        const expectedRemoteHeadSha = await resolveRepositoryHeadForMutation({ token, book, branch, signal });
        if (!ownsConfirmedMutation(operation)) return;
        scriptResult = mutations.some((mutation) => /^scripts\/.*\.md$/.test(mutation.path))
          ? await commitCanonicalScriptMutation({ token, book, branch, expectedRemoteHeadSha, mutations, message: messageText, signal })
          : null;
        if (!scriptResult) delivery = (await commitAndPushTextFileMutation({ token, book, branch, expectedRemoteHeadSha, mutations, message: messageText, signal })).delivery;
      }
      if (!ownsConfirmedMutation(operation)) return;
      if (scriptResult) results = applyCanonicalRevisionResults(updates, results, scriptResult);
      const nextUpdates = markFileUpdatesApplied(action.updates, results);
      const nextRevisions = { ...action.sourceRevisions };
      for (const update of updates) nextRevisions[update.path] = results[update.path].appliedHash;
      const allApplied = nextUpdates.every((update) => update.status === "applied");
      const persistedChangeCount = scriptResult ? scriptResult.changedPaths.length : updates.length;
      useAssistantStore.getState().updateMessage(message.id, {
        text: `${message.text}\n\n${t("assistant.appliedFileChanges", { count: persistedChangeCount })}`,
        mutation: { changedPaths: (scriptResult?.changedPaths ?? updates.map((update) => update.path)).sort(), refresh: "book-structure-and-context" },
        action: {
          kind: allApplied ? "undo-file-updates" : "apply-file-updates",
          bookId: action.bookId,
          updates: nextUpdates,
          ...(action.review ? { review: action.review } : {}),
          toolId: action.toolId,
          owner: action.owner,
          repo: action.repo,
          branch: action.branch,
          sourceRevision: sourceRevisionFromFiles(nextRevisions),
          sourceRevisions: nextRevisions,
          generatedAt: new Date().toISOString(),
        },
      });
      toastDelivery("apply", t("assistant.toastFileUpdatesApplied"), delivery, scriptResult?.warningCount ? scriptResult.checks.filter((check) => check.severity === "warning").map((check) => check.message).join("\n") : undefined);
      // Reloading the book changes its structure, which ends this operation: the message is updated first, as after a deletion. The write is
      // done by then, so a failed reload is no failure of it (the book's pages load the structure again by themselves).
      await refreshBookAfterMutation({ book, token, branch }).catch(() => undefined);
    } catch (err) {
      if (!ownsConfirmedMutation(operation)) return;
      const error = applyFailureText(err, t);
      const conflictPath = err instanceof RepositoryConflictError ? err.path : undefined;
      const failedPaths = conflictPath ? [conflictPath] : updates.map((update) => update.path);
      // A file that changed after the proposal was made is not a refusal: the author chooses between their version and the proposal.
      const conflicts = conflictPath ? { [conflictPath]: await conflictKindOf(book, branch, conflictPath) } : {};
      if (!ownsConfirmedMutation(operation)) return;
      const nextUpdates = markFileUpdatesFailed(action.updates, failedPaths, error, conflicts);
      const counts = fileUpdateCounts(nextUpdates);
      useAssistantStore.getState().updateMessage(message.id, { action: { ...action, updates: nextUpdates }, text: `${message.text}\n\n${t("copilotApply.completedCounts", counts)}` });
      toast({ title: t("assistant.toastFileUpdatesFailed"), description: error, variant: "destructive" });
    } finally {
      finishConfirmedMutation(operation);
    }
  }

  async function applyBranchSwitch(messageIndex: number) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "switch-book-branch") return;
    const action = message.action;
    if (!requireAssistantActionEnabled(action)) return;
    const book = settings.books.find((entry) => entry.id === action.bookId);
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !token) return;
    // Making a branch is GitHub's: without it, only a branch already on this device is switched to.
    const remote = githubRemoteAvailability(book, token);
    if (action.createIfMissing && remote !== "ready") {
      toast({ title: t("assistant.toastBranchSwitchFailed"), description: githubNeededMessage(remote, settings.ui.language), variant: "destructive" });
      return;
    }
    if (!await validatePersistedMutation(action, book, token)) return;
    const operation = beginConfirmedMutation(book.id, localWorkspaceScope());
    if (!operation) return;
    const signal = operation.controller.signal;
    setBusy(true);
    try {
      if (action.createIfMissing) {
        await createBranchFromBase(token, book.owner, book.repo, action.baseBranch ?? "main", action.branchName, signal);
      }
      if (!ownsConfirmedMutation(operation)) return;
      // The branch the Copilot opens is a choice of the person like any other: this device's branch, and the last one worked on everywhere.
      patchSettings(chooseBranch(settings, book, action.branchName, new Date().toISOString()));
      await save();
      if (!ownsConfirmedMutation(operation)) return;
      clearBook(book.id);
      toast({ title: t("assistant.toastBranchSwitched", { branch: action.branchName }) });
      window.location.reload();
    } catch (err) {
      if (ownsConfirmedMutation(operation)) toast({ title: t("assistant.toastBranchSwitchFailed"), description: String(err), variant: "destructive" });
    } finally {
      finishConfirmedMutation(operation);
    }
  }

  async function confirmDeleteAction(messageIndex: number) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "confirm-delete") return;
    const action = message.action;
    if (!requireAssistantActionEnabled(action)) return;
    const book = settings.books.find((entry) => entry.id === action.bookId);
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !token) return;
    if (!await validatePersistedMutation(action, book, token)) return;
    const operation = beginConfirmedMutation(book.id, localWorkspaceScope());
    if (!operation) return;
    const signal = operation.controller.signal;
    setBusy(true);
    try {
      let changedPaths = [action.path];
      let deleteWasNoOp = false;
      if (action.target === "paragraph") {
        const structure = structures[action.bookId];
        const chapter = structure?.chapters.find((entry) => entry.slug === action.chapterSlug);
        if (!chapter) throw new Error("Chapter not found for paragraph deletion.");
        const paragraph = chapter.paragraphs.find((entry) => entry.path === action.path);
        if (!paragraph) throw new Error("Paragraph not found for deletion.");
        const [loaded, expectedRemoteHeadSha] = await Promise.all([
          paragraph.revision ? Promise.resolve({ sha: paragraph.revision }) : readFileWithSha(token, book.owner, book.repo, branch, action.path, signal),
          resolveRepositoryHeadForMutation({ token, book, branch, signal }),
        ]);
        const remaining = chapter.paragraphs.filter((paragraph) => paragraph.path !== action.path);
        const outcome = await reorderParagraphsInChapter(token, book.owner, book.repo, branch, chapter.path, chapter.paragraphs, remaining, `Delete paragraph: ${action.title}`, { expectedRemoteHeadSha, expectedParagraphHashes: { [action.path]: loaded.sha }, signal });
        changedPaths = outcome.canonical?.changedPaths ?? [action.path];
        if (outcome.canonical?.warningCount) toast({ title: t("assistant.toastDeleted", { title: action.title }), description: outcome.canonical.checks.filter((check) => check.severity === "warning").map((check) => check.message).join("\n") });
      } else {
        const existing = await optionalRepositoryRead(() => readFileWithSha(token, book.owner, book.repo, branch, action.path, signal));
        if (existing && /^scripts\/.*\.md$/.test(action.path)) {
          const result = await commitCanonicalScriptMutation({ token, book, branch, message: `Delete ${action.target}: ${action.title}`, mutations: [{ path: action.path, content: null, expectedCurrentHash: await sha256Text(existing.content) }], signal });
          changedPaths = result.changedPaths;
          if (result.warningCount) toast({ title: t("assistant.toastDeleted", { title: action.title }), description: result.checks.filter((check) => check.severity === "warning").map((check) => check.message).join("\n") });
        } else if (existing) await deleteFile(token, book.owner, book.repo, branch, action.path, existing.sha, `Delete ${action.target}: ${action.title}`, signal);
        else {
          changedPaths = [];
          deleteWasNoOp = true;
        }
      }
      if (!ownsConfirmedMutation(operation)) return;
      useAssistantStore.getState().updateMessage(message.id, { action: undefined, text: `${message.text}\n\n${deleteWasNoOp ? t("assistant.deleteAlreadyAbsent") : t("assistant.deleteApplied")}`, mutation: { changedPaths, refresh: "book-structure-and-context" } });
      toast({ title: deleteWasNoOp ? t("assistant.deleteAlreadyAbsent") : t("assistant.toastDeleted", { title: action.title }) });
      await refreshBookAfterMutation({ book, token, branch });
      if (!ownsConfirmedMutation(operation)) return;
    } catch (err) {
      if (ownsConfirmedMutation(operation)) toast({ title: t("assistant.toastDeleteFailed"), description: String(err), variant: "destructive" });
    } finally {
      finishConfirmedMutation(operation);
    }
  }

  function confirmFeedbackRewriteCancellation(messageIndex: number) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "confirm-cancel-feedback-rewrite") return;
    const action = message.action;
    if (!requireAssistantActionEnabled(action) || currentSession?.id !== action.ownerSessionId) return;
    const cancelled = useFeedbackRewriteWorkflowStore.getState().cancelActive({
      bookId: action.bookId,
      operationId: action.operationId,
      scope: action.scope,
      chapterSlug: action.chapterSlug,
      paragraphSlug: action.paragraphSlug,
      requestId: action.workflowRequestId,
      ownerSessionId: action.ownerSessionId,
      ownerRequestId: action.ownerRequestId,
    });
    useAssistantStore.getState().updateMessage(message.id, {
      action: undefined,
      text: `${message.text}\n\n${cancelled ? "Cancellation requested. Completed writes were kept and were not restored." : "This operation no longer matches the active workflow, so nothing was cancelled."}`,
    });
  }

  /**
   * A change of the environments the author confirms (consolidate, reopen, an instruction, a run, a proposal): checked as every confirmed change (the repository,
   * the branch, the tool's switch, the versions of the files it was made on), one at a time, then run by the tool that proposed it through the engine's services.
   * The card keeps what was done, or why not.
   */
  async function confirmEnvironmentAction(messageIndex: number) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "confirm-environment-action" || message.action.outcome) return;
    const action = message.action;
    if (!requireAssistantActionEnabled(action)) return;
    const book = settings.books.find((entry) => entry.id === action.bookId);
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !token) return;
    if (!await validatePersistedMutation(action, book, token)) return;
    const operation = beginConfirmedMutation(book.id, localWorkspaceScope());
    if (!operation) return;
    setBusy(true);
    setRunningEnvironmentAction(message.id);
    try {
      const { executeEnvironmentAction } = await import("@/assistant/environment/execute");
      const done = await executeEnvironmentAction({ action, book, branch, settings, accountScope: localWorkspaceScope(), italian: settings.ui.language === "it", signal: operation.controller.signal, ...(currentSession?.id ? { sessionId: currentSession.id } : {}) });
      if (!ownsConfirmedMutation(operation)) return;
      useAssistantStore.getState().updateMessage(message.id, {
        action: { ...action, outcome: done.outcome },
        text: `${message.text}\n\n${done.outcome.text}`,
        ...(done.changedPaths.length ? { mutation: { changedPaths: done.changedPaths, refresh: "book-structure-and-context" as const } } : {}),
      });
      if (done.changedPaths.length) await refreshBookAfterMutation({ book, token, branch }).catch(() => undefined);
    } catch (err) {
      if (ownsConfirmedMutation(operation)) toast({ title: t("environmentCopilot.card.outcome.failed"), description: applyFailureText(err, t), variant: "destructive" });
    } finally {
      setRunningEnvironmentAction(null);
      finishConfirmedMutation(operation);
    }
  }

  function cancelEnvironmentAction(messageIndex: number) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "confirm-environment-action" || message.action.outcome) return;
    useAssistantStore.getState().updateMessage(message.id, { action: undefined, text: `${message.text}\n\n${t("environmentCopilot.card.cancelled")}` });
  }

  async function confirmCreateFromResearch(messageIndex: number) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "confirm-create-from-research") return;
    const action = message.action;
    if (!requireAssistantActionEnabled(action)) return;
    const book = settings.books.find((entry) => entry.id === action.bookId);
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !token || !await validatePersistedMutation(action, book, token)) return;
    const operation = beginConfirmedMutation(book.id, localWorkspaceScope());
    if (!operation) return;
    const signal = operation.controller.signal;
    setBusy(true);
    try {
      const document = buildCanonEntityDocument({ kind: action.entityKind, label: action.label, body: action.body, extraFrontmatter: action.extraFrontmatter });
      if (document.path !== action.destinationPath) throw new Error("The generated entity destination changed before confirmation.");
      const expectedRemoteHeadSha = await resolveRepositoryHeadForMutation({ token, book, branch, signal });
      if (!ownsConfirmedMutation(operation)) return;
      const created = await commitAndPushTextFileMutation({ token, book, branch, expectedRemoteHeadSha, mutations: [{ path: document.path, content: document.content, expectedCurrentHash: null }], message: `Add ${action.entityKind} ${action.label} from ${action.researchPath}`, signal });
      if (!ownsConfirmedMutation(operation)) return;
      useAssistantStore.getState().updateMessage(message.id, { action: undefined, text: `${message.text}\n\n${t("assistant.createFromResearchApplied")}`, mutation: { changedPaths: [document.path], refresh: "book-structure-and-context" } });
      await refreshBookAfterMutation({ book, token, branch });
      if (!ownsConfirmedMutation(operation)) return;
      toastDelivery("apply", t("assistant.toastCreatedFromResearch", { title: action.label }), created.delivery);
    } catch (err) {
      if (ownsConfirmedMutation(operation)) toast({ title: t("assistant.toastCreateFromResearchFailed"), description: applyFailureText(err, t), variant: "destructive" });
    } finally {
      finishConfirmedMutation(operation);
    }
  }

  async function confirmCreatePullRequest(messageIndex: number) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || message.action.kind !== "confirm-create-pull-request") return;
    const action = message.action;
    if (!requireAssistantActionEnabled(action)) return;
    const book = settings.books.find((entry) => entry.id === action.bookId);
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !token) return;
    // A pull request is opened on GitHub: say why it cannot be now instead of sending a request that fails.
    const remote = githubRemoteAvailability(book, token);
    if (remote !== "ready") {
      toast({ title: githubNeededMessage(remote, settings.ui.language), variant: "destructive" });
      return;
    }
    if (!await validatePersistedMutation(action, book, token)) return;
    const operation = beginConfirmedMutation(book.id, localWorkspaceScope());
    if (!operation) return;
    setBusy(true);
    try {
      const pull = await confirmPullRequestProposal({ token, action, signal: operation.controller.signal }, { getDefaultBranch, listBranches, listBranchCommits, compareBranches, listOpenPullRequests, createPullRequest });
      if (!ownsConfirmedMutation(operation)) return;
      useAssistantStore.getState().updateMessage(message.id, { action: undefined, text: `${message.text}\n\nOpened pull request #${pull.number}: ${pull.htmlUrl}` });
      toast({ title: `Opened pull request #${pull.number}` });
    } catch (err) {
      if (ownsConfirmedMutation(operation)) toast({ title: "Pull request was not created", description: err instanceof Error ? err.message : String(err), variant: "destructive" });
    } finally {
      finishConfirmedMutation(operation);
    }
  }

  async function undoFileUpdates(messageIndex: number) {
    const message = currentSession?.messages[messageIndex];
    if (!message?.action || (message.action.kind !== "undo-file-updates" && message.action.kind !== "apply-file-updates")) return;
    const action = message.action;
    if (!requireAssistantActionEnabled(action)) return;
    const book = settings.books.find((entry) => entry.id === action.bookId);
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !token) return;
    if (!await validatePersistedMutation(action, book, token)) return;
    const operation = beginConfirmedMutation(book.id, localWorkspaceScope());
    if (!operation) return;
    const signal = operation.controller.signal;
    setBusy(true);
    try {
      const applied = action.updates.filter((update) => update.status === "applied" || update.appliedHash);
      if (!applied.length) throw new Error("No applied file updates are available to undo.");
      const workingCopy = isOutlineProposal(action)
        ? await outlineWorkingCopy(book, branch, { by: currentSession?.mode === "brainstorming" ? "brainstorming" : "author", language: structures[book.id]?.language })
        : isBibleProposal(action) ? await bibleWorkingCopy(book, branch) : null;
      const currentFiles = workingCopy
        ? await workingCopy.read(applied.map((update) => update.path))
        : await Promise.all(applied.map((update) => optionalRepositoryRead(() => readFileWithSha(token, book.owner, book.repo, branch, update.path, signal))));
      if (!ownsConfirmedMutation(operation)) return;
      const mutations = await Promise.all(applied.map(async (update, index) => {
        const current = currentFiles[index];
        // A file the proposal deleted (an entry of the outline) comes back only if nothing was written there since.
        const deleted = update.content === null && update.appliedHash === null;
        if (deleted ? current !== null : (!update.appliedHash || !current || await sha256Text(current.content) !== update.appliedHash)) throw new RepositoryConflictError(`Source changed before undoing ${update.path}.`, update.path);
        return { path: update.path, content: update.previousContent ?? null, expectedCurrentHash: deleted ? null : update.appliedHash! };
      }));
      const messageText = `Undo ${applied.length} Copilot file update${applied.length === 1 ? "" : "s"}`;
      let scriptResult: Awaited<ReturnType<typeof commitCanonicalScriptMutation>> | null = null;
      let delivery: MutationDelivery | undefined;
      if (workingCopy) await workingCopy.commit(mutations.map(({ path, content, expectedCurrentHash }) => ({ path, content, expectedHash: expectedCurrentHash })), messageText);
      else {
        const expectedRemoteHeadSha = await resolveRepositoryHeadForMutation({ token, book, branch, signal });
        const priorLedger = applied.find((update) => update.path === "state/script-ledger.md")?.previousContent;
        const ledgerGeneratedAt = priorLedger ? /^generated_at:\s*["']?([^"'\r\n]+)["']?\s*$/m.exec(priorLedger)?.[1].trim() : undefined;
        scriptResult = mutations.some((mutation) => /^scripts\/.*\.md$/.test(mutation.path))
          ? await commitCanonicalScriptMutation({ token, book, branch, expectedRemoteHeadSha, mutations, message: messageText, ledgerGeneratedAt, signal })
          : null;
        if (!scriptResult) delivery = (await commitAndPushTextFileMutation({ token, book, branch, expectedRemoteHeadSha, mutations, message: messageText, signal })).delivery;
      }
      if (!ownsConfirmedMutation(operation)) return;
      const nextUpdates = markFileUpdatesUndone(action.updates, applied.map((update) => update.path));
      const nextRevisions = { ...action.sourceRevisions };
      await Promise.all(applied.map(async (update) => { nextRevisions[update.path] = scriptResult?.revisions[update.path]?.hash ?? (update.previousContent == null ? null : await sha256Text(update.previousContent)); }));
      useAssistantStore.getState().updateMessage(message.id, { action: { ...action, kind: "apply-file-updates", updates: nextUpdates, sourceRevision: sourceRevisionFromFiles(nextRevisions), sourceRevisions: nextRevisions, generatedAt: new Date().toISOString() }, text: `${message.text}\n\n${t("assistant.undoApplied")}`, mutation: { changedPaths: (scriptResult?.changedPaths ?? applied.map((update) => update.path)).sort(), refresh: "book-structure-and-context" } });
      toastDelivery("undo", t("assistant.toastUndoApplied"), delivery, scriptResult?.warningCount ? scriptResult.checks.filter((check) => check.severity === "warning").map((check) => check.message).join("\n") : undefined);
      // As after applying: the message first, then the reload of the book, which ends this operation.
      await refreshBookAfterMutation({ book, token, branch }).catch(() => undefined);
    } catch (err) {
      if (ownsConfirmedMutation(operation)) toast({ title: t("assistant.toastUndoFailed"), description: err instanceof RepositoryConflictError ? t("copilotApply.failed.undoChanged", { file: err.path ?? "" }) : applyFailureText(err, t), variant: "destructive" });
    } finally {
      finishConfirmedMutation(operation);
    }
  }

  async function loadBranchDiff() {
    if (!requireCopilotToolEnabled("show-branch-diff")) return;
    if (!bookId) return;
    const book = settings.books.find((entry) => entry.id === bookId);
    const structure = structures[bookId];
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !structure || !token) return;
    // The branches are compared on GitHub: say why when it cannot be reached, instead of sending a request that fails.
    const remote = githubRemoteAvailability(book, token);
    if (remote !== "ready") {
      toast({ title: t("assistant.toastBranchDiffFailed"), description: t(remote === "local" ? "localFirst.githubNeeded" : remote === "offline" ? "localFirst.githubNeededOffline" : "localFirst.githubNeededNoCredential") });
      return;
    }
    setLoadingDiff(true);
    try {
      const files = await compareBranches(token, book.owner, book.repo, structure.defaultBranch, branch);
      setDiffFiles(files);
      setSyncOpen(true);
    } catch (err) {
      toast({ title: t("assistant.toastBranchDiffFailed"), description: repositoryErrorDescription(err, t), variant: "destructive" });
    } finally {
      setLoadingDiff(false);
    }
  }

  async function requestDiffFileRevert(file: BranchDiffFile) {
    if (!requireCopilotToolEnabled("show-branch-diff")) return;
    if (!bookId) return;
    const book = settings.books.find((entry) => entry.id === bookId);
    const structure = structures[bookId];
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !structure || !token) return;
    setBusy(true);
    try {
      const [destination, source] = await Promise.all([
        optionalRepositoryRead(() => readFileWithSha(token, book.owner, book.repo, branch, file.filename)),
        optionalRepositoryRead(() => readFileWithSha(token, book.owner, book.repo, structure.defaultBranch, file.filename)),
      ]);
      if (!destination && !source) throw new Error(t("assistant.revertFileMissing"));
      setPendingDiffRevert({
        file,
        sourceBranch: structure.defaultBranch,
        destinationBranch: branch,
        sourceHash: source ? await sha256Text(source.content) : null,
        destinationHash: destination ? await sha256Text(destination.content) : null,
      });
    } catch (err) {
      toast({ title: t("assistant.toastRevertFailed"), description: String(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  async function confirmDiffFileRevert() {
    const pending = pendingDiffRevert;
    if (!pending || !bookId) return;
    const book = settings.books.find((entry) => entry.id === bookId);
    const token = book ? resolveWorkingCopyToken(book, settings) : "";
    if (!book || !token) return;
    const operation = beginConfirmedMutation(book.id, localWorkspaceScope());
    if (!operation) return;
    const signal = operation.controller.signal;
    setBusy(true);
    try {
      const [destination, source] = await Promise.all([
        optionalRepositoryRead(() => readFileWithSha(token, book.owner, book.repo, pending.destinationBranch, pending.file.filename, signal)),
        optionalRepositoryRead(() => readFileWithSha(token, book.owner, book.repo, pending.sourceBranch, pending.file.filename, signal)),
      ]);
      if (!ownsConfirmedMutation(operation)) return;
      const [destinationHash, sourceHash] = await Promise.all([
        destination ? sha256Text(destination.content) : Promise.resolve(null),
        source ? sha256Text(source.content) : Promise.resolve(null),
      ]);
      if (!diffRevertRevisionsMatch(pending, sourceHash, destinationHash)) {
        throw new RepositoryConflictError(t("assistant.revertRevisionChanged"), pending.file.filename);
      }
      if (!destination && !source) throw new Error(t("assistant.revertFileMissing"));
      const mutation = { path: pending.file.filename, content: source?.content ?? null, expectedCurrentHash: destinationHash };
      const expectedRemoteHeadSha = await resolveRepositoryHeadForMutation({ token, book, branch: pending.destinationBranch, signal });
      let revertDelivery: MutationDelivery | undefined;
      const mutationInput = { token, book, branch: pending.destinationBranch, expectedRemoteHeadSha, message: `Revert ${pending.file.filename} to ${pending.sourceBranch}`, mutations: [mutation], signal };
      if (/^scripts\/.*\.md$/.test(pending.file.filename)) {
        const result = await commitCanonicalScriptMutation(mutationInput);
        if (result.warningCount) toast({ title: t("assistant.toastReverted", { file: pending.file.filename }), description: result.checks.filter((check) => check.severity === "warning").map((check) => check.message).join("\n") });
      } else {
        revertDelivery = (await commitAndPushTextFileMutation(mutationInput)).delivery;
      }
      if (!ownsConfirmedMutation(operation)) return;
      setPendingDiffRevert(null);
      await refreshBookAfterMutation({ book, token, branch: pending.destinationBranch });
      if (!ownsConfirmedMutation(operation)) return;
      toastDelivery("apply", t("assistant.toastReverted", { file: pending.file.filename }), revertDelivery);
      await loadBranchDiff();
    } catch (err) {
      if (ownsConfirmedMutation(operation)) toast({ title: t("assistant.toastRevertFailed"), description: applyFailureText(err, t), variant: "destructive" });
    } finally {
      finishConfirmedMutation(operation);
    }
  }

  async function toggleDiff(messageId: string, update: AssistantFileUpdate) {
    const key = `${messageId}::${update.path}`;
    if (diffMode[key]) {
      setDiffMode((current) => ({ ...current, [key]: false }));
      return;
    }
    if (previousContents[key] === undefined) {
      const book = bookId ? settings.books.find((entry) => entry.id === bookId) : undefined;
      const token = book ? resolveWorkingCopyToken(book, settings) : "";
      if (book && token) {
        setLoadingDiffPath(key);
        try {
          // An entry of the outline is read where the Outline page keeps it, so a new one needs no request to the remote.
          const existing = OUTLINE_FILE.test(update.path)
            ? (await (await outlineWorkingCopy(book, branch, { by: "author" })).read([update.path]))[0]
            : await optionalRepositoryRead(() => readFileWithSha(token, book.owner, book.repo, branch, update.path));
          setPreviousContents((current) => ({ ...current, [key]: existing?.content ?? update.previousContent ?? "" }));
        } finally {
          setLoadingDiffPath(null);
        }
      } else {
        setPreviousContents((current) => ({ ...current, [key]: update.previousContent ?? "" }));
      }
    }
    setDiffMode((current) => ({ ...current, [key]: true }));
  }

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

  const syncPanel = (
    <div className="flex h-full min-h-0 flex-col bg-card" onDragOver={handleDragOver} onDrop={handleDrop}>
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div>
          <p className="font-semibold">{t("assistant.syncTitle")}</p>
          <p className="text-xs text-muted-foreground">{t("assistant.syncSubtitle")}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setSyncOpen(false)}>{t("assistant.close")}</Button>
      </div>
      <ScrollArea className="min-h-0 flex-1 p-4">
        {diffFiles.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("assistant.noBranchDiff")}</p>
        ) : (
          <div className="space-y-3">
            {diffFiles.map((file) => (
              <div key={file.filename} className="rounded-xl border bg-background p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-mono text-xs">{file.filename}</p>
                    <p className="text-xs text-muted-foreground">{file.status} · +{file.additions} -{file.deletions}</p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => void requestDiffFileRevert(file)} disabled={busy}>{t("assistant.revertFile")}</Button>
                </div>
                {file.patch && <PatchDiff patch={file.patch} className="max-h-64" />}
              </div>
            ))}
          </div>
        )}
      </ScrollArea>
    </div>
  );

  // The markers of the compactions of the chat, each after the last message it summarised (before the first message, for one whose messages were archived).
  const compactions = currentSession?.contextCompactions ?? [];
  const inForce = compactions.length ? compactions[compactions.length - 1] : null;
  const messageIds = new Set((currentSession?.messages ?? []).map((message) => message.id));
  const markersAfter = new Map<string, ContextCompaction[]>();
  for (const compaction of compactions) if (messageIds.has(compaction.throughMessageId)) markersAfter.set(compaction.throughMessageId, [...(markersAfter.get(compaction.throughMessageId) ?? []), compaction]);
  const orphanMarkers = compactions.filter((compaction) => !messageIds.has(compaction.throughMessageId));
  const undoable = currentSession ? canUndoCompaction(currentSession) : false;
  // The messages a chat too large to keep moved to its archive (and those of an older chat's compaction): still in the chat, read-only.
  const archivedMessages = useMemo(() => (currentSession?.losslessSegments ?? []).flatMap((segment) => segment.messages), [currentSession?.losslessSegments]);
  const renderMarker = (compaction: ContextCompaction) => (
    <Suspense key={`marker-${compaction.id}`} fallback={null}>
      <CompactionMarker compaction={compaction} active={compaction.id === inForce?.id} canUndo={undoable} onUndo={(undo) => { if (currentSession) useAssistantStore.getState().updateSession(currentSession.id, (current) => withNextUncompacted(current, undo)); }} />
    </Suspense>
  );

  const messagesView = (
    <div className="space-y-4" role="log" aria-live="polite" aria-relevant="additions" aria-busy={busy} aria-label={t("assistant.chatLog")}>
      {!busy && currentSession?.messages.length ? <span className="sr-only" key={`message-announcement-${currentSession.messages[currentSession.messages.length - 1]?.id}`}>{currentSession.messages[currentSession.messages.length - 1]?.text}</span> : null}
      {currentSession?.messages.length ? null : brainstorming ? <Suspense fallback={null}><BrainstormEmpty onPick={(prompt) => { setDraft(prompt); composerRef.current?.focus(); }} /></Suspense> : (
        <ScopeEmpty scope={scope} onPick={(prompt) => { setDraft(prompt); composerRef.current?.focus(); }} onAsk={(prompt) => void sendPrompt(prompt)} />
      )}
      {orphanMarkers.map(renderMarker)}
      {(currentSession?.messages ?? []).map((message, index) => (
        <Fragment key={message.id}>
        <div className={message.role === "user" ? "flex justify-end" : "group flex justify-start"}>
          <div className={message.role === "user" ? "max-w-[85%]" : "w-full max-w-[92%]"}>
            {message.role === "user" ? (
              <div className="rounded-2xl rounded-br-sm bg-primary px-4 py-2.5 text-sm leading-6 text-primary-foreground shadow-sm whitespace-pre-wrap">{message.text}</div>
            ) : message.role === "system" ? (
              // A note of the chat itself (what `/context` printed…): it stays in the chat and is never sent to the model.
              <div data-local-note="" className="rounded-xl border border-dashed bg-muted/30 px-3 py-2">
                <p className="mb-1 text-xs font-medium text-muted-foreground">{t("pageCopilot.context.localNote")}</p>
                <div className="doc-prose max-w-none text-xs leading-6" dangerouslySetInnerHTML={{ __html: renderAssistantMarkdownHtml(message.text) }} />
              </div>
            ) : (
              <div className={brainstorming ? "rounded-2xl rounded-bl-sm border border-primary/50 bg-background px-4 py-3 shadow-sm" : "rounded-2xl rounded-bl-sm border bg-background px-4 py-3 shadow-sm"}>
                <div className="doc-prose max-w-none text-sm leading-7" dangerouslySetInnerHTML={{ __html: renderAssistantMarkdownHtml(message.text) }} />
              </div>
            )}
            {message.role === "assistant" && message.text.trim() && (
              <div className="mt-1 flex items-center gap-1 opacity-100 motion-safe:transition-opacity md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button type="button" variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs text-muted-foreground">
                      <Copy className="h-3.5 w-3.5" />{t("assistant.copyMessage")}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <DropdownMenuItem onSelect={() => void copyAssistantMessage(message.text, "markdown")}>{t("assistant.copyMarkdown")}</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => void copyAssistantMessage(message.text, "formatted")}>{t("assistant.copyFormatted")}</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <Button type="button" variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs text-muted-foreground" onClick={() => void readText(message.text)}>
                  <Volume2 className="h-3.5 w-3.5" />{t("assistant.listenMessage")}
                </Button>
              </div>
            )}
            {message.action?.kind === "switch-book-branch" && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{t("assistant.branchActionReady")}</Badge>
                <Button size="sm" onClick={() => void applyBranchSwitch(index)} disabled={busy || !isAssistantActionEnabled(message.action)}><GitBranch className="mr-1 h-4 w-4" />{t("assistant.applyBranch")}</Button>
              </div>
            )}
            {(message.action?.kind === "apply-file-updates" || message.action?.kind === "undo-file-updates") && brainstorming && (
              <Suspense fallback={null}>
                <BrainstormProposal action={message.action} book={bookEntryOf(message.action.bookId)} branch={branch} busy={busy} enabled={isAssistantActionEnabled(message.action)} onApply={() => void applySelectedFileUpdates(index)} onUndo={() => void undoFileUpdates(index)} onIncludeOptional={() => includeOptionalUpdates(message)} />
              </Suspense>
            )}
            {(message.action?.kind === "apply-file-updates" || message.action?.kind === "undo-file-updates") && message.action.review && !brainstorming && (
              <Suspense fallback={null}>
                <PageChangesReview
                  action={message.action as Parameters<typeof PageChangesReview>[0]["action"]}
                  busy={busy}
                  enabled={isAssistantActionEnabled(message.action)}
                  onApply={() => void applySelectedFileUpdates(index)}
                  onUndo={() => void undoFileUpdates(index)}
                  onDiscard={() => {
                    useAssistantStore.getState().updateMessage(message.id, { action: undefined, text: `${message.text}\n\n${t("pageCopilot.review.discarded")}` });
                    composerRef.current?.focus();
                  }}
                  onIncludeOptional={() => includeOptionalUpdates(message)}
                />
              </Suspense>
            )}
            {message.action?.kind === "apply-file-updates" && !message.action.review && !brainstorming && (
              <div className="mt-2 rounded-xl border bg-muted/30 p-3 text-xs">
                <p className="mb-2 font-medium">{t("assistant.proposedChanges")}</p>
                <div className="space-y-2">
                  {message.action.updates.map((update) => {
                    const diffKey = `${message.id}::${update.path}`;
                    const showDiff = diffMode[diffKey];
                    return (
                      <details key={update.path} className="rounded border bg-background p-2">
                        <summary className="cursor-pointer font-mono">{update.path} · {update.status ?? "pending"}{update.content === null ? ` · ${t("outline.copilot.deleted")}` : ""}</summary>
                        {update.reason && <p className="mt-2 text-muted-foreground">{update.reason}</p>}
                        <div className="mt-2 flex flex-wrap gap-2">
                          <Button size="sm" variant="outline" onClick={() => void toggleDiff(message.id, update)} disabled={loadingDiffPath === diffKey}>
                            {loadingDiffPath === diffKey ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                            {showDiff ? t("assistant.hideDiff") : t("assistant.showDiff")}
                          </Button>
                          {!isWholeProposal(message.action!) && <Button size="sm" variant="outline" onClick={() => void applySelectedFileUpdates(index, [update.path])} disabled={busy || update.status === "applied" || !isAssistantActionEnabled(message.action!)}>{t("assistant.applyThisFile")}</Button>}
                        </div>
                        {showDiff ? (
                          <FileDiff previous={previousContents[diffKey] ?? ""} next={update.content ?? ""} className="mt-2 max-h-64" />
                        ) : update.content === null ? (
                          <p className="mt-2 text-xs text-muted-foreground">{t("outline.copilot.deletes")}</p>
                        ) : (
                          <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap text-xs">{update.content}</pre>
                        )}
                      </details>
                    );
                  })}
                </div>
                <FrozenProposalNotice book={bookEntryOf(message.action.bookId)} branch={message.action.branch ?? branch} files={message.action.updates} />
                {isOutlineProposal(message.action) && <p className="mt-2 text-muted-foreground">{t("outline.copilot.applyTogether")}</p>}
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => void applySelectedFileUpdates(index)} disabled={busy || !message.action.updates.some((update) => update.status !== "applied") || !isAssistantActionEnabled(message.action)}>{t("assistant.applyAllFiles")}</Button>
                  {message.action.updates.some((update) => update.status === "applied") && <Button size="sm" variant="outline" onClick={() => void undoFileUpdates(index)} disabled={busy}>{t("assistant.undoChanges")}</Button>}
                </div>
              </div>
            )}
            {message.action?.kind === "apply-file-updates" && message.action.updates.some((update) => update.conflict) && (
              <Suspense fallback={null}>
                <ApplyConflict
                  updates={message.action.updates.filter((update) => update.conflict)}
                  busy={busy}
                  onKeepMine={(path) => keepMineOf(index, path)}
                  onUseProposal={(path) => void applySelectedFileUpdates(index, [path], { useProposal: [path] })}
                />
              </Suspense>
            )}
            {message.action?.kind === "apply-file-updates" && message.action.held && message.action.held.length > 0 && (
              <Suspense fallback={null}>
                <ApplyHold
                  conflicts={message.action.held}
                  busy={busy}
                  language={settings.ui.language}
                  onApply={() => void applySelectedFileUpdates(index, message.action?.kind === "apply-file-updates" ? message.action.heldPaths : undefined, { confirmLocked: true })}
                  onLeave={() => useAssistantStore.getState().updateMessage(message.id, { action: { ...message.action!, held: undefined, heldPaths: undefined } as typeof message.action, text: `${message.text}\n\n${t("bibleStudio.hold.left")}` })}
                />
              </Suspense>
            )}
            {message.action?.kind === "undo-file-updates" && !message.action.review && !brainstorming && <div className="mt-2 flex flex-wrap items-center gap-2"><Badge variant="secondary">{t("assistant.changesApplied")}</Badge><Button size="sm" variant="outline" className="min-h-11 min-w-11" aria-label={t("assistant.undoChangesFor", { files: message.action.updates.filter((update) => update.status === "applied").map((update) => update.path).join(", ") })} onClick={() => void undoFileUpdates(index)} disabled={busy || !isAssistantActionEnabled(message.action)}>{t("assistant.undoChanges")}</Button></div>}
            {message.action?.kind === "apply-paragraph-rewrite" && (
              <>
                <div className="mt-2 flex flex-wrap items-center gap-2"><Badge variant="secondary">{t("assistant.rewriteReady")}</Badge><Button size="sm" onClick={() => void applyRewrite(index)} disabled={busy || !isAssistantActionEnabled(message.action)}>{t("assistant.applyToParagraph")}</Button><Button asChild size="sm" variant="outline"><Link to={`/app/books/${message.action.bookId}/chapters/${message.action.chapterSlug}`}>{t("assistant.openChapter")}</Link></Button></div>
                <FrozenProposalNotice book={bookEntryOf(message.action.bookId)} branch={message.action.branch ?? branch} files={[{ path: message.action.paragraphPath, body: message.action.proposedBody }]} />
              </>
            )}
            {message.action?.kind === "raise-routing-limit" && (
              <div className="mt-2 flex flex-wrap items-center gap-2" data-routing-limit={message.action.key}>
                {message.action.raised ? (
                  <Button size="sm" variant="outline" onClick={() => restoreRoutingLimit(message)} disabled={busy}>{t("autopilot.failure.routingLimit.restore", { value: routingLimitValue(message.action.key, message.action.from) })}</Button>
                ) : (
                  <>
                    <Button size="sm" onClick={() => raiseRoutingLimitAndSend(message)} disabled={busy}>{t("autopilot.failure.routingLimit.raiseAndSend", { value: routingLimitValue(message.action.key, message.action.to) })}</Button>
                    <Button asChild size="sm" variant="outline"><Link to="/app/settings/ai-router#timeouts-retries-fallback">{t("autopilot.failure.routingLimit.open")}</Link></Button>
                    <p className="w-full text-xs text-muted-foreground">{t("autopilot.failure.routingLimit.raiseHint", { from: routingLimitValue(message.action.key, message.action.from) })}</p>
                  </>
                )}
              </div>
            )}
            {message.action?.kind === "navigate" && <div className="mt-2 flex items-center gap-2"><Button size="sm" variant="outline" disabled={!isAssistantActionEnabled(message.action)} onClick={() => void executeNavigationAction(message.action!)}><BookOpen className="mr-1.5 h-3.5 w-3.5" />{message.action.label ?? t("assistant.openLocation")}</Button></div>}
            {message.action?.kind === "read-aloud" && <div className="mt-2 flex items-center gap-2"><Button size="sm" variant="outline" onClick={() => void replayReadAloud(index)} disabled={!isAssistantActionEnabled(message.action)}><Play className="mr-1.5 h-3.5 w-3.5" />{t("assistant.playAloud")}</Button></div>}
            {message.action?.kind === "confirm-delete" && <div className="mt-2 flex flex-wrap items-center gap-2"><Badge variant="destructive">{t("assistant.destructive")}</Badge><Button size="sm" variant="destructive" onClick={() => void confirmDeleteAction(index)} disabled={busy || !isAssistantActionEnabled(message.action)}><Trash2 className="mr-1.5 h-3.5 w-3.5" />{t("assistant.confirmDelete")}</Button><Button size="sm" variant="outline" onClick={() => useAssistantStore.getState().updateMessage(message.id, { action: undefined })} disabled={busy}>{t("assistant.cancel")}</Button></div>}
            {message.action?.kind === "confirm-cancel-feedback-rewrite" && <div className="mt-2 flex flex-wrap items-center gap-2"><Badge variant="destructive">{message.action.operationId}</Badge><Button size="sm" variant="destructive" onClick={() => confirmFeedbackRewriteCancellation(index)} disabled={busy || !isAssistantActionEnabled(message.action)}><Square className="mr-1.5 h-3.5 w-3.5" />Confirm cancellation</Button><Button size="sm" variant="outline" onClick={() => useAssistantStore.getState().updateMessage(message.id, { action: undefined })} disabled={busy}>{t("assistant.cancel")}</Button></div>}
            {message.action?.kind === "confirm-create-from-research" && <div className="mt-2 flex flex-wrap items-center gap-2"><Button size="sm" onClick={() => void confirmCreateFromResearch(index)} disabled={busy || !isAssistantActionEnabled(message.action)}><Sparkles className="mr-1.5 h-3.5 w-3.5" />{t("assistant.confirmCreate")}</Button><Button size="sm" variant="outline" onClick={() => useAssistantStore.getState().updateMessage(message.id, { action: undefined })} disabled={busy}>{t("assistant.cancel")}</Button></div>}
            {message.action?.kind === "confirm-create-pull-request" && <div className="mt-2 flex flex-wrap items-center gap-2"><Badge variant="secondary">Pull request proposal</Badge><Button size="sm" onClick={() => void confirmCreatePullRequest(index)} disabled={busy || !isAssistantActionEnabled(message.action)}><GitBranch className="mr-1.5 h-3.5 w-3.5" />Confirm and create</Button><Button size="sm" variant="outline" onClick={() => useAssistantStore.getState().updateMessage(message.id, { action: undefined, text: `${message.text}\n\nPull request creation cancelled.` })} disabled={busy}>{t("assistant.cancel")}</Button></div>}
            {message.action?.kind === "confirm-environment-action" && <EnvironmentActionCard action={message.action} busy={busy} running={runningEnvironmentAction === message.id} enabled={isAssistantActionEnabled(message.action)} onConfirm={() => void confirmEnvironmentAction(index)} onCancel={() => cancelEnvironmentAction(index)} />}
            {(message.action?.kind === "confirm-route-change" || message.action?.kind === "confirm-pilot-edit") && <Suspense fallback={null}><SettingsActionCard message={message as typeof message & { action: NonNullable<typeof message.action> & { kind: "confirm-route-change" | "confirm-pilot-edit" } }} busy={busy} enabled={isAssistantActionEnabled(message.action)} branch={branch} /></Suspense>}
          </div>
        </div>
        {(markersAfter.get(message.id) ?? []).map(renderMarker)}
        </Fragment>
      ))}
      {busy && <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{retryNotice ?? t("assistant.thinking")}</div>}
      {brainstorming && !busy && currentSession?.messages.length ? <Suspense fallback={null}><BrainstormCapture onPick={(prompt) => { setDraft(prompt); composerRef.current?.focus(); }} /></Suspense> : null}
      <div ref={messagesEndRef} />
    </div>
  );

  // The Copilot lists its own chats; Brainstorming only the ones of its book.
  const listedSessions = sessions.filter((session) => (brainstorming ? session.mode === "brainstorming" && session.bookId === brainstorming.bookId : session.mode !== "brainstorming"));
  const historyView = (
    <div className="space-y-2">
      <Button variant="outline" size="sm" className="w-full justify-start" onClick={() => void newChat()}>
        <MessageSquarePlus className="mr-2 h-4 w-4" />{t("assistant.newChat")}
      </Button>
      {loadingSessions && <div className="flex items-center gap-2 py-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("assistant.loadingChats")}</div>}
      {!loadingSessions && listedSessions.length === 0 && <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{t("assistant.noSavedChats")}</p>}
      {listedSessions.map((session) => {
        const id = session.fileId ?? session.id;
        const active = (currentSession?.fileId ?? currentSession?.id) === id;
        return (
          <div key={id} className={active ? "flex items-center gap-2 rounded-xl border bg-primary/5 p-2" : "flex items-center gap-2 rounded-xl border p-2 hover:bg-muted/40"}>
            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => { void openSession(id); setActiveTab("chat"); }}>
              <p className="truncate text-sm font-medium">{session.title || t("assistant.untitledChat")}</p>
              <p className="truncate text-xs text-muted-foreground">{session.contextTitle || t("assistant.title")}</p>
            </button>
            {session.fileId && (
              <Button variant="ghost" size="icon" className="h-11 w-11 shrink-0" onClick={() => void deleteSavedSession(session)} aria-label={t("assistant.deleteChat", { title: session.title || t("assistant.untitledChat") })} title={t("assistant.deleteChat", { title: session.title || t("assistant.untitledChat") })}>
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );

  const panel = (
    <div className={brainstorming ? "brainstorm-accent flex h-full min-h-0 flex-col bg-card" : "flex h-full min-h-0 flex-col bg-card"} data-assistant-mode={brainstorming ? "brainstorming" : "copilot"}>
      <ScopeHeader
        scope={scope}
        contextLabel={contextLabel}
        hasBook={Boolean(bookId)}
        identity={brainstorming ? <Suspense fallback={<span className="h-8 w-8" />}><BrainstormIdentity book={structures[brainstorming.bookId]?.title ?? bookEntryOf(brainstorming.bookId)?.name ?? ""} /></Suspense> : undefined}
        actions={brainstorming
          ? null
          : <Button variant={voiceMode ? "default" : "ghost"} size="icon" className={HEADER_BUTTON} title={t("assistant.liveVoice")} aria-label={t("assistant.liveVoice")} onClick={toggleVoiceMode}><Ghost className="h-4 w-4" /></Button>}
        fullScreen={fullScreen}
        onToggleFullScreen={() => setFullScreen((value) => !value)}
        onClose={closeAssistant}
        onTry={(prompt) => { setDraft(prompt); composerRef.current?.focus(); }}
        onShowAll={() => void sendPrompt(t("copilotScopes.info.showAllPrompt"))}
      />
      {scope.mode === "brainstorm" && bookEntryOf(bookId ?? "") ? <ModeToggle mode={planningMode} onChange={(next) => void switchMode(next)} /> : null}

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as "chat" | "history" | "autopilot")} className="flex min-h-0 flex-1 flex-col">
        <div className="border-b px-3 py-2">
          <TabsList className={brainstorming ? "grid w-full grid-cols-2" : "grid w-full grid-cols-3"}>
            <TabsTrigger value="chat"><Bot className="mr-1.5 h-3.5 w-3.5" />{t("assistant.tabChat")}</TabsTrigger>
            <TabsTrigger value="history"><History className="mr-1.5 h-3.5 w-3.5" />{t("assistant.tabHistory")}</TabsTrigger>
            {!brainstorming && <TabsTrigger value="autopilot"><Plane className="mr-1.5 h-3.5 w-3.5" />{t("autopilot.title")}</TabsTrigger>}
          </TabsList>
        </div>

        {activeTab === "history" ? (
          <ScrollArea className="min-h-0 flex-1 px-3 py-3">{historyView}</ScrollArea>
        ) : activeTab === "autopilot" && !brainstorming ? (
          <ScrollArea className="min-h-0 flex-1 px-3 py-3"><AutopilotAssistantTab onNavigate={closeAssistant} /></ScrollArea>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
              {!brainstorming && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="h-8 gap-1">
                    <Sparkles className="h-4 w-4" />{t("assistant.quickActions")}<ChevronDown className="h-3.5 w-3.5 opacity-70" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-64">
                  <DropdownMenuLabel className="text-xs">{contextLabel}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {contextActions.map((action) => {
                    const Icon = action.icon;
                    const enabled = isCopilotToolIdEnabled(settings, quickActionToolId(action.id) ?? "");
                    return (
                      <DropdownMenuItem key={action.id} disabled={action.disabled || !enabled} onSelect={() => {
                        if (requireCopilotToolEnabled(quickActionToolId(action.id))) action.run();
                      }}>
                        <Icon className="mr-2 h-4 w-4" />{t(action.labelKey)}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
              )}
              <Button type="button" variant="outline" size="sm" className="h-8 gap-1" title={t("assistant.newChat")} onClick={() => void newChat()}>
                <MessageSquarePlus className="h-4 w-4" /><span className="hidden sm:inline">{t("assistant.newChat")}</span>
              </Button>
              <Button type="button" variant="outline" size="sm" className="h-8 gap-1" aria-label={speechController ? t("assistant.stopReading") : t("assistant.read")} onClick={speechController ? stopReading : () => void readLastAssistantReply()}>
                {speechController ? <Square className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                <span className="hidden sm:inline">{speechController ? t("assistant.stopReading") : t("assistant.read")}</span>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="h-8 gap-1" disabled={!currentSession?.messages.length || busy}>
                    <FileText className="h-4 w-4" />{t("assistant.chatActions")}<ChevronDown className="h-3.5 w-3.5 opacity-70" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  <DropdownMenuLabel className="text-xs">{currentSession?.title ?? t("assistant.title")}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {!brainstorming && (
                    <>
                      <DropdownMenuItem onSelect={() => void saveCurrentChatAsNote({ mode: "full" })}>{t("assistant.saveFullChatToNote")}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void saveCurrentChatAsNote({ mode: "full", deleteAfter: true })}>{t("assistant.saveFullChatToNoteAndDelete")}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void saveCurrentChatAsNote({ mode: "reply-summary" })}>{t("assistant.saveReplySummaryToNote")}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void saveCurrentChatAsNote({ mode: "reply-summary", deleteAfter: true })}>{t("assistant.saveReplySummaryToNoteAndDelete")}</DropdownMenuItem>
                      <DropdownMenuSeparator />
                    </>
                  )}
                  <DropdownMenuItem onSelect={() => void exportCurrentChat({ format: "markdown", destination: "download" })}><Download className="mr-2 h-4 w-4" />{t("assistant.downloadChatMarkdown")}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void exportCurrentChat({ format: "pdf", destination: "download" })}><Download className="mr-2 h-4 w-4" />{t("assistant.downloadChatPdf")}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void exportCurrentChat({ format: "json", destination: "download" })}><Download className="mr-2 h-4 w-4" />{t("assistant.downloadChatJson")}</DropdownMenuItem>
                  {!brainstorming && (
                    <>
                      <DropdownMenuItem onSelect={() => void exportCurrentChat({ format: "markdown", destination: "drive" })}><FileText className="mr-2 h-4 w-4" />{t("assistant.saveChatMarkdownToDrive")}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void exportCurrentChat({ format: "pdf", destination: "drive" })}><FileText className="mr-2 h-4 w-4" />{t("assistant.saveChatPdfToDrive")}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void exportCurrentChat({ format: "json", destination: "drive" })}><FileText className="mr-2 h-4 w-4" />{t("assistant.saveChatJsonToDrive")}</DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
              {!brainstorming && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="ml-auto h-8 max-w-full shrink-0 text-xs text-muted-foreground">{t("assistant.contextInspector")}</Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-72">
                  <DropdownMenuLabel className="text-xs">{contextSummary || t("assistant.contextFollows")}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <div className="max-h-60 space-y-1 overflow-auto px-2 py-1 text-xs text-muted-foreground">
                    <p>{t("assistant.filesInManifestCount", { count: availableCount })}</p>
                    <p className="font-medium text-foreground">{t("assistant.loadedNow")}</p>
                    {contextFiles.length ? contextFiles.map((path) => <div key={path} className="truncate font-mono">{path}</div>) : <div>{t("assistant.none")}</div>}
                  </div>
                </DropdownMenuContent>
              </DropdownMenu>
              )}
            </div>

            {currentSession?.attachments.length ? (
              <div className="flex flex-wrap gap-2 border-b px-3 py-2">
                {currentSession.attachments.map((attachment) => (
                  <Badge key={attachment.id} variant="secondary" className="gap-1 pr-1" data-attachment-material={attachment.material ? "" : undefined}>
                    {attachment.material && <FileText className="h-3 w-3 shrink-0" aria-label={t("pageCopilot.material.chip")} />}
                    {attachment.name}{attachment.truncated ? " (truncated)" : ""}
                    <button type="button" onClick={() => removeAttachment(attachment.id)} aria-label={t("assistant.removeAttachment", { name: attachment.name })} className="rounded p-0.5 hover:bg-black/10"><X className="h-3 w-3" /></button>
                  </Badge>
                ))}
              </div>
            ) : null}

            <ScrollArea className="min-h-0 flex-1 px-3 py-4">
              {autosaveStatus && autosaveStatus.sessionId === currentSession?.id && <div role="status" className="mb-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-100"><p className="font-medium">{autosaveStatus.kind === "retrying" ? t("assistant.autosaveRetrying", { attempt: autosaveStatus.attempt }) : t("assistant.autosaveStopped")}</p><p className="mt-1 break-words opacity-80">{autosaveStatus.message}</p>{autosaveStatus.kind === "stopped" && autosaveStatus.retryable && <Button type="button" variant="outline" size="sm" className="mt-2" onClick={retryStoppedAutosave}>{t("assistant.autosaveRetry")}</Button>}</div>}
              {currentSession && (hasAssistantSessionArchiveContent(currentSession) || archivedMessages.length > 0) && <div className="mb-3 rounded-xl border bg-muted/30 p-3 text-xs text-muted-foreground whitespace-pre-wrap"><p className="mb-1 font-medium text-foreground">{t("assistant.compactionSummary", { count: currentSession.archive?.messageCount ?? currentSession.compactedMessageCount })}</p>{currentSession.compactSummary}<AssistantArchiveProvenance session={currentSession} />{currentSession.archive?.attachments.map((attachment) => <div key={attachment.id} className="mt-1 font-mono">{attachment.name}</div>)}{archivedMessages.length > 0 && <Suspense fallback={null}><ArchivedMessages messages={archivedMessages} /></Suspense>}</div>}
              {messagesView}
            </ScrollArea>

            <input ref={fileInputRef} type="file" multiple className="hidden" onChange={(event) => void attachFiles(event.target.files)} accept=".pdf,.docx,.md,.markdown,.txt,image/png,image/jpeg,.jpg,.jpeg" />
            <div className="border-t p-3">
              <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void sendPrompt(draft); }}>
                {workingOn && !brainstorming && (
                  <p data-copilot-scope={workingOn.id} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <LocateFixed className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                    <span className="min-w-0 truncate font-medium text-foreground">{t("pageCopilot.workingOn", { page: workingOn.label })}</span>
                    {/* What the composer is described by: the page, and what it means, in one sentence (a hidden element a description may still name). */}
                    <span id={workingOnId} hidden>{`${t("pageCopilot.workingOn", { page: workingOn.label })}. ${t("pageCopilot.workingOnHint")}`}</span>
                  </p>
                )}
                {tooLarge && (
                  <Suspense fallback={null}>
                    <TooLargeNotice
                      notice={tooLarge}
                      onCompact={() => { setTooLarge(null); void compactContext("manual"); }}
                      onKeepCompacted={() => { setTooLarge(null); if (currentSession) useAssistantStore.getState().updateSession(currentSession.id, (current) => withNextUncompacted(current, false)); composerRef.current?.focus(); }}
                      onMaterial={() => { setTooLarge(null); takeDraftAsMaterial(); }}
                      onShorten={() => { setTooLarge(null); const field = composerRef.current; field?.focus(); field?.setSelectionRange(field.value.length, field.value.length); }}
                      onDismiss={() => { setTooLarge(null); composerRef.current?.focus(); }}
                    />
                  </Suspense>
                )}
                <div className="relative">
                <SlashMenu menu={slashMenu} onRun={(command) => void runSlashCommand(command)} />
                <Textarea
                  ref={composerRef}
                  aria-describedby={!brainstorming && workingOn ? workingOnId : undefined}
                  {...slashMenu.fieldProps}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (slashMenu.onKeyDown(event)) return;
                    if (event.key === "Enter" && event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      void sendPrompt(draft);
                    }
                  }}
                  placeholder={brainstorming ? t("brainstorm.placeholder") : t("assistant.placeholder")}
                  className="min-h-[76px] resize-none"
                />
                </div>
                {draft.trim().length > MATERIAL_CHARS && (
                  <div data-material-offer className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <Button type="button" size="sm" variant="outline" className="h-8" onClick={takeDraftAsMaterial} disabled={busy}>
                      <FileText className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />{t("pageCopilot.material.use")}
                    </Button>
                    <span className="min-w-0">{t("pageCopilot.material.hint", { characters: formatWhole(draft.trim().length) })}</span>
                  </div>
                )}
                <div className="relative flex items-center gap-1.5">
                  {!brainstorming && <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" title={t("assistant.attachFiles")} onClick={() => fileInputRef.current?.click()}><Paperclip className="h-4 w-4" /></Button>}
                  <Button type="button" variant={listening ? "default" : "ghost"} size="icon" className="h-9 w-9 shrink-0" title={listening ? t("assistant.stopMic") : t("assistant.microphone")} onClick={() => void startSpeechToText()} disabled={busy || voiceMode}>
                    {listening ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  </Button>
                  {!brainstorming && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" title={t("assistant.more")}><ChevronDown className="h-4 w-4" /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-64">
                      <DropdownMenuLabel className="text-xs">{t("assistant.importAttachments")}</DropdownMenuLabel>
                      {ATTACHMENT_TARGETS.map((target) => (
                        <DropdownMenuItem key={target.value} onSelect={() => setAttachmentTarget(target.value)}>
                          <span className={attachmentTarget === target.value ? "font-medium text-foreground" : ""}>{t(target.labelKey)}</span>
                        </DropdownMenuItem>
                      ))}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem disabled={busy || !(currentSession?.attachments.length)} onSelect={() => void handleImportAttachments()}>
                        <Paperclip className="mr-2 h-4 w-4" />{t("assistant.importSelected", { target: t(ATTACHMENT_TARGETS.find((entry) => entry.value === attachmentTarget)?.labelKey ?? "assistant.importParagraph") })}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setAutoSend((value) => !value)}>
                        <Mic className="mr-2 h-4 w-4" />{autoSend ? t("assistant.autoSendOn") : t("assistant.autoSendOff")}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  )}
                  <div className="ml-auto flex min-w-0 items-center gap-1.5">
                    <ContextRing context={chatContext} canCompact={canCompactNow} onCompact={() => void compactContext("manual")} currency={settings.costCurrency || "USD"} />
                    {draft.trim() && <Button type="button" variant="ghost" size="sm" className="h-9" onClick={() => setDraft("")}>{t("assistant.clear")}</Button>}
                    <Button type="submit" size="sm" className="h-9" aria-label={t("assistant.send")} disabled={!draft.trim() || busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}<span className="ml-1.5 hidden sm:inline">{t("assistant.send")}</span></Button>
                  </div>
                </div>
              </form>
            </div>
          </>
        )}
      </Tabs>
    </div>
  );

  const liveVoicePanel = (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden bg-[radial-gradient(circle_at_50%_20%,hsl(var(--primary)/0.18),transparent_34%),linear-gradient(180deg,hsl(var(--card)),hsl(var(--background)))]">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div>
          <p className="font-semibold">{t("assistant.liveVoice")}</p>
          <p className="text-xs text-muted-foreground">{contextLabel}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => { interruptLiveVoice(); voiceModeRef.current = false; setVoiceMode(false); }}>{t("assistant.backToChat")}</Button>
          <Button variant="ghost" size="sm" onClick={closeAssistant}>{t("assistant.close")}</Button>
        </div>
      </div>

      <div data-testid="live-voice-scroll" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="flex min-h-full flex-col items-center justify-center gap-4 px-3 py-4 text-center sm:gap-8 sm:px-6 sm:py-8">
        <div className="relative">
          <div className={voiceStatus === "speaking" ? "absolute inset-0 animate-ping rounded-full bg-primary/20" : "absolute inset-0 rounded-full bg-primary/10"} />
          <div className="relative flex h-28 w-28 items-center justify-center rounded-full border bg-background/80 shadow-2xl backdrop-blur sm:h-56 sm:w-56">
            <Ghost className={voiceStatus === "listening" ? "h-16 w-16 animate-pulse text-primary sm:h-32 sm:w-32" : "h-16 w-16 text-primary sm:h-32 sm:w-32"} />
          </div>
        </div>

        <div className="max-w-lg space-y-2" role="status" aria-live="polite" aria-atomic="true">
          <p className="text-2xl font-semibold tracking-tight">{voiceStatus === "idle" ? t("assistant.liveReady") : t(`assistant.voiceStatusTitle.${voiceStatus}`)}</p>
          <p className="text-sm leading-6 text-muted-foreground">{t(`assistant.voiceStatus.${voiceStatus}`)}</p>
          {liveStrofeCount > 0 && (
            <p className="text-xs font-medium text-muted-foreground">
              {t("assistant.strofaCounter", { current: Math.min(liveStrofeIndex + 1, liveStrofeCount), total: liveStrofeCount })}
            </p>
          )}
          {lastVoiceTranscript && <p className="rounded-2xl border bg-background/70 px-4 py-3 text-sm text-muted-foreground">“{lastVoiceTranscript}”</p>}
        </div>

        <div className="flex items-center gap-4">
          {(voiceStatus === "speaking" || voiceStatus === "paused") && speechController && (
            <button
              type="button"
              onClick={togglePauseReading}
              title={livePaused ? t("assistant.resumeAudio") : t("assistant.pauseAudio")}
              className="flex h-16 w-16 items-center justify-center rounded-full border border-layer bg-background text-foreground shadow-lg transition hover:scale-105 active:scale-95"
            >
              {livePaused ? <Play className="h-7 w-7" /> : <Pause className="h-7 w-7" />}
              <span className="sr-only">{livePaused ? t("assistant.resumeAudio") : t("assistant.pauseAudio")}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void startVoiceTurn()}
            className={voiceStatus === "idle" || voiceStatus === "not-heard" || voiceStatus === "paused" ? "flex h-24 w-24 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-2xl transition hover:scale-105 active:scale-95 sm:h-44 sm:w-44" : "flex h-24 w-24 items-center justify-center rounded-full bg-destructive text-destructive-foreground shadow-2xl transition hover:scale-105 active:scale-95 sm:h-44 sm:w-44"}
          >
            {voiceStatus === "idle" || voiceStatus === "not-heard" || voiceStatus === "paused" ? <Mic className="h-14 w-14" /> : <Square className="h-14 w-14" />}
            <span className="sr-only">{voiceStatus === "idle" || voiceStatus === "not-heard" || voiceStatus === "paused" ? t("assistant.talk") : t("assistant.interrupt")}</span>
          </button>

          {manualEnd && listening && (
            <button
              type="button"
              onClick={finishTurn}
              title={t("assistant.doneTalking")}
              className="flex h-16 w-16 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition hover:scale-105 active:scale-95"
            >
              <Send className="h-6 w-6" />
              <span className="sr-only">{t("assistant.doneTalking")}</span>
            </button>
          )}
        </div>

        <div className="text-xs text-muted-foreground">
          {voiceStatus === "paused"
            ? t("assistant.pausedHint")
            : voiceStatus === "idle" || voiceStatus === "not-heard"
              ? (manualEnd ? t("assistant.manualTalkHint") : t("assistant.bigTalkHint"))
              : t("assistant.interruptHint")}
        </div>

        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border"
            checked={manualEnd}
            onChange={(event) => setManualEnd(event.target.checked)}
          />
          {t("assistant.manualEndLabel")}
        </label>
      </div>
      </div>
    </div>
  );

  return (
    <>
      <Dialog open={syncOpen} onOpenChange={setSyncOpen}><DialogContent hideCloseButton className="left-1/2 top-1/2 h-[90dvh] max-h-[90dvh] w-[96vw] max-w-none -translate-x-1/2 -translate-y-1/2 p-0 sm:w-[920px]"><DialogTitle className="sr-only">{t("assistant.syncTitle")}</DialogTitle><DialogDescription className="sr-only">{t("assistant.syncSubtitle")}</DialogDescription>{syncPanel}</DialogContent></Dialog>
      <Dialog open={Boolean(pendingDiffRevert)} onOpenChange={(next) => { if (!next && !busy) setPendingDiffRevert(null); }}><DialogContent><DialogTitle>{t("assistant.revertConfirmTitle")}</DialogTitle><DialogDescription>{t("assistant.revertConfirmDescription")}</DialogDescription>{pendingDiffRevert && <div className="space-y-2 text-sm"><p className="break-all font-mono font-medium">{pendingDiffRevert.file.filename}</p><p>{t("assistant.revertSource", { branch: pendingDiffRevert.sourceBranch })}</p><p>{t("assistant.revertDestination", { branch: pendingDiffRevert.destinationBranch })}</p><div className="flex justify-end gap-2 pt-3"><Button variant="outline" onClick={() => setPendingDiffRevert(null)} disabled={busy}>{t("assistant.cancel")}</Button><Button variant="destructive" onClick={() => void confirmDiffFileRevert()} disabled={busy}>{t("assistant.confirmRevert")}</Button></div></div>}</DialogContent></Dialog>
      <Dialog open={open} onOpenChange={(next) => { if (!next) closeAssistant(); else setOpen(true); }}><DialogContent hideCloseButton bare onPointerDownOutside={(event) => event.preventDefault()} onInteractOutside={(event) => event.preventDefault()} onEscapeKeyDown={(event) => { event.preventDefault(); if (!hasOpenFloatingLayer()) closeAssistant(); }} className={voiceMode || fullScreen || isMobile ? "left-1/2 top-1/2 h-[96dvh] max-h-[96dvh] w-[98vw] max-w-none -translate-x-1/2 -translate-y-1/2 overflow-hidden" : "bottom-6 right-6 h-[80dvh] max-h-[calc(100dvh-3rem)] w-[420px] max-w-[calc(100vw-3rem)] overflow-hidden"}><DialogTitle className="sr-only">{voiceMode ? t("assistant.liveVoice") : brainstorming ? t("copilotScopes.mode.brainstorm") : t("assistant.title")}</DialogTitle><DialogDescription className="sr-only">{voiceMode ? t("assistant.voiceDialogDescription") : brainstorming ? t("brainstorm.dialogDescription") : t("assistant.copilotDialogDescription")}</DialogDescription><div role="status" aria-live="polite" aria-atomic="true" className="sr-only">{requestStatus}</div>{voiceMode ? liveVoicePanel : panel}</DialogContent></Dialog>
    </>
  );
}
