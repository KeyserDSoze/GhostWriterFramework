import type { AppSettings, ChatCapability } from "@/types/settings";

/**
 * What the settings of the old container («Fuori dal coro») become for the Provocateurs and the Guardians (D10): its route, the tag of its models and the
 * switch of its Copilot tool are copied to each family that has none of its own. Nothing is removed (the old values keep serving an older app, and the
 * router follows the old route while a family has none), and a second run changes nothing. Pure and without the engine: the team pages run it when the
 * author moves the old profiles, never the app's start.
 */

const LEGACY_TASK = "wildcards" satisfies ChatCapability;
const FAMILY_TASKS = ["provocateurs", "guardians"] as const satisfies readonly ChatCapability[];
const LEGACY_TOOL = "ask-wildcards";
const FAMILY_TOOLS = ["ask-provocateurs", "ask-guardians"] as const;

export type TeamSettingsSource = Pick<AppSettings, "taskRouting" | "aiIntegrations" | "copilotTools">;

export interface TeamSettingsMigration {
  /** The settings that change, whole (none when nothing does). */
  patch: Partial<TeamSettingsSource>;
  /** What is copied, one line each: `route:<task>`, `tag:<integration>/<model>`, `tool:<id>`. */
  changes: string[];
}

export function migrateTeamSettings(settings: TeamSettingsSource): TeamSettingsMigration {
  const changes: string[] = [];
  const patch: Partial<TeamSettingsSource> = {};
  const legacyRoute = settings.taskRouting?.[LEGACY_TASK];
  if (legacyRoute) {
    const missing = FAMILY_TASKS.filter((task) => !settings.taskRouting?.[task]);
    if (missing.length) {
      patch.taskRouting = { ...settings.taskRouting, ...Object.fromEntries(missing.map((task) => [task, structuredClone(legacyRoute)])) };
      changes.push(...missing.map((task) => `route:${task}`));
    }
  }
  const tagsBefore = changes.length;
  const aiIntegrations = (settings.aiIntegrations ?? []).map((integration) => {
    if (!Array.isArray(integration.chatModels)) return integration;
    let changed = false;
    const chatModels = integration.chatModels.map((model) => {
      const capabilities = Array.isArray(model.capabilities) ? model.capabilities : [];
      const missing = capabilities.includes(LEGACY_TASK) ? FAMILY_TASKS.filter((task) => !capabilities.includes(task)) : [];
      if (!missing.length) return model;
      changed = true;
      changes.push(`tag:${integration.id}/${model.id}`);
      return { ...model, capabilities: [...capabilities, ...missing] };
    });
    return changed ? { ...integration, chatModels } : integration;
  });
  if (changes.length > tagsBefore) patch.aiIntegrations = aiIntegrations;
  const legacyTool = settings.copilotTools?.toolOverrides?.[LEGACY_TOOL];
  if (legacyTool) {
    const missing = FAMILY_TOOLS.filter((id) => !settings.copilotTools.toolOverrides[id]);
    if (missing.length) {
      patch.copilotTools = { ...settings.copilotTools, toolOverrides: { ...settings.copilotTools.toolOverrides, ...Object.fromEntries(missing.map((id) => [id, { ...legacyTool }])) } };
      changes.push(...missing.map((id) => `tool:${id}`));
    }
  }
  return { patch, changes };
}
