import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronUp, Clapperboard, FileDiff as FileDiffIcon, GitMerge, Loader2, PenLine, RotateCcw, Upload } from "lucide-react";
import type { SandboxDiffEntry, SandboxPromotionRefusal } from "narrarium-engine";
import "@/i18n/sandbox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FileDiff } from "@/components/diff/DiffView";
import { SandboxDirectorPanel, useSandboxDirector } from "@/components/sandbox/SandboxDirectorPanel";
import { FileText, WRAP, useSandboxErrorText, useUiLanguage } from "@/components/sandbox/sandboxParts";
import { keepAlternativeVersion, loadFilePair, promoteAlternativeFiles, type FilePair, type PromotionApproval } from "@/sandbox/files";
import { sandboxActionError } from "@/sandbox/store";
import type { BookEntry } from "@/types/settings";

export interface SandboxFilesProps {
  book: BookEntry;
  branch: string;
  sandboxId: string;
  /** The title of the alternative: how its version is called next to the book's. */
  title: string;
  /** The engine's diff of the alternative against the book now. */
  entries: readonly SandboxDiffEntry[];
  /** The alternative is active: its files can be promoted and edited. */
  active: boolean;
  /** The language of the book: the Director writes its reasons in it. */
  language: string;
  /** Opens a file of the alternative in the editor. */
  onEdit: (path: string) => void;
  /** The alternative changed: read it again. */
  onReload: () => Promise<void>;
  /** The book itself changed (files promoted). */
  onBookChanged: () => void;
}

type Outcome =
  | { kind: "done"; count: number }
  /** `approvals`: what the author already approved for this choice (kept when it is promoted again). */
  | { kind: "refused"; refused: SandboxPromotionRefusal[]; paths: string[]; approvals: PromotionApproval[] }
  | { kind: "error"; text: string; reload: boolean };

const KIND = { added: "sandbox.files.kind.added", changed: "sandbox.files.kind.changed", deleted: "sandbox.files.kind.deleted" } as const;
/** The refusals of the engine the author may lift with an approval, and the approval each one asks. */
const APPROVAL_OF: Readonly<Record<string, PromotionApproval>> = { delete_unapproved: "delete", frozen_chapter: "frozen", frozen_record: "frozen" };

/** The two versions of a file, side by side on a wide screen and one above the other on a phone, their differences on request, and the Director. */
function FileDetail({ book, branch, sandboxId, title, entry, language, id }: { book: BookEntry; branch: string; sandboxId: string; title: string; entry: SandboxDiffEntry; language: string; id: string }) {
  const { t } = useTranslation();
  const ui = useUiLanguage();
  const [pair, setPair] = useState<FilePair | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [diff, setDiff] = useState(false);
  const director = useSandboxDirector({ book, branch, language });
  useEffect(() => {
    let alive = true;
    setPair(null);
    setProblem(null);
    loadFilePair(book, branch, sandboxId, entry.path, ui).then(
      (loaded) => { if (alive) setPair(loaded); },
      (error: unknown) => { if (alive) setProblem(error instanceof Error ? error.message : String(error)); },
    );
    return () => { alive = false; };
    // The two versions are read again when either changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, branch, sandboxId, entry.path, entry.activeHash, entry.sandboxHash]);

  if (problem) return <p id={id} className="mt-3 break-words text-sm text-destructive">{t("sandbox.files.readFailed", { detail: problem })}</p>;
  if (!pair) return <p id={id} className="mt-3 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("sandbox.files.loading")}</p>;
  const labels = { current: t("sandbox.director.book"), draft: t("sandbox.director.alternative", { title }) };
  return (
    <div id={id} className="mt-3 space-y-3">
      <div className="grid gap-3 md:grid-cols-2">
        <div role="group" aria-label={t("sandbox.files.bookSide")} data-version="book" className="min-w-0 space-y-1 rounded-lg border-l-4 border-muted-foreground/40 bg-muted/40 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("sandbox.files.bookSide")}</p>
          {pair.book === null ? <p className="text-sm italic text-muted-foreground">{t("sandbox.files.notInBook")}</p> : <FileText text={pair.book} />}
        </div>
        <div role="group" aria-label={t("sandbox.files.alternativeSide")} data-version="alternative" className="min-w-0 space-y-1 rounded-lg border-l-4 border-primary/60 bg-primary/5 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">{t("sandbox.files.alternativeSide")}</p>
          {pair.alternative === null ? <p className="text-sm italic text-muted-foreground">{t("sandbox.files.deletedHere")}</p> : <FileText text={pair.alternative} />}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" className={WRAP} aria-expanded={diff} onClick={() => setDiff((now) => !now)}>
          <FileDiffIcon aria-hidden="true" />{diff ? t("sandbox.files.hideDiff") : t("sandbox.files.diff")}
        </Button>
        {pair.book !== null && pair.alternative !== null && director.state?.status !== "asking" && (
          <Button type="button" size="sm" variant="outline" className={WRAP} onClick={() => director.ask(pair.book!, pair.alternative!, `${sandboxId}:${entry.path}:${entry.activeHash ?? ""}:${entry.sandboxHash ?? ""}`)}>
            <Clapperboard aria-hidden="true" />{t("sandbox.director.ask")}
          </Button>
        )}
      </div>
      {diff && (
        <div role="group" aria-label={t("sandbox.files.diffLabel")} className="min-w-0 space-y-1">
          <p className="text-xs text-muted-foreground">{t("sandbox.files.diffLabel")}</p>
          <FileDiff previous={pair.book ?? ""} next={pair.alternative ?? ""} className="max-h-96" />
        </div>
      )}
      {director.state && <SandboxDirectorPanel state={director.state} labels={labels} onRetry={director.retry} onClose={director.close} />}
    </div>
  );
}

/**
 * «What it changes in the book»: every file the alternative holds differently from the book now (the engine's diff), with what promoting it would do
 * (create, change, delete), whether the book changed it meanwhile, and the alternative's own work that never goes into the book, with the reason. A
 * file opens on its two versions; the chosen files are promoted after a summary — all of them in one commit, or none, each refusal with its reason —
 * and a file the book changed meanwhile can be kept as the alternative has it, then promoted again.
 */
export function SandboxFiles({ book, branch, sandboxId, title, entries, active, language, onEdit, onReload, onBookChanged }: SandboxFilesProps) {
  const { t } = useTranslation();
  const uid = useId();
  const ui = useUiLanguage();
  const errorText = useSandboxErrorText();
  const [chosen, setChosen] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [close, setClose] = useState(false);
  const [busy, setBusy] = useState<"promote" | "keep" | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [focusOutcome, setFocusOutcome] = useState(false);
  const outcomeRef = useRef<HTMLDivElement | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    if (!focusOutcome) return;
    outcomeRef.current?.focus();
    setFocusOutcome(false);
  }, [focusOutcome]);

  const byPath = useMemo(() => new Map(entries.map((entry) => [entry.path, entry])), [entries]);
  // A file that is no longer a difference (promoted, or changed back) is no longer chosen.
  useEffect(() => {
    setChosen((now) => now.filter((path) => byPath.get(path)?.promotable === true));
  }, [byPath]);
  const bookFiles = entries.filter((entry) => entry.promotable);
  const own = entries.filter((entry) => !entry.promotable);
  const kindOf = (path: string) => {
    const entry = byPath.get(path);
    return entry ? t(KIND[entry.kind]) : "";
  };

  const promote = async (paths: string[], approvals: PromotionApproval[] = []) => {
    setBusy("promote");
    setAsking(false);
    setOutcome(null);
    try {
      const result = await promoteAlternativeFiles(book, branch, sandboxId, paths, { close, language: ui, approvals });
      if (!alive.current) return;
      if (result.status === "promoted") {
        setChosen([]);
        setClose(false);
        setOutcome({ kind: "done", count: result.promoted.length });
        onBookChanged();
        await onReload();
      } else if (result.status === "refused") {
        setOutcome({ kind: "refused", refused: result.refused, paths, approvals });
      } else {
        setOutcome({ kind: "error", text: result.message ?? t("sandbox.promote.failed", { detail: result.status }), reload: result.status === "conflict" });
      }
    } catch (error) {
      const kind = sandboxActionError(error);
      if (alive.current) setOutcome({ kind: "error", text: t("sandbox.promote.failed", { detail: errorText(kind) }), reload: kind.kind === "conflict" });
    } finally {
      if (alive.current) {
        setBusy(null);
        setFocusOutcome(true);
      }
    }
  };

  /** «Keep the alternative's version over the book's current one»: the engine's rebase of that file, then the same choice promoted again. */
  const keepAndPromote = async (path: string, paths: string[], approvals: PromotionApproval[]) => {
    setBusy("keep");
    try {
      await keepAlternativeVersion(book, branch, sandboxId, path, ui);
    } catch (error) {
      if (alive.current) {
        const kind = sandboxActionError(error);
        setOutcome({ kind: "error", text: errorText(kind), reload: kind.kind === "conflict" });
        setBusy(null);
        setFocusOutcome(true);
      }
      return;
    }
    await promote(paths, approvals);
  };

  const toggle = (path: string, on: boolean) => setChosen((now) => (on ? [...now.filter((entry) => entry !== path), path] : now.filter((entry) => entry !== path)));

  const row = (entry: SandboxDiffEntry, index: number) => {
    const id = `${uid}-file-${index}`;
    const open = expanded === entry.path;
    const about = [t(KIND[entry.kind]), entry.promotable && entry.conflict ? t("sandbox.files.conflict") : "", entry.reserved ? t(`sandbox.files.reserved.${entry.reserved}`) : ""].filter(Boolean).join(" · ");
    return (
      <li key={entry.path} data-sandbox-file={entry.path} data-kind={entry.kind} {...(entry.conflict && entry.promotable ? { "data-conflict": "" } : {})} className="rounded-lg border border-layer bg-background/60 p-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-2">
            <input
              id={id}
              type="checkbox"
              className="mt-0.5 h-5 w-5 shrink-0 accent-primary disabled:cursor-not-allowed"
              checked={chosen.includes(entry.path)}
              disabled={!entry.promotable || !active || busy !== null}
              aria-describedby={`${id}-about`}
              onChange={(event) => toggle(entry.path, event.target.checked)}
            />
            <div className="min-w-0">
              <label htmlFor={id} className="break-all font-mono text-sm">{entry.path}</label>
              <p id={`${id}-about`} className={entry.conflict && entry.promotable ? "text-xs font-medium" : "text-xs text-muted-foreground"}>{about}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 sm:shrink-0 sm:justify-end">
            <Button type="button" size="sm" variant="ghost" aria-expanded={open} aria-controls={`${id}-detail`} aria-label={t("sandbox.item.named", { action: open ? t("sandbox.files.hide") : t("sandbox.files.show"), title: entry.path })} onClick={() => setExpanded((now) => (now === entry.path ? null : entry.path))}>
              {open ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}{open ? t("sandbox.files.hide") : t("sandbox.files.show")}
            </Button>
            {entry.promotable && entry.kind !== "deleted" && active && (
              <Button type="button" size="sm" variant="ghost" className={WRAP} aria-label={t("sandbox.item.named", { action: t("sandbox.files.edit"), title: entry.path })} onClick={() => onEdit(entry.path)}>
                <PenLine aria-hidden="true" />{t("sandbox.files.edit")}
              </Button>
            )}
          </div>
        </div>
        {open && <FileDetail book={book} branch={branch} sandboxId={sandboxId} title={title} entry={entry} language={language} id={`${id}-detail`} />}
      </li>
    );
  };

  return (
    <section aria-labelledby={`${uid}-title`} data-sandbox-files="" className="space-y-3">
      <div className="space-y-1">
        <h4 id={`${uid}-title`} className="text-base font-semibold">{t("sandbox.files.title")}</h4>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("sandbox.files.intro")}</p>
      </div>
      {!entries.length ? (
        <p className="text-sm text-muted-foreground">{t("sandbox.files.empty")}</p>
      ) : (
        <>
          {bookFiles.length > 0 && <ul aria-label={t("sandbox.files.title")} className="space-y-2">{bookFiles.map(row)}</ul>}
          {own.length > 0 && <ul aria-label={t("sandbox.files.own")} className="space-y-2">{own.map((entry, index) => row(entry, bookFiles.length + index))}</ul>}
        </>
      )}

      {bookFiles.length > 0 && (
        <div className="space-y-2">
          <Button type="button" size="sm" className={WRAP} disabled={!chosen.length || !active || busy !== null} aria-describedby={!active ? `${uid}-inactive` : undefined} onClick={() => { setOutcome(null); setAsking(true); }}>
            {busy === "promote" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Upload aria-hidden="true" />}{busy === "promote" ? t("sandbox.promote.promoting") : t("sandbox.promote.choose", { count: chosen.length })}
          </Button>
          {!active && <p id={`${uid}-inactive`} className="text-xs text-muted-foreground">{t("sandbox.promote.inactive")}</p>}
          {asking && chosen.length > 0 && (
            <div role="group" aria-labelledby={`${uid}-summary`} className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
              <p id={`${uid}-summary`} className="text-sm font-medium">{t("sandbox.promote.summary", { count: chosen.length })}</p>
              <ul className="list-disc space-y-0.5 pl-5 text-sm">
                {chosen.map((path) => <li key={path} className="break-all"><code>{path}</code> · {kindOf(path)}</li>)}
              </ul>
              <div className="flex min-h-11 items-start gap-2 text-sm">
                <input id={`${uid}-close`} type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-primary" checked={close} onChange={(event) => setClose(event.target.checked)} />
                <label htmlFor={`${uid}-close`} className="cursor-pointer">{t("sandbox.promote.close")}</label>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" className={WRAP} disabled={busy !== null} onClick={() => void promote([...chosen])}><GitMerge aria-hidden="true" />{t("sandbox.promote.confirm")}</Button>
                <Button type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={() => setAsking(false)}>{t("sandbox.promote.cancel")}</Button>
              </div>
            </div>
          )}
        </div>
      )}

      <div ref={outcomeRef} tabIndex={-1} className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {outcome?.kind === "refused" ? (
          <Alert variant="destructive" data-sandbox-promotion="refused">
            <AlertDescription className="space-y-2">
              <p className="font-medium">{t("sandbox.promote.refused")}</p>
              <ul className="space-y-2">
                {outcome.refused.map((refusal, index) => (
                  <li key={`${refusal.path ?? ""}-${refusal.code}-${index}`} data-refused-path={refusal.path ?? ""} className="space-y-1">
                    <p className="break-words">{refusal.path && <code className="break-all">{refusal.path}</code>}{refusal.path ? ": " : ""}{refusal.message}</p>
                    {refusal.code === "conflict" && refusal.path && active && (
                      <Button type="button" size="sm" variant="outline" className={`${WRAP} text-foreground`} disabled={busy !== null} onClick={() => void keepAndPromote(refusal.path!, outcome.paths, outcome.approvals)}>
                        {busy === "keep" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <GitMerge aria-hidden="true" />}{busy === "keep" ? t("sandbox.promote.keeping") : t("sandbox.files.keepAlternative")}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              {active && (["delete", "frozen"] as const).filter((scope) => outcome.refused.some((refusal) => APPROVAL_OF[refusal.code] === scope)).map((scope) => (
                <Button key={scope} type="button" size="sm" variant="outline" data-sandbox-approve={scope} className={`${WRAP} text-foreground`} disabled={busy !== null} onClick={() => void promote(outcome.paths, [...outcome.approvals, scope])}>
                  <GitMerge aria-hidden="true" />{t(scope === "delete" ? "sandbox.promote.approveDelete" : "sandbox.promote.approveFrozen")}
                </Button>
              ))}
            </AlertDescription>
          </Alert>
        ) : outcome?.kind === "error" ? (
          <Alert variant="destructive" data-sandbox-promotion="error">
            <AlertDescription className="space-y-2">
              <p className="break-words">{outcome.text}</p>
              {outcome.reload && <Button type="button" size="sm" variant="outline" className="text-foreground" onClick={() => { setOutcome(null); void onReload(); }}><RotateCcw aria-hidden="true" />{t("sandbox.outcome.reload")}</Button>}
            </AlertDescription>
          </Alert>
        ) : (
          <p role="status" data-sandbox-promotion={outcome?.kind ?? ""} className={outcome ? "text-sm font-medium" : "sr-only"}>{outcome?.kind === "done" ? t("sandbox.promote.done", { count: outcome.count }) : ""}</p>
        )}
      </div>
    </section>
  );
}

export default SandboxFiles;
