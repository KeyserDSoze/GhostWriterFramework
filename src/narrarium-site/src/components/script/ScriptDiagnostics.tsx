import { useId } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, AlertTriangle, Info } from "lucide-react";
import type { ScriptDiagnostic } from "narrarium/script";
import { Button } from "@/components/ui/button";
import "@/i18n/scriptEditor";

type Translate = ReturnType<typeof useTranslation>["t"];

/** A problem in the words of the interface: its code's translation with its words, or the message of the format when there is none. */
export function scriptDiagnosticText(t: Translate, diagnostic: Pick<ScriptDiagnostic, "code" | "message" | "params">): string {
  return t(`scriptEditor.diagnostics.${diagnostic.code}`, { ...(diagnostic.params ?? {}), defaultValue: diagnostic.message }) as string;
}

const ICONS = { error: AlertCircle, warning: AlertTriangle, info: Info } as const;

/**
 * The problems of a script, by line, each with a button that goes to its line (in the text) or to its block. Errors and warnings are listed; notes
 * (a kind the format does not know, kept as it is) only when there is nothing else.
 */
export function ScriptDiagnosticsList({ diagnostics, onGoTo, id }: { diagnostics: readonly ScriptDiagnostic[]; onGoTo?: (line: number) => void; id?: string }) {
  const { t } = useTranslation();
  const headingId = useId();
  const shown = diagnostics.some((item) => item.severity !== "info") ? diagnostics.filter((item) => item.severity !== "info") : diagnostics;
  if (!shown.length) return null;
  return (
    <section id={id} aria-labelledby={headingId} className="rounded-lg border bg-muted/20 p-3">
      <h3 id={headingId} className="mb-2 text-sm font-semibold">{t("scriptEditor.problems.title")}</h3>
      <ul className="space-y-1.5">
        {shown.map((item, index) => {
          const Icon = ICONS[item.severity];
          return (
            <li key={`${item.line}-${item.code}-${index}`} className="flex flex-wrap items-start gap-2 text-sm">
              <Icon className={item.severity === "error" ? "mt-0.5 h-4 w-4 shrink-0 text-destructive" : item.severity === "warning" ? "mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" : "mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"} aria-hidden />
              <span className="sr-only">{t(`scriptEditor.problems.severity.${item.severity}`)}</span>
              {onGoTo && item.line > 0 ? (
                <Button type="button" variant="link" size="sm" className="h-auto p-0 font-mono text-xs" onClick={() => onGoTo(item.line)} aria-label={t("scriptEditor.problems.goToLine", { line: item.line })}>
                  {t("scriptEditor.problems.line", { line: item.line })}
                </Button>
              ) : item.line > 0 ? (
                <span className="font-mono text-xs">{t("scriptEditor.problems.line", { line: item.line })}</span>
              ) : null}
              <span className="min-w-0 flex-1 break-words">{scriptDiagnosticText(t, item)}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
