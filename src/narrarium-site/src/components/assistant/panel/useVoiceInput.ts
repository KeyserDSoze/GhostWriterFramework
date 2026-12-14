import { useEffect, useRef, useState } from "react";
import { BrowserSpeechFallbackRequired } from "@/assistant/mediaFallback";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { transcribeAudio } from "@/assistant/speech";
import { useAssistantStore } from "@/assistant/store";
import { duckVoiceOutput } from "@/assistant/voice/engines";
import { inputModeOf, type InputModeStatus } from "@/assistant/voice/inputMode";
import { useMicPermission, type MicPermission } from "@/assistant/voice/useMicPermission";
import { browserVoiceInputPorts, MicError, VoiceInput, type InputPhase, type MicFailureKind, type OutputLevel, type RecordedClip, type VoiceInputEvent } from "@/assistant/voice/voiceInput";
import type { VoiceState } from "@/assistant/voice/voiceSession";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";
import "@/i18n/voice";

type Operation = { generation: number; signal: AbortSignal };

/** What the author sees and hears of the microphone, from the panel's side. */
export interface VoiceInputApi {
  input: VoiceInput;
  phase: InputPhase;
  mode: InputModeStatus;
  permission: MicPermission;
  /** Why the microphone cannot be used, until the author taps again. */
  micIssue: MicFailureKind | null;
  clearMicIssue(): void;
  /** From a tap, synchronously: starts the audio context of the page (iOS). */
  prime(): void;
  /** The recorder of an AI speech-to-text route starts a take; its clip is transcribed and sent when the take ends. */
  listen(operation: Operation, candidateIndex: number): Promise<void>;
  /** Ends the take now (the tap that sends). */
  finish(): void;
  /** Throws the take away; the microphone stays open while the voice is open. */
  cancelCapture(): void;
}

const outputOf = (state: VoiceState): OutputLevel => (state === "speaking" ? "sound" : state === "waiting" || state === "streaming" || state === "transcribing" ? "busy" : "silent");

const RESTING: readonly VoiceState[] = ["idle", "not-heard", "ended", "error", "interrupted", "listening", "paused"];

/** The ears of the panel: the microphone while the voice is open (`VoiceInput`), what it hears sent as the next turn, and the hands-free barge-in. */
export function useVoiceInput(c: PanelCtx) {
  const { settings, voice, voiceMode } = c;
  const ref = useRef<VoiceInput | null>(null);
  ref.current ??= new VoiceInput(browserVoiceInputPorts());
  const input = ref.current;
  const latest = useRef(c);
  latest.current = c;
  const captureRef = useRef<{ operation: Operation; candidateIndex: number } | null>(null);
  const [phase, setPhase] = useState<InputPhase>("closed");
  const [micIssue, setMicIssue] = useState<MicFailureKind | null>(null);
  const [permissionTick, setPermissionTick] = useState(0);
  const [visible, setVisible] = useState(true);
  const permission = useMicPermission(permissionTick);
  const mode = inputModeOf(settings);

  function micFailed(error: unknown) {
    const now = latest.current;
    const kind: MicFailureKind = error instanceof MicError ? error.kind : "failed";
    setPermissionTick((tick) => tick + 1);
    setMicIssue(kind);
    if (now.voiceModeRef.current) {
      if (!now.voice.session.turn) now.voice.session.setInput("idle");
    } else {
      now.toast({ title: now.t(kind === "denied" ? "voice.mic.denied" : "voice.mic.unavailable"), description: now.t(kind === "denied" ? "voice.mic.deniedHelp" : "voice.mic.unavailableHelp"), variant: "destructive" });
    }
  }

  /** The take ended: its clip is turned into text by the router's `stt` route and goes where the author meant (the queue of the dialogue, the composer). */
  async function deliver(clip: RecordedClip) {
    const now = latest.current;
    const voiceOn = now.voiceModeRef.current;
    const capture = captureRef.current;
    captureRef.current = null;
    const operation = capture?.operation ?? (voiceOn ? now.currentMediaOperation() : null);
    if (!operation) return;
    if (!now.ownsMediaOperation(operation.generation, operation.signal)) return;
    if (!voiceOn) input.close();
    // The place in the queue is taken now, before the transcription: a short clip written down faster never overtakes the one before it. A full queue: the author was told to wait.
    let slot: string | null = null;
    if (voiceOn) {
      slot = now.voiceQueue.reserve({ generation: operation.generation, signal: operation.signal });
      if (!slot) return;
      now.voice.session.setInput("transcribing");
    }
    const candidateIndex = capture?.candidateIndex ?? 0;
    const restState = () => {
      if (voiceOn) now.voice.session.setInput("idle");
    };
    try {
      const transcript = (await transcribeAudio(clip.blob, now.settings, operation.signal, candidateIndex, localWorkspaceScope(), { durationMs: clip.durationMs })).trim();
      if (!now.ownsMediaOperation(operation.generation, operation.signal)) {
        if (slot) now.voiceQueue.drop(slot);
        return;
      }
      if (transcript) {
        if (voiceOn && slot) {
          if (!now.voiceQueue.fill(slot, transcript)) return;
          now.setLastVoiceTranscript(transcript);
          // A request is in progress: the transcript waits in the chat, and the dialogue is not «writing down» any more.
          if (useAssistantStore.getState().busy) restState();
        } else if (now.autoSend) void now.sendPrompt(transcript, { signal: operation.signal });
        else now.appendDraftText(transcript);
      } else if (voiceOn) {
        if (slot) now.voiceQueue.drop(slot);
        now.setLastVoiceTranscript(now.t("assistant.noSpeechHeard"));
        restState();
      }
    } catch (err) {
      if (slot) now.voiceQueue.drop(slot);
      if (!now.ownsMediaOperation(operation.generation, operation.signal)) return;
      if (err instanceof BrowserSpeechFallbackRequired && !(voiceOn && input.currentMode === "handsFree")) {
        await now.startSpeechToText(true, err.nextCandidateIndex);
        return;
      }
      restState();
      now.toast({ title: now.t("assistant.toastSttFailed"), description: String(err), variant: "destructive" });
    }
  }

  /**
   * Hands-free: the author spoke over the assistant. The SOUND stops (what plays, what is pending, the waiting phrases); the request goes on and its written answer arrives in
   * full. The recorder that began at the first sound goes on to the end of the utterance, which is then queued and sent when the request is complete.
   */
  function bargeIn() {
    const now = latest.current;
    duckVoiceOutput(false);
    now.stopVoiceAudio();
  }

  function onEvent(event: VoiceInputEvent) {
    const now = latest.current;
    switch (event.type) {
      case "phase":
        setPhase(event.phase);
        now.setListening(event.phase === "recording");
        break;
      case "utterance":
        void deliver(event.clip);
        break;
      case "noSpeech":
        if (input.currentMode === "handsFree") break;
        captureRef.current = null;
        if (now.voiceModeRef.current) {
          now.setLastVoiceTranscript(now.t("assistant.noSpeechHeard"));
          now.voice.session.setInput("not-heard");
          now.notHeardTimerRef.current = window.setTimeout(() => {
            now.notHeardTimerRef.current = null;
            if (now.voiceModeRef.current && now.voice.session.state === "not-heard") now.voice.session.setInput("idle");
          }, 1800);
        } else input.close();
        break;
      case "bargeIn":
        bargeIn();
        break;
      case "duck":
        duckVoiceOutput(event.on);
        break;
      case "streamEnded":
        micFailed(new MicError("unavailable"));
        break;
    }
  }

  useEffect(() => input.subscribe(onEvent), []);
  useEffect(() => () => input.close(), []);
  useEffect(() => {
    input.setMode(voiceMode ? mode.effective : "autoSend");
  }, [voiceMode, mode.effective]);
  useEffect(() => {
    input.setOutput(outputOf(voice.state));
  }, [voice.state]);
  useEffect(() => {
    const onVisibility = () => {
      const hidden = document.visibilityState === "hidden";
      if (hidden) input.close();
      setVisible(!hidden);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);
  const handsFree = voiceMode && mode.effective === "handsFree" && visible;
  useEffect(() => {
    if (handsFree) {
      setMicIssue(null);
      input.arm().then(() => setPermissionTick((tick) => tick + 1), micFailed);
    } else input.disarm();
  }, [handsFree]);
  useEffect(() => {
    if (!voiceMode) input.close();
  }, [voiceMode]);

  // What the session shows follows the microphone: «listening» while a take runs or hands-free waits, and back to rest when it ends with nothing said.
  useEffect(() => {
    if (!voiceMode) return;
    const session = voice.session;
    const state = session.state;
    if (phase === "recording" && (RESTING.includes(state))) session.setInput("listening");
    else if (phase === "armed" && RESTING.includes(state) && state !== "paused" && state !== "listening" && state !== "not-heard") session.setInput("listening");
    else if ((phase === "ready" || phase === "closed") && state === "listening" && !session.turn && !c.speechRecognitionRef.current) session.setInput("idle");
  }, [voiceMode, phase, voice.state]);

  const api: VoiceInputApi = {
    input,
    phase,
    mode,
    permission,
    micIssue,
    clearMicIssue: () => setMicIssue(null),
    prime: () => input.prime(),
    async listen(operation, candidateIndex) {
      captureRef.current = { operation, candidateIndex };
      setMicIssue(null);
      try {
        await input.startRecording();
        setPermissionTick((tick) => tick + 1);
      } catch (error) {
        captureRef.current = null;
        micFailed(error);
        return;
      }
      const now = latest.current;
      if (!now.ownsMediaOperation(operation.generation, operation.signal)) {
        input.cancel();
        if (!now.voiceModeRef.current) input.close();
      }
    },
    finish() {
      void input.finish();
    },
    cancelCapture() {
      captureRef.current = null;
      input.cancel();
      if (!latest.current.voiceModeRef.current) input.close();
    },
  };
  Object.assign(c, { voiceInput: api });
}
