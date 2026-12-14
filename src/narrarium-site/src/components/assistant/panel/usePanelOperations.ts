import { assistantSessionSaveFingerprint, upsertAssistantSessionMeta } from "@/assistant/sessionAutosave";
import { createEmptyAssistantSession, invalidateAssistantSecretContext, useAssistantStore } from "@/assistant/store";
import { directSecretPath } from "@/assistant/secretPolicy";
import { isConfirmedMutationOwned } from "@/assistant/sessionOwnership";
import { isMediaOperationOwned, stopMediaStreamTracks } from "@/assistant/mediaOwnership";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { resolveLiveVoiceRewrite } from "@/assistant/liveVoiceRewrite";
import { saveLocalChatSession } from "@/assistant/chatLocal";
import { ConfirmedMutationOperation } from "./shared";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";

export function usePanelOperations(c: PanelCtx) {
  const { activeAttachmentRunRef, activeBookIdRef, activeBranchRef, activeOpenSessionRunRef, activePathnameRef, activePromptRef, attachmentAbortRef, attachmentRunRef, audioChunksRef, autosaveAttemptsRef, autosaveStatus, bookId, confirmedMutationRef, contextLabel, localAudioDoneRef, localAudioHandledRef, mediaAbortRef, mediaGenerationRef, mediaRecorderRef, mediaStreamRef, mountedRef, notHeardTimerRef, openSessionAbortRef, openSessionRunRef, pendingRewriteRef, pendingSessionFingerprintsRef, route, savedSessionFingerprintsRef, sessionContext, setActiveTab, setAutosaveRetry, setAutosaveStatus, setBusy, setCurrentSession, setListening, setLivePaused, setOpen, setSpeechController, setVoiceMode, setVoiceStatus, speechControllerRef, speechRecognitionRef, speechRecognitionSentRef, speechRecognitionTranscriptRef, t, toast, voiceModeRef, waitingCueContextsRef, waitingCueTimersRef, waitingToneTimerRef } = c;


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
    c.stopSilenceMonitor();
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
  Object.assign(c, { startWaitingTone, stopWaitingTone, ensureSession, retryStoppedAutosave, cancelSessionOperations, beginConfirmedMutation, ownsConfirmedMutation, finishConfirmedMutation, beginMediaOperation, currentMediaOperation, ownsMediaOperation, cancelMediaOperations, flushCurrentSessionBeforeSwitch, newChat, switchMode });
}
