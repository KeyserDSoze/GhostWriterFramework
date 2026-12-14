import { sttMode } from "@/assistant/router";
import { speechRecognitionResultDelta } from "./shared";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";

export function useSpeechToText(c: PanelCtx) {
  const { appendDraftText, autoSend, beginMediaOperation, currentMediaOperation, listening, manualEndRef, notHeardTimerRef, ownsMediaOperation, setLastVoiceTranscript, setListening, settings, speechRecognitionRef, speechRecognitionSentRef, speechRecognitionTranscriptRef, t, toast, voice, voiceModeRef } = c;


  async function startSpeechToText(forceBrowser = false, candidateIndex = 0) {
    if (listening && c.voiceInput.phase === "recording") {
      c.voiceInput.finish();
      return;
    }

    const operation = voiceModeRef.current ? currentMediaOperation() : beginMediaOperation();

    const mode = sttMode(settings, candidateIndex);
    if (!forceBrowser && mode === "none") {
      toast({ title: t("assistant.toastSttUnavailable"), description: t("assistant.sttBrowserUnsupported"), variant: "destructive" });
      return;
    }
    if (!forceBrowser && mode === "ai") {
      // The recorder, the silence detector and the transcription are the voice input's (`useVoiceInput`): the take ends by the author's tap or by the silence, and its clip comes back through `deliver`.
      await c.voiceInput.listen(operation, candidateIndex);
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
    if (voiceModeRef.current) voice.session.setInput("listening");
    recognition.onresult = (event: any) => {
      if (!ownsMediaOperation(operation.generation, operation.signal)) return;
      const { all: transcript, delta: newTranscript, hasFinal } = speechRecognitionResultDelta(event.results, event.resultIndex ?? 0);
      if (transcript) speechRecognitionTranscriptRef.current = transcript;
      if (newTranscript) {
        // Manual mode: never auto-submit on a final result; wait for the Done button.
        if (voiceModeRef.current && hasFinal && !speechRecognitionSentRef.current && !manualEndRef.current) {
          speechRecognitionSentRef.current = true;
          try { recognition.stop(); } catch {}
          void c.handleVoiceTranscript(transcript, operation.generation, operation.signal);
        }
        else if (autoSend && !manualEndRef.current) void c.sendPrompt(transcript, { signal: operation.signal });
        else if (!voiceModeRef.current) appendDraftText(newTranscript);
      }
    };
    recognition.onerror = () => {
      if (!ownsMediaOperation(operation.generation, operation.signal)) return;
      recognitionFailed = true;
      speechRecognitionRef.current = null;
      speechRecognitionTranscriptRef.current = "";
      setListening(false);
      if (voiceModeRef.current) voice.session.setInput("idle");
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
        void c.handleVoiceTranscript(transcript, operation.generation, operation.signal);
        return;
      }
      // The transcript was sent when the final result came (it asked the recognition to stop): this end is that stop, not a silence.
      if (speechRecognitionSentRef.current && transcript) return;
      if (voiceModeRef.current) {
        setLastVoiceTranscript(t("assistant.noSpeechHeard"));
        voice.session.setInput("not-heard");
        notHeardTimerRef.current = window.setTimeout(() => {
          notHeardTimerRef.current = null;
          if (ownsMediaOperation(operation.generation, operation.signal) && voiceModeRef.current) voice.session.setInput("idle");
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
  Object.assign(c, { startSpeechToText });
}
