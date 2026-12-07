import { memo, useId, useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, BetweenHorizontalEnd, BetweenHorizontalStart, BookOpen, Bot, CheckCircle2, History, Hourglass, Info, Loader2, Lock, MoreHorizontal, PenLine, RefreshCcw, Repeat, RotateCcw, Save, ScanSearch, Sparkles, Trash2, TriangleAlert, Undo2 } from "lucide-react";
import type { OutlineChapterEntry, UnitConsolidationState } from "narrarium-engine";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { EntryStatus } from "@/outline/outlineModel";
import type { EntryDraft } from "@/components/outline/useOutlineEditor";
import { DesignSection } from "@/components/outline/DesignSection";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { UnitFlagChips, UnitPhaseChip } from "@/components/environment/UnitPhaseChip";
import type { Ghostwriter } from "@/types/book";
import { cn } from "@/lib/utils";
import { formatCount } from "@/autopilot/format";
import { editorialRunHref } from "@/editorial/links";

/** The value of the ghostwriter field that stands for the book's ghostwriter: no ghostwriter in the entry. */
const BOOK_GHOSTWRITER = "__book__";

export interface OutlineEntryHandlers {
  onEdit: (number: number, patch: Partial<Pick<EntryDraft, "title" | "body" | "ghostwriter" | "design">>) => void;
  onSave: (number: number) => void;
  onDiscard: (number: number) => void;
  onInsert: (number: number, where: "before" | "after") => void;
  onMove: (number: number, direction: "up" | "down") => void;
  onRemove: (number: number) => void;
  onFocusEntry: (number: number) => void;
  /** Approval in Design (§5.2): select the entry for a batch, approve (consolidate) it as it is saved, reopen it. */
  onSelect?: (number: number, selected: boolean) => void;
  onApprove?: (number: number) => void;
  onReopen?: (number: number) => void;
  /** The AI actions of the entry, in a menu of their own (B02): never run by saving, reached without selecting text. */
  onAssist?: (kind: "develop" | "check", number: number) => void;
  /** «Regenerate with a prompt» (B05): a proposal of the Brainstormer beside the entry, allowed on a consolidated entry too (adopted once reopened). */
  onRegenerate?: (number: number) => void;
}

export interface OutlineEntryCardProps extends OutlineEntryHandlers {
  bookId: string;
  entry: OutlineChapterEntry;
  draft: EntryDraft | undefined;
  dirty: boolean;
  status: EntryStatus;
  ghostwriters: readonly Ghostwriter[];
  first: boolean;
  last: boolean;
  busy: boolean;
  /** What changed in the entry, as «What changed» tells it (what the autopilot will do about a change it has not followed yet): absent when nothing is worth saying. */
  change?: string;
  /** What the page adds to the text of the entry (the assistant of the context menu registers it). */
  renderBody?: (props: { number: number; textareaRef: React.RefObject<HTMLTextAreaElement | null>; value: string; onChange: (value: string) => void }) => ReactNode;
  /** The consolidation of the entry in Design (absent: the page does not show it). A consolidated entry is read-only until it is reopened. */
  consolidation?: UnitConsolidationState;
  /** What holds its approval now: a draft of the Synopsis that waits for a choice (decided in the Studio, at `draftsHref`), or its unsaved changes. */
  approvalBlocked?: "drafts" | "unsaved";
  draftsHref?: string;
  /** How many drafts of this chapter wait for the author's choice (`waitingSynopsisDrafts`): what the reason says when it is «drafts». */
  draftCount?: number;
  /** What the last approval or reopening of the entry did, in words. */
  notice?: string;
  /** The entry is in the selection of a batch. */
  selected?: boolean;
  /** What the page draws under the fields of the entry: the persistent instructions of the chapter. */
  renderInstructions?: (number: number) => ReactNode;
}

function StatusItem({ icon, children, className }: { icon: ReactNode; children: ReactNode; className?: string }) {
  return <li className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium", className)}>{icon}{children}</li>;
}

/**
 * One entry of the Outline: its number and title, what became of it (in words and with an icon, never by colour alone), its fields and its
 * actions. Every field and button names its chapter, so that a screen reader that lists them tells one entry from another.
 */
export const OutlineEntryCard = memo(function OutlineEntryCard(props: OutlineEntryCardProps) {
  const { bookId, entry, draft, dirty, status, ghostwriters, first, last, busy } = props;
  const { t } = useTranslation();
  const number = entry.number;
  const id = useId();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  // A move or an insert chosen in «More» gives the focus to the entry it lands on (the page does it): the menu does not take it back to its button.
  const handOff = useRef(false);
  const title = draft?.title ?? entry.title;
  const body = draft?.body ?? entry.body;
  const ghostwriter = draft ? draft.ghostwriter : entry.ghostwriter ?? null;
  const missing = ghostwriter && !ghostwriters.some((candidate) => candidate.slug === ghostwriter) ? ghostwriter : null;
  const headingId = `outline-chapter-${number}-title`;
  const savedTitle = entry.title.trim();
  const consolidation = props.consolidation;
  // A consolidated design is what the Script and the prose build on: it changes only once it is reopened.
  const locked = consolidation?.phase === "consolidated";

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!event.altKey || busy) return;
    if (event.key === "ArrowUp" && !first) {
      event.preventDefault();
      props.onMove(number, "up");
    } else if (event.key === "ArrowDown" && !last) {
      event.preventDefault();
      props.onMove(number, "down");
    }
  };

  // Approving is offered for an entry with content that is not approved as it is now; what holds it (a draft that waits, unsaved changes) is said beside it.
  const approvable = Boolean(consolidation && props.onApprove && consolidation.phase !== "todo" && !(locked && !consolidation.flags.modified));
  const again = Boolean(consolidation && (consolidation.phase === "consolidated" || consolidation.flags.reopened));
  const blocked = approvable ? props.approvalBlocked : undefined;
  const reasonId = `${id}-approve-reason`;
  const coarse = "[@media(pointer:coarse)]:min-h-11";
  const item = cn("gap-2", coarse);

  return (
    <article
      id={`outline-chapter-${number}`}
      tabIndex={-1}
      aria-labelledby={headingId}
      data-outline-entry={number}
      onKeyDown={onKeyDown}
      onFocusCapture={() => props.onFocusEntry(number)}
      className={cn("space-y-3 rounded-2xl border border-layer bg-card p-4 shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring", dirty && "border-primary/60")}
    >
      <div className="flex flex-wrap items-start gap-2">
        {props.onSelect && (
          <label className="flex shrink-0 items-center justify-center pt-1 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11 [@media(pointer:coarse)]:pt-0">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary [@media(pointer:coarse)]:h-5 [@media(pointer:coarse)]:w-5"
              checked={props.selected === true}
              aria-label={t("environments.consolidation.select", { number })}
              data-outline-select={number}
              onChange={(event) => props.onSelect?.(number, event.target.checked)}
            />
          </label>
        )}
        <h3 id={headingId} className="min-w-0 flex-1 basis-48 font-serif text-lg font-semibold leading-tight">
          {t("outline.entry.heading", { number })}
          <span className="font-sans text-base font-normal text-muted-foreground"> — {savedTitle || t("outline.entry.untitled")}</span>
        </h3>
        <div role="group" aria-label={t("outline.entry.actions", { number })} className="flex flex-wrap items-center justify-end gap-1">
          {approvable && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={cn("h-8", coarse)}
              aria-label={t(again ? "environments.consolidation.approveEntryAgain" : "environments.consolidation.approveEntry", { number })}
              aria-describedby={blocked ? reasonId : undefined}
              onClick={() => props.onApprove?.(number)}
              disabled={busy || Boolean(blocked)}
              data-outline-action="approve"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />{t(again ? "environments.consolidation.approveAgain" : "environments.consolidation.approve")}
            </Button>
          )}
          {locked && props.onReopen && (
            <Button type="button" variant="outline" size="sm" className={cn("h-8", coarse)} aria-label={t("environments.consolidation.reopenEntry", { number })} onClick={() => props.onReopen?.(number)} disabled={busy} data-outline-action="reopen">
              <RotateCcw className="h-4 w-4" aria-hidden="true" />{t("environments.consolidation.reopen")}
            </Button>
          )}
          {(props.onAssist || props.onRegenerate) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="sm" className={cn("h-8 px-2", coarse)} aria-label={t("outline.entry.aiActions", { number })} title={t("outline.entry.aiActions", { number })} disabled={busy || (locked && !props.onRegenerate)} data-outline-action="ai"><Sparkles className="h-4 w-4" aria-hidden="true" />{t("outline.entry.ai")}</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {props.onAssist && <DropdownMenuItem className={item} disabled={locked} onSelect={() => props.onAssist?.("develop", number)}><Sparkles className="h-4 w-4" aria-hidden="true" />{t("outline.assist.develop")}</DropdownMenuItem>}
                {props.onAssist && <DropdownMenuItem className={item} disabled={locked} onSelect={() => props.onAssist?.("check", number)}><ScanSearch className="h-4 w-4" aria-hidden="true" />{t("outline.assist.check")}</DropdownMenuItem>}
                {props.onRegenerate && <DropdownMenuItem className={item} onSelect={() => props.onRegenerate?.(number)} data-outline-action="regenerate"><Repeat className="h-4 w-4" aria-hidden="true" />{t("environments.regenerate.action")}</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {/* What changes the place of the entry in the Synopsis, the rounds with the room and the deletion: in a menu of their own, so the row keeps to what is used most. */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="sm" className={cn("h-8 px-2", coarse)} aria-label={t("outline.entry.more", { number })} title={t("outline.entry.more", { number })} disabled={busy} data-outline-action="more"><MoreHorizontal className="h-4 w-4" aria-hidden="true" />{t("outline.entry.moreLabel")}</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" onCloseAutoFocus={(event) => { if (!handOff.current) return; handOff.current = false; event.preventDefault(); }}>
              <DropdownMenuItem className={item} disabled={first} onSelect={() => { handOff.current = true; props.onMove(number, "up"); }} aria-keyshortcuts="Alt+ArrowUp" data-outline-action="move-up"><ArrowUp className="h-4 w-4" aria-hidden="true" />{t("outline.entry.moveUp")}<DropdownMenuShortcut aria-hidden="true">Alt+↑</DropdownMenuShortcut></DropdownMenuItem>
              <DropdownMenuItem className={item} disabled={last} onSelect={() => { handOff.current = true; props.onMove(number, "down"); }} aria-keyshortcuts="Alt+ArrowDown" data-outline-action="move-down"><ArrowDown className="h-4 w-4" aria-hidden="true" />{t("outline.entry.moveDown")}<DropdownMenuShortcut aria-hidden="true">Alt+↓</DropdownMenuShortcut></DropdownMenuItem>
              <DropdownMenuItem className={item} onSelect={() => { handOff.current = true; props.onInsert(number, "before"); }} data-outline-action="insert-before"><BetweenHorizontalStart className="h-4 w-4" aria-hidden="true" />{t("outline.entry.insertBefore")}</DropdownMenuItem>
              <DropdownMenuItem className={item} onSelect={() => { handOff.current = true; props.onInsert(number, "after"); }} data-outline-action="insert-after"><BetweenHorizontalEnd className="h-4 w-4" aria-hidden="true" />{t("outline.entry.insertAfter")}</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild className={item}>
                <Link to={editorialRunHref(bookId, { preset: "chapter-design", chapter: number, mode: "refine" })} data-outline-action="editorial-run"><Repeat className="h-4 w-4" aria-hidden="true" />{t("outline.entry.editorialRun")}</Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className={cn(item, "text-destructive focus:text-destructive")} onSelect={() => props.onRemove(number)} data-outline-action="remove"><Trash2 className="h-4 w-4" aria-hidden="true" />{t("outline.entry.remove")}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {blocked && (
        <p id={reasonId} data-outline-approve-blocked={blocked} className="flex flex-wrap items-start gap-x-2 gap-y-1 text-xs text-foreground">
          {blocked === "drafts" ? <Hourglass className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" /> : <PenLine className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
          <span className="min-w-0">{blocked === "drafts" ? t("environments.consolidation.blockedDrafts", { count: props.draftCount ?? 1 }) : t("environments.consolidation.blockedUnsaved")}</span>
          {blocked === "drafts" && props.draftsHref && <Link to={props.draftsHref} className="inline-flex min-h-6 items-center font-medium underline underline-offset-4 [@media(pointer:coarse)]:min-h-11">{t("environments.consolidation.openDrafts", { number })}</Link>}
        </p>
      )}
      {props.notice && <p data-outline-entry-notice="" className="text-xs text-muted-foreground">{props.notice}</p>}

      <ul aria-label={t("outline.status.label")} className="flex flex-wrap gap-1.5">
        {consolidation && <UnitPhaseChip level="design" phase={consolidation.phase} />}
        {consolidation && <UnitFlagChips flags={consolidation.flags} />}
        {status.origin === "autopilot"
          ? <StatusItem icon={<Bot className="h-3.5 w-3.5" aria-hidden="true" />} className="text-muted-foreground">{t("outline.status.autopilot")}</StatusItem>
          : <StatusItem icon={<PenLine className="h-3.5 w-3.5" aria-hidden="true" />} className="border-primary/40 text-foreground">{t("outline.status.author")}</StatusItem>}
        {status.written && (
          <StatusItem icon={<BookOpen className="h-3.5 w-3.5" aria-hidden="true" />} className="text-foreground">
            <Link to={`/app/books/${encodeURIComponent(bookId)}/chapters/${encodeURIComponent(status.written.slug)}`} className="inline-flex min-h-6 items-center underline underline-offset-4">{t("outline.status.written")}</Link>
          </StatusItem>
        )}
        {status.frozen && <StatusItem icon={<Lock className="h-3.5 w-3.5" aria-hidden="true" />} className="text-foreground">{t("outline.status.frozen")}</StatusItem>}
        {status.approved && <StatusItem icon={<CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />} className="text-emerald-700 dark:text-emerald-400">{t("outline.status.approved")}</StatusItem>}
        {status.replan && <StatusItem icon={<RefreshCcw className="h-3.5 w-3.5" aria-hidden="true" />} className="text-amber-800 dark:text-amber-300">{t("outline.status.replan")}</StatusItem>}
        {props.change && <StatusItem icon={<History className="h-3.5 w-3.5" aria-hidden="true" />} className="border-amber-500/50 text-amber-900 dark:text-amber-200">{props.change}</StatusItem>}
      </ul>

      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-title`} className="text-xs text-muted-foreground">{t("outline.entry.titleLabel")}</Label>
          <Input id={`${id}-title`} data-outline-field="title" aria-label={t("outline.entry.title", { number })} value={title} maxLength={400} readOnly={locked} onChange={(event) => props.onEdit(number, { title: event.target.value })} className="h-9" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-ghostwriter`} className="text-xs text-muted-foreground">{t("outline.entry.ghostwriterLabel")}</Label>
          <Select value={ghostwriter ?? BOOK_GHOSTWRITER} disabled={locked} onValueChange={(value) => props.onEdit(number, { ghostwriter: value === BOOK_GHOSTWRITER ? null : value })}>
            <SelectTrigger id={`${id}-ghostwriter`} className="h-9 [@media(pointer:coarse)]:h-11" aria-label={t("outline.entry.ghostwriter", { number })}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={BOOK_GHOSTWRITER}>{t("outline.entry.ghostwriterDefault")}</SelectItem>
              {ghostwriters.map((candidate) => <SelectItem key={candidate.slug} value={candidate.slug}>{candidate.name || candidate.slug}</SelectItem>)}
              {missing && <SelectItem value={missing}>{t("outline.entry.ghostwriterMissingOption", { slug: missing })}</SelectItem>}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${id}-body`} className="text-xs text-muted-foreground">{t("outline.entry.bodyLabel")}</Label>
        {props.renderBody ? props.renderBody({ number, textareaRef, value: body, onChange: (value) => props.onEdit(number, { body: value }) }) : null}
        <AutoTextarea
          ref={textareaRef}
          id={`${id}-body`}
          data-outline-field="body"
          aria-label={t("outline.entry.body", { number })}
          value={body}
          readOnly={locked}
          minRows={3}
          maxHeight={480}
          onChange={(event) => props.onEdit(number, { body: event.target.value })}
          placeholder={t("outline.entry.bodyPlaceholder")}
          className="text-sm leading-6"
        />
      </div>

      <DesignSection number={number} design={entry.design} draft={draft?.design} busy={busy || locked} onChange={(design) => props.onEdit(number, { design })} />

      {locked && <p className="flex items-start gap-1.5 text-xs text-muted-foreground"><Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />{t("environments.consolidation.readOnly")}</p>}

      {props.renderInstructions?.(number)}

      {(missing || status.warnings.length > 0) && (
        <ul className="space-y-1 text-xs text-amber-800 dark:text-amber-300">
          {missing && <li className="flex items-start gap-1.5"><TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />{t("outline.warning.ghostwriterMissing", { slug: missing })}</li>}
          {status.warnings.map((warning, index) => (
            <li key={`${warning.code}-${index}`} className="flex items-start gap-1.5">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0">
                {t(`outline.warning.${warning.code}`, { defaultValue: t("outline.warning.other") })}
                <details className="text-muted-foreground"><summary className="cursor-pointer">{t("outline.warning.details")}</summary><span lang="en" className="break-words">{warning.message}</span></details>
              </span>
            </li>
          ))}
        </ul>
      )}

      {dirty && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
          {/* What saving does to a chapter the autopilot already closed or has in its hands, said before the author saves: it may ask, rewrite the chapter, only report it, or tell it once and decide when the chapter is closed. */}
          {status.afterChange && (
            <p id={`${id}-after-change`} className="flex w-full items-start gap-1.5 text-xs text-foreground">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
              {t(`outline.written.${status.afterChange}`, { count: 1, numbers: [formatCount(number)] })}
            </p>
          )}
          <span className="mr-auto inline-flex items-center gap-1.5 text-xs font-medium text-foreground"><PenLine className="h-3.5 w-3.5" aria-hidden="true" />{t("outline.entry.unsaved")}</span>
          <Button type="button" size="sm" variant="ghost" aria-label={t("outline.entry.discard", { number })} onClick={() => props.onDiscard(number)} disabled={busy}><Undo2 className="h-4 w-4" aria-hidden="true" />{t("outline.entry.discardLabel")}</Button>
          <Button type="button" size="sm" aria-label={t("outline.entry.save", { number })} aria-describedby={status.afterChange ? `${id}-after-change` : undefined} onClick={() => props.onSave(number)} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}{t("common.save")}
          </Button>
        </div>
      )}
    </article>
  );
});
