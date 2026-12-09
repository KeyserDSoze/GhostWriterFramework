import type { AiJsonSchema } from "../ai/types.js";
import { AiReplyRejectedError } from "../ai/types.js";
import { OUTLINE_DESIGN_FIELDS } from "../book/design.js";
import { clipText, truncate } from "../util/text.js";
import type { EditorialPayloadKind } from "./presets.js";
import { registerPayloadHooks } from "./hooks.js";
import { materializeProseSegments } from "./segments.js";
import { readScriptPayload, renderScriptPayload, scriptPayloadSchema, type ScriptPayload } from "../script/editorial.js";

export type { ScriptPayload } from "../script/editorial.js";

/**
 * The versions an editorial run makes, by kind: what the materializer (the Brainstormer or the Ghostwriter) returns, how it is read (strictly:
 * a reply missing what the version needs is rejected with the reason and asked again, never cut or guessed), and how a version is shown to
 * the agents that review it. A version is data of the run until it is applied: a description, a Synopsis, the design of a chapter or of its
 * scenes, prose, a proposal, a plan of corrections, or the fixes of findings.
 */

export const PAYLOAD_TEXT_MAX = 6000;
export const PAYLOAD_PROSE_MAX = 60_000;
export const PAYLOAD_LIST_MAX = 60;
/** A chapter's entry longer than this is prose, not a plan (A14). */
export const DESIGN_ENTRY_MAX = 3000;
/** Lines of dialogue written out that make a design a script (A14): dialogues are intentions. */
export const DESIGN_DIALOGUE_LINES_MAX = 3;

/** Every text of a design mapping, deep (the strings of its lists and records). */
function designTexts(value: unknown, depth = 0): string[] {
  if (depth > 4) return [];
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap((item) => designTexts(item, depth + 1));
  if (value && typeof value === "object") return Object.values(value as Record<string, unknown>).flatMap((item) => designTexts(item, depth + 1));
  return [];
}

/**
 * Why a design is not a plan (A14): the entry is prose (longer than `DESIGN_ENTRY_MAX`), or it writes a conversation out (more than
 * `DESIGN_DIALOGUE_LINES_MAX` lines of dialogue) instead of saying who speaks, what each wants and what passes.
 */
export function designProseProblems(texts: readonly string[]): string[] {
  const problems: string[] = [];
  const entry = texts[0] ?? "";
  if (entry.length > DESIGN_ENTRY_MAX) problems.push(`the entry is ${entry.length} characters long: a design is a plan, not prose (at most ${DESIGN_ENTRY_MAX})`);
  const dialogue = texts.join("\n").split(/\n+/).filter((line) => /^\s*(?:[—–]|-\s|«|“|"|„)/.test(line) && line.trim().length > 2).length;
  if (dialogue > DESIGN_DIALOGUE_LINES_MAX) problems.push(`it writes ${dialogue} lines of dialogue out: give the dialogues as intentions (who speaks, what each wants or hides, what passes), never written`);
  return problems;
}
export const PAYLOAD_CHAPTERS_MAX = 200;

export interface OverviewPayload {
  kind: "overview";
  description: string;
  logline: string;
  premise: string;
  genre: string;
  audience: string;
  themes: string[];
  messagesPrimary: string[];
  messagesSecondary: string[];
  experience: string;
  tone: string;
  conflicts: string[];
  characters: string[];
  development: string;
  ending: string;
  constraints: string[];
  /** What the version assumes where the author said nothing: proposals, never the author's will. */
  assumptions: string[];
  questions: string[];
}

export interface SynopsisPayload {
  kind: "synopsis";
  description?: string;
  chapters: Array<{ number: number; title: string; text: string; goal?: string; pov?: string[]; events?: string[]; ending?: string }>;
}

export interface ChapterDesignPayload {
  kind: "chapter-design";
  title?: string;
  text?: string;
  /** The design mapping as the outline keeps it (`OutlineChapterDesign` and the extended keys: function, state_start, state_end, dialogue_intents, contract, links_in, links_out, curve). */
  design: Record<string, unknown>;
}

export interface ScenePlanPayload {
  kind: "scene-plan";
  scenes: Array<Record<string, unknown> & { id: string; title: string; goal: string }>;
}

export interface ProsePayload {
  kind: "prose";
  /** `summary`: what the scene says, in a line or two, when the version was written scene by scene (the final takes it when the version is used). */
  scenes: Array<{ key: string; number: number; title: string; text: string; summary?: string }>;
}

export interface ProposalPayload {
  kind: "proposal";
  title: string;
  summary: string;
  proposals: Array<{ target: string; change: string; why: string }>;
}

export interface ReviewPlanPayload {
  kind: "review-plan";
  summary: string;
  corrections: Array<{ target: string; what: string; why: string; priority: "high" | "medium" | "low"; refs: string[] }>;
}

export interface ResolutionPayload {
  kind: "resolution";
  fixes: Array<{ finding: string; target: string; quote: string; replacement: string; why: string }>;
}

export interface ComparisonPayload {
  kind: "comparison";
  versions: Array<{ id: string; label: string; text: string }>;
}

export type EditorialPayload = OverviewPayload | SynopsisPayload | ChapterDesignPayload | ScenePlanPayload | ProsePayload | ProposalPayload | ReviewPlanPayload | ResolutionPayload | ComparisonPayload | ScriptPayload;

const text = (description: string) => ({ type: "string", description });
const list = (description: string) => ({ type: "array", items: { type: "string" }, description });

const DESIGN_PROPERTIES: Record<string, unknown> = {
  ...Object.fromEntries(OUTLINE_DESIGN_FIELDS.map((field) => [field.key, field.kind === "list" ? list(`The ${field.key} of the chapter, one item each.`) : field.kind === "flag" ? { type: "boolean" } : text(`The ${field.key} of the chapter.`)])),
  function: text("The narrative function of the chapter in the book (and in the saga)."),
  state_start: text("The situation and the characters' state when the chapter opens."),
  state_end: text("The situation and the characters' state when it closes."),
  dialogue_intents: {
    type: "array",
    description: "The significant dialogues as INTENTIONS, never written dialogue: who speaks, what each wants to get or hide, the subtext, the information that passes, the effect.",
    items: { type: "object", properties: { speakers: list("Who speaks."), aim: text("What the dialogue must obtain."), hides: text("What is hidden."), subtext: text("The subtext."), information: text("What information passes."), effect: text("The effect on the people in it.") }, required: ["speakers", "aim"] },
  },
  contract: {
    type: "object",
    description: "The narrative contract of the chapter: what must happen, what must not, what may, the end state and the freedom of the ghostwriter.",
    properties: { objective: text("The objective."), must: list("Verifiable obligations."), must_not: list("Prohibitions."), may: list("Optional elements."), results: list("The end state."), freedom: text("What the ghostwriter decides.") },
  },
  links_in: list("What it picks up from earlier chapters (or books): setups, promises, threads."),
  links_out: list("What it sets up for later chapters (or books)."),
  curve: { type: "object", description: "The planned emotional curve, 1-10 each (indicative).", properties: { tension: { type: "number" }, curiosity: { type: "number" }, surprise: { type: "number" }, engagement: { type: "number" }, impact: { type: "number" } } },
};

/** The JSON schema of the version of a payload kind, as the materializer must return it. */
export function payloadSchema(kind: EditorialPayloadKind): Record<string, unknown> {
  switch (kind) {
    case "overview":
      return {
        type: "object",
        properties: {
          description: text("The articulated description of the work (what outline/book.md would say), several paragraphs."),
          logline: text("One sentence."),
          premise: text("The premise."),
          genre: text("Genre."),
          audience: text("Audience."),
          themes: list("Themes."),
          messages_primary: list("The main messages the work communicates."),
          messages_secondary: list("Secondary messages."),
          experience: text("The experience the reader should have."),
          tone: text("Tone."),
          conflicts: list("The main conflicts."),
          characters: list("Main characters or archetypes, one line each."),
          development: text("How the story develops."),
          ending: text("The hypothesis of the ending."),
          constraints: list("Constraints the work respects."),
          assumptions: list("What you assumed where the author said nothing: proposals, never the author's will."),
          questions: list("Questions for the author that matter."),
        },
        required: ["description", "logline", "premise", "themes", "messages_primary", "experience", "conflicts", "development"],
      };
    case "synopsis":
      return {
        type: "object",
        properties: {
          description: text("The description of the book, when the version changes it."),
          chapters: {
            type: "array",
            description: "Every chapter of the Synopsis in order: the whole structure, not only what changes.",
            items: { type: "object", properties: { number: { type: "number" }, title: text("Hypothetical title."), text: text("What happens (no prose)."), goal: text("Why the chapter exists."), pov: list("Point of view."), events: list("Main events."), ending: text("How it closes.") }, required: ["number", "title", "text"] },
          },
        },
        required: ["chapters"],
      };
    case "chapter-design":
      return { type: "object", properties: { title: text("Hypothetical title."), text: text("What happens in the chapter (the entry of the Synopsis), no prose."), design: { type: "object", properties: DESIGN_PROPERTIES, required: ["goal", "events", "ending"] } }, required: ["design"] };
    case "scene-plan":
      return {
        type: "object",
        properties: {
          scenes: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: text("The id of an existing scene of the plan to keep it, or a new short id (s1, s2…)."),
                title: text("Title."),
                pov: text("Point of view."),
                goal: text("Objective of the scene."),
                beats: list("Beats in order."),
                dialogue_intents: DESIGN_PROPERTIES.dialogue_intents,
                tension: text("The tension."),
                transition: text("The transition to the next scene."),
                contract: DESIGN_PROPERTIES.contract,
              },
              required: ["id", "title", "goal", "beats"],
            },
          },
        },
        required: ["scenes"],
      };
    case "prose":
      return {
        type: "object",
        properties: {
          scenes: {
            type: "array",
            description: "The scenes of the version, in order. A scene left as it was: mode unchanged and no text; changed a little: mode edit with exact quotes and their replacements; rewritten: mode rewrite with the whole text.",
            items: {
              type: "object",
              properties: {
                key: text("The key of the scene as given (its file), or new-1, new-2 for a new scene."),
                number: { type: "number" },
                title: text("Title of the scene."),
                mode: { type: "string", enum: ["unchanged", "edit", "rewrite"] },
                text: text("The whole prose of the scene, for rewrite."),
                edits: { type: "array", items: { type: "object", properties: { quote: text("Exact text to replace, found once in the scene."), replacement: text("The new text.") }, required: ["quote", "replacement"] } },
              },
              required: ["key", "number", "title", "mode"],
            },
          },
        },
        required: ["scenes"],
      };
    case "proposal":
      return { type: "object", properties: { title: text("Title."), summary: text("The proposal in a few sentences."), proposals: { type: "array", items: { type: "object", properties: { target: text("What it changes (chapter, scene, file, thread)."), change: text("The change."), why: text("Why.") }, required: ["target", "change", "why"] } } }, required: ["title", "summary", "proposals"] };
    case "review-plan":
      return { type: "object", properties: { summary: text("The review in a few sentences."), corrections: { type: "array", items: { type: "object", properties: { target: text("Chapter or scene."), what: text("What to change."), why: text("Why."), priority: { type: "string", enum: ["high", "medium", "low"] }, refs: list("References.") }, required: ["target", "what", "why", "priority"] } } }, required: ["summary", "corrections"] };
    case "resolution":
      return { type: "object", properties: { fixes: { type: "array", description: "The smallest changes that resolve the findings: exact quote and replacement.", items: { type: "object", properties: { finding: text("The id of the finding."), target: text("The scene key."), quote: text("Exact text to replace."), replacement: text("The new text."), why: text("How it resolves the finding.") }, required: ["finding", "target", "quote", "replacement", "why"] } } }, required: ["fixes"] };
    case "comparison":
      return { type: "object", properties: {}, required: [] };
    case "script":
      return scriptPayloadSchema();
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function str(value: unknown, max = PAYLOAD_TEXT_MAX): string {
  return typeof value === "string" ? clipText(value.trim(), max) : typeof value === "number" ? String(value) : "";
}

function strings(value: unknown, max = PAYLOAD_LIST_MAX): string[] {
  const items = Array.isArray(value) ? value : typeof value === "string" ? value.split("\n") : [];
  return items.map((item) => str(item, 1200).replace(/^[-*•]\s+/, "")).filter(Boolean).slice(0, max);
}

function reject(problems: string[]): never {
  throw new AiReplyRejectedError(`The version was rejected: ${problems.join("; ")}.`);
}

/** What the materializer said besides the version: whether it kept the previous one on purpose, why, what changed, which ideas it integrated. */
export interface MaterializerReply {
  unchanged: boolean;
  rationale: string;
  changes: string[];
  integrated: string[];
  payload?: EditorialPayload;
}

/** The tool the materializer answers with. */
export function materializerTool(kind: EditorialPayloadKind): AiJsonSchema {
  return {
    name: "editorial_version",
    description: "Return the version of this round: the whole version, or unchanged with the reason when the previous one should stand.",
    parameters: {
      type: "object",
      properties: {
        unchanged: { type: "boolean", description: "True only when the previous version must stand as it is; then give the reason and no version." },
        rationale: text("Why this version (or why the previous one stands)."),
        changes: list("What changed from the previous version, one line each."),
        integrated: list("The ids of the ideas and findings this version integrates."),
        version: payloadSchema(kind),
      },
      required: ["unchanged", "rationale"],
    },
  };
}

/** Applies the edits of a prose scene to its previous text: each quote must be found exactly once, else the reply is rejected. */
export function applyProseEdits(previous: string, edits: ReadonlyArray<{ quote: string; replacement: string }>): { text?: string; problem?: string } {
  let output = previous;
  for (const edit of edits) {
    const quote = edit.quote;
    if (!quote) return { problem: "an edit has no quote" };
    const first = output.indexOf(quote);
    if (first < 0) return { problem: `the quote «${truncate(quote, 60)}» is not in the scene` };
    if (output.indexOf(quote, first + quote.length) >= 0) return { problem: `the quote «${truncate(quote, 60)}» is in the scene more than once` };
    output = `${output.slice(0, first)}${edit.replacement}${output.slice(first + quote.length)}`;
  }
  return { text: output };
}

/**
 * The reply of the materializer read strictly. `previous` is the version it worked from (prose edits apply to it). Throws `AiReplyRejectedError`
 * with the reasons when the version is not usable (missing fields, an edit whose quote is not found, a scene without text, a version that is
 * neither given nor declared unchanged).
 */
export function readMaterializerReply(value: unknown, kind: EditorialPayloadKind, previous: EditorialPayload | undefined): MaterializerReply {
  const reply = record(value);
  const unchanged = reply.unchanged === true;
  const rationale = str(reply.rationale, 2000);
  const changes = strings(reply.changes);
  const integrated = strings(reply.integrated).map((id) => id.trim());
  if (!rationale) reject(["the rationale is missing"]);
  if (unchanged) {
    if (!previous) reject(["there is no previous version to keep: make one"]);
    return { unchanged, rationale, changes: [], integrated, payload: previous };
  }
  const version = record(reply.version);
  const problems: string[] = [];
  let payload: EditorialPayload | undefined;
  switch (kind) {
    case "overview": {
      const description = str(version.description);
      if (!description) problems.push("the description is missing");
      payload = {
        kind,
        description,
        logline: str(version.logline, 600),
        premise: str(version.premise, 2000),
        genre: str(version.genre, 200),
        audience: str(version.audience, 600),
        themes: strings(version.themes, 20),
        messagesPrimary: strings(version.messages_primary, 20),
        messagesSecondary: strings(version.messages_secondary, 20),
        experience: str(version.experience, 2000),
        tone: str(version.tone, 600),
        conflicts: strings(version.conflicts, 20),
        characters: strings(version.characters, 40),
        development: str(version.development),
        ending: str(version.ending, 2000),
        constraints: strings(version.constraints, 30),
        assumptions: strings(version.assumptions, 30),
        questions: strings(version.questions, 20),
      };
      break;
    }
    case "synopsis": {
      const chapters = Array.isArray(version.chapters) ? version.chapters.map(record) : [];
      if (!chapters.length) problems.push("the Synopsis has no chapter");
      if (chapters.length > PAYLOAD_CHAPTERS_MAX) problems.push(`the Synopsis has more than ${PAYLOAD_CHAPTERS_MAX} chapters`);
      const read = chapters.slice(0, PAYLOAD_CHAPTERS_MAX).map((chapter, index) => ({
        number: typeof chapter.number === "number" && Number.isSafeInteger(chapter.number) && chapter.number > 0 ? chapter.number : index + 1,
        title: str(chapter.title, 200),
        text: str(chapter.text),
        ...(str(chapter.goal) ? { goal: str(chapter.goal, 1200) } : {}),
        ...(strings(chapter.pov).length ? { pov: strings(chapter.pov, 10) } : {}),
        ...(strings(chapter.events).length ? { events: strings(chapter.events, 20) } : {}),
        ...(str(chapter.ending) ? { ending: str(chapter.ending, 1200) } : {}),
      }));
      const numbers = read.map((chapter) => chapter.number);
      if (new Set(numbers).size !== numbers.length) problems.push("two chapters have the same number");
      for (const chapter of read) if (!chapter.text) problems.push(`chapter ${chapter.number} says nothing of what happens`);
      payload = { kind, ...(str(version.description) ? { description: str(version.description) } : {}), chapters: read.sort((left, right) => left.number - right.number) };
      break;
    }
    case "chapter-design": {
      const design = record(version.design);
      if (!Object.keys(design).length) problems.push("the design is missing");
      problems.push(...designProseProblems([str(version.text, PAYLOAD_TEXT_MAX * 2), ...designTexts(design)]));
      payload = { kind, ...(str(version.title, 200) ? { title: str(version.title, 200) } : {}), ...(str(version.text) ? { text: str(version.text) } : {}), design };
      break;
    }
    case "scene-plan": {
      const scenes = Array.isArray(version.scenes) ? version.scenes.map(record) : [];
      if (!scenes.length) problems.push("the plan has no scene");
      const ids = new Set<string>();
      const read = scenes.slice(0, 40).map((scene, index) => {
        const id = str(scene.id, 60) || `s${index + 1}`;
        if (ids.has(id)) problems.push(`two scenes have the id ${id}`);
        ids.add(id);
        if (!str(scene.goal)) problems.push(`the scene ${id} has no goal`);
        return { ...scene, id, title: str(scene.title, 200) || id, goal: str(scene.goal, 1200), beats: strings(scene.beats, 30) };
      });
      payload = { kind, scenes: read };
      break;
    }
    case "prose": {
      const scenes = Array.isArray(version.scenes) ? version.scenes.map(record) : [];
      if (!scenes.length) problems.push("the version has no scene");
      const before = previous?.kind === "prose" ? new Map(previous.scenes.map((scene) => [scene.key, scene])) : new Map<string, ProsePayload["scenes"][number]>();
      const read: ProsePayload["scenes"] = [];
      for (const [index, scene] of scenes.entries()) {
        const key = str(scene.key, 200) || `new-${index + 1}`;
        const mode = scene.mode === "edit" || scene.mode === "unchanged" ? scene.mode : "rewrite";
        const number = typeof scene.number === "number" && scene.number > 0 ? scene.number : index + 1;
        const title = str(scene.title, 200) || before.get(key)?.title || `Scene ${number}`;
        if (mode === "unchanged") {
          const kept = before.get(key);
          if (!kept) problems.push(`the scene ${key} is unchanged but there is no such scene`);
          else read.push({ ...kept, number, title });
          continue;
        }
        if (mode === "edit") {
          const kept = before.get(key);
          if (!kept) {
            problems.push(`the scene ${key} is edited but there is no such scene`);
            continue;
          }
          const edits = Array.isArray(scene.edits) ? scene.edits.map(record).map((edit) => ({ quote: typeof edit.quote === "string" ? edit.quote : "", replacement: typeof edit.replacement === "string" ? edit.replacement : "" })) : [];
          if (!edits.length) problems.push(`the scene ${key} is edited with no edit`);
          const applied = applyProseEdits(kept.text, edits);
          if (applied.problem) problems.push(`scene ${key}: ${applied.problem}`);
          else read.push({ key, number, title, text: applied.text! });
          continue;
        }
        const prose = typeof scene.text === "string" ? scene.text.trim() : "";
        if (!prose) problems.push(`the scene ${key} has no text`);
        if (prose.length > PAYLOAD_PROSE_MAX) problems.push(`the scene ${key} is longer than ${PAYLOAD_PROSE_MAX} characters`);
        read.push({ key, number, title, text: prose });
      }
      payload = { kind, scenes: read };
      break;
    }
    case "proposal": {
      const proposals = Array.isArray(version.proposals) ? version.proposals.map(record) : [];
      payload = { kind, title: str(version.title, 200), summary: str(version.summary), proposals: proposals.slice(0, 40).map((entry) => ({ target: str(entry.target, 300), change: str(entry.change, 2000), why: str(entry.why, 1200) })).filter((entry) => entry.change) };
      if (!payload.summary) problems.push("the proposal has no summary");
      break;
    }
    case "review-plan": {
      const corrections = Array.isArray(version.corrections) ? version.corrections.map(record) : [];
      const plan: ReviewPlanPayload = { kind, summary: str(version.summary), corrections: corrections.slice(0, 60).map((entry) => ({ target: str(entry.target, 300), what: str(entry.what, 2000), why: str(entry.why, 1200), priority: (entry.priority === "high" || entry.priority === "low" ? entry.priority : "medium") as "high" | "medium" | "low", refs: strings(entry.refs, 10) })).filter((entry) => entry.what) };
      if (!plan.summary) problems.push("the review has no summary");
      payload = plan;
      break;
    }
    case "resolution": {
      const fixes = Array.isArray(version.fixes) ? version.fixes.map(record) : [];
      if (!fixes.length) problems.push("no fix was given");
      payload = { kind, fixes: fixes.slice(0, 40).map((entry) => ({ finding: str(entry.finding, 80), target: str(entry.target, 200), quote: typeof entry.quote === "string" ? entry.quote : "", replacement: typeof entry.replacement === "string" ? entry.replacement : "", why: str(entry.why, 1200) })) };
      for (const fix of payload.fixes) if (!fix.quote) problems.push(`the fix of ${fix.finding} has no quote`);
      break;
    }
    case "comparison":
      problems.push("a comparison makes no version");
      break;
    case "script":
      // A version of Scripts is read with the lossless parser of the Scripts: every scene a valid Script, its locked blocks kept (it throws the reasons).
      payload = readScriptPayload(version, previous?.kind === "script" ? previous : undefined);
      break;
  }
  if (problems.length) reject(problems);
  return { unchanged, rationale, changes, integrated, payload };
}

/** A version as the reviewers read it: plain text with its parts named. Readers of prose get the prose only. */
export function renderPayload(payload: EditorialPayload, options: { maxChars?: number; forReaders?: boolean } = {}): string {
  const max = options.maxChars ?? 60_000;
  const lines: string[] = [];
  switch (payload.kind) {
    case "overview":
      lines.push(payload.description, "", `Logline: ${payload.logline}`, `Premise: ${payload.premise}`);
      if (payload.genre) lines.push(`Genre: ${payload.genre}`);
      if (payload.audience) lines.push(`Audience: ${payload.audience}`);
      if (payload.themes.length) lines.push(`Themes: ${payload.themes.join("; ")}`);
      if (payload.messagesPrimary.length) lines.push(`Main messages: ${payload.messagesPrimary.join("; ")}`);
      if (payload.messagesSecondary.length) lines.push(`Secondary messages: ${payload.messagesSecondary.join("; ")}`);
      if (payload.experience) lines.push(`Experience: ${payload.experience}`);
      if (payload.tone) lines.push(`Tone: ${payload.tone}`);
      if (payload.conflicts.length) lines.push(`Conflicts: ${payload.conflicts.join("; ")}`);
      if (payload.characters.length) lines.push(`Characters:\n${payload.characters.map((entry) => `- ${entry}`).join("\n")}`);
      if (payload.development) lines.push(`Development: ${payload.development}`);
      if (payload.ending) lines.push(`Ending: ${payload.ending}`);
      if (!options.forReaders && payload.assumptions.length) lines.push(`Assumptions (proposals): ${payload.assumptions.join("; ")}`);
      break;
    case "synopsis":
      if (payload.description) lines.push(payload.description, "");
      for (const chapter of payload.chapters) lines.push(`Chapter ${chapter.number}: ${chapter.title}\n${chapter.text}${chapter.goal ? `\nGoal: ${chapter.goal}` : ""}${chapter.ending ? `\nEnding: ${chapter.ending}` : ""}`);
      break;
    case "chapter-design":
      if (payload.title) lines.push(`Title: ${payload.title}`);
      if (payload.text) lines.push(payload.text);
      for (const [key, value] of Object.entries(payload.design)) lines.push(`${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
      break;
    case "scene-plan":
      for (const scene of payload.scenes) lines.push(`Scene ${scene.id}: ${scene.title}\nGoal: ${scene.goal}\n${JSON.stringify({ ...scene, id: undefined, title: undefined, goal: undefined })}`);
      break;
    case "prose":
      for (const scene of payload.scenes) lines.push(options.forReaders ? `${scene.title}\n\n${scene.text}` : `=== SCENE ${scene.number} [${scene.key}]: ${scene.title}\n${scene.text}`);
      break;
    case "proposal":
      lines.push(payload.title, payload.summary, ...payload.proposals.map((entry) => `- ${entry.target}: ${entry.change} (why: ${entry.why})`));
      break;
    case "review-plan":
      lines.push(payload.summary, ...payload.corrections.map((entry) => `- [${entry.priority}] ${entry.target}: ${entry.what} (why: ${entry.why})`));
      break;
    case "resolution":
      lines.push(...payload.fixes.map((fix) => `- ${fix.finding} in ${fix.target}: «${fix.quote}» → «${fix.replacement}» (${fix.why})`));
      break;
    case "comparison":
      for (const version of payload.versions) lines.push(`=== ${version.label}\n${version.text}`);
      break;
    case "script":
      // A reader reads the direction of the scenes only (no truth, no guard of a secret, no note): `scriptForReaders`.
      lines.push(renderScriptPayload(payload, { forReaders: options.forReaders }));
      break;
  }
  return truncate(lines.join("\n"), max);
}

/** What a new plan of scenes does to the plan it starts from (A15): the scenes it keeps (in its order), adds and removes, and whether it reorders the kept ones. */
export function scenePlanChanges(before: ReadonlyArray<{ id: string }>, after: ReadonlyArray<{ id: string }>): { kept: string[]; added: string[]; removed: string[]; reordered: boolean } {
  const was = before.map((scene) => scene.id);
  const now = after.map((scene) => scene.id);
  const kept = now.filter((id) => was.includes(id));
  const keptBefore = was.filter((id) => now.includes(id));
  return { kept, added: now.filter((id) => !was.includes(id)), removed: was.filter((id) => !now.includes(id)), reordered: kept.join("\n") !== keptBefore.join("\n") };
}

// The segmented materialize of the prose registers its hook here, like the Scripts' in `script/editorial.ts`: a statement of a module whose exports are used, so that a
// bundler honouring `"sideEffects": false` keeps it (a bare `import "./segments.js"` would be dropped).
registerPayloadHooks("prose", { materializeSegments: materializeProseSegments });
