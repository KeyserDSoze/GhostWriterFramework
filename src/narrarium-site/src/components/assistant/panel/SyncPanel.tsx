import { Button } from "@/components/ui/button";
import { PatchDiff } from "@/components/diff/DiffView";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";

export function SyncPanel({ c }: { c: PanelCtx }) {
  const { busy, diffFiles, handleDragOver, handleDrop, requestDiffFileRevert, setSyncOpen, t } = c;
  return (
    <div className="flex h-full min-h-0 flex-col bg-card" onDragOver={handleDragOver} onDrop={handleDrop}>
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div>
          <p className="font-semibold">{t("assistant.syncTitle")}</p>
          <p className="text-xs text-muted-foreground">{t("assistant.syncSubtitle")}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setSyncOpen(false)}>{t("assistant.close")}</Button>
      </div>
      <ScrollArea className="min-h-0 flex-1 p-4">
        {diffFiles.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("assistant.noBranchDiff")}</p>
        ) : (
          <div className="space-y-3">
            {diffFiles.map((file) => (
              <div key={file.filename} className="rounded-xl border bg-background p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-mono text-xs">{file.filename}</p>
                    <p className="text-xs text-muted-foreground">{file.status} · +{file.additions} -{file.deletions}</p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => void requestDiffFileRevert(file)} disabled={busy}>{t("assistant.revertFile")}</Button>
                </div>
                {file.patch && <PatchDiff patch={file.patch} className="max-h-64" />}
              </div>
            ))}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}
