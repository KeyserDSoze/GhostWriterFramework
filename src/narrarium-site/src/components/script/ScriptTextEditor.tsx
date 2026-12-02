import { forwardRef, useId, useImperativeHandle, useRef } from "react";
import { useTranslation } from "react-i18next";
import "@/i18n/scriptEditor";

/** What the text mode can be asked to do from outside: select a line (a problem's). */
export interface ScriptTextEditorHandle {
  goToLine(line: number): void;
}

/**
 * The text of a script, edited as it is written: the same document as the blocks (switching keeps everything), in a monospaced area that keeps tabs,
 * spaces and every character. Its problems are described next to it (`aria-describedby`).
 */
export const ScriptTextEditor = forwardRef<ScriptTextEditorHandle, { value: string; onChange: (text: string) => void; readOnly?: boolean; describedBy?: string; label?: string }>(
  function ScriptTextEditor({ value, onChange, readOnly, describedBy, label }, ref) {
    const { t } = useTranslation();
    const id = useId();
    const hintId = useId();
    const area = useRef<HTMLTextAreaElement | null>(null);
    useImperativeHandle(ref, () => ({
      goToLine(line: number) {
        const node = area.current;
        if (!node) return;
        const lines = node.value.split("\n");
        const index = Math.min(Math.max(line, 1), lines.length) - 1;
        const start = lines.slice(0, index).reduce((total, text) => total + text.length + 1, 0);
        node.focus();
        node.setSelectionRange(start, start + lines[index].replace(/\r$/, "").length);
        const lineHeight = Number.parseFloat(getComputedStyle(node).lineHeight) || 20;
        node.scrollTop = Math.max(0, index * lineHeight - node.clientHeight / 2);
      },
    }), []);
    return (
      <div className="space-y-1.5">
        <label htmlFor={id} className="text-sm font-medium">{label ?? t("scriptEditor.text.label")}</label>
        <p id={hintId} className="text-xs text-muted-foreground">{t("scriptEditor.text.hint")}</p>
        <textarea
          ref={area}
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          readOnly={readOnly}
          spellCheck={false}
          wrap="off"
          aria-describedby={[hintId, describedBy].filter(Boolean).join(" ")}
          className="min-h-[50vh] w-full resize-y rounded-md border border-field bg-background px-3 py-2 font-mono text-sm leading-6 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          style={{ tabSize: 2 }}
        />
      </div>
    );
  },
);
