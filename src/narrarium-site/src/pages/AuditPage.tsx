import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileWarning,
  Lightbulb,
  Loader2,
  Play,
  RefreshCcw,
  ShieldAlert,
  Square,
  Trash2,
} from "lucide-react";
import { QUALITY_CERTAINTIES, QUALITY_SEVERITIES, isClosedFindingStatus, loadBookAuditors, refreshFindingStates, type AuditorProfile, type QualityFindingStatus } from "narrarium-engine";
import "@/i18n/auditors";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/components/ui/use-toast";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { useBookStructure } from "@/hooks/useBookStructure";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { AuditorRunSelector } from "@/components/auditors/AuditorRunSelector";
import { AuditFindingCard, AuditFindingsBulkBar, useFindingStatusLabel } from "@/components/auditors/AuditFindingCard";
import { ReasonDialog } from "@/components/auditors/AuditorDialogs";
import {
  AUDIT_CATEGORIES,
  auditProposals,
  deleteAudit,
  findingSourceHref,
  loadAuditReport,
  loadAuditTargetText,
  resolveAuditTarget,
  runAudit,
  transitionAuditFindings,
  updateAuditFinding,
  verifyAuditFindings,
  type AuditFinding,
  type AuditProgress,
  type AuditReport,
  type AuditRunState,
  type AuditTarget,
  type ResolvedAuditTarget,
} from "@/narrarium/audit";
import type { AuditTargetText } from "@/auditors/targetText";
import { auditorCallCount, auditorDisplayName, chosenAuditors, defaultAuditSelection, isEditorialAuditor } from "@/auditors/selection";
import { ACTION_STATUS, STATUS_FILTERS, canVerify, findingResolutionRequest, findingScopeOf, findingView, readStatusFilter, reasonNeed, statusMatches, RESOLUTION_MAX_FINDINGS, type LifecycleAction } from "@/auditors/lifecycle";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { startEditorialRun, type EditorialActionError } from "@/editorial/runs";
import { useRegisterPageActions } from "@/store/pageActionsStore";
import { useSettingsStore } from "@/store/settingsStore";
import { resolveBookAuditSettings, resolveWorkingCopyToken, type AuditDepth } from "@/types/settings";
import { auditRunBlocker } from "@/narrarium/auditAvailability";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { useRegisterPageSave } from "@/store/saveStore";
import { resolveUnsavedChanges } from "@/hooks/resolveUnsavedChanges";
import "@/i18n/audit";

const SEVERITIES = QUALITY_SEVERITIES;
const CERTAINTIES = QUALITY_CERTAINTIES;
const FIELD = "mt-1.5 h-10 w-full min-w-0 rounded-md border border-field bg-background px-3 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The standalone Audit of a book, a chapter or a scene: the auditors the author chooses for the run (the «Editorial evaluation» is the complete-coverage
 * audit), the report they write (`audit/**.md`, read and written by the engine), and the lifecycle of its findings — decided with a reason, deferred,
 * declared fixed, resolved in a finding-resolution run, verified only by a check of the text as it is now, stale when what they were judged against
 * changed. Everything is in the report file: a reload shows it as it was left.
 */
export function AuditPage() {
  const { bookId, chapterId, paragraphNum } = useParams<{ bookId: string; chapterId?: string; paragraphNum?: string }>();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { toast } = useToast();
  const { settings } = useSettingsStore();
  const { branch } = useWorkingBranch(bookId);
  const { book, structure, loading: structureLoading, error: structureError, reload } = useBookStructure(bookId);
  const statusLabel = useFindingStatusLabel();
  const depthId = useId();
  const token = book ? resolveWorkingCopyToken(book, settings) : "";
  const auditSettings = book ? resolveBookAuditSettings(book) : null;
  // The auditors are the book's, in its language (as the engine reads them for its editorial loops).
  const language = structure?.language || "en";
  const targetInput: AuditTarget = paragraphNum
    ? { scope: "paragraph", bookId: bookId ?? "", chapterId, paragraphNum }
    : chapterId
      ? { scope: "chapter", bookId: bookId ?? "", chapterId }
      : { scope: "book", bookId: bookId ?? "" };
  let target: ResolvedAuditTarget | null = null;
  let targetError = "";
  if (structure && bookId) {
    try { target = resolveAuditTarget(structure, targetInput); }
    catch (error) { targetError = error instanceof Error ? error.message : String(error); }
  }

  const [report, setReport] = useState<AuditReport | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [loadedReportPath, setLoadedReportPath] = useState("");
  const [runState, setRunState] = useState<AuditRunState>("pending");
  const [progress, setProgress] = useState<AuditProgress | null>(null);
  const [depth, setDepth] = useState<AuditDepth>("standard");
  const [error, setError] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [updatingFinding, setUpdatingFinding] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [severityFilter, setSeverityFilter] = useState("all");
  const [certaintyFilter, setCertaintyFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [auditorFilter, setAuditorFilter] = useState("all");
  const [scopeFilter, setScopeFilter] = useState("all");
  const [versionFilter, setVersionFilter] = useState("all");
  const [auditors, setAuditors] = useState<AuditorProfile[] | null>(null);
  const [auditorsLoading, setAuditorsLoading] = useState(false);
  const [auditorsError, setAuditorsError] = useState<string | null>(null);
  const [chosenIds, setChosenIds] = useState<string[] | null>(null);
  const [targetText, setTargetText] = useState<AuditTargetText | null>(null);
  const [textGeneration, setTextGeneration] = useState(0);
  const [selectedFindings, setSelectedFindings] = useState<Set<string>>(() => new Set());
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [lastAction, setLastAction] = useState("");
  const [reasonFor, setReasonFor] = useState<{ status: QualityFindingStatus; ids: string[] } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runBlocker = book ? auditRunBlocker(book, settings) : null;
  const scope = target?.scope ?? targetInput.scope;

  useEffect(() => {
    if (auditSettings) setDepth(auditSettings.defaultDepth);
  }, [book?.id]);

  useEffect(() => {
    if (!book || !structure || !target || !token) return;
    let active = true;
    setReport(null);
    setNotes({});
    setLoadedReportPath("");
    setDeleteOpen(false);
    setLoadingReport(true);
    setError("");
    setSelectedFindings(new Set());
    void loadAuditReport({ token, book, branch, structure, target: targetInput })
      .then((loaded) => {
        if (!active) return;
        setReport(loaded);
        setLoadedReportPath(target.reportPath);
        setNotes(Object.fromEntries((loaded?.findings ?? []).map((finding) => [finding.id, finding.authorNote ?? ""])));
      })
      .catch((loadError) => {
        if (!active) return;
        setError(loadError instanceof Error ? loadError.message : String(loadError));
      })
      .finally(() => {
        if (!active) return;
        setLoadingReport(false);
      });
    return () => { active = false; };
  }, [book?.id, branch, structure?.loadedBranch, target?.reportPath, token]);

  // The auditors of the book (built-in, its own files, its evaluation style as the «Editorial evaluation»): without them the complete-coverage audit runs alone.
  useEffect(() => {
    if (!book) return;
    let active = true;
    setAuditorsLoading(true);
    void loadBookAuditors(createBrowserBookStore(book, branch), language)
      .then((loaded) => { if (active) { setAuditors(loaded); setAuditorsError(null); } })
      .catch((cause) => { if (active) { setAuditors(null); setAuditorsError(messageOf(cause)); } })
      .finally(() => { if (active) setAuditorsLoading(false); });
    return () => { active = false; };
  }, [book?.id, branch, language, structure?.loadedBranch]);

  // The prose of the target as it is now: what the auditors read, and what the findings are compared with (stale, re-anchored).
  useEffect(() => {
    if (!book || !structure || !target || !token) return;
    let active = true;
    void loadAuditTargetText({ token, book, branch, structure, target: targetInput })
      .then((text) => { if (active) setTargetText(text); })
      .catch(() => { if (active) setTargetText(null); });
    return () => { active = false; };
  }, [book?.id, branch, structure?.loadedBranch, target?.reportPath, token, textGeneration]);

  // The auditors the author chose for this part of the book; until the author chooses, the ones the engine calls by default.
  useEffect(() => { setChosenIds(null); }, [target?.reportPath]);
  const defaultIds = useMemo(() => (auditors ? defaultAuditSelection(auditors, scope).selected.map((profile) => profile.id) : []), [auditors, scope]);
  const runIds = chosenIds ?? defaultIds;

  const running = runState === "preparingContext" || runState === "running" || runState === "synthesizing";
  const reportReady = Boolean(report && target && loadedReportPath === target.reportPath);
  const dirtyNotes = report?.findings.some((finding) => (notes[finding.id] ?? "") !== (finding.authorNote ?? "")) ?? false;
  const versions = useMemo(() => (auditors ? new Map(auditors.map((profile) => [profile.id, profile.version])) : undefined), [auditors]);
  const refreshInput = useMemo(() => ({ ...(targetText ? { texts: targetText.texts } : {}), ...(versions ? { profileVersions: versions } : {}) }), [targetText, versions]);
  // The findings as they are now: a finding whose text, passage or auditor changed is shown stale, with the reason (nothing is written until the author acts).
  const findings = useMemo(() => {
    const views = (report?.findings ?? []).map((finding) => findingView(finding));
    if (!targetText && !versions) return views;
    return refreshFindingStates(views, { ...refreshInput, now: report?.updatedAt || new Date(0).toISOString() });
  }, [report, targetText, versions, refreshInput]);
  const auditorNames = useMemo(() => new Map((auditors ?? []).map((profile) => [profile.id, auditorDisplayName(profile, language)])), [auditors, language]);
  // The «version» of the auditor of an evaluation style is a fingerprint of the style's text: it says nothing to the author, and is not shown.
  const styleAuditors = useMemo(() => new Set((auditors ?? []).filter((profile) => profile.evaluationStyle).map((profile) => profile.id)), [auditors]);
  const chosen = auditors ? chosenAuditors(auditors, scope, runIds).selected : null;
  const editorialChosen = Boolean(chosen?.some(isEditorialAuditor));
  const auditorCalls = chosen ? auditorCallCount(chosen, targetText?.chunks.length ?? 1) : 0;
  const nothingChosen = Boolean(chosen && !chosen.length);

  async function saveNotes(): Promise<boolean> {
    if (!report) return true;
    for (const finding of report.findings) {
      const note = notes[finding.id] ?? "";
      if (note !== (finding.authorNote ?? "") && !await updateFinding(finding, { authorNote: note })) return false;
    }
    return true;
  }

  useRegisterPageSave({
    dirty: dirtyNotes,
    enabled: Boolean(reportReady && book && token),
    onSave: saveNotes,
  });
  useEffect(() => () => abortRef.current?.abort(), []);

  async function executeAudit() {
    if (!book || !structure || !target || !token || running || runBlocker) return;
    const mayReplaceNotes = await resolveUnsavedChanges({
      dirty: dirtyNotes,
      save: saveNotes,
      saveMessage: t("common.unsavedSaveConfirm"),
      discardMessage: t("common.unsavedDiscardConfirm"),
    });
    if (!mayReplaceNotes) return;
    if (nothingChosen) {
      setError(t("auditors.audit.selector.empty"));
      return;
    }
    const question = chosen && auditorCalls ? [t("auditors.audit.runConfirm", { count: auditorCalls }), editorialChosen ? t("auditors.audit.runConfirmEditorial") : ""].filter(Boolean).join(" ") : t("audit.runConfirm");
    if (!window.confirm(question)) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setError("");
    setLastAction("");
    setRunState("preparingContext");
    setProgress({ state: "preparingContext", completedCalls: 0, totalCalls: 0 });
    try {
      const completed = await runAudit({
        accountScope: localWorkspaceScope(),
        token,
        book,
        branch,
        structure,
        settings,
        target: targetInput,
        depth,
        signal: controller.signal,
        onProgress: (next) => { setProgress(next); setRunState(next.state); },
        ...(chosen ? { auditors: chosen, catalog: auditors ?? undefined } : {}),
      });
      setReport(completed);
      setLoadedReportPath(target.reportPath);
      setNotes(Object.fromEntries(completed.findings.map((finding) => [finding.id, finding.authorNote ?? ""])));
      setSelectedFindings(new Set());
      setTextGeneration((value) => value + 1);
      setRunState("completed");
      toast({ title: t("audit.messages.runComplete") });
      reload();
    } catch (runError) {
      const cancelled = controller.signal.aborted || (runError instanceof Error && runError.name === "AbortError");
      setRunState(cancelled ? "cancelled" : "failed");
      if (!cancelled) {
        const message = runError instanceof Error ? runError.message : String(runError);
        setError(message);
        toast({ title: t("audit.errors.runFailed"), description: message, variant: "destructive" });
      }
    } finally {
      abortRef.current = null;
    }
  }

  async function removeReport() {
    if (!book || !structure || !target || !token || !reportReady || dirtyNotes) return;
    setDeleting(true);
    try {
      await deleteAudit({ token, book, branch, structure, target: targetInput });
      setReport(null);
      setLoadedReportPath("");
      setNotes({});
      setDeleteOpen(false);
      setRunState("pending");
      setProgress(null);
      setSelectedFindings(new Set());
      toast({ title: t("audit.messages.deleted") });
      reload();
    } catch (deleteError) {
      toast({ title: t("audit.errors.deleteFailed"), description: String(deleteError), variant: "destructive" });
    } finally {
      setDeleting(false);
    }
  }

  async function updateFinding(finding: AuditFinding, patch: { authorNote?: string }): Promise<boolean> {
    if (!book || !structure || !target || !token || !reportReady) return false;
    setUpdatingFinding(finding.id);
    try {
      const updated = await updateAuditFinding({ token, book, branch, structure, target: targetInput, findingId: finding.id, ...patch });
      setReport((current) => ({ ...updated, stale: current?.stale, currentSourceHash: current?.currentSourceHash }));
      setNotes((current) => patch.authorNote === undefined ? current : ({ ...current, [finding.id]: updated.findings.find((entry) => entry.id === finding.id)?.authorNote ?? "" }));
      toast({ title: t("audit.messages.findingSaved") });
      return true;
    } catch (updateError) {
      toast({ title: t("audit.errors.updateFailed"), description: String(updateError), variant: "destructive" });
      return false;
    } finally {
      setUpdatingFinding(null);
    }
  }

  /** The findings moved to a status in one commit of the report, as the engine allows; what it refuses is said with its reason. */
  async function changeStatus(ids: readonly string[], status: QualityFindingStatus, reason?: string): Promise<boolean> {
    if (!book || !structure || !target || !token || !reportReady || !ids.length) return false;
    setLifecycleBusy(true);
    try {
      const { report: updated, outcomes } = await transitionAuditFindings({ token, book, branch, structure, target: targetInput, findingIds: ids, to: status, ...(reason ? { reason } : {}), refresh: refreshInput });
      setReport((current) => ({ ...updated, stale: current?.stale, currentSourceHash: current?.currentSourceHash }));
      const done = outcomes.filter((outcome) => outcome.ok).length;
      setLastAction([
        done ? t("auditors.audit.messages.changed", { count: done }) : "",
        ...outcomes.filter((outcome) => !outcome.ok).slice(0, 3).map((outcome) => t("auditors.audit.messages.refused", { reason: outcome.problem ?? "" })),
      ].filter(Boolean).join(" "));
      setSelectedFindings((current) => new Set([...current].filter((id) => !outcomes.some((outcome) => outcome.ok && outcome.id === id))));
      return done > 0;
    } catch (cause) {
      setLastAction(t("auditors.audit.messages.refused", { reason: messageOf(cause) }));
      toast({ title: t("audit.errors.updateFailed"), description: messageOf(cause), variant: "destructive" });
      return false;
    } finally {
      setLifecycleBusy(false);
    }
  }

  function requestAction(ids: readonly string[], action: LifecycleAction) {
    const status = ACTION_STATUS[action];
    if (reasonNeed(status)) setReasonFor({ status, ids: [...ids] });
    else void changeStatus(ids, status);
  }

  function runErrorText(error: EditorialActionError | undefined, problems: readonly string[]): string {
    if (problems.length) return problems.join("; ");
    if (!error) return "";
    return error.kind === "refused" || error.kind === "failed" ? error.detail : t(`auditors.audit.runErrors.${error.kind}`);
  }

  /** A finding-resolution run on the selected findings (the engine's editorial loop): the findings are in resolution while it works. */
  async function resolveSelected() {
    if (!book || !target || !reportReady) return;
    const picked = findings.filter((finding) => selectedFindings.has(finding.id));
    const built = findingResolutionRequest({ findings: picked, target: { scope: target.scope, chapterId: target.chapterId, paragraphId: target.paragraphId, title: target.title }, language });
    if ("problem" in built) {
      setLastAction(built.problem === "tooMany" ? t("auditors.audit.messages.resolveTooMany", { max: RESOLUTION_MAX_FINDINGS }) : t("auditors.audit.messages.resolveOneChapter"));
      return;
    }
    if (!window.confirm(t("auditors.audit.messages.resolveConfirm", { count: picked.length }))) return;
    setLifecycleBusy(true);
    setLastAction("");
    let runId: string | undefined;
    let started: Awaited<ReturnType<typeof startEditorialRun>>;
    try {
      started = await startEditorialRun({ book, branch, request: built.request });
      runId = started.runId;
    } catch (cause) {
      setLifecycleBusy(false);
      setLastAction(t("auditors.audit.messages.resolveFailed", { reason: messageOf(cause) }));
      return;
    }
    setLifecycleBusy(false);
    if (!runId) {
      setLastAction(t("auditors.audit.messages.resolveFailed", { reason: runErrorText(started.error, started.problems) }));
      return;
    }
    await changeStatus(picked.map((finding) => finding.id), "in_resolution", `Finding-resolution run ${runId}`);
    setLastAction(started.error
      ? t("auditors.audit.messages.resolveRefused", { runId, reason: runErrorText(started.error, []) })
      : t("auditors.audit.messages.resolveStarted", { runId }));
  }

  /** The auditors of the findings read the current text again: a fix is verified only when the check on a changed text passes. */
  async function verify(ids: readonly string[]) {
    if (!book || !structure || !target || !token || !reportReady) return;
    const picked = findings.filter((finding) => ids.includes(finding.id));
    const checkable = picked.filter(canVerify);
    if (!checkable.length) {
      setLastAction(t("auditors.audit.messages.nothingToVerify"));
      return;
    }
    if (!window.confirm(t("auditors.audit.messages.verifyConfirm", { count: checkable.length }))) return;
    setLifecycleBusy(true);
    setLastAction("");
    try {
      const { report: updated, outcomes } = await verifyAuditFindings({ token, book, branch, structure, target: targetInput, settings, accountScope: localWorkspaceScope(), findingIds: picked.map((finding) => finding.id), auditors: auditors ?? [] });
      setReport((current) => ({ ...updated, stale: current?.stale, currentSourceHash: current?.currentSourceHash }));
      setTextGeneration((value) => value + 1);
      const count = (result: string) => outcomes.filter((outcome) => outcome.result === result).length;
      setLastAction([
        count("verified") ? t("auditors.audit.messages.verified", { count: count("verified") }) : "",
        count("found-again") ? t("auditors.audit.messages.foundAgain", { count: count("found-again") }) : "",
        count("unchanged") ? t("auditors.audit.messages.unchanged", { count: count("unchanged") }) : "",
        count("cannot-verify") ? t("auditors.audit.messages.cannotVerify", { count: count("cannot-verify") }) : "",
      ].filter(Boolean).join(" "));
      setSelectedFindings(new Set());
    } catch (cause) {
      setLastAction(t("auditors.audit.messages.verifyFailed", { reason: messageOf(cause) }));
    } finally {
      setLifecycleBusy(false);
    }
  }

  function openSource(finding?: AuditFinding) {
    if (!structure || !target || dirtyNotes) return;
    const href = finding ? findingSourceHref(structure, target, finding) : target.sourceHref;
    navigate(href, finding ? { state: { auditTextOffset: finding.position.textOffset, auditExcerpt: finding.position.excerpt } } : undefined);
  }

  useRegisterPageActions([
    {
      id: reportReady ? "update-audit" : "run-audit",
      label: reportReady ? t("audit.actions.update") : t("audit.actions.run"),
      icon: reportReady ? <RefreshCcw className="h-4 w-4" /> : <Play className="h-4 w-4" />,
      run: () => void executeAudit(),
      disabled: running || !target || Boolean(runBlocker) || dirtyNotes || nothingChosen,
    },
    { id: "open-audit-source", label: t("audit.actions.openSource"), icon: <ExternalLink className="h-4 w-4" />, run: () => openSource(), disabled: !target || dirtyNotes },
    { id: "delete-audit", label: t("audit.actions.delete"), icon: <Trash2 className="h-4 w-4" />, run: () => setDeleteOpen(true), disabled: running || !reportReady || dirtyNotes },
  ], Boolean(book && target));

  const categories = useMemo(() => [...new Set([...AUDIT_CATEGORIES, ...findings.map((finding) => finding.category)])], [findings]);
  const findingAuditors = useMemo(() => [...new Set(findings.map((finding) => finding.auditor?.id ?? ""))], [findings]);
  const findingVersions = useMemo(() => [...new Set(findings.flatMap((finding) => (finding.auditor && !styleAuditors.has(finding.auditor.id) ? [String(finding.auditor.version)] : [])))].sort((left, right) => Number(left) - Number(right)), [findings, styleAuditors]);
  const filteredFindings = useMemo(() => findings.filter((finding) =>
    (severityFilter === "all" || finding.severity === severityFilter)
    && (certaintyFilter === "all" || finding.certainty === certaintyFilter)
    && (categoryFilter === "all" || finding.category === categoryFilter)
    && statusMatches(finding, statusFilter)
    && (auditorFilter === "all" || (finding.auditor?.id ?? "") === auditorFilter)
    && (scopeFilter === "all" || findingScopeOf(finding) === scopeFilter)
    && (versionFilter === "all" || String(finding.auditor?.version ?? "") === versionFilter)), [findings, severityFilter, certaintyFilter, categoryFilter, statusFilter, auditorFilter, scopeFilter, versionFilter]);
  const openCount = findings.filter((finding) => !isClosedFindingStatus(finding.status)).length;
  const criticalCount = findings.filter((finding) => finding.severity === "critical").length;
  const proposals = auditProposals(report);

  // The filters an address asks for (the Copilot opens the Audit filtered): the engine's statuses, and the site's as the engine reads them. Never a run.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const severity = params.get("severity");
    const certainty = params.get("certainty");
    const category = params.get("category");
    setSeverityFilter(severity && (SEVERITIES as readonly string[]).includes(severity) ? severity : "all");
    setCertaintyFilter(certainty && (CERTAINTIES as readonly string[]).includes(certainty) ? certainty : "all");
    const knownCategories = new Set<string>([...AUDIT_CATEGORIES, ...(report?.findings.map((finding) => finding.category) ?? [])]);
    setCategoryFilter(category && knownCategories.has(category) ? category : "all");
    setStatusFilter(readStatusFilter(params.get("status")));
    setAuditorFilter(params.get("auditor") ?? "all");
    setScopeFilter(["book", "chapter", "paragraph"].includes(params.get("scope") ?? "") ? params.get("scope")! : "all");
    setVersionFilter(params.get("version") ?? "all");
  }, [location.search, report]);

  if (!book && !structureLoading) return <Alert variant="destructive"><AlertDescription>{t("bookPage.notFound")}</AlertDescription></Alert>;
  if (structureError) return <BookStructureErrorAlert error={structureError} reload={reload} />;
  if (targetError) return <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertDescription>{targetError}</AlertDescription></Alert>;
  if (!structure || !target) return <div className="flex min-h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  const selectedIds = [...selectedFindings].filter((id) => findings.some((finding) => finding.id === id));
  const filterValues = (values: readonly string[], label: (value: string) => string) => values.map((value) => ({ value, label: label(value) }));

  return (
    <div className="min-w-0 space-y-6">
      <section className="overflow-hidden rounded-3xl border bg-gradient-to-br from-amber-500/15 via-card to-card p-6 shadow-sm sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary"><ClipboardCheck className="mr-1.5 h-3.5 w-3.5" />{t("audit.badge")}</Badge>
              <Badge variant="outline">{t(`audit.scopes.${target.scope}`)}</Badge>
              {report?.stale && <Badge variant="destructive">{t("audit.stale")}</Badge>}
            </div>
            <h1 className="mt-4 truncate font-serif text-3xl font-semibold sm:text-4xl">{t("audit.title")}</h1>
            <p className="mt-2 text-muted-foreground">{target.title}</p>
          </div>
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-end">
            <div className="min-w-40">
              <Label htmlFor={depthId}>{t("audit.depth.label")}</Label>
              <Select value={depth} onValueChange={(value) => setDepth(value as AuditDepth)} disabled={running}>
                <SelectTrigger id={depthId} className="mt-1.5 bg-background"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="quick">{t("audit.depth.quick")}</SelectItem>
                  <SelectItem value="standard">{t("audit.depth.standard")}</SelectItem>
                  <SelectItem value="deep">{t("audit.depth.deep")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {running ? (
              <Button variant="destructive" onClick={() => abortRef.current?.abort()}><Square className="mr-2 h-4 w-4" />{t("audit.actions.cancel")}</Button>
            ) : (
              <Button onClick={() => void executeAudit()} disabled={Boolean(runBlocker) || nothingChosen}>{report ? <RefreshCcw className="mr-2 h-4 w-4" /> : <Play className="mr-2 h-4 w-4" />}{report ? t(report.stale ? "audit.actions.update" : "audit.actions.rerun") : t("audit.actions.run")}</Button>
            )}
            <Button variant="outline" onClick={() => openSource()} disabled={dirtyNotes}><BookOpen className="mr-2 h-4 w-4" />{t("audit.actions.openSource")}</Button>
            {reportReady && <Button variant="outline" onClick={() => setDeleteOpen(true)} disabled={running || dirtyNotes} aria-label={t("audit.actions.delete")}><Trash2 className="h-4 w-4 text-destructive sm:mr-2" /><span className="hidden sm:inline">{t("audit.actions.delete")}</span></Button>}
          </div>
        </div>
      </section>

      {runBlocker === "disabled" && <Alert><AlertCircle className="h-4 w-4" /><AlertDescription className="flex flex-wrap items-center justify-between gap-3"><span>{t("audit.disabled")}</span><Button size="sm" variant="outline" onClick={() => navigate(`/app/books/${bookId}/settings`)}>{t("audit.actions.openBookSettings")}</Button></AlertDescription></Alert>}
      {runBlocker === "missing-model" && <Alert><AlertCircle className="h-4 w-4" /><AlertDescription className="flex flex-wrap items-center justify-between gap-3"><span>{t("audit.missingModel")}</span><Button size="sm" variant="outline" onClick={() => navigate("/app/settings/ai-integrations")}>{t("audit.actions.openAiIntegrations")}</Button></AlertDescription></Alert>}
      {error && <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertDescription>{error}</AlertDescription></Alert>}

      <AuditorRunSelector
        bookId={book?.id ?? bookId ?? ""}
        scope={target.scope}
        auditors={auditors}
        loading={auditorsLoading && !auditors}
        error={auditorsError}
        chosenIds={runIds}
        onChange={setChosenIds}
        chunkCount={targetText ? targetText.chunks.length : null}
        hasText={!targetText || targetText.chunks.length > 0}
        disabled={running}
        language={language}
      />

      {(running || runState === "failed" || runState === "cancelled" || runState === "completed") && progress && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-layer bg-card p-4 shadow-sm">
          {running ? <Loader2 className="h-5 w-5 animate-spin text-primary" /> : runState === "completed" ? <CheckCircle2 className="h-5 w-5 text-emerald-600" /> : <AlertCircle className="h-5 w-5 text-destructive" />}
          <div className="min-w-0 flex-1">
            <p className="font-medium">{t(`audit.progress.${runState}`)}</p>
            {progress.detail && <p className="truncate text-xs text-muted-foreground">{progress.detail}</p>}
          </div>
          {progress.totalCalls > 0 && <Badge variant="outline">{progress.completedCalls}/{progress.totalCalls}</Badge>}
        </div>
      )}

      {loadingReport ? (
        <Card><CardContent className="flex items-center gap-3 py-8 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />{t("audit.progress.loading")}</CardContent></Card>
      ) : !report ? (
        <Card className="border-dashed"><CardContent className="flex flex-col items-center px-6 py-12 text-center"><FileWarning className="h-10 w-10 text-muted-foreground" /><h2 className="mt-4 text-lg font-semibold">{t("audit.empty.title")}</h2><p className="mt-2 max-w-lg text-sm text-muted-foreground">{t("audit.empty.description")}</p><Button className="mt-5" onClick={() => void executeAudit()} disabled={Boolean(runBlocker) || running || nothingChosen}><Play className="mr-2 h-4 w-4" />{t("audit.actions.run")}</Button></CardContent></Card>
      ) : (
        <>
          {report.stale && <Alert><RefreshCcw className="h-4 w-4" /><AlertDescription>{t("audit.staleDescription")}</AlertDescription></Alert>}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <MetricCard label={t("audit.cards.result")} value={t(`audit.results.${report.auditResult}`)} icon={<ShieldAlert className="h-5 w-5" />} />
            <MetricCard label={t("audit.cards.total")} value={String(findings.length)} icon={<ClipboardCheck className="h-5 w-5" />} />
            <MetricCard label={t("audit.cards.open")} value={String(openCount)} icon={<FileWarning className="h-5 w-5" />} />
            <MetricCard label={t("audit.cards.critical")} value={String(criticalCount)} icon={<AlertCircle className="h-5 w-5" />} />
          </div>

          <Card>
            <CardHeader><CardTitle className="text-xl">{t("audit.summary.title")}</CardTitle></CardHeader>
            <CardContent className="space-y-5 text-sm leading-6">
              <p className="whitespace-pre-wrap">{report.executiveSummary || t("audit.none")}</p>
              {report.recommendedFixOrder.length > 0 && <div><h3 className="font-semibold">{t("audit.summary.fixOrder")}</h3><ol className="mt-2 list-decimal space-y-1 pl-5">{report.recommendedFixOrder.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ol></div>}
              <div><h3 className="font-semibold">{t("audit.summary.finalAssessment")}</h3><p className="mt-2 whitespace-pre-wrap">{report.finalAssessment || t("audit.none")}</p></div>
              <p className="text-xs text-muted-foreground">{t("audit.summary.strategy", { passes: report.passCount, chunks: report.chunkCount })}</p>
            </CardContent>
          </Card>

          {proposals.length > 0 && (
            <Card>
              <CardHeader><CardTitle className="flex items-center gap-2 text-xl"><Lightbulb className="h-5 w-5" aria-hidden />{t("auditors.audit.proposals.title")}</CardTitle></CardHeader>
              <CardContent className="space-y-3 text-sm leading-6">
                <p className="text-muted-foreground">{t("auditors.audit.proposals.description")}</p>
                <ul className="space-y-3">
                  {proposals.map((proposal) => (
                    <li key={proposal.id} className="rounded-xl border p-3">
                      <p className="font-medium">{proposal.title}</p>
                      <p className="mt-1 whitespace-pre-wrap break-words">{proposal.idea}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{auditorNames.get(proposal.auditor.id) ?? proposal.auditor.id}</p>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="pb-4"><CardTitle className="text-xl">{t("audit.filters.title")}</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <FilterSelect label={t("audit.filters.severity")} value={severityFilter} onChange={setSeverityFilter} allLabel={t("audit.filters.all")} values={filterValues(SEVERITIES, (value) => t(`audit.severities.${value}`))} />
                <FilterSelect label={t("audit.filters.certainty")} value={certaintyFilter} onChange={setCertaintyFilter} allLabel={t("audit.filters.all")} values={filterValues(CERTAINTIES, (value) => t(`audit.certainties.${value}`))} />
                <FilterSelect label={t("audit.filters.category")} value={categoryFilter} onChange={setCategoryFilter} allLabel={t("audit.filters.all")} values={filterValues(categories, (value) => t(`audit.categories.${value}`, { defaultValue: value }))} />
                <FilterSelect label={t("audit.filters.status")} value={statusFilter} onChange={setStatusFilter} allLabel={t("audit.filters.all")} values={filterValues(STATUS_FILTERS, (value) => statusLabel(value))} />
                <FilterSelect label={t("auditors.audit.filters.auditor")} value={auditorFilter} onChange={setAuditorFilter} allLabel={t("audit.filters.all")} values={filterValues(findingAuditors, (value) => (value ? auditorNames.get(value) ?? value : t("auditors.audit.filters.completeCoverage")))} />
                <FilterSelect label={t("auditors.audit.filters.scope")} value={scopeFilter} onChange={setScopeFilter} allLabel={t("audit.filters.all")} values={filterValues(["book", "chapter", "paragraph"], (value) => t(`audit.scopes.${value}`))} />
                <FilterSelect label={t("auditors.audit.filters.version")} value={versionFilter} onChange={setVersionFilter} allLabel={t("audit.filters.all")} values={filterValues(findingVersions, (value) => t("auditors.audit.filters.versionValue", { version: value }))} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant={statusFilter === "open" ? "default" : "outline"} onClick={() => setStatusFilter("open")}>{t("audit.filters.open")}</Button>
                <Button size="sm" variant={statusFilter === "resolved" ? "default" : "outline"} onClick={() => setStatusFilter("resolved")}>{t("audit.filters.resolved")}</Button>
                <Button size="sm" variant={statusFilter === "false_positive" ? "default" : "outline"} onClick={() => setStatusFilter("false_positive")}>{t("audit.filters.falsePositive")}</Button>
                {statusFilter !== "all" && <Button size="sm" variant="ghost" onClick={() => setStatusFilter("all")}>{t("audit.filters.clear")}</Button>}
              </div>
            </CardContent>
          </Card>

          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-semibold">{t("audit.findings.title")}</h2>
              <div className="flex flex-wrap items-center gap-2">
                {filteredFindings.length > 0 && <Button size="sm" variant="ghost" disabled={lifecycleBusy} onClick={() => setSelectedFindings(new Set(filteredFindings.map((finding) => finding.id)))}>{t("auditors.audit.actions.selectShown")}</Button>}
                <Badge variant="outline">{filteredFindings.length}</Badge>
              </div>
            </div>
            <p role="status" aria-label={t("auditors.audit.statusRegion")} className={lastAction ? "rounded-xl border bg-muted/30 p-3 text-sm" : "sr-only"}>{lastAction}</p>
            <AuditFindingsBulkBar
              count={selectedIds.length}
              busy={lifecycleBusy || running}
              onResolve={() => void resolveSelected()}
              onVerify={() => void verify(selectedIds)}
              onAction={(action) => requestAction(selectedIds, action)}
              onClear={() => setSelectedFindings(new Set())}
            />
            {filteredFindings.length ? filteredFindings.map((finding) => (
              <AuditFindingCard
                key={finding.id}
                finding={finding}
                auditorName={finding.auditor ? auditorNames.get(finding.auditor.id) : undefined}
                showVersion={!finding.auditor || !styleAuditors.has(finding.auditor.id)}
                note={notes[finding.id] ?? ""}
                busy={updatingFinding === finding.id || lifecycleBusy || running}
                sourceBlocked={dirtyNotes}
                selected={selectedFindings.has(finding.id)}
                onSelect={(checked) => setSelectedFindings((current) => { const next = new Set(current); if (checked) next.add(finding.id); else next.delete(finding.id); return next; })}
                onNoteChange={(value) => setNotes((current) => ({ ...current, [finding.id]: value }))}
                onSaveNote={() => updateFinding(finding, { authorNote: notes[finding.id] ?? "" })}
                onAction={(action) => requestAction([finding.id], action)}
                onVerify={() => void verify([finding.id])}
                onOpenSource={() => openSource(finding)}
              />
            )) : <div className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">{t("audit.findings.noMatches")}</div>}
          </div>
        </>
      )}

      <ReasonDialog
        open={Boolean(reasonFor)}
        title={reasonFor ? t(`auditors.audit.reason.titles.${reasonFor.status}`) : ""}
        count={reasonFor?.ids.length ?? 0}
        required={reasonFor ? reasonNeed(reasonFor.status) === "required" : false}
        busy={lifecycleBusy}
        onOpenChange={(open) => { if (!open) setReasonFor(null); }}
        onConfirm={(reason) => {
          const request = reasonFor;
          if (!request) return;
          void changeStatus(request.ids, request.status, reason).then(() => setReasonFor(null));
        }}
      />

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t("audit.delete.title")}</DialogTitle><DialogDescription>{t("audit.delete.description")}</DialogDescription></DialogHeader>
          <DialogFooter><Button variant="outline" onClick={() => setDeleteOpen(false)} disabled={deleting}>{t("audit.actions.cancel")}</Button><Button variant="destructive" onClick={() => void removeReport()} disabled={deleting}>{deleting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("audit.delete.confirm")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function MetricCard({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {
  return <Card><CardContent className="p-4 sm:p-5"><div className="flex items-start justify-between gap-3 text-muted-foreground"><p className="text-xs font-medium uppercase tracking-wide">{label}</p>{icon}</div><p className="mt-3 text-xl font-semibold sm:text-2xl">{value}</p></CardContent></Card>;
}

function FilterSelect({ label, value, onChange, allLabel, values }: { label: string; value: string; onChange: (value: string) => void; allLabel: string; values: Array<{ value: string; label: string }> }) {
  return (
    <div className="min-w-0">
      <label className="text-sm font-medium">
        {label}
        <select className={FIELD} value={values.some((item) => item.value === value) ? value : "all"} onChange={(event) => onChange(event.target.value)}>
          <option value="all">{allLabel}</option>
          {values.map((item) => <option key={item.value || "none"} value={item.value}>{item.label}</option>)}
        </select>
      </label>
    </div>
  );
}
