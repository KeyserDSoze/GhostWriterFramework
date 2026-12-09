import type { BookSnapshot } from "../book/snapshot.js";
import type { BookStore } from "../book/store.js";
import type { ProsePayload } from "../editorial/payloads.js";
import { parseMarkdown } from "../markdown/frontmatter.js";
import { truncate } from "../util/text.js";
import { writingScriptSource } from "./script.js";
import type { WritingScriptContext, WritingScriptPort } from "./request.js";
import { listWritingUnits, type WritingChapter } from "./units.js";

/**
 * What a prose run of the editorial engine works from besides the consolidated text (wave 2, §7): the author's WORKING DRAFT of the chapter (or of the
 * scene of the run) and the SCRIPT of each scene, read through the Scripting's safe brief with whether it is consolidated — so that a chapter worked from a
 * draft or from a Script gets a coherent version, and a chapter written only as drafts (or Scripts) has its draft as the version to start from. A book
 * without drafts or Scripts gives nothing here: the run works as it always did.
 */

const DRAFT_MAX = 6000;
const SCRIPT_MAX = 4000;
const TOTAL_MAX = 24_000;

/** The working material of a chapter for a prose run. */
export interface WritingMaterial {
  /** The chapter as the Writing knows it (its folder, also when it is not written yet). */
  chapter?: { slug: string; number: number; title: string; uid?: string; draftOnly: boolean };
  /** The prompt block: the working draft and the Scripts (empty: the chapter has neither). */
  text: string;
  /** The working draft as a version of the prose (its scenes keyed by their files), for a chapter that has no consolidated text yet. */
  draftBase?: ProsePayload;
  /** The files read, with their hashes. */
  sources: Array<{ kind: "draft" | "script"; path: string; hash: string }>;
  /** The scenes of the chapter that have a working draft or a Script, in order, with the draft's text and the Script's safe context: what a scene-by-scene write works from (`editorial/segments.ts`). */
  scenes: Array<{ slot: string; number: number; title: string; uid?: string; draft?: string; script?: WritingScriptContext }>;
}

async function bodyOf(store: Pick<BookStore, "read">, path: string): Promise<string> {
  const file = await store.read(path);
  if (!file) return "";
  const document = parseMarkdown(file.content);
  return document.error ? "" : document.body.trim();
}

/**
 * The working draft and the Scripts of chapter `chapter` (only those of the scene `scene`, the name of its file, when the run is about one scene). `units`:
 * the Writing's units when the caller has them; `script`: the host's Script source (the engine's safe brief by default).
 */
export async function writingMaterial(store: BookStore, snapshot: BookSnapshot, input: { chapter: number; scene?: string; units?: readonly WritingChapter[]; script?: WritingScriptPort }): Promise<WritingMaterial> {
  const units = input.units ?? (await listWritingUnits(store, { snapshot }));
  const unit = units.find((entry) => entry.number === input.chapter);
  if (!unit) return { text: "", sources: [], scenes: [] };
  const chapter = { slug: unit.slug, number: unit.number, title: unit.title, ...(unit.uid ? { uid: unit.uid } : {}), draftOnly: unit.draftOnly };
  const scenes = unit.scenes.filter((scene) => !input.scene || scene.slot === input.scene);
  const sources: WritingMaterial["sources"] = [];
  const draftParts: string[] = [];
  const draftScenes: ProsePayload["scenes"] = [];
  const sceneSources = new Map<string, WritingMaterial["scenes"][number]>();
  const sceneOf = (scene: (typeof scenes)[number]) => {
    let entry = sceneSources.get(scene.slot);
    if (!entry) {
      entry = { slot: scene.slot, number: scene.number, title: scene.title, ...(scene.uid ? { uid: scene.uid } : {}) };
      sceneSources.set(scene.slot, entry);
    }
    return entry;
  };
  if (!input.scene && unit.draft) {
    const notes = await bodyOf(store, unit.draft.path);
    if (notes) {
      draftParts.push(`### The chapter's notes\n${truncate(notes, DRAFT_MAX)}`);
      sources.push({ kind: "draft", path: unit.draft.path, hash: unit.draft.hash });
    }
  }
  for (const scene of scenes) {
    if (!scene.draft) continue;
    const body = await bodyOf(store, scene.draft.path);
    if (!body) continue;
    draftParts.push(`### Scene ${scene.number} «${scene.title}» (${scene.slot})\n${truncate(body, DRAFT_MAX)}`);
    draftScenes.push({ key: scene.slot, number: scene.number, title: scene.title, text: body });
    sceneOf(scene).draft = body;
    sources.push({ kind: "draft", path: scene.draft.path, hash: scene.draft.hash });
  }
  const scriptParts: string[] = [];
  const source = input.script ?? writingScriptSource;
  for (const scene of scenes) {
    if (!scene.script) continue;
    const context = await source({ store, chapter: unit.slug, scene: scene.slot }).catch(() => null);
    if (!context?.text.trim()) continue;
    scriptParts.push(`### Scene ${scene.number} «${scene.title}» — ${context.approved ? "CONSOLIDATED: follow its events in their order and its obligations" : "not consolidated yet: a suggestion (where it differs, the plan, the decisions and the author's draft win)"}\n${truncate(context.text, SCRIPT_MAX)}`);
    sources.push({ kind: "script", path: context.path, hash: context.hash });
    sceneOf(scene).script = context;
  }
  const text = [
    draftParts.length ? `THE AUTHOR'S WORKING DRAFT OF ${input.scene ? "THIS SCENE" : "THIS CHAPTER"} (her material, not the consolidated text: the events, facts and lines it settles are her direction; never contradict them without a decision):\n${draftParts.join("\n\n")}` : "",
    scriptParts.length ? `THE SCRIPT OF ${input.scene ? "THIS SCENE" : "EACH SCENE"} (the Scripting's direction of the scene, never prose to copy: its notation, references and labels stay out of the text):\n${scriptParts.join("\n\n")}` : "",
  ].filter(Boolean).join("\n\n");
  return {
    chapter,
    text: truncate(text, TOTAL_MAX),
    ...(draftScenes.length ? { draftBase: { kind: "prose", scenes: draftScenes } } : {}),
    sources,
    scenes: [...sceneSources.values()].sort((left, right) => left.number - right.number || left.slot.localeCompare(right.slot)),
  };
}
