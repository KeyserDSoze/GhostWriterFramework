import type { BookStore } from "../book/store.js";
import { loadConsolidationLedger } from "../editorial/consolidation/ledger.js";
import { parseMarkdown } from "../markdown/frontmatter.js";
import { scriptWritingContext } from "../script/context.js";
import { scriptFingerprint } from "../script/units.js";
import type { WritingScriptContext, WritingScriptPort } from "./request.js";

/**
 * The Script of a scene as the Writing reads it (B25, F-S2): only through the Scripting's safe brief (`scriptWritingContext`: the direction of the scene,
 * never what the scene may not know — a truth before its threshold, what a dialogue hides, the author's comments), with whether it is APPROVED: its record
 * in the Scripting's ledger (`editorial/consolidation/scripting.yml`, by the scene's uid or by `scene:<chapter>#<scene>`) says `consolidated`, and the copy
 * kept with that record is the Script as it is now (a Script changed after it was consolidated, or reopened, is a suggestion again). The same source for
 * every host: the web app, the personal server and the tools.
 */

/** The refs a scene's Script may have in the Scripting's ledger: by the scene's stable uid, else by its place. */
function scriptUnitRefs(chapter: string, scene: string, uids: ReadonlyArray<string | undefined>): string[] {
  return [...new Set([...uids.filter((uid): uid is string => Boolean(uid?.trim())).map((uid) => `scene:${uid.trim()}`), `scene:${chapter}#${scene}`])];
}

async function sceneUid(store: Pick<BookStore, "read">, chapter: string, scene: string): Promise<string | undefined> {
  for (const path of [`chapters/${chapter}/${scene}.md`, `drafts/${chapter}/${scene}.md`]) {
    const file = await store.read(path);
    if (!file) continue;
    const document = parseMarkdown(file.content);
    const uid = document.error ? undefined : document.frontmatter.uid;
    if (typeof uid === "string" && uid.trim()) return uid.trim();
  }
  return undefined;
}

/**
 * Whether the Script (with `content` as it is now) is consolidated: a record of the Scripting's ledger for one of its refs is `consolidated` for this very
 * Script — its fingerprint (`scriptFingerprint`, the Scripting's) or its baseline is this text. A ledger that cannot be read approves nothing.
 */
async function scriptApproved(store: Pick<BookStore, "read">, refs: readonly string[], content: string): Promise<boolean> {
  const ledger = await loadConsolidationLedger(store, "scripting");
  if (ledger.unreadable) return false;
  for (const ref of refs) {
    const record = ledger.ledger.records.find((entry) => entry.ref === ref);
    if (record?.status !== "consolidated") continue;
    if (record.fingerprint === scriptFingerprint(content)) return true;
    if (!record.baseline?.path) continue;
    const baseline = await store.read(record.baseline.path);
    if (baseline?.content === content) return true;
  }
  return false;
}

/** The safe context of a scene's Script for the Ghostwriter, with whether it is approved; `null` when the scene has no Script. */
export async function writingScriptContext(store: BookStore, target: { chapter: string; scene: string }): Promise<WritingScriptContext | null> {
  const context = await scriptWritingContext(store, { chapter: target.chapter, scene: target.scene });
  // A Script with nothing the scene could be written from (no goal, event, line or obligation: only the brief's heading) is no source.
  if (!context || !/\n\s*\n/.test(context.text.trim())) return null;
  const file = await store.read(context.path);
  if (!file) return null;
  const refs = scriptUnitRefs(target.chapter, target.scene, [context.sceneUid, await sceneUid(store, target.chapter, target.scene)]);
  return { text: context.text, path: context.path, hash: file.hash, approved: await scriptApproved(store, refs, file.content), ...(context.forbidden.length ? { forbidden: context.forbidden } : {}) };
}

/** The default Script source of a Ghostwriter request (`WritingScriptPort`): the Scripting's safe brief of the scene, read from the book. */
export const writingScriptSource: WritingScriptPort = ({ store, chapter, scene }) => writingScriptContext(store, { chapter, scene });
