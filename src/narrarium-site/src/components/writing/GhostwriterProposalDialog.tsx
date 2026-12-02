import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Sparkles, Square } from "lucide-react";
import type { GhostwriterLevel, GhostwriterRequestResult, GhostwriterRequestSource, ResolvedGhostwriter } from "narrarium-engine";
import "@/i18n/writing";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { canWriteFromScript, resolveWritingGhostwriter, runGhostwriterRequest } from "@/narrarium/writingProposals";
import type { Ghostwriter } from "@/types/book";
import type { BookEntry } from "@/types/settings";

const ProseDraftsCompare = lazy(() => import("@/components/compare/ProseDraftsCompare"));

export interface GhostwriterProposalDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  book: BookEntry;
  branch: string;
  chapter: { slug: string; number?: number; title: string };
  /** The scenes to write (the names of their files) with their titles; absent: every scene of the chapter that has the source. */
  scenes?: ReadonlyArray<{ slot: string; title: string }>;
  source: GhostwriterRequestSource;
  /** What the proposal is for: the consolidated text (default) or the working draft. */
  target?: "final" | "draft";
  ghostwriters: readonly Ghostwriter[];
  language?: string;
  /** The book changed (a proposal was written or used): the page reads it again. */
  onChanged?: () => void;
}

const LEVEL: Record<GhostwriterLevel, string> = {
  request: "writing.dialog.level.request",
  scene: "writing.dialog.level.scene",
  "scene-draft": "writing.dialog.level.sceneDraft",
  chapter: "writing.dialog.level.chapter",
  "chapter-draft": "writing.dialog.level.chapterDraft",
  synopsis: "writing.dialog.level.synopsis",
  book: "writing.dialog.level.book",
  default: "writing.dialog.level.default",
  first: "writing.dialog.level.first",
};
const SKIPPED = { invalid: "writing.dialog.skippedReason.invalid", missing: "writing.dialog.skippedReason.missing" } as const;
const INHERITED = "__inherited__";

type Phase =
  | { kind: "form" }
  | { kind: "running"; progress: string }
  | { kind: "done"; result: GhostwriterRequestResult }
  | { kind: "refused"; message: string };

/**
 * A request to the Ghostwriter from the Writing environment, without the autopilot (B21, B25): the author picks the Ghostwriter (the one the shared order
 * gives the text is shown, and used when she picks none), adds a prompt, and asks. The Ghostwriter writes the scenes one at a time; the result is a
 * proposal, shown right away next to the current text with its choices (keep the current text, use the proposal, regenerate it with a prompt).
 */
export function GhostwriterProposalDialog(props: GhostwriterProposalDialogProps) {
  const { open, onOpenChange, book, branch, chapter, scenes, source, target = "final", ghostwriters, language, onChanged } = props;
  const { t } = useTranslation();
  const formId = useId();
  const [phase, setPhase] = useState<Phase>({ kind: "form" });
  const [picked, setPicked] = useState(INHERITED);
  const [prompt, setPrompt] = useState("");
  const [inherited, setInherited] = useState<ResolvedGhostwriter | null>(null);
  const [resolving, setResolving] = useState(false);
  const [following, setFollowing] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const kind = source === "script" ? (target === "draft" ? "script" : "scriptFinal") : source;
  const scriptBlocked = source === "script" && !canWriteFromScript();
  const firstScene = scenes?.[0]?.slot;

  // Every opening starts from the form, with the Ghostwriter the shared order gives the (first) scene.
  useEffect(() => {
    if (!open) return;
    setPhase({ kind: "form" });
    setPicked(INHERITED);
    setPrompt("");
    setFollowing(null);
    let active = true;
    setResolving(true);
    resolveWritingGhostwriter({ book, branch, chapter: chapter.slug, ...(firstScene ? { scene: firstScene } : {}) })
      .then((resolved) => { if (active) setInherited(resolved); })
      .catch(() => { if (active) setInherited(null); })
      .finally(() => { if (active) setResolving(false); });
    return () => {
      active = false;
    };
  }, [open, book, branch, chapter.slug, firstScene]);

  const close = (next: boolean) => {
    if (next) return;
    if (phase.kind === "running") abort.current?.abort();
    onOpenChange(false);
  };

  const generate = async () => {
    const controller = new AbortController();
    abort.current = controller;
    setPhase({ kind: "running", progress: t("writing.dialog.starting") });
    try {
      const result = await runGhostwriterRequest({
        book,
        branch,
        ...(language ? { language } : {}),
        signal: controller.signal,
        onScene: (event) => setPhase({ kind: "running", progress: t("writing.dialog.progress", { index: event.index + 1, total: event.total }) }),
        request: {
          chapter: chapter.slug,
          ...(scenes?.length ? { scenes: scenes.map((scene) => scene.slot) } : {}),
          source,
          target,
          ...(picked !== INHERITED ? { ghostwriter: picked } : {}),
          ...(prompt.trim() ? { prompt: prompt.trim() } : {}),
        },
      });
      setPhase({ kind: "done", result });
      if (result.candidateId) {
        setFollowing(result.candidateId);
        onChanged?.();
      }
    } catch (error) {
      setPhase({ kind: "refused", message: error instanceof Error ? error.message : String(error) });
    } finally {
      abort.current = null;
    }
  };

  const inheritedName = inherited?.slug ? ghostwriters.find((entry) => entry.slug === inherited.slug)?.name ?? inherited.slug : null;
  const inheritedLabel = resolving ? t("writing.dialog.resolving") : inheritedName && inherited?.level ? t("writing.dialog.inherited", { name: inheritedName, level: t(LEVEL[inherited.level]) }) : t("writing.dialog.inheritedNone");
  const names = (scenes ?? []).map((scene) => scene.title || scene.slot).join(", ");

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent data-ghostwriter-dialog={phase.kind} className="left-1/2 top-1/2 flex max-h-[92dvh] w-[96vw] max-w-none -translate-x-1/2 -translate-y-1/2 flex-col gap-0 overflow-hidden p-0 sm:w-[920px]">
        <div className="space-y-1 border-b px-4 py-3">
          <DialogTitle className="text-base font-semibold">{t(`writing.dialog.title.${kind}`)}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">{t(`writing.dialog.intro.${kind}`)}</DialogDescription>
          <p data-ghostwriter-scenes="" className="break-words text-xs text-muted-foreground">{scenes?.length ? t("writing.dialog.scenes", { count: scenes.length, names }) : t("writing.dialog.allScenes")}</p>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {phase.kind === "form" && (
            <form id={formId} className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (!scriptBlocked) void generate(); }}>
              <div className="space-y-1.5">
                <label htmlFor={`${formId}-ghostwriter`} className="text-sm font-medium">{t("writing.dialog.ghostwriter")}</label>
                <Select value={picked} onValueChange={setPicked}>
                  <SelectTrigger id={`${formId}-ghostwriter`} data-ghostwriter-pick="" className="h-auto min-h-9 w-full whitespace-normal text-left sm:w-96"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={INHERITED}>{inheritedLabel}</SelectItem>
                    {ghostwriters.map((entry) => <SelectItem key={entry.slug} value={entry.slug}>{entry.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                {inherited?.skipped.map((skip) => (
                  <p key={`${skip.level}-${skip.slug}`} className="break-words text-xs text-muted-foreground">{t("writing.dialog.skipped", { slug: skip.slug, reason: t(SKIPPED[skip.reason]) })}</p>
                ))}
              </div>
              <div className="space-y-1.5">
                <label htmlFor={`${formId}-prompt`} className="text-sm font-medium">{t("writing.dialog.prompt")}</label>
                <textarea id={`${formId}-prompt`} data-ghostwriter-prompt="" value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={4} placeholder={t("writing.dialog.promptPlaceholder")} className="w-full rounded-md border border-field bg-background px-3 py-2 text-sm" />
              </div>
              <p className="text-xs text-muted-foreground">{t("writing.dialog.sources")}</p>
              {scriptBlocked && <p role="note" data-ghostwriter-no-script="" className="text-sm text-amber-900 dark:text-amber-200">{t("writing.dialog.noScript")}</p>}
            </form>
          )}
          {phase.kind === "running" && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{phase.progress}</p>
          )}
          {phase.kind === "refused" && <p role="alert" data-ghostwriter-outcome="refused" className="break-words text-sm text-destructive">{t("writing.dialog.refused", { message: phase.message })}</p>}
          {phase.kind === "done" && (
            <div className="space-y-2">
              <p role="status" data-ghostwriter-outcome={phase.result.status} className={`break-words text-sm font-medium ${phase.result.status === "proposed" ? "" : "text-destructive"}`}>
                {phase.result.status === "proposed" ? t("writing.dialog.ready") : t("writing.dialog.failed", { message: phase.result.error ?? "" })}
              </p>
              {phase.result.status === "failed" && phase.result.candidateId && <p className="text-xs text-muted-foreground">{t("writing.dialog.partial")}</p>}
              {phase.result.problems.length > 0 && <p className="break-words text-xs text-muted-foreground">{t("writing.dialog.problems", { problems: phase.result.problems.join(" ") })}</p>}
            </div>
          )}
          {following && (phase.kind === "done" || phase.kind === "form") && (
            <Suspense fallback={null}>
              <ProseDraftsCompare book={book} branch={branch} chapter={chapter} {...(language ? { language } : {})} only={following} onFollow={setFollowing} {...(onChanged ? { onChanged } : {})} />
            </Suspense>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t px-4 py-3">
          {phase.kind === "running" ? (
            <Button type="button" variant="outline" className="h-auto min-h-9 whitespace-normal" onClick={() => abort.current?.abort()}><Square aria-hidden="true" />{t("writing.dialog.stop")}</Button>
          ) : phase.kind === "form" ? (
            <>
              <Button type="button" variant="ghost" className="h-auto min-h-9 whitespace-normal" onClick={() => onOpenChange(false)}>{t("writing.dialog.cancel")}</Button>
              <Button type="submit" form={formId} data-ghostwriter-generate="" className="h-auto min-h-9 whitespace-normal" disabled={scriptBlocked}><Sparkles aria-hidden="true" />{t("writing.dialog.generate")}</Button>
            </>
          ) : (
            <Button type="button" variant="outline" className="h-auto min-h-9 whitespace-normal" onClick={() => onOpenChange(false)}>{t("writing.dialog.close")}</Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
