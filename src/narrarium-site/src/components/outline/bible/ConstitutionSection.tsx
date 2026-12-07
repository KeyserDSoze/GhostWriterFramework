import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { BadgeCheck, Ban, ChevronDown, FileText, Lightbulb, Loader2, Lock, LockOpen, PenLine, Plus, RefreshCcw, Save, Trash2, UserRound, type LucideIcon } from "lucide-react";
import { BIBLE_VISION_FILE, BookConflictError, VISION_ITEMS_MAX, VISION_TEXT_MAX_CHARS, type VisionItem, type VisionItemStatus, type VisionSection } from "narrarium-engine";
import "@/i18n/constitution";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { badgeVariants } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FileChangedNotice } from "@/components/book/FileChangedNotice";
import { BibleChangedNotice, useRegisterBibleSave } from "@/components/outline/bible/bibleParts";
import {
  CONSTITUTION_FILES,
  CONSTITUTION_FILTERS,
  applyConstitutionChanges,
  composeConstitution,
  constitutionCommitMessage,
  draftChanges,
  editDraftState,
  sectionLabel,
  visibleParts,
  type ConstitutionAction,
  type ConstitutionAddDrafts,
  type ConstitutionChange,
  type ConstitutionChangeResult,
  type ConstitutionEditDrafts,
  type ConstitutionFilter,
  type ConstitutionItem,
  type ConstitutionPart,
  type ConstitutionReferenceGroup,
  type ConstitutionStatusAction,
} from "@/outline/constitutionModel";
import type { OutlineFile } from "@/outline/outlineModel";
import type { OutlineSource } from "@/outline/outlineSource";
import { cn } from "@/lib/utils";

export interface ConstitutionSectionProps {
  /** Where the files of the book are read and saved (the Planning page's source); `null` while it is not ready. */
  source: OutlineSource | null;
  /** Changes when the book may have changed elsewhere (a step of the autopilot, a sync, the page in view again): the files are read again. */
  refreshKey: number | string;
  /** The language of the interface: the names of the parts of the Constitution are the engine's, in this language. */
  language: string;
  /** Called after every save, so that the host can read its own files again. */
  onSaved?: () => void;
}

type Feedback = { tone: "ok" | "error"; text: string } | { tone: "conflict" };
type Refusal = Extract<ConstitutionChangeResult, { ok: false }>;

/** The files of the Constitution, read from the source, and read again when `refreshKey` changes or after a save. */
function useConstitutionFiles(source: OutlineSource | null, refreshKey: number | string) {
  const [state, setState] = useState<{ source: OutlineSource | null; files: OutlineFile[] | null; failed: boolean }>({ source, files: null, failed: false });
  const generation = useRef(0);
  const read = useCallback(async (): Promise<boolean> => {
    if (!source) return false;
    const mine = ++generation.current;
    try {
      const files = await source.readFiles([...CONSTITUTION_FILES]);
      if (generation.current === mine) setState({ source, files, failed: false });
      return true;
    } catch {
      if (generation.current === mine) setState((current) => ({ source, files: current.source === source ? current.files : null, failed: true }));
      return false;
    }
  }, [source]);
  useEffect(() => {
    void read();
  }, [read, refreshKey]);
  useEffect(() => () => {
    generation.current += 1;
  }, []);
  const current = state.source === source;
  return { files: current ? state.files : null, failed: current && state.failed, reload: read };
}

const STATUS_LOOK: Readonly<Record<VisionItemStatus, { icon: LucideIcon; badge: string; row: string }>> = {
  author: { icon: UserRound, badge: "border-primary/40 bg-primary/10 text-foreground", row: "" },
  locked: { icon: Lock, badge: "border-emerald-600/50 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200", row: "border-emerald-600/50 bg-emerald-500/5" },
  adopted: { icon: BadgeCheck, badge: "border-sky-600/50 bg-sky-500/10 text-sky-900 dark:text-sky-200", row: "border-sky-600/40" },
  proposed: { icon: Lightbulb, badge: "border-amber-500/60 bg-amber-50 text-amber-950 dark:bg-amber-950/30 dark:text-amber-100", row: "border-dashed border-amber-500/60" },
  rejected: { icon: Ban, badge: "border-border bg-muted text-muted-foreground", row: "bg-muted/30" },
};

const ACTION_ICONS: Readonly<Record<ConstitutionAction, LucideIcon>> = { edit: PenLine, lock: Lock, unlock: LockOpen, adopt: BadgeCheck, reject: Ban, remove: Trash2 };

const sameText = (left: string, right: string) => left.replace(/\r\n?/g, "\n").trim() === right.replace(/\r\n?/g, "\n").trim();

/**
 * The Constitution («Costituzione narrativa») of the book in the Bible: what the author wants the work to communicate and to be (`bible/vision.md`), part by
 * part, with whose each item is — the author's, locked, adopted by the director, proposed by an agent, rejected — and what the other files of the book already
 * say, read here and never copied. The author adds and edits her own items, locks and unlocks them, adopts or rejects the proposals: each action is one
 * commit that expects the file as it was read (a file changed meanwhile is said, and never overwritten), and every change of status is the engine's, by the
 * author, with its history. A vision that cannot be read is shown as an error with the file to fix, and nothing is written to it.
 */
export function ConstitutionSection({ source, refreshKey, language, onSaved }: ConstitutionSectionProps) {
  const { t } = useTranslation();
  const id = useId();
  const { files, failed, reload } = useConstitutionFiles(source, refreshKey);
  const model = useMemo(() => (files ? composeConstitution(files) : null), [files]);
  const [filter, setFilter] = useState<ConstitutionFilter>("all");
  const [adds, setAdds] = useState<ConstitutionAddDrafts>({});
  const [edits, setEdits] = useState<ConstitutionEditDrafts>({});
  const [removing, setRemoving] = useState<ConstitutionItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const busyRef = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<string | null>(null);
  const removedRef = useRef(false);
  // The item the removal dialog speaks of, kept while the dialog closes.
  const removalText = useRef("");
  if (removing) removalText.current = removing.text;
  const label = (section: VisionSection) => sectionLabel(section, language);

  const refusalText = (refusal: Refusal) => t(`constitution.refused.${refusal.refusal}`, {
    id: refusal.id ?? "",
    section: refusal.section ? label(refusal.section) : "",
    file: BIBLE_VISION_FILE,
    max: refusal.refusal === "full" ? VISION_ITEMS_MAX : VISION_TEXT_MAX_CHARS,
  });

  /** One commit of these changes, on the file as it was read and expecting it so; then the file is read again before the next action. */
  const save = async (changes: readonly ConstitutionChange[], okText: string): Promise<boolean> => {
    if (!source || !model || !model.vision.readable || busyRef.current || !changes.length) return false;
    let result: ConstitutionChangeResult;
    try {
      result = applyConstitutionChanges(model.vision.content, changes, new Date());
    } catch {
      setFeedback({ tone: "error", text: t("constitution.saveFailed") });
      return false;
    }
    if ("refusal" in result) {
      setFeedback({ tone: "error", text: refusalText(result) });
      return false;
    }
    busyRef.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      await source.commit([{ path: BIBLE_VISION_FILE, content: result.content, expectedHash: model.vision.hash }], constitutionCommitMessage(changes));
    } catch (error) {
      setFeedback(error instanceof BookConflictError ? { tone: "conflict" } : { tone: "error", text: t("constitution.saveFailed") });
      busyRef.current = false;
      setBusy(false);
      return false;
    }
    await reload();
    setFeedback({ tone: "ok", text: okText });
    busyRef.current = false;
    setBusy(false);
    onSaved?.();
    return true;
  };

  const forgetDrafts = (changes: readonly ConstitutionChange[]) => {
    setAdds((current) => {
      const next = { ...current };
      for (const change of changes) if (change.kind === "add" && next[change.section] === change.text) delete next[change.section];
      return next;
    });
    setEdits((current) => {
      const next: Record<string, { base: string; value: string }> = { ...current };
      for (const change of changes) if (change.kind === "edit" && next[change.id]?.value === change.text) delete next[change.id];
      return next;
    });
  };

  // The drafts (a new item, a new text) join the page's single Save: all of them in one commit.
  const drafts = useMemo(() => draftChanges(adds, edits), [adds, edits]);
  useRegisterBibleSave(`${BIBLE_VISION_FILE}:${id}`, drafts.length > 0, async () => {
    const saved = await save(drafts, t("constitution.saved.drafts"));
    if (saved) forgetDrafts(drafts);
    return saved;
  });

  // After an action on an item, the focus goes to what the author can do next with it, or to the summary when the item is no longer shown.
  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null || busy) return;
    pendingFocus.current = null;
    const row = [...(rootRef.current?.querySelectorAll<HTMLElement>("[data-vision-item]") ?? [])].find((element) => element.dataset.visionItem === target);
    (row?.querySelector<HTMLElement>("[data-vision-actions] button:not(:disabled)") ?? summaryRef.current)?.focus();
  }, [model, busy]);

  const statusChange = async (kind: ConstitutionStatusAction, itemId: string, reason?: string): Promise<boolean> => {
    pendingFocus.current = itemId;
    const saved = await save([{ kind, id: itemId, ...(reason?.trim() ? { reason } : {}) }], t(`constitution.saved.${kind}`, { id: itemId }));
    if (!saved) pendingFocus.current = null;
    return saved;
  };

  const saveEdit = async (itemId: string) => {
    const draft = edits[itemId];
    if (!draft) return false;
    const change: ConstitutionChange = { kind: "edit", id: itemId, base: draft.base, text: draft.value };
    pendingFocus.current = itemId;
    const saved = await save([change], t("constitution.saved.edit", { id: itemId }));
    if (saved) forgetDrafts([change]);
    else pendingFocus.current = null;
    return saved;
  };

  const saveAdd = async (section: VisionSection) => {
    const text = adds[section];
    if (text === undefined) return false;
    const change: ConstitutionChange = { kind: "add", section, text };
    const saved = await save([change], t("constitution.saved.add", { section: label(section) }));
    if (saved) forgetDrafts([change]);
    return saved;
  };

  const confirmRemove = async () => {
    const item = removing;
    if (!item) return;
    const saved = await save([{ kind: "remove", id: item.id }], t("constitution.saved.remove", { id: item.id }));
    removedRef.current = saved;
    setRemoving(null);
  };

  const reloadAfterConflict = () => {
    setFeedback(null);
    void reload();
  };

  if (!model) {
    if (failed) {
      return (
        <div data-constitution="failed">
          <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-3">{t("constitution.readFailed")}<Button type="button" size="sm" className="[@media(pointer:coarse)]:min-h-11" variant="outline" onClick={() => void reload()}>{t("constitution.retry")}</Button></AlertDescription></Alert>
        </div>
      );
    }
    return (
      <div data-constitution="loading">
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{t("constitution.loading")}</p>
      </div>
    );
  }

  const readable = model.vision.readable;
  const parts = visibleParts(model, filter);
  const gone = Object.entries(edits).filter(([itemId, draft]) => editDraftState(model, itemId, draft.base) === "gone");

  return (
    <div ref={rootRef} data-constitution={readable ? "ready" : "unreadable"} className="space-y-4">
      <p className="max-w-3xl text-sm text-muted-foreground">{t("constitution.intro")}</p>
      {failed && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-3">{t("constitution.readFailed")}<Button type="button" size="sm" className="[@media(pointer:coarse)]:min-h-11" variant="outline" onClick={() => void reload()}>{t("constitution.retry")}</Button></AlertDescription></Alert>}
      {!readable ? (
        <Alert variant="destructive" data-constitution-unreadable="">
          <AlertDescription className="space-y-2">
            <p className="font-medium">{t("constitution.unreadable.title", { file: BIBLE_VISION_FILE })}</p>
            <p>{t("constitution.unreadable.body")}</p>
            <div>
              <p className="text-xs font-medium">{t("constitution.unreadable.problems")}</p>
              <ul className="list-disc pl-5 text-sm [overflow-wrap:anywhere]">{model.vision.problems.map((problem, index) => <li key={index}>{problem}</li>)}</ul>
            </div>
            <Button type="button" size="sm" className="[@media(pointer:coarse)]:min-h-11" variant="outline" onClick={() => void reload()}><RefreshCcw className="h-4 w-4" aria-hidden="true" />{t("constitution.reload")}</Button>
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <div ref={summaryRef} tabIndex={-1} data-constitution-summary="" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-layer bg-muted/30 p-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <p className="text-sm font-medium">{model.counts.proposals > 0 ? t("constitution.summary.proposals", { count: model.counts.proposals }) : t("constitution.summary.noProposals")}</p>
            <p className="text-sm text-muted-foreground">{t("constitution.summary.binding", { count: model.counts.binding })}</p>
            {model.counts.proposals > 0 && filter !== "proposals" && (
              <Button type="button" size="sm" className="[@media(pointer:coarse)]:min-h-11" variant="outline" onClick={() => setFilter("proposals")}><Lightbulb className="h-4 w-4" aria-hidden="true" />{t("constitution.summary.review")}</Button>
            )}
            <div className="flex items-center gap-2 sm:ml-auto">
              <Label htmlFor={`${id}-filter`} className="text-xs font-medium">{t("constitution.filter.label")}</Label>
              <select id={`${id}-filter`} value={filter} onChange={(event) => setFilter(event.target.value as ConstitutionFilter)} className="h-9 rounded-md [@media(pointer:coarse)]:h-11 border border-field bg-background px-2 text-sm">
                {CONSTITUTION_FILTERS.map((value) => <option key={value} value={value}>{t(`constitution.filter.${value}`)}</option>)}
              </select>
            </div>
          </div>
          {feedback?.tone === "conflict" && (
            <Alert variant="destructive" data-constitution-conflict="">
              <AlertDescription className="flex flex-wrap items-center gap-3">
                <span>{t("constitution.conflict", { file: BIBLE_VISION_FILE })}</span>
                <Button type="button" size="sm" className="[@media(pointer:coarse)]:min-h-11" variant="outline" onClick={reloadAfterConflict}><RefreshCcw className="h-4 w-4" aria-hidden="true" />{t("constitution.reload")}</Button>
              </AlertDescription>
            </Alert>
          )}
          <p role="status" data-constitution-feedback="" className={cn("min-h-5 text-sm", feedback?.tone === "error" ? "font-medium text-destructive" : "text-muted-foreground")}>{feedback && feedback.tone !== "conflict" ? feedback.text : ""}</p>
          {gone.map(([itemId, draft]) => (
            <FileChangedNotice key={itemId} message={t("constitution.orphan", { id: itemId, text: draft.value })} reloadLabel={t("constitution.discard")} onReload={() => forgetDrafts([{ kind: "edit", id: itemId, base: draft.base, text: draft.value }])} />
          ))}
          {parts.length === 0 && <p className="text-sm text-muted-foreground">{t(filter === "binding" ? "constitution.empty.binding" : "constitution.empty.proposals")}</p>}
          <div className="space-y-3">
            {parts.map((part) => (
              <PartBlock
                key={part.section}
                part={part}
                label={label(part.section)}
                showEmpty={filter === "all"}
                busy={busy}
                draft={adds[part.section]}
                onOpen={() => setAdds((current) => ({ ...current, [part.section]: current[part.section] ?? "" }))}
                onDraft={(text) => setAdds((current) => ({ ...current, [part.section]: text }))}
                onCancel={() => setAdds((current) => {
                  const next = { ...current };
                  delete next[part.section];
                  return next;
                })}
                onSubmit={() => saveAdd(part.section)}
              >
                {part.items.map((item) => (
                  <ItemRow
                    key={item.id}
                    item={item}
                    busy={busy}
                    edit={edits[item.id]}
                    onEdit={() => setEdits((current) => (current[item.id] ? current : { ...current, [item.id]: { base: item.text, value: item.text } }))}
                    onEditChange={(value) => setEdits((current) => (current[item.id] ? { ...current, [item.id]: { ...current[item.id], value } } : current))}
                    onEditCancel={() => forgetDrafts([{ kind: "edit", id: item.id, base: edits[item.id]?.base ?? "", text: edits[item.id]?.value ?? "" }])}
                    onEditReload={() => setEdits((current) => {
                      const next: Record<string, { base: string; value: string }> = { ...current };
                      if (item.status === "author") next[item.id] = { base: item.text, value: item.text };
                      else delete next[item.id];
                      return next;
                    })}
                    onEditSave={() => saveEdit(item.id)}
                    onStatus={(kind, reason) => statusChange(kind, item.id, reason)}
                    onRemove={() => setRemoving(item)}
                  />
                ))}
              </PartBlock>
            ))}
          </div>
        </>
      )}
      {(filter !== "proposals" || !readable) && <References groups={model.references} />}
      <Dialog open={removing !== null} onOpenChange={(open) => { if (!open && !busy) setRemoving(null); }}>
        <DialogContent
          className="sm:max-w-md"
          onCloseAutoFocus={(event) => {
            if (!removedRef.current) return;
            event.preventDefault();
            removedRef.current = false;
            summaryRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("constitution.remove.title")}</DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere]">{t("constitution.remove.body", { text: removalText.current })}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => setRemoving(null)}>{t("constitution.remove.cancel")}</Button>
            <Button type="button" variant="destructive" disabled={busy} onClick={() => void confirmRemove()}>
              {busy ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />}
              {t("constitution.remove.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** A part of the Constitution: its name and what goes there, its items, and the author's new item for it. */
function PartBlock({ part, label, showEmpty, busy, draft, onOpen, onDraft, onCancel, onSubmit, children }: {
  part: ConstitutionPart;
  label: string;
  showEmpty: boolean;
  busy: boolean;
  draft: string | undefined;
  onOpen: () => void;
  onDraft: (text: string) => void;
  onCancel: () => void;
  onSubmit: () => Promise<boolean>;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const id = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const open = draft !== undefined;
  const submit = async () => {
    if (await onSubmit()) opener.current?.focus();
  };
  return (
    <section data-vision-section={part.section} aria-labelledby={`${id}-title`} className="space-y-2 rounded-xl border border-layer p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <h4 id={`${id}-title`} className="text-sm font-semibold">{label}</h4>
          <p className="text-xs text-muted-foreground">{t(`constitution.hint.${part.section}`)}</p>
        </div>
        <Button
          ref={opener}
          type="button"
          size="sm" className="[@media(pointer:coarse)]:min-h-11"
          variant="outline"
          aria-expanded={open}
          aria-label={t("constitution.add.openFor", { section: label })}
          disabled={busy || part.full}
          onClick={() => (open ? field.current?.focus() : onOpen())}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />{t("constitution.add.open")}
        </Button>
      </div>
      {part.full && <p className="text-xs text-muted-foreground">{t("constitution.add.full", { max: VISION_ITEMS_MAX })}</p>}
      {part.items.length > 0
        ? <ul className="space-y-2">{children}</ul>
        : showEmpty && <p className="text-sm text-muted-foreground">{t("constitution.empty.section")}</p>}
      {open && (
        <form className="space-y-2 rounded-lg border border-dashed p-3" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <Label htmlFor={`${id}-new`} className="text-xs font-medium">{t("constitution.add.label", { section: label })}</Label>
          <AutoTextarea ref={field} id={`${id}-new`} autoFocus aria-describedby={`${id}-new-hint`} value={draft} minRows={2} maxHeight={240} disabled={busy} onChange={(event) => onDraft(event.target.value)} className="text-sm" />
          <p id={`${id}-new-hint`} className="text-xs text-muted-foreground">{t("constitution.add.hint", { max: VISION_TEXT_MAX_CHARS })}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" className="[@media(pointer:coarse)]:min-h-11" disabled={busy || !draft.trim()} aria-describedby={!busy && !draft.trim() ? `${id}-why` : undefined}>
              {busy ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
              {t("constitution.add.save")}
            </Button>
            <Button type="button" size="sm" variant="ghost" className="[@media(pointer:coarse)]:min-h-11" disabled={busy} onClick={() => { onCancel(); opener.current?.focus(); }}>{t("constitution.add.cancel")}</Button>
          </div>
          {!busy && !draft.trim() && <p id={`${id}-why`} className="text-xs text-muted-foreground">{t("constitution.disabled.empty")}</p>}
        </form>
      )}
    </section>
  );
}

function StatusBadge({ item }: { item: VisionItem }) {
  const { t } = useTranslation();
  const look = STATUS_LOOK[item.status];
  const Icon = look.icon;
  const text = item.status === "proposed" ? t(`constitution.status.proposed.${item.by}`) : t(`constitution.status.${item.status}`);
  return (
    <span data-vision-badge="" className={cn(badgeVariants({ variant: "outline" }), "shrink-0 gap-1 font-medium", look.badge)}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />{text}
    </span>
  );
}

function History({ entries }: { entries: NonNullable<VisionItem["history"]> }) {
  const { t } = useTranslation();
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer py-1 font-medium">{t("constitution.history.title")}</summary>
      <ul className="list-disc space-y-0.5 pl-5">
        {entries.map((entry, index) => {
          const values = { date: entry.at.slice(0, 10), from: t(`constitution.history.word.${entry.from}`), to: t(`constitution.history.word.${entry.to}`), who: t(`constitution.history.who.${entry.by}`), reason: entry.reason ?? "" };
          return <li key={index}>{t(entry.reason ? "constitution.history.entryWhy" : "constitution.history.entry", values)}</li>;
        })}
      </ul>
    </details>
  );
}

/** One item: its text, whose it is, who wrote it and when, where it comes from, and what the author can do with it. */
function ItemRow({ item, busy, edit, onEdit, onEditChange, onEditCancel, onEditReload, onEditSave, onStatus, onRemove }: {
  item: ConstitutionItem;
  busy: boolean;
  edit: { base: string; value: string } | undefined;
  onEdit: () => void;
  onEditChange: (value: string) => void;
  onEditCancel: () => void;
  onEditReload: () => void;
  onEditSave: () => Promise<boolean>;
  onStatus: (kind: ConstitutionStatusAction, reason?: string) => Promise<boolean>;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [rejecting, setRejecting] = useState<string | null>(null);
  const buttons = useRef<Partial<Record<ConstitutionAction, HTMLButtonElement | null>>>({});
  const editField = useRef<HTMLTextAreaElement>(null);
  const editing = edit !== undefined;
  const stale = editing && (item.status !== "author" || item.text !== edit.base.trim());
  const look = STATUS_LOOK[item.status];

  const run = (action: ConstitutionAction) => {
    if (action === "edit") {
      if (editing) editField.current?.focus();
      else onEdit();
    } else if (action === "reject") {
      setRejecting((current) => current ?? "");
    } else if (action === "remove") {
      onRemove();
    } else {
      void onStatus(action);
    }
  };
  const reject = async () => {
    if (await onStatus("reject", rejecting ?? "")) setRejecting(null);
  };

  return (
    <li data-vision-item={item.id} data-vision-status={item.status} className={cn("space-y-2 rounded-xl border p-3", look.row)}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p data-vision-text="" className={cn("min-w-0 flex-1 whitespace-pre-line text-sm [overflow-wrap:anywhere]", item.status === "rejected" && "text-muted-foreground line-through")}>
          <span className="mr-1.5 text-xs text-muted-foreground">{item.id}</span>{item.text}
        </p>
        <StatusBadge item={item} />
      </div>
      <p data-vision-meta="" className="text-xs text-muted-foreground">
        {t(`constitution.written.${item.by}`)}
        {item.date && <> · <time dateTime={item.date}>{item.date}</time></>}
      </p>
      {item.source && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{t("constitution.source", { source: item.source })}</p>}
      {item.reason && <p className="text-xs text-muted-foreground">{t("constitution.why", { reason: item.reason })}</p>}
      {item.rejection?.reason && <p className="text-xs text-muted-foreground">{t("constitution.rejectedWhy", { reason: item.rejection.reason })}</p>}
      {item.history && item.history.length > 0 && <History entries={item.history} />}
      {item.status === "locked" && <p className="text-xs text-muted-foreground">{t("constitution.actions.lockedHint")}</p>}
      <div role="group" data-vision-actions="" aria-label={t("constitution.actions.label", { id: item.id })} className="flex flex-wrap gap-2">
        {item.actions.map((action) => {
          const Icon = ACTION_ICONS[action];
          return (
            <Button
              key={action}
              ref={(element) => { buttons.current[action] = element; }}
              type="button"
              size="sm"
              variant={action === "adopt" ? "default" : "outline"}
              className="[@media(pointer:coarse)]:min-h-11"
              aria-label={t(`constitution.actions.${action}For`, { id: item.id })}
              aria-expanded={action === "edit" ? editing : action === "reject" ? rejecting !== null : undefined}
              disabled={busy || (editing && action !== "edit")}
              onClick={() => run(action)}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />{t(`constitution.actions.${action}`)}
            </Button>
          );
        })}
      </div>
      {editing && (
        <div className="space-y-2">
          <BibleChangedNotice changed={stale} onReload={onEditReload} />
          <form className="space-y-2 rounded-lg border border-dashed p-3" onSubmit={(event) => { event.preventDefault(); void onEditSave(); }}>
            <Label htmlFor={`${id}-text`} className="text-xs font-medium">{t("constitution.edit.label", { id: item.id })}</Label>
            <AutoTextarea ref={editField} id={`${id}-text`} autoFocus aria-describedby={`${id}-text-hint`} value={edit.value} minRows={2} maxHeight={240} disabled={busy} onChange={(event) => onEditChange(event.target.value)} className="text-sm" />
            <p id={`${id}-text-hint`} className="text-xs text-muted-foreground">{t("constitution.edit.hint", { max: VISION_TEXT_MAX_CHARS })}</p>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm" className="[@media(pointer:coarse)]:min-h-11" disabled={busy || !edit.value.trim() || sameText(edit.value, edit.base)} aria-describedby={!busy && (!edit.value.trim() || sameText(edit.value, edit.base)) ? `${id}-why` : undefined}>
                {busy ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
                {t("constitution.edit.save")}
              </Button>
              <Button type="button" size="sm" variant="ghost" className="[@media(pointer:coarse)]:min-h-11" disabled={busy} onClick={() => { onEditCancel(); buttons.current.edit?.focus(); }}>{t("constitution.edit.cancel")}</Button>
            </div>
            {!busy && (!edit.value.trim() || sameText(edit.value, edit.base)) && <p id={`${id}-why`} className="text-xs text-muted-foreground">{t(edit.value.trim() ? "constitution.disabled.same" : "constitution.disabled.empty")}</p>}
          </form>
        </div>
      )}
      {rejecting !== null && item.actions.includes("reject") && (
        <form className="space-y-2 rounded-lg border border-dashed p-3" onSubmit={(event) => { event.preventDefault(); void reject(); }}>
          <Label htmlFor={`${id}-reason`} className="text-xs font-medium">{t("constitution.reject.reason", { id: item.id })}</Label>
          <Input id={`${id}-reason`} autoFocus value={rejecting} disabled={busy} onChange={(event) => setRejecting(event.target.value)} className="h-9 [@media(pointer:coarse)]:h-11" />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" className="[@media(pointer:coarse)]:min-h-11" disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Ban className="h-4 w-4" aria-hidden="true" />}
              {t("constitution.reject.confirm")}
            </Button>
            <Button type="button" size="sm" className="[@media(pointer:coarse)]:min-h-11" variant="ghost" disabled={busy} onClick={() => { setRejecting(null); buttons.current.reject?.focus(); }}>{t("constitution.reject.cancel")}</Button>
          </div>
        </form>
      )}
    </li>
  );
}

/** What the other files of the book already say that is part of the Constitution: read-only, each from its file, edited where it lives. */
function References({ groups }: { groups: readonly ConstitutionReferenceGroup[] }) {
  const { t } = useTranslation();
  const lists = new Set(["themes", "worldRules", "lockedDecisions"]);
  return (
    <details data-constitution-references="" className="group rounded-xl border border-layer p-3">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="block text-sm font-semibold">{t("constitution.references.title")}</span>
          <span className="block text-xs text-muted-foreground">{t("constitution.references.intro")}</span>
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground motion-safe:transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        {groups.map((group) => (
          <div key={group.file} data-constitution-from={group.file} className="min-w-0 space-y-2 rounded-lg bg-muted/30 p-3">
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground [overflow-wrap:anywhere]"><FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{t("constitution.references.from", { file: group.file })}</p>
            {group.problem && <p className="text-xs font-medium text-amber-800 dark:text-amber-300 [overflow-wrap:anywhere]">{t("constitution.references.unreadable", { file: group.file, problem: group.problem })}</p>}
            <dl className="space-y-2">
              {group.parts.map((part) => (
                <div key={part.key} data-constitution-reference={part.key}>
                  <dt className="text-xs font-medium text-foreground">{t(`constitution.references.${part.key}`)}</dt>
                  <dd className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                    {part.values.length === 0
                      ? <span className="italic">{t("constitution.references.none")}</span>
                      : lists.has(part.key)
                        ? <ul className="list-disc space-y-0.5 pl-5">{part.values.map((value, index) => <li key={value.id ?? index}>{value.id && <span className="mr-1.5 text-xs">{value.id}</span>}{value.text}</li>)}</ul>
                        : part.values.map((value, index) => <p key={index} className={cn("whitespace-pre-line", part.key === "description" && "line-clamp-6")}>{value.text}</p>)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </details>
  );
}
