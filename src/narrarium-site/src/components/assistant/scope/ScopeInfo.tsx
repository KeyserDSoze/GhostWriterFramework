import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Info, X } from "lucide-react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import "@/i18n/copilotScopes";
import { ensureBuiltinCopilotToolsRegistered } from "@/assistant/tools/builtinTools";
import { copilotToolRegistry, isCopilotToolEnabled, isCopilotToolIdEnabled } from "@/assistant/tools/registry";
import type { ScopeAvailability } from "@/assistant/scopes/enabled";
import { scopeHelp, type Translate } from "@/assistant/scopes/describe";
import type { ScopeDefinition } from "@/assistant/scopes/types";
import { Button } from "@/components/ui/button";
import { FloatingLayerMarker } from "@/lib/floatingLayer";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/store/settingsStore";

/** What the Copilot is allowed to do now, from the Settings switches (an unknown tool is not hidden: the answer in the chat is the strict one). */
export function useScopeAvailability(hasBook: boolean): ScopeAvailability {
  const settings = useSettingsStore((state) => state.settings);
  return useMemo(() => {
    ensureBuiltinCopilotToolsRegistered();
    const editPage = copilotToolRegistry.get("edit-page");
    return {
      hasBook,
      pageEditsEnabled: editPage ? isCopilotToolEnabled(settings, editPage) : true,
      toolEnabled: (id: string) => (copilotToolRegistry.get(id) ? isCopilotToolIdEnabled(settings, id) : true),
    };
  }, [settings, hasBook]);
}

const OFF_KEYS = { "no-book": "copilotScopes.help.off.noBook", "tools-off": "copilotScopes.help.off.tools", "page-edits-off": "copilotScopes.help.off.pageEdits" } as const;
const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface ScopeInfoProps {
  scope: ScopeDefinition;
  hasBook: boolean;
  /** An example: fills the composer, never sends. */
  onTry: (prompt: string) => void;
  /** «Show all tools»: asks the Copilot for its whole list (answered with no model). */
  onShowAll: () => void;
  /** Called when the author follows the link to the Settings. */
  onNavigate?: () => void;
}

/**
 * The ⓘ button of the panel's header: it opens what the Copilot can do on this page (the scope's title, summary, capabilities with their kind in words, examples, what it reads). A
 * floating layer inside the panel: Escape closes it first and the focus goes back to the button; on a narrow screen it is a sheet at the bottom of the panel.
 */
export function ScopeInfo({ scope, hasBook, onTry, onShowAll, onNavigate }: ScopeInfoProps) {
  const { t } = useTranslation();
  const availability = useScopeAvailability(hasBook);
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const popoverId = useId();
  const titleId = useId();
  const help = useMemo(() => scopeHelp(scope, t as Translate, availability), [scope, t, availability]);

  useEffect(() => {
    if (open) headingRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (popoverRef.current?.contains(target) || buttonRef.current?.contains(target))) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]);

  // Escape closes the info first wherever the focus is (the panel's own Escape ignores a key pressed while a floating layer is open); the panel stays open.
  useEffect(() => {
    if (!open) return;
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [open]);

  // A scope that changes with the page closes what was open for the one before.
  useEffect(() => { setOpen(false); }, [scope.id]);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== "Tab") return;
    const items = [...(popoverRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === popoverRef.current || active === headingRef.current)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
  };

  return (
    <div className="relative" data-scope-info="">
      <Button
        ref={buttonRef}
        type="button"
        variant="ghost"
        size="icon"
        className="h-11 w-11 sm:h-8 sm:w-8"
        aria-label={t("copilotScopes.info.label", { page: help.title })}
        title={t("copilotScopes.info.label", { page: help.title })}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <Info className="h-4 w-4" aria-hidden="true" />
      </Button>
      {open && (
        <div
          ref={popoverRef}
          id={popoverId}
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          tabIndex={-1}
          data-scope-info-panel=""
          onKeyDown={onKeyDown}
          className={cn(
            "z-50 overflow-auto border border-layer bg-popover p-3 text-sm text-popover-foreground shadow-md outline-none focus-visible:ring-2 focus-visible:ring-ring",
            "max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:max-h-[75dvh] max-sm:rounded-t-xl",
            "sm:absolute sm:right-0 sm:top-full sm:mt-2 sm:max-h-[min(70dvh,34rem)] sm:w-[min(24rem,calc(100vw-2rem))] sm:rounded-xl",
          )}
        >
          <FloatingLayerMarker />
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 id={titleId} ref={headingRef} tabIndex={-1} className="text-sm font-semibold leading-tight outline-none">{help.title}</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">{help.modeName}</p>
            </div>
            <Button type="button" variant="ghost" size="icon" className="h-11 w-11 shrink-0 sm:h-8 sm:w-8" aria-label={t("copilotScopes.info.close")} onClick={close}><X className="h-4 w-4" aria-hidden="true" /></Button>
          </div>
          <p className="mt-2 text-sm leading-6">{help.summary}</p>
          <h3 className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("copilotScopes.info.capabilities")}</h3>
          <ul className="mt-1.5 space-y-2">
            {help.capabilities.map((capability) => (
              <li key={capability.id} data-capability={capability.id} data-capability-kind={capability.kind} data-capability-on={capability.on ? "true" : "false"} className="flex items-start gap-2 text-sm leading-6">
                <span className="mt-0.5 shrink-0 rounded-full border border-layer px-2 text-xs font-medium leading-5 text-foreground">{t(`copilotScopes.help.kind.${capability.kind}`)}</span>
                <span className="min-w-0">
                  <span className={cn(!capability.on && "text-muted-foreground line-through")}>{capability.text}</span>
                  {!capability.on && <span className="ml-1 text-xs text-muted-foreground">({t(OFF_KEYS[capability.reason ?? "tools-off"])})</span>}
                </span>
              </li>
            ))}
          </ul>
          {help.examples.length > 0 && (
            <>
              <h3 className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("copilotScopes.info.try")}</h3>
              <ul className="mt-1.5 flex flex-col gap-1.5">
                {help.examples.map((example) => (
                  <li key={example}>
                    <button
                      type="button"
                      data-scope-try=""
                      className="min-h-11 w-full rounded-md border border-layer bg-background px-3 py-2 text-left text-xs leading-5 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8 sm:py-1"
                      onClick={() => { onTry(example); close(); }}
                    >
                      «{example}»
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {help.context.length > 0 && (
            <p className="mt-3 text-xs leading-5 text-muted-foreground"><span className="font-medium text-foreground">{t("copilotScopes.info.reads")}: </span>{help.context.join(" · ")}</p>
          )}
          <p className="mt-3 text-xs leading-5 text-muted-foreground">{t("copilotScopes.info.elsewhere")}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-layer pt-2 text-xs">
            <Link to="/app/settings/tools" className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8" onClick={() => { setOpen(false); onNavigate?.(); }}>{t("copilotScopes.info.tools")}</Link>
            <button type="button" className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8" onClick={() => { onShowAll(); close(); }}>{t("copilotScopes.info.showAll")}</button>
          </div>
        </div>
      )}
    </div>
  );
}
