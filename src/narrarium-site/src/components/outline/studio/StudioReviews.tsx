import { useMemo, useRef, useState } from "react";
import { serverSupportsDesignReviewRewrite, serverSupportsFindingsResolve, serverSupportsFindingsSolutions, type AutopilotState, type DesignReviewRequest, type OutlineChapterEntry, type StartOptions } from "narrarium-engine";
import "@/i18n/design";
import { useTranslation } from "react-i18next";
import { useAutopilotActions } from "@/autopilot/useAutopilotActions";
import { useAutopilotStore } from "@/autopilot/store";
import { useMoney } from "@/costs/useMoney";
import { useSettingsStore } from "@/store/settingsStore";
import { alternativesViewOf, findingsViewOf, reviewBlockOf, rubricViewOf, serverHasDesignFinalDecision, type FindingView, type PitchView } from "@/outline/designReviewModel";
import { reviewEstimate } from "@/outline/reviewRewriteModel";
import { FINDINGS_RESOLVE_SERVER_VERSION } from "@/outline/findingsResolveModel";

/** The personal server from which the findings of a design have solutions (#134). */
export const FINDINGS_SOLUTIONS_SERVER_VERSION = "0.1.36";
import { WILDCARDS_DESIGN_SERVER_VERSION, roomChangeOf, serverHasDesignWildcards, serverHasWildcards } from "@/autopilot/reviewPolicy";
import { useRoomEstimateText } from "@/autopilot/useRoomEstimate";
import type { DesignBlock } from "@/outline/designModel";
import type { BookEntry } from "@/types/settings";
import { AlternativesPanel } from "@/components/outline/studio/AlternativesPanel";
import { FindingsPanel, type FindingAction } from "@/components/outline/studio/FindingsPanel";
import { ReviewRequest } from "@/components/outline/studio/ReviewRequest";
import { ResolveTogether } from "@/components/outline/studio/ResolveTogether";
import { RoomSwitchField } from "@/components/outline/studio/RoomSwitchField";
import { RubricPanel } from "@/components/outline/studio/RubricPanel";

export interface StudioReviewsProps {
  book: BookEntry;
  state: AutopilotState | null;
  entries: readonly OutlineChapterEntry[];
  /** A run goes on, in this tab or another. */
  running: boolean;
  /** A design run goes on (also paused, or waiting for an answer): it reviews the design itself. */
  designing: boolean;
  /** The personal server that runs the book does not have the reviews of a design. */
  serverWithoutReview: boolean;
  /** Why the design cannot be made again, or `null`: a fix asked of the autopilot is a design round. */
  designBlock: DesignBlock | null;
}

/**
 * The reviews of the design in the Studio: the alternative pitches and the choice, the findings of the analysis of the structure with what the author can do about each, the rubric
 * of every subject that was judged, and the buttons that ask for a review on request of the whole design or of a chapter. One chunk, loaded when the Studio has something of it to show.
 */
export default function StudioReviews({ book, state, entries, running, designing, serverWithoutReview, designBlock }: StudioReviewsProps) {
  const { t } = useTranslation();
  const { run, busy } = useAutopilotActions(book.id);
  const money = useMoney();
  const settings = useSettingsStore((current) => current.settings);
  const serverInfo = useAutopilotStore((store) => store.server.info);
  const serverWithoutRewrite = book.autopilotHost === "server" && serverInfo !== null && !serverSupportsDesignReviewRewrite(serverInfo);
  const serverWithoutFinalDecision = book.autopilotHost === "server" && serverInfo !== null && !serverHasDesignFinalDecision(serverInfo);
  const solutionsBlocked = book.autopilotHost === "server" && serverInfo !== null && !serverSupportsFindingsSolutions(serverInfo) ? t("designReview.findings.solution.serverWithout", { version: FINDINGS_SOLUTIONS_SERVER_VERSION }) : null;
  // Findings resolved together (#134) are a design run: not where a design cannot be made again, nor on a personal server that predates it.
  const resolveBlocked = designBlock === "description" || designBlock === "written"
    ? t(`design.studio.blocked.${designBlock}`)
    : designBlock === "server" || (book.autopilotHost === "server" && serverInfo !== null && !serverSupportsFindingsResolve(serverInfo))
      ? t("designReview.findings.resolve.serverWithout", { version: FINDINGS_RESOLVE_SERVER_VERSION })
      : null;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [message, setMessage] = useState("");
  const alternatives = alternativesViewOf(state);
  const rubric = rubricViewOf(state);
  const findings = findingsViewOf(state);
  const titles = useMemo(() => new Map(entries.map((entry) => [entry.number, entry.title])), [entries]);
  const pitchTitles = useMemo(() => new Map((alternatives?.pitches ?? []).map((entry) => [entry.pitch.id, entry.pitch.title])), [alternatives]);
  const block = reviewBlockOf({ chapters: entries.length, running, designing, serverWithoutReview });
  const held = busy !== null || running;
  const say = (text: string) => setMessage(text);
  // The room of the wildcards before a review on request (`ReviewPolicy.wildcards.review`): the run's policy, given whole with the switch as the part says; never to a personal server
  // that predates it.
  const roomUnsupported = book.autopilotHost === "server" && serverInfo !== null && !serverHasDesignWildcards(serverInfo);
  const roomBefore = state?.options.review?.wildcards;
  const [roomWanted, setRoomWanted] = useState<boolean | null>(null);
  const roomOn = !roomUnsupported && (roomWanted ?? roomBefore?.review === true);
  const roomText = useRoomEstimateText({ on: roomOn, voices: roomBefore?.voices ?? 4, chapters: entries.length, server: book.autopilotHost === "server" });

  const choose = async (pitch: PitchView) => {
    if (await run("answer", (runtime, id) => runtime.chooseDesignPitch(id, { id: pitch.pitch.id }))) say(t("designReview.alternatives.chosenAnnounce", { title: pitch.pitch.title }));
  };

  const decide = async (view: FindingView, action: FindingAction) => {
    if (!(await run("answer", (runtime, id) => runtime.decideDesignFinding(id, { id: view.finding.id, action })))) return;
    headingRef.current?.focus();
    say(t(`designReview.findings.announce.${action}`));
    // Asking the autopilot to fix a finding is a design round: the chapters the finding revises are designed again, and judged again.
    if (action === "fix" && (await run("start", (runtime, id) => runtime.start(id, { design: {} })))) say(t("designReview.findings.started"));
  };

  // The solutions of the findings (#134): another one asked of the Brainstormer, in a run of its own; the one that stands chosen, or the author's own, saved at once.
  const another = async (view: FindingView) => {
    if (await run("start", (runtime, id) => runtime.start(id, { solutions: { findings: [view.finding.id] } }))) say(t("designReview.findings.solution.asked"));
  };
  const chooseSolution = async (view: FindingView, solution: string) => {
    if (await run("answer", (runtime, id) => runtime.decideDesignFinding(id, { id: view.finding.id, action: "choose", solution }))) say(t("designReview.findings.solution.chosen"));
  };
  const writeOwn = async (view: FindingView, text: string) => {
    const saved = await run("answer", (runtime, id) => runtime.decideDesignFinding(id, { id: view.finding.id, action: "choose", text }));
    if (saved) say(t("designReview.findings.solution.ownSaved"));
    return saved;
  };

  const resolve = async (start: StartOptions, count: number) => {
    const started = await run("start", (runtime, id) => runtime.start(id, start));
    if (started) {
      headingRef.current?.focus();
      say(t("designReview.findings.resolve.started", { count }));
    }
    return started;
  };

  const review = async (request: DesignReviewRequest) => {
    const room = roomUnsupported ? undefined : roomChangeOf(roomBefore, { review: roomOn });
    if (await run("start", (runtime, id) => runtime.start(id, { design: { reviewOnly: request }, ...(room !== undefined ? { options: { review: { wildcards: room } } } : {}) }))) say(t("designReview.request.started"));
  };

  const estimateOf = (request: DesignReviewRequest) => {
    if (!entries.length) return null;
    const estimate = reviewEstimate(settings, entries, request);
    const calls = estimate.calls.min === estimate.calls.max ? String(estimate.calls.min) : `${estimate.calls.min}–${estimate.calls.max}`;
    const cost = estimate.cost ? `${money.amount(estimate.cost.min, estimate.cost.currency, { zero: "amount" })}–${money.amount(estimate.cost.max, estimate.cost.currency, { zero: "amount" })}` : t("reviewRewrite.noPrice");
    return t("reviewRewrite.estimate", { calls, cost });
  };

  return (
    <div data-design-reviews className="flex flex-col gap-5">
      {alternatives && <AlternativesPanel view={alternatives} disabled={held} onChoose={(pitch) => void choose(pitch)} />}
      {findings && (
        <FindingsPanel
          ref={headingRef}
          view={findings}
          disabled={held}
          fixBlocked={designBlock !== null}
          onDecide={(view, action) => void decide(view, action)}
          solutionsBlocked={solutionsBlocked}
          onAnother={(view) => void another(view)}
          onChoose={(view, solution) => void chooseSolution(view, solution)}
          onWriteOwn={writeOwn}
          resolveTogether={(selection) => (
            <ResolveTogether
              {...selection}
              disabled={held}
              blocked={resolveBlocked}
              state={state}
              entries={entries}
              server={book.autopilotHost === "server"}
              roomUnsupported={book.autopilotHost === "server" && serverInfo !== null && !serverHasWildcards(serverInfo)}
              finalDecisionUnsupported={serverWithoutFinalDecision}
              starting={busy === "start"}
              onResolve={resolve}
            />
          )}
        />
      )}
      {rubric && <RubricPanel view={rubric} state={state} titles={titles} pitchTitles={pitchTitles} canReview={block === null} disabled={held} onReviewChapter={(chapter) => void review({ chapters: [chapter] })} />}
      {entries.length > 0 && (
        <ReviewRequest
          chapters={entries.map((entry) => ({ number: entry.number, title: entry.title }))}
          block={block}
          starting={busy === "start"}
          onReview={(request) => void review(request)}
          estimateOf={estimateOf}
          serverWithoutRewrite={serverWithoutRewrite}
          serverWithoutFinalDecision={serverWithoutFinalDecision}
          lastReview={state?.design?.lastReview}
        >
          <RoomSwitchField
            id="studio-review-wildcards"
            name="review"
            checked={roomOn}
            disabled={roomUnsupported || held}
            label={t("designReview.request.wildcards.label")}
            hint={roomUnsupported ? t("designReview.request.wildcards.oldServer", { version: WILDCARDS_DESIGN_SERVER_VERSION }) : t("designReview.request.wildcards.hint")}
            estimate={roomText}
            onChange={setRoomWanted}
          />
        </ReviewRequest>
      )}
      <p role="status" className="sr-only">{message}</p>
    </div>
  );
}
