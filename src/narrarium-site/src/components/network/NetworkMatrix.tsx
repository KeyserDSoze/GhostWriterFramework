import { Fragment, useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BookOpen, ChevronDown, ChevronRight, ExternalLink, Pencil, Share2 } from "lucide-react";
import { NARRATIVE_DESIGN_STATUSES, NARRATIVE_PROSE_STATUSES, NARRATIVE_THREAD_KINDS, NARRATIVE_THREAD_PRIORITIES } from "narrarium-engine";
import "@/i18n/network";
import { Button } from "@/components/ui/button";
import { RoleTag, SelectField, StatusPair, WindowControl, useRoleText } from "@/components/network/networkParts";
import {
  NO_MATRIX_FILTERS,
  chapterHref,
  chapterPlace,
  matrixModel,
  placeLabel,
  pointMatches,
  refLabel,
  scenePlace,
  visibleColumns,
  visiblePointCount,
  type MatrixFilters,
  type MatrixModel,
  type NetworkChapterRow,
  type NetworkColumn,
  type NetworkData,
  type NetworkPoint,
} from "@/network/networkModel";
import { cn } from "@/lib/utils";

/** How many chapters and how many columns the matrix draws at once: a book of any size keeps a page of the same size. */
export const MATRIX_ROWS = 30;
export const MATRIX_COLUMNS = 8;

interface Selection {
  column: string;
  /** The chapter's number, a scene's reference, `external` or `unplaced`. */
  key: string;
}

export interface NetworkMatrixProps {
  data: NetworkData;
  bookId: string;
  /** Whether the points of a thread may be edited (the author, a file of version 2 the engine reads whole). */
  canEditThreads: boolean;
  onEditThread: (threadId: string) => void;
  onOpenChapter?: (number: number) => void;
}

/**
 * The matrix of the network: the chapters (and, on request, their scenes) by the threads and the arcs of the book. Each cell says its points by role,
 * with an icon and words, and the design apart from the prose; a cell opens its points in the side panel (under the matrix on a phone). A window of
 * chapters and of columns keeps the page bounded however long the book is.
 */
export function NetworkMatrix({ data, bookId, canEditThreads, onEditThread, onOpenChapter }: NetworkMatrixProps) {
  const { t } = useTranslation();
  const roleText = useRoleText();
  const id = useId();
  const model = useMemo(() => matrixModel(data), [data]);
  const [filters, setFilters] = useState<MatrixFilters>(NO_MATRIX_FILTERS);
  const [rowStart, setRowStart] = useState(0);
  const [columnStart, setColumnStart] = useState(0);
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set());
  const [selected, setSelected] = useState<Selection | null>(null);
  const cellButtons = useRef(new Map<string, HTMLButtonElement>());
  const heading = useRef<HTMLHeadingElement>(null);
  const [focusPanel, setFocusPanel] = useState(0);

  const columns = useMemo(() => visibleColumns(model, filters), [model, filters]);
  const chapters = data.chapters;
  // The book read again may have fewer chapters or columns than the window was on: the window stays inside them.
  const rowFrom = Math.min(rowStart, Math.max(0, Math.floor((chapters.length - 1) / MATRIX_ROWS) * MATRIX_ROWS));
  const columnFrom = Math.min(columnStart, Math.max(0, Math.floor((columns.length - 1) / MATRIX_COLUMNS) * MATRIX_COLUMNS));
  const rowEnd = Math.min(chapters.length, rowFrom + MATRIX_ROWS);
  const columnEnd = Math.min(columns.length, columnFrom + MATRIX_COLUMNS);
  const rows = chapters.slice(rowFrom, rowEnd);
  const shownColumns = columns.slice(columnFrom, columnEnd);

  useEffect(() => {
    if (focusPanel) heading.current?.focus();
  }, [focusPanel]);

  const setFilter = (key: keyof MatrixFilters, value: string) => {
    setFilters((current) => ({ ...current, [key]: value }));
    setColumnStart(0);
    setSelected(null);
  };
  const filtered = Object.values(filters).some(Boolean);

  const pointsOf = (column: NetworkColumn, key: string, only?: (point: NetworkPoint) => boolean) =>
    (model.cells.get(column.ref)?.get(key) ?? []).filter((point) => pointMatches(point, filters) && (!only || only(point)));
  const summary = (point: NetworkPoint) =>
    t("network.matrix.pointSummary", {
      role: roleText(point.role, point.stageKind),
      design: point.designStatus ? t(`network.designStatus.${point.designStatus}`) : "",
      prose: point.proseStatus ? t(`network.proseStatus.${point.proseStatus}`) : "",
    });
  const select = (selection: Selection) => {
    setSelected(selection);
    setFocusPanel((value) => value + 1);
  };
  const cellId = (selection: Selection) => `${selection.column}|${selection.key}`;

  const cell = (column: NetworkColumn, key: string, place: string, points: NetworkPoint[]) => {
    const selection = { column: column.ref, key };
    const active = selected?.column === column.ref && selected.key === key;
    return (
      <td key={column.ref} className="min-w-[8rem] border-t p-1 align-top">
        {points.length > 0 && (
          <button
            type="button"
            ref={(element) => {
              if (element) cellButtons.current.set(cellId(selection), element);
              else cellButtons.current.delete(cellId(selection));
            }}
            data-network-cell
            data-column={column.ref}
            data-chapter={key}
            aria-pressed={active}
            aria-label={t("network.matrix.cellLabel", { place, column: column.label, points: points.map(summary).join("; ") })}
            onClick={() => select(selection)}
            className={cn(
              "flex w-full flex-col gap-1 rounded-md border p-1.5 text-left text-xs transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active && "border-primary bg-muted ring-1 ring-primary",
            )}
          >
            {points.map((point) => (
              <span key={point.edgeId} data-network-point className="flex min-w-0 flex-col">
                <span className="flex min-w-0 flex-wrap items-center gap-1 font-medium">
                  <RoleTag role={point.role} stageKind={point.stageKind} />
                  {point.sharedFrom && <span className="inline-flex items-center gap-0.5 text-muted-foreground"><Share2 className="h-3 w-3" aria-hidden="true" />{t("network.matrix.shared")}</span>}
                </span>
                <StatusPair design={point.designStatus} prose={point.proseStatus} compact />
              </span>
            ))}
          </button>
        )}
      </td>
    );
  };

  const toggle = (row: NetworkChapterRow) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(row.number)) next.delete(row.number);
      else next.add(row.number);
      return next;
    });

  const footer = (key: "external" | "unplaced") => shownColumns.some((column) => pointsOf(column, key).length > 0);
  const pointCount = useMemo(() => visiblePointCount(model, columns, filters), [model, columns, filters]);

  if (!model.columns.length) return <p className="text-sm text-muted-foreground">{t("network.matrix.empty")}</p>;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <MatrixFiltersForm id={id} data={data} model={model} filters={filters} onChange={setFilter} onClear={() => { setFilters(NO_MATRIX_FILTERS); setColumnStart(0); setSelected(null); }} filtered={filtered} />
      <p role="status" className="text-xs text-muted-foreground">{t("network.matrix.count", { columns: columns.length, points: pointCount })}</p>
      {!chapters.length && <p className="text-sm text-muted-foreground">{t("network.matrix.noChapters")}</p>}
      {chapters.length > 0 && !columns.length && <p className="text-sm text-muted-foreground">{t("network.matrix.noMatch")}</p>}
      {chapters.length > 0 && columns.length > 0 && (
        <div data-network-layout className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {chapters.length > MATRIX_ROWS ? (
                <WindowControl
                  text={t("network.matrix.rows", { from: rowFrom + 1, to: rowEnd, total: chapters.length })}
                  previousLabel={t("network.matrix.previousRows")}
                  nextLabel={t("network.matrix.nextRows")}
                  canPrevious={rowFrom > 0}
                  canNext={rowEnd < chapters.length}
                  onPrevious={() => setRowStart(Math.max(0, rowFrom - MATRIX_ROWS))}
                  onNext={() => setRowStart(rowFrom + MATRIX_ROWS)}
                />
              ) : (
                <span className="text-sm text-muted-foreground">{t("network.matrix.rows", { from: 1, to: chapters.length, total: chapters.length })}</span>
              )}
              {columns.length > MATRIX_COLUMNS && (
                <WindowControl
                  text={t("network.matrix.columns", { from: columnFrom + 1, to: columnEnd, total: columns.length })}
                  previousLabel={t("network.matrix.previousColumns")}
                  nextLabel={t("network.matrix.nextColumns")}
                  canPrevious={columnFrom > 0}
                  canNext={columnEnd < columns.length}
                  onPrevious={() => setColumnStart(Math.max(0, columnFrom - MATRIX_COLUMNS))}
                  onNext={() => setColumnStart(columnFrom + MATRIX_COLUMNS)}
                />
              )}
            </div>
            <div data-network-scroll className="max-w-full overflow-x-auto rounded-md border">
              <table aria-label={t("network.matrix.label")} className="w-full border-separate border-spacing-0 text-sm">
                <thead>
                  <tr>
                    <th scope="col" className="sticky left-0 z-10 bg-background p-2 text-left align-bottom text-xs font-medium">{t("network.matrix.chapterColumn")}</th>
                    {shownColumns.map((column) => (
                      <th key={column.ref} scope="col" data-network-column={column.ref} className="min-w-[8rem] p-2 text-left align-bottom">
                        <span className="block break-words font-medium">{column.label}</span>{" "}
                        <span className="block text-xs font-normal text-muted-foreground">
                          {column.type === "arc"
                            ? t(`network.arcKinds.${column.arcKind ?? "character"}`)
                            : [t(`network.threadKinds.${column.kind}`), column.priority ? t(`network.priorities.${column.priority}`) : "", column.status ? t(`network.threadStatuses.${column.status}`) : ""].filter(Boolean).join(" · ")}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const open = expanded.has(row.number) && row.scenes.length > 0;
                    const place = chapterPlace(t, row);
                    return (
                      <Fragment key={row.number}>
                        <tr data-network-row>
                          <th scope="row" className="sticky left-0 z-10 border-t bg-background p-2 text-left align-top font-normal">
                            <span className="flex items-start gap-1">
                              {row.scenes.length > 0 && (
                                <button
                                  type="button"
                                  aria-expanded={open}
                                  aria-label={t(open ? "network.matrix.hideScenes" : "network.matrix.showScenes", { number: row.number })}
                                  onClick={() => toggle(row)}
                                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                                >
                                  {open ? <ChevronDown className="h-4 w-4" aria-hidden="true" /> : <ChevronRight className="h-4 w-4" aria-hidden="true" />}
                                </button>
                              )}
                              <span className="flex min-w-0 flex-col">
                                <span className="break-words text-sm font-medium">{place}</span>{" "}
                                <span className="text-xs text-muted-foreground">{t(row.written ? "network.matrix.written" : "network.matrix.planned")}</span>
                              </span>
                            </span>
                          </th>
                          {shownColumns.map((column) => cell(column, String(row.number), place, pointsOf(column, String(row.number), open ? (point) => point.placement === "chapter" : undefined)))}
                        </tr>
                        {open && row.scenes.map((scene) => {
                          const scenePlaceText = scenePlace(t, scene);
                          return (
                            <tr key={scene.ref} data-network-scene-row>
                              <th scope="row" className="sticky left-0 z-10 border-t bg-background p-2 pl-8 text-left align-top text-xs font-normal">
                                <span className="break-words">{scenePlaceText}</span>
                                {scene.planned && <>{" "}<span className="block text-muted-foreground">{t("network.matrix.planned")}</span></>}
                              </th>
                              {shownColumns.map((column) => cell(column, scene.ref, scenePlaceText, pointsOf(column, String(row.number), (point) => point.sceneRef === scene.ref)))}
                            </tr>
                          );
                        })}
                      </Fragment>
                    );
                  })}
                </tbody>
                {(footer("external") || footer("unplaced")) && (
                  <tfoot>
                    {(["external", "unplaced"] as const).filter(footer).map((key) => (
                      <tr key={key} data-network-footer={key}>
                        <th scope="row" className="sticky left-0 z-10 border-t bg-background p-2 text-left align-top text-sm font-medium">{t(`network.matrix.${key}`)}</th>
                        {shownColumns.map((column) => cell(column, key, t(`network.matrix.${key}`), pointsOf(column, key)))}
                      </tr>
                    ))}
                  </tfoot>
                )}
              </table>
            </div>
          </div>
          <PointPanel
            data={data}
            model={model}
            bookId={bookId}
            selection={selected}
            filters={filters}
            headingRef={heading}
            canEditThreads={canEditThreads}
            onEditThread={onEditThread}
            onOpenChapter={onOpenChapter}
            onBack={() => {
              if (selected) cellButtons.current.get(cellId(selected))?.focus();
            }}
          />
        </div>
      )}
    </div>
  );
}

function MatrixFiltersForm({ id, data, model, filters, onChange, onClear, filtered }: { id: string; data: NetworkData; model: MatrixModel; filters: MatrixFilters; onChange: (key: keyof MatrixFilters, value: string) => void; onClear: () => void; filtered: boolean }) {
  const { t } = useTranslation();
  const characters = useMemo(() => {
    const refs = new Set(model.columns.flatMap((column) => column.characters));
    return [...refs].map((ref) => ({ ref, label: refLabel(t, data, ref) })).sort((left, right) => left.label.localeCompare(right.label));
  }, [model, data, t]);
  const arcs = data.sources.arcs.value.arcs;
  const all = t("network.matrix.filters.all");
  return (
    <fieldset className="min-w-0 rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">{t("network.matrix.filters.legend")}</legend>
      <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <SelectField id={`${id}-kind`} label={t("network.matrix.filters.kind")} value={filters.kind} onChange={(value) => onChange("kind", value)}>
          <option value="">{all}</option>
          {NARRATIVE_THREAD_KINDS.map((kind) => <option key={kind} value={kind}>{t(`network.threadKinds.${kind}`)}</option>)}
          {arcs.length > 0 && <option value="arc">{t("network.matrix.filters.arcs")}</option>}
        </SelectField>
        <SelectField id={`${id}-arc`} label={t("network.matrix.filters.arc")} value={filters.arc} onChange={(value) => onChange("arc", value)}>
          <option value="">{all}</option>
          {arcs.map((arc) => <option key={arc.id} value={arc.id}>{arc.title}</option>)}
        </SelectField>
        <SelectField id={`${id}-character`} label={t("network.matrix.filters.character")} value={filters.character} onChange={(value) => onChange("character", value)}>
          <option value="">{all}</option>
          {characters.map((character) => <option key={character.ref} value={character.ref}>{character.label}</option>)}
        </SelectField>
        <SelectField id={`${id}-design`} label={t("network.matrix.filters.design")} value={filters.design} onChange={(value) => onChange("design", value)}>
          <option value="">{all}</option>
          {NARRATIVE_DESIGN_STATUSES.map((status) => <option key={status} value={status}>{t(`network.designStatus.${status}`)}</option>)}
        </SelectField>
        <SelectField id={`${id}-prose`} label={t("network.matrix.filters.prose")} value={filters.prose} onChange={(value) => onChange("prose", value)}>
          <option value="">{all}</option>
          {NARRATIVE_PROSE_STATUSES.map((status) => <option key={status} value={status}>{t(`network.proseStatus.${status}`)}</option>)}
        </SelectField>
        <SelectField id={`${id}-priority`} label={t("network.matrix.filters.priority")} value={filters.priority} onChange={(value) => onChange("priority", value)}>
          <option value="">{all}</option>
          {NARRATIVE_THREAD_PRIORITIES.map((priority) => <option key={priority} value={priority}>{t(`network.priorities.${priority}`)}</option>)}
        </SelectField>
      </div>
      {filtered && <Button type="button" size="sm" variant="ghost" className="mt-2" onClick={onClear}>{t("network.matrix.filters.clear")}</Button>}
    </fieldset>
  );
}

interface PointPanelProps {
  data: NetworkData;
  model: MatrixModel;
  bookId: string;
  selection: Selection | null;
  filters: MatrixFilters;
  headingRef: RefObject<HTMLHeadingElement>;
  canEditThreads: boolean;
  onEditThread: (threadId: string) => void;
  onOpenChapter?: (number: number) => void;
  onBack: () => void;
}

/** The points of the selected cell: role, where, what the prose must do, the design apart from the prose, the evidence, the text to open. */
function PointPanel({ data, model, bookId, selection, filters, headingRef, canEditThreads, onEditThread, onOpenChapter, onBack }: PointPanelProps) {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const column = selection ? model.columns.find((entry) => entry.ref === selection.column) : undefined;
  const chapterKey = (key: string) => (key.startsWith("scene:") ? String(data.scenes.get(key)?.chapter ?? "") : key);
  const points = selection && column
    ? (model.cells.get(column.ref)?.get(chapterKey(selection.key)) ?? []).filter((point) => pointMatches(point, filters) && (!selection.key.startsWith("scene:") || point.sceneRef === selection.key))
    : [];
  const place = (() => {
    if (!selection) return "";
    if (selection.key === "external" || selection.key === "unplaced") return t(`network.matrix.${selection.key}`);
    if (selection.key.startsWith("scene:")) {
      const scene = data.scenes.get(selection.key);
      return scene ? scenePlace(t, scene) : selection.key;
    }
    const row = data.chapterByNumber.get(Number(selection.key));
    return row ? chapterPlace(t, row) : selection.key;
  })();
  const threadTitle = (id: string) => data.sources.threads.value.threads.find((thread) => thread.id === id)?.title ?? id;
  const dateText = (value: string) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(i18n.resolvedLanguage ?? i18n.language);
  };

  return (
    <aside data-network-panel {...(column && selection ? { "aria-labelledby": headingId } : { "aria-label": t("network.panel.label") })} className="min-w-0 self-start rounded-xl border p-3 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
      {!column || !selection ? (
        <p className="text-sm text-muted-foreground">{t("network.panel.empty")}</p>
      ) : (
        <div className="flex min-w-0 flex-col gap-3">
          <h3 id={headingId} ref={headingRef} tabIndex={-1} className="break-words text-base font-semibold focus:outline-none">{t("network.panel.title", { column: column.label, place })}</h3>
          <ul className="flex min-w-0 flex-col gap-3">
            {points.map((point) => {
              const record = column.type === "thread" ? model.threadPoints.get(point.pointId) : undefined;
              const stage = column.type === "arc" ? model.arcStages.get(`${column.id}/${point.pointId}`)?.stage : undefined;
              const sharedWith = point.sharedFrom ? [point.sharedFrom] : record?.point.threads ?? [];
              const row = point.chapter !== undefined ? data.chapterByNumber.get(point.chapter) : undefined;
              const href = point.placement === "chapter" || point.placement === "scene" ? chapterHref(bookId, row) : undefined;
              const evidence = record?.point.evidence;
              return (
                <li key={point.edgeId} data-network-panel-point className="flex min-w-0 flex-col gap-2 rounded-lg border p-2 text-sm">
                  <p className="font-medium"><RoleTag role={point.role} stageKind={point.stageKind} /></p>
                  {sharedWith.map((other) => <p key={other} className="flex items-center gap-1 text-xs text-muted-foreground"><Share2 className="h-3.5 w-3.5" aria-hidden="true" />{t("network.panel.shared", { thread: threadTitle(other) })}</p>)}
                  <dl className="grid min-w-0 grid-cols-1 gap-1">
                    <dt className="text-xs font-medium text-muted-foreground">{t("network.panel.where")}</dt>
                    <dd className="break-words">{placeLabel(t, data, point.target)}</dd>
                    <dt className="text-xs font-medium text-muted-foreground">{t(stage ? "network.panel.stage" : "network.panel.instruction")}</dt>
                    <dd className="whitespace-pre-line break-words">{stage ? [stage.state, stage.change].filter(Boolean).join(" — ") || t("network.panel.noInstruction") : record?.point.instruction || t("network.panel.noInstruction")}</dd>
                  </dl>
                  <StatusPair design={point.designStatus} prose={point.proseStatus} />
                  {record && (evidence ? (
                    <figure className="min-w-0 rounded-md bg-muted p-2">
                      <figcaption className="text-xs font-medium">{t("network.panel.evidence")}</figcaption>
                      <blockquote className="mt-1 whitespace-pre-line break-words text-sm italic">{evidence.quote}</blockquote>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {t("network.panel.evidenceIn", { place: placeLabel(t, data, evidence.ref) })}
                        {evidence.verifiedAt ? ` · ${t("network.panel.verifiedOn", { date: dateText(evidence.verifiedAt) })}` : ""}
                      </p>
                    </figure>
                  ) : <p className="text-xs text-muted-foreground">{t("network.panel.noEvidence")}</p>)}
                  {record?.point.intentional && <p className="text-xs">{t("network.panel.intentional", { reason: record.point.intentional.reason })}</p>}
                  {record?.point.note && <p className="text-xs text-muted-foreground">{t("network.panel.note", { note: record.point.note })}</p>}
                  {(href || (onOpenChapter && point.chapter !== undefined)) && (
                    <p className="flex flex-wrap gap-2">
                      {href && <Link to={href} className="inline-flex min-h-9 items-center gap-1 text-sm underline underline-offset-4 [@media(pointer:coarse)]:min-h-11"><BookOpen className="h-4 w-4" aria-hidden="true" />{t("network.panel.openText")}</Link>}
                      {onOpenChapter && point.chapter !== undefined && (
                        <button type="button" onClick={() => onOpenChapter(point.chapter!)} className="inline-flex min-h-9 items-center gap-1 text-sm underline underline-offset-4 [@media(pointer:coarse)]:min-h-11"><ExternalLink className="h-4 w-4" aria-hidden="true" />{t("network.panel.openEntry")}</button>
                      )}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap gap-2">
            {column.type === "thread" && canEditThreads && (
              <Button type="button" size="sm" variant="outline" onClick={() => onEditThread(column.id)}><Pencil className="h-4 w-4" aria-hidden="true" />{t("network.panel.edit", { thread: column.label })}</Button>
            )}
            <Button type="button" size="sm" variant="ghost" onClick={onBack}>{t("network.panel.back")}</Button>
          </div>
        </div>
      )}
    </aside>
  );
}
