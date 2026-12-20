import { Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Github, Loader2, Save, RotateCcw } from "lucide-react";
import { BookConflictError, chapterNumberFromSlug, DEFAULT_OPTIONS, FROZEN_EDITS_MODES, autopilotPresetSkeleton, effectivePublish, serverSupportsAuthorChoices, type AuthorChoiceMode, type AuthorChoiceStage, type AutopilotLiveOptions, type AutopilotOptions, type AutopilotPublishMode, type AutopilotState, type StartOptions } from "narrarium-engine";
import { Button } from "@/components/ui/button";
import { AuthorChoicesSetting } from "@/components/autopilot/config/AuthorChoicesSetting";
import { choiceModes } from "@/autopilot/authorChoicesModel";
import { useServerConnection } from "@/autopilot/serverConnection";
import { Switch } from "@/components/ui/switch";
import { ConfigOverview, type SynopsisOnlyOutcome } from "@/components/autopilot/config/ConfigOverview";
import { ConfigTabs, type ConfigTab } from "@/components/autopilot/config/ConfigTabs";
import { NumberField } from "@/components/autopilot/config/NumberField";
import { OperationNotice } from "@/components/autopilot/OperationNotice";
import { ResumeCard } from "@/components/autopilot/config/ResumeCard";
import type { useAutopilotActions } from "@/autopilot/useAutopilotActions";
import type { OutlineBriefOfBook } from "@/autopilot/useOutlineBrief";
import type { BookStructure } from "@/types/book";
import { bookStorageMode, type BookEntry } from "@/types/settings";
import { cn } from "@/lib/utils";
import { OUTLINE_BRIEF_FILE, parseOutlineBrief, serializeOutlineBrief } from "@/autopilot/outlineBrief";
import { browserOutlineSource } from "@/outline/outlineSource";
import { autoResumeOn, setAutoResume } from "@/autopilot/resume";
import { policyUpdate, readReviewForm, reviewFormOf, samePolicy, type ReviewForm } from "@/autopilot/reviewPolicy";
import type { ReviewCardHandle } from "@/components/autopilot/config/ReviewCard";
import { ExistingContentCard } from "@/components/autopilot/config/ExistingContentCard";
import { ExistingContentRun } from "@/components/autopilot/config/ExistingContentRun";
import { useRegisterPageSave } from "@/store/saveStore";
import "@/i18n/autopilotCallsSettings";

// The tab of the AI calls is a chunk of its own: nothing of it is loaded until the tab is drawn.
const AiCallsCard = lazy(() => import("@/components/autopilot/config/AiCallsCard"));
// So is the card of the review and the caps, with the estimate it shows when a value changes.
const ReviewCard = lazy(() => import("@/components/autopilot/config/ReviewCard"));
// «Pilot plan» (the six stages, their squads, where it stops): its code and its texts load when its tab is drawn.
const PilotPlanTab = lazy(() => import("@/components/autopilot/config/PilotPlanTab"));

type RunAction = ReturnType<typeof useAutopilotActions>["run"];

/** Where the book can be published, in the order the choice lists them: the most often first. */
const PUBLISH_MODES: readonly AutopilotPublishMode[] = ["step", "chapter", "off"];

/** The switches of the review: whether the run can change them while it goes on is said by `live`. */
const REVIEW_SWITCHES: Array<{ key: "readers" | "pauseAfterEachChapter"; live?: boolean }> = [
  { key: "readers" },
  { key: "pauseAfterEachChapter", live: true },
];

export interface SetupCardProps {
  book: BookEntry;
  state: AutopilotState | null;
  /** The autopilot runs (here or elsewhere): only what can change during a run can be changed. */
  running: boolean;
  /** Something holds the book: an action of the page, the live panel or another tab. */
  busy: boolean;
  /** The autopilot runs on a personal server, which resumes a run by itself after it restarts: the switch «Resume after a restart» is shown, and sent. */
  autoResume?: boolean;
  run: RunAction;
  /** The brief and the chapter entries of the Synopsis, read by the page: the overview shows them. */
  outline: OutlineBriefOfBook;
  /** The part of the configuration that is selected, and the choice of another one. */
  tab: string;
  onTab: (key: string) => void;
  /** The reset of the autopilot: the bar at the top and the danger zone take it, with the same confirmation. */
  onReset: () => void;
  /** The permanent rules, the profiles and the danger zone: the page draws them, the tabs hold them. */
  rules?: ReactNode;
  profiles: ReactNode;
  danger?: ReactNode;
  /** The working branch and the structure of the book: what the preview of the run reads the book's files and chapters from. Without the branch there is no preview. */
  branch?: string;
  structure?: BookStructure;
}

/**
 * The configuration of the autopilot, in tabs: the overview (the state, and the Synopsis' brief and chapters, read only), the review (what the review of the book
 * uses: the readers, the review policy and the budgets; the pause after every chapter; the frozen chapters; what exists), the pilot plan (the six stages and
 * their editorial squads: where the pilot is planned and started), the resume after a restart (for a book a personal server runs, and for a run in this browser),
 * publishing (on GitHub, every step, every chapter or never), the AI calls, the rules, the profiles and the danger zone. The options are saved with the bar at the top
 * («Salva»: `configure` while the autopilot is stopped, `updateOptions` for what can change during a run); «Azzera» is the reset. Nothing here starts the autopilot: the
 * pilot is started from the Autopilot page or from the Pilot plan tab.
 */
export function SetupCard({ book, state, running, busy, autoResume = false, run, outline, tab, onTab, onReset, rules, profiles, danger, branch, structure }: SetupCardProps) {
  const { t, i18n } = useTranslation();
  const github = bookStorageMode(book) === "github";
  const host = book.autopilotHost === "server" ? "server" : "browser";
  // «Resume by itself after a restart» of this browser: a choice of this device, on unless the author turned it off, saved at once.
  const [browserResume, setBrowserResume] = useState(() => autoResumeOn(book.id));
  useEffect(() => { setBrowserResume(autoResumeOn(book.id)); }, [book.id]);
  const fresh = !state;
  const initial = useMemo<AutopilotOptions>(() => state
    ? state.options
    : { ...DEFAULT_OPTIONS, syncAfterChapter: github, ...(book.startPreset ? autopilotPresetSkeleton(book.startPreset)?.options : {}) }, [state, github, book.startPreset]);
  const [options, setOptions] = useState<AutopilotOptions>(initial);
  // The review and the caps as the author types them: read when they are saved, as the engine reads them.
  const [review, setReview] = useState<ReviewForm>(() => reviewFormOf(initial));
  const [dirty, setDirty] = useState(false);
  const reviewCard = useRef<ReviewCardHandle>(null);
  useEffect(() => {
    if (dirty) return;
    setOptions(initial);
    setReview(reviewFormOf(initial));
  }, [initial, dirty]);

  // Nothing is saved before the Synopsis is read: the state keeps the brief the file has.
  const ready = outline.loaded && outline.readable;
  // A book with no chapter entries and no plan has nothing to write: the overview says why.
  const noChapters = ready && outline.lastChapter === 0 && !(state?.plan?.chapters.length);

  const patchOptions = (patch: Partial<AutopilotOptions>) => { setOptions((current) => ({ ...current, ...patch })); setDirty(true); };
  const existingChapters = useMemo(() => (structure?.chapters ?? []).map((entry) => ({ number: chapterNumberFromSlug(entry.slug) ?? 0, title: entry.title })).filter((entry) => entry.number > 0), [structure]);
  const reviewChange = (next: ReviewForm) => { setReview(next); setDirty(true); };
  const reviewReading = readReviewForm(review);
  // The policy changed when it is not the one the state has.
  const policyChanged = !samePolicy(reviewReading.policy, initial.review);
  // While a run goes on, only where the book is published, the pause after every chapter, the frozen chapters and the resume after a restart can change.
  const locked = running || busy;
  const liveLocked = busy;
  // Asked every time unless the author chose otherwise: a state written before the option existed has none.
  const frozenEdits = options.frozenEdits ?? "ask";
  // What the host does when the author has not chosen: a server publishes after every step, this browser as the older switch says.
  const publish = effectivePublish(options, host === "server" ? "step" : undefined);
  // «Resume after a restart»: off unless the author turned it on, and sent only for a book a personal server runs.
  const resumeOn = options.resumeAfterRestart === true;
  // A personal server that does not announce `author-choices` ignores the option: the setting is shown disabled, and it is never sent to it (a server whose capabilities are not known yet is not asked).
  const serverInfo = useServerConnection().info;
  const choicesUnsupported = host === "server" && !serverSupportsAuthorChoices(serverInfo);
  const choices = choiceModes(options);
  const initialChoices = choiceModes(initial);
  const choicesChanged = !choicesUnsupported && (Object.keys(choices) as AuthorChoiceStage[]).some((stage) => choices[stage] !== initialChoices[stage]);
  const setChoice = (stage: AuthorChoiceStage, mode: AuthorChoiceMode) => patchOptions({ authorChoices: { ...choices, [stage]: mode } });
  const resumeChanged = autoResume && resumeOn !== (initial.resumeAfterRestart === true);

  /** The settings that can change during a run, as far as the author changed them. */
  const liveChanges = (): AutopilotLiveOptions => ({
    ...(options.publishEvery !== undefined && options.publishEvery !== initial.publishEvery ? { publishEvery: options.publishEvery } : {}),
    ...(options.pauseAfterEachChapter !== initial.pauseAfterEachChapter ? { pauseAfterEachChapter: options.pauseAfterEachChapter } : {}),
    ...(options.frozenEdits !== undefined && options.frozenEdits !== initial.frozenEdits ? { frozenEdits: options.frozenEdits } : {}),
    ...(resumeChanged ? { resumeAfterRestart: resumeOn } : {}),
    ...(choicesChanged ? { authorChoices: choices } : {}),
  });

  /** The options with «Resume after a restart» as the switch says, `true` or `false`, for a book a personal server runs and for no other host. */
  const sentOptions = (): StartOptions["options"] => {
    const { resumeAfterRestart: _resume, review: _review, authorChoices: _choices, ...rest } = options;
    const plain = choicesUnsupported || (!choicesChanged && !options.authorChoices) ? rest : { ...rest, authorChoices: choices };
    // The caps as the review card says them, and the policy only when it changed (field by field: a value left blank goes back to the director's).
    const capped = { ...plain, budgetLimit: reviewReading.budgetLimit, budgetTokens: reviewReading.budgetTokens, ...(policyChanged ? { review: policyUpdate(reviewReading.policy, initial.review) } : {}) };
    return autoResume ? { ...capped, resumeAfterRestart: resumeOn } : capped;
  };

  /** Whether the review and the caps can be sent as they are; when they cannot, the card shows what is wrong and takes the focus there. */
  const reviewReady = (): boolean => {
    if (reviewReading.valid) return true;
    if (tab !== "review") onTab("review");
    // The card is drawn once its tab is: what is wrong is shown, and the focus goes to the first field with a problem.
    window.setTimeout(() => reviewCard.current?.showProblems(), 0);
    return false;
  };

  const save = async (): Promise<boolean> => {
    if (!running && !ready) return false;
    if (!running && !reviewReady()) return false;
    const changes = liveChanges();
    // During a run only the settings that can change are sent, and nothing when they are as they were (a server refuses an empty change).
    if (running && Object.keys(changes).length === 0) {
      setDirty(false);
      return true;
    }
    const action = running
      ? run("options", (runtime, id) => runtime.updateOptions(id, changes), t("autopilot.setup.saved"))
      : run("configure", (runtime, id) => runtime.configure(id, { options: sentOptions() }), t("autopilot.setup.saved"));
    const ok = await action;
    if (ok) setDirty(false);
    return ok;
  };
  useRegisterPageSave({ dirty, onSave: save });

  const [callsOpened, setCallsOpened] = useState(tab === "calls");
  useEffect(() => { if (tab === "calls") setCallsOpened(true); }, [tab]);
  // «Use my Synopsis only» (#125): the brief's chapter-by-chapter plot is emptied, expecting the file as it was read, so that the entries of the Synopsis are the one source.
  const synopsisOnly = async (): Promise<SynopsisOnlyOutcome> => {
    if (branch === undefined) return "failed";
    const source = browserOutlineSource(book, branch);
    try {
      const file = (await source.files()).find((entry) => entry.path === OUTLINE_BRIEF_FILE);
      const reading = file ? parseOutlineBrief(file.content, file.hash) : null;
      if (!file || !reading || reading.unreadable) return "failed";
      await source.commit([{ path: OUTLINE_BRIEF_FILE, content: serializeOutlineBrief({ ...reading.brief, synopsis: "" }, reading.frontmatter), expectedHash: file.hash }], "Outline: use the Synopsis only, without the plot of the brief");
      return "saved";
    } catch (error) {
      return error instanceof BookConflictError ? "conflict" : "failed";
    } finally {
      outline.reload();
    }
  };
  const tabs: ConfigTab[] = [
    {
      key: "overview",
      label: t("autopilot.config.tabs.overview"),
      panel: (
        <ConfigOverview
          bookId={book.id}
          state={state}
          fresh={fresh}
          brief={outline.brief}
          chapters={outline.chapters}
          readable={outline.readable}
          loaded={outline.loaded}
          lastChapter={outline.lastChapter}
          noChapters={noChapters}
          onSynopsisOnly={synopsisOnly}
        />
      ),
    },
    {
      key: "review",
      label: t("autopilot.config.tabs.review"),
      panel: (
        <div className="space-y-5">
          <div className="space-y-2">
            {REVIEW_SWITCHES.map(({ key, live }) => (
              <label key={key} className="flex items-center justify-between gap-3 text-sm">
                <span>{t(`autopilot.setup.${key}`)}</span>
                <Switch checked={Boolean(options[key])} disabled={live ? liveLocked : locked} onCheckedChange={(checked) => patchOptions({ [key]: checked })} />
              </label>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <NumberField id="autopilot-readers" label={t("autopilot.setup.maxReaders")} value={options.maxReaders} min={1} max={20} disabled={locked} onChange={(value) => patchOptions({ maxReaders: value })} />
          </div>
          <Suspense fallback={<p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("autopilot.current.loading")}</p>}>
            <ReviewCard
              ref={reviewCard}
              book={book}
              form={review}
              onChange={reviewChange}
              locked={locked}
              readers={options.readers}
              spent={state?.stats?.cost ?? 0}
              spentCurrency={state?.stats?.currency}
              estimate={{ structure, state, options }}
            />
          </Suspense>
          <fieldset className="space-y-2 pt-1" disabled={liveLocked} aria-describedby="autopilot-frozen-edits-hint">
            <legend className="text-sm font-medium">{t("autopilot.config.frozenEdits.title")}</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {FROZEN_EDITS_MODES.map((mode) => (
                <div key={mode} className={cn("rounded-lg border p-2 transition", frozenEdits === mode ? "border-primary/60 bg-primary/5" : "hover:bg-muted/40")}>
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
                    <input type="radio" name="autopilot-frozen-edits" className="h-4 w-4 accent-primary" value={mode} checked={frozenEdits === mode} aria-describedby={`autopilot-frozen-edits-${mode}`} onChange={() => patchOptions({ frozenEdits: mode })} />
                    {t(`autopilot.config.frozenEdits.${mode}`)}
                  </label>
                  <p id={`autopilot-frozen-edits-${mode}`} className="mt-1 text-xs text-muted-foreground">{t(`autopilot.config.frozenEdits.${mode}Help`)}</p>
                </div>
              ))}
            </div>
            <p id="autopilot-frozen-edits-hint" className="text-xs text-muted-foreground">{t("autopilot.config.frozenEdits.hint")}</p>
          </fieldset>
          <AuthorChoicesSetting value={choices} onChange={setChoice} disabled={liveLocked} unsupported={choicesUnsupported} />
          <ExistingContentCard value={options.existing} onChange={(existing) => patchOptions({ existing })} disabled={locked} chapters={existingChapters} />
          <ExistingContentRun book={book} branch={branch} structure={structure} policy={options.existing} language={structure?.language ?? i18n.resolvedLanguage ?? i18n.language} disabled={locked} />
        </div>
      ),
    },
    {
      key: "pilot",
      label: t("autopilot.config.tabs.pilot"),
      panel: tab === "pilot" ? (
        <Suspense fallback={<p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("autopilot.current.loading")}</p>}>
          <PilotPlanTab bookId={book.id} existing={options.existing} />
        </Suspense>
      ) : null,
    },
    {
      key: "resume",
      label: t("autopilot.config.tabs.resume"),
      panel: (
        <ResumeCard
          locked={liveLocked}
          autoResume={autoResume ? { on: resumeOn, onChange: (on) => patchOptions({ resumeAfterRestart: on }) } : undefined}
          browserResume={host === "browser" ? { on: browserResume, onChange: (on) => { setAutoResume(book.id, on); setBrowserResume(on); } } : undefined}
        />
      ),
    },
    {
      key: "publishing",
      label: t("autopilot.config.tabs.publishing"),
      panel: github ? (
        <fieldset className="space-y-2" disabled={liveLocked} aria-describedby="autopilot-publish-hint">
          <legend className="text-sm font-medium">{t("autopilot.quick.publish.heading")}</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {PUBLISH_MODES.map((mode) => (
              <label key={mode} className={cn("flex cursor-pointer items-center gap-2 rounded-lg border p-2 text-sm transition", publish === mode ? "border-primary/60 bg-primary/5" : "hover:bg-muted/40")}>
                <input type="radio" name="autopilot-publish" className="h-4 w-4 accent-primary" value={mode} checked={publish === mode} onChange={() => patchOptions({ publishEvery: mode, syncAfterChapter: mode !== "off" })} />
                {t(`autopilot.quick.publish.choice.${mode}`)}
              </label>
            ))}
          </div>
          <p id="autopilot-publish-hint" className="text-xs text-muted-foreground">{t("autopilot.quick.publish.applies")}</p>
        </fieldset>
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Github className="h-4 w-4" aria-hidden="true" />{t("autopilot.config.publishLocal")}</p>
      ),
    },
  ];
  // It checks the connection of the place it copies to: that is done when the tab is first opened, not on every visit to the settings.
  tabs.push({ key: "calls", label: t("autopilot.callsSettings.tab"), panel: callsOpened ? <Suspense fallback={<Loader2 className="h-4 w-4 animate-spin" aria-label={t("autopilot.current.loading")} />}><AiCallsCard book={book} /></Suspense> : null });
  if (rules) tabs.push({ key: "rules", label: t("autopilot.config.tabs.rules"), panel: rules });
  tabs.push({ key: "profiles", label: t("autopilot.config.tabs.profiles"), panel: profiles });
  if (danger) tabs.push({ key: "danger", label: t("autopilot.config.tabs.danger"), panel: danger });

  return (
    <div className="space-y-5">
      <div data-autopilot-bar className="sticky top-0 z-20 -mx-1 flex flex-wrap items-center justify-between gap-2 border-b bg-background/95 px-1 py-2 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={busy || !dirty || (!running && !ready)} onClick={() => void save()}>
            <Save className="h-4 w-4" aria-hidden="true" />{t("autopilot.setup.save")}
          </Button>
          {state && !running && (
            <Button variant="outline" disabled={busy} onClick={onReset}>
              <RotateCcw className="h-4 w-4" aria-hidden="true" />{t("autopilot.actions.reset")}
            </Button>
          )}
        </div>
        {dirty && <span className="text-xs font-medium text-muted-foreground">{t("autopilot.config.unsaved")}</span>}
      </div>

      <ConfigTabs label={t("autopilot.config.tabsLabel")} tabs={tabs} selected={tab} onSelect={onTab} />

      <div data-autopilot-start className="space-y-2">
        <OperationNotice bookId={book.id} />
      </div>
    </div>
  );
}
