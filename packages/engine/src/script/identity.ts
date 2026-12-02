import { splitScriptFile } from "narrarium/script";
import { isMap, parseDocument } from "yaml";
import type { BookStore } from "../book/store.js";
import { isUid } from "../refs/refs.js";
import { parseMarkdown } from "../markdown/frontmatter.js";

/**
 * Which script belongs to which scene (D16). A script records the stable uid of its scene and of its chapter (`scene_uid`, `chapter_uid`): the
 * association follows the uid first, so a scene renamed or renumbered keeps its script; a script without one (written before the uids) follows the
 * path that mirrors its scene, `scripts/<chapter>/<scene>.md`. Block ids inside a body (`id=b-…`) are optional, kept as they are, never required.
 */

/** Which scene: its script's path, the scene's stable uid, or the slugs of its chapter and of its file. */
export type ScriptSceneTarget = { path: string } | { sceneUid: string } | { chapter: string; scene: string };

/** The path of the script that mirrors a scene. */
export function sceneScriptPath(chapterSlug: string, sceneSlug: string): string {
  return `scripts/${chapterSlug}/${sceneSlug.replace(/\.md$/i, "")}.md`;
}

function frontmatterOf(content: string): Record<string, unknown> {
  const document = parseMarkdown(content);
  return document.error ? {} : document.frontmatter;
}

/** The script of a scene in the book: by path, by the scene's uid (as its script records it), or at the path that mirrors the scene. */
export async function findSceneScript(store: BookStore, target: ScriptSceneTarget): Promise<{ path: string; content: string; hash: string } | null> {
  if ("path" in target) return store.read(target.path);
  const scripts = (await store.list()).map((entry) => entry.path).filter((path) => /^scripts\/.+\.md$/.test(path)).sort();
  const byUid = async (uid: string, prefer?: string) => {
    for (const path of prefer ? [...scripts.filter((entry) => entry.startsWith(prefer)), ...scripts.filter((entry) => !entry.startsWith(prefer))] : scripts) {
      const file = await store.read(path);
      if (file && frontmatterOf(file.content).scene_uid === uid) return file;
    }
    return null;
  };
  if ("sceneUid" in target) return byUid(target.sceneUid);
  const scene = await store.read(`chapters/${target.chapter}/${target.scene}.md`);
  const uid = scene ? frontmatterOf(scene.content).uid : undefined;
  if (typeof uid === "string" && isUid(uid.trim(), "scene")) {
    const found = await byUid(uid.trim(), `scripts/${target.chapter}/`);
    if (found) return found;
  }
  return store.read(sceneScriptPath(target.chapter, target.scene));
}

/**
 * A script file with some keys of its frontmatter set (`set`) or taken out (`remove`): every other key, comment and byte of the frontmatter and the
 * body are kept. `null` when the frontmatter cannot be read: a file is never rewritten from what could be read of it. Unchanged when nothing changes.
 */
export function patchScriptFrontmatter(content: string, change: { set?: Record<string, unknown>; remove?: readonly string[] }): string | null {
  const split = splitScriptFile(content);
  const set = Object.entries(change.set ?? {}).filter(([, value]) => value !== undefined);
  const remove = (change.remove ?? []).filter((key) => !(change.set && key in change.set));
  if (!set.length && !remove.length) return content;
  if (split.frontmatter === null) return null;
  const document = parseDocument(split.frontmatter);
  if (document.errors.length || (document.contents !== null && !isMap(document.contents))) return null;
  let changed = false;
  for (const [key, value] of set) {
    if (JSON.stringify(document.toJSON()?.[key]) === JSON.stringify(value)) continue;
    document.set(key, value);
    changed = true;
  }
  for (const key of remove) {
    if (!document.has(key)) continue;
    document.delete(key);
    changed = true;
  }
  if (!changed) return content;
  const eol = /\r\n/.test(split.prefix) ? "\r\n" : "\n";
  const yaml = isMap(document.contents) && document.contents.items.length ? document.toString().replace(/\n$/, "").replace(/\n/g, eol) : "";
  const head = /^\uFEFF?---\r?\n/.exec(split.prefix)?.[0] ?? `---${eol}`;
  const tail = split.prefix.slice(head.length + split.frontmatter.length);
  return `${head}${yaml}${split.frontmatter || !yaml ? "" : eol}${tail}${split.body}`;
}

/**
 * A script file with the uids of its scene and chapter recorded (`scene_uid`, `chapter_uid`), every other key, comment and byte of its frontmatter and
 * its body kept. Unchanged when the uids are already there or none is given; a frontmatter that cannot be read is never rewritten (unchanged too).
 */
export function withScriptIdentity(content: string, identity: { sceneUid?: string; chapterUid?: string }): string {
  return patchScriptFrontmatter(content, { set: { scene_uid: identity.sceneUid?.trim() || undefined, chapter_uid: identity.chapterUid?.trim() || undefined } }) ?? content;
}
