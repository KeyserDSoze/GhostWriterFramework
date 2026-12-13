import { useEffect, useMemo } from "react";
import { useLocation } from "react-router-dom";
import { Bot, Ghost } from "lucide-react";
import { useTranslation } from "react-i18next";
import "@/i18n/copilotScopesLight";
import { parseAppRoute } from "@/assistant/context";
import { brainstormBookOf, useBrainstormModeSync } from "@/assistant/brainstormMode";
import { useAssistantStore } from "@/assistant/store";
import { BrainstormMark } from "@/components/assistant/brainstorm/BrainstormMark";
import { useUiStore } from "@/store/uiStore";
import { AutopilotLauncher } from "@/components/autopilot/AutopilotLauncher";
import { StudioChapterNavigator } from "@/components/outline/studio/StudioChapterNavigator";

export function AssistantLauncher() {
  const { t } = useTranslation();
  const hidden = useUiStore((state) => state.floatingHidden);
  const launch = useAssistantStore((state) => state.launch);
  // The pill is named by the scope of the page: «Copilot», or «Copilot · Brainstorm» where the scope is Brainstorm's.
  const { pathname } = useLocation();
  const brainstormPage = useMemo(() => brainstormBookOf(parseAppRoute(pathname)) !== null, [pathname]);
  // The author may have chosen the plain Copilot with the toggle of the panel: then the pill says so.
  const brainstorm = useAssistantStore((state) => brainstormPage && state.planningMode === "brainstorm");
  // The mode of the Copilot follows the page (Planning is Brainstorm's), whether the panel is open or not.
  useBrainstormModeSync();
  const pageLauncher = useAssistantStore((state) => state.pageLauncher);
  // The Copilot's items of the menu of a selection: their code loads once the page is idle, never with the shell.
  useEffect(() => {
    let dispose: (() => void) | undefined;
    let cancelled = false;
    const load = () => void import("@/assistant/selectionMenu").then((module) => {
      if (!cancelled) dispose = module.registerCopilotSelectionMenu();
    }, () => undefined);
    const idle = typeof window.requestIdleCallback === "function";
    const handle = idle ? window.requestIdleCallback(load, { timeout: 4000 }) : window.setTimeout(load, 500);
    return () => {
      cancelled = true;
      if (idle) window.cancelIdleCallback(handle);
      else window.clearTimeout(handle);
      dispose?.();
    };
  }, []);
  if (hidden) return null;
  return (
    <div data-tools-stack="assistant" className="flex flex-col items-end gap-2 group-data-[tools-open]/tools:max-lg:flex max-lg:hidden lg:fixed lg:bottom-[calc(1.5rem+var(--bottom-reserve,0px))] lg:right-6 lg:z-40 lg:flex-row lg:items-center">
      <AutopilotLauncher />
      {pageLauncher?.()}
      <StudioChapterNavigator />
      <div className={brainstorm ? "brainstorm-accent flex shrink-0 overflow-hidden rounded-full shadow-lg" : "flex shrink-0 overflow-hidden rounded-full shadow-lg"}>
        <button type="button" data-assistant-launch="" aria-keyshortcuts="Control+/ Meta+/" title={t("copilotScopes.shortcut")} className="flex items-center gap-2 bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition hover:bg-primary/90" onClick={() => launch("chat")}>
          {brainstorm ? <BrainstormMark className="h-4 w-4" /> : <Bot className="h-4 w-4" aria-hidden="true" />}<span>{brainstorm ? t("copilotScopes.mode.brainstorm") : t("assistant.floatingButton")}</span>
        </button>
        <span className="w-px self-stretch bg-primary-foreground/20" />
        <button type="button" className="flex items-center justify-center bg-primary px-3 py-2.5 text-primary-foreground transition hover:bg-primary/90" title={t("assistant.liveVoice")} onClick={() => launch("voice")}>
          <Ghost className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}
