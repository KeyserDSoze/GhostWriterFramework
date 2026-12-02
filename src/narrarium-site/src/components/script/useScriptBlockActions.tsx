import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Clapperboard, HelpCircle, Loader2, Users, Wand2 } from "lucide-react";
import { printScriptDocument, scriptAttr, type ScriptNode } from "narrarium/script";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ScriptBlockAction } from "@/components/script/ScriptBlockMenu";
import type { ScriptEditorApi } from "@/components/script/useScriptDocument";
import { askAboutBlock, askAboutScripts, type ScriptingHost } from "@/narrarium/scripting";
import "@/i18n/scripting";

/**
 * The AI actions of a block of a Script (B10), added to the block's menu — the same menu from its «⋯» button (a finger), a right click and Shift+F10 (the
 * keyboard): «Regenerate this block with a prompt» (the new block is shown first and replaces the old one as ONE step of the editor's history, undone like
 * any other; nothing is saved until the author saves), «Explain this block», and «Ask the Director / the readers about this block» (an evaluation of the
 * scene focused on it, kept with the runs of the book).
 */

export interface ScriptBlockActionsInput {
  host: ScriptingHost | null;
  editor: ScriptEditorApi;
  chapter: { number: number; slug: string; title: string };
  scene: { slot: string; number: number; title: string };
  /** An evaluation was asked: the page reads its evaluations again. */
  onAsked?: () => void;
}

/** The lines of a node in the printed body (where it starts, and how many lines it takes). */
function nodeSpan(editor: ScriptEditorApi, node: ScriptNode): { start: number; count: number; text: string } | null {
  const start = editor.lines.get(node.key);
  if (!start) return null;
  const text = printScriptDocument({ ...editor.document, nodes: [node], bom: false, finalNewline: false });
  return { start, count: text.split("\n").length, text };
}

/** The body with the lines of a block replaced by new ones, indented as the block was. */
function replaceBlock(body: string, span: { start: number; count: number }, block: string): string {
  const lines = body.split("\n");
  const indent = /^[ \t]*/.exec(lines[span.start - 1] ?? "")?.[0] ?? "";
  const fresh = block.replace(/\n+$/, "").split("\n").map((line) => (line ? `${indent}${line}` : line));
  return [...lines.slice(0, span.start - 1), ...fresh, ...lines.slice(span.start - 1 + span.count)].join("\n");
}

export function useScriptBlockActions(input: ScriptBlockActionsInput): { actions: (node: ScriptNode) => ScriptBlockAction[]; dialogs: ReactNode } {
  const { t } = useTranslation();
  const [regenerating, setRegenerating] = useState<{ node: ScriptNode; span: { start: number; count: number; text: string } } | null>(null);
  const [prompt, setPrompt] = useState("");
  const [proposed, setProposed] = useState<string | null>(null);
  const [explaining, setExplaining] = useState<{ text: string; explanation: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const sceneWords = `Chapter ${input.chapter.number}, scene ${input.scene.number}: ${input.scene.title}`;

  const fail = (error: unknown) => setProblem(t("scripting.block.failed", { reason: error instanceof Error ? error.message : String(error) }));
  const ask = async (who: "readers" | "director", text: string) => {
    if (!input.host) return;
    setNotice(null);
    try {
      const started = await askAboutScripts(input.host, { chapter: input.chapter.number, title: input.chapter.title, scene: { slot: input.scene.slot, chapterSlug: input.chapter.slug, title: input.scene.title }, who, focus: t("scripting.block.focus", { scene: input.scene.number, text: text.split("\n")[0].slice(0, 300) }) });
      setNotice(started.error ? t("scripting.block.failed", { reason: "detail" in started.error ? started.error.detail : started.error.kind }) : t("scripting.block.asked"));
      input.onAsked?.();
    } catch (error) {
      setNotice(t("scripting.block.failed", { reason: error instanceof Error ? error.message : String(error) }));
    }
  };

  const actions = (node: ScriptNode): ScriptBlockAction[] => {
    if (node.type === "blank" || !input.host) return [];
    const span = nodeSpan(input.editor, node);
    const locked = scriptAttr(node, "locked") === "true";
    return [
      { id: "ai-regenerate", label: t("scripting.block.regenerate"), icon: <Wand2 className="mr-2 h-4 w-4" />, disabled: locked || !span || !input.editor.editable, run: () => { if (span) { setRegenerating({ node, span }); setPrompt(""); setProposed(null); setProblem(null); } } },
      { id: "ai-explain", label: t("scripting.block.explain"), icon: <HelpCircle className="mr-2 h-4 w-4" />, disabled: !span, run: () => {
        if (!span || !input.host) return;
        setExplaining({ text: span.text, explanation: null });
        setProblem(null);
        setBusy(true);
        askAboutBlock(input.host, { action: "explain", script: input.editor.text, block: span.text, scene: sceneWords }).then((result) => setExplaining({ text: span.text, explanation: result.explanation ?? "" })).catch(fail).finally(() => setBusy(false));
      } },
      { id: "ai-director", label: t("scripting.block.askDirector"), icon: <Clapperboard className="mr-2 h-4 w-4" />, disabled: !span, run: () => { if (span) void ask("director", span.text); } },
      { id: "ai-readers", label: t("scripting.block.askReaders"), icon: <Users className="mr-2 h-4 w-4" />, disabled: !span, run: () => { if (span) void ask("readers", span.text); } },
    ];
  };

  const dialogs = (
    <>
      {notice && <p role="status" className="text-xs text-muted-foreground" data-block-notice="">{notice}</p>}
      <Dialog open={regenerating !== null} onOpenChange={(open) => { if (!open && !busy) setRegenerating(null); }}>
        <DialogContent className="max-w-xl" data-block-regenerate="">
          <DialogHeader>
            <DialogTitle>{t("scripting.block.regenerateTitle")}</DialogTitle>
            <DialogDescription>{t("scripting.block.regenerateHint")}</DialogDescription>
          </DialogHeader>
          {regenerating && <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 p-2 font-mono text-xs">{regenerating.span.text}</pre>}
          {proposed === null ? (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (!regenerating || !input.host) return;
                setBusy(true);
                setProblem(null);
                askAboutBlock(input.host, { action: "regenerate", script: input.editor.text, block: regenerating.span.text, scene: sceneWords, prompt }).then((result) => setProposed(result.block ?? "")).catch(fail).finally(() => setBusy(false));
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="script-block-prompt">{t("scripting.block.prompt")}</Label>
                <Textarea id="script-block-prompt" rows={3} value={prompt} disabled={busy} onChange={(event) => setPrompt(event.target.value)} />
              </div>
              {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
              <DialogFooter className="gap-2">
                <Button type="button" variant="outline" disabled={busy} onClick={() => setRegenerating(null)}>{t("scripting.block.cancel")}</Button>
                <Button type="submit" disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Wand2 className="h-4 w-4" aria-hidden="true" />}{busy ? t("scripting.block.working") : t("scripting.block.ask")}</Button>
              </DialogFooter>
            </form>
          ) : (
            <div className="space-y-3">
              <p className="text-sm font-medium">{t("scripting.block.proposed")}</p>
              <pre data-block-proposed="" className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md border border-layer p-2 font-mono text-xs">{proposed}</pre>
              <DialogFooter className="gap-2">
                <Button type="button" variant="outline" onClick={() => setProposed(null)}>{t("scripting.block.discard")}</Button>
                <Button
                  type="button"
                  data-block-use=""
                  onClick={() => {
                    if (!regenerating) return;
                    // One step of the editor's history: undone like any other edit, saved only when the author saves.
                    input.editor.replaceText(replaceBlock(input.editor.text, regenerating.span, proposed));
                    setRegenerating(null);
                    setProposed(null);
                  }}
                >
                  {t("scripting.block.use")}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={explaining !== null} onOpenChange={(open) => { if (!open) setExplaining(null); }}>
        <DialogContent className="max-w-xl" data-block-explain="">
          <DialogHeader>
            <DialogTitle>{t("scripting.block.explainTitle")}</DialogTitle>
          </DialogHeader>
          {explaining && <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 p-2 font-mono text-xs">{explaining.text}</pre>}
          {explaining?.explanation === null && !problem ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("scripting.block.working")}</p> : null}
          {explaining?.explanation ? <p className="whitespace-pre-wrap break-words text-sm" data-block-explanation="">{explaining.explanation}</p> : null}
          {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
        </DialogContent>
      </Dialog>
    </>
  );
  return { actions, dialogs };
}
