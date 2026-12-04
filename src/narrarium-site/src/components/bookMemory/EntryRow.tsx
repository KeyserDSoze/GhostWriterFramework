import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Ban, Check, EyeOff, Lock, Pencil, Pin, PinOff, RotateCcw, Trash2, UserRound } from "lucide-react";
import type { AuthorMemoryChange, MemoryEntry } from "narrarium-engine";
import "@/i18n/bookMemory";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

const TARGET = "[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11";

/** A source of an entry in words: `chapter:3` is «Chapter 3», `decision:d-004` «Decision d-004». */
export function refWords(t: TFunction, ref: string): string {
  const chapter = /^chapter:(\d+)$/.exec(ref);
  if (chapter) return t("bookMemory.entry.ref.chapter", { number: Number(chapter[1]) });
  const scene = /^scene:(\d+\.\d+)$/.exec(ref);
  if (scene) return t("bookMemory.entry.ref.scene", { number: scene[1] });
  const decision = /^decision:(.+)$/.exec(ref);
  if (decision) return t("bookMemory.entry.ref.decision", { id: decision[1] });
  if (ref === "book" || ref === "vision" || ref === "author") return t(`bookMemory.entry.ref.${ref}`);
  return ref;
}

export interface EntryRowProps {
  entry: MemoryEntry;
  /** The entry is kept by the engine (the locked decisions): nothing of it is edited here. */
  managed: boolean;
  busy: boolean;
  onChange: (change: AuthorMemoryChange) => Promise<void>;
}

/**
 * One entry of the memory: its text, where it comes from, what it depends on (a secret, with the chapter from which a reader may know it) and what the author did to it
 * (pinned, edited, excluded), with the author's actions: edit, pin, exclude, delete.
 */
export function EntryRow({ entry, managed, busy, onChange }: EntryRowProps) {
  const { t } = useTranslation();
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(entry.text);
  const [compact, setCompact] = useState(entry.tier === "compact");

  const save = async () => {
    await onChange({ kind: "edit", id: entry.id, text, tier: compact ? "compact" : "extended" });
    setEditing(false);
  };

  return (
    <li data-memory-entry={entry.id} className={`space-y-2 rounded-lg border border-layer bg-card p-3 text-sm ${entry.excluded ? "opacity-70" : ""}`}>
      {editing ? (
        <div className="space-y-2">
          <label htmlFor={`${id}-text`} className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("bookMemory.entry.editLabel")}</label>
          <Textarea id={`${id}-text`} value={text} maxLength={420} onChange={(event) => setText(event.target.value)} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4" checked={compact} onChange={(event) => setCompact(event.target.checked)} />
            {t("bookMemory.entry.compactLabel")}
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" className={TARGET} disabled={busy || !text.trim()} onClick={() => void save()}><Check className="h-4 w-4" aria-hidden="true" />{t("bookMemory.entry.save")}</Button>
            <Button type="button" size="sm" variant="outline" className={TARGET} onClick={() => { setText(entry.text); setCompact(entry.tier === "compact"); setEditing(false); }}>{t("bookMemory.entry.cancel")}</Button>
          </div>
        </div>
      ) : (
        <p className="min-w-0 break-words leading-6">{entry.text}</p>
      )}

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {entry.pinned && <Badge variant="secondary" title={t("bookMemory.entry.pinned")}><Pin className="mr-1 h-3 w-3" aria-hidden="true" />{t("bookMemory.entry.pinned")}</Badge>}
        {entry.by === "author" && <Badge variant="secondary"><UserRound className="mr-1 h-3 w-3" aria-hidden="true" />{t("bookMemory.entry.author")}</Badge>}
        {entry.excluded && <Badge variant="outline"><EyeOff className="mr-1 h-3 w-3" aria-hidden="true" />{t("bookMemory.entry.excluded")}</Badge>}
        {entry.secret && <Badge variant="outline"><Lock className="mr-1 h-3 w-3" aria-hidden="true" />{entry.secret.from === null ? t("bookMemory.entry.secretNever") : t("bookMemory.entry.secret", { chapter: entry.secret.from })}</Badge>}
        {entry.tier === "extended" && <Badge variant="outline">{t("bookMemory.entry.extended")}</Badge>}
        {entry.from > 0 && <span className="text-muted-foreground">{t("bookMemory.entry.fromChapter", { chapter: entry.from })}</span>}
        {entry.refs.length > 0 && (
          <span className="text-muted-foreground">
            <span className="font-medium">{t("bookMemory.entry.sources")}:</span> {entry.refs.map((ref) => refWords(t, ref)).join(" · ")}
          </span>
        )}
      </div>

      {!managed && !editing && (
        <div role="group" aria-label={t("bookMemory.entry.actionsOf")} className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" className={TARGET} disabled={busy || entry.excluded} onClick={() => { setText(entry.text); setCompact(entry.tier === "compact"); setEditing(true); }}><Pencil className="h-4 w-4" aria-hidden="true" />{t("bookMemory.entry.edit")}</Button>
          <Button type="button" size="sm" variant="outline" className={TARGET} disabled={busy} onClick={() => void onChange({ kind: entry.pinned ? "unpin" : "pin", id: entry.id })}>
            {entry.pinned ? <PinOff className="h-4 w-4" aria-hidden="true" /> : <Pin className="h-4 w-4" aria-hidden="true" />}{entry.pinned ? t("bookMemory.entry.unpin") : t("bookMemory.entry.pin")}
          </Button>
          <Button type="button" size="sm" variant="outline" className={TARGET} disabled={busy} onClick={() => void onChange({ kind: entry.excluded ? "include" : "exclude", id: entry.id })}>
            {entry.excluded ? <RotateCcw className="h-4 w-4" aria-hidden="true" /> : <Ban className="h-4 w-4" aria-hidden="true" />}{entry.excluded ? t("bookMemory.entry.include") : t("bookMemory.entry.exclude")}
          </Button>
          {entry.by === "author" && (
            <Button type="button" size="sm" variant="outline" className={TARGET} disabled={busy} onClick={() => void onChange({ kind: "delete", id: entry.id })}><Trash2 className="h-4 w-4" aria-hidden="true" />{t("bookMemory.entry.delete")}</Button>
          )}
        </div>
      )}
    </li>
  );
}
