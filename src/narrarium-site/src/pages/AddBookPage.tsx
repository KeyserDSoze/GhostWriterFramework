import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Loader2, Plus, HardDrive } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSettingsStore } from "@/store/settingsStore";
import { useSettings } from "@/drive/useSettings";
import { BookRepositoryError, classifyTokenKind, createCompleteBookRepository, deleteEmptyBookRepository, isBookRepositoryError, type BookRepositoryProgress, type CreateCompleteBookRepositoryResult } from "@/github/bookRepository";
import { defaultGitHubRepositoryChoices, ownerOf, preflightLogin, useGitHubPreflight, type GitHubRepositoryChoices } from "@/components/book/GitHubRepositoryPanel";
import { GitHubRepositoryPicker } from "@/components/book/GitHubRepositoryPicker";
import { credentialCacheKey, decisionAction, type RepositoryDecision } from "@/github/repositoryPickerModel";
import { useConnectionStore } from "@/account/connectionStore";
import { GitHubCreateFailure, GitHubCreateProgress, GitHubCreateResult } from "@/components/book/GitHubRepositoryOutcome";
import { useProtectedReaderSetup } from "@/components/book/useProtectedReaderSetup";
import "@/i18n/githubCreateBook";
import { type BookEntry } from "@/types/settings";
import { defaultRepositoryName } from "@/narrarium/bookScaffold";
import { StartSizePicker } from "@/components/book/StartSizePicker";
import { presetOutlineFiles } from "@/autopilot/outlineBrief";
import type { AutopilotPresetId } from "narrarium-engine";
import "@/i18n/saga";
import { NewSagaForm } from "@/components/saga/NewSagaForm";
import { libraryProjects, projectKeyOf, projectPageHref } from "@/project/projectCatalog";
import { addBookToProject, browserProjectPorts, createProject, entriesForPlan, planNewProject, type ProjectEntryBase, type ProjectOutcome } from "@/project/projectActions";
import { ProjectConnectError, connectToLibrary, entriesForRepository, fetchRepositoryProject } from "@/project/projectConnect";
import "@/i18n/project";
import "@/i18n/addBook";

export function AddBookPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { settings } = useSettingsStore();
  const { save } = useSettings();
  const { patchSettings } = useSettingsStore();
  // `?kind=saga` creates a saga (a project with a saga); `?project=<id>` adds the book to that project, in the saga `?saga=<entry id>` when it has one.
  const [searchParams] = useSearchParams();
  const projects = libraryProjects(settings.books);
  const requestedSaga = settings.books.find((entry) => entry.id === searchParams.get("saga") && entry.kind === "saga");
  const requestedProject = searchParams.get("project") ?? (requestedSaga?.root ? requestedSaga.projectId ?? requestedSaga.id : null);
  const [destination, setDestination] = useState<"new" | "existing">(() => (requestedProject && projects.some((project) => project.projectId === requestedProject) ? "existing" : "new"));
  const [projectChoice, setProjectChoice] = useState(() => (requestedProject && projects.some((project) => project.projectId === requestedProject) ? requestedProject : projects[0]?.projectId ?? ""));
  const [sagaChoice, setSagaChoice] = useState(() => requestedSaga?.bookUid ?? "none");
  const [addedToProject, setAddedToProject] = useState<{ title: string; project: string; bookId: string } | null>(null);

  // Token selection: "default", "custom" (inline per-book PAT), or index of extraGitHubTokens
  const [selectedToken, setSelectedToken] = useState("default");
  const [customToken, setCustomToken] = useState("");
  const [customTokenLabel, setCustomTokenLabel] = useState("");
  const [newBookTitle, setNewBookTitle] = useState("");
  const [decision, setDecision] = useState<RepositoryDecision | null>(null);
  const [repoChoices, setRepoChoices] = useState<GitHubRepositoryChoices>(defaultGitHubRepositoryChoices);
  const [progress, setProgress] = useState<BookRepositoryProgress | null>(null);
  const [failure, setFailure] = useState<BookRepositoryError | null>(null);
  const [created, setCreated] = useState<{ result: CreateCompleteBookRepositoryResult; bookId: string } | null>(null);
  const failureOwner = useRef("");
  const [storageMode, setStorageMode] = useState<"local-only" | "github">("local-only");
  const [creatingRepo, setCreatingRepo] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  // The size a new book starts from: its words per scene, its review settings and one empty chapter entry per chapter. Nothing for none.
  const [startSize, setStartSize] = useState<AutopilotPresetId | null>(null);

  const connection = useConnectionStore((state) => state.configuration.github);
  // Without a token of its own to pick, the GitHub connection (the app, or a token connected in Settings) is the one to use.
  useEffect(() => {
    if (selectedToken === "default" && !settings.defaultGitHubToken && connection?.token) setSelectedToken("connection");
  }, [selectedToken, settings.defaultGitHubToken, connection?.token]);

  const activeToken =
    selectedToken === "connection"
      ? connection?.token ?? ""
      : selectedToken === "default"
        ? settings.defaultGitHubToken
        : selectedToken === "custom"
          ? customToken.trim()
          : settings.extraGitHubTokens[Number(selectedToken)]?.token ?? "";
  const readerSetup = useProtectedReaderSetup(activeToken);
  const activeApp = selectedToken === "connection" ? connection?.credentialKind === "app" : classifyTokenKind(activeToken) === "app";
  const cacheKey = credentialCacheKey({ app: activeApp, login: selectedToken === "connection" ? connection?.identity?.username : undefined, token: activeToken });

  const preflight = useGitHubPreflight(storageMode === "github" ? activeToken || undefined : undefined);

  /** What every entry of a repository made or connected here shares: where it is and the credential the person picked on this page. */
  function entryBase(input: { owner: string; repo: string; activeBranch?: string }): ProjectEntryBase {
    const usingCustom = selectedToken === "custom";
    const usingConnection = selectedToken === "connection";
    return {
      owner: input.owner,
      repo: input.repo,
      tokenIndex: selectedToken === "default" || usingCustom || usingConnection ? null : Number(selectedToken),
      ...(usingCustom ? { bookToken: customToken.trim(), bookTokenLabel: customTokenLabel.trim() || `${input.repo} PAT` } : {}),
      ...(usingConnection ? { useGitHubConnection: true } : {}),
      ...(input.activeBranch ? { activeBranch: input.activeBranch } : {}),
    };
  }

  /**
   * A repository that is a Narrarium project is added as it is: nothing in it is written. Every book and saga its `project.md` lists gets an entry that shares the
   * repository; a repository of the old layout (a book at its root, no `project.md`) is one entry, as it always was.
   */
  async function addExistingBook(repository: { owner: string; name: string; defaultBranch?: string }) {
    setCreatingRepo(true);
    setCreateError(null);
    try {
      const base = entryBase({ owner: repository.owner, repo: repository.name });
      const found = await fetchRepositoryProject({ token: activeToken, owner: repository.owner, repo: repository.name, branch: repository.defaultBranch ?? "main" });
      const now = new Date();
      const entries: BookEntry[] = entriesForRepository(found, { name: repository.name }, base, { newId: () => crypto.randomUUID(), now });
      // A repository the library has already is one working copy: only what it lacks is added, to the project that owns it.
      const { added, existing } = connectToLibrary(settings.books, entries);
      if (added.length) {
        patchSettings({ books: [...settings.books, ...added] });
        await save();
      }
      const shown = [...existing, ...added];
      navigate(shown.length === 1 || !found.manifest ? `/app/books/${shown[0].id}` : projectPageHref(projectKeyOf(shown[0])));
    } catch (err) {
      setCreateError(err instanceof ProjectConnectError ? t("project.connect.unusable", { reason: err.problems.join("; ") }) : String(err));
    } finally {
      setCreatingRepo(false);
    }
  }

  /** A new book in a project the library already has: one commit in the project's working copy, no repository is made. */
  async function handleAddToProject() {
    const title = newBookTitle.trim();
    const project = projects.find((candidate) => candidate.projectId === projectChoice);
    if (!title || !project) return;
    setCreateError(null);
    setAddedToProject(null);
    setCreatingRepo(true);
    try {
      const outcome: ProjectOutcome = await addBookToProject(browserProjectPorts({ save }), project.owner, {
        title,
        language: settings.ui.language,
        ...(sagaChoice !== "none" && project.sagas.some((saga) => saga.bookUid === sagaChoice) ? { sagaUid: sagaChoice } : {}),
        ...(startSize ? { startPreset: startSize, startFiles: presetOutlineFiles(startSize) } : {}),
      });
      if (outcome.status === "done") {
        setAddedToProject({ title, project: project.title, bookId: outcome.entries[0].id });
        if (outcome.warning) setCreateError(t("project.add.libraryNotSaved", { reason: outcome.warning }));
        setNewBookTitle("");
      } else if (outcome.status === "conflict") setCreateError(t("project.add.conflict"));
      else if (outcome.status === "failed") setCreateError(t("project.add.failed", { reason: outcome.detail }));
      else setCreateError(outcome.reason === "working-copy-missing" ? t("project.add.notHere") : t("project.add.refused", { reason: outcome.detail ?? outcome.reason }));
    } catch (err) {
      setCreateError(String(err));
    } finally {
      setCreatingRepo(false);
    }
  }

  async function handleCreateNewBook(retry = false) {
    if (destination === "existing") { await handleAddToProject(); return; }
    const title = newBookTitle.trim();
    const github = storageMode === "github";
    if (github && (!activeToken || !decision?.ready)) return;
    // A repository that is a project already needs no title: it is added as it is.
    if (github && decision?.outcome?.kind === "connect-book" && decision.repository) { await addExistingBook(decision.repository); return; }
    if (!title) return;
    const repoName = decision?.name ?? "";
    setCreateError(null);
    setFailure(null);
    setCreatingRepo(true);
    try {
      // A new book is a new project with one book in it: `project.md`, the book in `books/book_001`, the tooling once at the root.
      const books = [{ title, startPreset: startSize ?? undefined, startFiles: startSize ? presetOutlineFiles(startSize) : undefined }];
      if (storageMode === "local-only") {
        const created = await createProject(browserProjectPorts({ save }), { storage: "local-only", title, language: settings.ui.language, books });
        if (created.warning) {
          // The book is made on this device; the library is saved with the next save. Stay, say so and offer the book.
          setCreateError(t("project.add.libraryNotSaved", { reason: created.warning }));
          setAddedToProject({ title, project: title, bookId: created.entries[0].id });
          setNewBookTitle("");
          return;
        }
        navigate(`/app/books/${created.entries[0].id}`);
        return;
      }
      // A repository that is there is filled (empty) or replaced (when the person said so); a new one is made with what was chosen.
      const existingTarget = decision?.mode === "existing" ? decision : null;
      failureOwner.current = existingTarget?.owner ?? ownerOf(repoChoices) ?? "";
      setProgress({ step: "repository" });
      // The template is a chunk of its own (about 400 KB): it is fetched here, when a repository is made, and by no other page.
      const { loadBookTemplate } = await import("@/narrarium/bookTemplate");
      const plan = planNewProject(await loadBookTemplate(), { title, language: settings.ui.language, books }, new Date());
      if (plan.problems.length) throw new Error(plan.problems.join("; "));
      const result = await createCompleteBookRepository({
        token: activeToken,
        owner: existingTarget ? existingTarget.owner : ownerOf(repoChoices),
        name: repoName,
        description: `Narrarium book: ${title}`,
        visibility: repoChoices.visibility,
        files: plan.files,
        existing: existingTarget ? (existingTarget.overwrite ? "overwrite" : "empty") : retry ? "empty" : "error",
        pages: !existingTarget && repoChoices.pages ? "enable" : "skip",
        // A protected reader: the first password is put in place before the workflow lands, so that the first publication already asks for it.
        beforeWorkflow: !existingTarget && repoChoices.pages ? readerSetup.step(repoChoices) : undefined,
        onProgress: setProgress,
      });
      readerSetup.settle(result);
      const entries = entriesForPlan(plan.entities, entryBase({ owner: result.owner, repo: result.repo, activeBranch: result.defaultBranch }), { projectTitle: plan.manifest.title, newId: () => crypto.randomUUID(), now: new Date() });
      patchSettings({ books: [...settings.books, ...entries] });
      setCreated({ result, bookId: entries[0].id });
      await save();
    } catch (err) {
      if (storageMode === "github") setFailure(isBookRepositoryError(err) ? err : new BookRepositoryError(err instanceof TypeError ? "network" : "unknown", { cause: err }));
      else setCreateError(String(err));
    } finally {
      setCreatingRepo(false);
      setProgress(null);
    }
  }

  const connectsBook = destination === "new" && storageMode === "github" && decision?.outcome?.kind === "connect-book";
  const action = decision ? decisionAction(decision) : "create";
  const submitDisabled = creatingRepo || (destination === "existing" ? !newBookTitle.trim() || !projectChoice : storageMode === "local-only" ? !newBookTitle.trim() : !activeToken || !decision?.ready || (!connectsBook && !newBookTitle.trim()));

  async function handleDeleteEmptyRepository() {
    const empty = failure?.repository;
    if (!empty) return;
    await deleteEmptyBookRepository({ token: activeToken, owner: empty.owner, repo: empty.repo, defaultBranch: empty.defaultBranch });
  }

  const noDefaultToken = !settings.defaultGitHubToken && selectedToken === "default";

  if (searchParams.get("kind") === "saga") return <NewSagaForm />;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("addBook.title")}</h1>
        <p className="text-muted-foreground">
          {t("addBook.subtitle")}
        </p>
      </div>

      {projects.length > 0 && (
        <fieldset className="grid gap-2">
          <legend className="text-sm font-medium">{t("project.add.destination.label")}</legend>
          <div className="flex flex-col gap-2 sm:flex-row" role="radiogroup" aria-label={t("project.add.destination.label")}>
            {(["new", "existing"] as const).map((value) => (
              <label key={value} className={`flex min-h-11 flex-1 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${destination === value ? "border-primary bg-primary/5" : "border-layer"}`}>
                <input type="radio" name="add-book-destination" className="h-4 w-4" checked={destination === value} onChange={() => { setDestination(value); setCreateError(null); setAddedToProject(null); }} />
                {t(`project.add.destination.${value}`)}
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{t(destination === "new" ? "project.add.destination.newHint" : "project.add.destination.existingHint")}</p>
        </fieldset>
      )}

      {destination === "new" && storageMode === "github" && noDefaultToken && (
        <Alert variant="destructive">
          <AlertDescription>
            {t("addBook.noDefaultToken")}{" "}
            <Link className="underline" to="/app/settings">
              {t("addBook.goToSettings")}
            </Link>{" "}
            {t("addBook.toAddOne")}
          </AlertDescription>
        </Alert>
      )}

      {destination === "new" && <div className="grid gap-2 sm:max-w-xs">
        <Label>{settings.ui.language === "it" ? "Archiviazione" : "Storage"}</Label>
        <Select value={storageMode} onValueChange={(value) => setStorageMode(value as "local-only" | "github")}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="local-only">{settings.ui.language === "it" ? "Solo questo dispositivo" : "This device only"}</SelectItem><SelectItem value="github">GitHub</SelectItem></SelectContent>
        </Select>
      </div>}

      {/* Token picker */}
      {destination === "new" && storageMode === "github" && <div className="grid gap-2">
        <Label>{t("addBook.tokenToUse")}</Label>
        <Select value={selectedToken} onValueChange={setSelectedToken}>
          <SelectTrigger className="w-full sm:max-w-xs">
            <SelectValue placeholder={t("addBook.selectToken")} />
          </SelectTrigger>
          <SelectContent>
            {connection?.token && <SelectItem value="connection">{t("github.picker.tokenConnection", { account: connection.identity?.username ?? "GitHub" })}</SelectItem>}
            <SelectItem value="default">
              {t("addBook.defaultToken")}
              {settings.defaultGitHubToken
                ? ` (…${settings.defaultGitHubToken.slice(-4)})`
                : t("addBook.notSet")}
            </SelectItem>
            {settings.extraGitHubTokens.map((t, i) => (
              <SelectItem key={i} value={String(i)}>
                {t.label} (…{t.token.slice(-4)})
              </SelectItem>
            ))}
            <SelectItem value="custom">{t("addBook.dedicatedPat")}</SelectItem>
          </SelectContent>
        </Select>

        {selectedToken === "custom" && (
          <div className="mt-2 grid gap-2 rounded-lg border border-dashed p-3">
            <p className="text-xs text-muted-foreground">
              {t("addBook.dedicatedHint")}
            </p>
            <div className="grid gap-2 sm:grid-cols-[1fr_2fr]">
              <Input
                placeholder={t("addBook.labelOptional")}
                value={customTokenLabel}
                onChange={(e) => setCustomTokenLabel(e.target.value)}
              />
              <Input
                type="password"
                placeholder="github_pat_…"
                value={customToken}
                onChange={(e) => setCustomToken(e.target.value)}
                autoComplete="off"
              />
            </div>
          </div>
        )}
      </div>}

      {addedToProject && (
        <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm">
          <span>{t("project.add.added", { book: addedToProject.title, project: addedToProject.project })}</span>
          <Link to={`/app/books/${addedToProject.bookId}`} className="font-medium underline underline-offset-4">{t("project.add.openBook")}</Link>
        </div>
      )}

      {created ? <GitHubCreateResult result={created.result} onOpenBook={() => navigate(`/app/books/${created.bookId}`)} reader={readerSetup.view(created.result, (next) => setCreated({ ...created, result: next }))} /> : <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Plus className="h-5 w-5" />{destination === "existing" ? t("project.add.cardTitle") : t("addBook.createNew")}</CardTitle>
          <CardDescription>{destination === "existing" ? t("project.add.cardDescription") : t("addBook.createNewDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-2 sm:max-w-md">
            <Label htmlFor="add-book-title">{t("addBook.bookTitle")}</Label>
            <Input id="add-book-title" value={newBookTitle} onChange={(e) => setNewBookTitle(e.target.value)} placeholder={t("addBook.bookTitlePlaceholder")} />
          </div>
          {destination === "existing" && (
            <div className="grid gap-3 sm:max-w-md">
              <div className="grid gap-2">
                <Label htmlFor="add-book-project">{t("project.add.project.label")}</Label>
                <Select value={projectChoice} onValueChange={(value) => { setProjectChoice(value); setSagaChoice("none"); }}>
                  <SelectTrigger id="add-book-project" className="[@media(pointer:coarse)]:h-11"><SelectValue placeholder={t("project.add.project.placeholder")} /></SelectTrigger>
                  <SelectContent>{projects.map((project) => <SelectItem key={project.projectId} value={project.projectId}>{project.title}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              {(projects.find((project) => project.projectId === projectChoice)?.sagas.length ?? 0) > 0 && (
                <div className="grid gap-2">
                  <Label htmlFor="add-book-saga">{t("project.add.saga.label")}</Label>
                  <Select value={sagaChoice} onValueChange={setSagaChoice}>
                    <SelectTrigger id="add-book-saga" className="[@media(pointer:coarse)]:h-11"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t("project.add.saga.none")}</SelectItem>
                      {projects.find((project) => project.projectId === projectChoice)?.sagas.filter((saga) => saga.bookUid).map((saga) => <SelectItem key={saga.id} value={saga.bookUid as string}>{saga.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          )}
          {!connectsBook && <StartSizePicker value={startSize} onChange={setStartSize} />}
          {destination === "new" && storageMode === "github" && (
            <GitHubRepositoryPicker
              context="add"
              token={activeToken}
              app={activeApp}
              login={selectedToken === "connection" ? connection?.identity?.username : undefined}
              cacheKey={cacheKey}
              defaultName={defaultRepositoryName(newBookTitle)}
              choices={repoChoices}
              onChoicesChange={setRepoChoices}
              preflight={preflight}
              books={settings.books}
              disabled={creatingRepo}
              onDecision={setDecision}
            />
          )}
          {createError && <Alert variant="destructive"><AlertDescription>{createError}</AlertDescription></Alert>}
          {destination === "new" && storageMode === "github" && <GitHubCreateProgress progress={progress} busy={creatingRepo} />}
          {failure && <GitHubCreateFailure error={failure} owner={failureOwner.current} accountLogin={preflightLogin(preflight)} repo={decision?.name ?? ""} busy={creatingRepo} onRetry={() => void handleCreateNewBook(true)} onDelete={handleDeleteEmptyRepository} />}
          <Button className="w-full sm:w-fit [@media(pointer:coarse)]:h-11" onClick={() => void handleCreateNewBook()} disabled={submitDisabled}>
            {creatingRepo ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : destination === "new" && storageMode === "local-only" ? <HardDrive className="mr-2 h-4 w-4" /> : <Plus className="mr-2 h-4 w-4" />}
            {creatingRepo ? t("addBook.creatingRepo") : destination === "existing" ? t("project.add.submit") : storageMode === "local-only" ? (settings.ui.language === "it" ? "Crea libro locale" : "Create local book") : action === "create" ? t("addBook.createRepo") : t(`github.picker.action.${action}`)}
          </Button>
        </CardContent>
      </Card>}

    </div>
  );
}
