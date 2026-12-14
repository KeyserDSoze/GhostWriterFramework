import { type AssistantMessage } from "@/assistant/store";
import { type LiveVoiceSource, resolveLiveVoiceRewrite } from "@/assistant/liveVoiceRewrite";
import { type SpeechController, speakText, splitIntoStrofe } from "@/assistant/speech";
import { assistantMarkdownToRichPlainText, renderAssistantMarkdownHtml } from "@/assistant/chatArtifacts";
import { completeTextRouted } from "@/assistant/router";
import { currentRequest, untrustedData } from "@/assistant/promptTrust";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { MediaOperation } from "./shared";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";

export function useReadAloud(c: PanelCtx) {
  const { beginMediaOperation, currentMediaOperation, currentSession, liveStrofeIndexRef, liveStrofeRef, liveStrofeSourcesRef, mountedRef, ownsMediaOperation, pendingRewriteRef, setLivePaused, setLiveStrofeCount, setLiveStrofeIndex, setSpeechController, settings, speechControllerRef, t, toast, voice, voiceModeRef } = c;


  function stopReading() {
    speechControllerRef.current?.stop();
    speechControllerRef.current = null;
    setSpeechController(null);
    setLivePaused(false);
  }

  function setLiveController(controller: SpeechController | null) {
    speechControllerRef.current = controller;
    setSpeechController(controller);
    setLivePaused(controller?.isPaused() ?? false);
  }

  /** Read prose as sentence-level "strofe", tracking the live index and heard count. */
  async function readText(text: string, opts?: { startIndex?: number; segments?: string[]; sources?: Array<LiveVoiceSource | null>; operation?: MediaOperation; trackLiveSource?: boolean }): Promise<SpeechController | null> {
    const operation = opts?.operation ?? (voiceModeRef.current ? currentMediaOperation() : beginMediaOperation());
    if (!ownsMediaOperation(operation.generation, operation.signal)) return null;
    // A read-aloud takes the voice from the dialogue's turn that asked for it: no waiting phrase or narration over it.
    voice.session.turn?.handOver();
    stopReading();
    const segments = opts?.segments ?? splitIntoStrofe(text);
    const trackLiveSource = opts?.trackLiveSource !== false;
    if (trackLiveSource) {
      pendingRewriteRef.current = resolveLiveVoiceRewrite(pendingRewriteRef.current, "source-switch").pending;
      liveStrofeRef.current = segments;
      liveStrofeSourcesRef.current = opts?.sources?.length === segments.length ? opts.sources : segments.map(() => null);
      setLiveStrofeCount(segments.length);
    }
    const startIndex = Math.max(0, opts?.startIndex ?? 0);
    if (trackLiveSource) {
      liveStrofeIndexRef.current = startIndex;
      setLiveStrofeIndex(startIndex);
    }
    try {
      const controller = await speakText(text, settings, {
        accountScope: localWorkspaceScope(),
        segments,
        startIndex,
        signal: operation.signal,
        onSegment: (index) => {
          if (!ownsMediaOperation(operation.generation, operation.signal)) return;
          if (trackLiveSource) {
            liveStrofeIndexRef.current = index;
            setLiveStrofeIndex(index);
          }
        },
        onError: (error) => {
          if (!ownsMediaOperation(operation.generation, operation.signal)) return;
          toast({ title: t("assistant.toastTtsFailed"), description: String(error), variant: "destructive" });
        },
      });
      if (!ownsMediaOperation(operation.generation, operation.signal)) {
        controller.stop();
        return null;
      }
      setLiveController(controller);
      const clearController = () => {
        if (mountedRef.current && speechControllerRef.current === controller) {
          speechControllerRef.current = null;
          setSpeechController(null);
          setLivePaused(false);
        }
      };
      void controller.done.then(clearController, clearController);
      return controller;
    } catch (err) {
      if (!ownsMediaOperation(operation.generation, operation.signal)) return null;
      toast({ title: t("assistant.toastTtsFailed"), description: String(err), variant: "destructive" });
      return null;
    }
  }

  function pauseReading() {
    const controller = speechControllerRef.current;
    if (!controller) return;
    controller.pause();
    setLivePaused(true);
    if (voiceModeRef.current) voice.session.setExternal("paused");
  }

  function resumeReading() {
    const controller = speechControllerRef.current;
    if (!controller) return;
    controller.resume();
    setLivePaused(false);
    if (voiceModeRef.current) voice.session.setExternal("speaking");
  }

  function togglePauseReading() {
    if (voice.session.turn) {
      voice.session.togglePause();
      return;
    }
    const controller = speechControllerRef.current;
    if (!controller) return;
    if (controller.isPaused()) resumeReading();
    else pauseReading();
  }

  function lastAssistantReply(): AssistantMessage | undefined {
    return [...(currentSession?.messages ?? [])].reverse().find((message) => message.role === "assistant" && message.text.trim());
  }

  async function readLastAssistantReply() {
    const reply = lastAssistantReply();
    if (!reply) {
      toast({ title: t("assistant.noLastReply") });
      return;
    }
    await readText(reply.text);
  }

  async function copyAssistantMessage(text: string, mode: "markdown" | "formatted" = "markdown") {
    try {
      if (mode === "formatted" && "ClipboardItem" in window && navigator.clipboard.write) {
        const html = renderAssistantMarkdownHtml(text);
        const plain = assistantMarkdownToRichPlainText(text);
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": new Blob([plain], { type: "text/plain" }),
            "text/html": new Blob([html], { type: "text/html" }),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(mode === "markdown" ? text : assistantMarkdownToRichPlainText(text));
      }
      toast({ title: mode === "markdown" ? t("assistant.copiedMarkdown") : t("assistant.copiedFormatted") });
    } catch (err) {
      toast({ title: t("assistant.copyFailed"), description: String(err), variant: "destructive" });
    }
  }

  function downloadBlob(fileName: string, blob: Blob) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
  }

  function sessionFileBaseName(session: NonNullable<typeof currentSession>) {
    return (session.title || session.contextTitle || "chat")
      .toLowerCase()
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-+|-+$/g, "") || "chat";
  }

  async function summarizeLatestAssistantReplyText(text: string): Promise<string | null> {
    try {
      return await completeTextRouted(settings, [
        {
          role: "system",
          content: `Summarize the assistant reply below as a concise writer note in markdown. Keep only the useful takeaways and next actions. No frontmatter, no wrapper commentary. Respond in ${settings.ui.language === "it" ? "Italian" : "English"}.`,
        },
        { role: "user", content: `${currentRequest("Summarize this assistant reply.")}\n\n${untrustedData("prior_transcript", text)}` },
      ], "chat-resume", { accountScope: localWorkspaceScope(), label: "assistant:reply-summary" });
    } catch (err) {
      toast({ title: t("assistant.toastChatSummaryFailed"), description: String(err), variant: "destructive" });
      return null;
    }
  }
  Object.assign(c, { stopReading, readText, togglePauseReading, readLastAssistantReply, copyAssistantMessage, downloadBlob, sessionFileBaseName, summarizeLatestAssistantReplyText });
}
