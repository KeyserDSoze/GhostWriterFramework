import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, Pencil, Trash2 } from "lucide-react";
import type { SagaChronology } from "narrarium-engine";
import "@/i18n/saga";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { SagaVolume } from "@/saga/sagaView";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** Where a volume's story stands in the saga's time, in one line: its relation to the main story, its position, the name of its time. */
export function chronologyText(t: Translate, chronology: SagaChronology | undefined, language: string): string {
  if (!chronology) return "";
  const position = chronology.position !== undefined ? t("saga.page.volumes.position", { position: new Intl.NumberFormat(language).format(chronology.position) }) : "";
  return [chronology.relation ? t(`saga.relation.${chronology.relation}`) : "", position, chronology.label ? `«${chronology.label}»` : ""].filter(Boolean).join(", ");
}

export interface SagaVolumeListProps {
  /** In reading order. */
  volumes: SagaVolume[];
  busy: boolean;
  onMove: (volume: SagaVolume, direction: -1 | 1) => void;
  onEdit: (volume: SagaVolume) => void;
  onRemove: (volume: SagaVolume) => void;
}

/**
 * The volumes of a saga in reading order, each with its publication order, its place in story time, its status and its role, and the arrows that move
 * it in the reading order (and only in it). A volume whose book this device does not have keeps the title the saga gives it, and says so.
 */
export function SagaVolumeList({ volumes, busy, onMove, onEdit, onRemove }: SagaVolumeListProps) {
  const { t, i18n } = useTranslation();
  if (!volumes.length) return <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{t("saga.page.volumes.empty")}</p>;
  const language = i18n.resolvedLanguage ?? i18n.language ?? "en";
  return (
    <ol aria-label={t("saga.page.volumes.title")} className="space-y-3">
      {volumes.map((volume, index) => {
        const { entry } = volume;
        const title = entry.title;
        const story = chronologyText(t, entry.chronology, language);
        return (
          <li key={entry.ref} className="rounded-xl border bg-card p-3 sm:p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("saga.page.volumes.place", { order: entry.readingOrder })}</p>
                  <Badge variant={entry.status === "published" ? "secondary" : "outline"}>
                    <span className="sr-only">{t("saga.page.volumes.statusLabel")}: </span>
                    {t(`saga.status.${entry.status}`)}
                  </Badge>
                </div>
                <h3 className="break-words text-base font-semibold">
                  {volume.book ? <Link to={`/app/books/${volume.book.id}`} className="underline-offset-4 hover:underline">{title}</Link> : title}
                </h3>
                {!volume.book && <p className="text-xs text-muted-foreground">{t("saga.page.volumes.notHere")}</p>}
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                  <dt className="text-muted-foreground">{t("saga.page.volumes.publication")}</dt>
                  <dd>{entry.publicationOrder !== undefined ? t("saga.page.volumes.publicationValue", { order: entry.publicationOrder }) : t("saga.page.volumes.notPublished")}</dd>
                  <dt className="text-muted-foreground">{t("saga.page.volumes.storyTime")}</dt>
                  <dd className="break-words">{story || t("saga.page.volumes.notSet")}</dd>
                  {entry.role && (
                    <>
                      <dt className="text-muted-foreground">{t("saga.page.volumes.role")}</dt>
                      <dd className="break-words">{entry.role}</dd>
                    </>
                  )}
                </dl>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <Button type="button" size="icon" variant="outline" className="h-9 w-9 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" aria-label={t("saga.page.volumes.moveUp", { title })} disabled={busy || index === 0} onClick={() => onMove(volume, -1)}>
                  <ArrowUp aria-hidden="true" />
                </Button>
                <Button type="button" size="icon" variant="outline" className="h-9 w-9 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" aria-label={t("saga.page.volumes.moveDown", { title })} disabled={busy || index === volumes.length - 1} onClick={() => onMove(volume, 1)}>
                  <ArrowDown aria-hidden="true" />
                </Button>
                <Button type="button" size="sm" variant="outline" className="[@media(pointer:coarse)]:h-11" aria-label={t("saga.page.volumes.editLabel", { title })} disabled={busy} onClick={() => onEdit(volume)}>
                  <Pencil aria-hidden="true" />
                  {t("saga.page.volumes.edit")}
                </Button>
                <Button type="button" size="sm" variant="ghost" className="[@media(pointer:coarse)]:h-11" aria-label={t("saga.page.volumes.removeLabel", { title })} disabled={busy} onClick={() => onRemove(volume)}>
                  <Trash2 aria-hidden="true" />
                  {t("saga.page.volumes.remove")}
                </Button>
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
