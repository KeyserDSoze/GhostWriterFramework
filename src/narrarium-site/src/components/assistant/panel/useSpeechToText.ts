import { BrowserSpeechFallbackRequired } from "@/assistant/mediaFallback";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { stopMediaStreamTracks } from "@/assistant/mediaOwnership";
import { sttMode } from "@/assistant/router";
import { RECORDING_MIME_TYPES, transcribeAudio } from "@/assistant/speech";
import { speechRecognitionResultDelta } from "./shared";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";

export function useSpeechToText(c: PanelCtx) {
  const { appendDraftText, audioChunksRef, audioContextRef, autoSend, beginMediaOperation, currentMediaOperation, listening, manualEndRef, mediaRecorderRef, mediaStreamRef, notHeardTimerRef, ownsMediaOperation, setLastVoiceTranscript, setListening, settings, silenceTimerRef, speechRecognitionRef, speechRecognitionSentRef, speechRecognitionTranscriptRef, t, toast, voice, voiceModeRef } = c;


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
        const mimeType = typeof MediaRecorder.isTypeSupported === "function" ? RECORDING_MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) : undefined;
        const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        let startedAt = 0;
        mediaStreamRef.current = stream;
        audioChunksRef.current = [];
        mediaRecorderRef.current = recorder;
        setListening(true);
        if (voiceModeRef.current) voice.session.setInput("listening");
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
          if (voiceModeRef.current) voice.session.setInput("transcribing");
          try {
            const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || mimeType || "audio/webm" });
            const durationMs = startedAt > 0 ? Date.now() - startedAt : undefined;
            const transcript = (await transcribeAudio(blob, settings, operation.signal, candidateIndex, localWorkspaceScope(), durationMs !== undefined ? { durationMs } : {})).trim();
            if (!ownsMediaOperation(operation.generation, operation.signal)) return;
            if (transcript) {
              if (voiceModeRef.current) void c.handleVoiceTranscript(transcript, operation.generation, operation.signal);
              else if (autoSend) void c.sendPrompt(transcript, { signal: operation.signal });
              else appendDraftText(transcript);
            } else if (voiceModeRef.current) {
              setLastVoiceTranscript(t("assistant.noSpeechHeard"));
              voice.session.setInput("idle");
            }
          } catch (err) {
            if (!ownsMediaOperation(operation.generation, operation.signal)) return;
            if (err instanceof BrowserSpeechFallbackRequired) {
              await startSpeechToText(true, err.nextCandidateIndex);
              return;
            }
            if (voiceModeRef.current) voice.session.setInput("idle");
            toast({ title: t("assistant.toastSttFailed"), description: String(err), variant: "destructive" });
          }
        };
        startedAt = Date.now();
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
  Object.assign(c, { stopSilenceMonitor, startSpeechToText });
}
