import { analyzeScript, type ParsedScriptSecretOccurrence } from "./semantics.js";
import { scriptAttr, splitScriptFile, type ScriptDiagnostic, type ScriptNode } from "./syntax.js";

/**
 * What an agent receives of a scene's Script, by who reads it (F-S2, F-S6, B14). The Ghostwriter gets the direction of the scene — its goal, point of
 * view, place and time, the events in order, the dialogues as intentions (exact words only where the author fixed them), the obligations, the state at
 * its start and end, the continuity — and only what the scene may know. A secret the reader may not know yet is a constraint (its reference, «hidden
 * until chapter N», what the page may show, the clues to plant, the words never to write): its truth, what a dialogue hides about it, the blocks written
 * inside it and what anyone learns about it stay in the book. The truth is given once the reader may know it (a chapter after the secret's threshold —
 * the earlier of `reveal_in` and `known_from` — or this scene revealing it at that threshold). Comments (`# …`), notes (`[note]`) and variables are the
 * author's and are never sent.
 *
 * A simulated reader of the Script (`scriptForReaders`) gets less: the direction of the scene as a reader would meet it, with no obligation, no spoiler
 * guard (a guard tells that a secret exists) and nothing that names a secret, only what a scene that reveals one reveals.
 *
 * Pure, with no dependency: the browser, the engine, the personal server and the MCP servers give the same brief.
 */

/** A secret as the brief reads it: its thresholds as written in its file (a chapter reference, a slug or a number), never its text. */
export interface ScriptBriefSecret {
  ref: string;
  revealIn?: string | number;
  knownFrom?: string | number;
}

export interface ScriptGhostwriterBriefInput {
  /** The script: the whole file or its body. */
  text: string;
  /** The number of the scene's chapter; without it, a secret with a threshold stays hidden. */
  chapterNumber?: number;
  secrets?: readonly ScriptBriefSecret[];
  /** The number of each chapter by slug, for thresholds written as `chapter:<slug>`. */
  chapterNumbers?: Readonly<Record<string, number>>;
  /** Names of canon references (`character:mira` → `Mira Vale`). */
  names?: Readonly<Record<string, string>>;
  /** Who reads it: the Ghostwriter (default), or a simulated reader of the Script (see `scriptForReaders`). */
  audience?: "ghostwriter" | "reader";
}

export type ScriptBriefSecretState = "hidden" | "here" | "revealed" | "unplaced";

export interface ScriptBriefWithheld {
  what: "truth" | "dialogue-hidden" | "reveal" | "block" | "knowledge" | "continuity" | "comment" | "note" | "directive" | "obligation" | "secret";
  ref?: string;
  line: number;
  reason: "hidden" | "reveal-before-threshold" | "private";
}

export interface ScriptGhostwriterBrief {
  /** What the agent receives. */
  text: string;
  /** What was kept out, and why (for the author, never for the model). */
  withheld: ScriptBriefWithheld[];
  /** The words of the secrets never to write: the prose can be checked against them after it is written (`scriptProseChecks`). */
  forbidden: string[];
  /** The secrets of the scene and how the brief treats each. */
  secrets: Array<{ ref: string; mode: string; state: ScriptBriefSecretState; threshold?: number }>;
  /** The problems of the script (its syntax, a reveal before its threshold). */
  problems: ScriptDiagnostic[];
}

const ELEMENT_LABELS: Record<string, string> = {
  tell: "Tell", action: "Action", emotion: "Emotion", event: "Event", reaction: "Reaction", gesture: "Gesture", movement: "Movement", thought: "Thought",
  sense: "Sense", transition: "Transition", setup: "Setup", payoff: "Payoff", callback: "Callback", state: "State", clue: "Clue", misdirect: "Misdirection",
};
const BEAT_LABELS: Record<string, string> = { tell: "Tell", emotion: "Emotion", action: "Action", dialogue: "Dialogue idea" };
const OBLIGATIONS: Record<string, string> = { must: "MUST", must_not: "MUST NOT", may: "MAY", precondition: "BEFORE THE SCENE", result: "AFTER THE SCENE", freedom: "FREE TO DECIDE" };
const SECRET_FIELDS = new Set(["surface", "reader_surface", "reveal", "truth", "writer_truth", "belief", "reader_belief", "clue", "allowed_clue", "allowed_clues", "forbidden", "forbidden_on_page", "misdirect", "limit", "reveal_limit", "dialogue_surface", "dialogue_hidden"]);
const HEADER_COMMANDS = new Set(["scene_goal", "pov", "location", "tone", "pace", "stakes", "dramatic_question", "lens"]);
const SKIPPED_COMMANDS = new Set(["secret", "end_secret", "var", "set", "unset", "assert", "track"]);
const V2_SECRET_FIELDS = new Set(["allowed_clue", "allowed_clues", "dialogue_hidden", "dialogue_surface", "forbidden", "forbidden_on_page", "misdirect", "reader_belief", "reader_surface", "reveal", "reveal_limit", "writer_truth"]);
const CONTINUITY_COMMANDS = new Set(["condition_change", "false_history", "inventory_change", "knowledge_change", "location_change", "open_loop", "payoff_later", "payoff_now", "relationship_change", "state_change"]);
const DIRECTION_LABELS: Record<string, string> = {
  distance: "Distance", narration: "Narration", voice: "Voice", focus: "Focus", blind_spot: "Blind spot", subtext: "Subtext", dialogue_constraint: "Dialogue constraint",
  turning_point: "Turning point", cost: "Cost", transition_in: "Comes from", transition_out: "Leads to", continuity_in: "Starts from", continuity_out: "Ends with",
};
/** What names a secret: a reader of the Script never meets one. */
const SECRET_MENTION = /\bsecret:[a-z0-9][a-z0-9-]*/i;

/** The chapter number a reference names (`chapter:007-the-wreck`, `007-the-wreck`, `7`). */
function chapterNumberOfReference(reference: string): number | undefined {
  const slug = reference.replace(/^chapter:/, "").trim();
  const numbered = /^(\d+)(?:-|$)/.exec(slug);
  return numbered ? Number(numbered[1]) || undefined : undefined;
}

function threshold(secret: ScriptBriefSecret | undefined, chapters: Readonly<Record<string, number>>): number | undefined {
  if (!secret) return undefined;
  const read = (value: string | number | undefined): number | undefined => {
    if (value === undefined || value === "") return undefined;
    if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : undefined;
    const slug = value.replace(/^chapter:/, "").trim();
    return chapters[slug] ?? chapterNumberOfReference(value);
  };
  const values = [read(secret.revealIn), read(secret.knownFrom)].filter((value): value is number => typeof value === "number");
  return values.length ? Math.min(...values) : undefined;
}

/** How the brief treats a secret of the scene: `hidden` (no truth), or the reader may know it (`here`: revealed by this scene at its threshold). */
function secretState(occurrence: ParsedScriptSecretOccurrence, canonical: ScriptBriefSecret | undefined, at: number | undefined, chapter: number | undefined): ScriptBriefSecretState {
  if (at === undefined) {
    // No threshold: hidden, unless the scene itself reveals it (the script is the plan that reveals it).
    return occurrence.mode === "reveal" ? "here" : canonical ? "hidden" : "unplaced";
  }
  if (chapter === undefined || chapter < at) return "hidden";
  if (chapter > at) return "revealed";
  return occurrence.mode === "reveal" ? "here" : "hidden";
}

/** The brief of a script for the Ghostwriter, or for a simulated reader with `audience: "reader"` (see the module). */
export function scriptGhostwriterBrief(input: ScriptGhostwriterBriefInput): ScriptGhostwriterBrief {
  const reader = input.audience === "reader";
  const file = splitScriptFile(input.text);
  const analysis = analyzeScript(file.body, { lineOffset: file.bodyLineOffset });
  const chapters = input.chapterNumbers ?? {};
  const names = input.names ?? {};
  const name = (value: string | undefined) => (value ? names[value.trim()] ?? value.trim() : "");
  const canonical = new Map((input.secrets ?? []).map((secret) => [secret.ref.toLowerCase(), secret]));
  const withheld: ScriptBriefWithheld[] = [];
  const problems: ScriptDiagnostic[] = analysis.diagnostics.filter((item) => item.severity === "error");
  const forbidden = new Set<string>();

  const secrets = analysis.body.secrets.map((occurrence) => {
    const known = canonical.get(occurrence.ref.toLowerCase());
    const at = threshold(known, chapters);
    const state = secretState(occurrence, known, at, input.chapterNumber);
    if (occurrence.mode === "reveal" && state === "hidden") {
      problems.push({ severity: "warning", code: "reveal-before-threshold", line: occurrence.line, message: `${occurrence.ref} is revealed here, before the reader may know it${at ? ` (chapter ${at})` : ""}: the brief keeps it hidden.`, params: { ref: occurrence.ref, ...(at ? { chapter: at } : {}) } });
    }
    return { occurrence, state, at };
  });
  // Hidden here: the secrets of the scene it does not reveal, and every secret of the book the reader may not know yet at this chapter (a script
  // may name one without a secret block, in a [knowledge] element or a continuity directive).
  const visibleRefs = new Set(secrets.filter((secret) => secret.state === "here" || secret.state === "revealed").map((secret) => secret.occurrence.ref.toLowerCase()));
  const hiddenRefs = new Set([
    ...secrets.filter((secret) => secret.state === "hidden" || secret.state === "unplaced").map((secret) => secret.occurrence.ref.toLowerCase()),
    ...(input.secrets ?? []).filter((secret) => {
      const at = threshold(secret, chapters);
      return at === undefined || input.chapterNumber === undefined || input.chapterNumber < at;
    }).map((secret) => secret.ref.toLowerCase()),
  ].filter((ref) => ref && !visibleRefs.has(ref)));
  // A reader never meets the name of a secret: anything that names one is kept out, visible or not.
  const mentionsHidden = (text: string) => [...hiddenRefs].find((ref) => text.toLowerCase().includes(ref)) ?? (reader ? SECRET_MENTION.exec(text)?.[0] : undefined);

  // ─── The scene ─────────────────────────────────────────────────────────────
  const scene = analysis.scene;
  const header: string[] = [];
  if (scene.title) header.push(`Scene: ${scene.title}`);
  if (scene.goal) header.push(`Goal: ${scene.goal}`);
  if (scene.pov) header.push(`Point of view: ${name(scene.pov)}`);
  if (scene.location) header.push(`Location: ${name(scene.location)}`);
  if (scene.time) header.push(`Time: ${scene.time}`);
  for (const [key, label] of [["tone", "Tone"], ["pace", "Pace"], ["stakes", "Stakes"], ["question", "Dramatic question"], ["lens", "Lens"]] as const) if (scene[key]) header.push(`${label}: ${scene[key]}`);
  const directions: string[] = [];
  for (const block of analysis.blocks) {
    if (block.type !== "directive" || HEADER_COMMANDS.has(block.kind) || SKIPPED_COMMANDS.has(block.kind) || block.secret || V2_SECRET_FIELDS.has(block.kind)) continue;
    if (CONTINUITY_COMMANDS.has(block.kind)) continue;
    // A directive the format does not know may be anything (a misspelt @writer_truth): it is not sent.
    if (!DIRECTION_LABELS[block.kind]) {
      withheld.push({ what: "directive", line: block.line, reason: "private" });
      continue;
    }
    if (mentionsHidden(block.text)) {
      withheld.push({ what: "continuity", ref: mentionsHidden(block.text), line: block.line, reason: "hidden" });
      continue;
    }
    directions.push(`- ${DIRECTION_LABELS[block.kind]}: ${block.text}`);
  }

  // ─── The events, in order ──────────────────────────────────────────────────
  const events: string[] = [];
  const obligations: string[] = [];
  const states: { start: string[]; end: string[] } = { start: [], end: [] };
  const attrNotes = (node: ScriptNode, keys: readonly string[]) => keys.map((key) => [key, scriptAttr(node, key)] as const).filter(([, value]) => value && !(reader && SECRET_MENTION.test(value))).map(([key, value]) => `${key}: ${value}`);
  const walk = (nodes: readonly ScriptNode[], depth: number, hiddenSecret: string | undefined, stateAt: "start" | "end" | undefined) => {
    const pad = "  ".repeat(depth);
    for (const node of nodes) {
      const line = node.source?.line ?? 0;
      if (node.type === "blank" || node.type === "invalid" || node.type === "directive") continue;
      if (node.type === "comment") {
        withheld.push({ what: "comment", line, reason: "private" });
        continue;
      }
      if (hiddenSecret && !(node.type === "primitive" && SECRET_FIELDS.has(node.kind))) {
        withheld.push({ what: "block", ref: hiddenSecret, line, reason: "hidden" });
        continue;
      }
      if (node.type === "beat") {
        if (node.beat !== "location") events.push(`${pad}- ${BEAT_LABELS[node.beat]}: ${node.beat === "dialogue" ? `«${node.text}»${node.trail}` : node.text}`);
        continue;
      }
      if (node.type === "text") {
        if (reader && SECRET_MENTION.test(node.text)) {
          withheld.push({ what: "secret", line, reason: "hidden" });
          continue;
        }
        events.push(`${pad}- ${node.text}`);
        continue;
      }
      if (node.type === "primitive") {
        const kind = node.kind;
        if (kind === "note") {
          withheld.push({ what: "note", line, reason: "private" });
          continue;
        }
        if (SECRET_FIELDS.has(kind)) continue;
        const locked = scriptAttr(node, "locked") === "true";
        if (OBLIGATIONS[kind]) {
          if (reader) withheld.push({ what: "obligation", line, reason: "private" });
          else obligations.push(`- ${OBLIGATIONS[kind]}${locked ? " (locked)" : ""}: ${node.text}`);
          continue;
        }
        if (kind === "state" && stateAt) {
          if (reader && SECRET_MENTION.test(`${scriptAttr(node, "target") ?? ""} ${node.text}`)) {
            withheld.push({ what: "secret", line, reason: "hidden" });
            continue;
          }
          states[stateAt].push(`- ${scriptAttr(node, "target") ? `${name(scriptAttr(node, "target"))}: ` : ""}${node.text}`);
          continue;
        }
        if (kind === "knowledge") {
          const about = scriptAttr(node, "about");
          const who = name(scriptAttr(node, "who"));
          const verb = scriptAttr(node, "state") ?? "learns";
          if (about && (hiddenRefs.has(about.toLowerCase()) || (reader && SECRET_MENTION.test(about)))) {
            withheld.push({ what: "knowledge", ref: about, line, reason: "hidden" });
            if (!reader) events.push(`${pad}- Knowledge: ${who} ${verb} something about ${about} (what exactly stays hidden: keep it implicit)`);
          } else events.push(`${pad}- Knowledge: ${who} ${verb}${about ? ` about ${name(about)}` : ""}${node.text ? `: ${node.text}` : ""}`);
          continue;
        }
        if (kind === "line") {
          const speaker = name(scriptAttr(node, "speaker"));
          const exact = scriptAttr(node, "exact") === "true" || scriptAttr(node, "binding") === "true";
          const notes = attrNotes(node, reader ? ["intent", "delivery", "tone"] : ["intent", "subtext", "delivery", "tone"]);
          const how = reader ? "says" : exact ? "EXACT words (write them as they are)" : "line to write freely";
          events.push(`${pad}- ${speaker ? `${speaker}, ` : ""}${how}: «${node.text}»${notes.length ? ` (${notes.join("; ")})` : ""}`);
          continue;
        }
        if (reader && SECRET_MENTION.test(`${scriptAttr(node, "ref") ?? ""} ${node.text}`)) {
          withheld.push({ what: "secret", line, reason: "hidden" });
          continue;
        }
        const notes = attrNotes(node, ["who", "target", "ref", "kind"]).map((note) => note.replace(/^(who|target): (.*)$/, (_, key: string, value: string) => `${key}: ${name(value)}`));
        events.push(`${pad}- ${ELEMENT_LABELS[kind] ?? kind}${locked && !reader ? " (locked: keep it as it is)" : ""}${notes.length ? ` (${notes.join("; ")})` : ""}: ${node.text}`);
        continue;
      }
      // A block.
      const kind = node.kind;
      if (kind === "secret") {
        const ref = scriptAttr(node, "ref") ?? "";
        walk(node.children, depth, hiddenRefs.has(ref.toLowerCase()) ? ref : undefined, stateAt);
        continue;
      }
      if (kind === "contract") {
        walk(node.children, depth, hiddenSecret, stateAt);
        continue;
      }
      if (kind === "state") {
        walk(node.children, depth, hiddenSecret, scriptAttr(node, "at") === "start" ? "start" : "end");
        continue;
      }
      if (kind === "section" && depth === 0 && node === firstSection) {
        walk(node.children, depth, hiddenSecret, stateAt);
        continue;
      }
      const locked = scriptAttr(node, "locked") === "true";
      const dialogueNotes = attrNotes(node, reader ? ["aim", "information", "effect", "tone"] : ["aim", "hides", "subtext", "information", "effect", "tone"]);
      const label =
        kind === "dialogue" ? `Dialogue${scriptAttr(node, "speakers") || scriptAttr(node, "speaker") ? ` between ${(scriptAttr(node, "speakers") ?? scriptAttr(node, "speaker") ?? "").split(/\s+/).filter(Boolean).map(name).join(", ")}` : ""}${dialogueNotes.length ? ` (${dialogueNotes.join("; ")})` : ""}`
        : kind === "beat" ? `Event${scriptAttr(node, "kind") ? ` (${scriptAttr(node, "kind")}${scriptAttr(node, "tension") ? `, tension ${scriptAttr(node, "tension")}/10` : ""})` : ""}`
        : kind === "section" ? `Section${scriptAttr(node, "title") ? ` «${scriptAttr(node, "title")}»` : ""}${scriptAttr(node, "goal") ? ` (goal: ${scriptAttr(node, "goal")})` : ""}`
        : ["location", "character", "item", "faction", "timeline"].includes(kind) ? `With ${name(scriptAttr(node, "ref"))}${scriptAttr(node, "date") ? ` (${scriptAttr(node, "date")})` : ""}`
        : kind;
      events.push(`${pad}- ${label}${locked && !reader ? " (locked: keep it as it is)" : ""}:`);
      walk(node.children, depth + 1, hiddenSecret, stateAt);
    }
  };
  const firstSection = analysis.document.nodes.find((node) => node.type === "container" && node.kind === "section");
  walk(analysis.document.nodes, 0, undefined, undefined);

  // ─── The secrets, as spoiler guards (never for a reader: a guard tells that a secret exists) ─
  const secretLines: string[] = [];
  const revealed: string[] = [];
  for (const { occurrence, state, at } of secrets) {
    const ref = occurrence.ref || "(a secret without a reference)";
    const terms = [...occurrence.forbidden_on_page, ...occurrence.forbidden].map((term) => term.trim()).filter(Boolean);
    terms.forEach((term) => forbidden.add(term));
    const visible = state === "here" || state === "revealed";
    if (reader) {
      if (state === "here") revealed.push(...occurrence.reveal);
      withheld.push({ what: "secret", ref: occurrence.ref, line: occurrence.line, reason: visible ? "private" : "hidden" });
      continue;
    }
    const parts: string[] = [];
    parts.push(
      state === "here" ? `${ref} (${occurrence.mode}): revealed to the reader in THIS scene.`
      : state === "revealed" ? `${ref} (${occurrence.mode}): the reader may know it already (since chapter ${at}).`
      : `${ref} (${occurrence.mode}): HIDDEN${at ? ` until chapter ${at}` : " (no reveal planned)"} — do not reveal it here; only subtle, deniable hints.`,
    );
    if (occurrence.reader_surface.length) parts.push(`What the page may show: ${occurrence.reader_surface.join(" ")}`);
    if (occurrence.reader_belief.length) parts.push(`What the reader should believe: ${occurrence.reader_belief.join(" ")}`);
    if (occurrence.allowed_clues.length) parts.push(`Clues to plant: ${occurrence.allowed_clues.join("; ")}`);
    if (occurrence.misdirect.length) parts.push(`Misdirection: ${occurrence.misdirect.join(" ")}`);
    if (occurrence.reveal_limit.length) parts.push(`Reveal no more than: ${occurrence.reveal_limit.join(" ")}`);
    if (occurrence.dialogue_surface.length) parts.push(`What the characters say about it: ${occurrence.dialogue_surface.join(" ")}`);
    if (visible) {
      if (occurrence.reveal.length) parts.push(`What the scene reveals: ${occurrence.reveal.join(" ")}`);
      if (occurrence.writer_truth.length) parts.push(`The truth: ${occurrence.writer_truth.join(" ")}`);
      if (occurrence.dialogue_hidden.length) parts.push(`What the dialogue hides: ${occurrence.dialogue_hidden.join(" ")}`);
    } else {
      if (occurrence.reveal.length) withheld.push({ what: "reveal", ref: occurrence.ref, line: occurrence.line, reason: occurrence.mode === "reveal" ? "reveal-before-threshold" : "hidden" });
      if (occurrence.writer_truth.length) withheld.push({ what: "truth", ref: occurrence.ref, line: occurrence.line, reason: "hidden" });
      if (occurrence.dialogue_hidden.length) withheld.push({ what: "dialogue-hidden", ref: occurrence.ref, line: occurrence.line, reason: "hidden" });
    }
    if (terms.length) parts.push(`Never write: ${terms.join("; ")}`);
    secretLines.push(`- ${parts.join("\n  ")}`);
  }

  // ─── Continuity ────────────────────────────────────────────────────────────
  const continuity: string[] = [];
  for (const entry of analysis.body.continuity) {
    if (entry.raw.startsWith("[")) continue; // the elements of format 4 are in the events already
    const hidden = mentionsHidden(`${entry.target ?? ""} ${entry.text}`);
    if (hidden) {
      withheld.push({ what: "continuity", ref: hidden, line: entry.line, reason: "hidden" });
      continue;
    }
    continuity.push(`- ${entry.kind.replace(/_/g, " ")}: ${entry.text}`);
  }

  const sections = [
    reader
      ? "SCENE SCRIPT — the planned direction of the scene (its events in order, the staging, the dialogues as intentions), not its prose: the prose will be written from it."
      : "SCENE SCRIPT — the direction of the scene, not its prose. Write it as prose: follow the events in their order, keep the point of view, write each line marked EXACT as it is and every other line freely, and never copy this notation, its references or its labels into the text.",
    header.join("\n"),
    directions.length ? `DIRECTIONS:\n${directions.join("\n")}` : "",
    states.start.length ? `AT THE START OF THE SCENE:\n${states.start.join("\n")}` : "",
    events.length ? `EVENTS, IN ORDER:\n${events.join("\n")}` : "",
    revealed.length ? `WHAT THE SCENE REVEALS:\n${revealed.map((text) => `- ${text}`).join("\n")}` : "",
    obligations.length ? `OBLIGATIONS (they bind; the locked ones are the author's):\n${obligations.join("\n")}` : "",
    states.end.length ? `AT THE END OF THE SCENE:\n${states.end.join("\n")}` : "",
    secretLines.length ? `SECRETS IN THIS SCENE (spoiler guards: they bind):\n${secretLines.join("\n")}` : "",
    continuity.length ? `CONTINUITY:\n${continuity.join("\n")}` : "",
  ].filter(Boolean);
  return {
    text: sections.join("\n\n"),
    withheld: withheld.sort((left, right) => left.line - right.line),
    forbidden: reader ? [] : [...forbidden],
    secrets: secrets.map(({ occurrence, state, at }) => ({ ref: occurrence.ref, mode: occurrence.mode, state, ...(at ? { threshold: at } : {}) })),
    problems: problems.sort((left, right) => left.line - right.line),
  };
}

/**
 * The Script of a scene as a simulated reader reads it (B14): the direction of the scene — what happens, in order, who speaks and with what intention,
 * the staging — and nothing of what only the writer may know (truths, hidden subtext, the guards of the secrets, the obligations, notes and comments).
 */
export function scriptForReaders(text: string, input: Omit<ScriptGhostwriterBriefInput, "text" | "audience"> = {}): string {
  return scriptGhostwriterBrief({ ...input, text, audience: "reader" }).text;
}
