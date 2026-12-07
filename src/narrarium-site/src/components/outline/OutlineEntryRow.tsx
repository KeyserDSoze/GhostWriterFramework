import { memo, useId, useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, BetweenHorizontalEnd, BetweenHorizontalStart, BookOpen, Bot, CheckCircle2, ChevronDown, ChevronRight, CircleDashed, FileWarning, History, Hourglass, Info, Loader2, Lock, MoreHorizontal, PenLine, RefreshCcw, Repeat, RotateCcw, Save, ScanSearch, Sparkles, Trash2, TriangleAlert, Undo2, X } from "lucide-react";
import type { OutlineChapterEntry, UnitConsolidationState } from "narrarium-engine";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { EntryStatus } from "@/outline/outlineModel";
import { entryAction, excerptOf, phaseWord, type EntryChip } from "@/outline/entryState";
import type { EntryDraft } from "@/components/outline/useOutlineEditor";
import { DesignSection } from "@/components/outline/DesignSection";
import { Disclosure } from "@/components/ui/Disclosure";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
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
  /** Opens the entry to edit it (focus on its title), or closes it (focus on its row), or opens another one beside it. */
  onToggle: (number: number) => void;
  onOpen: (number: number) => void;
  /** Approval in Design (§5.2): select the entry for a batch, approve (consolidate) it as it is saved, reopen it. */
  onSelect?: (number: number, selected: boolean) => void;
  onApprove?: (number: number) => void;
  onReopen?: (number: number) => void;
  /** The AI actions of the entry, in a menu of their own (B02): never run by saving, reached without selecting text. */
  onAssist?: (kind: "develop" | "check", number: number) => void;
  /** «Regenerate with a prompt» (B05): a proposal of the Brainstormer beside the entry, allowed on a consolidated entry too (adopted once reopened). */
  onRegenerate?: (number: number) => void;
}

export interface OutlineEntryRowProps extends OutlineEntryHandlers {
  bookId: string;
  entry: OutlineChapterEntry;
  draft: EntryDraft | undefined;
  dirty: boolean;
  status: EntryStatus;
  /** The one state the row shows (`entryChip`). */
  chip: EntryChip;
  expanded: boolean;
  ghostwriters: readonly Ghostwriter[];
  first: boolean;
  last: boolean;
  /** The chapters before and after in the list on the screen: what «Previous» and «Next» of the opened entry open. */
  previous: number | null;
  next: number | null;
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
  /** What the page draws under the fields of the opened entry: the persistent instructions of the chapter. */
  renderInstructions?: (number: number) => ReactNode;
}

const CHIP_ICONS: Record<EntryChip, typeof CheckCircle2> = {
  unreadable: FileWarning,
  unsaved: PenLine,
  decide: Hourglass,
  modified: History,
  reopened: RotateCcw,
  approved: CheckCircle2,
  empty: CircleDashed,
  notApproved: CircleDashed,
};

const CHIP_TONES: Record<EntryChip, string> = {
  unreadable: "border-destructive/60 text-destructive",
  unsaved: "border-primary/60 text-foreground",
  decide: "border-amber-500/50 text-amber-900 dark:text-amber-200",
  modified: "border-amber-500/50 text-amber-900 dark:text-amber-200",
  reopened: "border-orange-500/50 text-orange-900 dark:text-orange-200",
  approved: "border-emerald-600/50 text-emerald-800 dark:text-emerald-300",
  empty: "text-muted-foreground",
  notApproved: "text-muted-foreground",
};

/** The state of a row, in words and with an icon (never by colour alone); `detail` is everything else true of the entry, on hover and in the opened entry. */
export function EntryChipLabel({ chip, detail }: { chip: EntryChip; detail?: string }) {
  const { t } = useTranslation();
  const Icon = CHIP_ICONS[chip];
  return (
    <span data-outline-chip={chip} title={detail} className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium", CHIP_TONES[chip])}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{t(`outline.state.${chip}`)}
    </span>
  );
}

function StatusItem({ icon, children, className }: { icon: ReactNode; children: ReactNode; className?: string }) {
  return <li className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium", className)}>{icon}{children}</li>;
}

/**
 * One chapter of the Synopsis. Closed it is a row: its number and title, the first lines of what happens, ONE state (`chip`) and ONE action (`entryAction`), and a menu
 * for what changes its place. Opened it is the editor of the entry: title, what happens, the help of the AI, and the rare things (ghostwriter, design, persistent
 * instructions) each in its own disclosure with a line that says what is inside. A closed row draws nothing else. Every field and button names its chapter.
 */
export const OutlineEntryRow = memo(function OutlineEntryRow(props: OutlineEntryRowProps) {
  const { bookId, entry, draft, dirty, status, chip, expanded, busy } = props;
  const { t } = useTranslation();
  const number = entry.number;
  const id = useId();
  const handOff = useRef(false);
  const title = draft?.title ?? entry.title;
  const body = draft?.body ?? entry.body;
  const headingId = `outline-chapter-${number}-title`;
  const panelId = `${id}-editor`;
  const savedTitle = entry.title.trim();
  const consolidation = props.consolidation;
  const locked = consolidation?.phase === "consolidated";
  const action = consolidation && props.onApprove ? entryAction(chip, consolidation) : chip === "unsaved" ? "save" : "write";
  const coarse = "[@media(pointer:coarse)]:min-h-11";
  const item = cn("gap-2", coarse);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!event.altKey || busy) return;
    if (event.key === "ArrowUp" && !props.first) {
      event.preventDefault();
      props.onMove(number, "up");
    } else if (event.key === "ArrowDown" && !props.last) {
      event.preventDefault();
      props.onMove(number, "down");
    }
  };

  const words = (key: string, options?: Record<string, unknown>) => t(key, options) as string;
  // Everything true of the entry, in words: on hover over its state and, listed, in the opened entry.
  const detail = [
    consolidation ? words(`outline.state.${phaseWord(consolidation.phase)}`) : null,
    consolidation?.flags.modified ? words("outline.state.modified") : null,
    status.origin === "autopilot" ? words("outline.status.autopilot") : words("outline.status.author"),
    status.written ? words("outline.status.written") : null,
    status.frozen ? words("outline.status.frozen") : null,
    status.approved ? words("outline.status.approved") : null,
    status.replan ? words("outline.status.replan") : null,
    props.change ?? null,
  ].filter((text): text is string => Boolean(text)).join(" · ");
  const excerpt = excerptOf(body);
  const issues = status.warnings.length + (status.missingGhostwriter ? 1 : 0);
  const ghostwriter = draft ? draft.ghostwriter : entry.ghostwriter ?? null;
  const missing = ghostwriter && !props.ghostwriters.some((candidate) => candidate.slug === ghostwriter) ? ghostwriter : null;
  const ghostwriterName = ghostwriter ? props.ghostwriters.find((candidate) => candidate.slug === ghostwriter)?.name || ghostwriter : t("outline.entry.ghostwriterDefault");
  const primary = (() => {
    if (action === "save") return expanded ? null : (
      <Button type="button" size="sm" className={cn("h-8", coarse)} aria-label={t("outline.entry.save", { number })} aria-describedby={status.afterChange ? `${id}-after-change` : undefined} onClick={() => props.onSave(number)} disabled={busy} data-outline-action="save-row">
        <Save className="h-4 w-4" aria-hidden="true" />{t("common.save")}
      </Button>
    );
    if (action === "decide") return props.draftsHref ? (
      <Button asChild size="sm" variant="outline" className={cn("h-8", coarse)}>
        <Link to={props.draftsHref} aria-label={t("environments.consolidation.openDrafts", { number })} data-outline-action="decide"><Hourglass className="h-4 w-4" aria-hidden="true" />{t("outline.entry.decide")}</Link>
      </Button>
    ) : null;
    if (action === "approve" || action === "approveAgain") return (
      <Button
        type="button"
        size="sm"
        variant="outline"
        className={cn("h-8", coarse)}
        aria-label={t(action === "approveAgain" ? "environments.consolidation.approveEntryAgain" : "environments.consolidation.approveEntry", { number })}
        onClick={() => props.onApprove?.(number)}
        disabled={busy}
        data-outline-action="approve"
      >
        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />{t(action === "approveAgain" ? "environments.consolidation.approveAgain" : "environments.consolidation.approve")}
      </Button>
    );
    if (action === "reopen" && props.onReopen) return (
      <Button type="button" size="sm" variant="outline" className={cn("h-8", coarse)} aria-label={t("environments.consolidation.reopenEntry", { number })} onClick={() => props.onReopen?.(number)} disabled={busy} data-outline-action="reopen">
        <RotateCcw className="h-4 w-4" aria-hidden="true" />{t("environments.consolidation.reopen")}
      </Button>
    );
    if (action === "write") return expanded ? null : (
      <Button type="button" size="sm" variant="outline" className={cn("h-8", coarse)} aria-label={t("outline.entry.writeLabel", { number })} onClick={() => props.onOpen(number)} data-outline-action="write">
        <PenLine className="h-4 w-4" aria-hidden="true" />{t("outline.entry.write")}
      </Button>
    );
    return null;
  })();

  return (
    <article
      id={`outline-chapter-${number}`}
      tabIndex={-1}
      aria-labelledby={headingId}
      data-outline-entry={number}
      data-outline-open={expanded ? "" : undefined}
      onKeyDown={onKeyDown}
      onFocusCapture={() => props.onFocusEntry(number)}
      className={cn("scroll-mt-16 rounded-2xl border border-layer bg-card shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring", dirty && "border-primary/60", expanded && "shadow-md")}
    >
      <div className="flex flex-wrap items-start gap-x-2 gap-y-1.5 px-3 py-2.5 sm:px-4">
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
        <div className="min-w-0 flex-1 basis-48">
          <h3 id={headingId} className="font-serif text-base font-semibold leading-tight">
            <button
              type="button"
              data-outline-toggle={number}
              aria-expanded={expanded}
              aria-controls={panelId}
              onClick={() => props.onToggle(number)}
              className={cn("flex w-full items-start gap-1.5 rounded-md py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", coarse)}
            >
              {expanded ? <ChevronDown className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" /> : <ChevronRight className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />}
              <span className="min-w-0">
                {t("outline.entry.heading", { number })}
                <span className="font-sans font-normal text-muted-foreground"> — {savedTitle || t("outline.entry.untitled")}</span>
              </span>
            </button>
          </h3>
          {!expanded && (
            <p className={cn("line-clamp-2 pl-[1.375rem] text-sm leading-5", excerpt ? "text-muted-foreground" : "italic text-muted-foreground")} data-outline-excerpt="">
              {excerpt || t("outline.entry.emptyExcerpt")}
            </p>
          )}
        </div>
        <div role="group" aria-label={t("outline.entry.actions", { number })} className="ml-auto flex flex-wrap items-center justify-end gap-1.5 pt-0.5">
          <EntryChipLabel chip={chip} {...(detail ? { detail } : {})} />
          {status.written && (
            <Link to={`/app/books/${encodeURIComponent(bookId)}/chapters/${encodeURIComponent(status.written.slug)}`} aria-label={t("outline.status.written")} title={t("outline.status.written")} className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11">
              <BookOpen className="h-4 w-4" aria-hidden="true" />
            </Link>
          )}
          {status.frozen && <span role="img" aria-label={t("outline.status.frozen")} title={t("outline.status.frozen")} className="inline-flex h-8 w-8 items-center justify-center text-muted-foreground"><Lock className="h-4 w-4" aria-hidden="true" /></span>}
          {issues > 0 && <span role="img" aria-label={t("outline.entry.issues", { count: issues })} title={t("outline.entry.issues", { count: issues })} className="inline-flex h-8 w-8 items-center justify-center text-amber-800 dark:text-amber-300"><TriangleAlert className="h-4 w-4" aria-hidden="true" /></span>}
          {primary}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="sm" className={cn("h-8 px-2", coarse)} aria-label={t("outline.entry.more", { number })} title={t("outline.entry.more", { number })} disabled={busy} data-outline-action="more"><MoreHorizontal className="h-4 w-4" aria-hidden="true" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" onCloseAutoFocus={(event) => { if (!handOff.current) return; handOff.current = false; event.preventDefault(); }}>
              {!props.first && <DropdownMenuItem className={item} onSelect={() => { handOff.current = true; props.onMove(number, "up"); }} aria-keyshortcuts="Alt+ArrowUp" data-outline-action="move-up"><ArrowUp className="h-4 w-4" aria-hidden="true" />{t("outline.entry.moveUp")}<DropdownMenuShortcut aria-hidden="true">Alt+↑</DropdownMenuShortcut></DropdownMenuItem>}
              {!props.last && <DropdownMenuItem className={item} onSelect={() => { handOff.current = true; props.onMove(number, "down"); }} aria-keyshortcuts="Alt+ArrowDown" data-outline-action="move-down"><ArrowDown className="h-4 w-4" aria-hidden="true" />{t("outline.entry.moveDown")}<DropdownMenuShortcut aria-hidden="true">Alt+↓</DropdownMenuShortcut></DropdownMenuItem>}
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

      {props.notice && <p data-outline-entry-notice="" className="px-4 pb-2 text-xs text-muted-foreground">{props.notice}</p>}
      {/* What saving does to a chapter the autopilot already closed or has in its hands, said before the author saves: it may ask, rewrite the chapter, only report it, or tell it once and decide when the chapter is closed. */}
      {dirty && status.afterChange && (
        <p id={`${id}-after-change`} className="flex items-start gap-1.5 px-4 pb-2 text-xs text-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
          {t(`outline.written.${status.afterChange}`, { count: 1, numbers: [formatCount(number)] })}
        </p>
      )}

      {expanded && (
        <div id={panelId} className="space-y-3 border-t border-layer/70 px-3 pb-3 pt-3 sm:px-4">
          {props.approvalBlocked === "drafts" && (
            <p data-outline-approve-blocked="drafts" className="flex flex-wrap items-start gap-x-2 gap-y-1 text-xs text-foreground">
              <Hourglass className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0">{t("environments.consolidation.blockedDrafts", { count: props.draftCount ?? 1 })}</span>
              {props.draftsHref && <Link to={props.draftsHref} className="inline-flex min-h-6 items-center font-medium underline underline-offset-4 [@media(pointer:coarse)]:min-h-11">{t("environments.consolidation.openDrafts", { number })}</Link>}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-title`} className="text-xs text-muted-foreground">{t("outline.entry.titleLabel")}</Label>
            <Input id={`${id}-title`} data-outline-field="title" aria-label={t("outline.entry.title", { number })} value={title} maxLength={400} readOnly={locked} onChange={(event) => props.onEdit(number, { title: event.target.value })} className="h-9 [@media(pointer:coarse)]:h-11" />
          </div>

          <EntryBody number={number} id={id} body={body} locked={locked} onEdit={props.onEdit} renderBody={props.renderBody} aiMenu={(
            (props.onAssist || props.onRegenerate) ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="outline" size="sm" className={cn("h-8", coarse)} aria-label={t("outline.entry.aiActions", { number })} title={t("outline.entry.aiActions", { number })} disabled={busy} data-outline-action="ai"><Sparkles className="h-4 w-4" aria-hidden="true" />{t("outline.entry.ai")}</Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {props.onAssist && <DropdownMenuItem className={cn(item, "items-start")} disabled={locked} onSelect={() => props.onAssist?.("develop", number)}><Sparkles className="mt-0.5 h-4 w-4" aria-hidden="true" /><span>{t("outline.assist.develop")}{locked && <span className="block text-xs font-normal text-muted-foreground">{t("outline.entry.lockedReason")}</span>}</span></DropdownMenuItem>}
                  {props.onAssist && <DropdownMenuItem className={cn(item, "items-start")} disabled={locked} onSelect={() => props.onAssist?.("check", number)}><ScanSearch className="mt-0.5 h-4 w-4" aria-hidden="true" /><span>{t("outline.assist.check")}{locked && <span className="block text-xs font-normal text-muted-foreground">{t("outline.entry.lockedReason")}</span>}</span></DropdownMenuItem>}
                  {props.onRegenerate && <DropdownMenuItem className={item} onSelect={() => props.onRegenerate?.(number)} data-outline-action="regenerate"><Repeat className="h-4 w-4" aria-hidden="true" />{t("environments.regenerate.action")}</DropdownMenuItem>}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null
          )} />

          {locked && <p className="flex items-start gap-1.5 text-xs text-muted-foreground"><Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />{t("environments.consolidation.readOnly")}</p>}

          <Disclosure
            id={`${id}-ghostwriter`}
            variant="inline"
            level={4}
            data={{ "data-outline-ghostwriter": String(number) }}
            icon={Bot}
            title={t("outline.entry.ghostwriterLabel")}
            summary={ghostwriterName}
          >
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-ghostwriter-select`} className="text-xs text-muted-foreground">{t("outline.entry.ghostwriterLabel")}</Label>
              <Select value={ghostwriter ?? BOOK_GHOSTWRITER} disabled={locked} onValueChange={(value) => props.onEdit(number, { ghostwriter: value === BOOK_GHOSTWRITER ? null : value })}>
                <SelectTrigger id={`${id}-ghostwriter-select`} className="h-9 sm:max-w-xs [@media(pointer:coarse)]:h-11" aria-label={t("outline.entry.ghostwriter", { number })}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={BOOK_GHOSTWRITER}>{t("outline.entry.ghostwriterDefault")}</SelectItem>
                  {props.ghostwriters.map((candidate) => <SelectItem key={candidate.slug} value={candidate.slug}>{candidate.name || candidate.slug}</SelectItem>)}
                  {missing && <SelectItem value={missing}>{t("outline.entry.ghostwriterMissingOption", { slug: missing })}</SelectItem>}
                </SelectContent>
              </Select>
              {locked && <p className="text-xs text-muted-foreground">{t("outline.entry.lockedReason")}</p>}
            </div>
          </Disclosure>

          <DesignSection number={number} design={entry.design} draft={draft?.design} busy={busy || locked} onChange={(design) => props.onEdit(number, { design })} />

          {props.renderInstructions?.(number)}

          <ul aria-label={t("outline.status.label")} className="flex flex-wrap gap-1.5" data-outline-status="">
            {consolidation && <li data-unit-phase={consolidation.phase} data-unit-level="design" className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium">{t(`outline.state.${phaseWord(consolidation.phase)}`)}</li>}
            {consolidation?.flags.modified && <li data-unit-flag="modified" className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/50 px-2.5 py-0.5 text-xs font-medium text-amber-900 dark:text-amber-200"><History className="h-3.5 w-3.5" aria-hidden="true" />{t("outline.state.modified")}</li>}
            {status.origin === "autopilot"
              ? <StatusItem icon={<Bot className="h-3.5 w-3.5" aria-hidden="true" />} className="text-muted-foreground">{t("outline.status.autopilot")}</StatusItem>
              : <StatusItem icon={<PenLine className="h-3.5 w-3.5" aria-hidden="true" />} className="border-primary/40 text-foreground">{t("outline.status.author")}</StatusItem>}
            {status.written && (
              <StatusItem icon={<BookOpen className="h-3.5 w-3.5" aria-hidden="true" />} className="text-foreground">
                <Link to={`/app/books/${encodeURIComponent(bookId)}/chapters/${encodeURIComponent(status.written.slug)}`} className="inline-flex min-h-6 items-center underline underline-offset-4 [@media(pointer:coarse)]:min-h-11">{t("outline.status.written")}</Link>
              </StatusItem>
            )}
            {status.frozen && <StatusItem icon={<Lock className="h-3.5 w-3.5" aria-hidden="true" />} className="text-foreground">{t("outline.status.frozen")}</StatusItem>}
            {status.approved && <StatusItem icon={<CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />} className="text-emerald-700 dark:text-emerald-400">{t("outline.status.approved")}</StatusItem>}
            {status.replan && <StatusItem icon={<RefreshCcw className="h-3.5 w-3.5" aria-hidden="true" />} className="text-amber-800 dark:text-amber-300">{t("outline.status.replan")}</StatusItem>}
            {props.change && <StatusItem icon={<History className="h-3.5 w-3.5" aria-hidden="true" />} className="border-amber-500/50 text-amber-900 dark:text-amber-200">{props.change}</StatusItem>}
          </ul>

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

          <div className="flex flex-wrap items-center gap-2 border-t border-layer/70 pt-3">
            {dirty && <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground"><PenLine className="h-3.5 w-3.5" aria-hidden="true" />{t("outline.entry.unsaved")}</span>}
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {dirty && (
                <>
                  <Button type="button" size="sm" variant="ghost" className={coarse} aria-label={t("outline.entry.discard", { number })} onClick={() => props.onDiscard(number)} disabled={busy}><Undo2 className="h-4 w-4" aria-hidden="true" />{t("outline.entry.discardLabel")}</Button>
                  <Button type="button" size="sm" className={coarse} aria-label={t("outline.entry.save", { number })} aria-describedby={status.afterChange ? `${id}-after-change` : undefined} onClick={() => props.onSave(number)} disabled={busy} data-outline-action="save">
                    {busy ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}{t("common.save")}
                  </Button>
                </>
              )}
              <Button type="button" size="sm" variant="outline" className={coarse} disabled={props.previous === null} onClick={() => props.previous !== null && props.onOpen(props.previous)} data-outline-action="previous" aria-label={props.previous === null ? t("outline.entry.noPrevious") : t("outline.entry.previousOf", { number: props.previous })}><ArrowLeft className="h-4 w-4" aria-hidden="true" />{t("outline.entry.previous")}</Button>
              <Button type="button" size="sm" variant="outline" className={coarse} disabled={props.next === null} onClick={() => props.next !== null && props.onOpen(props.next)} data-outline-action="next" aria-label={props.next === null ? t("outline.entry.noNext") : t("outline.entry.nextOf", { number: props.next })}>{t("outline.entry.next")}<ArrowRight className="h-4 w-4" aria-hidden="true" /></Button>
              <Button type="button" size="sm" variant="ghost" className={coarse} onClick={() => props.onToggle(number)} data-outline-action="close"><X className="h-4 w-4" aria-hidden="true" />{t("outline.entry.close")}</Button>
            </div>
          </div>
        </div>
      )}
    </article>
  );
});

/** What happens in the chapter: the label with the AI menu beside it, the text of the entry and what the page adds to it. */
function EntryBody({ number, id, body, locked, onEdit, renderBody, aiMenu }: {
  number: number;
  id: string;
  body: string;
  locked: boolean;
  onEdit: OutlineEntryHandlers["onEdit"];
  renderBody: OutlineEntryRowProps["renderBody"];
  aiMenu: ReactNode;
}) {
  const { t } = useTranslation();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor={`${id}-body`} className="text-xs text-muted-foreground">{t("outline.entry.bodyLabel")}</Label>
        {aiMenu}
      </div>
      {renderBody ? renderBody({ number, textareaRef, value: body, onChange: (value) => onEdit(number, { body: value }) }) : null}
      <AutoTextarea
        ref={textareaRef}
        id={`${id}-body`}
        data-outline-field="body"
        aria-label={t("outline.entry.body", { number })}
        value={body}
        readOnly={locked}
        minRows={4}
        maxHeight={480}
        onChange={(event) => onEdit(number, { body: event.target.value })}
        placeholder={t("outline.entry.bodyPlaceholder")}
        className="text-sm leading-6"
      />
    </div>
  );
}
