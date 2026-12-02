import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Clapperboard, GitCompareArrows, Loader2 } from "lucide-react";
import "@/i18n/sandbox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { SandboxDirectorPanel, useSandboxDirector } from "@/components/sandbox/SandboxDirectorPanel";
import { FileText, WRAP, useSandboxErrorText, useUiLanguage } from "@/components/sandbox/sandboxParts";
import { readable, type AlternativeSummary } from "@/sandbox/alternatives";
import { compareAlternatives, type AlternativePair } from "@/sandbox/compare";
import { sandboxActionError } from "@/sandbox/store";
import type { BookEntry } from "@/types/settings";

export interface SandboxCompareProps {
  book: BookEntry;
  branch: string;
  sandboxId: string;
  title: string;
  /** The alternatives of the book: the others are the ones it may be compared with. */
  alternatives: readonly AlternativeSummary[];
  /** The language of the book: the Director writes its reasons in it. */
  language: string;
  /** Changes when the alternative was read again: a comparison shown is read again too. */
  refreshKey: string;
}

const FIELD_CLASS = "h-11 w-full min-w-0 rounded-md border border-field bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 sm:h-9";

function Side({ label, text, own }: { label: string; text: string | null; own: boolean }) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={label} className={own ? "min-w-0 space-y-1 rounded-lg border-l-4 border-primary/60 bg-primary/5 p-3" : "min-w-0 space-y-1 rounded-lg border-l-4 border-muted-foreground/40 bg-muted/40 p-3"}>
      <p className="break-words text-xs font-semibold uppercase tracking-wide">{label}</p>
      {!own && <p className="text-xs italic text-muted-foreground">{t("sandbox.compare.asInBook")}</p>}
      {text === null ? <p className="text-sm italic text-muted-foreground">{t("sandbox.compare.absent")}</p> : <FileText text={text} />}
    </div>
  );
}

/** One file of the two alternatives side by side (one above the other on a phone), and the Director asked to choose between them. */
function PairRow({ book, branch, pair, left, right, language, seed }: { book: BookEntry; branch: string; pair: AlternativePair; left: string; right: string; language: string; seed: string }) {
  const { t } = useTranslation();
  const director = useSandboxDirector({ book, branch, language });
  return (
    <li data-sandbox-pair={pair.path} className="space-y-3 rounded-lg border border-layer bg-background/60 p-3">
      <p className="break-all font-mono text-sm">{pair.path}</p>
      <div className="grid gap-3 md:grid-cols-2">
        <Side label={left} text={pair.left} own={pair.leftOwn} />
        <Side label={right} text={pair.right} own={pair.rightOwn} />
      </div>
      {pair.left !== null && pair.left === pair.right && <p className="text-xs text-muted-foreground">{t("sandbox.compare.same")}</p>}
      {pair.left !== null && pair.right !== null && pair.left !== pair.right && director.state?.status !== "asking" && (
        <Button type="button" size="sm" variant="outline" className={WRAP} onClick={() => director.ask(pair.left!, pair.right!, `${seed}:${pair.path}`)}>
          <Clapperboard aria-hidden="true" />{t("sandbox.director.ask")}
        </Button>
      )}
      {director.state && <SandboxDirectorPanel state={director.state} labels={{ current: left, draft: right }} onRetry={director.retry} onClose={director.close} />}
    </li>
  );
}

/**
 * «Compare with another alternative»: the files either of the two changes, each with the two texts side by side (the one that holds the book's
 * version says so), and the Director asked between them. Nothing is written.
 */
export function SandboxCompare({ book, branch, sandboxId, title, alternatives, language, refreshKey }: SandboxCompareProps) {
  const { t } = useTranslation();
  const uid = useId();
  const ui = useUiLanguage();
  const errorText = useSandboxErrorText();
  const others = alternatives.filter((entry) => entry.id !== sandboxId && readable(entry));
  const [other, setOther] = useState("");
  const [shown, setShown] = useState<{ id: string; pairs: AlternativePair[] } | null>(null);
  const [comparing, setComparing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const compare = async (id: string) => {
    setComparing(true);
    setProblem(null);
    try {
      const pairs = await compareAlternatives(book, branch, sandboxId, id, ui);
      if (alive.current) setShown({ id, pairs });
    } catch (error) {
      if (alive.current) setProblem(errorText(sandboxActionError(error)));
    } finally {
      if (alive.current) setComparing(false);
    }
  };

  // A comparison on screen follows the alternative when it is read again.
  const shownId = shown?.id;
  useEffect(() => {
    if (shownId) void compare(shownId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const otherTitle = shown ? others.find((entry) => entry.id === shown.id)?.manifest?.title ?? shown.id : "";
  return (
    <section aria-labelledby={`${uid}-title`} data-sandbox-compare="" className="space-y-3">
      <div className="space-y-1">
        <h4 id={`${uid}-title`} className="flex items-center gap-2 text-base font-semibold"><GitCompareArrows className="h-4 w-4 text-primary" aria-hidden="true" />{t("sandbox.compare.title")}</h4>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("sandbox.compare.intro")}</p>
      </div>
      {!others.length ? (
        <p className="text-sm text-muted-foreground">{t("sandbox.compare.none")}</p>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <Label htmlFor={`${uid}-other`} className="text-sm font-medium">{t("sandbox.compare.other")}</Label>
            <select id={`${uid}-other`} value={other} className={FIELD_CLASS} onChange={(event) => setOther(event.target.value)}>
              <option value="">{t("sandbox.compare.choose")}</option>
              {others.map((entry) => <option key={entry.id} value={entry.id}>{entry.manifest?.title ?? entry.id}</option>)}
            </select>
          </div>
          <Button type="button" size="sm" variant="outline" className={`${WRAP} sm:shrink-0`} disabled={!other || comparing} onClick={() => void compare(other)}>
            {comparing ? <Loader2 className="animate-spin" aria-hidden="true" /> : <GitCompareArrows aria-hidden="true" />}{comparing ? t("sandbox.compare.comparing") : t("sandbox.compare.run")}
          </Button>
        </div>
      )}
      {problem && <Alert variant="destructive"><AlertDescription className="break-words">{problem}</AlertDescription></Alert>}
      {shown && (shown.pairs.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">{t("sandbox.compare.empty")}</p>
      ) : (
        <ul className="space-y-3">
          {shown.pairs.map((pair) => <PairRow key={pair.path} book={book} branch={branch} pair={pair} left={title} right={otherTitle} language={language} seed={`${sandboxId}:${shown.id}`} />)}
        </ul>
      ))}
    </section>
  );
}

export default SandboxCompare;
