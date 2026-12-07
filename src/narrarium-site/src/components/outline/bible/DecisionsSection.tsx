import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, Lock, LockOpen, Plus } from "lucide-react";
import { BIBLE_DECISIONS_FILE, answerQuestion, askQuestion, captureDecision, setDecisionStatus, type BibleDecision, type BibleQuestion } from "narrarium-engine";
import "@/i18n/bibleStudio";
import "@/i18n/design";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useBibleSave, useRegisterBibleSave, type BibleSaveBatch } from "@/components/outline/bible/bibleParts";
import type { BibleData } from "@/outline/bibleModel";
import type { OutlineSource } from "@/outline/outlineSource";
import { cn } from "@/lib/utils";

interface Props {
  data: BibleData;
  source: OutlineSource | null;
  onSaved: () => void;
}

const numbersOf = (text: string): number[] => [...new Set(text.split(/[\s,;]+/).map((item) => Number(item)).filter((value) => Number.isSafeInteger(value) && value > 0))];
const linesOf = (text: string): string[] => text.split("\n").map((line) => line.trim()).filter(Boolean);
type DraftBatch = (apply: (content: string | null) => string | null, afterSave: () => void) => BibleSaveBatch;

/** The decisions of the book (the log of `bible/decisions.md`): read, captured, locked by the author; and the open questions the agents add and the author answers. */
const RECENT = 6;
type Area = "list" | "questions" | "capture";

function Said({ message }: { message: { tone: "ok" | "error"; text: string } | null }) {
  return <p role="status" className={cn("min-h-4 text-xs", message?.tone === "error" ? "font-medium text-destructive" : "text-muted-foreground")}>{message?.text ?? ""}</p>;
}

export function DecisionsSection({ data, source, onSaved }: Props) {
  const { t } = useTranslation();
  const { busy, message, saveRendered } = useBibleSave(source, onSaved);
  const [filter, setFilter] = useState<"all" | "locked" | "open">("all");
  const [showAll, setShowAll] = useState(false);
  const filterId = useId();
  const listId = useId();
  const file = data.decisionsFile;
  const content = file?.content ?? null;
  const filtered = data.decisions.decisions.filter((decision) => filter === "all" || decision.status === filter);
  const hidden = showAll ? 0 : Math.max(0, filtered.length - RECENT);
  const decisions = hidden ? filtered.slice(-RECENT) : filtered;
  const [area, setArea] = useState<Area>("list");
  const write = (next: () => string | null, label: string, where: Area, ok?: string) => {
    setArea(where);
    return saveRendered(BIBLE_DECISIONS_FILE, next, file?.hash ?? null, label, ok);
  };
  const said = (where: Area) => (area === where ? message : null);
  const draftBatch: DraftBatch = (apply, afterSave) => ({
    key: `${BIBLE_DECISIONS_FILE}:${file?.hash ?? "missing"}`,
    content,
    apply,
    commit: (next) => {
      setArea("capture");
      return saveRendered(BIBLE_DECISIONS_FILE, () => next, file?.hash ?? null, "decision drafts");
    },
    afterSave,
  });

  return (
    <div className="space-y-5">
      <p className="max-w-3xl text-sm text-muted-foreground">{t("bibleStudio.decisions.intro")}</p>
      {data.decisionsProblems.length > 0 && <p role="alert" className="text-xs text-amber-800 dark:text-amber-300">{t("bibleStudio.decisions.problems", { problems: data.decisionsProblems.join("; ") })}</p>}
      <QuestionsBlock questions={data.decisions.questions} busy={busy} batch={draftBatch} onAsk={(text) => {
        return write(() => {
          const asked = askQuestion(content, { question: text, by: "author" }, new Date());
          return "content" in asked ? asked.content : null;
        }, "question", "questions");
      }} message={said("questions")} onAnswer={(question, answer, asDecision) => {
        return write(() => {
          const answered = answerQuestion(content, question.id, answer, new Date(), asDecision ? { status: "locked" } : undefined);
          return "content" in answered ? answered.content : null;
        }, `answer ${question.id}`, "questions", t("bibleStudio.questions.closed", { id: question.id }));
      }} />
      <div className="space-y-3 border-t pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold">{t("bibleStudio.decisions.title")}</h4>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Label htmlFor={filterId} className="text-xs font-medium">{t("bibleStudio.decisions.filterLabel")}</Label>
            <select id={filterId} value={filter} onChange={(event) => { setFilter(event.target.value as typeof filter); setShowAll(false); }} className="h-9 rounded-md border border-field bg-background px-2 text-sm [@media(pointer:coarse)]:h-11">
              <option value="all">{t("bibleStudio.decisions.filter.all")}</option>
              <option value="locked">{t("bibleStudio.decisions.filter.locked")}</option>
              <option value="open">{t("bibleStudio.decisions.filter.open")}</option>
            </select>
          </div>
        </div>
        {data.decisions.decisions.length === 0
          ? <p className="text-sm text-muted-foreground">{t("bibleStudio.decisions.empty")}</p>
          : filtered.length === 0
            ? <p className="text-sm text-muted-foreground">{t("bibleStudio.decisions.noneShown")}</p>
            : (
              <ul id={listId} data-bible-decisions className="space-y-2">
                {decisions.map((decision) => (
                  <DecisionRow key={decision.id} decision={decision} busy={busy} onToggle={() => write(() => setDecisionStatus(content, decision.id, decision.status === "locked" ? "open" : "locked"), `${decision.status === "locked" ? "open" : "lock"} ${decision.id}`, "list", t(decision.status === "locked" ? "bibleStudio.decisions.unlocking" : "bibleStudio.decisions.locking", { id: decision.id }))} />
                ))}
              </ul>
            )}
        {(hidden > 0 || (showAll && filtered.length > RECENT)) && (
          <Button type="button" size="sm" variant="outline" aria-expanded={showAll} aria-controls={listId} className="[@media(pointer:coarse)]:min-h-11" onClick={() => setShowAll(!showAll)}>
            {showAll ? t("bibleStudio.decisions.showRecent", { count: RECENT }) : t("bibleStudio.decisions.showAll", { count: filtered.length, hidden })}
          </Button>
        )}
        <Said message={said("list")} />
      </div>
      <CaptureForm busy={busy} message={said("capture")} batch={draftBatch} onCapture={(input, lock) => {
        return write(() => {
          const captured = captureDecision(content, { ...input, by: "author", status: lock ? "locked" : "open" }, new Date());
          return "content" in captured ? captured.content : null;
        }, "decision", "capture");
      }} />
    </div>
  );
}

function DecisionRow({ decision, busy, onToggle }: { decision: BibleDecision; busy: boolean; onToggle: () => Promise<boolean> }) {
  const { t } = useTranslation();
  const toggle = useRef<HTMLButtonElement | null>(null);
  const locked = decision.status === "locked";
  const scope = [
    decision.chapters.length ? t("bibleStudio.decisions.chapters", { list: decision.chapters.join(", ") }) : "",
    decision.secrets.length ? t("bibleStudio.decisions.secrets", { list: decision.secrets.join(", ") }) : "",
    decision.files.length ? t("bibleStudio.decisions.files", { list: decision.files.join(", ") }) : "",
  ].filter(Boolean).join("; ");
  return (
    <li data-decision={decision.id} data-decision-status={decision.status} className={cn("space-y-1.5 rounded-xl border p-3", locked && "border-emerald-600/50 bg-emerald-500/5")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 flex-1 text-sm font-medium"><span className="text-xs font-normal text-muted-foreground">{decision.id}</span> {decision.decision}</p>
        <span className={cn("inline-flex items-center gap-1 text-xs font-medium", locked ? "text-emerald-800 dark:text-emerald-300" : "text-muted-foreground")}>
          {locked ? <Lock className="h-3.5 w-3.5" aria-hidden="true" /> : <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />}
          {t(locked ? "bibleStudio.decisions.locked" : "bibleStudio.decisions.open")}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        {[decision.date, t("bibleStudio.decisions.by", { who: t(`bibleStudio.decisions.who.${decision.by}`) })].filter(Boolean).join(" · ")}
      </p>
      {decision.reason && <p className="text-xs text-muted-foreground">{t("bibleStudio.decisions.why", { reason: decision.reason })}</p>}
      {scope && <p className="text-xs text-muted-foreground">{t("bibleStudio.decisions.covers", { scope })}</p>}
      {decision.avoid.length > 0 && <p className="text-xs text-muted-foreground">{t("bibleStudio.decisions.avoid", { phrases: decision.avoid.map((phrase) => `«${phrase}»`).join(", ") })}</p>}
      <Button ref={toggle} type="button" size="sm" variant={locked ? "outline" : "default"} className="[@media(pointer:coarse)]:min-h-11" disabled={busy} onClick={() => void onToggle().then(() => toggle.current?.focus())} aria-label={t(locked ? "bibleStudio.decisions.unlockFor" : "bibleStudio.decisions.lockFor", { id: decision.id })}>
        {locked ? <LockOpen className="h-4 w-4" aria-hidden="true" /> : <Lock className="h-4 w-4" aria-hidden="true" />}
        {t(locked ? "bibleStudio.decisions.unlock" : "bibleStudio.decisions.lock")}
      </Button>
    </li>
  );
}

function CaptureForm({ busy, message, onCapture, batch }: { busy: boolean; message: { tone: "ok" | "error"; text: string } | null; batch: DraftBatch; onCapture: (input: { decision: string; reason: string; chapters: number[]; avoid: string[] }, lock: boolean) => Promise<boolean> }) {
  const { t } = useTranslation();
  const id = useId();
  const [form, setForm] = useState({ decision: "", reason: "", chapters: "", avoid: "" });
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState(false);
  const [missing, setMissing] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const decisionRef = useRef<HTMLTextAreaElement | null>(null);
  const empty = { decision: "", reason: "", chapters: "", avoid: "" };
  useEffect(() => {
    if (open) decisionRef.current?.focus();
  }, [open]);
  const submit = async (lock: boolean) => {
    if (!form.decision.trim()) {
      setMissing(true);
      decisionRef.current?.focus();
      return false;
    }
    const saved = await onCapture({ decision: form.decision, reason: form.reason, chapters: numbersOf(form.chapters), avoid: linesOf(form.avoid) }, lock);
    if (saved) {
      setForm(empty);
      setOpen(false);
      setDetails(false);
      opener.current?.focus();
    }
    return saved;
  };
  useRegisterBibleSave(`${id}-capture`, Object.values(form).some(Boolean), () => submit(false), batch((content) => {
    const captured = captureDecision(content, { decision: form.decision, reason: form.reason, chapters: numbersOf(form.chapters), avoid: linesOf(form.avoid), by: "author", status: "open" }, new Date());
    return "content" in captured ? captured.content : null;
  }, () => setForm(empty)));
  const detailsOpen = details || Boolean(form.reason || form.chapters || form.avoid);
  return (
    <div className="space-y-3">
      <Button ref={opener} type="button" size="sm" variant="outline" aria-expanded={open} aria-controls={`${id}-form`} className="[@media(pointer:coarse)]:min-h-11" onClick={() => setOpen(!open)}>
        <Plus className="h-4 w-4" aria-hidden="true" />{t("bibleStudio.decisions.add.open")}
      </Button>
      <p role="status" className={cn("min-h-4 text-xs", message?.tone === "error" ? "font-medium text-destructive" : "text-muted-foreground")}>{message?.text ?? ""}</p>
      <form id={`${id}-form`} hidden={!open} className="space-y-3 rounded-xl border border-dashed p-3" aria-labelledby={`${id}-title`} onSubmit={(event) => { event.preventDefault(); void submit(false); }}>
        <h4 id={`${id}-title`} className="text-sm font-semibold">{t("bibleStudio.decisions.add.title")}</h4>
        <div className="space-y-1">
          <Label htmlFor={`${id}-decision`} className="text-xs font-medium">{t("bibleStudio.decisions.add.decision")}</Label>
          <AutoTextarea ref={decisionRef} id={`${id}-decision`} value={form.decision} minRows={2} maxHeight={200} disabled={busy} aria-invalid={missing || undefined} aria-describedby={missing ? `${id}-missing` : undefined} onChange={(event) => { setForm({ ...form, decision: event.target.value }); setMissing(false); }} className="text-sm" />
          {missing && <p id={`${id}-missing`} role="alert" className="text-xs font-medium text-destructive">{t("bibleStudio.decisions.add.missing")}</p>}
        </div>
        <button type="button" aria-expanded={detailsOpen} aria-controls={`${id}-details`} className="inline-flex min-h-6 items-center gap-1 text-sm underline underline-offset-4 [@media(pointer:coarse)]:min-h-11" onClick={() => setDetails(!detailsOpen)}>
          <ChevronDown className={cn("h-4 w-4 motion-safe:transition-transform", detailsOpen && "rotate-180")} aria-hidden="true" />{t("bibleStudio.decisions.add.details")}
        </button>
        <div id={`${id}-details`} hidden={!detailsOpen} className="space-y-3">
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor={`${id}-reason`} className="text-xs font-medium">{t("bibleStudio.decisions.add.reason")}</Label>
              <Input id={`${id}-reason`} value={form.reason} disabled={busy} onChange={(event) => setForm({ ...form, reason: event.target.value })} className="h-9 [@media(pointer:coarse)]:h-11" />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${id}-chapters`} className="text-xs font-medium">{t("bibleStudio.decisions.add.chapters")}</Label>
              <Input id={`${id}-chapters`} inputMode="numeric" aria-describedby={`${id}-chapters-hint`} value={form.chapters} disabled={busy} onChange={(event) => setForm({ ...form, chapters: event.target.value })} className="h-9 [@media(pointer:coarse)]:h-11" />
              <p id={`${id}-chapters-hint`} className="text-xs text-muted-foreground">{t("bibleStudio.decisions.add.chaptersHint")}</p>
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${id}-avoid`} className="text-xs font-medium">{t("bibleStudio.decisions.add.avoid")}</Label>
            <AutoTextarea id={`${id}-avoid`} aria-describedby={`${id}-avoid-hint`} value={form.avoid} minRows={2} maxHeight={160} disabled={busy} onChange={(event) => setForm({ ...form, avoid: event.target.value })} className="text-sm" />
            <p id={`${id}-avoid-hint`} className="text-xs text-muted-foreground">{t("bibleStudio.decisions.add.avoidHint")}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" variant="outline" className="[@media(pointer:coarse)]:min-h-11" disabled={busy}>{t("bibleStudio.decisions.add.capture")}</Button>
          <Button type="button" size="sm" className="[@media(pointer:coarse)]:min-h-11" disabled={busy} onClick={() => void submit(true)}><Lock className="h-4 w-4" aria-hidden="true" />{t("bibleStudio.decisions.add.captureLocked")}</Button>
        </div>
      </form>
    </div>
  );
}

function QuestionsBlock({ questions, busy, message, onAsk, onAnswer, batch }: { questions: readonly BibleQuestion[]; busy: boolean; message: { tone: "ok" | "error"; text: string } | null; batch: DraftBatch; onAsk: (text: string) => Promise<boolean>; onAnswer: (question: BibleQuestion, answer: string, asDecision: boolean) => Promise<boolean> }) {
  const { t } = useTranslation();
  const id = useId();
  const [asking, setAsking] = useState("");
  const [missing, setMissing] = useState(false);
  const askRef = useRef<HTMLInputElement | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  const waiting = questions.filter((question) => question.status === "open");
  const answered = questions.filter((question) => question.status !== "open");
  const answer = async (question: BibleQuestion, text: string, asDecision: boolean) => {
    const saved = await onAnswer(question, text, asDecision);
    if (saved) heading.current?.focus();
    return saved;
  };
  const ask = async () => {
    if (!asking.trim()) {
      setMissing(true);
      askRef.current?.focus();
      return false;
    }
    const saved = await onAsk(asking);
    if (saved) setAsking("");
    return saved;
  };
  useRegisterBibleSave(`${id}-ask`, Boolean(asking.trim()), ask, batch((content) => {
    const asked = askQuestion(content, { question: asking, by: "author" }, new Date());
    return "content" in asked ? asked.content : null;
  }, () => setAsking("")));
  return (
    <div id="bible-questions" className="scroll-mt-20 space-y-3">
      <h4 ref={heading} tabIndex={-1} className="text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("bibleStudio.questions.title", { count: waiting.length })}</h4>
      <p className="max-w-3xl text-sm text-muted-foreground">{t("bibleStudio.questions.intro")}</p>
      {waiting.length === 0
        ? <p className="text-sm text-muted-foreground">{t("bibleStudio.questions.empty")}</p>
        : <ul data-bible-questions className="space-y-2">{waiting.map((question) => <QuestionRow key={question.id} question={question} busy={busy} batch={batch} onAnswer={answer} />)}</ul>}
      {answered.length > 0 && (
        <details data-bible-answered className="rounded-xl border p-3">
          <summary className="min-h-6 cursor-pointer text-sm font-medium [@media(pointer:coarse)]:min-h-11">{t("bibleStudio.questions.answeredList", { count: answered.length })}</summary>
          <ul className="mt-2 space-y-2">{answered.map((question) => <QuestionRow key={question.id} question={question} busy={busy} batch={batch} onAnswer={answer} />)}</ul>
        </details>
      )}
      <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void ask(); }}>
        <div className="min-w-0 flex-1 space-y-1">
          <Label htmlFor={`${id}-ask`} className="text-xs font-medium">{t("bibleStudio.questions.askLabel")}</Label>
          <Input ref={askRef} id={`${id}-ask`} value={asking} disabled={busy} aria-invalid={missing || undefined} aria-describedby={missing ? `${id}-ask-missing` : undefined} onChange={(event) => { setAsking(event.target.value); setMissing(false); }} className="h-9 [@media(pointer:coarse)]:h-11" />
        </div>
        <Button type="submit" size="sm" variant="outline" className="[@media(pointer:coarse)]:min-h-11" disabled={busy}>{t("bibleStudio.questions.askSend")}</Button>
        {missing && <p id={`${id}-ask-missing`} role="alert" className="w-full text-xs font-medium text-destructive">{t("bibleStudio.questions.askMissing")}</p>}
      </form>
      <Said message={message} />
    </div>
  );
}

function QuestionRow({ question, busy, onAnswer, batch }: { question: BibleQuestion; busy: boolean; batch: DraftBatch; onAnswer: (question: BibleQuestion, answer: string, asDecision: boolean) => Promise<boolean> }) {
  const { t } = useTranslation();
  const id = useId();
  const [answer, setAnswer] = useState("");
  const [asDecision, setAsDecision] = useState(false);
  const [missing, setMissing] = useState(false);
  const answerRef = useRef<HTMLTextAreaElement | null>(null);
  const open = question.status === "open";
  const submit = async () => {
    if (!open) return false;
    if (!answer.trim()) {
      setMissing(true);
      answerRef.current?.focus();
      return false;
    }
    const saved = await onAnswer(question, answer, asDecision);
    if (saved) setAnswer("");
    return saved;
  };
  useRegisterBibleSave(`${id}-answer`, open && Boolean(answer.trim()), submit, batch((content) => {
    const answered = answerQuestion(content, question.id, answer, new Date(), asDecision ? { status: "locked" } : undefined);
    return "content" in answered ? answered.content : null;
  }, () => setAnswer("")));
  return (
    <li data-question={question.id} data-question-status={question.status} className="space-y-1.5 rounded-xl border p-3">
      <p className="text-sm font-medium"><span className="text-xs font-normal text-muted-foreground">{question.id}</span> {question.question}</p>
      <p className="text-xs text-muted-foreground">{[question.date, t("bibleStudio.decisions.by", { who: t(`bibleStudio.decisions.who.${question.by}`) }), t(open ? "bibleStudio.questions.openLabel" : "bibleStudio.questions.answered")].filter(Boolean).join(" · ")}</p>
      {!open && <p className="text-sm">{t("bibleStudio.questions.answeredWith", { answer: question.answer })}</p>}
      {open && (
        <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <div className="space-y-1">
            <Label htmlFor={`${id}-answer`} className="text-xs font-medium">{t("bibleStudio.questions.answerFor", { id: question.id })}</Label>
            <AutoTextarea ref={answerRef} id={`${id}-answer`} value={answer} minRows={2} maxHeight={200} disabled={busy} aria-invalid={missing || undefined} aria-describedby={missing ? `${id}-answer-missing` : undefined} onChange={(event) => { setAnswer(event.target.value); setMissing(false); }} className="text-sm" />
            {missing && <p id={`${id}-answer-missing`} role="alert" className="text-xs font-medium text-destructive">{t("bibleStudio.questions.answerMissing")}</p>}
          </div>
          <label className="flex min-h-6 items-center gap-2 text-xs [@media(pointer:coarse)]:min-h-11">
            <input type="checkbox" checked={asDecision} disabled={busy} onChange={(event) => setAsDecision(event.target.checked)} className="h-4 w-4" />
            {t("bibleStudio.questions.alsoDecision")}
          </label>
          <Button type="submit" size="sm" className="[@media(pointer:coarse)]:min-h-11" disabled={busy}>{t("bibleStudio.questions.send")}</Button>
        </form>
      )}
    </li>
  );
}
