import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Compass, Loader2, Plus, Sparkles, Star, Trash2 } from "lucide-react";
import { BRAINSTORMER_FILE, DEFAULT_BRAINSTORMER_PROFILE_ID, BookConflictError, brainstormerBoldnessBand, defaultBrainstormer, slugifyAny, type BrainstormerProfile } from "narrarium-engine";
import "@/i18n/brainstormer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/components/ui/use-toast";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { BookPageHeader } from "@/components/book/BookPageHeader";
import { MasterDetailWorkspace } from "@/components/book/MasterDetailWorkspace";
import { ProfileListButton } from "@/components/book/ProfileListButton";
import { FileChangedNotice } from "@/components/book/FileChangedNotice";
import { ProfileWarnings, confirmProfileSave } from "@/components/book/ProfileWarnings";
import { SaveBar, type SaveBarState } from "@/components/layout/SaveBar";
import { useBookStructure } from "@/hooks/useBookStructure";
import { useBooksStore } from "@/store/booksStore";
import { useGuardedDocumentLoad } from "@/hooks/useGuardedDocumentLoad";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { planningHref } from "@/autopilot/pageRoute";
import { loadBrainstormerProfile, renderBrainstormerFile, saveBrainstormerProfile } from "@/narrarium/brainstormer";
import { useRegisterPageSave } from "@/store/saveStore";
import { useSettingsStore } from "@/store/settingsStore";
import { resolveWorkingCopyToken } from "@/types/settings";
import { captureImmediateMutation, commitImmediateMutations } from "@/assistant/immediateMutation";
import { resolveUnsavedChanges } from "@/hooks/resolveUnsavedChanges";
import { setBookProfileSelection } from "@/narrarium/profileSelection";

type ListField = "priorities" | "avoid";

const toLines = (values: string[]): string => values.join("\n");
const fromLines = (text: string): string[] => text.split(/\r?\n/).map((line) => line.replace(/^\s*[-*]\s*/, "").trim()).filter(Boolean);
const listsOf = (profile: BrainstormerProfile): Record<ListField, string> => ({ priorities: toLines(profile.priorities), avoid: toLines(profile.avoid) });

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-3 border-t border-layer pt-5">
      <h2 id={id} className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/**
 * The Brainstormer as a character sheet: who it is (name, language, persona), how bold it is, what it cares about and what it refuses, and its method. The editorial runs of the
 * Studio read it (`brainstormer.md`): the overview, the Synopsis and the designs of chapters and scenes they propose are written in its voice. A bar at the bottom says
 * whether the sheet is saved, and saves or discards it; leaving the page with changes asks first.
 */
export function BrainstormerPage() {
  const { bookId } = useParams<{ bookId: string }>();
  const { t } = useTranslation();
  const { toast } = useToast();
  const { settings } = useSettingsStore();
  const { branch, ready } = useWorkingBranch(bookId);
  const { book, structure, loading, error, reload } = useBookStructure(bookId);
  const generation = useBooksStore((state) => (bookId ? state.structureGenerations[bookId] ?? 0 : 0));
  const token = book ? resolveWorkingCopyToken(book, settings) : "";
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newProfileName, setNewProfileName] = useState("");
  const [profile, setProfile] = useState<BrainstormerProfile | null>(null);
  const [lists, setLists] = useState<Record<ListField, string>>({ priorities: "", avoid: "" });
  const [savedContent, setSavedContent] = useState("");
  const [exists, setExists] = useState(true);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const lastSaved = useRef<BrainstormerProfile | null>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const id = useId();
  const language = structure?.language;
  const canLoad = Boolean(book && token && structure && ready);
  const profiles = useMemo(() => structure ? [
    { id: DEFAULT_BRAINSTORMER_PROFILE_ID, path: BRAINSTORMER_FILE, name: t("brainstormerPage.defaultProfile"), custom: false },
    ...(structure.brainstormerProfiles ?? []).map((entry) => ({ ...entry, custom: true })),
  ] : [], [structure, t]);
  const selectedProfile = profiles.find((entry) => entry.id === selectedProfileId)
    ?? profiles.find((entry) => entry.id === structure?.brainstormerProfileId)
    ?? profiles[0];

  useEffect(() => {
    if (!structure || !profiles.length) return;
    setSelectedProfileId((current) => current && profiles.some((entry) => entry.id === current)
      ? current
      : (profiles.some((entry) => entry.id === structure.brainstormerProfileId) ? structure.brainstormerProfileId! : DEFAULT_BRAINSTORMER_PROFILE_ID));
  }, [structure, profiles]);

  const current = useMemo<BrainstormerProfile | null>(() => (profile ? { ...profile, priorities: fromLines(lists.priorities), avoid: fromLines(lists.avoid) } : null), [profile, lists]);
  const currentContent = useMemo(() => (current ? renderBrainstormerFile(current, null) : ""), [current]);
  const edited = Boolean(current && currentContent !== savedContent);
  const dirty = Boolean(current && (!exists || edited));

  const file = useGuardedDocumentLoad<{ profile: BrainstormerProfile; exists: boolean }>({
    document: canLoad && book && selectedProfile ? `${book.id}|${book.owner}/${book.repo}|${selectedProfile.id}` : null,
    source: `${branch}|${language ?? ""}|${generation}|${selectedProfile?.path ?? ""}`,
    load: async () => {
      const { profile: loaded, exists: present, hash } = await loadBrainstormerProfile({ book: book!, branch, language, path: selectedProfile!.path, id: selectedProfile!.id });
      return { value: { profile: loaded, exists: present }, version: hash };
    },
    edited,
    apply: ({ profile: loaded, exists: present }) => {
      lastSaved.current = loaded;
      setProfile(loaded);
      setLists(listsOf(loaded));
      setSavedContent(renderBrainstormerFile(loaded, null));
      setExists(present);
      setSaveError(null);
    },
    onLoading: setBusy,
    onError: (cause) => toast({ title: t("brainstormerPage.loadFailed"), description: String(cause), variant: "destructive" }),
  });

  async function save(): Promise<boolean> {
    if (!current || !book) return false;
    if (!current.name.trim()) {
      toast({ title: t("brainstormerPage.saveFailed"), variant: "destructive" });
      return false;
    }
    // The file is rewritten from the form: what the engine could not read of it would be lost.
    if (!confirmProfileSave(t, current.warnings)) return false;
    setBusy(true);
    setSaveError(null);
    try {
      const { hash } = await saveBrainstormerProfile({ book, branch, profile: current, expectedHash: file.baseVersion(), path: selectedProfile!.path });
      file.adopt(hash);
      setSavedContent(renderBrainstormerFile(current, null));
      lastSaved.current = { ...current, warnings: [] };
      setProfile((previous) => (previous ? { ...previous, warnings: [] } : previous));
      setExists(true);
      toast({ title: t("brainstormerPage.saved") });
      await reload();
      return true;
    } catch (cause) {
      if (cause instanceof BookConflictError) {
        file.flagChanged();
        setSaveError(t("brainstormerPage.bar.conflict"));
        toast({ title: t("brainstormerPage.saveFailed"), description: t("brainstormerPage.changedElsewhere"), variant: "destructive" });
      } else {
        setSaveError(cause instanceof Error ? cause.message : String(cause));
        toast({ title: t("brainstormerPage.saveFailed"), description: String(cause), variant: "destructive" });
      }
      return false;
    } finally {
      setBusy(false);
    }
  }

  function discard() {
    const saved = lastSaved.current;
    if (!saved) return;
    setProfile(saved);
    setLists(listsOf(saved));
    setSaveError(null);
  }

  useRegisterPageSave({ dirty: edited, enabled: Boolean(current && book), onSave: () => save() });

  const patch = (next: Partial<BrainstormerProfile>) => {
    setSaveError(null);
    setProfile((previous) => (previous ? { ...previous, ...next } : previous));
  };
  async function allowProfileChange(): Promise<boolean> {
    return resolveUnsavedChanges({
      dirty: edited,
      save,
      saveMessage: t("common.unsavedSaveConfirm"),
      discardMessage: t("common.unsavedDiscardConfirm"),
      onDiscard: discard,
    });
  }

  async function selectProfile(id: string) {
    if (id === selectedProfile?.id || !await allowProfileChange()) return;
    setSelectedProfileId(id);
  }

  async function createProfile() {
    const name = newProfileName.trim();
    if (!name || !book || !token || !await allowProfileChange()) return;
    const slug = slugifyAny(name, "brainstormer", true);
    const id = `brainstormer:custom:${slug}`;
    const path = `brainstormers/${slug}.md`;
    const base = lastSaved.current ?? profile ?? defaultBrainstormer(language);
    setBusy(true);
    try {
      await saveBrainstormerProfile({ book, branch, profile: { ...base, id, name, path, warnings: [] }, expectedHash: null, path });
      await setBookProfileSelection({ token, book, branch, key: "brainstormer_profile", profileId: id });
      setCreating(false);
      setNewProfileName("");
      setSelectedProfileId(id);
      await reload();
    } catch (cause) {
      toast({ title: t("brainstormerPage.saveFailed"), description: String(cause), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  async function makeActive() {
    if (!book || !token || !selectedProfile || structure?.brainstormerProfileId === selectedProfile.id || !await allowProfileChange()) return;
    setBusy(true);
    try {
      await setBookProfileSelection({ token, book, branch, key: "brainstormer_profile", profileId: selectedProfile.id });
      await reload();
    } catch (cause) {
      toast({ title: t("brainstormerPage.saveFailed"), description: String(cause), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  async function removeProfile() {
    if (!book || !token || !selectedProfile?.custom || selectedProfile.id === structure?.brainstormerProfileId) return;
    if (!window.confirm(t("brainstormerPage.deleteProfileConfirm", { name: selectedProfile.name }))) return;
    setBusy(true);
    try {
      const snapshot = await captureImmediateMutation({ token, book, branch, path: selectedProfile.path });
      await commitImmediateMutations({ token, book, branch, snapshots: [{ snapshot, content: null }], message: `Remove brainstormer ${selectedProfile.name}` });
      setSelectedProfileId(structure?.brainstormerProfileId ?? DEFAULT_BRAINSTORMER_PROFILE_ID);
      await reload();
    } catch (cause) {
      toast({ title: t("brainstormerPage.saveFailed"), description: String(cause), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  if (error && !structure) return <BookStructureErrorAlert error={error} reload={reload} />;
  if (!book) return <Alert variant="destructive"><AlertDescription>{t("bookPage.notFound")}</AlertDescription></Alert>;

  const barState: SaveBarState = busy && profile ? "saving" : saveError ? "failed" : edited ? "unsaved" : !exists ? "defaults" : "saved";
  // The word for a boldness is one of the four the engine tells the model about.
  const caption = profile ? t(`brainstormerPage.boldness.captions.${brainstormerBoldnessBand(profile.boldness)}`) : "";

  return (
    <div ref={setRoot} className="space-y-6">
      <BookPageHeader
        icon={<Sparkles className="h-5 w-5" />}
        eyebrow={t("brainstormerPage.title")}
        title={profile?.name.trim() || t("brainstormerPage.title")}
        description={t("brainstormerPage.description")}
        badges={profile ? <Badge variant="outline">{t("brainstormerPage.boldness.value", { value: profile.boldness, caption })}</Badge> : null}
        actions={<Button asChild variant="outline" className="min-h-11 sm:min-h-10"><Link to={planningHref(book.id, "studio")}><Compass className="h-4 w-4" aria-hidden="true" />{t("brainstormerPage.open")}</Link></Button>}
      />

      <MasterDetailWorkspace asideLabel={t("brainstormerPage.profiles")} aside={
        <>
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("brainstormerPage.profiles")}</p>
            <Button size="sm" variant="outline" onClick={() => setCreating((value) => !value)}><Plus className="mr-1 h-3.5 w-3.5" />{t("brainstormerPage.duplicate")}</Button>
          </div>
          {creating && (
            <div className="space-y-2 rounded-xl border bg-card p-3">
              <Input autoFocus value={newProfileName} onChange={(event) => setNewProfileName(event.target.value)} placeholder={t("brainstormerPage.profileName")} onKeyDown={(event) => { if (event.key === "Enter") void createProfile(); }} />
              <Button size="sm" className="w-full" onClick={() => void createProfile()} disabled={!newProfileName.trim() || busy}>{t("brainstormerPage.createProfile")}</Button>
            </div>
          )}
          <div className="space-y-1">
            {profiles.map((entry) => (
              <ProfileListButton
                key={entry.id}
                name={entry.name}
                icon={Sparkles}
                selected={selectedProfile?.id === entry.id}
                onClick={() => void selectProfile(entry.id)}
                description={entry.custom ? t("brainstormerPage.customProfile") : t("brainstormerPage.defaultProfileHint")}
                badges={structure?.brainstormerProfileId === entry.id ? <Star className="h-3.5 w-3.5 fill-current text-amber-700 dark:text-amber-400" /> : null}
              />
            ))}
          </div>
        </>
      }>
        <div className="min-w-0 space-y-5" data-copilot-page="brainstormer" data-copilot-view={JSON.stringify(selectedProfile ? { profile: selectedProfile.id } : {})}>
          {file.changedElsewhere && <FileChangedNotice message={t("brainstormerPage.changedElsewhere")} reloadLabel={t("brainstormerPage.reload")} onReload={file.reload} />}
          {(loading && !structure) || !profile ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{t("common.loading")}</div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-medium">{selectedProfile?.name}</p>
                  <p className="text-xs text-muted-foreground">{selectedProfile?.path}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => void makeActive()} disabled={busy || structure?.brainstormerProfileId === selectedProfile?.id}><Star className="mr-1 h-4 w-4" />{structure?.brainstormerProfileId === selectedProfile?.id ? t("brainstormerPage.activeProfile") : t("brainstormerPage.useInBook")}</Button>
                  {selectedProfile?.custom && <Button size="sm" variant="ghost" onClick={() => void removeProfile()} disabled={busy || selectedProfile.id === structure?.brainstormerProfileId}><Trash2 className="mr-1 h-4 w-4" />{t("common.delete")}</Button>}
                </div>
              </div>
              <ProfileWarnings warnings={profile.warnings} />
              {!exists && <Alert><AlertDescription>{t("brainstormerPage.defaults")}</AlertDescription></Alert>}

          <Section title={t("brainstormerPage.sections.identity")}>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-name`}>{t("brainstormerPage.name")}</Label>
                <Input id={`${id}-name`} className="h-11 sm:h-10" value={profile.name} onChange={(event) => patch({ name: event.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-language`}>{t("brainstormerPage.language")}</Label>
                <Input id={`${id}-language`} className="h-11 sm:h-10" value={profile.language} aria-describedby={`${id}-language-hint`} onChange={(event) => patch({ language: event.target.value })} />
                <p id={`${id}-language-hint`} className="text-xs text-muted-foreground">{t("brainstormerPage.languageHint")}</p>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-persona`}>{t("brainstormerPage.persona")}</Label>
              <AutoTextarea id={`${id}-persona`} value={profile.persona} aria-describedby={`${id}-persona-hint`} onChange={(event) => patch({ persona: event.target.value })} minRows={2} className="text-sm leading-6" />
              <p id={`${id}-persona-hint`} className="text-xs text-muted-foreground">{t("brainstormerPage.personaHint")}</p>
            </div>
          </Section>

          <Section title={t("brainstormerPage.sections.boldness")}>
            <div className="space-y-2">
              <Label htmlFor={`${id}-boldness`}>{t("brainstormerPage.boldness.label")}</Label>
              <div className="flex items-center gap-3">
                <input
                  id={`${id}-boldness`}
                  type="range"
                  min={1}
                  max={10}
                  step={1}
                  value={profile.boldness}
                  aria-valuetext={t("brainstormerPage.boldness.value", { value: profile.boldness, caption })}
                  aria-describedby={`${id}-boldness-help`}
                  className="h-11 min-w-0 flex-1 accent-primary"
                  onChange={(event) => patch({ boldness: Number(event.target.value) })}
                />
                <output htmlFor={`${id}-boldness`} className="w-28 shrink-0 text-sm font-medium">{t("brainstormerPage.boldness.value", { value: profile.boldness, caption })}</output>
              </div>
              <div aria-hidden="true" className="flex justify-between text-xs text-muted-foreground"><span>{t("brainstormerPage.boldness.scale.low")}</span><span>{t("brainstormerPage.boldness.scale.middle")}</span><span>{t("brainstormerPage.boldness.scale.high")}</span></div>
              <p id={`${id}-boldness-help`} className="text-xs text-muted-foreground">{t("brainstormerPage.boldness.help")}</p>
            </div>
          </Section>

          <Section title={t("brainstormerPage.sections.cares")}>
            <div className="grid gap-3 sm:grid-cols-2">
              {([["priorities", t("brainstormerPage.priorities")], ["avoid", t("brainstormerPage.avoid")]] as Array<[ListField, string]>).map(([field, label]) => (
                <div key={field} className="space-y-1.5">
                  <Label htmlFor={`${id}-${field}`}>{label}</Label>
                  <AutoTextarea id={`${id}-${field}`} value={lists[field]} onChange={(event) => { setSaveError(null); setLists((previous) => ({ ...previous, [field]: event.target.value })); }} minRows={4} className="text-sm leading-6" />
                  <p className="text-xs text-muted-foreground">{t("brainstormerPage.listHint")}</p>
                </div>
              ))}
            </div>
          </Section>

          <Section title={t("brainstormerPage.sections.method")}>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-method`}>{t("brainstormerPage.method")}</Label>
              <AutoTextarea id={`${id}-method`} value={profile.body} aria-describedby={`${id}-method-hint`} onChange={(event) => patch({ body: event.target.value })} minRows={5} className="text-sm leading-7" />
              <p id={`${id}-method-hint`} className="text-xs text-muted-foreground">{t("brainstormerPage.methodHint")}</p>
            </div>
          </Section>
            </>
          )}
        </div>
      </MasterDetailWorkspace>

      {profile && (
        <SaveBar
          anchor={root}
          label={t("brainstormerPage.bar.label")}
          state={barState}
          status={barState === "failed" ? t("brainstormerPage.bar.failed", { reason: saveError ?? "" }) : t(`brainstormerPage.bar.${barState}`)}
          saveLabel={t("brainstormerPage.save")}
          canSave={dirty && Boolean(current?.name.trim())}
          busy={busy}
          onSave={() => void save()}
          discard={{ label: t("brainstormerPage.bar.discard"), enabled: edited, onDiscard: discard }}
        />
      )}
    </div>
  );
}

export default BrainstormerPage;
