import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowUpCircle, Loader2 } from "lucide-react";
import type { BookStore } from "narrarium-engine";
import "@/i18n/network";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { NetworkFile } from "@/network/networkModel";
import { commitThreadsUpgrade, previewThreadsUpgrade, type ThreadsUpgradePreview } from "@/network/networkWrites";

/**
 * The upgrade of `bible/threads.md` to the multi-point format (`migrateThreadsFile`), offered when the file is in the old one: first what it would do (the
 * threads, the points made, nothing lost), then one commit that expects the file as it was read. Nothing is upgraded silently.
 */
export function ThreadsUpgrade({ store, file, repair = false, onDone, onReload }: { store: BookStore; file: NetworkFile; /** The file is of version 2, but an older version dropped the points of some threads. */ repair?: boolean; onDone: (notice: string) => void; onReload: () => void }) {
  const { t } = useTranslation();
  const titleId = useId();
  const [preview, setPreview] = useState<ThreadsUpgradePreview | null>(null);
  const [phase, setPhase] = useState<{ kind: "idle" | "saving" | "conflict" } | { kind: "failed"; text: string }>({ kind: "idle" });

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
      <h3 id={titleId} className="flex items-center gap-2 text-sm font-semibold"><ArrowUpCircle className="h-4 w-4" aria-hidden="true" />{t(repair ? "network.upgrade.repairTitle" : "network.upgrade.title")}</h3>
      <p className="max-w-3xl text-sm text-muted-foreground">{t("network.upgrade.text")}</p>
      {!preview && <Button type="button" size="sm" variant="outline" className="self-start" onClick={() => setPreview(previewThreadsUpgrade(file))}>{t("network.upgrade.preview")}</Button>}
      {preview?.kind === "refused" && <Alert variant="destructive"><AlertDescription>{t("network.upgrade.refused", { problem: preview.problem })}</AlertDescription></Alert>}
      {preview?.kind === "ready" && (
        <div className="flex min-w-0 flex-col gap-2 rounded-md bg-muted p-2 text-sm">
          <p>{t("network.upgrade.report", { threads: preview.report.threads, points: preview.report.points })}</p>
          {preview.report.converted.length > 0 && <p className="break-words text-xs text-muted-foreground">{t("network.upgrade.converted", { list: preview.report.converted.join(", ") })}</p>}
          {preview.report.downgraded.length > 0 && <p className="break-words text-xs font-medium">{t("network.upgrade.downgraded", { list: preview.report.downgraded.join(", ") })}</p>}
          {preview.report.problems.length > 0 && (
            <div className="text-xs">
              <p className="font-medium">{t("network.upgrade.problems")}</p>
              <ul className="list-disc pl-5" lang="en">{preview.report.problems.slice(0, 8).map((problem) => <li key={problem} className="break-words">{problem}</li>)}</ul>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={phase.kind === "saving"} onClick={() => void confirm()}>
              {phase.kind === "saving" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {t("network.upgrade.confirm")}
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={phase.kind === "saving"} onClick={() => { setPreview(null); setPhase({ kind: "idle" }); }}>{t("network.upgrade.cancel")}</Button>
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
