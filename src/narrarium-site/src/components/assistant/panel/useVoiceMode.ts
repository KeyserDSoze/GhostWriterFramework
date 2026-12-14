import type { PanelCtx } from "./ctx";

export function useVoiceMode(c: PanelCtx) {
  const { beginMediaOperation, cancelMediaOperations, cancelSessionOperations, listening, localAudioDoneRef, localAudioHandledRef, mediaRecorderRef, ownsMediaOperation, readText, setLastVoiceTranscript, setOpen, setVoiceMode, setVoiceStatus, speechRecognitionRef, startSpeechToText, startWaitingTone, stopWaitingTone, voiceModeRef, voiceStatus } = c;


  async function handleVoiceTranscript(transcript: string, generation: number, signal: AbortSignal) {
    if (!ownsMediaOperation(generation, signal)) return;
    setLastVoiceTranscript(transcript);
    setVoiceStatus("thinking");
    startWaitingTone();
    const reply = await c.sendPrompt(transcript, { spokenMode: true, signal });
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
  Object.assign(c, { handleVoiceTranscript, toggleVoiceMode, startVoiceTurn, finishTurn, interruptLiveVoice, closeAssistant, openAssistantChat, openAssistantVoice });
}
