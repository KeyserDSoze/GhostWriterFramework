import type { EnvironmentTool } from "@/assistant/environment/shared";
import { consolidationTool, generateProse, setInstruction, startRun, unitStatus } from "@/assistant/environment/tools";
import { askReaders, generateScript, mergeVersions, regenerate } from "@/assistant/environment/versionOps";
import { askDirector, compareVersions, decideProposal } from "@/assistant/environment/versions";
import { queryMemory, queryNetwork } from "@/assistant/environment/queries";
import { controlRun } from "@/assistant/environment/runControl";
import { restoreDesignVersion } from "@/assistant/environment/designRestore";
import { memoryChange } from "@/assistant/environment/memoryChange";

/** Every tool of the three environments, in the order the model reads them: what reads first, then what proposes changes. */
export const ENVIRONMENT_TOOLS: readonly EnvironmentTool[] = [
  unitStatus,
  compareVersions,
  queryNetwork,
  queryMemory,
  consolidationTool("consolidate-units"),
  consolidationTool("reopen-units"),
  setInstruction,
  decideProposal,
  startRun,
  generateScript,
  generateProse,
  regenerate,
  mergeVersions,
  askReaders,
  askDirector,
  controlRun,
  restoreDesignVersion,
  memoryChange,
];

export function environmentTool(id: string): EnvironmentTool | undefined {
  return ENVIRONMENT_TOOLS.find((tool) => tool.id === id);
}
