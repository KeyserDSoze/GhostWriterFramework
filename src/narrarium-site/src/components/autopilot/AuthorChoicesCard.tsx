import "@/i18n/authorChoices";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Compass, Play, RefreshCcw } from "lucide-react";
import type { AuthorChoiceKind, AuthorChoiceRecord, AuthorChoiceSet } from "narrarium-engine";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { acceptAllAnswer, answerOf, changedQuestions, CHOICE_FREE_TEXT_MAX, CHOICE_HISTORY_FOLD_FROM, CHOICE_JUMP_FROM, initialDraft, invalidQuestions, isChoicesClosed, OWN_ANSWER, type ChoiceDraft } from "@/autopilot/authorChoicesModel";
import { scrollBehavior } from "@/lib/motion";
import { cn } from "@/lib/utils";
import type { useAutopilotActions } from "@/autopilot/useAutopilotActions";

type RunAction = ReturnType<typeof useAutopilotActions>["run"];

const KIND_TONE: Record<AuthorChoiceKind, string> = {
  recommended: "border-emerald-600/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
  valid: "border-border bg-muted text-muted-foreground",
  bold: "border-violet-600/40 bg-violet-500/10 text-violet-800 dark:text-violet-300",
};

/** «The Scripts of chapter 3 · after the Director's verdict · round 2»: the unit the set is about (the engine's own label; without it, the stage and the chapter), the moment and the round, in the language of the app. */
function useSetHeading() {
  const { t } = useTranslation();
  return (set: Pick<AuthorChoiceSet | AuthorChoiceRecord, "stage" | "trigger" | "chapterNumber" | "round"> & { unit?: string }): string => [
    set.unit?.trim() || [t(`autopilot.authorChoices.panel.stage.${set.stage}`), set.chapterNumber ? t("autopilot.authorChoices.panel.chapter", { chapter: set.chapterNumber }) : null].filter(Boolean).join(" · "),
    t(`autopilot.authorChoices.panel.trigger.${set.trigger}`),
    set.round ? t("autopilot.authorChoices.panel.round", { round: set.round }) : null,
  ].filter(Boolean).join(" · ");
}

/**
 * The questions of the director about the story, on the Autopilot page, where the director's own question is: for each one a group of radio buttons with the ready options (the recommended
 * first and preselected, each tagged by what it is), and a last «Write your own answer», which opens a field (what is written wins; an empty one cannot be sent). One button sends the choices
 * and resumes the autopilot, another takes every recommended option. A failure keeps what was typed; a set that is no longer open (`choices_closed`) says so and offers the refresh.
 */
export default function AuthorChoicesCard({ set, disabled, run }: { set: AuthorChoiceSet; disabled: boolean; run: RunAction }) {
  const { t } = useTranslation();
  const heading = useSetHeading();
  const id = useId();
  const [draft, setDraft] = useState<ChoiceDraft>(() => initialDraft(set));
  const [problem, setProblem] = useState<string | null>(null);
  const [closed, setClosed] = useState(false);
  const [sending, setSending] = useState(false);
  const section = useRef<HTMLElement>(null);
  // Another set starts from its recommended options; the same one, rebuilt by a refresh, keeps what was typed.
  const shown = useRef(set.id);
  useEffect(() => {
    if (shown.current === set.id) return;
    shown.current = set.id;
    setDraft(initialDraft(set));
    setClosed(false);
    setProblem(null);
  }, [set]);
  useEffect(() => { section.current?.focus(); }, [set.id]);

  const invalid = invalidQuestions(set, draft);
  const changed = changedQuestions(set, draft);
  const total = set.questions.length;
  const jump = (target: string) => {
    const element = document.getElementById(target);
    if (!element) return;
    element.scrollIntoView?.({ block: "start", behavior: scrollBehavior() });
    element.focus({ preventScroll: true });
  };
  const numberOf = (questionId: string) => set.questions.findIndex((question) => question.id === questionId) + 1;
  const pick = (questionId: string, value: string) => setDraft((current) => ({ ...current, [questionId]: { text: current[questionId]?.text ?? "", pick: value } }));
  const write = (questionId: string, text: string) => setDraft((current) => ({ ...current, [questionId]: { pick: OWN_ANSWER, text } }));

  const send = async (answer: ReturnType<typeof answerOf>) => {
    setProblem(null);
    setSending(true);
    const ok = await run("answer", async (runtime, book) => {
      await runtime.answerChoices(book, answer);
      await runtime.start(book);
    }, t("autopilot.authorChoices.panel.sent"), (error) => {
      if (isChoicesClosed(error)) setClosed(true);
      else setProblem(t("autopilot.authorChoices.panel.failed", { reason: error instanceof Error ? error.message : String(error) }));
      return true;
    });
    if (!ok) setSending(false);
  };
  useEffect(() => { setSending(false); }, [set.id]);

  const locked = disabled || sending || closed;
  return (
    <section ref={section} id="autopilot-question" tabIndex={-1} aria-labelledby={`${id}-title`} data-author-choices className="space-y-4 rounded-2xl border border-amber-500/40 bg-amber-500/5 p-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-5">
      <div className="space-y-1">
        <h2 id={`${id}-title`} className="flex items-center gap-2 text-base font-semibold">
          <Compass className="h-4 w-4 text-amber-700 dark:text-amber-600" aria-hidden="true" />
          {t("autopilot.authorChoices.panel.title")}
        </h2>
        <p data-author-choices-about className="text-sm font-medium">{heading(set)}</p>
        <p className="text-xs text-muted-foreground">{t("autopilot.authorChoices.panel.intro")}</p>
      </div>
      {total >= 2 && (
        <div className="space-y-2" data-author-choices-progress>
          <p role="status" aria-live="polite" className="text-sm font-medium">
            {changed.length === 0 ? t("autopilot.authorChoices.panel.progressNone", { count: total }) : t("autopilot.authorChoices.panel.progress", { count: total, changed: changed.length })}
          </p>
          {total >= CHOICE_JUMP_FROM && (
            <nav aria-label={t("autopilot.authorChoices.panel.jumpLabel")} data-author-choices-jump>
              <ul className="flex flex-wrap gap-1">
                {set.questions.map((question, index) => (
                  <li key={question.id}>
                    <button type="button" className={cn("inline-flex h-9 min-w-9 items-center justify-center rounded-md border px-2 text-xs font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", changed.includes(question.id) && "border-primary/60 bg-primary/10", invalid.includes(question.id) && "border-destructive text-destructive")} aria-label={t(invalid.includes(question.id) ? "autopilot.authorChoices.panel.jumpToIncomplete" : changed.includes(question.id) ? "autopilot.authorChoices.panel.jumpToChanged" : "autopilot.authorChoices.panel.jumpTo", { number: index + 1 })} onClick={() => jump(`${id}-${question.id}`)}>{index + 1}</button>
                  </li>
                ))}
                <li>
                  <button type="button" className="inline-flex h-9 items-center justify-center rounded-md border px-2 text-xs font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => jump(`${id}-send`)}>{t("autopilot.authorChoices.panel.jumpSend")}</button>
                </li>
              </ul>
            </nav>
          )}
        </div>
      )}
      <div className="space-y-4">
        {set.questions.map((question, index) => {
          const entry = draft[question.id] ?? { pick: question.options[0]?.id ?? OWN_ANSWER, text: "" };
          const own = entry.pick === OWN_ANSWER;
          const textId = `${id}-${question.id}-text`;
          const errorId = `${id}-${question.id}-error`;
          const empty = own && !entry.text.trim();
          return (
            <fieldset key={question.id} id={`${id}-${question.id}`} tabIndex={-1} disabled={locked} className="min-w-0 scroll-mt-4 space-y-2 rounded-xl border bg-card p-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-author-choice-question={question.id}>
              <legend className="px-1 text-sm font-semibold">
                <span className="mr-2 text-xs font-normal text-muted-foreground">{t("autopilot.authorChoices.panel.question", { number: index + 1, total: set.questions.length })}</span>
                {question.question}
              </legend>
              {question.context && <p className="whitespace-pre-wrap text-xs text-muted-foreground">{question.context}</p>}
              <div role="radiogroup" aria-label={question.question} className="space-y-2">
                {question.options.map((option) => {
                  const optionId = `${id}-${question.id}-${option.id}`;
                  return (
                    <div key={option.id} className={cn("rounded-lg border p-2 transition", entry.pick === option.id ? "border-primary/60 bg-primary/5" : "hover:bg-muted/40")}>
                      <label className="flex min-h-9 cursor-pointer items-start gap-2 text-sm">
                        <input type="radio" className="mt-1 h-4 w-4 shrink-0 accent-primary" name={`${id}-${question.id}`} value={option.id} checked={entry.pick === option.id} aria-describedby={option.rationale ? `${optionId}-why` : undefined} onChange={() => pick(question.id, option.id)} />
                        <span className="min-w-0 flex-1">
                          <span className="font-medium">{option.label}</span>
                          <span data-author-choice-kind={option.kind} className={cn("ml-2 inline-block rounded-full border px-2 py-0.5 text-xs font-medium align-middle", KIND_TONE[option.kind])}>{t(`autopilot.authorChoices.panel.kind.${option.kind}`)}</span>
                        </span>
                      </label>
                      {option.rationale && <p id={`${optionId}-why`} className="ml-6 mt-1 text-xs text-muted-foreground">{option.rationale}</p>}
                    </div>
                  );
                })}
                <div className={cn("rounded-lg border p-2 transition", own ? "border-primary/60 bg-primary/5" : "hover:bg-muted/40")}>
                  <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm font-medium">
                    <input type="radio" className="h-4 w-4 shrink-0 accent-primary" name={`${id}-${question.id}`} value={OWN_ANSWER} checked={own} onChange={() => pick(question.id, OWN_ANSWER)} />
                    {t("autopilot.authorChoices.panel.own")}
                  </label>
                  {own && (
                    <div className="mt-2 space-y-1">
                      <Label htmlFor={textId} className="text-xs">{t("autopilot.authorChoices.panel.ownLabel", { number: index + 1 })}</Label>
                      <AutoTextarea id={textId} value={entry.text} onChange={(event) => write(question.id, event.target.value)} minRows={2} maxLength={CHOICE_FREE_TEXT_MAX} className="text-sm" aria-invalid={empty || undefined} aria-describedby={empty ? `${textId}-help ${errorId}` : `${textId}-help`} />
                      <p id={`${textId}-help`} className="text-xs text-muted-foreground">{t("autopilot.authorChoices.panel.ownHelp")}</p>
                      {empty && <p id={errorId} className="text-xs font-medium text-destructive">{t("autopilot.authorChoices.panel.ownRequired")}</p>}
                    </div>
                  )}
                </div>
              </div>
            </fieldset>
          );
        })}
      </div>
      <div aria-live="polite" className="space-y-1 empty:hidden">
        {invalid.length > 0 && <p id={`${id}-problems`} data-author-choices-problems className="text-sm font-medium text-destructive">{t("autopilot.authorChoices.panel.problems", { numbers: invalid.map(numberOf).join(", ") })}</p>}
        {problem && <p role="alert" data-author-choices-failed className="text-sm font-medium text-destructive">{problem}</p>}
        {closed && <p role="alert" data-author-choices-closed className="text-sm font-medium text-destructive">{t("autopilot.authorChoices.panel.closed")}</p>}
      </div>
      <div id={`${id}-send`} tabIndex={-1} className="flex scroll-mt-4 flex-wrap items-start gap-2 focus:outline-none">
        {closed ? (
          <Button type="button" onClick={() => void run("refresh", (runtime, book) => runtime.refresh(book))}><RefreshCcw className="h-4 w-4" aria-hidden="true" />{t("autopilot.authorChoices.panel.refresh")}</Button>
        ) : (
          <>
            <Button type="button" disabled={locked || invalid.length > 0} aria-describedby={invalid.length > 0 ? `${id}-problems` : undefined} onClick={() => void send(answerOf(set, draft))}>
              <Play className="h-4 w-4" aria-hidden="true" />{sending ? t("autopilot.authorChoices.panel.sending") : t("autopilot.authorChoices.panel.send")}
            </Button>
            <Button type="button" variant="outline" disabled={locked} aria-describedby={`${id}-accept-help`} onClick={() => void send(acceptAllAnswer(set))}>{t("autopilot.authorChoices.panel.acceptAll")}</Button>
            <span id={`${id}-accept-help`} className="basis-full text-xs text-muted-foreground">{t("autopilot.authorChoices.panel.acceptAllHelp")}</span>
          </>
        )}
      </div>
    </section>
  );
}

/** What the author chose at the checkpoints so far, newest first, short: the question, what was chosen, and whether it changed anything. */
export function AuthorChoiceHistory({ history }: { history: readonly AuthorChoiceRecord[] | undefined }) {
  const { t } = useTranslation();
  const heading = useSetHeading();
  if (!history?.length) return null;
  const sets = [...history].reverse();
  return (
    <details data-author-choice-history className="rounded-2xl border bg-card p-3 text-sm">
      <summary className="cursor-pointer text-xs font-medium text-muted-foreground">{t("autopilot.authorChoices.history.title", { count: history.length })}</summary>
      <ul className="mt-2 space-y-3">
        {sets.map((record) => (
          <li key={record.setId} className="space-y-1">
            <p className="text-xs font-medium">{heading(record)}</p>
            {record.answers.length >= CHOICE_HISTORY_FOLD_FROM ? (
              <details data-author-choice-history-set className="text-xs">
                <summary className="cursor-pointer text-muted-foreground">{t("autopilot.authorChoices.history.folded", { count: record.answers.length, applied: record.answers.filter((answer) => answer.applied).length })}</summary>
                <ul className="mt-1 space-y-1">{record.answers.map((answer) => <HistoryAnswer key={answer.questionId} answer={answer} />)}</ul>
              </details>
            ) : (
              <ul className="space-y-1 text-xs">{record.answers.map((answer) => <HistoryAnswer key={answer.questionId} answer={answer} />)}</ul>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

function HistoryAnswer({ answer }: { answer: AuthorChoiceRecord["answers"][number] }) {
  const { t } = useTranslation();
  return (
    <li className="break-words">
      <span className="text-muted-foreground">{answer.question}</span>
      <br />
      <span className="font-medium">{answer.chosen}</span>
      <span className="ml-2 text-muted-foreground">({t(`autopilot.authorChoices.history.kind.${answer.kind}`)} · {t(answer.applied ? "autopilot.authorChoices.history.applied" : "autopilot.authorChoices.history.notApplied")})</span>
    </li>
  );
}
