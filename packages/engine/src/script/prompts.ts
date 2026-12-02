import { SCRIPT_GRAMMAR, analyzeScript, parseScriptDocument } from "narrarium/script";
import type { AiJsonSchema } from "../ai/types.js";
import { AiReplyRejectedError } from "../ai/types.js";
import { canonicalScriptBody, lostLockedBlocks, scriptBodyProblems } from "./candidates.js";

/**
 * What the Ghostwriter is told when it writes Scripts (B12) — in a point request («Generate scene scripts») and as the materializer of the Scripting
 * presets — and how its reply is read: strictly, with the shared lossless parser. A reply that misses a scene asked, writes prose instead of a Script, breaks
 * the syntax or loses a block the author locked is rejected with the reasons and asked again; a broken Script is never kept.
 */

/** The role and the rules of the Ghostwriter when it writes Scripts: the specialist of the Script syntax, regia not prose. */
export const SCRIPT_GHOSTWRITER_RULES = [
  "You are the Ghostwriter of this book acting as the specialist of the Narrarium Script syntax: you write the SCRIPT of each scene — its structured direction, a near-programmatic plan of the scene, never its prose.",
  "A Script says, in order: the events, actions, reactions, gestures and movements; the point of view, the place and the time; the conflicts; the rhythm and the tension; the emotions; what each character learns or keeps silent; the clues, setups, callbacks and payoffs; the transitions; the obligations (must / must_not / may) and the state at the start and at the end; the consequences.",
  "Dialogues are INTENTIONS: who speaks, what each wants, the subtext, the information that passes. Write a line out only when the Synopsis or the author gives its exact words, and mark it `exact=true`.",
  "Use stable references for the canon (`character:<slug>`, `location:<slug>`, `item:<slug>`, `faction:<slug>`, `secret:<slug>`): never invent a reference the canon does not have; say a new element in words.",
  "A secret the reader may not know yet goes in its own `{secret ref=secret:<slug> mode=protect|seed|partial|misdirect|reveal` block with what the page may show (`[surface]`), the truth for the writer (`[truth]`) and the words never to write (`[forbidden]`); never reveal it before its chapter.",
  "Keep every block the author locked (`locked=true`) exactly as it is, and the obligations of the Synopsis entry and of the network. Give important blocks an `id=` so that later versions can be compared block by block.",
  "Never write prose paragraphs: a Script made of prose is refused.",
].join("\n");

/** The syntax the Ghostwriter writes: the grammar of format 4 (stable text, cacheable). */
export function scriptSyntaxReference(): string {
  return `THE SCRIPT SYNTAX (Narrarium Script format 4 — write exactly this):\n${SCRIPT_GRAMMAR}`;
}

const text = (description: string) => ({ type: "string", description });

/** The properties of one scene of a reply of Scripts. */
const SCENE_PROPERTIES = {
  key: text("The key of the scene as given (its slot, `001-the-door`), or new-1, new-2 for a new scene."),
  number: { type: "number", description: "Its place in the chapter, from 1." },
  title: text("The title of the scene."),
  mode: { type: "string", enum: ["unchanged", "rewrite"], description: "unchanged: the Script given stands as it is (no script); rewrite: the whole new Script." },
  script: text("The whole body of the Script of the scene, in the Narrarium Script syntax (no frontmatter)."),
};

/** The tool the Ghostwriter answers a point request with: the Scripts of the scenes asked. */
export const SCRIPT_SCENES_TOOL: AiJsonSchema = {
  name: "script_scenes",
  description: "Return the Script of every scene asked, in order, in the Narrarium Script syntax.",
  parameters: {
    type: "object",
    properties: {
      rationale: text("How these Scripts realise the chapter's plan, in a few sentences."),
      assumptions: { type: "array", items: { type: "string" }, description: "What you assumed where the Synopsis and the author said nothing: proposals, never the author's will." },
      scenes: { type: "array", description: "Every scene asked, in order.", items: { type: "object", properties: SCENE_PROPERTIES, required: ["key", "number", "title", "mode"] } },
    },
    required: ["rationale", "scenes"],
  },
};

/** The schema of a version of Scripts (the payload of the Scripting presets). */
export function scriptVersionSchema(): Record<string, unknown> {
  return {
    type: "object",
    properties: { scenes: { type: "array", description: "The scenes of the chapter (or the scene of the run) in order: each unchanged, or rewritten whole.", items: { type: "object", properties: SCENE_PROPERTIES, required: ["key", "number", "title", "mode"] } } },
    required: ["scenes"],
  };
}

/** A scene of the version a reply starts from: its key (its slot), its place, its title and its Script. */
export interface ScriptReplyScene {
  key: string;
  number: number;
  title: string;
  body: string;
  sceneUid?: string;
}

/** The scenes of a reply, read: each with its key, place, title and Script body (valid), in order. */
export interface ScriptScenesReading {
  scenes: ScriptReplyScene[];
  problems: string[];
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * The scenes of a reply of Scripts read strictly: `previous` are the scenes it starts from (an unchanged scene keeps its Script; a rewritten one may not
 * lose their locked blocks), `required` the keys it must give (absent: those of `previous`), `allowNew` whether it may add scenes (new-1…). Returns the
 * scenes and the problems; `readScriptScenes` throws them.
 */
export function readScriptScenesReply(value: unknown, options: { previous?: readonly ScriptReplyScene[]; required?: readonly string[]; allowNew?: boolean } = {}): ScriptScenesReading {
  const reply = record(value);
  const items = Array.isArray(reply.scenes) ? reply.scenes.map(record) : [];
  const previous = new Map((options.previous ?? []).map((scene) => [scene.key, scene]));
  const problems: string[] = [];
  const scenes: ScriptReplyScene[] = [];
  if (!items.length) problems.push("no scene was given");
  const seen = new Set<string>();
  for (const [index, item] of items.slice(0, 200).entries()) {
    const key = (typeof item.key === "string" ? item.key.trim() : "") || `new-${index + 1}`;
    if (seen.has(key)) {
      problems.push(`the scene ${key} is given twice`);
      continue;
    }
    seen.add(key);
    const before = previous.get(key);
    const number = typeof item.number === "number" && Number.isSafeInteger(item.number) && item.number > 0 ? item.number : index + 1;
    const title = (typeof item.title === "string" ? item.title.trim() : "") || before?.title || `Scene ${number}`;
    if (!before && !/^new-\d+$/.test(key)) {
      problems.push(`there is no scene ${key}: use the keys given, or new-1, new-2 for a new scene`);
      continue;
    }
    if (!before && !options.allowNew) {
      problems.push(`the scene ${key} is new, and no new scene is asked here`);
      continue;
    }
    if (item.mode === "unchanged") {
      if (!before) problems.push(`the scene ${key} is unchanged but there is no such scene`);
      else if (!before.body.trim()) problems.push(`the scene ${key} has no Script yet: write it`);
      else scenes.push({ ...before, number, title });
      continue;
    }
    const body = typeof item.script === "string" ? canonicalScriptBody(item.script) : "";
    const bodyProblems = body ? scriptBodyProblems(body) : ["the Script is missing"];
    if (bodyProblems.length) {
      problems.push(`scene ${key}: ${bodyProblems.join("; ")}`);
      continue;
    }
    const lost = before ? lostLockedBlocks(before.body, body) : [];
    if (lost.length) {
      problems.push(`scene ${key} loses blocks the author locked (keep each exactly): ${lost.join("; ")}`);
      continue;
    }
    scenes.push({ key, number, title, body, ...(before?.sceneUid ? { sceneUid: before.sceneUid } : {}) });
  }
  for (const key of options.required ?? [...previous.keys()]) if (!seen.has(key)) problems.push(`the scene ${key} is missing: give it (unchanged or rewritten)`);
  return { scenes, problems };
}

/** `readScriptScenesReply`, throwing `AiReplyRejectedError` with the reasons (the caller asks again). */
export function readScriptScenes(value: unknown, options: Parameters<typeof readScriptScenesReply>[1] = {}): ScriptReplyScene[] {
  const reading = readScriptScenesReply(value, options);
  if (reading.problems.length) throw new AiReplyRejectedError(`The Scripts were rejected: ${reading.problems.join("; ")}.`);
  return reading.scenes;
}

/** The deterministic checks of a Script (its syntax and what it says), as lines that name the block: what a run's auditors receive for free (B14). */
export function scriptCheckLines(scenes: readonly ScriptReplyScene[]): Array<{ key: string; line: number; severity: "error" | "warning"; message: string; block?: string }> {
  const out: Array<{ key: string; line: number; severity: "error" | "warning"; message: string; block?: string }> = [];
  for (const scene of scenes) {
    const analysis = analyzeScript(parseScriptDocument(canonicalScriptBody(scene.body)));
    const idAt = new Map(Object.entries(analysis.ids).map(([id, line]) => [line, id]));
    for (const item of analysis.diagnostics) {
      if (item.severity !== "error" && item.severity !== "warning") continue;
      const block = idAt.get(item.line);
      out.push({ key: scene.key, line: item.line, severity: item.severity, message: item.message, ...(block ? { block } : {}) });
    }
  }
  return out;
}
