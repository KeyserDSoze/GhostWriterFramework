import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight, CircleHelp, Compass, FileInput, ListTree, Loader2, Plus, Repeat, Rocket, Save, Search, Undo2, X } from "lucide-react";
import { OUTLINE_CHANGES_FILE, changeOfWritten, chapterFilePath, designEntryUnit, designUnitRef, groupOutlineChanges, isBookConflictError, parseOutlineJournal, unitConsolidationState, type AutopilotState, type ConsolidationOutcome, type OutlineChangeGroup, type OutlineChapterEntry, type OutlineEdit, type UnitConsolidationState } from "narrarium-engine";
import "@/i18n/outline";
import "@/i18n/environments";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { FileChangedNotice } from "@/components/book/FileChangedNotice";
import { OutlineEntryCard, type OutlineEntryHandlers } from "@/components/outline/OutlineEntryCard";
import { OutlineBookSection } from "@/components/outline/OutlineBookSection";
import { OutlineChanges, changeBadge } from "@/components/outline/OutlineChanges";
import { ApplyToBookDialog } from "@/components/outline/ApplyToBookDialog";
import { useOutlineApply } from "@/components/outline/useOutlineApply";
import { useOutlineBriefEditor } from "@/components/outline/useOutlineBriefEditor";
import { ConvertSynopsisDialog, DeleteEntryDialog } from "@/components/outline/OutlineDialogs";
import { draftChanged, useOutlineEditor } from "@/components/outline/useOutlineEditor";
import { OutlineBodyAssist, OutlineAssistDialog, useOutlineAssist, useOutlineDescriptionAssist } from "@/components/outline/OutlineAssist";
import { useAutopilotStore } from "@/autopilot/store";
import { useAutopilotControl } from "@/autopilot/useAutopilotControl";
import { autopilotLiveHref, autopilotSettingsHref, isPlanningView, planningHref, planningViewOf, type PlanningView } from "@/autopilot/pageRoute";
import { editorialRunHref } from "@/editorial/links";
import { OUTLINE_BRIEF_FILE } from "@/autopilot/outlineBrief";
import { formatCount } from "@/autopilot/format";
import { useBookStructure } from "@/hooks/useBookStructure";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { browserOutlineSource } from "@/outline/outlineSource";
import { convertSynopsis, entryStatus, filterEntries, frozenChapterSlugs, isToldOutcome, missingNumbers, warningsByPath, writtenChapters, type ConvertedSynopsis, type StatusContext, type ToldOutcome } from "@/outline/outlineModel";
import { whatChanged } from "@/outline/whatChanged";
import { useOutlineFocusStore } from "@/store/outlineFocusStore";
import { triggerCurrentSave, useRegisterPageSave, useSaveStore } from "@/store/saveStore";
import { useBooksStore } from "@/store/booksStore";
import { BrainstormPageButton, useBrainstormLauncher } from "@/components/assistant/brainstorm/BrainstormLauncher";
import { withAutopilotTranslations } from "@/i18n/autopilot";
import { UnitInstructionsPanel } from "@/components/environment/UnitInstructionsPanel";
import { useBookUnits } from "@/environment/useBookUnits";

// The Bible and the Studio load only on their own Planning page; the Synopsis opens as fast as it always did.
const BibleTab = lazy(() => import("@/components/outline/bible/BibleTab").then((module) => ({ default: module.BibleTab })));
const StudioTab = lazy(withAutopilotTranslations(() => import("@/components/outline/studio/StudioTab").then((module) => ({ default: module.StudioTab }))));
// «Regenerate with a prompt» (B05): its dialog and the engine's request load when the author opens it.
const RegenerateEntryDialog = lazy(() => import("@/components/outline/RegenerateEntryDialog"));
const MemoryView = lazy(() => import("@/components/memory/MemoryView").then((module) => ({ default: module.MemoryView })));
const NetworkView = lazy(() => import("@/components/network/NetworkView").then((module) => ({ default: module.NetworkView })));

/** The entries drawn at once: an outline has no maximum, and a book of 5000 chapters opens as fast as one of ten. */
export const OUTLINE_PAGE_SIZE = 50;
/** The runs of chapters without an entry the page lists before it says how many more there are. */
const LISTED_GAPS = 8;

type FocusTarget = { number: number; field: "title" | "move-up" | "move-down" | "entry" };

/** The states the entries can be filtered by (§5.2), and changed since they were consolidated. */
const STATE_FILTERS = ["all", "todo", "working", "consolidated", "reopened", "modified"] as const;
type StateFilter = (typeof STATE_FILTERS)[number];

function matchesState(state: UnitConsolidationState | undefined, filter: StateFilter): boolean {
  if (filter === "all" || !state) return filter === "all";
  if (filter === "modified") return state.flags.modified;
  if (filter === "working") return state.phase === "working" || state.phase === "review" || state.phase === "decision";
  return state.phase === filter;
}

/** What a consolidation did to an entry, as the page lists it. */
interface ConsolidationResultRow {
  number?: number;
  title: string;
  outcome: ConsolidationOutcome;
}

const NO_FROZEN: ReadonlySet<string> = new Set();
const sameSet = (left: ReadonlySet<string>, right: ReadonlySet<string>) => left.size === right.size && [...left].every((item) => right.has(item));

export function OutlinePage() {
  const { bookId = "" } = useParams<{ bookId: string }>();
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const tab = planningViewOf(location.pathname, location.search);
  const showTab = useCallback((next: string, hash = "") => {
    if (!isPlanningView(next)) return;
    navigate(`${planningHref(bookId, next)}${hash}`, { preventScrollReset: true });
  }, [bookId, navigate]);
  const { branch, ready } = useWorkingBranch(bookId);
  const { book, structure, error, reload: reloadStructure, loading: structureLoading } = useBookStructure(bookId);
  const structureGeneration = useBooksStore((state) => state.structureGenerations[bookId] ?? 0);
  const loaded = Boolean(structure);
  // The settings are replaced whenever they reload, so the `book` object is new each time: the source changes only for another book or branch.
  const bookKey = book ? `${book.id}|${book.owner}/${book.repo}` : "";
  const bookRef = useRef(book);
  bookRef.current = book;
  const source = useMemo(() => (bookKey && ready && loaded && bookRef.current ? browserOutlineSource(bookRef.current, branch) : null), [bookKey, branch, ready, loaded]);
  const ghostwriters = useMemo(() => structure?.ghostwriters ?? [], [structure?.ghostwriters]);
  const ghostwriterSlugs = useMemo(() => ghostwriters.map((entry) => entry.slug), [ghostwriters]);
  const describe = useCallback((key: string, options?: Record<string, unknown>) => t(key, options) as string, [t]);
  // What a save adds when it changes the entry of a chapter the autopilot closed or has in its hands: the engine's rule says whether it asks, rewrites, only reports
  // or tells it once and decides when the chapter is closed (`changeOfWritten`, grouped as the engine groups a series of changes).
  const autopilotRef = useRef<AutopilotState | null>(null);
  const afterSave = useCallback((numbers: readonly number[]) => groupOutlineChanges(autopilotRef.current, numbers.map((number) => ({ number })))
    .filter((group): group is OutlineChangeGroup & { outcome: ToldOutcome } => isToldOutcome(group.outcome))
    .map((group) => t(`outline.written.${group.outcome}`, { count: group.numbers.length, numbers: group.numbers.map(formatCount) }))
    .join(" "), [t]);
  const editor = useOutlineEditor({ source, ghostwriters: ghostwriterSlugs, describe, afterSave, language: structure?.language, chapters: structure?.chapters });
  const autopilotControl = useAutopilotControl(bookId);
  const liveActivity = useAutopilotStore((state) => state.live[bookId]?.activity ?? null);
  const { entries, byNumber, drafts, busy } = editor;
  // The brief of the book is a file of the outline: it is read with the outline and saved with its commits, and what it says is the author's.
  const briefEditor = useOutlineBriefEditor({ file: editor.snapshot?.files.get(OUTLINE_BRIEF_FILE), source, refresh: editor.refresh });
  const [bibleSave, setBibleSave] = useState<{ dirty: boolean; save: () => Promise<boolean> } | null>(null);
  const extraSaveDirty = useSaveStore((state) => Object.values(state.parts).some((part) => part.dirty));
  // What the brief's own save refused or failed to write, said above the page until the next save (the outline's own refusals are its `failure`).
  const [briefFailure, setBriefFailure] = useState<string | null>(null);
  // «Save the book» writes only the card's fields and the entries. The page's global Save also includes drafts of the Bible.
  const saveBook = async (): Promise<boolean> => {
    const outlineSaved = await editor.saveAll();
    const result = await briefEditor.save();
    setBriefFailure(result.status === "conflict" ? "" : result.status === "failed" ? result.message ?? "" : null);
    if (result.status === "saved") editor.announce(t("outline.brief.result.saved"));
    return outlineSaved && (result.status === "saved" || result.status === "unchanged");
  };
  const saveAll = async (): Promise<boolean> => {
    const bookSaved = await saveBook();
    const bibleSaved = bibleSave?.dirty ? await bibleSave.save() : true;
    return bookSaved && bibleSaved;
  };

  // The outline changes outside the page too: the autopilot fills it, the Copilot edits it, another tab saves it. Read again what changed when
  // the page comes back into view, when the autopilot of the book finishes a step and when the book is read again after a change.
  const finishedSteps = useAutopilotStore((state) => {
    let count = 0;
    for (const entry of state.feed) if (entry.event.bookId === bookId && entry.event.type === "task-finished") count += 1;
    return count;
  });
  const lastSync = useAutopilotStore((state) => state.views[bookId]?.sync?.at ?? "");
  const { refresh } = editor;
  const [focusCount, setFocusCount] = useState(0);
  useEffect(() => { void refresh(); }, [refresh, finishedSteps, lastSync, structure]);
  useEffect(() => {
    const onFocus = () => {
      void refresh();
      setFocusCount((count) => count + 1);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  // The consolidation of every entry in Design and the persistent instructions (`editorial/`), read with the outline's source and again when the book changes.
  const units = useBookUnits(source, { refreshKey: `${finishedSteps}|${lastSync}|${focusCount}|${structureGeneration}` });
  const unitsRef = useRef(units);
  unitsRef.current = units;
  const designLedger = units.ledgers.design;
  const designStates = useMemo(() => new Map(entries.map((entry) => [entry.number, unitConsolidationState(designEntryUnit(entry), designLedger)])), [entries, designLedger]);

  useRegisterPageSave({
    dirty: editor.dirty || briefEditor.dirty || bibleSave?.dirty === true,
    enabled: Boolean(editor.snapshot),
    onSave: saveAll,
  });

  autopilotRef.current = editor.autopilot;
  const written = useMemo(() => writtenChapters(structure?.chapters ?? []), [structure?.chapters]);

  // «What changed»: what the autopilot has not followed yet and what else changed, told with the journal of the Synopsis; and the label of each card it lists.
  const journalText = editor.snapshot?.files.get(OUTLINE_CHANGES_FILE)?.content;
  const journal = useMemo(() => parseOutlineJournal(journalText), [journalText]);
  const changes = useMemo(() => (editor.snapshot ? whatChanged({ entries, journal, state: editor.autopilot, written: new Set(written.keys()) }) : null), [editor.snapshot, entries, journal, editor.autopilot, written]);
  const changeLabels = useMemo(() => {
    const labels = new Map<number, string>();
    if (changes) for (const row of changes.rows) {
      const label = changeBadge(describe, row, changes);
      if (label) labels.set(row.number, label);
    }
    return labels;
  }, [changes, describe]);

  // «Apply to the book»: the written chapters whose entry changed, revised now in the order of the book (the engine's campaign), then the plan goes on.
  const outlineApply = useOutlineApply({ book, source, view: changes, state: editor.autopilot, written, refresh: editor.refresh });

  // ─── The window of entries ─────────────────────────────────────────────────
  const [query, setQuery] = useState("");
  const [stateFilter, setStateFilter] = useState<StateFilter>("all");
  const filtered = useMemo(() => filterEntries(entries, query).filter((entry) => matchesState(designStates.get(entry.number), stateFilter)), [entries, query, designStates, stateFilter]);
  const [start, setStart] = useState(0);
  const first = Math.min(start, Math.max(0, Math.floor((filtered.length - 1) / OUTLINE_PAGE_SIZE) * OUTLINE_PAGE_SIZE));
  const visible = useMemo(() => filtered.slice(first, first + OUTLINE_PAGE_SIZE), [filtered, first]);

  // Which written chapters on the screen are frozen, from their chapter.md: an outline has no maximum, so only the chapters of the window are
  // read, again when the autopilot finishes a step, when the book is read again and when the page comes back into view.
  const visibleWritten = visible.map((entry) => written.get(entry.number)?.slug).filter((slug): slug is string => Boolean(slug)).join("\n");
  const [frozen, setFrozen] = useState<ReadonlySet<string>>(NO_FROZEN);
  useEffect(() => {
    if (!source || !visibleWritten) {
      setFrozen(NO_FROZEN);
      return;
    }
    let current = true;
    source.readFiles(visibleWritten.split("\n").map(chapterFilePath))
      .then((files) => {
        const next = frozenChapterSlugs(files);
        if (current) setFrozen((previous) => (sameSet(previous, next) ? previous : next));
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [source, visibleWritten, finishedSteps, lastSync, structure, focusCount]);

  const statusContext = useMemo<StatusContext>(() => ({
    autopilot: editor.autopilot,
    written,
    ghostwriters: new Set(ghostwriterSlugs),
    warnings: warningsByPath(editor.warnings),
    frozen,
  }), [editor.autopilot, written, ghostwriterSlugs, editor.warnings, frozen]);
  // One status for each entry on the screen, made again only when the entries or what they are compared with change: typing in one entry
  // draws only that entry again.
  const statuses = useMemo(() => new Map(visible.map((entry) => [entry.number, entryStatus(entry, statusContext)])), [visible, statusContext]);
  // Where the focus goes once the entry is on the screen: after an action, a jump or a link. A state, so that the page draws again for it.
  const [pendingFocus, setPendingFocus] = useState<FocusTarget | null>(null);

  const reveal = useCallback((number: number, field: FocusTarget["field"]) => {
    setPendingFocus({ number, field });
    const index = filterEntries(editor.snapshot?.outline.chapters ?? [], query).filter((entry) => matchesState(designStates.get(entry.number), stateFilter)).findIndex((entry) => entry.number === number);
    if (index >= 0) setStart(Math.floor(index / OUTLINE_PAGE_SIZE) * OUTLINE_PAGE_SIZE);
    else {
      setQuery("");
      setStateFilter("all");
      const all = (editor.snapshot?.outline.chapters ?? []).findIndex((entry) => entry.number === number);
      setStart(Math.max(0, Math.floor(all / OUTLINE_PAGE_SIZE) * OUTLINE_PAGE_SIZE));
    }
  }, [editor.snapshot, query, designStates, stateFilter]);

  useLayoutEffect(() => {
    const target = pendingFocus;
    if (!target) return;
    const card = document.getElementById(`outline-chapter-${target.number}`);
    if (!card) return;
    setPendingFocus(null);
    const element = target.field === "title"
      ? card.querySelector<HTMLElement>('[data-outline-field="title"]')
      : target.field === "entry"
        ? card
        : card.querySelector<HTMLButtonElement>(`[data-outline-action="${target.field}"]:not(:disabled)`) ?? card;
    element?.scrollIntoView?.({ block: "center" });
    element?.focus({ preventScroll: true });
  });

  // A link to `#outline-chapter-N` (from an error of the autopilot, from the help) opens the window on that entry.
  const followedHash = useRef("");
  useEffect(() => {
    const match = /^#outline-chapter-(\d+)$/.exec(location.hash);
    if (!match || !editor.snapshot || followedHash.current === location.key) return;
    followedHash.current = location.key;
    if (byNumber.has(Number(match[1]))) {
      if (tab !== "synopsis") showTab("synopsis");
      reveal(Number(match[1]), "entry");
    }
  }, [location.hash, location.key, editor.snapshot, byNumber, reveal, tab, showTab]);

  // ─── Actions ───────────────────────────────────────────────────────────────
  const [deleting, setDeleting] = useState<number | null>(null);
  // The entry (or the description) «Regenerate with a prompt» is open for (B05).
  const [regenerating, setRegenerating] = useState<{ kind: "entry"; number: number } | { kind: "book" } | null>(null);
  const [converted, setConverted] = useState<ConvertedSynopsis | null>(null);
  const [jump, setJump] = useState("");
  const editorRef = useRef(editor);
  editorRef.current = editor;

  // ─── Consolidation in Design (§5.2) ───────────────────────────────────────
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set());
  const [consolidating, setConsolidating] = useState(false);
  const [consolidationResults, setConsolidationResults] = useState<ConsolidationResultRow[] | null>(null);
  const [consolidationError, setConsolidationError] = useState<string | null>(null);
  /** Consolidates (the entries as they are saved: an entry with unsaved changes is held, with the reason) or reopens entries, in one commit, and lists what happened to each. */
  const runConsolidation = useCallback(async (numbers: readonly number[], action: "consolidate" | "reopen") => {
    const chosen = numbers.map((number) => editorRef.current.byNumber.get(number)).filter((entry): entry is OutlineChapterEntry => Boolean(entry));
    if (!chosen.length) return;
    setConsolidating(true);
    setConsolidationError(null);
    try {
      const byRef = new Map(chosen.map((entry) => [designUnitRef(entry), entry]));
      const outcomes = action === "consolidate"
        ? await unitsRef.current.consolidate("design", chosen.map(designEntryUnit), new Map(chosen.filter((entry) => draftChanged(editorRef.current.drafts.get(entry.number), entry)).map((entry) => [designUnitRef(entry), t("environments.consolidation.unsaved", { number: entry.number })])))
        : await unitsRef.current.reopen("design", chosen.map(designUnitRef));
      setConsolidationResults(outcomes.map((outcome) => {
        const entry = byRef.get(outcome.ref);
        return { ...(entry ? { number: entry.number } : {}), title: entry?.title.trim() || t("outline.entry.untitled"), outcome };
      }));
    } catch (error) {
      setConsolidationResults(null);
      setConsolidationError(isBookConflictError(error) ? t("environments.consolidation.conflict") : `${t("environments.consolidation.failed")} ${error instanceof Error ? error.message : String(error)}`);
      void unitsRef.current.reload();
    } finally {
      setConsolidating(false);
    }
  }, [t]);
  const assistRef = useRef<{ open: (kind: "develop" | "check", number: number) => void } | null>(null);
  // The selection names chapters by number: when the entries are renumbered (an insert, a move, a deletion) it no longer names the same ones, and is cleared.
  const identities = useMemo(() => entries.map((entry) => `${entry.number}:${designUnitRef(entry)}`).join("|"), [entries]);
  useEffect(() => {
    setSelected((previous) => (previous.size ? new Set() : previous));
  }, [identities]);

  const lastNumber = entries.length ? entries[entries.length - 1].number : 0;

  const addAtEnd = useCallback(async () => {
    const number = lastNumber + 1;
    const result = await editorRef.current.act([{ kind: "append", entry: {} }], { done: t("outline.done.added", { number }), undo: t("outline.undo.add", { number }), message: `Outline: add chapter ${number}` });
    if (result.ok) reveal(number, "title");
  }, [lastNumber, reveal, t]);

  const handlers = useMemo<OutlineEntryHandlers>(() => ({
    onEdit: (number, patch) => editorRef.current.editEntry(number, patch),
    onSave: (number) => void editorRef.current.saveEntry(number),
    onDiscard: (number) => editorRef.current.discardEntry(number),
    onFocusEntry: (number) => useOutlineFocusStore.getState().focus(bookId, number),
    onSelect: (number, chosen) => setSelected((previous) => {
      const next = new Set(previous);
      if (chosen) next.add(number);
      else next.delete(number);
      return next;
    }),
    onConsolidate: (number) => void runConsolidation([number], "consolidate"),
    onReopen: (number) => void runConsolidation([number], "reopen"),
    onAssist: (kind, number) => assistRef.current?.open(kind, number),
    onRegenerate: (number) => setRegenerating({ kind: "entry", number }),
    onRemove: (number) => setDeleting(number),
    onInsert: (number, where) => {
      const current = editorRef.current.byNumber;
      // A gap right there takes the new chapter without moving the others.
      const target = where === "before" ? number : number + 1;
      const free = where === "before" ? number - 1 >= 1 && !current.has(number - 1) : !current.has(number + 1);
      const at = free ? (where === "before" ? number - 1 : number + 1) : target;
      const edit: OutlineEdit = free ? { kind: "update", number: at, entry: {} } : { kind: "insert", at, entry: {} };
      void editorRef.current.act([edit], { done: t(free ? "outline.done.added" : "outline.done.inserted", { number: at }), undo: t("outline.undo.insert", { number: at }), message: `Outline: insert chapter ${at}` })
        .then((result) => { if (result.ok) reveal(at, "title"); });
    },
    onMove: (number, direction) => {
      const list = editorRef.current.entries;
      const index = list.findIndex((entry) => entry.number === number);
      const neighbour = list[direction === "up" ? index - 1 : index + 1];
      if (index < 0 || !neighbour) return;
      const to = neighbour.number;
      void editorRef.current.act([{ kind: "move", from: number, to }], { done: t("outline.done.moved", { from: number, to }), undo: t("outline.undo.move", { from: number }), message: `Outline: move chapter ${number} to ${to}` })
        .then((result) => { if (result.ok) reveal(to, direction === "up" ? "move-up" : "move-down"); });
    },
  }), [bookId, reveal, runConsolidation, t]);

  const confirmDelete = async (renumber: boolean) => {
    const number = deleting;
    if (number === null) return;
    const result = await editor.act([{ kind: "remove", number, renumber }], {
      done: t(renumber ? "outline.done.removedRenumbered" : "outline.done.removed", { number }),
      undo: t("outline.undo.remove", { number }),
      message: `Outline: delete chapter ${number}${renumber ? " and renumber the following ones" : ""}`,
    });
    setDeleting(null);
    if (result.ok) {
      const chapters = result.next?.outline.chapters ?? [];
      const next = chapters.find((entry) => entry.number >= number) ?? chapters[chapters.length - 1];
      if (next) reveal(next.number, "entry");
    }
  };

  const synopsis = (briefEditor.brief.synopsis || editor.autopilot?.brief.synopsis || "").trim();
  const confirmConvert = async () => {
    if (!converted) return;
    const edits: OutlineEdit[] = [];
    const existing = editor.snapshot?.outline.book?.body.trim() ?? "";
    const description = [existing, converted.description].filter(Boolean).join("\n\n");
    if (converted.description) edits.push({ kind: "book", body: description });
    for (const entry of converted.entries) edits.push({ kind: "update", number: entry.number, entry: { title: entry.title, body: entry.body } });
    const result = await editor.act(edits, { done: t("outline.done.converted", { count: converted.entries.length }), undo: t("outline.undo.convert"), message: "Outline: convert the chapter-by-chapter synopsis of the brief" });
    setConverted(null);
    if (result.ok && converted.entries[0]) reveal(converted.entries[0].number, "entry");
  };

  const goTo = () => {
    const number = Number(jump.trim());
    if (!Number.isSafeInteger(number) || number < 1) return;
    if (!byNumber.has(number)) {
      editor.announce(t("outline.jump.missing", { number }));
      return;
    }
    reveal(number, "title");
  };

  // ─── The assistant of the context menu ─────────────────────────────────────
  const description = editor.bookDraft?.body ?? editor.snapshot?.outline.book?.body ?? "";
  const assist = useOutlineAssist({ structure, source, entries, drafts, description, editEntry: editor.editEntry, announce: editor.announce });
  assistRef.current = assist;
  // The persistent instructions of a chapter, under its fields (§10): drawn again only when the instructions change.
  const { instructions: instructionSet, instructionsProblem, loaded: unitsLoaded } = units;
  const renderInstructions = useCallback((number: number) => {
    const entry = editorRef.current.byNumber.get(number);
    if (!entry) return null;
    const ref = designUnitRef(entry);
    const uid = /^chapter:(ch-[0-9a-z]+)$/.exec(ref)?.[1];
    return (
      <UnitInstructionsPanel
        units={unitsRef.current}
        label={`${t("outline.entry.heading", { number })} — ${entry.title.trim() || t("outline.entry.untitled")}`}
        target={{ level: "design", chapter: { ...(uid ? { uid } : {}), number } }}
        own={{ scopes: ["chapter"], target: ref, chapterNumber: number }}
      />
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instructionSet, instructionsProblem, unitsLoaded, t]);
  const renderBody = useCallback((props: { number: number; textareaRef: React.RefObject<HTMLTextAreaElement | null>; value: string; onChange: (value: string) => void }) => (
    <OutlineBodyAssist key={props.number} {...props} controller={assist} />
  ), [assist]);

  const descriptionRef = useRef<HTMLTextAreaElement | null>(null);
  const editBook = editor.editBook;
  const editDescription = useCallback((body: string) => editBook({ body }), [editBook]);
  const descriptionDialogs = useOutlineDescriptionAssist({ textareaRef: descriptionRef, value: description, onChange: editDescription, controller: assist, enabled: Boolean(editor.snapshot) });

  // ─── Brainstorming, the Copilot's mode for the big design of this book ─────
  const bookName = structure?.title || book?.name || "";
  const brainstormTarget = useMemo(() => (source && bookId ? { bookId, title: t("brainstorm.sessionTitle", { book: bookName }) } : null), [source, bookId, bookName, t]);
  useBrainstormLauncher(bookId, brainstormTarget);

  if (error && !structure) return <BookStructureErrorAlert error={error} reload={reloadStructure} />;
  if (!book) return <Alert variant="destructive"><AlertDescription>{t("bookPage.notFound")}</AlertDescription></Alert>;

  const snapshot = editor.snapshot;
  const bookEntry = snapshot?.outline.book ?? null;
  const bookTitle = editor.bookDraft?.title ?? bookEntry?.title ?? "";
  const bookBody = description;
  const gaps = missingNumbers(entries.map((entry) => entry.number));
  const gapText = gaps.slice(0, LISTED_GAPS).map(([from, to]) => (from === to ? formatCount(from) : `${formatCount(from)}–${formatCount(to)}`)).join(", ") + (gaps.length > LISTED_GAPS ? ", …" : "");
  const windowed = filtered.length > OUTLINE_PAGE_SIZE;
  const rangeText = t("outline.window.range", { from: formatCount(visible[0]?.number ?? 0), to: formatCount(visible[visible.length - 1]?.number ?? 0), total: formatCount(filtered.length) });

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 sm:flex-1">
          <h1 className="flex items-center gap-2 font-serif text-3xl font-semibold tracking-tight"><ListTree className="h-6 w-6 text-primary" aria-hidden="true" />{t("outline.title")}</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{t("outline.intro")}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Badge variant="secondary">{t(`outline.tabs.${tab}`)}</Badge>
            {tab === "synopsis" && snapshot && <Badge variant="outline">{t("outline.count", { count: entries.length })}</Badge>}
            {tab === "synopsis" && <span className="font-mono">outline/</span>}
            {tab === "synopsis" && <Link to="/app/docs/outline" className="inline-flex min-h-6 items-center gap-1 underline underline-offset-4 [@media(pointer:coarse)]:min-h-11"><CircleHelp className="h-3.5 w-3.5" aria-hidden="true" />{t("outline.help")}</Link>}
          </div>
          {/* The one place where the page says how an action went: always there, empty until there is something to say. */}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm empty:hidden">
            <p role="status" className="min-w-0 text-muted-foreground">{editor.announcement}</p>
            {editor.undo && <Button size="sm" variant="outline" onClick={() => void editor.undoLast()} disabled={busy}><Undo2 className="h-4 w-4" aria-hidden="true" />{t("outline.actions.undo")}</Button>}
          </div>
        </div>
        {/* The actions take at most half the width, a line each when they need it, so that the introduction keeps its lines. */}
        <div className="flex flex-wrap gap-2 sm:max-w-[50%] sm:justify-end">
          <BrainstormPageButton target={brainstormTarget} />
          {(editor.dirty || briefEditor.dirty || bibleSave?.dirty || extraSaveDirty) && (
            <Button onClick={() => void triggerCurrentSave()} disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}{t("outline.actions.saveAll")}
            </Button>
          )}
          {tab === "synopsis" && snapshot && entries.length > 0 && <Button variant="outline" onClick={() => void addAtEnd()} disabled={busy}><Plus className="h-4 w-4" aria-hidden="true" />{t("outline.actions.add")}</Button>}
        </div>
      </header>

      <div className="flex flex-col gap-5">
        <OutlineWorkflowNotice
          tab={tab}
          bookId={bookId}
          running={autopilotControl.running}
          step={liveActivity?.title}
          described={Boolean(bookEntry?.body.trim())}
          planned={entries.length > 0}
        />
        {tab === "synopsis" && <section data-planning-view="synopsis" className="flex flex-col gap-5">
          {editor.changedElsewhere && <FileChangedNotice message={t("outline.changedElsewhere")} reloadLabel={t("outline.reload")} onReload={() => void editor.reload()} />}
          {editor.failure && <Alert variant="destructive"><AlertDescription><span className="font-medium">{t("outline.saveFailed")}</span> {editor.failure}</AlertDescription></Alert>}
          {briefEditor.changedElsewhere && <FileChangedNotice message={t("outline.brief.changedElsewhere")} reloadLabel={t("outline.brief.reload")} onReload={() => { setBriefFailure(null); void briefEditor.reload(); }} />}
          {briefFailure !== null && !briefEditor.changedElsewhere && <Alert variant="destructive"><AlertDescription><span className="font-medium">{t("outline.brief.saveFailed")}</span> {briefFailure}</AlertDescription></Alert>}
          {editor.loadFailed && !snapshot && (
            <Alert variant="destructive">
              <AlertDescription className="flex flex-wrap items-center gap-3"><span>{t("outline.loadFailed")}</span><Button size="sm" variant="outline" onClick={() => void editor.reload()}>{t("common.retry")}</Button></AlertDescription>
            </Alert>
          )}

          {!snapshot ? (
            (editor.loading || structureLoading || !source) && !editor.loadFailed ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("outline.loading")}</p> : null
          ) : (
            <>
              {changes && changes.rows.length > 0 && (
                <OutlineChanges
                  view={changes}
                  autopilot={editor.autopilot}
                  outlineEmpty={entries.length === 0}
                  busy={busy}
                  hasEntry={(number) => byNumber.has(number)}
                  onReveal={(number) => reveal(number, "entry")}
                  onMarkReviewed={() => void editor.markReviewed()}
                  onApply={outlineApply.decidable > 0 && !outlineApply.campaign && !outlineApply.otherCampaign ? () => outlineApply.setOpen(true) : undefined}
                  heldBy={outlineApply.decidable > 0 ? outlineApply.otherCampaign : null}
                  campaign={outlineApply.campaign ? { summary: outlineApply.campaign, onCancel: () => void outlineApply.cancel(), busy: outlineApply.busy } : null}
                />
              )}

              <OutlineBookSection
                workingTitle={bookTitle}
                idea={bookBody}
                brief={briefEditor.brief}
                dirty={editor.bookDirty || briefEditor.dirty}
                busy={busy}
                ideaRef={descriptionRef}
                onTitle={(title) => editor.editBook({ title })}
                onIdea={(body) => editor.editBook({ body })}
                onBrief={briefEditor.edit}
                onOpenBible={() => showTab("bible")}
                onSave={() => void saveBook()}
              />

              <div className="flex flex-wrap justify-end">
                <Button type="button" size="sm" variant="outline" disabled={busy || !snapshot} onClick={() => setRegenerating({ kind: "book" })} data-outline-action="regenerate-book">
                  <Repeat className="h-4 w-4" aria-hidden="true" />{t("environments.regenerate.action")}
                </Button>
              </div>

              <UnitInstructionsPanel units={units} label={t("environments.instructions.bookTitle")} target={{ level: "design" }} own={{ scopes: ["book", "synopsis"] }} />

              {entries.length === 0 ? (
                <section aria-labelledby="outline-empty-title" className="space-y-3 rounded-2xl border border-dashed border-layer p-5 sm:p-6">
                  <h2 id="outline-empty-title" className="text-lg font-semibold">{t("outline.empty.title")}</h2>
                  <p className="max-w-3xl text-sm text-muted-foreground">{t("outline.empty.body")}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={() => void addAtEnd()} disabled={busy}><Plus className="h-4 w-4" aria-hidden="true" />{t("outline.empty.addFirst")}</Button>
                    <Button asChild variant="outline"><Link to={autopilotSettingsHref(bookId)}><Rocket className="h-4 w-4" aria-hidden="true" />{t("outline.empty.autopilot")}</Link></Button>
                    {synopsis && <Button variant="outline" onClick={() => setConverted(convertSynopsis(synopsis))} disabled={busy}><FileInput className="h-4 w-4" aria-hidden="true" />{t("outline.empty.convert")}</Button>}
                  </div>
                </section>
              ) : (
                <section aria-labelledby="outline-chapters-title" className="space-y-3">
                  <h2 id="outline-chapters-title" className="sr-only">{t("outline.count", { count: entries.length })}</h2>
                  <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-layer bg-card p-3 shadow-sm">
                    <div className="min-w-[12rem] flex-1 space-y-1">
                      <Label htmlFor="outline-filter" className="text-xs">{t("outline.filter.label")}</Label>
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
                        <Input id="outline-filter" type="search" value={query} onChange={(event) => { setQuery(event.target.value); setStart(0); }} className="h-9 pl-8" aria-describedby={query ? "outline-filter-results" : undefined} />
                      </div>
                    </div>
                    <form className="flex items-end gap-2" onSubmit={(event) => { event.preventDefault(); goTo(); }}>
                      <div className="space-y-1">
                        <Label htmlFor="outline-jump" className="text-xs">{t("outline.jump.label")}</Label>
                        <Input id="outline-jump" inputMode="numeric" pattern="[0-9]*" value={jump} onChange={(event) => setJump(event.target.value.replace(/[^\d]/g, ""))} className="h-9 w-24" />
                      </div>
                      <Button type="submit" variant="outline" size="sm" className="h-9">{t("outline.jump.button")}</Button>
                    </form>
                    {query && (
                      <p id="outline-filter-results" className="flex w-full items-center gap-2 text-xs text-muted-foreground">
                        {filtered.length ? t("outline.filter.results", { count: filtered.length }) : t("outline.filter.none")}
                        <Button type="button" variant="ghost" size="sm" className="h-7 px-2" onClick={() => { setQuery(""); setStart(0); }}><X className="h-3.5 w-3.5" aria-hidden="true" />{t("outline.filter.clear")}</Button>
                      </p>
                    )}
                  </div>
                  <ConsolidationBar
                    filter={stateFilter}
                    onFilter={(value) => { setStateFilter(value); setStart(0); }}
                    consolidated={[...designStates.values()].filter((state) => state.phase === "consolidated").length}
                    total={entries.length}
                    selected={selected.size}
                    busy={busy || consolidating}
                    onSelectShown={() => setSelected(new Set(visible.map((entry) => entry.number)))}
                    onClear={() => setSelected(new Set())}
                    onConsolidate={() => void runConsolidation([...selected].sort((left, right) => left - right), "consolidate")}
                    onReopen={() => void runConsolidation([...selected].sort((left, right) => left - right), "reopen")}
                    {...(selected.size ? { autopilotHref: `${autopilotSettingsHref(bookId)}?units=${[...selected].sort((left, right) => left - right).join(",")}&phases=design#autopilot-selective` } : {})}
                  />
                  {units.unreadableLedgers.design && <Alert variant="destructive"><AlertDescription>{t("environments.consolidation.unreadable", { level: "design", problem: units.unreadableLedgers.design })}</AlertDescription></Alert>}
                  {consolidationError && <Alert variant="destructive"><AlertDescription>{consolidationError}</AlertDescription></Alert>}
                  {consolidationResults && <ConsolidationResults rows={consolidationResults} />}
                  {stateFilter !== "all" && filtered.length === 0 && <p className="text-sm text-muted-foreground">{t("environments.consolidation.filterNone")}</p>}
                  {gaps.length > 0 && !query && <p className="text-xs text-muted-foreground">{t("outline.gaps", { ranges: gapText })}</p>}
                  {windowed && <WindowNav label={t("outline.window.label")} range={rangeText} first={first} total={filtered.length} onMove={setStart} />}
                  <ol className="space-y-3">
                    {visible.map((entry) => {
                      const draft = drafts.get(entry.number);
                      return (
                        <li key={entry.path}>
                          <OutlineEntryCard
                            bookId={bookId}
                            entry={entry}
                            draft={draft}
                            dirty={draftChanged(draft, entry)}
                            status={statuses.get(entry.number)!}
                            change={changeLabels.get(entry.number)}
                            ghostwriters={ghostwriters}
                            first={entries[0]?.number === entry.number}
                            last={entries[entries.length - 1]?.number === entry.number}
                            busy={busy || consolidating}
                            renderBody={renderBody}
                            consolidation={designStates.get(entry.number)}
                            selected={selected.has(entry.number)}
                            renderInstructions={renderInstructions}
                            {...handlers}
                          />
                        </li>
                      );
                    })}
                  </ol>
                  {windowed && <WindowNav label={t("outline.window.label")} range={rangeText} first={first} total={filtered.length} onMove={setStart} />}
                </section>
              )}
            </>
          )}
        </section>}
        {tab === "bible" && <section data-planning-view="bible">
          <Suspense fallback={<TabLoading />}>
            <BibleTab
              key={`${bookId}|${branch}`}
              bookId={bookId}
              book={book}
              branch={branch}
              source={source}
              entries={entries}
              state={editor.autopilot}
              refreshKey={`${finishedSteps}|${lastSync}|${focusCount}|${structureGeneration}`}
              onShowEntry={(number) => showTab("synopsis", `#outline-chapter-${number}`)}
              onShowSynopsis={() => showTab("synopsis")}
              onSaveState={setBibleSave}
            />
          </Suspense>
        </section>}
        {tab === "studio" && <section data-planning-view="studio">
          <Suspense fallback={<TabLoading />}>
            <StudioTab
              key={`${bookId}|${branch}`}
              book={book}
              branch={branch}
              structure={structure}
              source={source}
              state={editor.autopilot}
              entries={entries}
              refresh={editor.refresh}
              refreshKey={`${finishedSteps}|${lastSync}|${focusCount}|${structureGeneration}`}
              brainstormTarget={brainstormTarget}
              onShowTab={showTab}
            />
          </Suspense>
        </section>}
        {tab === "network" && <section data-planning-view="network">
          <Suspense fallback={<TabLoading />}>
            <NetworkView
              key={`${bookId}|${branch}`}
              book={book}
              branch={branch}
              refreshKey={`${finishedSteps}|${lastSync}|${focusCount}|${structureGeneration}`}
              onOpenChapter={(number) => showTab("synopsis", `#outline-chapter-${number}`)}
              onStartLoop={(target) => navigate(editorialRunHref(bookId, { preset: target.preset, ...(target.scope.chapter !== undefined ? { chapter: target.scope.chapter } : {}), objective: target.objective, mode: target.mode }))}
              onWritten={editor.refresh}
            />
          </Suspense>
        </section>}
        {tab === "memory" && <section data-planning-view="memory">
          <Suspense fallback={<TabLoading />}>
            <MemoryView
              key={`${bookId}|${branch}`}
              book={book}
              branch={branch}
              language={structure?.language}
              refreshKey={`${finishedSteps}|${lastSync}|${focusCount}|${structureGeneration}`}
              onOpenChapter={(number) => showTab("synopsis", `#outline-chapter-${number}`)}
              onOpenRun={() => showTab("studio", "#studio-editorial")}
              onStartRun={(objective, _targetRefs, { chapters }) => navigate(editorialRunHref(bookId, { preset: chapters.length === 1 ? "chapter-design" : "brainstorm", ...(chapters.length === 1 ? { chapter: chapters[0] } : {}), objective }))}
            />
          </Suspense>
        </section>}
      </div>

      <DeleteEntryDialog
        number={deleting}
        written={deleting !== null && statusContext.written.has(deleting)}
        stays={deleting !== null && changeOfWritten(editor.autopilot, deleting, { entry: "removed", outlineEmpty: entries.length <= 1 }) === "stays"}
        unsaved={deleting !== null && draftChanged(drafts.get(deleting), byNumber.get(deleting))}
        busy={busy}
        onCancel={() => setDeleting(null)}
        onConfirm={(renumber) => void confirmDelete(renumber)}
      />
      <ConvertSynopsisDialog converted={converted} busy={busy} onCancel={() => setConverted(null)} onConfirm={() => void confirmConvert()} />
      <OutlineAssistDialog controller={assist} />
      {regenerating && book && branch && (
        <Suspense fallback={null}>
          <RegenerateEntryDialog
            open
            onOpenChange={(open) => { if (!open) setRegenerating(null); }}
            book={book}
            branch={branch}
            target={regenerating}
            label={regenerating.kind === "book" ? t("outline.book.title") : `${t("outline.entry.heading", { number: regenerating.number })}${byNumber.get(regenerating.number)?.title ? ` — ${byNumber.get(regenerating.number)?.title}` : ""}`}
            consolidated={regenerating.kind === "entry" && designStates.get(regenerating.number)?.phase === "consolidated"}
            {...(structure?.language ? { language: structure.language } : {})}
          />
        </Suspense>
      )}
      {outlineApply.open && (
        <ApplyToBookDialog
          open
          onClose={() => outlineApply.setOpen(false)}
          book={book}
          branch={branch}
          structure={structure}
          model={outlineApply.model}
          state={editor.autopilot}
          running={outlineApply.running}
          busy={outlineApply.busy}
          onApply={outlineApply.apply}
        />
      )}
      {descriptionDialogs}
    </div>
  );
}

/**
 * The consolidation of the Synopsis in batches (§5.2): the entries filtered by their state, a selection (the chapters shown, or one by one with their
 * boxes), consolidated or reopened in one commit; what happened to each chapter is listed after.
 */
function ConsolidationBar({ filter, onFilter, consolidated, total, selected, busy, onSelectShown, onClear, onConsolidate, onReopen, autopilotHref }: {
  filter: StateFilter;
  onFilter: (filter: StateFilter) => void;
  consolidated: number;
  total: number;
  selected: number;
  busy: boolean;
  onSelectShown: () => void;
  onClear: () => void;
  onConsolidate: () => void;
  onReopen: () => void;
  /** «Work on chosen units» of the autopilot, with the selection (B04): its address, absent with nothing selected. */
  autopilotHref?: string;
}) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t("environments.consolidation.barLabel")} className="flex flex-wrap items-end gap-2 rounded-2xl border border-layer bg-card p-3 shadow-sm">
      <div className="space-y-1">
        <Label htmlFor="outline-state-filter" className="text-xs">{t("environments.consolidation.filterLabel")}</Label>
        <select id="outline-state-filter" value={filter} onChange={(event) => onFilter(event.target.value as StateFilter)} className="h-9 rounded-md border border-field bg-background px-2 text-sm">
          {STATE_FILTERS.map((value) => <option key={value} value={value}>{t(`environments.consolidation.filter.${value}`)}</option>)}
        </select>
      </div>
      <p className="min-w-[10rem] flex-1 self-center text-xs text-muted-foreground">{t("environments.consolidation.summary", { consolidated, total })}</p>
      <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
        <Button type="button" size="sm" variant="ghost" onClick={onSelectShown} disabled={busy}>{t("environments.consolidation.selectShown")}</Button>
        {selected > 0 && <span className="text-xs font-medium">{t("environments.consolidation.selection", { count: selected })}</span>}
        {selected > 0 && <Button type="button" size="sm" variant="ghost" onClick={onClear} disabled={busy}>{t("environments.consolidation.clear")}</Button>}
        <Button type="button" size="sm" variant="outline" onClick={onConsolidate} disabled={busy || selected === 0}>{t("environments.consolidation.consolidateSelected")}</Button>
        <Button type="button" size="sm" variant="outline" onClick={onReopen} disabled={busy || selected === 0}>{t("environments.consolidation.reopenSelected")}</Button>
        {autopilotHref && <Button asChild size="sm" variant="outline"><Link to={autopilotHref} data-outline-action="autopilot-selection"><Rocket className="h-4 w-4" aria-hidden="true" />{t("environments.consolidation.autopilotSelected")}</Link></Button>}
      </div>
    </div>
  );
}

/** What a batch of consolidation did to each chapter, in the words of the page (the engine's detail, in English, beside it). */
function ConsolidationResults({ rows }: { rows: readonly ConsolidationResultRow[] }) {
  const { t } = useTranslation();
  return (
    <section data-consolidation-results aria-labelledby="outline-consolidation-results" aria-live="polite" className="space-y-1 rounded-2xl border border-layer bg-card p-3 text-sm shadow-sm">
      <h3 id="outline-consolidation-results" className="text-sm font-semibold">{t("environments.consolidation.resultsTitle")}</h3>
      <ul className="space-y-0.5">
        {rows.map((row) => (
          <li key={row.outcome.ref} data-consolidation-outcome={row.outcome.outcome}>
            <span>{row.number !== undefined ? `${t("environments.hub.chapter", { number: row.number })} — ${row.title}` : row.outcome.label ?? row.outcome.ref}</span>
            {": "}
            {row.outcome.outcome === "skipped" ? t(`environments.consolidation.outcome.skipped.${row.outcome.reason ?? "already"}`) : t(`environments.consolidation.outcome.${row.outcome.outcome}`)}
            {row.outcome.outcome === "skipped" && row.outcome.reason === "held" && row.outcome.detail ? <span className="text-muted-foreground"> ({row.outcome.detail})</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Previous and next page of entries, with where the window is. */
function WindowNav({ label, range, first, total, onMove }: { label: string; range: string; first: number; total: number; onMove: (start: number) => void }) {
  const { t } = useTranslation();
  const previous = Math.max(0, first - OUTLINE_PAGE_SIZE);
  const next = first + OUTLINE_PAGE_SIZE;
  return (
    <nav aria-label={label} className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <Button type="button" variant="outline" size="sm" disabled={first === 0} onClick={() => onMove(previous)}><ChevronLeft className="h-4 w-4" aria-hidden="true" />{t("outline.window.previous", { count: Math.min(OUTLINE_PAGE_SIZE, first) || OUTLINE_PAGE_SIZE })}</Button>
      <span className="text-xs text-muted-foreground">{range}</span>
      <Button type="button" variant="outline" size="sm" disabled={next >= total} onClick={() => onMove(next)}>{t("outline.window.next", { count: Math.min(OUTLINE_PAGE_SIZE, Math.max(0, total - next)) || OUTLINE_PAGE_SIZE })}<ChevronRight className="h-4 w-4" aria-hidden="true" /></Button>
    </nav>
  );
}

/** What a direct Planning view shows while its part of the page is loading. */
function TabLoading() {
  const { t } = useTranslation();
  return <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("outline.tabs.loading")}</p>;
}

/**
 * The next step the Synopsis calls to while the autopilot does not run: the editorial run the book needs first, opened in the Studio's launcher (its description,
 * then a first draft of its Synopsis), or the Studio once both are there.
 */
type PlanningCall = "book-overview" | "synopsis" | "studio";

function planningCallOf(input: { described: boolean; planned: boolean }): PlanningCall {
  return !input.described ? "book-overview" : !input.planned ? "synopsis" : "studio";
}

/**
 * What the views of Planning are for and how they work with the autopilot, with the one next step: following the autopilot while it writes; on the Synopsis, the
 * call of `planningCallOf`; on the other views, the autopilot's page.
 */
function OutlineWorkflowNotice({ tab, bookId, running, step, described, planned }: {
  tab: PlanningView;
  bookId: string;
  running: boolean;
  step?: string;
  /** The book has a saved description (`outline/book.md`): what an editorial run of the book reads. */
  described: boolean;
  /** The Synopsis has at least one entry. */
  planned: boolean;
}) {
  const { t } = useTranslation();
  const call = running || tab !== "synopsis" ? null : planningCallOf({ described, planned });
  // The texts of a call that asks for a run say why it is the next step; the Studio's are the Synopsis' own.
  const asks = call === "book-overview" ? "describe" : call === "synopsis" ? "draft" : null;
  const href = call === "book-overview"
    ? editorialRunHref(bookId, { preset: "book-overview" })
    : call === "synopsis"
      ? editorialRunHref(bookId, { preset: "synopsis", mode: "create" })
      : call === "studio" ? planningHref(bookId, "studio") : autopilotLiveHref(bookId);
  return (
    <section data-outline-workflow={running ? "writing" : "idle"} aria-label={t("outline.workflow.label")} className="flex flex-col gap-3 rounded-2xl border border-primary/30 bg-primary/5 p-4 sm:flex-row sm:items-center">
      <Compass className="hidden h-5 w-5 shrink-0 text-primary sm:block" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1">
        <h2 className="text-sm font-semibold">
          {running ? t("outline.workflow.writingTitle") : asks ? t(`outline.workflow.${asks}Title`) : t(`outline.workflow.${tab}Title`)}
        </h2>
        <p className="text-sm text-muted-foreground">
          {running
            ? t("outline.workflow.writingBody", { step: step || t("outline.workflow.writingFallback") })
            : asks ? t(`outline.workflow.${asks}Body`) : t(`outline.workflow.${tab}Body`)}
        </p>
      </div>
      <Button asChild size="sm" variant="outline" className="shrink-0">
        <Link to={href} data-planning-call={call ?? undefined}>{t(running ? "outline.workflow.followWriting" : asks ? `outline.workflow.${asks}` : call === "studio" ? "outline.workflow.openStudio" : "outline.workflow.openLive")}</Link>
      </Button>
    </section>
  );
}
