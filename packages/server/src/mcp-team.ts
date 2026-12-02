import {
  TEAM_FAMILIES,
  legacyTeamFilePaths,
  loadTeamProfiles,
  planTeamMigration,
  teamCapabilityOf,
  teamFilePaths,
  teamFamilyOf,
  type TeamFamily,
  type TeamProfile,
} from "narrarium-engine";
import { asInteger, asString, json, pageList, shorten, ToolError, type McpTool } from "./mcp-kit.js";
import { boolean, choice, integer, shape, string } from "./mcp-schema.js";

/**
 * The tools of the editorial team's two families of voices (mandate 2 §4): `list_team` lists the Provocateurs and the Guardians of the book as the engine
 * loads them for a run (built-in, the book's `provocateurs/` and `guardians/`, and its old voices not migrated yet), and `migrate_team` moves the book's old
 * voices (`wildcards/<slug>.md`, D10) to the two folders in one commit — the same explicit, idempotent migration the app's pages start. The account's
 * profiles are the web app's: a personal server reads the ones a run recorded.
 */

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
/** It moves files of the book, writing their content in the new folders in the same commit: nothing is lost, and a second call changes nothing. */
const MIGRATE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

/** Voices a page holds at most. */
export const TEAM_PAGE_MAX = 100;

function voiceView(profile: TeamProfile, whole: boolean): Record<string, unknown> {
  return {
    id: profile.id,
    family: profile.family,
    slug: profile.slug,
    name: profile.name,
    enabled: profile.enabled,
    builtin: profile.builtin,
    source: profile.source ?? "builtin",
    outputFormat: profile.outputFormat,
    audacity: profile.audacity,
    secrets: profile.secrets,
    workflows: profile.workflows.length ? profile.workflows : "all",
    capability: teamCapabilityOf(profile),
    ...(profile.legacyId ? { legacyId: profile.legacyId } : {}),
    ...(profile.path ? { path: profile.path } : {}),
    warnings: profile.warnings ?? [],
    mandate: profile.mandate,
    ...(whole ? { temperament: profile.temperament, canonRespect: profile.canonRespect, domain: profile.domain, prompt: profile.body } : {}),
  };
}

const listTeam: McpTool = {
  name: "list_team",
  title: "List the Provocateurs and the Guardians",
  description: "Lists the voices of the book's editorial team, as the engine loads them for a run: the Provocateurs (divergent ideas, objections, radical alternatives; the Devil's Advocate is one) and the Guardians (they defend what works, contest what makes it worse and propose coherent improvements; they are not auditors — list_auditors lists those). Each with its id (what editorial_start takes in `provocateurs` and `guardians`), its family, whether it is on, where it comes from (builtin, book, or a book's old voice not migrated yet), the workflows it takes part in, the router task it is asked through, its old id when it came from the old container, and the warnings of its file (a voice with warnings never runs). `voice` gives one whole, with its prompt. `pendingMigration` counts the book's old voice files (`wildcards/`) that migrate_team would move.",
  scope: "read",
  annotations: READ_ONLY,
  inputSchema: shape({
    family: choice("Only one family: provocateur or guardian (the old names sentinel and weaver are read as guardian).", ["provocateur", "guardian", "sentinel", "weaver"]),
    voice: string("One voice by its id (`provocateur:poet`, `guardian:custom:<key>`, an old `wildcard:…` id) or its slug: given whole.", { maxLength: 140 }),
    enabledOnly: boolean("Only the voices that are on (default false: all, with `enabled` saying which are off)."),
    offset: integer("Voice to start from (default 0).", 0, 10_000),
    limit: integer(`How many voices to return (default 50, at most ${TEAM_PAGE_MAX}).`, 1, TEAM_PAGE_MAX),
  }),
  async run(context, args) {
    const { store } = context.runtime;
    const snapshot = await context.snapshot();
    const paths = [...snapshot.files.keys()];
    context.touch(...teamFilePaths(paths), ...legacyTeamFilePaths(paths));
    const read = await loadTeamProfiles(store, { language: snapshot.book.language || "en", paths });
    const wanted = asString(args.voice)?.trim();
    if (wanted) {
      const profile = read.team.find((entry) => entry.id === wanted || entry.legacyId === wanted || entry.slug === wanted);
      if (!profile) throw new ToolError("not_found", `There is no Provocateur or Guardian "${shorten(wanted, 60)}": list_team without \`voice\` lists them.`);
      return json({ total: 1, voices: [voiceView(profile, true)] });
    }
    const family: TeamFamily | undefined = teamFamilyOf(asString(args.family));
    const kept = read.team.filter((profile) => (!family || profile.family === family) && (args.enabledOnly !== true || profile.enabled));
    const page = pageList(kept, asInteger(args.offset, 0), asInteger(args.limit, 50));
    return json({
      total: page.total,
      offset: page.offset,
      limit: page.limit,
      nextOffset: page.nextOffset,
      families: Object.fromEntries(TEAM_FAMILIES.map((entry) => [entry, read.team.filter((profile) => profile.family === entry).length])),
      voices: page.slice.map((profile) => voiceView(profile, false)),
      pendingMigration: legacyTeamFilePaths(paths).length,
      ...(read.leftovers.length ? { leftovers: read.leftovers } : {}),
    });
  },
};

const migrateTeam: McpTool = {
  name: "migrate_team",
  title: "Move the old voices to the Provocateurs and the Guardians",
  description: "Moves the book's old voices (`wildcards/<slug>.md`, the old container «Fuori dal coro») to `provocateurs/<slug>.md` and `guardians/<slug>.md`, in one commit: each with its id mapped (`wildcard:poet` → `provocateur:poet`), its old id kept as `legacy_id`, the fields the author really changed, its prompt and every key this version does not know; the old file is removed in the same commit. A file that cannot be read is left where it is, and said; a second call changes nothing. With `dryRun` it only says what it would do.",
  scope: "write",
  annotations: MIGRATE,
  inputSchema: shape({
    dryRun: boolean("Only say what would be moved, and what would be left and why: nothing is written."),
  }),
  async run(context, args) {
    const { store } = context.runtime;
    context.books.assertNotInMaintenance();
    const snapshot = await context.snapshot();
    context.touch(...legacyTeamFilePaths(snapshot.files.keys()), ...teamFilePaths(snapshot.files.keys()));
    const plan = await planTeamMigration(store);
    const summary = { moved: plan.moved, skipped: plan.skipped, leftovers: plan.leftovers, notes: plan.notes };
    if (args.dryRun === true || !plan.moved.length) return json({ committed: false, ...summary });
    const commit = await context.commit(plan.changes, `Team: ${plan.moved.length} ${plan.moved.length === 1 ? "voice" : "voices"} moved to the Provocateurs and the Guardians`);
    return json({ committed: true, ...summary, ...(commit ? { commit } : {}) });
  },
};

export const TEAM_READ_TOOLS: readonly McpTool[] = [listTeam];
export const TEAM_WRITE_TOOLS: readonly McpTool[] = [migrateTeam];
