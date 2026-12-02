import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowUpCircle, Loader2 } from "lucide-react";
import type { BookStore, GraphSources } from "narrarium-engine";
import "@/i18n/network";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { NetworkFile } from "@/network/networkModel";
import { commitThreadsUpgrade, previewThreadsUpgrade, type ThreadsUpgradePreview } from "@/network/networkWrites";

/** How many things a preview lists before it stops. */
const LISTED = 8;

/**
 * The conversion of `bible/threads.md` from the old format to the multi-point one (`migrateLegacyThreadsFile`), offered where the file is said: first what it
 * would do (the threads, the points made, what is kept as it is), then one commit that expects the file as it was read. Nothing is converted silently, and a
 * file the engine cannot convert is said with its reasons, with nothing written.
 */
export function ThreadsUpgrade({ store, file, sources, level = 3, onDone, onReload }: {
  store: BookStore;
  file: NetworkFile;
  /** The sources of the book's graph: the chapters are named by their stable ids where the book has them. */
  sources?: GraphSources;
  /** The level of the heading, under the heading of the view it is in. */
  level?: 3 | 4;
  onDone: (notice: string) => void;
  onReload: () => void;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const [preview, setPreview] = useState<ThreadsUpgradePreview | null>(null);
  const [phase, setPhase] = useState<{ kind: "idle" | "saving" | "conflict" } | { kind: "failed"; text: string }>({ kind: "idle" });
  const Heading = level === 4 ? "h4" : "h3";
  const saving = phase.kind === "saving";

  const confirm = async () => {
    if (preview?.kind !== "ready") return;
    setPhase({ kind: "saving" });
    const outcome = await commitThreadsUpgrade(store, file, preview);
    if (outcome.kind === "done") onDone(t("network.upgrade.done"));
    else if (outcome.kind === "unchanged") onDone(t("network.upgrade.unchanged"));
    else if (outcome.kind === "conflict") setPhase({ kind: "conflict" });
    else setPhase({ kind: "failed", text: outcome.kind === "refused" ? outcome.problems.join("; ") : outcome.message });
  };

  return (
    <section aria-labelledby={titleId} data-network-upgrade className="flex min-w-0 flex-col gap-2 rounded-xl border border-dashed p-3">
      <Heading id={titleId} className="flex items-center gap-2 text-sm font-semibold"><ArrowUpCircle className="h-4 w-4 shrink-0" aria-hidden="true" />{t("network.upgrade.title")}</Heading>
      <p className="max-w-3xl text-sm text-muted-foreground">{t("network.upgrade.text")}</p>
      {!preview && (
        <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 self-start whitespace-normal text-left" onClick={() => setPreview(previewThreadsUpgrade(file, sources))}>
          {t("network.upgrade.preview")}
        </Button>
      )}
      {preview?.kind === "refused" && (
        <Alert variant="destructive">
          <AlertDescription className="space-y-1">
            <p className="font-medium">{t("network.upgrade.refused")}</p>
            <ul className="list-disc space-y-0.5 pl-5 text-sm" lang="en">{preview.report.problems.slice(0, LISTED).map((problem) => <li key={problem} className="break-words">{problem}</li>)}</ul>
          </AlertDescription>
        </Alert>
      )}
      {preview?.kind === "ready" && (
        <div className="flex min-w-0 flex-col gap-2 rounded-md bg-muted p-2 text-sm" data-network-upgrade-preview>
          <p>{t("network.upgrade.report", { threads: preview.report.threads, points: preview.report.points })}</p>
          {preview.report.converted.length > 0 && <p className="break-words text-xs text-muted-foreground">{t("network.upgrade.converted", { list: preview.report.converted.join(", ") })}</p>}
          {preview.report.resolved.length > 0 && <p className="break-words text-xs text-muted-foreground">{t("network.upgrade.resolved", { list: preview.report.resolved.join(", ") })}</p>}
          {preview.report.kept.length > 0 && (
            <div className="text-xs">
              <p className="font-medium">{t("network.upgrade.kept")}</p>
              <ul className="list-disc pl-5" lang="en">{preview.report.kept.slice(0, LISTED).map((line) => <li key={line} className="break-words">{line}</li>)}</ul>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={saving} onClick={() => void confirm()}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {t("network.upgrade.confirm")}
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => { setPreview(null); setPhase({ kind: "idle" }); }}>{t("network.upgrade.cancel")}</Button>
          </div>
        </div>
      )}
      {phase.kind === "conflict" && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center gap-3">
            {t("network.conflict")}
            <Button type="button" size="sm" variant="outline" onClick={onReload}>{t("network.reload")}</Button>
          </AlertDescription>
        </Alert>
      )}
      {phase.kind === "failed" && <Alert variant="destructive"><AlertDescription>{t("network.writeFailed", { error: phase.text })}</AlertDescription></Alert>}
    </section>
  );
}
