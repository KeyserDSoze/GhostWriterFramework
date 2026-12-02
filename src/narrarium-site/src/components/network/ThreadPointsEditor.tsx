import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Ban, Loader2, Plus, Quote, RotateCcw } from "lucide-react";
import { NARRATIVE_DESIGN_STATUSES, NARRATIVE_PROSE_STATUSES, NARRATIVE_THREAD_KINDS, NARRATIVE_THREAD_PRIORITIES, NARRATIVE_THREAD_STATUSES, THREAD_POINT_ROLES, newThreadPoint, type BookStore, type NarrativeEvidence, type NarrativeThreadPoint, type ThreadPointRole } from "narrarium-engine";
import "@/i18n/network";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SelectField, useRoleText } from "@/components/network/networkParts";
import { isExternalRef, placeLabel, placeOf, type NetworkChapterRow, type NetworkData } from "@/network/networkModel";
import { editableThreads, saveThread, type ThreadFields } from "@/network/networkWrites";

export interface ThreadPointsEditorProps {
  data: NetworkData;
  store: BookStore;
  threadId: string;
  onClose: () => void;
  /** The thread is written: the notice to show, and the network is read again. */
  onSaved: (notice: string) => void;
  /** The file changed since it was read: read the book again (the editor closes). */
  onReload: () => void;
}

/** Where a point is, as the editor shows it: the number of its chapter (as typed) and its scene, or a place it keeps as it is. */
interface PlaceDraft {
  chapterText: string;
  scene: string;
}

/**
 * One thread of `bible/threads.md`, edited and written in the multi-point format (`saveThread`), expecting the file as it was read when the editor opened:
 * the thread itself (its title, kind, priority, status and what it is about) and its points — a role, a place (move), what the prose must do, the design
 * and the prose apart, the evidence (a quote of the text), a point removed by marking it abandoned, a new point. The points other threads share with this
 * one are listed, to edit in their own thread.
 */
export function ThreadPointsEditor({ data, store, threadId, onClose, onSaved, onReload }: ThreadPointsEditorProps) {
  const { t } = useTranslation();
  const roleText = useRoleText();
  const id = useId();
  // What the editor writes over: the file as it was when the editor opened. A change of the file since then is a conflict, never a write over it.
  const [base] = useState(() => ({ file: data.threadsFile, editable: editableThreads(data.threadsFile) }));
  const thread = base.editable.kind === "ok" ? base.editable.value.threads.find((entry) => entry.id === threadId) : undefined;
  const [fields, setFields] = useState<ThreadFields>(() => ({ title: thread?.title ?? "", kind: thread?.kind ?? "setup", priority: thread?.priority ?? "important", status: thread?.status ?? "open", description: thread?.description ?? "" }));
  const [points, setPoints] = useState<NarrativeThreadPoint[]>(() => (thread ? thread.points.map((point) => ({ ...point })) : []));
  const placeDraftOf = (target: string): PlaceDraft => {
    const place = placeOf(data, target);
    return { chapterText: place ? String(place.chapter.number) : "", scene: place?.scene?.ref ?? "" };
  };
  const [places, setPlaces] = useState<Record<string, PlaceDraft>>(() => Object.fromEntries((thread?.points ?? []).map((point) => [point.id, placeDraftOf(point.target)])));
  const [evidenceOpen, setEvidenceOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [adding, setAdding] = useState<{ role: ThreadPointRole; chapterText: string; scene: string; instruction: string }>({ role: "clue", chapterText: "", scene: "", instruction: "" });
  const [phase, setPhase] = useState<{ kind: "idle" | "saving" | "conflict" } | { kind: "refused"; problems: string[] } | { kind: "failed"; message: string }>({ kind: "idle" });
  const shared = useMemo(() => {
    if (base.editable.kind !== "ok") return [];
    return base.editable.value.threads.flatMap((owner) => (owner.id === threadId ? [] : owner.points.filter((point) => point.threads.includes(threadId)).map((point) => ({ owner, point }))));
  }, [base, threadId]);

  const rowOf = (text: string): NetworkChapterRow | undefined => (/^\d{1,6}$/.test(text.trim()) ? data.chapterByNumber.get(Number(text.trim())) : undefined);
  const targetOf = (draft: PlaceDraft, fallback: string): string => {
    const row = rowOf(draft.chapterText);
    if (!row) return fallback;
    const scene = draft.scene ? row.scenes.find((entry) => entry.ref === draft.scene) : undefined;
    return scene ? `${row.ref}/${scene.ref}` : row.ref;
  };
  const update = (pointId: string, patch: Partial<NarrativeThreadPoint>) => setPoints((current) => current.map((point) => (point.id === pointId ? { ...point, ...patch } : point)));
  const move = (point: NarrativeThreadPoint, draft: PlaceDraft) => {
    setPlaces((current) => ({ ...current, [point.id]: draft }));
    const before = places[point.id];
    const changed = !before || before.chapterText !== draft.chapterText || before.scene !== draft.scene;
    if (changed && rowOf(draft.chapterText)) update(point.id, { target: targetOf(draft, point.target) });
  };
  const setQuote = (point: NarrativeThreadPoint, quote: string) => {
    if (!quote.trim()) {
      update(point.id, { evidence: undefined });
      return;
    }
    // A quote changed is a new reading: the fingerprint and the date of the old one no longer say anything about it.
    const evidence: NarrativeEvidence = point.evidence ? { ...point.evidence, quote } : { quote, ref: point.target };
    if (point.evidence && point.evidence.quote !== quote) {
      delete evidence.textHash;
      delete evidence.verifiedAt;
    }
    update(point.id, { evidence });
  };
  const invalidPlace = (pointId: string) => {
    const draft = places[pointId];
    return Boolean(draft && draft.chapterText.trim() && !rowOf(draft.chapterText));
  };
  const blocked = points.some((point) => invalidPlace(point.id));
  const untitled = !fields.title.trim();

  const save = async () => {
    if (!base.file || blocked || untitled) return;
    setPhase({ kind: "saving" });
    const outcome = await saveThread(store, base.file, threadId, fields, points.map((point) => (point.evidence && !point.evidence.quote.trim() ? { ...point, evidence: undefined } : point)));
    switch (outcome.kind) {
      case "done":
        onSaved(t("network.editor.saved", { thread: fields.title.trim() }));
        return;
      case "unchanged":
        onClose();
        return;
      case "conflict":
        setPhase({ kind: "conflict" });
        return;
      case "refused":
        setPhase({ kind: "refused", problems: outcome.problems });
        return;
      case "failed":
        setPhase({ kind: "failed", message: outcome.message });
    }
  };

  const addRow = rowOf(adding.chapterText);
  const addPoint = () => {
    if (!addRow) return;
    const target = targetOf({ chapterText: adding.chapterText, scene: adding.scene }, addRow.ref);
    const point = newThreadPoint({ role: adding.role, target, instruction: adding.instruction });
    setPoints((current) => [...current, point]);
    setPlaces((current) => ({ ...current, [point.id]: { chapterText: adding.chapterText.trim(), scene: adding.scene } }));
    setAdding({ role: adding.role, chapterText: "", scene: "", instruction: "" });
  };

  const title = thread?.title ?? threadId;
  const saving = phase.kind === "saving";

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent className="max-h-[90vh] w-[calc(100vw-1rem)] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("network.editor.title", { thread: title })}</DialogTitle>
          <DialogDescription>{t("network.editor.description")}</DialogDescription>
        </DialogHeader>
        {base.editable.kind === "problems" && <Alert variant="destructive"><AlertDescription>{t("network.editor.unreadable", { problems: base.editable.problems.slice(0, 5).join("; ") })}</AlertDescription></Alert>}
        {base.editable.kind === "ok" && !thread && <Alert><AlertDescription>{t("network.editor.missingThread")}</AlertDescription></Alert>}
        {thread && (
          <div className="flex min-w-0 flex-col gap-4">
            <fieldset data-network-edit-thread className="min-w-0 rounded-lg border p-3">
              <legend className="px-1 text-sm font-medium">{t("network.editor.thread.legend")}</legend>
              <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1 sm:col-span-2">
                  <Label htmlFor={`${id}-thread-title`} className="text-xs font-medium">{t("network.editor.thread.title")}</Label>
                  <Input id={`${id}-thread-title`} value={fields.title} aria-invalid={untitled ? true : undefined} aria-describedby={untitled ? `${id}-thread-title-missing` : undefined} className="h-11 sm:h-9" onChange={(event) => setFields({ ...fields, title: event.target.value })} />
                  {untitled && <p id={`${id}-thread-title-missing`} className="text-xs font-medium text-destructive">{t("network.editor.thread.titleMissing")}</p>}
                </div>
                <SelectField id={`${id}-thread-kind`} label={t("network.editor.thread.kind")} value={fields.kind} onChange={(value) => setFields({ ...fields, kind: value as ThreadFields["kind"] })}>
                  {NARRATIVE_THREAD_KINDS.map((kind) => <option key={kind} value={kind}>{t(`network.threadKinds.${kind}`)}</option>)}
                </SelectField>
                <SelectField id={`${id}-thread-priority`} label={t("network.editor.thread.priority")} value={fields.priority} onChange={(value) => setFields({ ...fields, priority: value as ThreadFields["priority"] })}>
                  {NARRATIVE_THREAD_PRIORITIES.map((priority) => <option key={priority} value={priority}>{t(`network.priorities.${priority}`)}</option>)}
                </SelectField>
                <SelectField id={`${id}-thread-status`} label={t("network.editor.thread.status")} value={fields.status} onChange={(value) => setFields({ ...fields, status: value as ThreadFields["status"] })}>
                  {NARRATIVE_THREAD_STATUSES.map((status) => <option key={status} value={status}>{t(`network.threadStatuses.${status}`)}</option>)}
                </SelectField>
                <div className="flex min-w-0 flex-col gap-1 sm:col-span-2">
                  <Label htmlFor={`${id}-thread-description`} className="text-xs font-medium">{t("network.editor.thread.description")}</Label>
                  <Textarea id={`${id}-thread-description`} value={fields.description} rows={2} onChange={(event) => setFields({ ...fields, description: event.target.value })} />
                </div>
              </div>
            </fieldset>
            {points.length === 0 && <p className="text-sm text-muted-foreground">{t("network.editor.noPoints")}</p>}
            {points.map((point, index) => {
              const prefix = `${id}-${index}`;
              const draft = places[point.id] ?? placeDraftOf(point.target);
              const external = isExternalRef(data, point.target);
              const row = rowOf(draft.chapterText);
              const abandoned = point.designStatus === "abandoned";
              const showEvidence = Boolean(point.evidence) || evidenceOpen.has(point.id);
              return (
                <fieldset key={point.id} data-network-edit-point={point.id} className="min-w-0 rounded-lg border p-3">
                  <legend className="px-1 text-sm font-medium">{t("network.editor.point", { role: roleText(point.role), place: placeLabel(t, data, point.target) })}</legend>
                  <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                    <SelectField id={`${prefix}-role`} label={t("network.editor.role")} value={point.role} onChange={(value) => update(point.id, { role: value as ThreadPointRole })}>
                      {THREAD_POINT_ROLES.map((role) => <option key={role} value={role}>{roleText(role)}</option>)}
                    </SelectField>
                    {external ? (
                      <p className="self-end text-sm text-muted-foreground">{t("network.editor.external", { ref: point.target })}</p>
                    ) : (
                      <PlaceFields
                        prefix={prefix}
                        draft={draft}
                        row={row}
                        unplaced={!draft.chapterText ? point.target : undefined}
                        onChange={(next) => move(point, next)}
                      />
                    )}
                    <div className="flex min-w-0 flex-col gap-1 sm:col-span-2">
                      <Label htmlFor={`${prefix}-instruction`} className="text-xs font-medium">{t("network.editor.instruction")}</Label>
                      <Textarea id={`${prefix}-instruction`} value={point.instruction} rows={2} onChange={(event) => update(point.id, { instruction: event.target.value })} />
                    </div>
                    <SelectField id={`${prefix}-design`} label={t("network.editor.design")} value={point.designStatus} onChange={(value) => update(point.id, { designStatus: value as NarrativeThreadPoint["designStatus"] })}>
                      {NARRATIVE_DESIGN_STATUSES.map((status) => <option key={status} value={status}>{t(`network.designStatus.${status}`)}</option>)}
                    </SelectField>
                    <SelectField id={`${prefix}-prose`} label={t("network.editor.prose")} value={point.proseStatus} onChange={(value) => update(point.id, { proseStatus: value as NarrativeThreadPoint["proseStatus"] })}>
                      {NARRATIVE_PROSE_STATUSES.map((status) => <option key={status} value={status}>{t(`network.proseStatus.${status}`)}</option>)}
                    </SelectField>
                    {point.proseStatus === "verified" && !point.evidence?.quote.trim() && <p className="text-xs font-medium text-amber-800 dark:text-amber-300 sm:col-span-2">{t("network.editor.verifiedWithout")}</p>}
                    {showEvidence ? (
                      <div className="flex min-w-0 flex-col gap-1 sm:col-span-2">
                        <Label htmlFor={`${prefix}-quote`} className="text-xs font-medium">{t("network.editor.quote")}</Label>
                        <Textarea id={`${prefix}-quote`} aria-describedby={`${prefix}-quote-hint`} value={point.evidence?.quote ?? ""} rows={2} onChange={(event) => setQuote(point, event.target.value)} />
                        <p id={`${prefix}-quote-hint`} className="text-xs text-muted-foreground">{t("network.editor.quoteHint")}</p>
                        <Button type="button" size="sm" variant="ghost" className="self-start" onClick={() => { update(point.id, { evidence: undefined }); setEvidenceOpen((current) => { const next = new Set(current); next.delete(point.id); return next; }); }}>{t("network.editor.removeEvidence")}</Button>
                      </div>
                    ) : (
                      <Button type="button" size="sm" variant="outline" className="self-start" onClick={() => setEvidenceOpen((current) => new Set(current).add(point.id))}><Quote className="h-4 w-4" aria-hidden="true" />{t("network.editor.addEvidence")}</Button>
                    )}
                    <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
                      {abandoned ? (
                        <>
                          <p className="text-xs text-muted-foreground">{t("network.editor.abandoned")}</p>
                          <Button type="button" size="sm" variant="outline" onClick={() => update(point.id, { designStatus: "approved" })}><RotateCcw className="h-4 w-4" aria-hidden="true" />{t("network.editor.restore")}</Button>
                        </>
                      ) : (
                        <Button type="button" size="sm" variant="ghost" onClick={() => update(point.id, { designStatus: "abandoned" })}><Ban className="h-4 w-4" aria-hidden="true" />{t("network.editor.abandon")}</Button>
                      )}
                    </div>
                  </div>
                </fieldset>
              );
            })}

            {shared.length > 0 && (
              <section className="min-w-0 space-y-1">
                <h4 className="text-sm font-medium">{t("network.editor.sharedTitle")}</h4>
                <ul aria-label={t("network.editor.sharedTitle")} className="list-disc space-y-0.5 pl-5 text-sm">
                  {shared.map(({ owner, point }) => <li key={point.id}>{t("network.editor.shared", { role: roleText(point.role), place: placeLabel(t, data, point.target), thread: owner.title })}</li>)}
                </ul>
              </section>
            )}

            <fieldset className="min-w-0 rounded-lg border border-dashed p-3">
              <legend className="px-1 text-sm font-medium">{t("network.editor.addTitle")}</legend>
              <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                <SelectField id={`${id}-add-role`} label={t("network.editor.role")} value={adding.role} onChange={(value) => setAdding({ ...adding, role: value as ThreadPointRole })}>
                  {THREAD_POINT_ROLES.map((role) => <option key={role} value={role}>{roleText(role)}</option>)}
                </SelectField>
                <PlaceFields prefix={`${id}-add`} draft={{ chapterText: adding.chapterText, scene: adding.scene }} row={addRow} onChange={(next) => setAdding({ ...adding, chapterText: next.chapterText, scene: next.scene })} />
                <div className="flex min-w-0 flex-col gap-1 sm:col-span-2">
                  <Label htmlFor={`${id}-add-instruction`} className="text-xs font-medium">{t("network.editor.instruction")}</Label>
                  <Textarea id={`${id}-add-instruction`} value={adding.instruction} rows={2} onChange={(event) => setAdding({ ...adding, instruction: event.target.value })} />
                </div>
                <Button type="button" size="sm" variant="outline" className="self-start" disabled={!addRow} onClick={addPoint}><Plus className="h-4 w-4" aria-hidden="true" />{t("network.editor.addSubmit")}</Button>
              </div>
            </fieldset>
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
        {phase.kind === "refused" && (
          <Alert variant="destructive">
            <AlertDescription>
              <p className="font-medium">{t("network.editor.invalid")}</p>
              <ul className="mt-1 list-disc pl-5 text-sm" lang="en">{phase.problems.slice(0, 8).map((problem) => <li key={problem} className="break-words">{problem}</li>)}</ul>
            </AlertDescription>
          </Alert>
        )}
        {phase.kind === "failed" && <Alert variant="destructive"><AlertDescription>{t("network.writeFailed", { error: phase.message })}</AlertDescription></Alert>}
        <DialogFooter className="gap-2">
          <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>{t("network.editor.cancel")}</Button>
          <Button type="button" disabled={!thread || blocked || untitled || saving} onClick={() => void save()}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {saving ? t("network.editor.saving") : t("network.editor.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The chapter (by its number) and the scene of a point. */
function PlaceFields({ prefix, draft, row, unplaced, onChange }: { prefix: string; draft: PlaceDraft; row: NetworkChapterRow | undefined; unplaced?: string; onChange: (draft: PlaceDraft) => void }) {
  const { t } = useTranslation();
  const typed = draft.chapterText.trim();
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-1">
        <Label htmlFor={`${prefix}-chapter`} className="text-xs font-medium">{t("network.editor.chapter")}</Label>
        <Input id={`${prefix}-chapter`} inputMode="numeric" autoComplete="off" value={draft.chapterText} aria-describedby={`${prefix}-chapter-says`} aria-invalid={typed && !row ? true : undefined} className="h-11 sm:h-9" onChange={(event) => onChange({ chapterText: event.target.value, scene: "" })} />
        <p id={`${prefix}-chapter-says`} className={typed && !row ? "text-xs font-medium text-destructive" : "text-xs text-muted-foreground"}>
          {row ? t("network.editor.chapterTitle", { number: row.number, title: row.title || row.number }) : typed ? t("network.editor.unknownChapter", { number: typed }) : unplaced ? t("network.place.unplaced", { ref: unplaced }) : ""}
        </p>
      </div>
      <SelectField id={`${prefix}-scene`} label={t("network.editor.scene")} value={draft.scene} onChange={(value) => onChange({ chapterText: draft.chapterText, scene: value })}>
        <option value="">{t("network.editor.wholeChapter")}</option>
        {(row?.scenes ?? []).map((scene) => <option key={scene.ref} value={scene.ref}>{scene.title ? `${scene.number} · ${scene.title}` : String(scene.number)}</option>)}
      </SelectField>
    </div>
  );
}
