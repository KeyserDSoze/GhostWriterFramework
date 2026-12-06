import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, NotebookPen, Pencil, Power, PowerOff, TriangleAlert } from "lucide-react";
import { instructionConflictText, instructionsFor, isBookConflictError, type InstructionConflict, type InstructionScope, type InstructionTarget, type UnitInstruction } from "narrarium-engine";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { BookUnits } from "@/environment/useBookUnits";
import "@/i18n/environments";

export interface UnitInstructionsProps {
  units: Pick<BookUnits, "instructions" | "instructionsProblem" | "saveInstruction" | "setInstructionStatus" | "loaded">;
  /** The work the unit is: what applies to it (its own instructions and those it inherits). */
  target: InstructionTarget;
  /** The instructions the author edits here: the scopes offered and the unit they name (none for the book's). */
  own: { scopes: readonly InstructionScope[]; target?: string; chapterNumber?: number };
  /** How a person names the unit (in the heading of the panel, and the label saved with an instruction). */
  label: string;
  /** The heading of the panel when it is not «Persistent instructions for» the unit. */
  title?: string;
  /** Opened at first (default closed: the panel says how many instructions apply). */
  defaultOpen?: boolean;
}

/**
 * The author's persistent instructions of a unit (mandate 2 §10), where the unit is edited by hand: the ones of the unit (add, edit, disable, enable) and
 * the ones it inherits from the book or the chapter (shown, edited where they belong). An instruction that meets a locked decision is saved only when the
 * author confirms it, told that the lock still wins.
 */
export function UnitInstructionsPanel({ units, target, own, label, title, defaultOpen = false }: UnitInstructionsProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const applying = useMemo(() => instructionsFor(units.instructions, target), [units.instructions, target]);
  const isOwn = (item: Pick<UnitInstruction, "scope" | "target">) => own.scopes.includes(item.scope) && (item.target ?? "") === (own.target ?? "");
  const mine = units.instructions.instructions.filter(isOwn);
  const inherited = applying.filter((item) => !isOwn(item));
  const [editing, setEditing] = useState<{ id?: string; scope: InstructionScope; text: string } | null>(null);
  const [conflicts, setConflicts] = useState<InstructionConflict[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const activeCount = mine.filter((item) => item.status === "active").length + inherited.length;

  const save = async (confirmLocks?: string[]) => {
    if (!editing) return;
    if (!editing.text.trim()) {
      setMessage({ tone: "error", text: t("environments.instructions.empty") });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const result = await units.saveInstruction({
        ...(editing.id ? { id: editing.id } : {}),
        scope: editing.scope,
        ...(own.target ? { target: own.target } : {}),
        label,
        text: editing.text,
        ...(own.chapterNumber !== undefined ? { chapterNumber: own.chapterNumber } : {}),
        ...(confirmLocks ? { confirmLocks } : {}),
      });
      if (result?.status === "conflict") {
        setConflicts(result.conflicts);
      } else {
        setConflicts(null);
        setEditing(null);
        setMessage({ tone: "ok", text: t("environments.instructions.saved") });
      }
    } catch (error) {
      setMessage({ tone: "error", text: `${t("environments.instructions.failed")} ${isBookConflictError(error) ? "" : error instanceof Error ? error.message : String(error)}`.trim() });
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (item: UnitInstruction) => {
    setBusy(true);
    setMessage(null);
    try {
      await units.setInstructionStatus(item.id, item.status === "active" ? "disabled" : "active");
    } catch (error) {
      setMessage({ tone: "error", text: `${t("environments.instructions.failed")} ${error instanceof Error ? error.message : String(error)}` });
    } finally {
      setBusy(false);
    }
  };

  const scopeName = (scope: InstructionScope) => t(`environments.instructions.scope.${scope}`);
  return (
    <details className="group rounded-xl border border-layer bg-background/60 p-3 text-sm" open={defaultOpen || undefined} data-unit-instructions={own.target ?? "book"}>
      <summary className="flex cursor-pointer list-none items-center gap-2 font-medium [@media(pointer:coarse)]:min-h-11">
        <NotebookPen className="h-4 w-4 text-primary" aria-hidden="true" />
        <span className="min-w-0 flex-1">{title ?? t("environments.instructions.titleFor", { unit: label })}</span>
        <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground"><span aria-hidden="true">{activeCount}</span><span className="sr-only">{t("environments.instructions.active", { count: activeCount })}</span></span>
      </summary>
      <div className="mt-3 space-y-3">
        <p className="text-xs text-muted-foreground">{t("environments.instructions.intro")}</p>
        {units.instructionsProblem && <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive"><TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />{t("environments.instructions.unreadable", { problem: units.instructionsProblem })}</p>}
        {inherited.length > 0 && (
          <ul className="space-y-1.5" aria-label={t("environments.instructions.title")}>
            {inherited.map((item) => (
              <li key={item.id} className="rounded-lg border border-dashed px-2.5 py-1.5" data-instruction={item.id} data-inherited="true">
                <span className="block text-xs text-muted-foreground">{t("environments.instructions.inherited", { scope: item.label ? `${scopeName(item.scope)} · ${item.label}` : scopeName(item.scope) })}</span>
                <span className="whitespace-pre-wrap break-words">{item.text}</span>
              </li>
            ))}
          </ul>
        )}
        {mine.length === 0 && inherited.length === 0 && <p className="text-xs text-muted-foreground">{t("environments.instructions.none")}</p>}
        {mine.length > 0 && (
          <ul className="space-y-1.5">
            {mine.map((item) => (
              <li key={item.id} className="flex flex-col gap-1 rounded-lg border px-2.5 py-1.5 sm:flex-row sm:items-start" data-instruction={item.id} data-status={item.status}>
                <div className="min-w-0 flex-1">
                  <span className="block text-xs text-muted-foreground">
                    {scopeName(item.scope)} · {t("environments.instructions.version", { rev: item.rev })} · {t(`environments.instructions.by.${item.by}`)}
                    {item.status === "disabled" ? ` · ${t("environments.instructions.disabled")}` : ""}
                  </span>
                  <span className={item.status === "disabled" ? "whitespace-pre-wrap break-words text-muted-foreground line-through" : "whitespace-pre-wrap break-words"}>{item.text}</span>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label={t("environments.instructions.editLabel", { id: item.id })} onClick={() => { setEditing({ id: item.id, scope: item.scope, text: item.text }); setConflicts(null); }}><Pencil className="h-3.5 w-3.5" aria-hidden="true" />{t("environments.instructions.edit")}</Button>
                  <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label={t(item.status === "active" ? "environments.instructions.disableLabel" : "environments.instructions.enableLabel", { id: item.id })} onClick={() => void toggle(item)}>
                    {item.status === "active" ? <PowerOff className="h-3.5 w-3.5" aria-hidden="true" /> : <Power className="h-3.5 w-3.5" aria-hidden="true" />}
                    {t(item.status === "active" ? "environments.instructions.disable" : "environments.instructions.enable")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {editing ? (
          <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void save(); }}>
            {own.scopes.length > 1 && (
              <div className="space-y-1">
                <Label htmlFor={`${id}-scope`} className="text-xs">{t("environments.instructions.scopeLabel")}</Label>
                <select id={`${id}-scope`} value={editing.scope} onChange={(event) => setEditing({ ...editing, scope: event.target.value as InstructionScope })} className="h-9 w-full rounded-md border border-field bg-background px-2 text-sm">
                  {own.scopes.map((scope) => <option key={scope} value={scope}>{scopeName(scope)}</option>)}
                </select>
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor={`${id}-text`} className="text-xs">{t("environments.instructions.textLabel")}</Label>
              <Textarea id={`${id}-text`} value={editing.text} rows={3} placeholder={t("environments.instructions.placeholder")} onChange={(event) => { setEditing({ ...editing, text: event.target.value }); setConflicts(null); }} />
            </div>
            {conflicts && conflicts.length > 0 && (
              <div role="alert" className="space-y-1 rounded-lg border border-amber-500/50 bg-amber-500/10 p-2 text-xs">
                <p className="font-semibold">{t("environments.instructions.conflictTitle")}</p>
                <ul className="list-disc space-y-0.5 pl-4">{conflicts.map((conflict, index) => <li key={`${conflict.decision.id}-${conflict.kind}-${index}`}>{instructionConflictText(conflict, i18n.language)}</li>)}</ul>
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void save([...new Set(conflicts.map((conflict) => conflict.decision.id))])}>{t("environments.instructions.conflictConfirm")}</Button>
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => { setEditing(null); setConflicts(null); }}>{t("environments.instructions.cancel")}</Button>
              <Button type="submit" size="sm" disabled={busy || !units.loaded || Boolean(units.instructionsProblem)}>{busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}{t("environments.instructions.save")}</Button>
            </div>
          </form>
        ) : (
          <Button type="button" size="sm" variant="outline" aria-label={t("environments.instructions.addFor", { unit: label })} disabled={busy || !units.loaded || Boolean(units.instructionsProblem)} onClick={() => { setEditing({ scope: own.scopes[0], text: "" }); setConflicts(null); setMessage(null); }}>{t("environments.instructions.add")}</Button>
        )}
        <p aria-live="polite" className={message?.tone === "error" ? "text-xs text-destructive empty:hidden" : "text-xs text-muted-foreground empty:hidden"}>{message?.text ?? ""}</p>
      </div>
    </details>
  );
}
