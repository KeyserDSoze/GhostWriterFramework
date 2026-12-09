import type { AiRequest, AiResponse } from "../ai/types.js";
import type { SquadFamily } from "../squads/stages.js";
import type { FamilyStageDriver, FamilyStageDriverContext } from "./pilot-types.js";

/**
 * The registry of the family drivers (docs-internal/autopilot-squads-spec.md §13, WP2a): what a family brings to the pilot (`FamilyStageDriver`). The design and the Scripts drivers
 * are registered by `pilot-families.ts`, the writing one (WP2b) too, from its own file. With no driver registered for a family the plan says its stages are unavailable
 * and does not crash.
 */

const drivers = new Map<SquadFamily, FamilyStageDriver>();

/** Registers (or replaces) the driver of a family. */
export function registerFamilyDriver(driver: FamilyStageDriver): void {
  drivers.set(driver.family, driver);
}

export function familyDriver(family: SquadFamily): FamilyStageDriver | null {
  return drivers.get(family) ?? null;
}

/** For the tests: forgets a driver (or every one). */
export function unregisterFamilyDriver(family?: SquadFamily): void {
  if (family) drivers.delete(family);
  else drivers.clear();
}

/** What the pilot hands every driver beyond the contract: the shared AI client and the signal of the step, and the units a book-wide validation covers. */
export interface PilotDriverContext extends FamilyStageDriverContext {
  ai?: (request: AiRequest) => Promise<AiResponse>;
  signal?: AbortSignal;
  /** Bring the book memory up to date when a refresh rewrote summaries (writing). */
  bookMemory?: boolean;
}

/** A driver that can make a unit without an editorial run (the writing create of the fallback: the Ghostwriter's own request). */
export interface DirectFamilyDriver extends FamilyStageDriver {
  isDirect(unit: { stage: import("../squads/stages.js").PilotStageId; action: string }): boolean;
  createDirect(context: PilotDriverContext, unit: import("./pilot-types.js").PilotUnitPlan): Promise<{ runId: string; status: import("../editorial/types.js").EditorialRunStatus; error?: string }>;
}

export function isDirectDriver(driver: FamilyStageDriver): driver is DirectFamilyDriver {
  const candidate = driver as Partial<DirectFamilyDriver>;
  return typeof candidate.isDirect === "function" && typeof candidate.createDirect === "function";
}
