import { resolveLiveVoiceRewrite } from "@/assistant/liveVoiceRewrite";
import { saveLocalChatSession } from "@/assistant/chatLocal";
import { useAssistantStore } from "@/assistant/store";
import { useEffect, useLayoutEffect } from "react";
import type { PanelCtx } from "./ctx";

export function usePanelLifecycle(c: PanelCtx) {
  const { accessToken, activePromptRef, activeSecretPath, autosaveAttemptsRef, autosaveRetryTimerRef, bookId, branch, cloudAccountAbortRef, confirmedMutationRef, contextAccessGenerationRef, contextAccessSnapshotRef, currentSession, isMobile, location, manualEnd, manualEndRef, open, ownRefreshRef, pendingRewriteRef, pendingSessionFingerprintsRef, savedSessionFingerprintsRef, sessionSaveQueueRef, setAutosaveStatus, setFullScreen, setIsMobile, settings, structures, user, voiceMode, voiceModeRef, workingBranches } = c;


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
    if (!open) c.cancelMediaOperations({ disableVoice: true });
  }, [open]);

  useEffect(() => {
    c.cancelMediaOperations({ disableVoice: true });
    return () => c.cancelMediaOperations({ disableVoice: true, updateUi: false });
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
      c.cancelSessionOperations();
    };
  }, [user?.provider, user?.email, accessToken]);}
