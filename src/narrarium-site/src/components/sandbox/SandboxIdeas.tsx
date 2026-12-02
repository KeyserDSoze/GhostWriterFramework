import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, Lightbulb, Loader2 } from "lucide-react";
import type { SandboxIdeaRefusal } from "narrarium-engine";
import "@/i18n/sandbox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { WRAP, useSandboxErrorText, useUiLanguage } from "@/components/sandbox/sandboxParts";
import { importAlternativeIdeas, loadAlternativeIdeas, type AlternativeIdea } from "@/sandbox/ideas";
import { sandboxActionError } from "@/sandbox/store";
import type { BookEntry } from "@/types/settings";

export interface SandboxIdeasProps {
  book: BookEntry;
  branch: string;
  sandboxId: string;
  /** Changes when the alternative was read again: the ideas shown are read again too. */
  refreshKey: string;
  /** Ideas went into the book's memory. */
  onBookChanged: () => void;
}

type Outcome = { kind: "imported"; count: number; refused: SandboxIdeaRefusal[] } | { kind: "error"; text: string };

/**
 * «Ideas of this alternative»: what its own memory holds that the book's does not (read on request), each with who proposed it and where it stands
 * here; the chosen ones are copied into the book's memory by the engine, as proposals that say where they come from, and the others stay here.
 */
export function SandboxIdeas({ book, branch, sandboxId, refreshKey, onBookChanged }: SandboxIdeasProps) {
  const { t } = useTranslation();
  const uid = useId();
  const ui = useUiLanguage();
  const errorText = useSandboxErrorText();
  const [ideas, setIdeas] = useState<{ ideas: AlternativeIdea[]; inBook: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const load = async () => {
    setLoading(true);
    setProblem(null);
    try {
      const loaded = await loadAlternativeIdeas(book, branch, sandboxId, ui);
      if (!alive.current) return;
      setIdeas(loaded);
      setChosen((now) => now.filter((id) => loaded.ideas.some((idea) => idea.id === id)));
    } catch (error) {
      if (alive.current) setProblem(t("sandbox.ideas.loadFailed", { detail: errorText(sandboxActionError(error)) }));
    } finally {
      if (alive.current) setLoading(false);
    }
  };

  const shown = ideas !== null;
  useEffect(() => {
    if (shown) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const importChosen = async () => {
    if (!chosen.length || importing) return;
    setImporting(true);
    setOutcome(null);
    try {
      const result = await importAlternativeIdeas(book, branch, sandboxId, chosen, ui);
      if (!alive.current) return;
      setOutcome({ kind: "imported", count: result.imported.length, refused: result.refused });
      setChosen([]);
      if (result.imported.length) onBookChanged();
      await load();
    } catch (error) {
      if (alive.current) setOutcome({ kind: "error", text: errorText(sandboxActionError(error)) });
    } finally {
      if (alive.current) setImporting(false);
    }
  };

  return (
    <section aria-labelledby={`${uid}-title`} data-sandbox-ideas="" className="space-y-3">
      <div className="space-y-1">
        <h4 id={`${uid}-title`} className="flex items-center gap-2 text-base font-semibold"><Lightbulb className="h-4 w-4 text-primary" aria-hidden="true" />{t("sandbox.ideas.title")}</h4>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("sandbox.ideas.intro")}</p>
      </div>
      {!ideas && (
        <Button type="button" size="sm" variant="outline" className={WRAP} disabled={loading} onClick={() => void load()}>
          {loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Lightbulb aria-hidden="true" />}{loading ? t("sandbox.ideas.loading") : t("sandbox.ideas.load")}
        </Button>
      )}
      {problem && <Alert variant="destructive"><AlertDescription className="break-words">{problem}</AlertDescription></Alert>}
      {ideas && (
        <div className="space-y-2">
          {!ideas.ideas.length ? (
            <p className="text-sm text-muted-foreground">{t("sandbox.ideas.empty")}</p>
          ) : (
            <ul aria-label={t("sandbox.ideas.list")} className="space-y-2">
              {ideas.ideas.map((idea, index) => {
                const id = `${uid}-idea-${index}`;
                return (
                  <li key={idea.id} data-sandbox-idea={idea.id} className="flex items-start gap-2 rounded-lg border border-layer bg-background/60 p-3 text-sm">
                    <input
                      id={id}
                      type="checkbox"
                      className="mt-0.5 h-5 w-5 shrink-0 accent-primary disabled:cursor-not-allowed"
                      checked={chosen.includes(idea.id)}
                      disabled={importing}
                      aria-describedby={`${id}-about`}
                      onChange={(event) => setChosen((now) => (event.target.checked ? [...now.filter((entry) => entry !== idea.id), idea.id] : now.filter((entry) => entry !== idea.id)))}
                    />
                    <div className="min-w-0 space-y-0.5">
                      <label htmlFor={id} className="cursor-pointer break-words font-medium">{idea.title}</label>
                      <div id={`${id}-about`} className="space-y-0.5">
                        <p className="break-words">{idea.idea}</p>
                        {idea.why && <p className="break-words text-xs text-muted-foreground">{idea.why}</p>}
                        <p className="text-xs text-muted-foreground">{t("sandbox.ideas.by", { name: idea.by })} · {t("sandbox.ideas.statusLabel", { status: t(`sandbox.ideas.status.${idea.status}`, { defaultValue: idea.status }) })}</p>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {ideas.inBook > 0 && <p className="text-xs text-muted-foreground">{t("sandbox.ideas.inBook", { count: ideas.inBook })}</p>}
          {ideas.ideas.length > 0 && (
            <Button type="button" size="sm" className={WRAP} disabled={!chosen.length || importing} onClick={() => void importChosen()}>
              {importing ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Download aria-hidden="true" />}{importing ? t("sandbox.ideas.importing") : t("sandbox.ideas.import", { count: chosen.length })}
            </Button>
          )}
        </div>
      )}
      {outcome?.kind === "error" ? (
        <Alert variant="destructive"><AlertDescription className="break-words">{outcome.text}</AlertDescription></Alert>
      ) : (
        <div role="status" className={outcome ? "space-y-1 text-sm" : "sr-only"}>
          {outcome?.kind === "imported" && (
            <>
              <p className="font-medium">{t("sandbox.ideas.imported", { count: outcome.count })}</p>
              {outcome.refused.length > 0 && (
                <>
                  <p>{t("sandbox.ideas.refused")}</p>
                  <ul className="list-disc space-y-0.5 pl-5">
                    {outcome.refused.map((refusal) => <li key={refusal.id} className="break-words">{refusal.message}</li>)}
                  </ul>
                </>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

export default SandboxIdeas;
