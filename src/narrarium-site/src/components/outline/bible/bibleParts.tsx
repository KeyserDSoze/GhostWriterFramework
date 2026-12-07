import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Info, Loader2, Save } from "lucide-react";
import { BookConflictError, type DesignFinding } from "narrarium-engine";
import "@/i18n/design";
import "@/i18n/bibleStudio";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { FileChangedNotice } from "@/components/book/FileChangedNotice";
import type { OutlineSource } from "@/outline/outlineSource";
import { cn } from "@/lib/utils";

/** The small parts the Bible's sections share: a titled section, the icon of a finding, the save of a file of the book, a form that follows its file, the row that says how a save went. */

/** What a part of the Bible says to anyone who opens it: its name, one line of what it holds, and whether it has changes not saved yet. */
interface BibleAccordionProps {
  id: string;
  title: string;
  /** One line: the state of the part, readable without opening it. */
  summary: ReactNode;
  /** Who reads what is written here: the agents, or only the author. */
  readBy?: string;
  open: boolean;
  onToggle: () => void;
  dirty?: boolean;
  /** `true`: the part needs the author (a proposal, a question, a warning): its header says so. */
  attention?: boolean;
  children: ReactNode;
}

/**
 * A part of the Bible as an accordion: a header that is a button (`aria-expanded`, `aria-controls`) with its summary, and a panel drawn the first time it opens and then kept (hidden when closed), so that a
 * draft in it is never lost by closing it.
 */
export function BibleAccordion({ id, title, summary, readBy, open, onToggle, dirty = false, attention = false, children }: BibleAccordionProps) {
  const { t } = useTranslation();
  return (
    <Disclosure
      id={id}
      level={3}
      region
      panel="keep"
      title={title}
      summary={summary}
      attention={attention}
      open={open}
      onOpenChange={() => onToggle()}
      data={{ "data-bible-accordion": id, "data-state": open ? "open" : "closed" }}
      toggleData={{ "data-bible-accordion-toggle": "" }}
      summaryData={{ "data-bible-summary": "" }}
      badge={dirty ? <span data-bible-dirty="" className="shrink-0 rounded-full border border-amber-500/60 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">{t("design.bible.unsaved")}</span> : undefined}
    >
      {readBy && <p data-bible-read-by="" className="max-w-3xl text-sm text-muted-foreground">{readBy}</p>}
      <BibleSaveScope section={id}>{children}</BibleSaveScope>
    </Disclosure>
  );
}

/** The advanced part of an accordion (rarely used, or generated): closed until the author opens it, drawn only then and kept. A link to its anchor opens it. */
export function BibleDisclosure({ id, title, hint, open, onToggle, children }: { id: string; title: string; hint?: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <Disclosure id={id} variant="inline" level={4} region panel="keep" title={title} {...(hint ? { summary: hint } : {})} open={open} onOpenChange={() => onToggle()} data={{ "data-bible-disclosure": id }}>
      {children}
    </Disclosure>
  );
}

export function FindingIcon({ finding }: { finding: DesignFinding }) {
  return finding.severity === "warning"
    ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
    : <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />;
}

/** Save a file of `bible/`, expecting it as it was read: what changed elsewhere is never overwritten. */
export function useBibleSave(source: OutlineSource | null, onSaved: () => void) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const save = async (path: string, content: string, expectedHash: string | null, label: string, okText?: string): Promise<boolean> => {
    if (!source) return false;
    setBusy(true);
    setMessage(null);
    try {
      await source.commit([{ path, content, expectedHash }], `Bible: ${label}`);
      setMessage({ tone: "ok", text: [okText, t("design.bible.savedIn", { file: path })].filter(Boolean).join(" ") });
      onSaved();
      return true;
    } catch (error) {
      const conflict = error instanceof BookConflictError;
      setMessage({ tone: "error", text: conflict ? t("design.bible.conflict") : t("design.bible.saveFailed") });
      if (conflict) onSaved();
      return false;
    } finally {
      setBusy(false);
    }
  };
  const saveRendered = async (path: string, render: () => string | null, expectedHash: string | null, label: string, okText?: string): Promise<boolean> => {
    let content: string | null;
    try {
      content = render();
    } catch {
      setMessage({ tone: "error", text: t("design.bible.saveFailed") });
      return false;
    }
    if (content === null) {
      setMessage({ tone: "error", text: t("design.bible.saveFailed") });
      return false;
    }
    return save(path, content, expectedHash, label, okText);
  };
  return { busy, message, save, saveRendered };
}

/** A form that follows what the file says while the author has not changed it (the autopilot, a sync, another tab may change the file). */
export function useFollowingForm<T>(initial: T, revision: string | null = JSON.stringify(initial)): [T, (next: T) => void, string | null, () => void] {
  const key = JSON.stringify(initial);
  const [state, setState] = useState<{ key: string; revision: string | null; value: T; edited: boolean }>({ key, revision, value: initial, edited: false });
  if (state.key !== key && (!state.edited || JSON.stringify(state.value) === key)) setState({ key, revision, value: initial, edited: false });
  return [state.value, (next) => setState((current) => ({ ...current, value: next, edited: true })), state.revision, () => setState({ key, revision, value: initial, edited: false })];
}

export function BibleChangedNotice({ changed, onReload }: { changed: boolean; onReload: () => void }) {
  const { t } = useTranslation();
  return changed ? <FileChangedNotice message={t("design.bible.changedElsewhere")} reloadLabel={t("design.bible.reloadDraft")} onReload={onReload} /> : null;
}

interface BibleSavePart {
  /** The accordion the draft is in, so that its header can say there is something unsaved. */
  section?: string;
  dirty: boolean;
  save: () => boolean | Promise<boolean>;
  batch?: BibleSaveBatch;
}

/** Multiple drafts of the same file, composed into one optimistic-locking write. */
export interface BibleSaveBatch {
  key: string;
  content: string | null;
  apply: (content: string | null) => string | null;
  commit: (content: string | null) => boolean | Promise<boolean>;
  afterSave: () => void;
}

interface BibleSaveContextValue {
  register: (id: string, part: BibleSavePart) => () => void;
}

const BibleSaveContext = createContext<BibleSaveContextValue | null>(null);

/** Save points inside the Bible, combined into the Synopsis page's own Save action. */
export function useBibleSaveRegistry() {
  const [parts, setParts] = useState<Map<string, BibleSavePart>>(() => new Map());
  const register = useCallback((id: string, part: BibleSavePart) => {
    setParts((current) => {
      const next = new Map(current);
      next.set(id, part);
      return next;
    });
    return () => {
      setParts((current) => {
        if (!current.has(id)) return current;
        const next = new Map(current);
        next.delete(id);
        return next;
      });
    };
  }, []);
  const dirty = useMemo(() => [...parts.values()].some((part) => part.dirty), [parts]);
  const dirtySections = useMemo(() => new Set([...parts.values()].filter((part) => part.dirty && part.section).map((part) => part.section!)), [parts]);
  const saveAll = useCallback(async (): Promise<boolean> => {
    let saved = true;
    const pending = [...parts.values()].filter((part) => part.dirty);
    const consumed = new Set<BibleSavePart>();
    for (const part of pending) {
      if (consumed.has(part)) continue;
      if (!part.batch) {
        if (!(await part.save())) saved = false;
        continue;
      }
      const group = pending.filter((candidate) => candidate.batch?.key === part.batch?.key);
      group.forEach((candidate) => consumed.add(candidate));
      let content = part.batch.content;
      try {
        for (const candidate of group) {
          if (!candidate.batch) continue;
          content = candidate.batch.apply(content);
          if (content === null) break;
        }
      } catch {
        content = null;
      }
      const committed = await part.batch.commit(content);
      if (committed) group.forEach((candidate) => candidate.batch?.afterSave());
      else saved = false;
    }
    return saved;
  }, [parts]);
  const value = useMemo(() => ({ register }), [register]);
  return { value, dirty, dirtySections, saveAll };
}

/** The drafts registered inside it belong to this accordion: the registry knows which parts of the Bible have unsaved changes. */
export function BibleSaveScope({ section, children }: { section: string; children: ReactNode }) {
  const parent = useContext(BibleSaveContext);
  const value = useMemo<BibleSaveContextValue | null>(() => (parent ? { register: (id, part) => parent.register(id, { ...part, section }) } : null), [parent, section]);
  return <BibleSaveContext.Provider value={value}>{children}</BibleSaveContext.Provider>;
}

export function BibleSaveProvider({ value, children }: { value: BibleSaveContextValue; children: ReactNode }) {
  return <BibleSaveContext.Provider value={value}>{children}</BibleSaveContext.Provider>;
}

/** Registers one explicit file editor as part of the Bible's compound Save action. */
export function useRegisterBibleSave(id: string, dirty: boolean, save: () => boolean | Promise<boolean>, batch?: BibleSaveBatch) {
  const context = useContext(BibleSaveContext);
  const saveRef = useRef(save);
  saveRef.current = save;
  const batchRef = useRef(batch);
  batchRef.current = batch;
  const key = batch?.key;
  useEffect(() => context?.register(id, {
    dirty,
    save: () => saveRef.current(),
    ...(key ? { batch: {
      key,
      content: batchRef.current?.content ?? null,
      apply: (content) => batchRef.current?.apply(content) ?? null,
      commit: (content) => batchRef.current?.commit(content) ?? false,
      afterSave: () => batchRef.current?.afterSave(),
    } } : {}),
  }), [context, dirty, id, key]);
}

/** The save of a form of the Bible, with how it went; off while nothing changed, and then it says so. */
export function SaveRow({ busy, disabled, label, message }: { busy: boolean; disabled: boolean; label: string; message: { tone: "ok" | "error"; text: string } | null }) {
  const { t } = useTranslation();
  const id = useId();
  const idle = disabled && !busy && !message;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="submit" size="sm" className="[@media(pointer:coarse)]:min-h-11" disabled={busy || disabled} aria-describedby={idle ? id : undefined}>{busy ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}{label}</Button>
      <p id={id} role="status" className={cn("text-xs", message?.tone === "error" ? "font-medium text-destructive" : "text-muted-foreground")}>{message?.text ?? (idle ? t("bibleStudio.save.nothing") : "")}</p>
    </div>
  );
}
