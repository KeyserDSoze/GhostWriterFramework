import { z } from "zod";
import { DESIGN_HISTORY_DIR, designRestore, designSnapshotChange, readDesignSnapshot, type DesignRestoreItem, type DesignSnapshot } from "narrarium-engine";
import { browserOutlineSource, type OutlineSource } from "@/outline/outlineSource";
import { commitWithJournal } from "@/outline/outlineJournal";
import { toolData, toolRefused, type ScopedToolOutcome } from "@/assistant/scopedTools";
import { openEnvironmentBook } from "@/assistant/environment/book";
import type { EnvironmentActionChange, EnvironmentActionOutcome, EnvironmentActionPreview } from "@/assistant/environment/ids";
import { propose, readFailure, toolGate, translator, type EnvironmentTool, type Translate } from "@/assistant/environment/shared";
import type { BookEntry } from "@/types/settings";

/**
 * Restoring a version of the Synopsis and the Bible from the chat: the «Restore» of the Design history of the Studio (`DesignHistory`), through the same engine
 * functions (`designRestore`, `designSnapshotChange`) and the same commit (the files as they are now are kept as a version of their own first, and the journal of the
 * Synopsis says it was the author's restore). The tool PROPOSES: the card lists every file that would change, each as it is now and as the version has it; nothing is
 * written before the author confirms, no AI is called, and a file that changed meanwhile refuses the restore. Without a version it lists the versions there are.
 */

export const restoreDesignSchema = z.object({
  /** The moment of the version (as the Studio lists it), or its file. */
  version: z.string().min(1).max(200).optional(),
}).strict();
export type RestoreDesignArgs = z.infer<typeof restoreDesignSchema>;

/** The most versions listed, and the most files a card shows with their before and after. */
const VERSIONS_LISTED = 10;
const FILES_SHOWN = 12;
const TEXT_SHOWN = 160;

interface Version {
  path: string;
  snapshot: DesignSnapshot;
}

async function versionsOf(source: OutlineSource): Promise<Version[]> {
  const files = await source.readFolder?.(`${DESIGN_HISTORY_DIR}/`).catch(() => []) ?? [];
  return files
    .map((file) => ({ path: file.path, snapshot: readDesignSnapshot(file.content) }))
    .filter((version): version is Version => version.snapshot !== null)
    .sort((left, right) => right.snapshot.at.localeCompare(left.snapshot.at));
}

/** The Synopsis and the Bible as they are now, with the hash of each file: what a version compares with. */
async function currentFiles(source: OutlineSource) {
  const [outline, bible] = await Promise.all([source.files(), source.readFolder ? source.readFolder("bible/") : Promise.resolve([])]);
  return [...outline, ...bible];
}

function findVersion(versions: readonly Version[], wanted: string): Version | undefined {
  const text = wanted.trim();
  return versions.find((version) => version.snapshot.at === text || version.path === text) ?? versions.find((version) => version.path.includes(text.replace(/[:.]/g, "-")));
}

const short = (text: string | null, none: string): string => {
  if (text === null) return none;
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > TEXT_SHOWN ? `${clean.slice(0, TEXT_SHOWN - 1).trimEnd()}…` : clean || none;
};

function changeRow(t: Translate, item: DesignRestoreItem): EnvironmentActionChange {
  return { label: item.path, before: short(item.before, t("environmentCopilot.restore.absent")), after: short(item.after, t("environmentCopilot.restore.goes")) };
}

export const restoreDesignVersion: EnvironmentTool = {
  id: "restore-design-version",
  description: "Proposes to restore a version of the Synopsis and the Bible kept in the book's design history (the Studio's «Design history»): without `version` it lists the versions (`version` is a moment of that list); with one it shows every file that would change, as it is now and as the version has it. The files as they are now are kept as a version first, so the restore can be taken back. No AI is called; the author confirms it",
  args: '{"version"?:"2026-11-02T10:15:00.000Z"}',
  schema: restoreDesignSchema as unknown as z.ZodType<never>,
  async run(raw, env): Promise<ScopedToolOutcome> {
    const args = raw as RestoreDesignArgs;
    const gate = toolGate("restore-design-version", env);
    if (gate) return toolRefused("restore-design-version", gate);
    const t = translator(env);
    try {
      const source = browserOutlineSource(env.book, env.branch);
      const versions = await versionsOf(source);
      if (!args.version) {
        if (!versions.length) return toolData("restore-design-version", t("environmentCopilot.restore.none"));
        return toolData("restore-design-version", [t("environmentCopilot.restore.list", { count: versions.length }), ...versions.slice(0, VERSIONS_LISTED).map((version) => `- ${version.snapshot.at} · ${t(`environmentCopilot.restore.reason.${version.snapshot.reason}`)} · ${t("environmentCopilot.restore.files", { count: Object.keys(version.snapshot.files).length })}`)].join("\n"));
      }
      const version = findVersion(versions, args.version);
      if (!version) return toolRefused("restore-design-version", t("environmentCopilot.restore.unknown", { version: args.version }));
      const { items } = designRestore(version.snapshot, await currentFiles(source));
      if (!items.length) return toolRefused("restore-design-version", t("environmentCopilot.restore.same", { at: version.snapshot.at }));
      const book = await openEnvironmentBook(env.book, env.branch);
      const shown = items.slice(0, FILES_SHOWN);
      const preview: EnvironmentActionPreview = {
        title: t("environmentCopilot.restore.title", { at: version.snapshot.at, count: items.length }),
        lines: items.map((item) => t(`environmentCopilot.restore.kind.${item.kind}`, { path: item.path })),
        changes: shown.map((item) => changeRow(t, item)),
        warnings: [
          ...(items.length > shown.length ? [t("environmentCopilot.restore.more", { count: items.length - shown.length })] : []),
          t("environmentCopilot.restore.keeps"),
          t("environmentCopilot.restore.noAi"),
        ],
        confirm: t("environmentCopilot.restore.confirm"),
      };
      return propose({ env, book, tool: "restore-design-version", args: { version: version.snapshot.at }, preview, paths: items.map((item) => item.path) });
    } catch (error) {
      return readFailure("restore-design-version", env, error);
    }
  },
};

/** What a confirmed restore did: the commit of the Studio's «Restore», after reading the version and the files again. */
export async function executeDesignRestore(input: { rawArgs: unknown; book: BookEntry; branch: string; t: Translate; now: Date; language?: string }): Promise<{ status: EnvironmentActionOutcome["status"]; text: string; changedPaths: string[] }> {
  const args = restoreDesignSchema.parse(input.rawArgs);
  const { t } = input;
  const source = browserOutlineSource(input.book, input.branch);
  const version = args.version ? findVersion(await versionsOf(source), args.version) : undefined;
  if (!version) return { status: "refused", text: t("environmentCopilot.restore.unknown", { version: args.version ?? "" }), changedPaths: [] };
  const now = await currentFiles(source);
  const { changes } = designRestore(version.snapshot, now);
  if (!changes.length) return { status: "refused", text: t("environmentCopilot.restore.same", { at: version.snapshot.at }), changedPaths: [] };
  const kept = designSnapshotChange(now, { at: input.now.toISOString(), reason: "restore" });
  await commitWithJournal(source, [...(kept ? [kept] : []), ...changes], `Synopsis: restore the version of ${version.snapshot.at}`, { by: "author", ...(input.language ? { language: input.language } : {}), note: `Restore the version of ${version.snapshot.at}` });
  return { status: "done", text: t("environmentCopilot.restore.done", { count: changes.length, at: version.snapshot.at }), changedPaths: [...changes.map((change) => change.path), ...(kept ? [kept.path] : [])] };
}
