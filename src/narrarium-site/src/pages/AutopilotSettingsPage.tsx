import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CircleHelp, Loader2, Plane, RotateCcw, SlidersHorizontal, XCircle } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { BookPageHeader } from "@/components/book/BookPageHeader";
import { DangerZone } from "@/components/autopilot/config/DangerZone";
import { ProfilesUsed } from "@/components/autopilot/config/ProfilesUsed";
import { RulesEditor } from "@/components/autopilot/config/RulesEditor";
import { SetupCard } from "@/components/autopilot/config/SetupCard";
import { tabOfHash } from "@/components/autopilot/config/ConfigTabs";
import { useAutopilotRefresh, useBookAutopilotView } from "@/autopilot/hooks";
import { useOutlineBriefOf } from "@/autopilot/useOutlineBrief";
import { autopilotLiveHref } from "@/autopilot/pageRoute";
import { retryWaitOf } from "@/autopilot/retry";
import { questionHeading } from "@/autopilot/format";
import { useAutopilotActions } from "@/autopilot/useAutopilotActions";
import { useAutopilotControl } from "@/autopilot/useAutopilotControl";
import { useBookStructure } from "@/hooks/useBookStructure";
import { useScrollToHash } from "@/hooks/useScrollToHash";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { useSettingsStore } from "@/store/settingsStore";

/**
 * The configuration of a book's autopilot, in tabs: the overview (the state, and what the Scaletta says of the book, read only), the review, the retries,
 * publishing, the permanent rules, the profiles it follows and the danger zone. The bar at the top saves and resets; the button at the end starts the
 * autopilot and opens the live page, which shows what is happening.
 */
export function AutopilotSettingsPage() {
  const { bookId } = useParams<{ bookId: string }>();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const settings = useSettingsStore((store) => store.settings);
  const { branch, ready } = useWorkingBranch(bookId);
  const { book, structure, error, reload } = useBookStructure(bookId);
  const view = useBookAutopilotView(bookId);
  const { busy, run } = useAutopilotActions(bookId);
  const location = useLocation();
  const host = book?.autopilotHost === "server" ? "server" : "browser";
  const canRefresh = Boolean(book && (host === "server" || (structure && ready)));
  useAutopilotRefresh(bookId, canRefresh, `${host}:${branch}`);
  const { summary, running } = useAutopilotControl(bookId);
  const outline = useOutlineBriefOf(book, ready ? branch : undefined);
  const [tab, setTab] = useState(() => tabOfHash(location.hash) ?? "overview");
  useEffect(() => {
    const next = tabOfHash(location.hash);
    if (next) setTab(next);
  }, [location.hash, location.key]);

  const snapshot = view.snapshot;
  const loaded = Boolean(snapshot || view.error);
  const state = snapshot?.state ?? null;
  const noAi = host === "browser" && settings.aiIntegrations.length === 0;
  // A link to a part of the page (the estimate, the rules) is followed once the page is drawn: the tab that holds it is shown by then.
  useScrollToHash(loaded, tab);

  if (error && !structure && host === "browser") return <BookStructureErrorAlert error={error} reload={reload} />;
  if (!book || !bookId) return <Alert variant="destructive"><AlertDescription>{t("bookPage.notFound")}</AlertDescription></Alert>;

  const liveHref = autopilotLiveHref(bookId);
  const reset = () => { if (window.confirm(t("autopilot.actions.resetConfirm"))) void run("reset", (runtime, id) => runtime.reset(id)); };
  // «Resume after a restart» is the personal server's own: it is offered for every book a personal server runs.
  const autoResume = host === "server";
  const waitingLong = Boolean(retryWaitOf(summary)?.long);
  const asking = Boolean(summary?.question);

  return (
    <div className="min-w-0 space-y-5" data-copilot-page="autopilot-settings" data-copilot-view={JSON.stringify({ tab })}>
      <BookPageHeader
        icon={view.loading ? <Loader2 className="h-5 w-5 animate-spin" /> : <SlidersHorizontal className="h-5 w-5" />}
        title={t("autopilot.config.title")}
        description={t("autopilot.config.description")}
        actions={<Button asChild variant="outline"><Link to={liveHref}><Plane className="h-4 w-4" aria-hidden="true" />{t("nav.autopilotLive")}</Link></Button>}
      />

      <div className="space-y-3 empty:hidden">
        {running && (
          <Alert role="note">
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>{t("autopilot.config.runningNote")}</span>
              <Button asChild size="sm" variant="outline"><Link to={liveHref}>{t("autopilot.config.followLive")}</Link></Button>
            </AlertDescription>
          </Alert>
        )}
        {asking && !running && (
          <Alert role="note">
            <CircleHelp className="h-4 w-4" aria-hidden="true" />
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>{questionHeading(t, summary!.question!)}</span>
              <Button asChild size="sm" variant="outline"><Link to={{ pathname: liveHref, hash: "autopilot-question" }}>{t("autopilot.quick.run.answer")}</Link></Button>
            </AlertDescription>
          </Alert>
        )}
        {noAi && !state && (
          <Alert role="note">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>{t("autopilot.errors.aiMissing")}</span>
              <Button asChild size="sm" variant="outline"><Link to="/app/settings/ai-integrations">{t("settingsSection.aiIntegrationsTitle")}</Link></Button>
            </AlertDescription>
          </Alert>
        )}
        {view.error && <Alert variant="destructive"><AlertDescription>{view.error}</AlertDescription></Alert>}
        {snapshot?.stateError && (
          <Alert variant="destructive">
            <XCircle className="h-4 w-4" />
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>{t("autopilot.errors.stateCorrupt")}</span>
              <Button size="sm" variant="outline" disabled={busy !== null || running} onClick={reset}>
                <RotateCcw className="h-4 w-4" />{t("autopilot.actions.reset")}
              </Button>
            </AlertDescription>
          </Alert>
        )}
      </div>

      {!loaded ? (
        <div className="flex items-center gap-2 rounded-2xl border border-layer bg-card p-5 text-sm text-muted-foreground shadow-sm"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("autopilot.current.loading")}</div>
      ) : !snapshot || snapshot.stateError ? null : (
        <SetupCard
          key={bookId}
          book={book}
          state={state}
          running={running}
          busy={busy !== null}
          disabled={state ? false : noAi || !canRefresh}
          asking={asking}
          autoResume={autoResume}
          waitingLong={waitingLong}
          run={run}
          onStarted={() => navigate(liveHref)}
          outline={outline}
          tab={tab}
          onTab={setTab}
          onReset={reset}
          rules={state ? <RulesEditor bookId={bookId} rules={state.constraints} busy={busy !== null} run={run} liveHref={liveHref} /> : undefined}
          profiles={<ProfilesUsed book={book} branch={branch} structure={structure} summary={summary} />}
          danger={state && !running ? <DangerZone onReset={reset} disabled={busy !== null} /> : undefined}
          branch={branch}
          structure={structure}
        />
      )}
    </div>
  );
}
