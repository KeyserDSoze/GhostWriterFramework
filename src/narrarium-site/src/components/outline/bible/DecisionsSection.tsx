import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Lock, LockOpen } from "lucide-react";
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

function Status({ message }: { message: { tone: "ok" | "error"; text: string } | null }) {
  return <p role="status" className={cn("min-h-4 text-xs", message?.tone === "error" ? "font-medium text-destructive" : "text-muted-foreground")}>{message?.text ?? ""}</p>;
}

/** The decisions of the book (the log of `bible/decisions.md`): read, captured, locked by the author; and the open questions the agents add and the author answers. */
export function DecisionsSection({ data, source, onSaved }: Props) {
  const { t } = useTranslation();
  const { busy, message, saveRendered } = useBibleSave(source, onSaved);
  const [filter, setFilter] = useState<"all" | "locked" | "open">("all");
  const filterId = useId();
  const file = data.decisionsFile;
  const content = file?.content ?? null;
  const decisions = data.decisions.decisions.filter((decision) => filter === "all" || decision.status === filter);
  const write = (next: () => string | null, label: string, ok?: string) => saveRendered(BIBLE_DECISIONS_FILE, next, file?.hash ?? null, label, ok);
  const draftBatch: DraftBatch = (apply, afterSave) => ({
    key: `${BIBLE_DECISIONS_FILE}:${file?.hash ?? "missing"}`,
    content,
    apply,
    commit: (next) => saveRendered(BIBLE_DECISIONS_FILE, () => next, file?.hash ?? null, "decision drafts"),
    afterSave,
  });

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-muted-foreground">{t("bibleStudio.decisions.intro")}</p>
      {data.decisionsProblems.length > 0 && <p role="alert" className="text-xs text-amber-800 dark:text-amber-300">{t("bibleStudio.decisions.problems", { problems: data.decisionsProblems.join("; ") })}</p>}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Label htmlFor={filterId} className="text-xs font-medium">{t("bibleStudio.decisions.filterLabel")}</Label>
        <select id={filterId} value={filter} onChange={(event) => setFilter(event.target.value as typeof filter)} className="h-9 rounded-md border border-field bg-background px-2 text-sm">
          <option value="all">{t("bibleStudio.decisions.filter.all")}</option>
          <option value="locked">{t("bibleStudio.decisions.filter.locked")}</option>
          <option value="open">{t("bibleStudio.decisions.filter.open")}</option>
        </select>
      </div>
      {data.decisions.decisions.length === 0
        ? <p className="text-sm text-muted-foreground">{t("bibleStudio.decisions.empty")}</p>
        : (
          <ul data-bible-decisions className="space-y-2">
            {decisions.map((decision) => (
              <DecisionRow key={decision.id} decision={decision} busy={busy} onToggle={() => void write(() => setDecisionStatus(content, decision.id, decision.status === "locked" ? "open" : "locked"), `${decision.status === "locked" ? "open" : "lock"} ${decision.id}`, t(decision.status === "locked" ? "bibleStudio.decisions.unlocking" : "bibleStudio.decisions.locking", { id: decision.id }))} />
            ))}
          </ul>
        )}
      <CaptureForm busy={busy} batch={draftBatch} onCapture={(input, lock) => {
        return write(() => {
          const captured = captureDecision(content, { ...input, by: "author", status: lock ? "locked" : "open" }, new Date());
          return "content" in captured ? captured.content : null;
        }, "decision");
      }} />
      <Status message={message} />
      <QuestionsBlock questions={data.decisions.questions} busy={busy} batch={draftBatch} onAsk={(text) => {
        return write(() => {
          const asked = askQuestion(content, { question: text, by: "author" }, new Date());
          return "content" in asked ? asked.content : null;
        }, "question");
      }} onAnswer={(question, answer, asDecision) => {
        return write(() => {
          const answered = answerQuestion(content, question.id, answer, new Date(), asDecision ? { status: "locked" } : undefined);
          return "content" in answered ? answered.content : null;
        }, `answer ${question.id}`, t("bibleStudio.questions.closed", { id: question.id }));
      }} />
    </div>
  );
}

function DecisionRow({ decision, busy, onToggle }: { decision: BibleDecision; busy: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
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
      <Button type="button" size="sm" variant={locked ? "outline" : "default"} className="[@media(pointer:coarse)]:min-h-11" disabled={busy} onClick={onToggle} aria-label={t(locked ? "bibleStudio.decisions.unlockFor" : "bibleStudio.decisions.lockFor", { id: decision.id })}>
        {locked ? <LockOpen className="h-4 w-4" aria-hidden="true" /> : <Lock className="h-4 w-4" aria-hidden="true" />}
        {t(locked ? "bibleStudio.decisions.unlock" : "bibleStudio.decisions.lock")}
      </Button>
    </li>
  );
}

function CaptureForm({ busy, onCapture, batch }: { busy: boolean; batch: DraftBatch; onCapture: (input: { decision: string; reason: string; chapters: number[]; avoid: string[] }, lock: boolean) => Promise<boolean> }) {
  const { t } = useTranslation();
  const id = useId();
  const [form, setForm] = useState({ decision: "", reason: "", chapters: "", avoid: "" });
  const [missing, setMissing] = useState(false);
  const decisionRef = useRef<HTMLTextAreaElement | null>(null);
  const submit = async (lock: boolean) => {
    if (!form.decision.trim()) {
      setMissing(true);
      decisionRef.current?.focus();
      return false;
    }
    const saved = await onCapture({ decision: form.decision, reason: form.reason, chapters: numbersOf(form.chapters), avoid: linesOf(form.avoid) }, lock);
    if (saved) setForm({ decision: "", reason: "", chapters: "", avoid: "" });
    return saved;
  };
  useRegisterBibleSave(`${id}-capture`, Object.values(form).some(Boolean), () => submit(false), batch((content) => {
    const captured = captureDecision(content, { decision: form.decision, reason: form.reason, chapters: numbersOf(form.chapters), avoid: linesOf(form.avoid), by: "author", status: "open" }, new Date());
    return "content" in captured ? captured.content : null;
  }, () => setForm({ decision: "", reason: "", chapters: "", avoid: "" })));
  return (
    <form className="space-y-3 rounded-xl border border-dashed p-3" aria-labelledby={`${id}-title`} onSubmit={(event) => { event.preventDefault(); void submit(false); }}>
      <h4 id={`${id}-title`} className="text-sm font-semibold">{t("bibleStudio.decisions.add.title")}</h4>
      <div className="space-y-1">
        <Label htmlFor={`${id}-decision`} className="text-xs font-medium">{t("bibleStudio.decisions.add.decision")}</Label>
        <AutoTextarea ref={decisionRef} id={`${id}-decision`} value={form.decision} minRows={2} maxHeight={200} disabled={busy} aria-invalid={missing || undefined} aria-describedby={missing ? `${id}-missing` : undefined} onChange={(event) => { setForm({ ...form, decision: event.target.value }); setMissing(false); }} className="text-sm" />
        {missing && <p id={`${id}-missing`} role="alert" className="text-xs font-medium text-destructive">{t("bibleStudio.decisions.add.missing")}</p>}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`${id}-reason`} className="text-xs font-medium">{t("bibleStudio.decisions.add.reason")}</Label>
          <Input id={`${id}-reason`} value={form.reason} disabled={busy} onChange={(event) => setForm({ ...form, reason: event.target.value })} className="h-9" />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-chapters`} className="text-xs font-medium">{t("bibleStudio.decisions.add.chapters")}</Label>
          <Input id={`${id}-chapters`} inputMode="numeric" aria-describedby={`${id}-chapters-hint`} value={form.chapters} disabled={busy} onChange={(event) => setForm({ ...form, chapters: event.target.value })} className="h-9" />
          <p id={`${id}-chapters-hint`} className="text-xs text-muted-foreground">{t("bibleStudio.decisions.add.chaptersHint")}</p>
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-avoid`} className="text-xs font-medium">{t("bibleStudio.decisions.add.avoid")}</Label>
        <AutoTextarea id={`${id}-avoid`} aria-describedby={`${id}-avoid-hint`} value={form.avoid} minRows={2} maxHeight={160} disabled={busy} onChange={(event) => setForm({ ...form, avoid: event.target.value })} className="text-sm" />
        <p id={`${id}-avoid-hint`} className="text-xs text-muted-foreground">{t("bibleStudio.decisions.add.avoidHint")}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="outline" className="[@media(pointer:coarse)]:min-h-11" disabled={busy}>{t("bibleStudio.decisions.add.capture")}</Button>
        <Button type="button" size="sm" className="[@media(pointer:coarse)]:min-h-11" disabled={busy} onClick={() => void submit(true)}><Lock className="h-4 w-4" aria-hidden="true" />{t("bibleStudio.decisions.add.captureLocked")}</Button>
      </div>
    </form>
  );
}

function QuestionsBlock({ questions, busy, onAsk, onAnswer, batch }: { questions: readonly BibleQuestion[]; busy: boolean; batch: DraftBatch; onAsk: (text: string) => Promise<boolean>; onAnswer: (question: BibleQuestion, answer: string, asDecision: boolean) => Promise<boolean> }) {
  const { t } = useTranslation();
  const id = useId();
  const [asking, setAsking] = useState("");
  const [missing, setMissing] = useState(false);
  const askRef = useRef<HTMLInputElement | null>(null);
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
    <div className="space-y-3 border-t pt-4">
      <h4 className="text-sm font-semibold">{t("design.bible.sections.questions")}</h4>
      <p className="max-w-3xl text-sm text-muted-foreground">{t("bibleStudio.questions.intro")}</p>
      {questions.length === 0
        ? <p className="text-sm text-muted-foreground">{t("bibleStudio.questions.empty")}</p>
        : <ul data-bible-questions className="space-y-2">{questions.map((question) => <QuestionRow key={question.id} question={question} busy={busy} batch={batch} onAnswer={onAnswer} />)}</ul>}
      <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void ask(); }}>
        <div className="min-w-0 flex-1 space-y-1">
          <Label htmlFor={`${id}-ask`} className="text-xs font-medium">{t("bibleStudio.questions.askLabel")}</Label>
          <Input ref={askRef} id={`${id}-ask`} value={asking} disabled={busy} aria-invalid={missing || undefined} aria-describedby={missing ? `${id}-ask-missing` : undefined} onChange={(event) => { setAsking(event.target.value); setMissing(false); }} className="h-9 [@media(pointer:coarse)]:h-11" />
        </div>
        <Button type="submit" size="sm" variant="outline" className="[@media(pointer:coarse)]:min-h-11" disabled={busy}>{t("bibleStudio.questions.askSend")}</Button>
        {missing && <p id={`${id}-ask-missing`} role="alert" className="w-full text-xs font-medium text-destructive">{t("bibleStudio.questions.askMissing")}</p>}
      </form>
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
