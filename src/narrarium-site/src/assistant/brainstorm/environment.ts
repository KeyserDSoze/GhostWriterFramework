import { editorialPreset, type EditorialPresetId } from "narrarium-engine";
import { toolRefused, type ScopedToolOutcome } from "@/assistant/scopedTools";
import type { PageTool } from "@/assistant/pages/types";
import { COPILOT_APPLY_POLICIES } from "@/assistant/environment/shared";
import { controlRunTool } from "@/assistant/environment/runControl";
import { memoryChangeTool } from "@/assistant/environment/memoryChange";
import { ENVIRONMENT_TOOLS } from "@/assistant/environment/registry";
import { ensureBuiltinCopilotToolsRegistered } from "@/assistant/tools/builtinTools";
import { isCopilotToolIdEnabled } from "@/assistant/tools/registry";
import type { AppSettings } from "@/types/settings";

/**
 * The Design tools of the Studio inside Brainstorm: the environment tools that the scope's allowlist (`BRAINSTORM_CATALOGUE`) names, as the Copilot has them (each
 * proposes a change on a card the author confirms, with the AI calls it will make, and runs nothing before), but for the Design environment only. A call that is
 * about Scripts, prose or drafts (a `level` other than design, a `kind` other than synopsis, a preset that makes Scripts or prose, an instruction for a Script,
 * a scene or the prose) is refused here, in code, whatever the model writes: Brainstorm never writes prose, chapters or Scripts.
 */

const DESIGN_CONTENT = new Set(["design", "synopsis"]);
const DESIGN_INSTRUCTION_SCOPES = new Set(["book", "synopsis", "chapter"]);

function refusal(id: string, why: string): ScopedToolOutcome {
  return toolRefused(id, `${id}: Brainstorm works on the design of the book only (${why}), so nothing was run. Prose, Scripts and chapters are written with the Copilot.`);
}

/** The tools whose own check is the design (a run of Scripts or prose is not controlled from here, a change-set that touched prose is not undone from here). */
const DESIGN_VARIANTS: Readonly<Record<string, PageTool>> = {
  "control-run": controlRunTool(true) as unknown as PageTool,
  "propose-memory-change": memoryChangeTool(true) as unknown as PageTool,
};

function designOnly(original: PageTool): PageTool {
  const tool = DESIGN_VARIANTS[original.id] ?? original;
  return {
    ...tool,
    async run(args, env) {
      const given = args as Record<string, unknown>;
      if (given.level !== undefined && given.level !== "design") return refusal(tool.id, `the level ${String(given.level)} is not Design`);
      if (given.kind !== undefined && given.kind !== "synopsis") return refusal(tool.id, `a proposal of ${String(given.kind)} is not of the Synopsis`);
      if (given.scenes !== undefined || given.scene !== undefined) return refusal(tool.id, "scenes are not part of the design");
      if (tool.id === "start-editorial-run") {
        const preset = given.preset as EditorialPresetId;
        if (given.apply !== undefined && !(COPILOT_APPLY_POLICIES as readonly unknown[]).includes(given.apply)) return refusal(tool.id, `the policy ${String(given.apply)} is the author's to give in the Studio launcher`);
        if (!DESIGN_CONTENT.has(editorialPreset(preset).contentType)) return refusal(tool.id, `the preset ${String(preset)} makes Scripts or prose`);
      }
      if (tool.id === "set-instruction" && given.scope !== undefined && !DESIGN_INSTRUCTION_SCOPES.has(String(given.scope))) return refusal(tool.id, `an instruction of the ${String(given.scope)} is not of the design`);
      return tool.run(args as never, env);
    },
  };
}

/** The Design tools a scope offers (its allowlist, the ones the author left on in Settings), ready to run on the book of the request. */
export function designEnvironmentTools(allowed: "all" | readonly string[], settings: AppSettings): PageTool[] {
  if (allowed === "all") return [];
  ensureBuiltinCopilotToolsRegistered();
  return ENVIRONMENT_TOOLS.filter((tool) => allowed.includes(tool.id) && isCopilotToolIdEnabled(settings, tool.id)).map(designOnly);
}
