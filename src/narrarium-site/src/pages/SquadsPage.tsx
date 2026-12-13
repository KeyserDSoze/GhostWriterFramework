import "@/i18n/squads";
import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Copy, Loader2, Plus, RefreshCcw, Save, Star, Trash2, Undo2, UsersRound } from "lucide-react";
import { SQUAD_FAMILIES, defaultSquadId, duplicateSquad, isBookConflictError, newSquadId, squadErrors, validateSquad, type Squad, type SquadFamily } from "narrarium-engine";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/use-toast";
import { BookPageHeader } from "@/components/book/BookPageHeader";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { MasterDetailWorkspace } from "@/components/book/MasterDetailWorkspace";
import { FIELD, Field } from "@/components/squads/fields";
import { SquadEditor } from "@/components/squads/SquadEditor";
import { squadFingerprint } from "@/components/squads/squadDraft";
import { useBookStructure } from "@/hooks/useBookStructure";
import { resolveUnsavedChanges } from "@/hooks/resolveUnsavedChanges";
import { useSquadRoster } from "@/squads/roster";
import { useSquads } from "@/squads/useSquads";
import { useRegisterPageSave } from "@/store/saveStore";
import { cn } from "@/lib/utils";

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * «Squads» (Team): the lineups of the team for each kind of work. Several squads per family — the built-in ones (Complete, Light, Minimal) are read and duplicated, the author's own are created, edited,
 * duplicated and deleted — kept in the book (`editorial/squads/`), with one default per family that the autopilot fields. The editor shows the round in words, live, and every problem next to its field;
 * no profile is edited here: each member links to its own page.
 */
export function SquadsPage() {
  const { bookId = "" } = useParams<{ bookId: string }>();
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const [search] = useSearchParams();
  const { book, structure, error, reload, loading } = useBookStructure(bookId);
  const { roster, error: rosterError, reload: reloadRoster } = useSquadRoster(bookId);
  const store = useSquads(bookId);
  const squads = store.loaded?.squads ?? [];
  const defaults = store.loaded?.defaults;
  const [selectedId, setSelectedId] = useState("");
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<Squad | null>(null);
  const [saved, setSaved] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [newFamily, setNewFamily] = useState<SquadFamily>("writing");
  const [newFrom, setNewFrom] = useState("");
  const [status, setStatus] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const asked = search.get("squad") ?? "";
  const handled = useRef("");

  const selected = squads.find((squad) => squad.id === selectedId) ?? null;
  const readOnly = Boolean(selected?.builtin) && !creating;
  const dirty = Boolean(draft && !readOnly && squadFingerprint(draft) !== saved);
  const problems = useMemo(() => (draft && roster && !readOnly ? validateSquad(draft, { ...roster, language: i18n.resolvedLanguage || i18n.language || roster.language }) : []), [draft, roster, readOnly, i18n.resolvedLanguage, i18n.language]);
  const errors = squadErrors(problems);
  const warnings = problems.filter((problem) => problem.severity === "warning");

  function show(squad: Squad) {
    setDraft(structuredClone(squad));
    setSaved(squadFingerprint(squad));
  }
  function open(squad: Squad) {
    setCreating(false);
    setSelectedId(squad.id);
    show(squad);
    setFailure(null);
  }

  // The squad the address asks for (`?squad=`, from the Team page), else the default of the first family.
  useEffect(() => {
    if (!store.loaded || creating) return;
    if (asked && handled.current !== asked) {
      const wanted = squads.find((squad) => squad.id === asked);
      handled.current = asked;
      if (wanted) { open(wanted); return; }
    }
    if (!selectedId && !draft) {
      const first = squads.find((squad) => squad.id === defaults?.[SQUAD_FAMILIES[0]]) ?? squads[0];
      if (first) open(first);
    }
  }, [store.loaded, asked]); // eslint-disable-line react-hooks/exhaustive-deps

  // A squad deleted somewhere else while it was open is no more.
  useEffect(() => {
    if (!store.loaded || creating || !selectedId || selected) return;
    setDraft(null);
    setSelectedId("");
  }, [store.loaded, selectedId, selected, creating]);
  // A saved squad changed on another device is shown as it is, when nothing is being edited.
  useEffect(() => {
    if (!selected || dirty || creating) return;
    if (squadFingerprint(selected) !== saved) show(selected);
  }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps

  function announce(message: string) {
    setStatus(message);
    toast({ title: message });
  }

  async function guarded(action: () => Promise<void>): Promise<boolean> {
    try {
      await action();
      setFailure(null);
      return true;
    } catch (cause) {
      setFailure(isBookConflictError(cause) ? t("squads.page.conflict") : t("squads.page.saveFailed", { reason: messageOf(cause) }));
      return false;
    }
  }

  async function save(): Promise<boolean> {
    if (!draft || readOnly || errors.length) return false;
    const next: Squad = { ...draft, name: draft.name.trim(), description: draft.description.trim() };
    const wasNew = creating;
    const done = await guarded(() => store.save(next));
    if (!done) return false;
    setCreating(false);
    setSelectedId(next.id);
    setDraft(next);
    setSaved(squadFingerprint(next));
    announce(t(wasNew ? "squads.page.messages.created" : "squads.page.messages.saved"));
    return true;
  }
  useRegisterPageSave({ dirty: dirty || creating, enabled: Boolean(draft && !readOnly && errors.length === 0), onSave: save });

  function discard() {
    if (creating) {
      setCreating(false);
      setDraft(null);
      setSelectedId("");
    } else if (selected) show(selected);
  }
  async function allowed(): Promise<boolean> {
    return resolveUnsavedChanges({ dirty: dirty || creating, save, saveMessage: t("common.unsavedSaveConfirm"), discardMessage: t("common.unsavedDiscardConfirm"), onDiscard: discard });
  }
  async function choose(squad: Squad) {
    if (squad.id === selectedId && !creating) return;
    if (!(await allowed())) return;
    open(squad);
  }

  async function startNew() {
    if (!(await allowed())) return;
    const source = squads.find((squad) => squad.id === newFrom) ?? squads.find((squad) => squad.id === (defaults?.[newFamily] ?? defaultSquadId(newFamily)));
    if (!source) return;
    const next = duplicateSquad(source, { id: newSquadId(), name: t("squads.page.newName") });
    next.family = newFamily;
    next.description = "";
    setNewOpen(false);
    setCreating(true);
    setSelectedId("");
    setDraft(next);
    setSaved("");
  }

  async function duplicate() {
    const source = draft ?? selected;
    if (!source || !(await allowed())) return;
    const copy = duplicateSquad(selected ?? source, { id: newSquadId(), name: t("squads.page.copyName", { name: (selected ?? source).name }) });
    if (!(await guarded(() => store.save(copy)))) return;
    open(copy);
    announce(t("squads.page.messages.duplicated"));
  }

  async function remove() {
    if (!selected || selected.builtin) return;
    setConfirmDelete(false);
    const wasDefault = defaults?.[selected.family] === selected.id;
    if (!(await guarded(async () => {
      await store.remove(selected.id);
      if (wasDefault) await store.setDefault(selected.family, defaultSquadId(selected.family));
    }))) return;
    setDraft(null);
    setSelectedId("");
    announce(t("squads.page.messages.deleted"));
  }

  async function makeDefault(squad: Squad) {
    if (!(await guarded(() => store.setDefault(squad.family, squad.id)))) return;
    announce(t("squads.page.messages.defaultSet"));
  }

  function chooseFamily(family: SquadFamily) {
    setNewFamily(family);
    setNewFrom(defaults?.[family] ?? defaultSquadId(family));
  }

  const item = (squad: Squad) => {
    const current = squad.id === selectedId && !creating;
    const isDefault = defaults?.[squad.family] === squad.id;
    return (
      <li key={squad.id}>
        <button
          type="button"
          data-squad-item={squad.id}
          aria-current={current ? "true" : undefined}
          className={cn("flex min-h-11 w-full min-w-0 flex-col items-start gap-0.5 rounded-lg border px-3 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", current ? "border-primary bg-primary/5" : "border-layer hover:bg-muted/40")}
          onClick={() => void choose(squad)}
        >
          <span className="break-words font-medium">{squad.name || t("squads.page.newName")}</span>
          <span className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
            {isDefault && <span data-squad-default-badge="" className="rounded-full border border-layer px-2 py-0.5 font-medium text-foreground">{t("squads.page.defaultBadge")}</span>}
            {squad.builtin && <span className="rounded-full border border-layer px-2 py-0.5">{t("squads.page.builtinBadge")}</span>}
          </span>
        </button>
      </li>
    );
  };

  if (error && !structure) return <BookStructureErrorAlert error={error} reload={reload} />;
  if (!book && !loading) return <Alert variant="destructive"><AlertDescription>{t("bookPage.notFound")}</AlertDescription></Alert>;

  const ready = Boolean(roster && store.loaded);
  const loadError = store.error ?? rosterError;
  const isDefaultNow = Boolean(selected && defaults?.[selected.family] === selected.id);

  return (
    <div className="min-w-0 space-y-6" data-copilot-page="squads" data-copilot-view={JSON.stringify({ ...(selectedId && !creating ? { squad: selectedId } : {}), ...(draft ? { family: draft.family } : {}) })}>
      <BookPageHeader
        icon={<UsersRound className="h-5 w-5" aria-hidden="true" />}
        eyebrow={t("squads.page.eyebrow")}
        title={t("squads.page.title")}
        description={t("squads.page.description")}
        actions={<Button className="h-11 sm:h-9" onClick={() => { chooseFamily(draft?.family ?? "writing"); setNewOpen(true); }} disabled={!ready}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("squads.page.new")}</Button>}
      />
      <p role="status" className="sr-only">{status}</p>

      {loadError && (
        <Alert variant="destructive" role="alert">
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <span>{t("squads.page.loadFailed", { reason: loadError })}</span>
            <Button size="sm" variant="outline" className="h-11 sm:h-9" onClick={() => { void store.reload(); reloadRoster(); }}><RefreshCcw className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("squads.page.retry")}</Button>
          </AlertDescription>
        </Alert>
      )}
      {store.loaded && store.loaded.problems.length > 0 && (
        <Alert role="status" data-squad-file-problems="">
          <AlertDescription>
            <p className="font-medium">{t("squads.page.fileProblems")}</p>
            <ul className="list-disc space-y-0.5 pl-5 text-sm">{store.loaded.problems.map((problem) => <li key={`${problem.path}-${problem.code}`} className="break-words">{problem.message}</li>)}</ul>
          </AlertDescription>
        </Alert>
      )}
      {failure && <Alert variant="destructive" role="alert"><AlertDescription>{failure}</AlertDescription></Alert>}

      {!ready ? (
        loadError ? null : <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{t("squads.page.loading")}</div>
      ) : (
        <MasterDetailWorkspace
          asideLabel={t("squads.page.list")}
          aside={(
            <div className="space-y-4">
              {SQUAD_FAMILIES.map((family) => {
                const ofFamily = squads.filter((squad) => squad.family === family);
                const own = ofFamily.filter((squad) => !squad.builtin);
                return (
                  <section key={family} aria-labelledby={`squads-${family}`} data-squad-family={family} className="space-y-2">
                    <h2 id={`squads-${family}`} className="text-sm font-semibold">{t(`squads.family.${family}`)}</h2>
                    <ul className="space-y-2">
                      {ofFamily.filter((squad) => squad.builtin).map(item)}
                      {creating && draft?.family === family && <li><span data-squad-item="new" aria-current="true" className="block rounded-lg border border-primary bg-primary/5 px-3 py-2 text-sm font-medium">{draft.name.trim() || t("squads.page.newName")}</span></li>}
                      {own.map(item)}
                    </ul>
                  </section>
                );
              })}
              {squads.every((squad) => squad.builtin) && !creating && <p className="text-sm text-muted-foreground">{t("squads.page.ownEmpty")}</p>}
            </div>
          )}
        >
          {draft && roster ? (
            <div className="min-w-0 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="flex min-w-0 flex-wrap items-center gap-2 break-words text-lg font-semibold">
                  {draft.name.trim() || t("squads.page.newName")}
                  {readOnly && <span data-squad-builtin-badge="" className="rounded-full border border-layer px-2 py-0.5 text-xs font-medium text-muted-foreground">{t("squads.page.builtinBadge")}</span>}
                  {isDefaultNow && <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs font-medium">{t("squads.page.isDefault", { family: t(`squads.family.${draft.family}`) })}</span>}
                </h2>
                <div className="flex flex-wrap gap-2">
                  {!creating && selected && !isDefaultNow && <Button type="button" variant="outline" size="sm" className="h-11 sm:h-9" disabled={dirty} onClick={() => void makeDefault(selected)}><Star className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("squads.page.setDefault", { family: t(`squads.family.${selected.family}`) })}</Button>}
                  {!creating && <Button type="button" variant="outline" size="sm" className="h-11 sm:h-9" onClick={() => void duplicate()}><Copy className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("squads.page.duplicate")}</Button>}
                  {!creating && !readOnly && selected && <Button type="button" variant="outline" size="sm" className="h-11 sm:h-9" onClick={() => setConfirmDelete(true)}><Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("squads.page.delete")}</Button>}
                </div>
              </div>
              {readOnly && <p className="text-sm text-muted-foreground" data-squad-readonly="">{t("squads.page.readOnly")}</p>}

              <SquadEditor bookId={bookId} squad={draft} roster={roster} squads={creating ? [...squads, draft] : squads} problems={problems} readOnly={readOnly} familyLocked={!creating} onChange={setDraft} />

              {!readOnly && errors.length > 0 && (
                <div role="alert" data-squad-problems="" className="space-y-1 text-sm font-medium text-destructive">
                  <p>{t("squads.page.problemsTitle")}</p>
                  <ul className="list-disc space-y-0.5 pl-5">{errors.map((problem, index) => <li key={`${problem.path}-${index}`}>{problem.code === "engine" ? problem.message : t(`squads.editor.problems.${problem.code}`, { defaultValue: problem.message })}</li>)}</ul>
                </div>
              )}
              {!readOnly && warnings.length > 0 && <p className="text-sm text-amber-900 dark:text-amber-200" data-squad-warnings="">{t("squads.page.warningsTitle")}: {warnings.length}</p>}

              {!readOnly && (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" className="h-11 sm:h-9" disabled={errors.length > 0 || (!creating && !dirty)} onClick={() => void save()}><Save className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("squads.page.save")}</Button>
                  <Button type="button" variant="ghost" className="h-11 sm:h-9" disabled={!creating && !dirty} onClick={discard}><Undo2 className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("squads.page.discard")}</Button>
                  {(dirty || creating) && <span className="inline-flex min-h-9 items-center text-sm text-muted-foreground" data-squad-unsaved="">{t("squads.page.unsaved")}</span>}
                </div>
              )}
            </div>
          ) : <div className="rounded-2xl border border-dashed border-layer p-6 text-sm text-muted-foreground">{t("squads.page.select")}</div>}
        </MasterDetailWorkspace>
      )}

      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("squads.page.new")}</DialogTitle>
            <DialogDescription>{t("squads.page.newDescription")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Field label={t("squads.editor.family")}>
              {(props) => (
                <select {...props} className={FIELD} value={newFamily} onChange={(event) => chooseFamily(event.target.value as SquadFamily)}>
                  {SQUAD_FAMILIES.map((family) => <option key={family} value={family}>{t(`squads.family.${family}`)}</option>)}
                </select>
              )}
            </Field>
            <Field label={t("squads.page.fromBuiltin")}>
              {(props) => (
                <select {...props} className={FIELD} value={newFrom || (defaults?.[newFamily] ?? defaultSquadId(newFamily))} onChange={(event) => setNewFrom(event.target.value)}>
                  {squads.filter((squad) => squad.family === newFamily).map((squad) => <option key={squad.id} value={squad.id}>{squad.name}</option>)}
                </select>
              )}
            </Field>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="ghost" className="h-11 sm:h-9" onClick={() => setNewOpen(false)}>{t("squads.page.deleteDialog.cancel")}</Button>
            <Button type="button" className="h-11 sm:h-9" data-squad-new-confirm="" onClick={() => void startNew()}>{t("squads.page.new")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("squads.page.deleteDialog.title", { name: selected?.name ?? "" })}</DialogTitle>
            <DialogDescription>{t("squads.page.deleteDialog.description")}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button type="button" variant="ghost" className="h-11 sm:h-9" onClick={() => setConfirmDelete(false)}>{t("squads.page.deleteDialog.cancel")}</Button>
            <Button type="button" variant="destructive" className="h-11 sm:h-9" data-squad-confirm-delete="" onClick={() => void remove()}>{t("squads.page.deleteDialog.confirm")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default SquadsPage;
