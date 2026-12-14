import { useEffect, useMemo, useRef, useState, useId } from "react";
import { inBook } from "@/repository/bookLocator";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { parse as parseYaml } from "yaml";
import {
  DEFAULT_RESEARCHER_ID,
  RESEARCH_MODES,
  RESEARCH_ORIGIN_KINDS,
  builtinResearchers,
  effectiveResearchPolicy,
  filterResearchArchive,
  mergeResearchers,
  readResearchArchiveEntry,
  researchStaleness,
  type ResearchArchiveEntry,
  type ResearchArchiveFilter,
  type ResearchMode,
  type ResearcherProfile,
} from "narrarium-engine";
import {
  AlertCircle, BookOpen, ChevronRight, FlaskConical,
  Loader2, Plus, Save, Search, Trash2, Users, MapPin, Shield, Package, Clock, EyeOff, FileEdit, X, GitFork, Cpu, Telescope,
} from "lucide-react";
import "@/i18n/researchers";
import "@/i18n/deepResearch";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LocalTime } from "@/components/ui/local-time";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { useToast } from "@/components/ui/use-toast";
import { useSettingsStore } from "@/store/settingsStore";
import { useMoney } from "@/costs/useMoney";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { useBookStructure } from "@/hooks/useBookStructure";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { resolveWorkingCopyToken } from "@/types/settings";
import { deleteFile, loadFileContent, readFileWithSha, updateFile } from "@/github/githubClient";
import { browserResearchHost, runDeepResearch } from "@/research/engine";
import { browserResearchArchive } from "@/research/archive";
import { researcherById, researchersForBook } from "@/research/researchers";
import { researchOriginOf, type ResearchOriginKind } from "@/research/origin";
import { researchServerRouteOf } from "@/research/serverRoute";
import { useAutopilotStore } from "@/autopilot/store";
import { ResearchModeBadge, ResearchOriginBadge, ResearchProvenance } from "@/components/research/ResearchProvenance";
import { createEntityFromResearch, DEFAULT_CREATE_PROMPTS } from "@/research/createFromResearch";
import { useRegisterPageActions } from "@/store/pageActionsStore";
import { useRegisterPageSave } from "@/store/saveStore";
import type { EntityKind } from "@/narrarium/canon";
import type { ResearchDepth, ResearchFrontmatter, ResearchIntent } from "@/research/types";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import type { ResearchFile } from "@/types/book";
import { integrationChatModels } from "@/assistant/llm";
import { renderRepositoryMarkdownHtml } from "@/markdown/safeMarkdown";

const ENTITY_KINDS: EntityKind[] = ["character", "location", "faction", "item", "secret", "timeline-event"];
const ENTITY_ROUTE_SECTION: Record<EntityKind, string> = {
  character: "characters",
  location: "locations",
  faction: "factions",
  item: "items",
  secret: "secrets",
  "timeline-event": "timelines",
};
const ENTITY_ICONS: Record<EntityKind, React.ReactNode> = {
  character: <Users className="h-4 w-4" />,
  location: <MapPin className="h-4 w-4" />,
  faction: <Shield className="h-4 w-4" />,
  item: <Package className="h-4 w-4" />,
  secret: <EyeOff className="h-4 w-4" />,
  "timeline-event": <Clock className="h-4 w-4" />,
};

function entityKindLabel(t: ReturnType<typeof useTranslation>["t"], kind: EntityKind): string {
  return t(`research.entityKinds.${kind}`, { defaultValue: kind });
}

function splitResearchMarkdown(markdown: string): { frontmatterRaw: string; body: string } {
  const match = markdown.match(/^---\n([\s\S]*?)\n---\n*/);
  if (!match) return { frontmatterRaw: "", body: markdown };
  return { frontmatterRaw: match[1], body: markdown.slice(match[0].length) };
}

function renderResearchMarkdown(frontmatterRaw: string, body: string): string {
  return frontmatterRaw.trim() ? `---\n${frontmatterRaw.trim()}\n---\n\n${body.replace(/^\n+/, "")}` : body;
}

export function researchSaveBaseline(markdown: string) {
  const parts = splitResearchMarkdown(markdown);
  return {
    markdown,
    frontmatterRaw: parts.frontmatterRaw,
    body: parts.body.trim(),
    frontmatter: parts.frontmatterRaw.trim() ? parseYaml(parts.frontmatterRaw) as ResearchFrontmatter : null,
  };
}

/** What the list shows for a research document: the title written in the file, else the one the book structure has. */
export function researchListTitle(entry: ResearchFile, content: string | undefined): string {
  if (content) {
    try {
      const title = (researchSaveBaseline(content).frontmatter as { title?: unknown } | null)?.title;
      if (typeof title === "string" && title.trim()) return title.trim();
    } catch { /* A document whose frontmatter cannot be read is listed by its file name. */ }
  }
  return entry.title || entry.slug;
}

function updateFrontmatterField(frontmatterRaw: string, field: string, value: string): string {
  if (!frontmatterRaw.trim()) return frontmatterRaw;
  const regex = new RegExp(`^${field}:.*$`, "m");
  const escaped = JSON.stringify(value);
  if (regex.test(frontmatterRaw)) {
    return frontmatterRaw.replace(regex, `${field}: ${escaped}`);
  }
  return `${frontmatterRaw.trim()}\n${field}: ${escaped}`;
}

function updateFrontmatterTimestamp(frontmatterRaw: string): string {
  if (!frontmatterRaw.trim()) return frontmatterRaw;
  try {
    const data = parseYaml(frontmatterRaw) as Record<string, unknown>;
    data.updatedAt = new Date().toISOString();
    return Object.entries(data)
      .map(([key, value]) => `${key}: ${Array.isArray(value) ? JSON.stringify(value) : JSON.stringify(value ?? "")}`)
      .join("\n");
  } catch {
    return frontmatterRaw.replace(/^updatedAt:.*$/m, `updatedAt: ${JSON.stringify(new Date().toISOString())}`);
  }
}

function useMarkdownHtml(markdown: string): string {
  return useMemo(() => renderRepositoryMarkdownHtml(markdown), [markdown]);
}

/** What a deepening starts from: the report it deepens (a new report says it, the old one stays as it is), its researcher and its mode. */
interface DeepenFrom {
  path: string;
  researcherId?: string;
  mode?: ResearchMode;
}

/** The researchers of the book (from its working copy), or the built-in ones when it has none here (`bookLayer` false: the page says so). */
function useResearchers(book: import("@/types/settings").BookEntry | null | undefined, branch: string, language: string) {
  const [state, setState] = useState<{ researchers: ResearcherProfile[]; bookLayer: boolean } | null>(null);
  useEffect(() => {
    if (!book) return;
    let active = true;
    researchersForBook(book, branch, language)
      .then((next) => { if (active) setState(next); })
      .catch(() => { if (active) setState({ researchers: mergeResearchers({ builtins: builtinResearchers(language) }), bookLayer: false }); });
    return () => { active = false; };
  }, [book?.id, branch, language]);
  return state;
}

/** Selector for an LLM integration + model override. Returns "" when no override. */
function LlmOverrideSelector({
  value,
  onChange,
  disabled,
}: {
  value: string; // "integrationId::modelName" or ""
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const { settings } = useSettingsStore();

  const options: Array<{ value: string; label: string }> = [{ value: "__router__", label: t("research.llmRouter") }];
  for (const integration of settings.aiIntegrations ?? []) {
    for (const model of integrationChatModels(integration)) {
      options.push({ value: `${integration.id}::${model.name}`, label: `${integration.name} / ${model.name}` });
    }
  }

  return (
    <div className="grid gap-2">
      <Label className="flex items-center gap-1"><Cpu className="h-3.5 w-3.5" />{t("research.llmLabel")}</Label>
      <Select value={value || "__router__"} onValueChange={(next) => onChange(next === "__router__" ? "" : next)} disabled={disabled}>
        <SelectTrigger><SelectValue /></SelectTrigger>
        <SelectContent>
          {options.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

// ─── Research detail view ─────────────────────────────────────────────────────

function ResearchDetail({
  file,
  book,
  token,
  branch,
  bookLanguage,
  onDelete,
  onEntityCreated,
  onDeepen,
  supersededBy,
}: {
  file: ResearchFile;
  book: import("@/types/settings").BookEntry;
  token: string;
  branch: string;
  bookLanguage?: string;
  onDelete: () => void;
  onEntityCreated: () => void;
  onDeepen: (query: string, depth: ResearchDepth, from: DeepenFrom) => void;
  /** A newer report that deepens this one. */
  supersededBy?: string;
}) {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const { settings } = useSettingsStore();
  const navigate = useNavigate();
  const [markdown, setMarkdown] = useState("");
  const [frontmatterRaw, setFrontmatterRaw] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [draftTitle, setDraftTitle] = useState("");
  const [editMode, setEditMode] = useState(false);
  const [frontmatter, setFrontmatter] = useState<ResearchFrontmatter | null>(null);
  const [loadBusy, setLoadBusy] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [sha, setSha] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [createKind, setCreateKind] = useState<EntityKind>("character");
  const [customPrompt, setCustomPrompt] = useState("");
  const [creating, setCreating] = useState(false);
  const [llmOverride, setLlmOverride] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  // The cost of a research is a number in the currency the settings had when it ran: it is written with the one formatter, followed live.
  const money = useMoney();
  const currency = money.display;

  useEffect(() => {
    let active = true;
    setLoadBusy(true);
    readFileWithSha(token, book.owner, book.repo, branch, inBook(book, file.path))
      .then(({ content, sha: s }) => {
        if (!active) return;
        setSha(s);
        setMarkdown(content);
        const parts = splitResearchMarkdown(content);
        setFrontmatterRaw(parts.frontmatterRaw);
        setDraftBody(parts.body.trim());
        const fmMatch = content.match(/^---\n([\s\S]*?)\n---/);
        if (fmMatch) {
          try {
            const fm = parseYaml(fmMatch[1]) as ResearchFrontmatter;
            setFrontmatter(fm);
            setDraftTitle(fm.title ?? file.slug);
          } catch { /* ignore */ }
        } else {
          setDraftTitle(file.title || file.slug);
        }
      })
      .catch((err) => { if (active) toast({ title: t("research.loadFailed"), description: String(err), variant: "destructive" }); })
      .finally(() => { if (active) setLoadBusy(false); });
    return () => { active = false; abortRef.current?.abort(); };
  }, [file.path, book.owner, book.repo, branch, token, t, toast, file.title, file.slug]);

  const bodyDirty = draftBody.trim() !== splitResearchMarkdown(markdown).body.trim();
  const titleDirty = frontmatter ? draftTitle !== (frontmatter.title ?? "") : false;
  const dirty = bodyDirty || titleDirty;
  const previewHtml = useMarkdownHtml(splitResearchMarkdown(markdown).body.trim());

  async function handleSave(): Promise<boolean> {
    if (!dirty) return true;
    if (!sha) return false;
    setSaveBusy(true);
    try {
      let nextFrontmatter = updateFrontmatterTimestamp(frontmatterRaw);
      if (titleDirty) nextFrontmatter = updateFrontmatterField(nextFrontmatter, "title", draftTitle);
      const nextMarkdown = renderResearchMarkdown(nextFrontmatter, draftBody.trim() + "\n");
      const nextSha = await updateFile(token, book.owner, book.repo, branch, inBook(book, file.path), sha, nextMarkdown, `Update research ${file.slug}`);
      setSha(nextSha);
      const baseline = researchSaveBaseline(nextMarkdown);
      setFrontmatterRaw(baseline.frontmatterRaw);
      setDraftBody(baseline.body);
      setMarkdown(baseline.markdown);
      setFrontmatter(baseline.frontmatter);
      setEditMode(false);
      toast({ title: t("common.saved") });
      return true;
    } catch (err) {
      toast({ title: t("research.saveFailed"), description: String(err), variant: "destructive" });
      return false;
    } finally { setSaveBusy(false); }
  }

  useRegisterPageSave({ dirty, enabled: Boolean(markdown && !loadBusy), onSave: () => handleSave() });
  useRegisterPageActions([
    editMode
      ? { id: "save-research", label: t("common.save"), icon: <Save className="h-4 w-4" />, shortcut: "Ctrl+S", disabled: !dirty || saveBusy, run: async () => { await handleSave(); } }
      : { id: "edit-research", label: t("research.edit"), icon: <FileEdit className="h-4 w-4" />, run: () => setEditMode(true) },
  ], Boolean(markdown && !loadBusy));

  async function handleDelete() {
    if (!window.confirm(t("research.deleteConfirm"))) return;
    setDeleteBusy(true);
    try {
      await deleteFile(token, book.owner, book.repo, branch, inBook(book, file.path), sha, `Remove research ${file.slug}`);
      toast({ title: t("research.deleted") });
      onDelete();
    } catch (err) {
      toast({ title: t("research.deleteFailed"), description: String(err), variant: "destructive" });
    } finally { setDeleteBusy(false); }
  }

  function handleDeepen() {
    const nextDepth: Record<ResearchDepth, ResearchDepth> = { low: "medium", medium: "high", high: "high" };
    const currentDepth = frontmatter?.depth ?? "medium";
    const mode = RESEARCH_MODES.find((entry) => entry === frontmatter?.mode);
    onDeepen(frontmatter?.query ?? draftTitle, nextDepth[currentDepth], { path: file.path, ...(frontmatter?.researcher ? { researcherId: frontmatter.researcher } : {}), ...(mode ? { mode } : {}) });
  }

  async function handleCreateEntity() {
    if (creating) { abortRef.current?.abort(); return; }
    abortRef.current = new AbortController();
    setCreating(true);
    try {
      const lang = bookLanguage ?? i18n.resolvedLanguage?.split("-")[0] ?? settings.ui.language ?? "en";
      const [overrideIntegrationId, overrideModelName] = llmOverride ? llmOverride.split("::") : [undefined, undefined];
      const result = await createEntityFromResearch({
        accountScope: localWorkspaceScope(),
        settings,
        book,
        branch,
        token,
        researchMarkdown: markdown,
        entityKind: createKind,
        customPrompt: customPrompt.trim() || undefined,
        language: lang,
        overrideIntegrationId,
        overrideModelName,
        signal: abortRef.current.signal,
      });
      toast({ title: t("research.createSuccess"), description: result.suggestedName });
      onEntityCreated();
      navigate(`/app/books/${book.id}/canon/${ENTITY_ROUTE_SECTION[createKind]}/${result.slug}`);
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        toast({ title: t("research.createFailed"), description: String(err), variant: "destructive" });
      }
    } finally { setCreating(false); }
  }

  if (loadBusy) return <div className="flex items-center justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;

  const costValue = frontmatter?.costEur;
  const entry = markdown ? readResearchArchiveEntry(file.path, markdown) : null;
  const staleness = entry ? researchStaleness(entry, new Date(), supersededBy ? [{ path: supersededBy, deepenedFrom: file.path }] : []) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          {editMode ? (
            <Input
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              className="text-xl font-semibold font-serif"
              placeholder={t("research.titlePlaceholder")}
            />
          ) : (
            <h2 className="font-serif text-2xl font-semibold leading-tight">{frontmatter?.title ?? draftTitle ?? file.slug}</h2>
          )}
          {frontmatter && (
            <>
              <p className="mt-1 flex flex-wrap gap-3 text-xs text-muted-foreground">
                <span>{t("research.date")}: {frontmatter.createdAt && <LocalTime value={frontmatter.createdAt} />}</span>
                {frontmatter.depth ? <span>{t("research.depth")}: {frontmatter.depth}</span> : null}
                {frontmatter.sourceMode ? <span>{t("research.sourceMode")}: {frontmatter.sourceMode}</span> : null}
                {frontmatter.intents?.length ? <span>{t("research.intentLabel")}: {frontmatter.intents.join(", ")}</span> : null}
                {frontmatter.relatedEntityId && <span>{t("research.relatedEntity")}: {frontmatter.relatedEntityId}</span>}
                <span className="font-medium text-foreground">
                  {t("research.cost")}: {money.amount(costValue ?? 0, frontmatter.currency || currency)}
                </span>
              </p>
              {staleness?.stale ? (
                <p className="mt-2 flex flex-wrap gap-2 text-xs">
                  <Badge variant="outline">{staleness.supersededBy ? t("researchRun.superseded") : t("researchRun.stale", { count: staleness.ageDays })}</Badge>
                  {staleness.supersededBy ? <Link className="underline underline-offset-2" to={`/app/books/${book.id}/research/${encodeURIComponent(staleness.supersededBy.replace(/^research\//, "").replace(/\.md$/, ""))}`}>{staleness.supersededBy}</Link> : null}
                </p>
              ) : null}
              <div className="mt-3 rounded-lg border bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
                <p className="font-medium text-foreground">{t("research.providersUsed")}: {frontmatter.providers?.length ? frontmatter.providers.join(", ") : t("research.noProviderUsed")}</p>
                {frontmatter.providerUsage?.length ? (
                  <div className="mt-1 space-y-1">
                    {frontmatter.providerUsage.map((usage, index) => (
                      <p key={`${usage.provider}-${index}`}>
                        {usage.intent} · {usage.provider}: {usage.ok ? t("research.providerOk", { count: usage.resultCount }) : t("research.providerFailed", { error: usage.error ?? usage.status ?? "unknown" })}
                      </p>
                    ))}
                  </div>
                ) : null}
              </div>
            </>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {editMode ? (
            <>
              <Button variant="outline" size="sm" onClick={() => { setDraftBody(splitResearchMarkdown(markdown).body.trim()); setDraftTitle(frontmatter?.title ?? file.slug); setEditMode(false); }} disabled={saveBusy}>
                <X className="mr-1 h-4 w-4" />{t("common.cancel")}
              </Button>
              <Button size="sm" onClick={() => void handleSave()} disabled={!dirty || saveBusy}>
                {saveBusy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />}{t("common.save")}
              </Button>
            </>
          ) : (
            <Button variant="outline" size="sm" onClick={() => setEditMode(true)}>
              <FileEdit className="mr-1 h-4 w-4" />{t("research.edit")}
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={handleDeepen} title={`${t("research.deepenHint")} ${t("researchRun.deepenNote")}`}>
            <GitFork className="mr-1 h-4 w-4" />{t("research.deepen")}
          </Button>
          <Button variant="ghost" size="sm" disabled={deleteBusy} onClick={() => void handleDelete()}>
            {deleteBusy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Trash2 className="mr-1 h-4 w-4" />}{t("common.delete")}
          </Button>
          <Button size="sm" onClick={() => setShowCreate((v) => !v)}>
            <FlaskConical className="mr-1 h-4 w-4" />{t("research.createFrom")}
          </Button>
        </div>
      </div>

      {showCreate && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-3">
              <CardTitle className="text-base">{t("research.createFrom")}</CardTitle>
              <Button variant="ghost" size="sm" onClick={() => setShowCreate(false)} disabled={creating}>
                <X className="mr-1 h-4 w-4" />{t("common.close")}
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2 sm:max-w-sm">
                <Label>{t("research.createEntityKindLabel")}</Label>
                <Select value={createKind} onValueChange={(v) => setCreateKind(v as EntityKind)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ENTITY_KINDS.map((k) => (
                      <SelectItem key={k} value={k}><span className="flex items-center gap-2">{ENTITY_ICONS[k]}{entityKindLabel(t, k)}</span></SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <LlmOverrideSelector value={llmOverride} onChange={setLlmOverride} disabled={creating} />
            </div>
            <div className="grid gap-2">
              <Label>{t("research.createEntityCustomPromptLabel")}</Label>
              <AutoTextarea
                value={customPrompt}
                onChange={(e) => setCustomPrompt(e.target.value)}
                placeholder={t("research.createEntityCustomPromptPlaceholder")}
                className="min-h-[80px] text-sm"
              />
              <p className="text-xs text-muted-foreground">{DEFAULT_CREATE_PROMPTS[createKind].slice(0, 120)}…</p>
            </div>
            <Button onClick={() => void handleCreateEntity()} disabled={creating}>
              {creating ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <FlaskConical className="mr-1 h-4 w-4" />}
              {creating ? t("research.creating") : t("research.createFrom")}
            </Button>
          </CardContent>
        </Card>
      )}

      {markdown ? <ResearchProvenance origin={researchOriginOf(markdown, file.path)} bookId={book.id} /> : null}
      <Separator />
      {editMode ? (
        <div className="grid gap-2">
          <Label>{t("research.markdownBody")}</Label>
          <AutoTextarea value={draftBody} onChange={(event) => setDraftBody(event.target.value)} className="min-h-[55vh] font-mono text-sm leading-6" />
        </div>
      ) : (
        <div className="doc-prose max-w-none" dangerouslySetInnerHTML={{ __html: previewHtml }} />
      )}
    </div>
  );
}

// ─── New research form ────────────────────────────────────────────────────────

function NewResearchForm({
  book,
  token,
  branch,
  bookLanguage,
  structure,
  onDone,
  initialQuery,
  initialDepth,
  researchers,
  bookLayer,
  deepenFrom,
}: {
  book: import("@/types/settings").BookEntry;
  token: string;
  branch: string;
  bookLanguage?: string;
  structure?: import("@/types/book").BookStructure;
  onDone: (slug: string, cost: number) => void;
  initialQuery?: string;
  initialDepth?: ResearchDepth;
  researchers: readonly ResearcherProfile[];
  /** The researchers were read from the book (false: the built-in ones only, the book has no working copy here). */
  bookLayer: boolean;
  /** The report this research deepens: it starts from its researcher and its mode, and the new report says what it deepens. */
  deepenFrom?: DeepenFrom;
}) {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const { settings } = useSettingsStore();
  const [query, setQuery] = useState(initialQuery ?? "");
  const [depth, setDepth] = useState<ResearchDepth>(initialDepth ?? "medium");
  const [selectedIntents, setSelectedIntents] = useState<ResearchIntent[]>(["auto"]);
  const [relatedEntityId, setRelatedEntityId] = useState("");
  const [relatedEntityKey, setRelatedEntityKey] = useState("");
  const [relatedEntityType, setRelatedEntityType] = useState("");
  const [llmOverride, setLlmOverride] = useState("");
  const [researcherId, setResearcherId] = useState(deepenFrom?.researcherId ?? DEFAULT_RESEARCHER_ID);
  const [mode, setMode] = useState<ResearchMode | "">(deepenFrom?.mode ?? "");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  const money = useMoney();
  const currency = money.display;
  const researcher = researcherById(researchers, researcherId);
  // What this researcher can use in this browser, and why the rest cannot be used: the same rules the research applies.
  const policy = useMemo(() => effectiveResearchPolicy(researcher, browserResearchHost(settings, { internal: bookLayer })), [researcher, settings, bookLayer]);
  const allowedModes = policy.modes.filter((entry) => entry.allowed).map((entry) => entry.mode);
  const effectiveMode: ResearchMode | undefined = mode && allowedModes.includes(mode) ? mode : allowedModes.includes(researcher.defaultMode) ? researcher.defaultMode : allowedModes[0];
  const providersOff = policy.providers.filter((entry) => !entry.allowed && entry.reason !== "profile");
  // A book on the personal server makes its research with external sources there (B43): the note says so, instead of what a browser cannot do.
  const serverState = useAutopilotStore((state) => state.server);
  const onServer = useMemo(() => Boolean(researchServerRouteOf(book)), [book, serverState]);
  const reasonText = (reason: string | undefined, hostKey: string) => (reason === "host" ? t(hostKey) : t(`researchers.policy.reason.${reason ?? "host"}`));

  useEffect(() => { if (initialQuery) setQuery(initialQuery); }, [initialQuery]);
  useEffect(() => { if (initialDepth) setDepth(initialDepth); }, [initialDepth]);

  const allEntities = useMemo(() => {
    if (!structure) return [];
    const out: Array<{ key: string; id: string; label: string; kind: string }> = [];
    const add = (kind: string, files: import("@/types/book").BookFile[]) => files.forEach((f) => out.push({ key: `${kind}:${f.path}`, id: f.name ?? f.path, label: f.name ?? f.path, kind }));
    add("characters", structure.characters);
    add("locations", structure.locations);
    add("factions", structure.factions);
    add("items", structure.items);
    return out;
  }, [structure]);

  function toggleIntent(intent: ResearchIntent) {
    if (intent === "auto") {
      setSelectedIntents(["auto"]);
      return;
    }
    setSelectedIntents((current) => {
      const base = current.includes("auto") ? [] : current;
      if (base.includes(intent)) {
        const next = base.filter((entry) => entry !== intent);
        return next.length ? next : ["auto"];
      }
      return [...base, intent];
    });
  }

  async function handleRun() {
    const q = query.trim();
    if (!q || !effectiveMode) return;
    if (busy) { abortRef.current?.abort(); return; }
    abortRef.current = new AbortController();
    setBusy(true);
    setProgress("");
    try {
      const lang = bookLanguage ?? i18n.resolvedLanguage?.split("-")[0] ?? settings.ui.language ?? "en";
      const [overrideIntegrationId, overrideModelName] = llmOverride ? llmOverride.split("::") : [undefined, undefined];
      const result = await runDeepResearch({
        accountScope: localWorkspaceScope(),
        settings,
        book,
        branch,
        token,
        query: q,
        depth,
        language: lang,
        intents: selectedIntents.length ? selectedIntents : ["auto"],
        mode: effectiveMode,
        researcher,
        relatedEntityId: relatedEntityId || undefined,
        relatedEntityType: relatedEntityType || undefined,
        overrideIntegrationId,
        overrideModelName,
        origin: { kind: "author" },
        ...(deepenFrom ? { deepenedFrom: deepenFrom.path } : {}),
        signal: abortRef.current.signal,
        onProgress: setProgress,
      });
      if (result.status === "done") {
        const providerLine = result.providers.length ? result.providers.join(", ") : t("research.noProviderUsed");
        const unavailableLine = result.unavailableSummary.length ? ` · ${t("researchRun.providersOff")} ${result.unavailableSummary.map((line) => t(`researchers.providers.${line.split(":")[0]}`, { defaultValue: line.split(":")[0] })).join(", ")}` : "";
        toast({
          title: result.title,
          description: `${t("research.cost")}: ${money.amount(result.cost, currency)} · ${t("research.providersUsedShort", { providers: providerLine })}${unavailableLine}${result.route === "server" ? ` · ${t("researchRun.onServer")}` : ""}`,
        });
      } else {
        // An honest status: nothing found, a failure with its cause, a research that could not run or was refused — never «no results» for an error.
        toast({
          title: t(`researchRun.status.${result.status}`, { problem: result.problem ?? result.status }),
          ...(result.path ? { description: t("researchRun.recorded", { path: result.path }) } : {}),
          variant: "destructive",
        });
      }
      if (result.path) onDone(result.slug, result.cost);
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        toast({ title: t("research.saveFailed"), description: String(err), variant: "destructive" });
      }
    } finally {
      setBusy(false);
      setProgress("");
    }
  }

  const intentButtons: Array<{ intent: ResearchIntent; label: string }> = [
    { intent: "auto", label: t("research.intentAuto") },
    { intent: "news", label: t("research.intentNews") },
    { intent: "encyclopedia", label: t("research.intentEncyclopedia") },
    { intent: "internet", label: t("research.intentInternet") },
  ];

  return (
    <section aria-label={t("research.newTitle")} className="space-y-5">
      <h2 className="font-serif text-xl font-semibold">{t("research.newTitle")}</h2>
      {deepenFrom ? <p className="text-sm text-muted-foreground">{t("researchRun.deepenNote")} <span className="font-mono text-xs">{deepenFrom.path}</span></p> : null}

      <div className="grid gap-2">
        <Label htmlFor="research-query">{t("research.queryLabel")}</Label>
        <AutoTextarea id="research-query" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("research.queryPlaceholder")} className="min-h-[80px]" disabled={busy} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid min-w-0 gap-2">
          <Label htmlFor="research-researcher">{t("researchRun.researcher")}</Label>
          <select id="research-researcher" className="h-10 w-full min-w-0 rounded-md border border-field bg-background px-3 text-sm" value={researcher.id} disabled={busy} onChange={(event) => { setResearcherId(event.target.value); setMode(""); }}>
            {researchers.map((entry) => (
              <option key={entry.id} value={entry.id} disabled={!entry.enabled || Boolean(entry.warnings?.length)}>
                {entry.enabled && !entry.warnings?.length ? entry.name : t("researchRun.researcherOff", { name: entry.name })}
              </option>
            ))}
          </select>
          <Link to={`/app/books/${book.id}/researchers`} className="inline-flex min-h-9 items-center gap-1 text-sm underline underline-offset-4"><Telescope className="h-3.5 w-3.5" aria-hidden />{t("researchRun.manageResearchers")}</Link>
          {!bookLayer ? <p className="text-xs text-muted-foreground">{t("researchRun.builtinOnly")}</p> : null}
        </div>
        <div className="grid min-w-0 gap-2">
          <Label htmlFor="research-mode">{t("researchRun.mode")}</Label>
          <select id="research-mode" className="h-10 w-full min-w-0 rounded-md border border-field bg-background px-3 text-sm" value={effectiveMode ?? ""} disabled={busy || !allowedModes.length} onChange={(event) => setMode(event.target.value as ResearchMode)}>
            {policy.modes.map((entry) => (
              <option key={entry.mode} value={entry.mode} disabled={!entry.allowed}>
                {entry.allowed ? t(`researchers.modes.${entry.mode}`) : t("researchRun.modeUnavailable", { mode: t(`researchers.modes.${entry.mode}`), reason: reasonText(entry.reason, entry.mode === "ai-only" ? "researchers.policy.hostReason.aiOnly" : entry.mode === "internal" ? "researchers.policy.hostReason.internal" : "researchers.policy.hostReason.deep") })}
              </option>
            ))}
          </select>
          {effectiveMode ? <p className="text-xs text-muted-foreground">{t(`researchers.modeHelp.${effectiveMode}`)}</p> : null}
        </div>
      </div>

      {effectiveMode === "ai-only" ? <Alert role="note" className="border-destructive/50"><AlertCircle className="h-4 w-4" /><AlertDescription>{t("researchRun.aiOnlyNote")}</AlertDescription></Alert> : null}
      {effectiveMode === "internal" ? <p role="note" className="rounded-lg border bg-muted/20 p-3 text-sm">{t("researchRun.internalNote")}</p> : null}

      {effectiveMode === "deep" ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="grid gap-2 lg:col-span-2">
              <Label>{t("research.intentLabel")}</Label>
              <div className="flex flex-wrap gap-2">
                {intentButtons.map((button) => {
                  const active = selectedIntents.includes(button.intent);
                  return (
                    <Button key={button.intent} type="button" size="sm" variant={active ? "default" : "outline"} aria-pressed={active} disabled={busy} onClick={() => toggleIntent(button.intent)}>
                      {button.label}
                    </Button>
                  );
                })}
              </div>
            </div>
            <div className="grid gap-2">
              <Label>{t("research.depthLabel")}</Label>
              <Select value={depth} onValueChange={(v) => setDepth(v as ResearchDepth)} disabled={busy}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">{t("research.depthLow")}</SelectItem>
                  <SelectItem value="medium">{t("research.depthMedium")}</SelectItem>
                  <SelectItem value="high">{t("research.depthHigh")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>{t("research.relatedEntityLabel")}</Label>
              <Select value={relatedEntityKey || "__none__"} onValueChange={(v) => {
                if (v === "__none__") { setRelatedEntityKey(""); setRelatedEntityId(""); setRelatedEntityType(""); return; }
                const found = allEntities.find((e) => e.key === v);
                setRelatedEntityKey(found?.key ?? "");
                setRelatedEntityId(found?.id ?? "");
                setRelatedEntityType(found?.kind ?? "");
              }} disabled={busy}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">{t("research.relatedEntityNone")}</SelectItem>
                  {allEntities.map((e) => <SelectItem key={e.key} value={e.key}>{e.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div data-research-route={onServer ? "server" : "browser"} className="rounded-lg border bg-muted/20 p-3 text-xs text-muted-foreground">
            <p>{onServer ? t("researchRun.serverRoute") : t("researchRun.pagesNotRead")}</p>
            {!onServer && providersOff.length ? (
              <>
                <p className="mt-1 font-medium text-foreground">{t("researchRun.providersOff")}</p>
                <ul className="mt-1 space-y-0.5">
                  {providersOff.map((entry) => <li key={entry.id}>{t(`researchers.providers.${entry.id}`)}: {reasonText(entry.reason, entry.id === "brave" ? "researchers.policy.hostReason.brave" : "researchers.policy.hostReason.provider")}</li>)}
                </ul>
              </>
            ) : null}
          </div>
        </>
      ) : null}

      <LlmOverrideSelector value={llmOverride} onChange={setLlmOverride} disabled={busy} />

      {busy && progress && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{progress}</p>}

      <div className="flex gap-2">
        <Button onClick={() => void handleRun()} disabled={!query.trim() || !effectiveMode}>
          {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Search className="mr-1 h-4 w-4" />}
          {busy ? t("research.running") : t("research.runResearch")}
        </Button>
        {busy && <Button variant="outline" onClick={() => abortRef.current?.abort()}>{t("common.cancel")}</Button>}
      </div>
    </section>
  );
}

// ─── Main page ─────────────────────────────────────────────────────────────────

export function DeepResearchPage() {
  const { bookId, researchSlug } = useParams<{ bookId: string; researchSlug?: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { settings } = useSettingsStore();
  const money = useMoney();
  const { branch } = useWorkingBranch(bookId);
  const { book, structure, loading, error, reload } = useBookStructure(bookId);
  const token = book ? resolveWorkingCopyToken(book, settings) : "";
  const bookLanguage = structure?.language;
  const researcherState = useResearchers(book, branch, bookLanguage || settings.ui.language || "en");

  const [selected, setSelected] = useState<string | null>(researchSlug ?? null);
  const [showNew, setShowNew] = useState(false);
  const [prefillQuery, setPrefillQuery] = useState("");
  const [prefillDepth, setPrefillDepth] = useState<ResearchDepth>("medium");
  const [deepenFrom, setDeepenFrom] = useState<DeepenFrom | undefined>(undefined);
  const [filter, setFilter] = useState("");
  const [archiveFilter, setArchiveFilter] = useState<Omit<ResearchArchiveFilter, "text">>({});
  const [searchIndex, setSearchIndex] = useState<Record<string, string>>({});
  const [snapshots, setSnapshots] = useState<ResearchFile[]>([]);
  const [lastRunCosts, setLastRunCosts] = useState<Record<string, number>>({});

  // The archive is one: the reports of `research/` and the snapshots the MCP writes in `research/wikipedia/` (listed from the working copy).
  const list: ResearchFile[] = useMemo(() => [...(structure?.researchFiles ?? []), ...snapshots], [structure, snapshots]);
  const entries = useMemo(() => Object.fromEntries(list.map((file) => [file.slug, searchIndex[file.slug] ? readResearchArchiveEntry(file.path, searchIndex[file.slug]) : null])) as Record<string, ResearchArchiveEntry | null>, [list, searchIndex]);
  const origins = useMemo(() => Object.fromEntries(list.map((entry) => [entry.slug, researchOriginOf(searchIndex[entry.slug], entry.path)])), [list, searchIndex]);
  const filtering = Object.values(archiveFilter).some(Boolean);
  const filteredList = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const known = Object.values(entries).filter((entry): entry is ResearchArchiveEntry => Boolean(entry));
    const kept = new Set(filterResearchArchive(known, archiveFilter).map((entry) => entry.path));
    const byFilters = list.filter((file) => (entries[file.slug] ? kept.has(file.path) : !filtering));
    if (!needle) return byFilters;
    return byFilters.filter((entry) => `${entry.title} ${entry.slug} ${searchIndex[entry.slug] ?? ""}`.toLowerCase().includes(needle));
  }, [filter, list, entries, archiveFilter, filtering, searchIndex]);
  const selectedFile = useMemo(() => list.find((f) => f.slug === selected) ?? null, [list, selected]);
  const supersededBy = useMemo(() => (selectedFile ? Object.values(entries).find((entry) => entry?.deepenedFrom === selectedFile.path)?.path : undefined), [entries, selectedFile]);
  const runs = useMemo(() => [...new Set(Object.values(entries).map((entry) => entry?.origin.runId).filter((run): run is string => Boolean(run)))].sort(), [entries]);
  const sagas = useMemo(() => [...new Set(Object.values(entries).map((entry) => entry?.origin.saga).filter((saga): saga is string => Boolean(saga)))].sort(), [entries]);

  useEffect(() => {
    if (researchSlug) setSelected(researchSlug);
  }, [researchSlug]);

  useEffect(() => {
    const state = location.state as { newResearchQuery?: unknown; researchFilter?: unknown } | null;
    if (typeof state?.newResearchQuery === "string" && state.newResearchQuery.trim()) {
      setPrefillQuery(state.newResearchQuery.trim());
      setDeepenFrom(undefined);
      setShowNew(true);
      setSelected(null);
    }
    if (typeof state?.researchFilter === "string" && state.researchFilter.trim()) {
      setFilter(state.researchFilter.trim());
      setShowNew(false);
    }
  }, [location.state]);

  useEffect(() => {
    if (!book) return;
    let active = true;
    browserResearchArchive({ book, branch, token }).list()
      .then((paths) => {
        if (!active) return;
        setSnapshots(paths.filter((path) => path.startsWith("research/wikipedia/")).map((path) => {
          const slug = path.replace(/^research\//, "").replace(/\.md$/i, "");
          return { path, sha: "", slug, title: slug.split("/").pop() ?? slug };
        }));
      })
      .catch(() => { if (active) setSnapshots([]); });
    return () => { active = false; };
  }, [book, branch, token, structure]);

  useEffect(() => {
    if (!book || !token || list.length === 0) return;
    let active = true;
    void Promise.all(list.map(async (entry) => {
      const content = await loadFileContent(token, book.owner, book.repo, inBook(book, entry.path), branch).catch(() => "");
      return [entry.slug, content] as const;
    })).then((pairs) => {
      if (!active) return;
      setSearchIndex(Object.fromEntries(pairs));
    });
    return () => { active = false; };
  }, [book, branch, list, token]);

  // Auto-select first on load
  useEffect(() => {
    if (!researchSlug && !selected && filteredList.length > 0 && !showNew) setSelected(filteredList[0].slug);
  }, [filteredList, researchSlug, selected, showNew]);

  const open = (slug: string) => navigate(`/app/books/${bookId}/research/${encodeURIComponent(slug)}`);
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(openTimerRef.current), []);

  function handleNewDone(slug: string, cost: number) {
    setShowNew(false);
    setDeepenFrom(undefined);
    setLastRunCosts((prev) => ({ ...prev, [slug]: cost }));
    void reload();
    clearTimeout(openTimerRef.current);
    openTimerRef.current = setTimeout(() => {
      setSelected(slug);
      open(slug);
    }, 300);
  }

  function handleDeleted() {
    void reload();
    setSelected(null);
    if (researchSlug) navigate(`/app/books/${bookId}/research`);
  }

  function handleDeepen(query: string, depth: ResearchDepth, from: DeepenFrom) {
    setPrefillQuery(query);
    setPrefillDepth(depth);
    setDeepenFrom(from);
    setShowNew(true);
    setSelected(null);
  }

  const patchFilter = (patch: Partial<Omit<ResearchArchiveFilter, "text">>) => setArchiveFilter((current) => Object.fromEntries(Object.entries({ ...current, ...patch }).filter(([, value]) => Boolean(value))) as Omit<ResearchArchiveFilter, "text">);
  const selectClass = "h-9 w-full min-w-0 rounded-md border border-field bg-background px-2 text-sm";
  // Each filter is named by its own label only (a label that wrapped the select would name it with its current option too).
  const filterId = useId();

  if (error && !structure) return <BookStructureErrorAlert error={error} reload={reload} />;
  if (!book) return <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertDescription>{t("bookPage.notFound")}</AlertDescription></Alert>;

  return (
    <div className="grid gap-6 lg:grid-cols-[300px_1fr]" data-copilot-page="research" data-copilot-view={JSON.stringify({ ...(selected ? { selected } : {}), ...(filter.trim() ? { filter: filter.trim().slice(0, 80) } : {}) })}>
      {/* ── Left column: list + new button ── */}
      <div className="min-w-0 space-y-3">
        <div className="flex items-center justify-between">
          <h1 className="flex items-center gap-2 font-serif text-2xl font-semibold">
            <Search className="h-5 w-5" />{t("research.title")}
          </h1>
          <Button size="sm" variant="outline" onClick={() => { setShowNew(true); setSelected(null); setPrefillQuery(""); setPrefillDepth("medium"); setDeepenFrom(undefined); }}>
            <Plus className="mr-1 h-4 w-4" />{t("research.new")}
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">{t("research.description")}</p>
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={t("research.searchPlaceholder")}
            aria-label={t("research.searchPlaceholder")}
            className="h-9 w-full rounded-md border border-field bg-background py-2 pl-8 pr-3 text-sm outline-none focus:ring-2 focus:ring-ring"
          />
        </div>
        <details className="rounded-lg border p-2 text-sm" open={filtering}>
          <summary className="cursor-pointer select-none font-medium">{t("researchRun.filters.title")}</summary>
          <div className="mt-2 grid gap-2">
            <div className="grid gap-1">
              <label htmlFor={`${filterId}-researcher`} className="text-muted-foreground">{t("researchRun.filters.researcher")}</label>
              <select id={`${filterId}-researcher`} className={selectClass} value={archiveFilter.researcher ?? ""} onChange={(event) => patchFilter({ researcher: event.target.value || undefined })}>
                <option value="">{t("researchRun.filters.allResearchers")}</option>
                {(researcherState?.researchers ?? []).map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
              </select>
            </div>
            <div className="grid gap-1">
              <label htmlFor={`${filterId}-mode`} className="text-muted-foreground">{t("researchRun.filters.mode")}</label>
              <select id={`${filterId}-mode`} className={selectClass} value={archiveFilter.mode ?? ""} onChange={(event) => patchFilter({ mode: (event.target.value || undefined) as ResearchMode | undefined })}>
                <option value="">{t("researchRun.filters.allModes")}</option>
                {RESEARCH_MODES.map((mode) => <option key={mode} value={mode}>{t(`researchOrigin.mode.${mode}`)}</option>)}
              </select>
            </div>
            <div className="grid gap-1">
              <label htmlFor={`${filterId}-origin`} className="text-muted-foreground">{t("researchOrigin.filter")}</label>
              <select id={`${filterId}-origin`} className={selectClass} value={archiveFilter.origin ?? ""} onChange={(event) => patchFilter({ origin: (event.target.value || undefined) as ResearchOriginKind | undefined })}>
                <option value="">{t("researchOrigin.filterAll")}</option>
                {RESEARCH_ORIGIN_KINDS.map((kind) => <option key={kind} value={kind}>{t(`researchOrigin.kind.${kind}`)}</option>)}
              </select>
            </div>
            <div className="grid gap-1">
              <label htmlFor={`${filterId}-status`} className="text-muted-foreground">{t("researchRun.filters.status")}</label>
              <select id={`${filterId}-status`} className={selectClass} value={archiveFilter.status ?? ""} onChange={(event) => patchFilter({ status: (event.target.value || undefined) as ResearchArchiveFilter["status"] })}>
                <option value="">{t("researchRun.filters.allStatuses")}</option>
                {(["done", "insufficient", "failed"] as const).map((status) => <option key={status} value={status}>{t(`researchOrigin.status.${status}`)}</option>)}
              </select>
            </div>
            {runs.length ? (
              <div className="grid gap-1">
                <label htmlFor={`${filterId}-run`} className="text-muted-foreground">{t("researchRun.filters.run")}</label>
                <select id={`${filterId}-run`} className={selectClass} value={archiveFilter.run ?? ""} onChange={(event) => patchFilter({ run: event.target.value || undefined })}>
                  <option value="">{t("researchOrigin.filterAll")}</option>
                  {runs.map((run) => <option key={run} value={run}>{run}</option>)}
                </select>
              </div>
            ) : null}
            {sagas.length ? (
              <div className="grid gap-1">
                <label htmlFor={`${filterId}-saga`} className="text-muted-foreground">{t("researchRun.filters.saga")}</label>
                <select id={`${filterId}-saga`} className={selectClass} value={archiveFilter.saga ?? ""} onChange={(event) => patchFilter({ saga: event.target.value || undefined })}>
                  <option value="">{t("researchOrigin.filterAll")}</option>
                  {sagas.map((saga) => <option key={saga} value={saga}>{saga}</option>)}
                </select>
              </div>
            ) : null}
            <div className="grid gap-1">
              <label htmlFor={`${filterId}-ref`} className="text-muted-foreground">{t("researchRun.filters.ref")}</label>
              <input id={`${filterId}-ref`} className={selectClass} value={archiveFilter.ref ?? ""} placeholder={t("researchRun.filters.refPlaceholder")} onChange={(event) => patchFilter({ ref: event.target.value.trim() || undefined })} />
            </div>
            {filtering ? <Button size="sm" variant="ghost" onClick={() => setArchiveFilter({})}>{t("researchRun.filters.clear")}</Button> : null}
          </div>
        </details>
        {loading && !structure ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {filteredList.length === 0 && !showNew && (
          <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{t("research.noResearch")}</p>
        )}
        <div className="space-y-1">
          {filteredList.map((f) => {
            const origin = origins[f.slug];
            return (
              <button
                key={f.slug}
                type="button"
                onClick={() => { setSelected(f.slug); setShowNew(false); open(f.slug); }}
                className={
                  selected === f.slug && !showNew
                    ? "flex w-full flex-wrap items-center gap-2 rounded-lg border bg-primary/5 px-3 py-2 text-left text-sm"
                    : "flex w-full flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm hover:bg-muted/40"
                }
              >
                <BookOpen className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{researchListTitle(f, searchIndex[f.slug])}</span>
                {origin && origin.kind !== "author" ? <ResearchOriginBadge kind={origin.kind} /> : null}
                {origin && origin.mode !== "deep" ? <ResearchModeBadge mode={origin.mode} /> : null}
                {origin && origin.status !== "done" ? <Badge variant="outline">{t(`researchOrigin.status.${origin.status}`)}</Badge> : null}
                {origin?.snapshot ? <Badge variant="outline">{t("researchRun.snapshot")}</Badge> : null}
                {lastRunCosts[f.slug] !== undefined && (
                  <Badge variant="outline" className="shrink-0 font-mono">
                    {money.amount(lastRunCosts[f.slug], money.display)}
                  </Badge>
                )}
                <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground" />
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Right column: detail / new form ── */}
      <div className="min-w-0">
        {showNew ? (
          researcherState ? (
            <NewResearchForm
              key={deepenFrom?.path ?? "new"}
              book={book}
              token={token}
              branch={branch}
              bookLanguage={bookLanguage}
              structure={structure}
              onDone={handleNewDone}
              initialQuery={prefillQuery}
              initialDepth={prefillDepth}
              researchers={researcherState.researchers}
              bookLayer={researcherState.bookLayer}
              deepenFrom={deepenFrom}
            />
          ) : <div className="flex items-center justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : selectedFile && token ? (
          <ResearchDetail
            key={selectedFile.slug}
            file={selectedFile}
            book={book}
            token={token}
            branch={branch}
            bookLanguage={bookLanguage}
            onDelete={handleDeleted}
            onEntityCreated={() => { void reload(); }}
            onDeepen={handleDeepen}
            supersededBy={supersededBy}
          />
        ) : (
          <div className="rounded-2xl border border-dashed p-10 text-center text-sm text-muted-foreground">
            {t("research.noResearch")}
          </div>
        )}
      </div>
    </div>
  );
}
