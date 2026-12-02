import { scriptGhostwriterBrief, type ScriptBriefSecret, type ScriptGhostwriterBrief } from "narrarium/script";
import { referencedChapterNumber } from "../book/context.js";
import type { BookStore } from "../book/store.js";
import { parseMarkdown } from "../markdown/frontmatter.js";
import { findSceneScript, type ScriptSceneTarget } from "./identity.js";

/**
 * What the Ghostwriter receives of a scene's Script (F-S2), read from the book: the brief itself (`scriptGhostwriterBrief`, and `scriptForReaders` for a
 * simulated reader) is the core's (`narrarium/script`), so that every host — the browser, the engine, the personal server, the legacy MCP — sends the
 * same safe direction and never a truth the scene may not know.
 */

// ─── From the book ───────────────────────────────────────────────────────────

const CANON_FOLDERS: Record<string, string> = { character: "characters", location: "locations", item: "items", faction: "factions" };

function frontmatterOf(content: string): Record<string, unknown> {
  const document = parseMarkdown(content);
  return document.error ? {} : document.frontmatter;
}

/**
 * The brief of a scene's script, read from the book: the number of its chapter, the thresholds of the secrets (from their frontmatter: their text is
 * never read here), the names of the characters, places, items and factions it names. `null` when the scene has no script.
 */
export async function scriptWritingContext(store: BookStore, target: ScriptSceneTarget): Promise<(ScriptGhostwriterBrief & { path: string; hash: string; chapterNumber?: number; sceneUid?: string }) | null> {
  const file = await findSceneScript(store, target);
  if (!file) return null;
  const frontmatter = frontmatterOf(file.content);
  const paths = (await store.list()).map((entry) => entry.path);
  const chapterNumbers: Record<string, number> = {};
  for (const path of paths) {
    const match = /^chapters\/([^/]+)\/chapter\.md$/.exec(path);
    if (!match) continue;
    const chapter = await store.read(path);
    const number = chapter ? Number(frontmatterOf(chapter.content).number) : Number.NaN;
    const fallback = referencedChapterNumber(match[1]);
    if (Number.isFinite(number) && number > 0) chapterNumbers[match[1]] = number;
    else if (fallback) chapterNumbers[match[1]] = fallback;
  }
  const chapterSlug = typeof frontmatter.chapter === "string" ? frontmatter.chapter.replace(/^chapter:/, "") : /^scripts\/([^/]+)\//.exec(file.path)?.[1] ?? "";
  const chapterNumber = chapterNumbers[chapterSlug] ?? referencedChapterNumber(chapterSlug);
  const secrets: ScriptBriefSecret[] = [];
  for (const path of paths.filter((entry) => /^secrets\/[^/]+\.md$/.test(entry))) {
    const secret = await store.read(path);
    if (!secret) continue;
    const data = frontmatterOf(secret.content);
    const ref = typeof data.id === "string" && data.id.trim() ? data.id.trim() : `secret:${path.slice("secrets/".length, -3)}`;
    const value = (key: string) => (typeof data[key] === "string" || typeof data[key] === "number" ? (data[key] as string | number) : undefined);
    secrets.push({ ref, revealIn: value("reveal_in"), knownFrom: value("known_from") });
  }
  const names: Record<string, string> = {};
  const refs = new Set(file.content.match(/\b(?:character|location|item|faction):[a-z0-9][a-z0-9-]*/gi) ?? []);
  for (const ref of refs) {
    const [kind, slug] = ref.split(":");
    const folder = CANON_FOLDERS[kind.toLowerCase()];
    const canon = folder ? await store.read(`${folder}/${slug}.md`) : null;
    const data = canon ? frontmatterOf(canon.content) : {};
    const label = typeof data.name === "string" ? data.name : typeof data.title === "string" ? data.title : undefined;
    if (label?.trim()) names[ref] = label.trim();
  }
  const brief = scriptGhostwriterBrief({ text: file.content, ...(chapterNumber ? { chapterNumber } : {}), secrets, chapterNumbers, names });
  const sceneUid = typeof frontmatter.scene_uid === "string" ? frontmatter.scene_uid : undefined;
  return { ...brief, path: file.path, hash: file.hash, ...(chapterNumber ? { chapterNumber } : {}), ...(sceneUid ? { sceneUid } : {}) };
}
