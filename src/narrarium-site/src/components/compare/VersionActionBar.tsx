import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Check, Clapperboard, GitMerge, Loader2, Repeat, Undo2, Users, Wand2, type LucideIcon } from "lucide-react";
import type { VersionLevel, VersionRef } from "narrarium-engine";
import "@/i18n/versionActions";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/**
 * The action bar of the universal comparison (mandate 2 §8), the same in the three environments and in Brainstorming: «Keep current» and «Use the
 * proposal» (no AI: the host writes them), «Let the Director choose», «Ask the readers», «Regenerate with a prompt» and «Merge with a prompt» (the two
 * last open their form here). It is a toolbar: one Tab stop, the arrow keys (and Home, End) move between its buttons — the host's own controls passed as
 * `children` (differences, history…) join it —; on a phone its buttons are stacked, full width. What an action does is the host's: the bar says which
 * actions are on, why one is off, and which one is being carried out.
 */

export const VERSION_ACTION_IDS = ["keep", "use", "director", "readers", "regenerate", "merge", "redo"] as const;
export type VersionActionId = (typeof VERSION_ACTION_IDS)[number];

/** Whether an action is offered, and why it is off. */
export interface VersionActionState {
  /** Not offered here at all. */
  hidden?: boolean;
  /** Why it is off, in words (shown under the bar, and as the button's description); `true`: off, the host says why itself; absent, `false` or `null`: on. */
  disabled?: string | boolean | null;
}

/** A version the merge may take as A (the proposal of the bar is B). */
export interface VersionMergeOption {
  ref: VersionRef;
  label: string;
}

/** What «Merge with a prompt» asks the host to do. */
export interface VersionMergeAsk {
  /** What to keep of A and of B (the author's words); with `creative`, a wish, possibly empty. */
  prompt: string;
  mode: "instructed" | "creative";
  /** A: the version chosen among `mergeWith` (default: the current version). */
  a: VersionRef;
  /** Ask the Brainstormer for ideas too (offered with `brainstormer`). */
  brainstormer: boolean;
}

export interface VersionActionBarProps {
  /** What the bar acts on, for its accessible name («Chapter 3 · The vault»). */
  label: string;
  /** The level of the versions (the words of the forms). */
  level: VersionLevel;
  /** Each action's availability; an action not listed is on. */
  actions?: Partial<Record<VersionActionId, VersionActionState>>;
  /** The action being carried out: its button says so, and every action waits. */
  busy?: VersionActionId | null;
  /** Something else is being written: every action waits. */
  disabled?: boolean;
  onKeep: () => void;
  onUse: () => void;
  onDirector: () => void;
  onReaders: () => void;
  onRegenerate: (prompt: string) => void;
  onMerge: (ask: VersionMergeAsk) => void;
  /** «Redo the loop»: offered only by the hosts that can (the Synopsis); the button is not there without it. */
  onRedo?: () => void;
  /** The versions A can be (default: only the current version); the first is the default. */
  mergeWith?: readonly VersionMergeOption[];
  /** Offer the Brainstormer's ideas in the merge form (the Design and Brainstorming). */
  brainstormer?: boolean;
  /** The host's own controls, in the same toolbar (they join its keyboard navigation). */
  children?: ReactNode;
  /** The data attribute of each action button (default `data-version-action`): a host keeps its own (`data-draft-action`). */
  actionAttribute?: string;
  /** The host's own words for some actions («Use the draft», «Use the whole chapter»); the others are the bar's. */
  labels?: Partial<Record<VersionActionId, string>>;
  /** How the merge form opens: the author says what to keep (default), or the system chooses creatively and the prompt is only a wish. */
  mergeMode?: "instructed" | "creative";
}

const ICONS: Record<VersionActionId, LucideIcon> = { keep: Undo2, use: Check, director: Clapperboard, readers: Users, regenerate: Wand2, merge: GitMerge, redo: Repeat };
const CURRENT: VersionRef = { kind: "current" };

/** Moves the focus among the buttons of a toolbar (arrows, Home, End): the WAI-ARIA toolbar pattern. */
function moveFocus(event: KeyboardEvent<HTMLDivElement>): void {
  if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("button:not([disabled]), a[href]")];
  if (!items.length) return;
  const index = items.indexOf(document.activeElement as HTMLElement);
  const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : event.key === "ArrowRight" || event.key === "ArrowDown" ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
  event.preventDefault();
  items[next]?.focus();
}

export function VersionActionBar(props: VersionActionBarProps) {
  const { label, actions = {}, busy = null, disabled = false, mergeWith, brainstormer = false, children, actionAttribute = "data-version-action", labels = {}, mergeMode = "instructed" } = props;
  const { t } = useTranslation();
  const id = useId();
  const [open, setOpen] = useState<"regenerate" | "merge" | null>(null);
  const [regeneratePrompt, setRegeneratePrompt] = useState("");
  const [mergePrompt, setMergePrompt] = useState("");
  const [mode, setMode] = useState<"instructed" | "creative">(mergeMode);
  const [withIndex, setWithIndex] = useState(0);
  const [ideas, setIdeas] = useState(false);
  const [tried, setTried] = useState(false);
  const triggers = useRef<Partial<Record<VersionActionId, HTMLButtonElement | null>>>({});
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const options = mergeWith?.length ? mergeWith : [{ ref: CURRENT, label: t("versionActions.merge.current") }];

  useEffect(() => {
    if (open) fieldRef.current?.focus();
  }, [open]);

  const waiting = disabled || busy !== null;
  const stateOf = (action: VersionActionId): VersionActionState => actions[action] ?? {};
  const close = () => {
    const was = open;
    setOpen(null);
    setTried(false);
    if (was) requestAnimationFrame(() => triggers.current[was]?.focus());
  };
  const run = (action: VersionActionId) => {
    switch (action) {
      case "keep":
        props.onKeep();
        break;
      case "use":
        props.onUse();
        break;
      case "director":
        props.onDirector();
        break;
      case "readers":
        props.onReaders();
        break;
      case "redo":
        props.onRedo?.();
        break;
      default:
        setTried(false);
        setOpen((current) => (current === action ? null : action));
    }
  };

  const submitRegenerate = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!regeneratePrompt.trim() || waiting) return;
    props.onRegenerate(regeneratePrompt.trim());
    setRegeneratePrompt("");
    setTried(false);
    setOpen(null);
  };
  const submitMerge = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if ((mode === "instructed" && !mergePrompt.trim()) || waiting) return;
    props.onMerge({ prompt: mergePrompt.trim(), mode, a: options[Math.min(withIndex, options.length - 1)].ref, brainstormer: brainstormer && ideas });
    // Each merge starts afresh: the next form asks again.
    setMergePrompt("");
    setMode(mergeMode);
    setWithIndex(0);
    setIdeas(false);
    setTried(false);
    setOpen(null);
  };
  const escape = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    close();
  };

  const visible = VERSION_ACTION_IDS.filter((action) => !stateOf(action).hidden && (action !== "redo" || props.onRedo));
  const reasonOf = (action: VersionActionId): string | null => {
    const value = stateOf(action).disabled;
    return typeof value === "string" && value.trim() ? value : null;
  };
  const reasons = [...new Set(visible.map(reasonOf).filter((reason): reason is string => Boolean(reason)))];
  const reasonId = (action: VersionActionId) => (reasonOf(action) ? `${id}-reason-${reasons.indexOf(reasonOf(action)!)}` : undefined);

  return (
    <div data-version-actions="" className="min-w-0 space-y-2">
      <div role="toolbar" aria-label={t("versionActions.toolbar", { what: label })} aria-orientation="horizontal" onKeyDown={moveFocus} className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {visible.map((action) => {
          const Icon = ICONS[action];
          const state = stateOf(action);
          const opens = action === "regenerate" || action === "merge";
          return (
            <Button
              key={action}
              ref={(element) => { triggers.current[action] = element; }}
              type="button"
              size="sm"
              variant={action === "use" ? "default" : "outline"}
              {...{ [actionAttribute]: action }}
              className="h-auto min-h-11 w-full justify-start whitespace-normal text-left sm:min-h-9 sm:w-auto [@media(pointer:coarse)]:min-h-11"
              disabled={waiting || Boolean(state.disabled)}
              aria-describedby={reasonId(action)}
              {...(opens ? { "aria-expanded": open === action, "aria-controls": `${id}-${action}` } : {})}
              onClick={() => run(action)}
            >
              {busy === action ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Icon aria-hidden="true" />}
              {labels[action] ?? t(`versionActions.actions.${action}`)}
            </Button>
          );
        })}
        {children}
      </div>
      {reasons.map((reason, index) => (
        <p key={reason} id={`${id}-reason-${index}`} data-version-reason="" className="break-words text-xs text-muted-foreground">{reason}</p>
      ))}
      {busy !== null && <p role="status" data-version-working="" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />{t("versionActions.working")}</p>}

      {open === "regenerate" && (
        <form id={`${id}-regenerate`} data-version-form="regenerate" aria-labelledby={`${id}-regenerate-title`} onSubmit={submitRegenerate} onKeyDown={escape} className="min-w-0 space-y-2 rounded-lg border border-layer bg-card p-3 shadow-sm">
          <p id={`${id}-regenerate-title`} className="text-sm font-semibold">{t("versionActions.regenerate.title")}</p>
          <p className="text-xs text-muted-foreground">{t("versionActions.regenerate.intro")}</p>
          <Label htmlFor={`${id}-regenerate-prompt`}>{t("versionActions.regenerate.label")}</Label>
          <Textarea id={`${id}-regenerate-prompt`} ref={fieldRef} data-version-prompt="regenerate" rows={3} value={regeneratePrompt} placeholder={t("versionActions.regenerate.placeholder")} aria-invalid={tried && !regeneratePrompt.trim()} aria-describedby={tried && !regeneratePrompt.trim() ? `${id}-regenerate-empty` : undefined} onChange={(event) => setRegeneratePrompt(event.target.value)} />
          {tried && !regeneratePrompt.trim() && <p id={`${id}-regenerate-empty`} role="alert" className="text-xs text-destructive">{t("versionActions.regenerate.empty")}</p>}
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button type="submit" size="sm" data-version-submit="regenerate" className="h-auto min-h-11 w-full whitespace-normal sm:min-h-9 sm:w-auto [@media(pointer:coarse)]:min-h-11" disabled={waiting}><Wand2 aria-hidden="true" />{t("versionActions.regenerate.submit")}</Button>
            <Button type="button" size="sm" variant="ghost" className="h-auto min-h-11 w-full whitespace-normal sm:min-h-9 sm:w-auto [@media(pointer:coarse)]:min-h-11" onClick={close}>{t("versionActions.cancel")}</Button>
          </div>
        </form>
      )}

      {open === "merge" && (
        <form id={`${id}-merge`} data-version-form="merge" aria-labelledby={`${id}-merge-title`} onSubmit={submitMerge} onKeyDown={escape} className="min-w-0 space-y-3 rounded-lg border border-layer bg-card p-3 shadow-sm">
          <p id={`${id}-merge-title`} className="text-sm font-semibold">{t("versionActions.merge.title")}</p>
          <p className="text-xs text-muted-foreground">{t("versionActions.merge.intro")}</p>
          {options.length > 1 && (
            <div className="space-y-1">
              <Label htmlFor={`${id}-merge-with`}>{t("versionActions.merge.withLabel")}</Label>
              <select id={`${id}-merge-with`} data-version-merge-with="" value={withIndex} onChange={(event) => setWithIndex(Number(event.target.value))} className="flex min-h-11 w-full rounded-md border border-field bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {options.map((option, index) => <option key={`${index}-${option.label}`} value={index}>{option.label}</option>)}
              </select>
            </div>
          )}
          <fieldset className="space-y-2">
            <legend className="text-xs font-medium">{t("versionActions.merge.mode")}</legend>
            {(["instructed", "creative"] as const).map((option) => (
              <label key={option} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${mode === option ? "border-primary bg-primary/5 font-medium" : "border-layer"}`}>
                <input type="radio" name={`${id}-mode`} value={option} data-version-merge-mode={option} className="h-4 w-4 shrink-0 accent-primary" checked={mode === option} onChange={() => setMode(option)} />
                {t(`versionActions.merge.${option}`)}
              </label>
            ))}
          </fieldset>
          <div className="space-y-1">
            <Label htmlFor={`${id}-merge-prompt`}>{t(mode === "instructed" ? "versionActions.merge.promptLabel" : "versionActions.merge.wishLabel")}</Label>
            <Textarea id={`${id}-merge-prompt`} ref={fieldRef} data-version-prompt="merge" rows={3} value={mergePrompt} placeholder={t("versionActions.merge.placeholder")} aria-invalid={tried && mode === "instructed" && !mergePrompt.trim()} aria-describedby={tried && mode === "instructed" && !mergePrompt.trim() ? `${id}-merge-empty` : undefined} onChange={(event) => setMergePrompt(event.target.value)} />
            {tried && mode === "instructed" && !mergePrompt.trim() && <p id={`${id}-merge-empty`} role="alert" className="text-xs text-destructive">{t("versionActions.merge.empty")}</p>}
          </div>
          {brainstormer && (
            <label className="flex min-h-10 items-center gap-2 text-sm">
              <input type="checkbox" data-version-merge-ideas="" className="h-4 w-4 shrink-0 accent-primary" checked={ideas} onChange={(event) => setIdeas(event.target.checked)} />
              {t("versionActions.merge.brainstormer")}
            </label>
          )}
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button type="submit" size="sm" data-version-submit="merge" className="h-auto min-h-11 w-full whitespace-normal sm:min-h-9 sm:w-auto [@media(pointer:coarse)]:min-h-11" disabled={waiting}><GitMerge aria-hidden="true" />{t("versionActions.merge.submit")}</Button>
            <Button type="button" size="sm" variant="ghost" className="h-auto min-h-11 w-full whitespace-normal sm:min-h-9 sm:w-auto [@media(pointer:coarse)]:min-h-11" onClick={close}>{t("versionActions.cancel")}</Button>
          </div>
        </form>
      )}
    </div>
  );
}
