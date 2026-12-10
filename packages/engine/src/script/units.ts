import { splitScriptFile } from "narrarium/script";
import { textFingerprint } from "../book/freeze.js";
import type { OutlineChapterEntry } from "../book/outline.js";
import { parseMarkdown } from "../markdown/frontmatter.js";
import { designDependency, designUnitRef } from "../editorial/consolidation/units.js";
import type { ConsolidationDependency, ConsolidationUnit } from "../editorial/consolidation/types.js";

/**
 * The units of the Scripting environment (mandate 2 §6.4, B17, B19): the Script of every scene and the Scripts of every chapter, with the identities the
 * other environments share — a chapter is `chapter:<uid>` (the uid of its Synopsis entry, else of the chapter; `chapter:<number>` for one made before uids
 * existed), a scene `scene:<uid>` (`scene:<chapter>#<slot>` before uids). A Script's fingerprint is its body (its frontmatter aside: recording an id never
 * makes it «changed»); a chapter's is the list of its scenes' fingerprints in their order. Both depend on the entry of the Synopsis of their chapter: when
 * the entry changes after a Script was consolidated, the Script is possibly stale (`unitConsolidationState`), never rewritten. The prose of a scene depends
 * on its Script the same way (`scriptingDependency`).
 */

/** The ref of the Scripting unit of a scene: its uid, else the folder of its chapter and its slot. */
export function scriptingSceneRef(scene: { sceneUid?: string; chapter: string; slot: string }): string {
  return scene.sceneUid?.trim() ? `scene:${scene.sceneUid.trim()}` : `scene:${scene.chapter}#${scene.slot}`;
}

/**
 * The ref of the Scripting unit of a chapter: the same as its Design unit (its entry's uid, else its number) whenever the chapter has an entry in the Synopsis, so that the ref
 * stays the same when the chapter is written and gets its own uid (an entry made without a uid would otherwise change from `chapter:N` to `chapter:<uid>` and lose its
 * consolidation). Without an entry: the chapter's uid, else its number.
 */
export function scriptingChapterRef(chapter: { entry?: Pick<OutlineChapterEntry, "number" | "frontmatter">; uid?: string; number: number }): string {
  if (chapter.entry) return designUnitRef(chapter.entry);
  return chapter.uid?.trim() ? `chapter:${chapter.uid.trim()}` : `chapter:${chapter.number}`;
}

const normalized = (body: string) => body.replace(/\r\n?/g, "\n").trim();

/** The fingerprint of a Script: its body, line endings and the blank lines around it aside. `null` for an empty one. */
export function scriptFingerprint(content: string): string | null {
  const body = normalized(splitScriptFile(content).body);
  return body ? textFingerprint(body) : null;
}

/** What the Script of a scene says it was made from (`upstream` of its frontmatter: the Synopsis entry and its fingerprint then). */
export function scriptUpstream(content: string): ConsolidationDependency[] {
  const document = parseMarkdown(content);
  if (document.error || !Array.isArray(document.frontmatter.upstream)) return [];
  return document.frontmatter.upstream.flatMap((entry): ConsolidationDependency[] => {
    if (!entry || typeof entry !== "object") return [];
    const value = entry as Record<string, unknown>;
    return (value.level === "design" || value.level === "scripting" || value.level === "writing") && typeof value.ref === "string" && typeof value.fingerprint === "string" ? [{ level: value.level, ref: value.ref, fingerprint: value.fingerprint }] : [];
  });
}

/** A scene as the Scripting reads it: its place, its Script (the whole file, `null` when it has none), its ids. */
export interface ScriptingSceneInput {
  chapter: string;
  chapterNumber: number;
  slot: string;
  title: string;
  sceneUid?: string;
  path: string;
  content: string | null;
  /** The entry of the Synopsis of its chapter, when it has one. */
  entry?: OutlineChapterEntry;
}

/** The unit of a scene's Script. */
export function scriptingSceneUnit(scene: ScriptingSceneInput): ConsolidationUnit {
  const document = scene.content === null ? null : parseMarkdown(scene.content);
  const fingerprint = scene.content === null ? null : scriptFingerprint(scene.content);
  const dependency = scene.entry ? designDependency(scene.entry) : undefined;
  return {
    level: "scripting",
    ref: scriptingSceneRef(scene),
    label: `Chapter ${scene.chapterNumber} — ${scene.title}`,
    fingerprint: document?.error ? null : fingerprint,
    empty: !fingerprint,
    ...(document?.error ? { unreadable: true } : {}),
    path: scene.path,
    dependencies: dependency ? [dependency] : [],
    chapter: scene.chapterNumber,
  };
}

/** The unit of a chapter's Scripts: its scenes' Scripts in order (the scenes without one count as empty), the baseline their texts together. */
export function scriptingChapterUnit(chapter: { number: number; title: string; uid?: string; entry?: OutlineChapterEntry; scenes: ReadonlyArray<{ slot: string; content: string | null }> }): ConsolidationUnit {
  const scripted = chapter.scenes.filter((scene) => scene.content !== null && scriptFingerprint(scene.content));
  const unreadable = chapter.scenes.some((scene) => scene.content !== null && parseMarkdown(scene.content).error);
  const dependency = chapter.entry ? designDependency(chapter.entry) : undefined;
  return {
    level: "scripting",
    ref: scriptingChapterRef({ ...(chapter.entry ? { entry: chapter.entry } : {}), ...(chapter.uid ? { uid: chapter.uid } : {}), number: chapter.number }),
    label: chapter.title.trim() ? `Chapter ${chapter.number} — ${chapter.title.trim()}` : `Chapter ${chapter.number}`,
    fingerprint: scripted.length && !unreadable ? textFingerprint(JSON.stringify(chapter.scenes.map((scene) => [scene.slot, scene.content === null ? null : scriptFingerprint(scene.content)]))) : null,
    empty: !scripted.length,
    ...(unreadable ? { unreadable: true } : {}),
    baselineContent: chapter.scenes.filter((scene) => scene.content !== null).map((scene) => `=== ${scene.slot}\n${scene.content}`).join("\n"),
    dependencies: dependency ? [dependency] : [],
    chapter: chapter.number,
  };
}

/** What the prose of a scene depends on in Scripting: its Script, with the fingerprint it has now (for the Writing environment's units). */
export function scriptingDependency(unit: Pick<ConsolidationUnit, "ref" | "fingerprint">): ConsolidationDependency | undefined {
  return unit.fingerprint ? { level: "scripting", ref: unit.ref, fingerprint: unit.fingerprint } : undefined;
}

/**
 * The Synopsis entries a Script was made from that changed since (B19): the `upstream` its frontmatter records, against the entry as it is now. Empty when
 * the Script records none (written by hand) or the entry is the one it was made from.
 */
export function scriptUpstreamChanges(content: string, entry: OutlineChapterEntry | undefined): ConsolidationDependency[] {
  const now = entry ? designDependency(entry) : undefined;
  return scriptUpstream(content).filter((dependency) => dependency.level === "design" && (!now || now.ref !== dependency.ref || now.fingerprint !== dependency.fingerprint));
}
