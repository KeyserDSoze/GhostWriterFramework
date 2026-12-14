import { lazy } from "react";

// Brainstorming's own parts (the Copilot's mode on the Planning pages): loaded the first time the panel is in that mode, and only the Planning pages enter it.
const brainstormParts = () => import("@/components/assistant/brainstorm/BrainstormPanelParts");

export const BrainstormIdentity = lazy(() => brainstormParts().then((module) => ({ default: module.BrainstormIdentity })));

export const BrainstormEmpty = lazy(() => brainstormParts().then((module) => ({ default: module.BrainstormEmpty })));

export const BrainstormProposal = lazy(() => brainstormParts().then((module) => ({ default: module.BrainstormProposal })));

export const BrainstormCapture = lazy(() => brainstormParts().then((module) => ({ default: module.BrainstormCapture })));

/** The review of a proposal for a page (the readers' batch…), loaded with the first one. */
export const PageChangesReview = lazy(() => import("@/components/assistant/PageChangesReview"));

export const SettingsActionCard = lazy(() => import("@/components/assistant/SettingsActionCard").then((module) => ({ default: module.SettingsActionCard })));

export const SagaActionCard = lazy(() => import("@/components/assistant/SagaActionCard").then((module) => ({ default: module.SagaActionCard })));

/** The choice between the author's version and the proposal's, for a file that changed after the proposal was made. */
export const ApplyConflict = lazy(() => import("@/components/assistant/ApplyConflict"));

/** The change a locked decision of the book holds back, and the author's choice. */
export const ApplyHold = lazy(() => import("@/components/assistant/ApplyHold"));

// The parts of the context of a chat shown only when there is something to show (#122): the marker of a compaction, a message that does not fit, the archived messages.
export const contextParts = () => import("@/components/assistant/context/ContextParts");

export const CompactionMarker = lazy(() => contextParts().then((module) => ({ default: module.CompactionMarker })));

export const TooLargeNotice = lazy(() => contextParts().then((module) => ({ default: module.TooLargeNotice })));

export const ArchivedMessages = lazy(() => contextParts().then((module) => ({ default: module.ArchivedMessages })));
