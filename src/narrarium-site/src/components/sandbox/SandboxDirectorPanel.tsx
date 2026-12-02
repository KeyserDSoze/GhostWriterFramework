import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Clapperboard, Loader2, RotateCcw } from "lucide-react";
import "@/i18n/sandbox";
import { Button } from "@/components/ui/button";
import type { DirectorAsk } from "@/compare/directorChoice";
import { askDirectorBetween } from "@/sandbox/director";
import { useSettingsStore } from "@/store/settingsStore";
import type { BookEntry } from "@/types/settings";

/** Where the Director's choice between two versions stands: being asked, or what it answered. */
export type SandboxDirectorState = { status: "asking" } | DirectorAsk;

/**
 * Asking the Director between two versions, for one place of the interface: one call each time the author asks, its answer kept until it is closed,
 * the same question asked again on «Ask again». An answer that arrives after the place is gone is dropped.
 */
export function useSandboxDirector(input: { book: BookEntry; branch: string; language: string }): {
  state: SandboxDirectorState | null;
  ask: (current: string, draft: string, seed: string) => void;
  retry: () => void;
  close: () => void;
} {
  const settings = useSettingsStore((store) => store.settings);
  const [state, setState] = useState<SandboxDirectorState | null>(null);
  const last = useRef<{ current: string; draft: string; seed: string } | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const { book, branch, language } = input;
  const ask = useCallback((current: string, draft: string, seed: string) => {
    last.current = { current, draft, seed };
    setState({ status: "asking" });
    void askDirectorBetween({ book, branch, settings, current, draft, language, seed })
      .catch((error: unknown): DirectorAsk => ({ status: "failed", message: error instanceof Error ? error.message : String(error), timeout: false }))
      .then((answer) => {
        if (alive.current) setState(answer);
      });
  }, [book, branch, settings, language]);
  const retry = useCallback(() => {
    if (last.current) ask(last.current.current, last.current.draft, last.current.seed);
  }, [ask]);
  const close = useCallback(() => setState(null), []);
  return { state, ask, retry, close };
}

export interface SandboxDirectorPanelProps {
  state: SandboxDirectorState;
  /** How the two versions are called here: the first one shown (`current`) and the other (`draft`). */
  labels: { current: string; draft: string };
  onRetry: () => void;
  onClose: () => void;
}

function Items({ label, items }: { label: string; items: readonly string[] }) {
  if (!items.length) return null;
  return (
    <div className="min-w-0">
      <p className="text-xs font-semibold text-muted-foreground">{label}</p>
      <ul className="list-disc space-y-0.5 pl-5 text-sm">
        {items.map((item, index) => <li key={`${index}-${item}`} className="break-words">{item}</li>)}
      </ul>
    </div>
  );
}

/**
 * The Director's recommendation between two versions of a file of the alternatives (one real call): which one it prefers and why, the strengths and
 * weaknesses of each, the risks and the passages it quotes. Nothing is applied: the author decides what to do with it. A reply that cannot be used, or
 * a call that failed, says so and offers to ask again.
 */
export function SandboxDirectorPanel({ state, labels, onRetry, onClose }: SandboxDirectorPanelProps) {
  const { t } = useTranslation();
  const id = useId();
  const focusRef = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    if (state.status !== "asking") focusRef.current?.focus();
  }, [state.status]);

  if (state.status === "asking") {
    return (
      <div data-sandbox-director="asking" role="status" className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
        <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
        <span>{t("sandbox.director.asking")}</span>
      </div>
    );
  }
  if (state.status === "unusable" || state.status === "failed") {
    const text = state.status === "unusable" ? t("sandbox.director.unusable") : state.timeout ? t("sandbox.director.timeout") : t("sandbox.director.failed");
    return (
      <div data-sandbox-director={state.status} className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
        <p ref={focusRef} tabIndex={-1} role="alert" className="flex items-start gap-2 rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
          <span>{text}</span>
        </p>
        {state.message && <p className="break-words text-xs text-muted-foreground">{state.message}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal text-left" onClick={onRetry}><RotateCcw aria-hidden="true" />{t("sandbox.director.retry")}</Button>
          <Button type="button" size="sm" variant="ghost" className="h-auto min-h-9 whitespace-normal text-left" onClick={onClose}>{t("sandbox.director.close")}</Button>
        </div>
      </div>
    );
  }
  const choice = state.choice;
  const preferred = choice.choice === "needs_author" ? t("sandbox.director.needsAuthor") : t("sandbox.director.prefers", { version: labels[choice.choice] });
  return (
    <div data-sandbox-director="ready" role="group" aria-labelledby={`${id}-title`} className="min-w-0 space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-3">
      <p id={`${id}-title`} className="flex items-center gap-2 text-sm font-semibold"><Clapperboard className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />{t("sandbox.director.title")}</p>
      <p ref={focusRef} tabIndex={-1} data-director-choice={choice.choice} className="break-words rounded text-base font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{preferred}</p>
      <div className="min-w-0">
        <p className="text-xs font-semibold text-muted-foreground">{t("sandbox.director.rationale")}</p>
        <p className="whitespace-pre-wrap break-words text-sm">{choice.rationale}</p>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        {(["current", "draft"] as const).map((side) => (
          <div key={side} className="min-w-0 space-y-2 rounded-md border border-layer bg-background/70 p-2">
            <p className="break-words text-xs font-semibold">{labels[side]}</p>
            <Items label={t("sandbox.director.strengths")} items={choice.strengths[side]} />
            <Items label={t("sandbox.director.weaknesses")} items={choice.weaknesses[side]} />
            {!choice.strengths[side].length && !choice.weaknesses[side].length && <p className="text-xs italic text-muted-foreground">{t("sandbox.director.nothingSaid")}</p>}
          </div>
        ))}
      </div>
      <Items label={t("sandbox.director.risks")} items={choice.risks} />
      {choice.evidence.length > 0 && (
        <div className="min-w-0">
          <p className="text-xs font-semibold text-muted-foreground">{t("sandbox.director.evidence")}</p>
          <ul className="space-y-1.5">
            {choice.evidence.map((entry, index) => (
              <li key={`${index}-${entry.quote}`} className="min-w-0">
                <blockquote className="break-words border-l-2 border-primary/40 pl-2 text-sm italic">«{entry.quote}»</blockquote>
                <p className="text-xs text-muted-foreground">{t("sandbox.director.from", { version: labels[entry.version] })}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
      {choice.choice !== "needs_author" && !choice.applicable && <p className="text-sm font-medium">{t("sandbox.director.notApplicable")}</p>}
      <p className="text-xs text-muted-foreground">{t("sandbox.director.blind")}</p>
      <p data-sandbox-director-note="" className="text-sm font-medium">{t("sandbox.director.nothingApplied")}</p>
      <Button type="button" size="sm" variant="ghost" className="h-auto min-h-9 whitespace-normal text-left" onClick={onClose}>{t("sandbox.director.close")}</Button>
    </div>
  );
}

export default SandboxDirectorPanel;
