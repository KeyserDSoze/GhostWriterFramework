import type { ReactNode } from "react";
import { Ghost, Maximize2, Minimize2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import "@/i18n/copilotScopes";
import "@/i18n/assistant";
import type { ScopeDefinition } from "@/assistant/scopes/types";
import { Button } from "@/components/ui/button";
import { ScopeInfo } from "@/components/assistant/scope/ScopeInfo";

/** The header buttons of the panel: 44px on a phone, 32px from `sm`. */
export const HEADER_BUTTON = "h-11 w-11 sm:h-8 sm:w-8";

interface ScopeHeaderProps {
  scope: ScopeDefinition;
  contextLabel: string;
  hasBook: boolean;
  /** Replaces the Copilot's own name and mark (Brainstorm's identity). */
  identity?: ReactNode;
  /** What comes before the window buttons, after the ⓘ: the voice button, or the way back from Brainstorm. */
  actions: ReactNode;
  fullScreen: boolean;
  onToggleFullScreen: () => void;
  onClose: () => void;
  onTry: (prompt: string) => void;
  onShowAll: () => void;
}

/** The panel's header: who is speaking (the Copilot, on which page), the ⓘ of what it can do here, the voice or back button, full screen and close. */
export function ScopeHeader({ scope, contextLabel, hasBook, identity, actions, fullScreen, onToggleFullScreen, onClose, onTry, onShowAll }: ScopeHeaderProps) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center justify-between gap-2 border-b px-3 py-2.5">
      {identity ?? (
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Ghost className="h-4 w-4" aria-hidden="true" /></div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold leading-tight">{t("assistant.title")}</p>
            <p className="truncate text-xs text-muted-foreground leading-tight">{contextLabel}</p>
          </div>
        </div>
      )}
      <div className="flex shrink-0 items-center gap-1">
        <ScopeInfo scope={scope} hasBook={hasBook} onTry={onTry} onShowAll={onShowAll} onNavigate={onClose} />
        {actions}
        <Button variant="ghost" size="icon" className={HEADER_BUTTON} title={fullScreen ? t("assistant.exitFullscreen") : t("assistant.fullscreen")} aria-label={fullScreen ? t("assistant.exitFullscreen") : t("assistant.fullscreen")} onClick={onToggleFullScreen}>{fullScreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}</Button>
        <Button variant="ghost" size="icon" className={HEADER_BUTTON} title={t("assistant.close")} aria-label={t("assistant.close")} onClick={onClose}><X className="h-4 w-4" /></Button>
      </div>
    </div>
  );
}
