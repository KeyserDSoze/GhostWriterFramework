import { RevisionCampaignError, ServerRequestError, isRevisionCampaignErrorCode, type RevisionCampaignErrorCode } from "narrarium-engine";

/**
 * The engine refused the campaign, in this browser or on the personal server: its code (`RevisionCampaignError`) says why. The runtime throws it for both, so
 * that a refusal is told in the words of the campaigns (a `not_changed` of the frozen chapters says something else).
 */
export class AutopilotCampaignRefusedError extends Error {
  constructor(readonly code: RevisionCampaignErrorCode, detail: string) {
    super(detail);
    this.name = "AutopilotCampaignRefusedError";
  }
}

/** The refusal of a campaign as the runtime throws it: the engine's error here, or the server's answer with one of its codes. Anything else is left as it is. */
export function campaignRefusal(error: unknown): unknown {
  if (error instanceof RevisionCampaignError) return new AutopilotCampaignRefusedError(error.code, error.message);
  if (error instanceof ServerRequestError && isRevisionCampaignErrorCode(error.code) && (error.status === 400 || error.status === 409)) return new AutopilotCampaignRefusedError(error.code, error.message);
  return error;
}
