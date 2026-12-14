import { assistantSessionSaveFingerprint, assistantSessionSaveRetryPlan, clearFailedAssistantSessionSaveFingerprint, upsertAssistantSessionMeta } from "@/assistant/sessionAutosave";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { refreshAssistantSessionIndex } from "@/assistant/sessionIndex";
import { saveLocalChatSession } from "@/assistant/chatLocal";
import { useAssistantStore } from "@/assistant/store";
import { useEffect, useRef } from "react";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";

export function useChatPersistence(c: PanelCtx) {
  const { accessToken, autosaveAttemptsRef, autosaveRetry, autosaveRetryTimerRef, currentSession, open, pendingSessionFingerprintsRef, savedSessionFingerprintsRef, setAutosaveRetry, setAutosaveStatus, setSessions, t, toast, user } = c;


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
  }, [currentSession]);}
