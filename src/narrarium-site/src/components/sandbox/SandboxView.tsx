import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Loader2, RefreshCw } from "lucide-react";
import "@/i18n/sandbox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { SandboxCompare } from "@/components/sandbox/SandboxCompare";
import { SandboxEditor } from "@/components/sandbox/SandboxEditor";
import { SandboxFiles } from "@/components/sandbox/SandboxFiles";
import { SandboxIdeas } from "@/components/sandbox/SandboxIdeas";
import { SandboxRuns } from "@/components/sandbox/SandboxRuns";
import { SandboxStatusBadge, WRAP, useSandboxErrorText, useScopeText, useUiLanguage } from "@/components/sandbox/sandboxParts";
import { formatDate } from "@/autopilot/format";
import type { AlternativeSummary } from "@/sandbox/alternatives";
import { loadAlternative, type AlternativeDetail } from "@/sandbox/files";
import { sandboxActionError } from "@/sandbox/store";
import type { BookEntry } from "@/types/settings";

export interface SandboxViewProps {
  book: BookEntry;
  branch: string;
  sandboxId: string;
  /** The language of the book: the language of the editorial runs and of the Director's reasons. */
  language?: string;
  /** The alternatives of the book, as the list read them: the title shown while this one is read, and the others to compare it with. */
  alternatives: readonly AlternativeSummary[];
  /** Changes when the Studio reads the book again: the alternative is read again too. */
  refreshKey?: string;
  onBack: () => void;
  /** The book itself changed: files promoted, ideas imported. */
  onBookChanged?: () => void;
}

/**
 * Inside an alternative: what it is, the files it changes compared with the book (side by side, as a diff, the Director's opinion, the promotion of
 * the chosen ones), a simple editor of its files, its editorial runs, the comparison with another alternative, and its ideas for the book's memory. Everything
 * it writes goes into the alternative, except a promotion and an import, which the author asks for and which write the book.
 */
export function SandboxView({ book, branch, sandboxId, language, alternatives, refreshKey = "", onBack, onBookChanged }: SandboxViewProps) {
  const { t } = useTranslation();
  const uid = useId();
  const ui = useUiLanguage();
  const errorText = useSandboxErrorText();
  const scopeText = useScopeText();
  const [detail, setDetail] = useState<AlternativeDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reads, setReads] = useState(0);
  const [editRequest, setEditRequest] = useState<{ path: string; nonce: number } | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    headingRef.current?.focus();
    return () => { alive.current = false; };
  }, []);

  const sequence = useRef(0);
  const load = useCallback(async () => {
    const reading = ++sequence.current;
    setLoading(true);
    try {
      const next = await loadAlternative(book, branch, sandboxId, ui);
      if (!alive.current || reading !== sequence.current) return;
      setDetail(next);
      setMissing(next === null);
      setProblem(null);
      setReads((count) => count + 1);
    } catch (error) {
      if (!alive.current || reading !== sequence.current) return;
      setProblem(errorText(sandboxActionError(error)));
    } finally {
      if (alive.current && reading === sequence.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, branch, sandboxId, ui]);

  useEffect(() => { void load(); }, [load, refreshKey]);

  const summary = alternatives.find((entry) => entry.id === sandboxId);
  const manifest = detail?.manifest ?? summary?.manifest ?? null;
  const title = manifest?.title || sandboxId;
  const active = detail?.manifest.status === "active";
  const bookLanguage = language || ui;
  const parent = manifest?.parent ? alternatives.find((entry) => entry.id === manifest.parent)?.manifest?.title ?? manifest.parent : null;
  const scope = scopeText(manifest?.scope);
  const readKey = `${refreshKey}|${reads}`;
  const bookChanged = () => onBookChanged?.();

  return (
    <section aria-labelledby={`${uid}-title`} data-sandbox-view={sandboxId} className="min-w-0 space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1.5">
          <h3 id={`${uid}-title`} ref={headingRef} tabIndex={-1} className="break-words rounded text-lg font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{title}</h3>
          {manifest?.description && <p className="max-w-3xl whitespace-pre-wrap break-words text-sm text-muted-foreground">{manifest.description}</p>}
          {manifest && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <SandboxStatusBadge status={manifest.status} />
              <span>{scope ? t("sandbox.item.scope", { scope }) : t("sandbox.item.noScope")}</span>
              <span>{t("sandbox.item.created", { date: formatDate(manifest.createdAt) })}</span>
              {parent && <span>{t("sandbox.item.copyOf", { title: parent })}</span>}
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2 sm:shrink-0">
          <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => void load()}>
            {loading && detail ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}{t("sandbox.section.refresh")}
          </Button>
          <Button type="button" size="sm" variant="outline" className={WRAP} onClick={onBack}><ArrowLeft aria-hidden="true" />{t("sandbox.view.back")}</Button>
        </div>
      </div>

      {detail && !active && <p data-sandbox-set-aside="" className="max-w-3xl rounded-lg border border-layer bg-muted/40 p-3 text-sm font-medium">{t("sandbox.view.setAside", { status: t(`sandbox.status.${detail.manifest.status}`).toLocaleLowerCase() })}</p>}

      {problem && (
        <Alert variant="destructive">
          <AlertDescription className="space-y-2">
            <p className="break-words">{t("sandbox.view.loadFailed", { detail: problem })}</p>
            <Button type="button" size="sm" variant="outline" className="text-foreground" onClick={() => void load()}>{t("sandbox.view.retry")}</Button>
          </AlertDescription>
        </Alert>
      )}
      {missing && <p role="status" className="text-sm font-medium">{t("sandbox.view.missing")}</p>}
      {!detail && loading && !problem && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("sandbox.view.loading")}</p>}

      {detail && (
        <>
          <SandboxFiles
            book={book}
            branch={branch}
            sandboxId={sandboxId}
            title={title}
            entries={detail.entries}
            active={active}
            language={bookLanguage}
            onEdit={(path) => setEditRequest((now) => ({ path, nonce: (now?.nonce ?? 0) + 1 }))}
            onReload={load}
            onBookChanged={bookChanged}
          />
          <SandboxEditor book={book} branch={branch} sandboxId={sandboxId} active={active} request={editRequest} refreshKey={readKey} onSaved={() => void load()} />
          <SandboxRuns book={book} branch={branch} sandboxId={sandboxId} active={active} {...(language ? { language } : {})} runs={detail.usage?.runs ?? null} onChanged={() => void load()} />
          <SandboxCompare book={book} branch={branch} sandboxId={sandboxId} title={title} alternatives={alternatives} language={bookLanguage} refreshKey={readKey} />
          <SandboxIdeas book={book} branch={branch} sandboxId={sandboxId} refreshKey={readKey} onBookChanged={bookChanged} />
        </>
      )}
    </section>
  );
}

export default SandboxView;
