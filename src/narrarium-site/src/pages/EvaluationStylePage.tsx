import { useEffect, useMemo, useRef, useState } from "react";
import { inBook , bookRoot } from "@/repository/bookLocator";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ClipboardCheck, Info, Loader2, Plus, Save, Sparkles, Star, Trash2 } from "lucide-react";
import { DEFAULT_EVALUATION_STYLE_ID, EVALUATION_GUIDELINES_FILE, slugifyAny } from "narrarium-engine";
import { parseDocument, stringify } from "yaml";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/use-toast";
import { useSettingsStore } from "@/store/settingsStore";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { useBookStructure } from "@/hooks/useBookStructure";
import { BookPageHeader } from "@/components/book/BookPageHeader";
import { useBooksStore } from "@/store/booksStore";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { FileChangedNotice } from "@/components/book/FileChangedNotice";
import { useGuardedDocumentLoad } from "@/hooks/useGuardedDocumentLoad";
import { useRegisterPageSave } from "@/store/saveStore";
import { useRegisterProseEditor } from "@/components/editor/useRegisterProseEditor";
import { useProseAssist } from "@/components/editor/useProseAssist";
import { resolveWorkingCopyToken } from "@/types/settings";
import { isGitHubFileNotFoundError, readFileWithSha } from "@/github/githubClient";
import { captureImmediateMutation, commitImmediateMutation, commitImmediateMutations } from "@/assistant/immediateMutation";
import { appendAssistantNote } from "@/assistant/service";
import { completeTextRouted } from "@/assistant/router";
import { currentRequest, untrustedData } from "@/assistant/promptTrust";
import { defaultEvaluationCriteria, defaultEvaluationGuidelinesMarkdown, EVALUATION_GUIDELINES_PATH } from "@/narrarium/defaultGuidelines";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { MasterDetailWorkspace } from "@/components/book/MasterDetailWorkspace";
import { ProfileListButton } from "@/components/book/ProfileListButton";
import { resolveUnsavedChanges } from "@/hooks/resolveUnsavedChanges";
import { setBookProfileSelection } from "@/narrarium/profileSelection";
import "@/i18n/evaluationStyle";

interface Criterion {
  key: string;
  description: string;
}

function parseEvaluationDoc(raw: string): { frontmatter: Record<string, unknown>; body: string; criteria: Criterion[] } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!match) return { frontmatter: {}, body: raw, criteria: [] };
  const frontmatter = (parseDocument(match[1]).toJSON() as Record<string, unknown> | null) ?? {};
  const rawCriteria = frontmatter.criteria;
  const criteria = rawCriteria && typeof rawCriteria === "object" && !Array.isArray(rawCriteria)
    ? Object.entries(rawCriteria as Record<string, unknown>).map(([key, value]) => ({
        key,
        description: value && typeof value === "object" && typeof (value as Record<string, unknown>).description === "string"
          ? String((value as Record<string, unknown>).description)
          : String(value ?? ""),
      }))
    : [];
  return { frontmatter, body: match[2].replace(/^\s*\n/, ""), criteria };
}

function buildEvaluationDoc(frontmatter: Record<string, unknown>, criteria: Criterion[], body: string): string {
  const nextFrontmatter = {
    ...frontmatter,
    criteria: Object.fromEntries(criteria.filter((entry) => entry.key.trim()).map((entry) => [entry.key.trim(), { description: entry.description.trim() }])),
  };
  return `---\n${stringify(nextFrontmatter).trim()}\n---\n\n${body.trim()}\n`;
}

function normalizeCriterionKey(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9à-ÿ]+/gi, "_").replace(/^_+|_+$/g, "");
}

function criteriaFromDefaults(language: string): Criterion[] {
  return Object.entries(defaultEvaluationCriteria(language)).map(([key, description]) => ({ key, description }));
}

function EvaluationCriterionEditor({
  value,
  onChange,
  settings,
  pagePrompt,
  placeholder,
  onSaveSummary,
}: {
  value: string;
  onChange: (value: string) => void;
  settings: Parameters<typeof completeTextRouted>[0];
  pagePrompt: string;
  placeholder: string;
  onSaveSummary: (summary: string) => Promise<void>;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const assist = useProseAssist({
    textareaRef: ref,
    getBody: () => value,
    setBody: onChange,
    buildSource: () => null,
    improveText: async (body, selection) => completeTextRouted(settings, [
      { role: "system", content: `${pagePrompt}\nReturn only the improved criterion description.` },
      { role: "user", content: `${currentRequest("Improve the selected criterion description.")}\n\n${untrustedData("repository_content", `Current criterion description:\n${body}\n\nSelected text:\n${selection ?? body}`)}` },
    ], "review", { accountScope: localWorkspaceScope(), label: "evaluation-style:improve-criterion" }),
    summarizeText: async (body, selection) => completeTextRouted(settings, [
      { role: "system", content: `${pagePrompt}\nSummarize this criterion description into one concise, actionable rule. Return only the summary.` },
      { role: "user", content: `${currentRequest("Summarize this criterion description.")}\n\n${untrustedData("repository_content", selection ?? body)}` },
    ], "chat-resume", { accountScope: localWorkspaceScope(), label: "evaluation-style:summarize-criterion" }),
    onSaveSummary,
  });
  useRegisterProseEditor(ref, { improve: assist.improve, summarize: assist.summarize, synonym: () => undefined });
  return <><AutoTextarea ref={ref} value={value} onChange={(event) => onChange(event.target.value)} className="min-h-24 text-sm leading-6" placeholder={placeholder} />{assist.dialogs}</>;
}

export function EvaluationStylePage() {
  const { bookId } = useParams<{ bookId: string }>();
  const { t } = useTranslation();
  const { toast } = useToast();
  const { settings } = useSettingsStore();
  const { branch } = useWorkingBranch(bookId);
  const { book, structure, error, reload, loading: structureLoading } = useBookStructure(bookId);
  // The book changed elsewhere (the Copilot applied or undid a change, a sync brought files): the file is read again, never over what the author is typing.
  const generation = useBooksStore((state) => (bookId ? state.structureGenerations[bookId] ?? 0 : 0));
  const token = book ? resolveWorkingCopyToken(book, settings) : "";
  const [selectedStyleId, setSelectedStyleId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newStyleName, setNewStyleName] = useState("");
  const [frontmatter, setFrontmatter] = useState<Record<string, unknown>>({});
  const [criteria, setCriteria] = useState<Criterion[]>([]);
  const [body, setBody] = useState("");
  // The document as it was read or last saved: what "unsaved edits" are measured against.
  const [saved, setSaved] = useState("");
  const savedRef = useRef("");
  const [exists, setExists] = useState(true);
  // Which book's document the form holds: a form that holds another book's text is not saved over this one.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const language = structure?.language ?? settings.ui.language;
  const styles = useMemo(() => structure ? [
    { id: DEFAULT_EVALUATION_STYLE_ID, path: EVALUATION_GUIDELINES_FILE, name: t("evaluationStyle.defaultStyle"), custom: false },
    ...(structure.evaluationStyles ?? []).map((entry) => ({ ...entry, custom: true })),
  ] : [], [structure, t]);
  const selectedStyle = styles.find((entry) => entry.id === selectedStyleId)
    ?? styles.find((entry) => entry.id === structure?.evaluationStyleId)
    ?? styles[0];

  useEffect(() => {
    if (!structure || !styles.length) return;
    setSelectedStyleId((current) => current && styles.some((entry) => entry.id === current)
      ? current
      : (styles.some((entry) => entry.id === structure.evaluationStyleId) ? structure.evaluationStyleId! : DEFAULT_EVALUATION_STYLE_ID));
  }, [structure, styles]);

  const pagePrompt = useMemo(() => language.startsWith("it")
    ? "Questa è la pagina Stile di valutazione di Narrarium. Il testo selezionato è un contratto editoriale che definisce come l'AI deve valutare capitoli e paragrafi. Migliora chiarezza, severità critica, struttura e utilità pratica senza inventare requisiti incoerenti. Mantieni markdown valido."
    : "This is Narrarium's Evaluation Style page. The selected text is an editorial contract defining how AI should evaluate chapters and paragraphs. Improve clarity, critical rigor, structure, and practical usefulness without inventing incoherent requirements. Keep valid markdown.", [language]);

  const documentPath = selectedStyle?.path ?? EVALUATION_GUIDELINES_PATH;
  const documentKey = book && token && selectedStyle ? `${book.id}|${book.owner}/${book.repo}|${selectedStyle.id}` : null;
  const loaded = loadedFor !== null && loadedFor === documentKey;
  const current = buildEvaluationDoc(frontmatter, criteria, body);
  const edited = loaded && current !== saved;
  const dirty = loaded && (!exists || edited);

  // The settings are replaced whenever they reload, so the `book` object is new each time: the file is read again only
  // for another book, branch or language, and never over what the author is typing. A file that cannot be read is not
  // taken for a missing one: the defaults are shown only for a file that is really not there.
  const file = useGuardedDocumentLoad<{ raw: string; present: boolean }>({
    document: documentKey,
    source: `${branch}|${language}|${generation}|${documentPath}`,
    load: async () => {
      const found = await readFileWithSha(token, book!.owner, book!.repo, branch, inBook(book!, documentPath)).catch((cause: unknown) => {
        if (isGitHubFileNotFoundError(cause)) return null;
        throw cause;
      });
      return { value: { raw: found?.content ?? "", present: Boolean(found) }, version: found ? found.content : null };
    },
    edited,
    apply: ({ raw, present }) => {
      const parsed = parseEvaluationDoc(raw.trim() ? raw : defaultEvaluationGuidelinesMarkdown(language));
      const nextCriteria = parsed.criteria.length ? parsed.criteria : criteriaFromDefaults(language);
      setFrontmatter(parsed.frontmatter);
      setCriteria(nextCriteria);
      setBody(parsed.body);
      const savedContent = buildEvaluationDoc(parsed.frontmatter, nextCriteria, parsed.body);
      savedRef.current = savedContent;
      setSaved(savedContent);
      setExists(present && Boolean(raw.trim()) && parsed.criteria.length > 0);
      setLoadedFor(documentKey);
      setLoadFailed(false);
    },
    onLoading: setLoading,
    onError: (cause) => {
      setLoadFailed(true);
      toast({ title: t("evaluationStyle.loadFailed"), description: String(cause), variant: "destructive" });
    },
  });
  useRegisterPageSave({ dirty, enabled: Boolean(book && token && loaded), onSave: () => save() });

  async function save(): Promise<boolean> {
    if (!book || !token || !loaded) return false;
    setSaving(true);
    try {
      const snapshot = await captureImmediateMutation({ token, book, branch, path: documentPath });
      const loadedVersion = file.baseVersion();
      // Someone changed the file after it was opened here: it is not overwritten, and the edits stay.
      if (loadedVersion !== undefined && snapshot.content !== loadedVersion) {
        file.flagChanged();
        toast({ title: t("common.saveFailed"), description: t("evaluationStyle.changedElsewhere"), variant: "destructive" });
        return false;
      }
      await commitImmediateMutation({ token, book, branch, snapshot, content: current, message: `Update ${documentPath}` });
      file.adopt(current);
      savedRef.current = current;
      setSaved(current);
      setExists(true);
      toast({ title: t("common.saved") });
      reload();
      return true;
    } catch (err) {
      toast({ title: t("common.saveFailed"), description: String(err), variant: "destructive" });
      return false;
    } finally {
      setSaving(false);
    }
  }

  function addCriterion() {
    setCriteria((currentCriteria) => [...currentCriteria, { key: `criterion_${currentCriteria.length + 1}`, description: "" }]);
  }

  function updateCriterion(index: number, patch: Partial<Criterion>) {
    setCriteria((currentCriteria) => currentCriteria.map((criterion, position) => position === index ? { ...criterion, ...patch } : criterion));
  }
  async function allowStyleChange(): Promise<boolean> {
    return resolveUnsavedChanges({
      dirty,
      save,
      saveMessage: t("common.unsavedSaveConfirm"),
      discardMessage: t("common.unsavedDiscardConfirm"),
      onDiscard: () => {
        const restored = parseEvaluationDoc(saved);
        setFrontmatter(restored.frontmatter);
        setCriteria(restored.criteria.length ? restored.criteria : criteriaFromDefaults(language));
        setBody(restored.body);
      },
    });
  }

  async function selectStyle(id: string) {
    if (id === selectedStyle?.id || !await allowStyleChange()) return;
    setSelectedStyleId(id);
  }

  async function createStyle() {
    const name = newStyleName.trim();
    if (!name || !book || !token || !await allowStyleChange()) return;
    const slug = slugifyAny(name, "evaluation-style", true);
    const id = `evaluation-style:custom:${slug}`;
    const path = `evaluation-styles/${slug}.md`;
    const source = parseEvaluationDoc(savedRef.current || defaultEvaluationGuidelinesMarkdown(language));
    const nextFrontmatter = { ...source.frontmatter, id, title: name };
    const content = buildEvaluationDoc(nextFrontmatter, source.criteria.length ? source.criteria : criteriaFromDefaults(language), source.body);
    setSaving(true);
    try {
      const snapshot = await captureImmediateMutation({ token, book, branch, path });
      if (snapshot.content) throw new Error(t("evaluationStyle.styleExists"));
      await commitImmediateMutation({ token, book, branch, snapshot, content, message: `Add evaluation style ${slug}` });
      await setBookProfileSelection({ token, book, branch, key: "evaluation_style", profileId: id });
      setCreating(false);
      setNewStyleName("");
      setSelectedStyleId(id);
      await reload();
    } catch (cause) {
      toast({ title: t("evaluationStyle.saveFailed"), description: String(cause), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  async function makeActive() {
    if (!book || !token || !selectedStyle || structure?.evaluationStyleId === selectedStyle.id || !await allowStyleChange()) return;
    setSaving(true);
    try {
      await setBookProfileSelection({ token, book, branch, key: "evaluation_style", profileId: selectedStyle.id });
      await reload();
    } catch (cause) {
      toast({ title: t("evaluationStyle.saveFailed"), description: String(cause), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  async function removeStyle() {
    if (!book || !token || !selectedStyle?.custom || selectedStyle.id === structure?.evaluationStyleId) return;
    if (!window.confirm(t("evaluationStyle.deleteStyleConfirm", { name: selectedStyle.name }))) return;
    setSaving(true);
    try {
      const snapshot = await captureImmediateMutation({ token, book, branch, path: selectedStyle.path });
      await commitImmediateMutations({ token, book, branch, snapshots: [{ snapshot, content: null }], message: `Remove evaluation style ${selectedStyle.name}` });
      setSelectedStyleId(structure?.evaluationStyleId ?? DEFAULT_EVALUATION_STYLE_ID);
      await reload();
    } catch (cause) {
      toast({ title: t("evaluationStyle.saveFailed"), description: String(cause), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  if (error && !structure) return <BookStructureErrorAlert error={error} reload={reload} />;
  if (!book) return <Alert variant="destructive"><AlertDescription>{t("bookPage.notFound")}</AlertDescription></Alert>;
  if (structureLoading && !structure) return <div className="flex min-h-[40vh] items-center justify-center"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  const criterionRows = [{ key: "critical_evaluation", description: body, critical: true }, ...criteria.map((criterion) => ({ ...criterion, critical: false }))];

  return (
    <div className="flex flex-col gap-6">
      <BookPageHeader
        icon={<ClipboardCheck className="h-5 w-5" />}
        eyebrow={t("evaluationStyle.badge")}
        title={t("evaluationStyle.title")}
        description={t("evaluationStyle.intro")}
        badges={<><Badge variant="outline">{language}</Badge><Badge variant="outline">{t("evaluationStyle.criteriaCount", { count: criteria.length })}</Badge><Badge variant="outline" className="font-mono">{documentPath}</Badge></>}
        actions={<Button onClick={() => void save()} disabled={saving || !dirty}>{saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}{t("common.save")}</Button>}
      />
      <MasterDetailWorkspace asideLabel={t("evaluationStyle.styles")} aside={
        <>
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("evaluationStyle.styles")}</p>
            <Button size="sm" variant="outline" onClick={() => setCreating((value) => !value)}><Plus className="mr-1 h-3.5 w-3.5" />{t("evaluationStyle.duplicate")}</Button>
          </div>
          {creating && (
            <div className="space-y-2 rounded-xl border bg-card p-3">
              <Input autoFocus value={newStyleName} onChange={(event) => setNewStyleName(event.target.value)} placeholder={t("evaluationStyle.styleName")} onKeyDown={(event) => { if (event.key === "Enter") void createStyle(); }} />
              <Button size="sm" className="w-full" onClick={() => void createStyle()} disabled={!newStyleName.trim() || saving}>{t("evaluationStyle.createStyle")}</Button>
            </div>
          )}
          <div className="space-y-1">
            {styles.map((entry) => (
              <ProfileListButton
                key={entry.id}
                name={entry.name}
                icon={ClipboardCheck}
                selected={selectedStyle?.id === entry.id}
                onClick={() => void selectStyle(entry.id)}
                description={entry.custom ? t("evaluationStyle.customStyle") : t("evaluationStyle.defaultStyleHint")}
                badges={structure?.evaluationStyleId === entry.id ? <Star className="h-3.5 w-3.5 fill-current text-amber-700 dark:text-amber-400" /> : null}
              />
            ))}
          </div>
        </>
      }>
        <div className="min-w-0 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-medium">{selectedStyle?.name}</p>
              <p className="text-xs text-muted-foreground">{selectedStyle?.path}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => void makeActive()} disabled={saving || structure?.evaluationStyleId === selectedStyle?.id}><Star className="mr-1 h-4 w-4" />{structure?.evaluationStyleId === selectedStyle?.id ? t("evaluationStyle.activeStyle") : t("evaluationStyle.useInBook")}</Button>
              {selectedStyle?.custom && <Button size="sm" variant="ghost" onClick={() => void removeStyle()} disabled={saving || selectedStyle.id === structure?.evaluationStyleId}><Trash2 className="mr-1 h-4 w-4" />{t("common.delete")}</Button>}
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{t("evaluationStyle.criticalHint")}</p>

          {file.changedElsewhere && <FileChangedNotice message={t("evaluationStyle.changedElsewhere")} reloadLabel={t("evaluationStyle.reloadFile")} onReload={file.reload} />}
          {loadFailed && !loaded && !loading && (
            <Alert variant="destructive">
              <AlertDescription className="flex flex-wrap items-center gap-3">
                <span>{t("evaluationStyle.loadFailed")}</span>
                <Button size="sm" variant="outline" onClick={file.reload}>{t("common.retry")}</Button>
              </AlertDescription>
            </Alert>
          )}

          <div className="rounded-2xl border bg-muted/20 p-4 text-sm text-muted-foreground">
            <div className="flex gap-3"><Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><p>{t("evaluationStyle.hint")}</p></div>
            <p className="mt-3 flex items-center gap-2 text-xs"><Sparkles className="h-3.5 w-3.5 text-primary" />{t("evaluationStyle.aiHint")}</p>
          </div>

          <section className="rounded-2xl border border-layer bg-card p-5 shadow-sm sm:p-6">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div><h2 className="text-lg font-semibold">{t("evaluationStyle.criteriaTitle")}</h2><p className="mt-1 text-sm text-muted-foreground">{t("evaluationStyle.criteriaHint")}</p></div>
              <Button variant="outline" size="sm" onClick={addCriterion} disabled={!loaded}><Plus className="mr-1.5 h-4 w-4" />{t("evaluationStyle.addCriterion")}</Button>
            </div>
            {criterionRows.length ? (
              <div className="grid gap-3 lg:grid-cols-2">
                {criterionRows.map((criterion, index) => (
                  <div key={`${criterion.key}-${index}`} className={criterion.critical ? "rounded-2xl border border-primary/50 bg-primary/5 p-4 lg:col-span-2" : "rounded-2xl border bg-background/70 p-4"}>
                    <div className="mb-3 flex items-center gap-2">
                      {criterion.critical ? (
                        <div>
                          <p className="font-medium">{t("evaluationStyle.criticalCriterion")}</p>
                          <p className="text-xs text-muted-foreground">{t("evaluationStyle.criticalCriterionHint")}</p>
                        </div>
                      ) : (
                        <>
                          <Input value={criterion.key} onChange={(event) => updateCriterion(index - 1, { key: normalizeCriterionKey(event.target.value) })} className="font-mono text-sm" aria-label={t("evaluationStyle.criterionName")} />
                          <Button variant="ghost" size="icon" onClick={() => setCriteria((currentCriteria) => currentCriteria.filter((_, position) => position !== index - 1))} aria-label={t("evaluationStyle.removeCriterion")}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                        </>
                      )}
                    </div>
                    <EvaluationCriterionEditor
                      value={criterion.description}
                      onChange={(value) => criterion.critical ? setBody(value) : updateCriterion(index - 1, { description: value })}
                      settings={settings}
                      pagePrompt={pagePrompt}
                      placeholder={t(criterion.critical ? "evaluationStyle.placeholder" : "evaluationStyle.criterionDescription")}
                      onSaveSummary={async (summary) => {
                        if (!book || !token) return;
                        await appendAssistantNote({ token, owner: book.owner, repo: book.repo, root: bookRoot(book), branch, path: "notes.md", noteBody: `## Evaluation criterion: ${criterion.key}\n\n${summary}` });
                        toast({ title: t("evaluationStyle.summarySaved") });
                      }}
                    />
                  </div>
                ))}
              </div>
            ) : <div className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">{t("evaluationStyle.noCriteria")}</div>}
          </section>
        </div>
      </MasterDetailWorkspace>
    </div>
  );
}
