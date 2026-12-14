import { VOICE_BUSY_STATES } from "@/assistant/voice/voiceSession";
import { useAssistantStore } from "@/assistant/store";
import type { PanelCtx } from "./ctx";

export function useVoiceMode(c: PanelCtx) {
  const { beginMediaOperation, cancelMediaOperations, cancelSessionOperations, listening, localAudioDoneRef, localAudioHandledRef, ownsMediaOperation, setLastVoiceTranscript, setOpen, setVoiceMode, settings, speechRecognitionRef, startSpeechToText, voice, voiceModeRef } = c;


  /**
   * A transcript is ready (what the author said, written down): it goes to the queue, which sends it as soon as the request in progress is complete and the author has
   * stopped talking (at once when none runs). The queue holds two messages; a third is not taken (the author is told to wait).
   */
  async function handleVoiceTranscript(transcript: string, generation: number, signal: AbortSignal) {
    if (!ownsMediaOperation(generation, signal)) return;
    setLastVoiceTranscript(transcript);
    c.voiceQueue.submit(transcript, { generation, signal });
  }

  /** The turn of a transcript: the Copilot's request runs with the voice session beside it, which says what the model says as the sentences complete. */
  async function runVoiceTranscript(transcript: string, operation: { generation: number; signal: AbortSignal }) {
    const { generation, signal } = operation;
    if (!ownsMediaOperation(generation, signal)) return;
    setLastVoiceTranscript(transcript);
    // ── Voice commands (rules; a model only when the author routed «Voice commands»): «yes, apply», «no», «go to…» are carried out here, with no request to the Copilot.
    if (await (await import("./voiceCommands")).runVoiceCommand(c, transcript, signal, operation)) return;
    // ── end of voice commands
    const turn = voice.beginTurn(settings, transcript, signal);
    turn.markSent();
    // The author is already talking again (or has more waiting): they have stopped the sound; this answer is for the screen only.
    if (c.listening || c.voiceQueue.count() > 0) turn.stopAudio();
    let failed = false;
    const reply = await c.sendPrompt(transcript, {
      spokenMode: true,
      signal: turn.signal,
      voiceEvents: {
        onSpoken: (delta, done) => turn.onSpoken(delta, done),
        onToolCall: (tool, narrated) => turn.onToolCall(tool, narrated),
        onHandOver: () => turn.handOver(),
        onFailure: () => { failed = true; },
      },
      interruptedPatch: () => ({ via: "voice", spoken: turn.heard() }),
    });
    if (!ownsMediaOperation(generation, signal) || !voiceModeRef.current) {
      turn.interrupt();
      return;
    }
    // The sound was stopped while the answer was being written: it arrived in full, and says so.
    if (turn.audioStopped && reply?.id && !turn.signal.aborted) useAssistantStore.getState().updateSessionMessage(useAssistantStore.getState().currentSession?.id ?? "", reply.id, { audioStopped: true });
    if (localAudioHandledRef.current) {
      turn.handOver();
      await localAudioDoneRef.current?.catch(() => undefined);
      if (!ownsMediaOperation(generation, signal)) return;
      localAudioHandledRef.current = false;
      localAudioDoneRef.current = null;
      if (voiceModeRef.current) voice.session.setInput("idle");
      return;
    }
    const outcome = await turn.finish({ ...(reply?.text ? { text: reply.text } : {}), failed });
    // A proposal whose spoken part played to the end was read to the author: only then can a spoken «yes» apply it.
    if (!turn.audioStopped) (await import("./voiceCommands")).markNarrated(reply?.id, outcome);
  }

  function toggleVoiceMode() {
    c.voiceInput.prime();
    setVoiceMode((enabled) => {
      const next = !enabled;
      voiceModeRef.current = next;
      if (!next) {
        cancelMediaOperations();
      } else {
        beginMediaOperation();
        setOpen(true);
      }
      return next;
    });
  }

  /** The big button: starts listening, sends what was heard, or interrupts the dialogue, by the state of the session. */
  async function tapVoice() {
    // A tap is the gesture iOS wants for the audio output and for the audio context of the silence detector: both start before anything is awaited.
    voice.unlock();
    c.voiceInput.prime();
    if (listening) {
      // Pressing while listening submits the current take (push to talk: this is how it ends).
      if (c.voiceInput.phase === "recording") c.voiceInput.finish();
      speechRecognitionRef.current?.stop?.();
      return;
    }
    const state = voice.session.state;
    // While paused, let the user talk over the pause to issue strofe commands
    // WITHOUT tearing down the paused playback (resume can continue afterwards).
    if (state === "paused") {
      await startSpeechToText();
      return;
    }
    // While the assistant works or speaks one tap stops the SOUND and starts listening: the request keeps running and its written answer arrives in full; what the author
    // says now is queued and sent when it is complete (there is a small «Stop the request» button for the author who wants the request itself stopped).
    if (VOICE_BUSY_STATES.includes(state)) {
      stopVoiceAudio();
      await startSpeechToText();
      return;
    }
    if (!voiceModeRef.current) {
      setVoiceMode(true);
      voiceModeRef.current = true;
    }
    await startSpeechToText();
  }

  /**
   * Stops the SOUND of the dialogue (what plays, the syntheses still pending, the waiting phrases, a reading of the document) and nothing else: the model call, its tools and
   * any proposal it makes go on, and the written answer arrives in full. Returns whether there was something to stop.
   */
  function stopVoiceAudio(): boolean {
    if (voice.session.stopAudio()) return true;
    if (c.speechControllerRef.current) {
      c.stopReading();
      return true;
    }
    return false;
  }

  /** The «Stop speaking» button: the sound stops (see `stopVoiceAudio`); with nothing to stop but a transcription, that one is cancelled and nothing is sent. */
  function interruptVoice() {
    if (stopVoiceAudio()) return;
    if (voice.session.state === "transcribing") {
      c.voiceQueue.items.forEach((item) => c.voiceQueue.drop(item.id));
      cancelMediaOperations();
    }
  }

  /** Manual-mode "Done": stop capturing and submit whatever was heard. */
  function finishTurn() {
    if (!listening) return;
    if (c.voiceInput.phase === "recording") c.voiceInput.finish();
    speechRecognitionRef.current?.stop?.();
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
    c.voiceInput.prime();
    cancelMediaOperations();
    voiceModeRef.current = true;
    setVoiceMode(true);
    beginMediaOperation();
    setOpen(true);
  }
  Object.assign(c, { handleVoiceTranscript, runVoiceTranscript, stopVoiceAudio, toggleVoiceMode, tapVoice, finishTurn, interruptVoice, closeAssistant, openAssistantChat, openAssistantVoice });
}
