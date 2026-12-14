import { Link } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { voiceProvidersOf } from "@/assistant/voice/inputMode";
import type { AppSettings } from "@/types/settings";
import "@/i18n/voice";

/** Where the author's voice goes with the routes as they are now, named: what a recording and the sentences to be spoken are sent to, and what the browser may do. Shown once, and in the settings. */
export function VoicePrivacyNote({ settings, onAccept, onNavigate, className = "" }: { settings: AppSettings; onAccept?: () => void; onNavigate?: () => void; className?: string }) {
  const { t } = useTranslation();
  const providers = voiceProvidersOf(settings);
  const lines: string[] = [];
  if (providers.stt && providers.tts) lines.push(t("voice.privacy.body", { sttProvider: providers.stt, ttsProvider: providers.tts }));
  else if (providers.stt) lines.push(t("voice.privacy.bodyStt", { sttProvider: providers.stt }));
  else if (providers.tts) lines.push(t("voice.privacy.bodyTts", { ttsProvider: providers.tts }));
  else lines.push(t("voice.privacy.localOnly"));
  if (!providers.stt) lines.push(t("voice.privacy.browser"));
  return (
    <section data-testid="voice-privacy" aria-labelledby="voice-privacy-title" className={`rounded-xl border border-layer bg-card p-3 text-left text-xs text-muted-foreground ${className}`}>
      <h3 id="voice-privacy-title" className="mb-1 flex items-center gap-2 text-sm font-semibold text-foreground"><ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />{t("voice.privacy.title")}</h3>
      {lines.map((line) => <p key={line} className="mb-1">{line}</p>)}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {onAccept && <Button type="button" size="sm" className="min-h-11" onClick={onAccept}>{t("voice.privacy.accept")}</Button>}
        <Link to="/app/settings/ai-router" onClick={onNavigate} className="inline-flex min-h-11 items-center px-2 text-primary underline underline-offset-2">{t("voice.privacy.learnMore")}</Link>
      </div>
    </section>
  );
}
