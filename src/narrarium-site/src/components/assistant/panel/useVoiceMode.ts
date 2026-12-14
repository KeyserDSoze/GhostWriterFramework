import { VOICE_BUSY_STATES } from "@/assistant/voice/voiceSession";
import type { PanelCtx } from "./ctx";

export function useVoiceMode(c: PanelCtx) {
  const { beginMediaOperation, cancelMediaOperations, cancelSessionOperations, listening, localAudioDoneRef, localAudioHandledRef, ownsMediaOperation, setLastVoiceTranscript, setOpen, setVoiceMode, settings, speechRecognitionRef, startSpeechToText, voice, voiceModeRef } = c;


  /** A transcript was sent: the Copilot's turn runs with the voice session beside it, which says what the model says as the sentences complete. */
  async function handleVoiceTranscript(transcript: string, generation: number, signal: AbortSignal) {
    if (!ownsMediaOperation(generation, signal)) return;
    setLastVoiceTranscript(transcript);
    const turn = voice.beginTurn(settings, transcript, signal);
    turn.markSent();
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
    if (localAudioHandledRef.current) {
      turn.handOver();
      await localAudioDoneRef.current?.catch(() => undefined);
      if (!ownsMediaOperation(generation, signal)) return;
      localAudioHandledRef.current = false;
      localAudioDoneRef.current = null;
      if (voiceModeRef.current) voice.session.setInput("idle");
      return;
    }
    await turn.finish({ ...(reply?.text ? { text: reply.text } : {}), failed });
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
    // While the assistant works or speaks one tap stops it and starts listening (there is a Stop-only button for the author who wants silence).
    if (VOICE_BUSY_STATES.includes(state)) {
      interruptVoice();
      await startSpeechToText();
      return;
    }
    if (!voiceModeRef.current) {
      setVoiceMode(true);
      voiceModeRef.current = true;
    }
    await startSpeechToText();
  }

  /** Stops the dialogue: the sound, the requests of the turn and the model call; the written text that arrived stays, marked interrupted. Without a turn (a read-aloud, a transcription) everything of the voice is cancelled. */
  function interruptVoice() {
    if (!voice.session.interrupt()) cancelMediaOperations();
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
  Object.assign(c, { handleVoiceTranscript, toggleVoiceMode, tapVoice, finishTurn, interruptVoice, closeAssistant, openAssistantChat, openAssistantVoice });
}
