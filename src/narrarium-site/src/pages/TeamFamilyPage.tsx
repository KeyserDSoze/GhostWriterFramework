import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowRightLeft, BookCopy, Copy, Download, Loader2, Plus, RotateCcw, Save, ShieldHalf, Sparkles, Trash2, Upload, UserRoundCog } from "lucide-react";
import {
  TEAM_CANON_RESPECT, TEAM_OUTPUT_FORMATS, TEAM_ROOM_PRESETS, TEAM_WORKFLOWS, emptyTeamProfile, mergeTeamProfiles, teamCapabilityOf, teamFamilyProfiles, teamProfileId,
  type TeamFamily, type TeamProfile, type TeamWorkflow,
} from "narrarium-engine";
import "@/i18n/team";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { useToast } from "@/components/ui/use-toast";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { ProfileWarnings, confirmProfileSave } from "@/components/book/ProfileWarnings";
import { useSettingsStore } from "@/store/settingsStore";
import { useBooksStore } from "@/store/booksStore";
import { useRegisterPageSave } from "@/store/saveStore";
import { saveSettingsNow } from "@/drive/useSettings";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { useBookStructure } from "@/hooks/useBookStructure";
import { BookPageHeader } from "@/components/book/BookPageHeader";
import { MasterDetailWorkspace } from "@/components/book/MasterDetailWorkspace";
import { ProfileListButton } from "@/components/book/ProfileListButton";
import { resolveUnsavedChanges } from "@/hooks/resolveUnsavedChanges";
import { resolveWorkingCopyToken } from "@/types/settings";
import {
  deleteBookTeamProfile, exportedTeamProfile, importedTeamProfile, isLegacyTeamProfile, loadTeamLayers, migrateTeam, saveBookTeamProfile, withAccountTeamProfile, withoutAccountTeamProfile,
  type TeamLayers,
} from "@/team/teamFiles";
import { migrateTeamSettings } from "@/team/teamSettings";

/**
 * The Provocateurs or the Guardians of a book: one page for each family of the editorial team (`/provocateurs`, `/guardians`), the built-in profiles and the
 * author's own, each turned on or off, changed, given the workflows it takes part in, duplicated, exported and imported, with the router's task it is asked
 * through. A change goes where the author chooses: into this book (`provocateurs/<slug>.md`, `guardians/<slug>.md`) or into the account, for every book;
 * what the page shows in a book is what its runs, its autopilot and its consultations use (B36). The old profiles (`wildcards/`, `settings.wildcards`) are
 * read until the author moves them, from the banner (D10). The engine reads and writes the files; the page only shows them.
 */

type Scope = "book" | "account";
type Filter = "all" | "on" | "mine";

const EMPTY_LAYERS: TeamLayers = { team: [], book: [], account: [], leftovers: [], pendingBook: 0, pendingAccount: 0 };
const FAMILY_ICONS = { provocateur: Sparkles, guardian: ShieldHalf } as const;

function download(text: string, name: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
}

export function ProvocateursPage() {
  return <TeamFamilyPage family="provocateur" />;
}

export function GuardiansPage() {
  return <TeamFamilyPage family="guardian" />;
}

export function TeamFamilyPage({ family }: { family: TeamFamily }) {
  const { bookId } = useParams<{ bookId: string }>();
  const { t } = useTranslation();
  const { toast } = useToast();
  const { settings, patchSettings } = useSettingsStore();
  const { branch } = useWorkingBranch(bookId);
  const { book, structure, error, reload } = useBookStructure(bookId);
  const token = book ? resolveWorkingCopyToken(book, settings) : "";
  const language = structure?.language ?? settings.ui.language;
  const [scope, setScope] = useState<Scope>("book");
  const [filter, setFilter] = useState<Filter>("all");
  const [layers, setLayers] = useState<TeamLayers>(EMPTY_LAYERS);
  const [selectedId, setSelectedId] = useState("");
  const [draft, setDraft] = useState<TeamProfile | null>(null);
  const [savedDraft, setSavedDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const importInput = useRef<HTMLInputElement | null>(null);
  const Icon = FAMILY_ICONS[family];

  // The team of the scope, this family only: the book's (built-in, account, book) or the account's (built-in, account).
  const scoped = (next: TeamLayers) => teamFamilyProfiles(scope === "book" ? next.team : mergeTeamProfiles(language, { account: next.account }), family);
  const shown = useMemo(() => scoped(layers), [layers, language, scope, family]); // eslint-disable-line react-hooks/exhaustive-deps
  const visible = useMemo(() => shown.filter((profile) => filter === "all" || (filter === "on" ? profile.enabled : !profile.builtin)), [filter, shown]);
  const settingsMove = useMemo(() => migrateTeamSettings(settings), [settings]);
  const dirty = Boolean(draft && JSON.stringify(draft) !== savedDraft);
  const editing = useRef(false);
  editing.current = dirty;

  async function load(keep = selectedId) {
    if (!book || !structure) return;
    setLoading(true);
    try {
      const next = await loadTeamLayers({ settings: useSettingsStore.getState().settings, language, book, branch });
      setLayers(next);
      const list = scoped(next);
      const selected = list.find((profile) => profile.id === keep) ?? list[0];
      setSelectedId(selected?.id ?? "");
      setDraft(selected ? { ...selected } : null);
      setSavedDraft(selected ? JSON.stringify(selected) : "");
    } catch (err) {
      toast({ title: t("common.loadFailed"), description: err instanceof Error ? err.message : String(err), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }

  // The book changed elsewhere (the Copilot applied a batch, a sync brought files) or the account's profiles did: read again, unless one is being edited.
  const generation = useBooksStore((state) => (bookId ? state.structureGenerations[bookId] ?? 0 : 0));
  const accountKey = JSON.stringify([settings.team ?? null, settings.wildcards ?? null]);
  useEffect(() => { if (!editing.current) void load(); }, [book?.id, structure, branch, generation, accountKey, scope, family]); // eslint-disable-line react-hooks/exhaustive-deps

  async function allowChange(): Promise<boolean> {
    return resolveUnsavedChanges({ dirty, save: () => (draft ? persist(draft) : true), saveMessage: t("common.unsavedSaveConfirm"), discardMessage: t("common.unsavedDiscardConfirm") });
  }

  async function select(profile: TeamProfile, persisted = true): Promise<boolean> {
    if (profile.id === selectedId && persisted) return true;
    if (!await allowChange()) return false;
    setSelectedId(profile.id);
    setDraft({ ...profile });
    setSavedDraft(persisted ? JSON.stringify(profile) : "");
    return true;
  }

  async function changeScope(next: Scope) {
    if (next === scope || !await allowChange()) return;
    setScope(next);
  }

  /** Write a profile where `target` says: the book's file, or the account. `confirmed`: the author was already asked about the problems of its file. */
  async function persist(profile: TeamProfile, target: Scope = scope, confirmed = false): Promise<boolean> {
    if (!book || isLegacyTeamProfile(profile, useSettingsStore.getState().settings)) return false;
    if (!confirmed && !confirmProfileSave(t, profile.warnings)) return false;
    setBusy(true);
    try {
      const saved: TeamProfile = { ...profile, warnings: [] };
      if (target === "book") {
        if (!token) return false;
        await saveBookTeamProfile({ token, book, branch, profile: saved });
        await reload();
      } else {
        patchSettings({ team: withAccountTeamProfile(useSettingsStore.getState().settings, saved) });
        if (!await saveSettingsNow()) throw new Error(t("team.saveFailed"));
      }
      if (target === scope && saved.id === selectedId) {
        setDraft(saved);
        setSavedDraft(JSON.stringify(saved));
      }
      editing.current = false;
      await load(saved.id);
      toast({ title: t(target === scope ? "team.saved" : "team.copied") });
      return true;
    } catch (err) {
      toast({ title: t("team.saveFailed"), description: err instanceof Error ? err.message : String(err), variant: "destructive" });
      return false;
    } finally {
      setBusy(false);
    }
  }

  useRegisterPageSave({ dirty, enabled: Boolean(draft && book), onSave: () => (draft ? persist(draft) : true) });

  /** Remove what the scope has of a profile: a built-in one goes back to what is below it, one of the author's own is gone. */
  async function unset(profile: TeamProfile) {
    if (!book) return;
    setBusy(true);
    try {
      if (scope === "book") {
        if (token) await deleteBookTeamProfile({ token, book, branch, profile });
        await reload();
      } else {
        patchSettings({ team: withoutAccountTeamProfile(useSettingsStore.getState().settings, profile) });
        await saveSettingsNow();
      }
      editing.current = false;
      await load(profile.builtin ? profile.id : "");
    } finally {
      setBusy(false);
    }
  }

  async function toggle(profile: TeamProfile) {
    if (dirty || !confirmProfileSave(t, profile.warnings)) return;
    await persist({ ...profile, enabled: !profile.enabled }, scope, true);
  }

  function duplicate(profile: TeamProfile) {
    const key = crypto.randomUUID();
    const next: TeamProfile = { ...profile, id: teamProfileId(family, key, true), slug: `${profile.slug}-copy-${Date.now().toString(36)}`, name: t("team.copyName", { name: profile.name }), builtin: false, source: undefined, path: undefined, fields: undefined, legacyId: undefined, warnings: [] };
    void select(next, false);
  }

  function create() {
    const next = emptyTeamProfile(family, language, 1000 + shown.length);
    void select({ ...next, slug: "" }, false);
  }

  async function importFiles(event: ChangeEvent<HTMLInputElement>) {
    const chosen = [...(event.target.files ?? [])];
    event.target.value = "";
    if (!chosen.length || !await allowChange()) return;
    const own = scope === "book" ? layers.book : layers.account;
    let imported = 0;
    for (const file of chosen) {
      try {
        const profile = importedTeamProfile(family, file.name, await file.text());
        const existing = own.find((entry) => entry.id === profile.id);
        if (existing && !window.confirm(t("team.importReplace", { name: existing.name }))) continue;
        if (await persist(profile, scope, true)) imported += 1;
      } catch (err) {
        toast({ title: t("team.importFailed", { name: file.name, reason: err instanceof Error ? err.message : String(err) }), variant: "destructive" });
      }
    }
    if (imported) toast({ title: t("team.imported", { count: imported }) });
  }

  /** Move the old profiles (the book's files, the account's entries) and copy the old container's settings to both families: explicit, idempotent. */
  async function moveOld() {
    if (!book || migrating || !await allowChange()) return;
    setMigrating(true);
    try {
      const current = useSettingsStore.getState().settings;
      const result = await migrateTeam({ settings: current, book: layers.pendingBook ? book : null, branch });
      const copied = migrateTeamSettings(current);
      const patch = { ...copied.patch, ...(result.account ? { team: result.account.team, wildcards: result.account.wildcards } : {}) };
      if (Object.keys(patch).length) {
        patchSettings(patch);
        if (!await saveSettingsNow()) throw new Error(t("team.saveFailed"));
      }
      if (result.book?.committed) await reload();
      const notes = [
        copied.changes.length ? t("team.migration.settings", { count: copied.changes.length }) : "",
        result.book?.skipped.length ? t("team.migration.skipped", { list: result.book.skipped.map((entry) => `${entry.path} (${entry.reason})`).join("; ") }) : "",
      ].filter(Boolean).join(" ");
      toast({ title: t("team.migration.done", { count: (result.book?.moved.length ?? 0) + (result.account?.migrated ?? 0) }), ...(notes ? { description: notes } : {}) });
      editing.current = false;
      await load();
    } catch (err) {
      toast({ title: t("team.migration.failed", { reason: err instanceof Error ? err.message : String(err) }), variant: "destructive" });
    } finally {
      setMigrating(false);
    }
  }

  if (error && !structure) return <BookStructureErrorAlert error={error} reload={reload} />;
  if (!book) return <Alert variant="destructive"><AlertDescription>{t("bookPage.notFound")}</AlertDescription></Alert>;
  const own = (profile: TeamProfile) => (scope === "book" ? profile.source === "book" : profile.source === "account");
  const pending = layers.pendingBook + layers.pendingAccount + settingsMove.changes.length;
  const rooms = TEAM_ROOM_PRESETS.filter((preset) => preset.ids.some((id) => id.startsWith(`${family}:`)));
  return (
    // What the Copilot sees of the page besides its files: the family, where changes go, the filter and the profile that is open.
    <div className="space-y-6" data-copilot-page={family === "guardian" ? "guardians" : "provocateurs"} data-team-family={family} data-copilot-view={JSON.stringify({ family, scope, filter, ...(selectedId ? { selected: selectedId } : {}) })}>
      <BookPageHeader
        icon={<Icon className="h-5 w-5" />}
        eyebrow={t("team.badge")}
        title={t(`team.families.${family}`)}
        description={t(`team.${family}.description`)}
      />

      {pending > 0 || layers.leftovers.length ? (
        <Alert data-team-migration="">
          <ArrowRightLeft className="h-4 w-4" aria-hidden />
          {/* A heading of the page's outline (under its title), not the alert's default h5. */}
          <h2 className="mb-1 font-medium leading-none tracking-tight">{t("team.migration.title")}</h2>
          <AlertDescription className="space-y-2">
            {pending > 0 ? <p>{t("team.migration.description", { book: layers.pendingBook, account: layers.pendingAccount })}</p> : null}
            {layers.leftovers.length ? <p>{t("team.migration.leftovers", { list: layers.leftovers.join(", ") })}</p> : null}
            {pending > 0 ? (
              <Button size="sm" onClick={() => void moveOld()} disabled={migrating || busy}>
                {migrating ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden /> : <ArrowRightLeft className="mr-1.5 h-4 w-4" aria-hidden />}
                {migrating ? t("team.migration.moving") : t("team.migration.move")}
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="space-y-2">
        <div role="group" aria-label={t("team.scope.label")} className="flex flex-wrap gap-2">
          {(["book", "account"] as const).map((value) => (
            <Button key={value} size="sm" variant={scope === value ? "default" : "outline"} aria-pressed={scope === value} onClick={() => void changeScope(value)}>
              {value === "book" ? <BookCopy className="mr-1.5 h-4 w-4" aria-hidden /> : <UserRoundCog className="mr-1.5 h-4 w-4" aria-hidden />}{t(`team.scope.${value}`)}
            </Button>
          ))}
        </div>
        <p className="max-w-3xl text-xs leading-5 text-muted-foreground">{t(scope === "book" ? "team.scope.bookHint" : "team.scope.accountHint")}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label={t("team.filters.label")} className="flex flex-wrap gap-2">
          {(["all", "on", "mine"] as const).map((value) => (
            <Button key={value} size="sm" variant={filter === value ? "secondary" : "ghost"} aria-pressed={filter === value} onClick={() => setFilter(value)}>{t(`team.filters.${value}`)}</Button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={create} disabled={busy}><Plus className="mr-1.5 h-4 w-4" aria-hidden />{t(`team.${family}.new`)}</Button>
          <Button size="sm" variant="outline" onClick={() => importInput.current?.click()} disabled={busy}><Upload className="mr-1.5 h-4 w-4" aria-hidden />{t("team.import")}</Button>
          <input ref={importInput} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" multiple className="sr-only" tabIndex={-1} aria-label={t("team.importLabel")} onChange={(event) => void importFiles(event)} />
        </div>
      </div>

      {rooms.length ? (
        <details className="rounded-2xl border p-4 text-sm">
          <summary className="cursor-pointer font-medium">{t("team.presets.title")}</summary>
          <p className="mt-2 text-xs text-muted-foreground">{t("team.presets.hint")}</p>
          <ul className="mt-2 space-y-1">
            {rooms.map((preset) => (
              <li key={preset.id}><span className="font-medium">{t(`team.presets.${preset.id}`)}</span>: {preset.ids.map((id) => layers.team.find((profile) => profile.id === id)?.name ?? id).join(", ")}</li>
            ))}
          </ul>
        </details>
      ) : null}

      <MasterDetailWorkspace asideLabel={t(`team.families.${family}`)} aside={
        <>
          {loading && !shown.length ? (
            <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />{t("common.loading")}</div>
          ) : visible.length === 0 ? (
            <p className="rounded-2xl border border-dashed p-4 text-sm text-muted-foreground">{t(`team.${family}.empty`)}</p>
          ) : (
            <ul aria-label={t(`team.families.${family}`)} className="space-y-2">
              {visible.map((profile) => (
                <li key={profile.id}>
                  <ProfileListButton
                    name={profile.name || t(`team.${family}.untitled`)}
                    description={profile.mandate}
                    icon={Icon}
                    selected={selectedId === profile.id}
                    onClick={() => void select(profile)}
                    badges={<>
                      {profile.warnings?.length ? <Badge variant="outline" className="border-amber-600 text-amber-900 dark:border-amber-400 dark:text-amber-200">{t("team.hasProblems")}</Badge> : null}
                      <Badge variant="secondary">{t(`team.source.${profile.source ?? "builtin"}`)}</Badge>
                    </>}
                    footer={<div className="flex items-center gap-2"><Switch checked={profile.enabled} disabled={busy || dirty || isLegacyTeamProfile(profile, settings)} onCheckedChange={() => void toggle(profile)} aria-label={t("team.toggle", { name: profile.name, state: profile.enabled ? t("team.enabled") : t("team.disabled") })} /><span className="text-xs text-muted-foreground">{profile.enabled ? t("team.enabled") : t("team.disabled")}</span></div>}
                  />
                </li>
              ))}
            </ul>
          )}
        </>
      }>
        {draft ? (
          <TeamProfileEditor
            profile={draft}
            scope={scope}
            own={own(draft)}
            legacy={isLegacyTeamProfile(draft, settings)}
            busy={busy}
            dirty={dirty}
            onChange={setDraft}
            onSave={() => void persist(draft)}
            onDuplicate={() => duplicate(draft)}
            onExport={() => { const file = exportedTeamProfile(draft); download(file.text, file.name); }}
            onUnset={() => { if (draft.builtin || window.confirm(t("team.deleteConfirm", { name: draft.name }))) void unset(draft); }}
            onCopy={() => void persist(draft, scope === "book" ? "account" : "book", true)}
          />
        ) : <div className="rounded-2xl border border-dashed p-6 text-sm text-muted-foreground">{t(`team.${family}.select`)}</div>}
      </MasterDetailWorkspace>
    </div>
  );
}

function TeamProfileEditor({ profile, scope, own, legacy, busy, dirty, onChange, onSave, onDuplicate, onExport, onUnset, onCopy }: {
  profile: TeamProfile;
  scope: Scope;
  own: boolean;
  legacy: boolean;
  busy: boolean;
  dirty: boolean;
  onChange: (profile: TeamProfile) => void;
  onSave: () => void;
  onDuplicate: () => void;
  onExport: () => void;
  onUnset: () => void;
  onCopy: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const patch = (next: Partial<TeamProfile>) => onChange({ ...profile, ...next });
  const guardian = profile.family === "guardian";
  const below = profile.builtin ? (scope === "book" && profile.source === "book" ? "account" : "builtin") : null;
  const task = teamCapabilityOf(profile);
  const toggleWorkflow = (workflow: TeamWorkflow, on: boolean) => patch({ workflows: on ? TEAM_WORKFLOWS.filter((entry) => entry === workflow || profile.workflows.includes(entry)) : profile.workflows.filter((entry) => entry !== workflow) });
  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0 space-y-4 rounded-2xl border border-layer bg-card p-5 shadow-sm" data-team-editor="">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="text-xl font-semibold">{profile.name || t(`team.${profile.family}.untitled`)}</h2>
          <p className="break-all font-mono text-xs text-muted-foreground">{profile.id}</p>
        </div>
        <div className="flex flex-wrap gap-1">
          <Button size="sm" variant="outline" onClick={onDuplicate}><Copy className="mr-1 h-4 w-4" aria-hidden />{t("team.duplicate")}</Button>
          <Button size="sm" variant="outline" onClick={onExport}><Download className="mr-1 h-4 w-4" aria-hidden />{t("team.export")}</Button>
          {own && profile.source && !legacy ? <Button size="sm" variant="outline" disabled={busy || dirty} onClick={onCopy}><BookCopy className="mr-1 h-4 w-4" aria-hidden />{t(scope === "book" ? "team.copyToAccount" : "team.copyToBook")}</Button> : null}
          {own && profile.builtin && !legacy ? <Button size="sm" variant="outline" disabled={busy} onClick={onUnset} title={t("team.resetHint", { source: t(`team.source.${below ?? "builtin"}`) })}><RotateCcw className="mr-1 h-4 w-4" aria-hidden />{t("team.reset")}</Button> : null}
          {own && !profile.builtin && !legacy ? <Button size="sm" variant="ghost" disabled={busy} onClick={onUnset} aria-label={`${t("team.delete")}: ${profile.name}`}><Trash2 className="h-4 w-4 text-destructive" aria-hidden /></Button> : null}
        </div>
      </div>
      {legacy ? <p className="text-xs text-amber-900 dark:text-amber-200">{t("team.legacyHere")}</p> : scope === "book" && profile.source === "account" ? <p className="text-xs text-muted-foreground">{t("team.readOnlyHere")}</p> : null}
      <ProfileWarnings warnings={profile.warnings} />
      <TextField id={`${id}-name`} label={t("team.fields.name")} value={profile.name} onChange={(value) => patch({ name: value })} />
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField id={`${id}-format`} label={t("team.fields.outputFormat")} value={profile.outputFormat} options={TEAM_OUTPUT_FORMATS[profile.family].map((value) => [value, t(`team.outputFormat.${value}`)])} onChange={(value) => patch({ outputFormat: value as TeamProfile["outputFormat"] })} />
        <SelectField id={`${id}-canon`} label={t("team.fields.canonRespect")} value={profile.canonRespect} options={TEAM_CANON_RESPECT.map((value) => [value, t(`team.canonRespect.${value}`)])} onChange={(value) => patch({ canonRespect: value as TeamProfile["canonRespect"] })} />
      </div>
      <TextField id={`${id}-mandate`} label={t("team.fields.mandate")} hint={t("team.fields.mandateHint")} value={profile.mandate} onChange={(value) => patch({ mandate: value })} multiline />
      <TextField id={`${id}-temperament`} label={t("team.fields.temperament")} value={profile.temperament} onChange={(value) => patch({ temperament: value })} multiline />
      <div className="grid gap-2">
        <Label htmlFor={`${id}-audacity`}>{t("team.fields.audacity", { value: profile.audacity })}</Label>
        <input id={`${id}-audacity`} type="range" min={1} max={10} step={1} value={profile.audacity} aria-describedby={`${id}-audacity-hint`} aria-valuetext={t("team.fields.audacity", { value: profile.audacity })} onChange={(event) => patch({ audacity: Number(event.target.value) })} className="w-full accent-primary" />
        <p id={`${id}-audacity-hint`} className="text-xs text-muted-foreground">{t("team.fields.audacityHint")}</p>
      </div>
      <TextField id={`${id}-domain`} label={t("team.fields.domain")} hint={t("team.fields.domainHint")} value={profile.domain} onChange={(value) => patch({ domain: value })} />
      <SelectField id={`${id}-secrets`} label={t("team.fields.secrets")} hint={t("team.fields.secretsHint")} value={guardian ? profile.secrets : "threshold"} disabled={!guardian} options={(["threshold", "author"] as const).map((value) => [value, t(`team.secrets.${value}`)])} onChange={(value) => patch({ secrets: value as TeamProfile["secrets"] })} />
      <fieldset className="min-w-0 space-y-2" aria-describedby={`${id}-workflows-hint`}>
        <legend className="text-sm font-medium">{t("team.fields.workflows")}</legend>
        <div className="flex flex-wrap gap-2">
          {TEAM_WORKFLOWS.map((workflow) => {
            const checked = profile.workflows.includes(workflow);
            return (
              <label key={workflow} className={`inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring ${checked ? "border-primary bg-primary/10" : "border-field"}`}>
                <input type="checkbox" checked={checked} onChange={(event) => toggleWorkflow(workflow, event.target.checked)} className="accent-primary" />
                {t(`team.workflows.${workflow}`)}
              </label>
            );
          })}
        </div>
        <p id={`${id}-workflows-hint`} className="text-xs text-muted-foreground">{t("team.fields.workflowsHint")}</p>
      </fieldset>
      <div className="space-y-1 rounded-xl border border-field p-3 text-sm" data-team-route="">
        <p className="font-medium">{t("team.route.label")}</p>
        <p className="text-xs text-muted-foreground">{t(profile.capability?.trim() ? "team.route.own" : "team.route.family", { task: t(`routing.task.${task}`, { defaultValue: task }) })}</p>
        <Link to="/app/settings/ai-router" className="text-xs font-medium text-primary underline-offset-4 hover:underline">{t("team.route.open")}</Link>
      </div>
      <div className="flex items-center gap-2">
        <Switch id={`${id}-enabled`} checked={profile.enabled} onCheckedChange={(checked) => patch({ enabled: checked })} />
        <Label htmlFor={`${id}-enabled`}>{t("team.fields.enabled")}</Label>
      </div>
      <TextField id={`${id}-prompt`} label={t("team.fields.prompt")} hint={t("team.fields.promptHint")} value={profile.body} onChange={(value) => patch({ body: value })} multiline />
      <Button onClick={onSave} disabled={busy || legacy || !dirty || !profile.name.trim()}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : <Save className="mr-2 h-4 w-4" aria-hidden />}{t("common.save")}</Button>
    </section>
  );
}

function TextField({ id, label, hint, value, onChange, multiline }: { id: string; label: string; hint?: string; value: string; onChange: (value: string) => void; multiline?: boolean }) {
  const described = hint ? `${id}-hint` : undefined;
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      {multiline
        ? <AutoTextarea id={id} value={value} aria-describedby={described} onChange={(event) => onChange(event.target.value)} className="min-h-20" />
        : <Input id={id} value={value} aria-describedby={described} onChange={(event) => onChange(event.target.value)} />}
      {hint ? <p id={described} className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function SelectField({ id, label, hint, value, options, onChange, disabled }: { id: string; label: string; hint?: string; value: string; options: Array<readonly [string, string]>; onChange: (value: string) => void; disabled?: boolean }) {
  const described = hint ? `${id}-hint` : undefined;
  return (
    // A long option never makes the field wider than the page: the select takes the width it is given.
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>{label}</Label>
      <select id={id} value={value} disabled={disabled} aria-describedby={described} onChange={(event) => onChange(event.target.value)} className="h-10 w-full min-w-0 rounded-md border border-field bg-background px-3 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70">
        {options.map(([option, text]) => <option key={option} value={option}>{text}</option>)}
      </select>
      {hint ? <p id={described} className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
