import { type AssistantRequestOwner } from "@/assistant/sessionOwnership";
import { type AttachmentImportTarget } from "@/assistant/attachmentImport";
import { type BranchDiffFile } from "@/github/githubClient";
import { type ChatCapability } from "@/types/settings";
import { type ChatNoteDestination } from "@/assistant/chatNoteSave";
import { type LiveVoiceSource, type PendingLiveVoiceRewrite } from "@/assistant/liveVoiceRewrite";
import { type SpeechController } from "@/assistant/speech";
import { type TooLargeNoticeData } from "@/components/assistant/context/ContextParts";
import { assistantSessionSaveQueue } from "@/assistant/sessionAutosave";
import { chatContextOf } from "@/assistant/chatContext";
import { compactionCover } from "@/assistant/contextCompaction";
import { directSecretPath } from "@/assistant/secretPolicy";
import { pageIdForRoute } from "@/assistant/pages/registry";
import { parseAppRoute } from "@/assistant/context";
import { scopeById, scopeForRoute } from "@/assistant/scopes";
import { useAssistantStore } from "@/assistant/store";
import { useAuthStore } from "@/store/authStore";
import { useBooksStore } from "@/store/booksStore";
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useSettings } from "@/drive/useSettings";
import { useSettingsStore } from "@/store/settingsStore";
import { useSlashMenu } from "@/components/assistant/context/ContextRing";
import { useToast } from "@/components/ui/use-toast";
import { useTranslation } from "react-i18next";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { ConfirmedMutationOperation, PendingDiffRevert, emptyChat } from "./shared";
import type { PanelCtx } from "./ctx";

export function usePanelCore(c: PanelCtx) {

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
  const slashMenu = useSlashMenu(draft, (command) => void c.runSlashCommand(command), (command) => setDraft(command));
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
  Object.assign(c, { t, location, navigate, route, bookId, branch, settings, patchSettings, bookEntryOf, structures, workingBranches, clearBook, save, user, accessToken, toast, fileInputRef, composerRef, composerCapabilityRef, requestCapabilitiesRef, workingOnId, sendAgain, setSendAgain, scope, workingOn, mediaRecorderRef, mediaStreamRef, speechRecognitionRef, speechRecognitionTranscriptRef, speechRecognitionSentRef, audioChunksRef, audioContextRef, silenceTimerRef, voiceModeRef, waitingToneTimerRef, notHeardTimerRef, waitingCueContextsRef, waitingCueTimersRef, mediaGenerationRef, mediaAbortRef, mountedRef, localAudioHandledRef, localAudioDoneRef, liveStrofeRef, liveStrofeSourcesRef, liveStrofeIndexRef, speechControllerRef, messagesEndRef, manualEndRef, pendingRewriteRef, activeBookIdRef, activeBranchRef, activePathnameRef, activeSecretPath, contextAccessGenerationRef, ownRefreshRef, contextAccessSnapshotRef, settingsRef, sessionSaveQueueRef, savedSessionFingerprintsRef, pendingSessionFingerprintsRef, autosaveAttemptsRef, autosaveRetryTimerRef, autosaveRetry, setAutosaveRetry, autosaveStatus, setAutosaveStatus, compactionRunRef, compacting, setCompacting, compactingRef, compactionAbortRef, compactionRunningRef, autoCompactedRef, tooLarge, setTooLarge, activePromptRef, confirmedMutationRef, attachmentRunRef, activeAttachmentRunRef, attachmentAbortRef, openSessionRunRef, activeOpenSessionRunRef, openSessionAbortRef, cloudAccountAbortRef, open, setOpen, launchMode, consumeLaunchMode, sessions, setSessions, currentSession, setCurrentSession, updateCurrentSession, busy, setBusy, brainstorming, planningMode, draft, setDraft, chatContext, canCompactNow, slashMenu, contextLabel, setContextLabel, contextSummary, setContextSummary, contextFiles, setContextFiles, sessionContext, setSessionContext, availableCount, setAvailableCount, loadingSessions, syncOpen, setSyncOpen, diffFiles, setDiffFiles, loadingDiff, setLoadingDiff, attachmentTarget, setAttachmentTarget, fullScreen, setFullScreen, listening, setListening, autoSend, setAutoSend, speechController, setSpeechController, voiceMode, setVoiceMode, voiceStatus, setVoiceStatus, lastVoiceTranscript, setLastVoiceTranscript, manualEnd, setManualEnd, livePaused, setLivePaused, liveStrofeCount, setLiveStrofeCount, liveStrofeIndex, setLiveStrofeIndex, diffMode, setDiffMode, previousContents, setPreviousContents, loadingDiffPath, setLoadingDiffPath, activeTab, setActiveTab, isMobile, setIsMobile, pendingDiffRevert, setPendingDiffRevert, requestStatus, setRequestStatus, retryNotice, setRetryNotice, runningEnvironmentAction, setRunningEnvironmentAction });
}
