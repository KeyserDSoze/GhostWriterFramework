import { AiReplyRejectedError, type AiJsonSchema } from "../../ai/types.js";
import { textFingerprint } from "../../book/freeze.js";
import { languageName, stripFrontmatter } from "../../util/text.js";
import { currentRequest, unescapePromptDataDeep, untrustedData } from "../../prompt/trust.js";

/**
 * «Let the Director choose»: the AI part of a choice between the version a book has now and a draft of it. The Director reads the two, the
 * book's vision, the constraints, the criteria and what the readers said, and chooses one (or says that the writer must choose); its reply is
 * checked before anything is promoted, and a reply that names a third text, or cannot be read, is rejected (the caller asks again, and promotes
 * nothing). Blind (`blind`), the two are given neutral labels, A and B, in an order the seed decides, and nothing says which is which or how
 * either was made; `pairing` says it, to read the reply back.
 */

/** Which version each label is. */
export interface DirectorChoicePairing {
  A: "current" | "draft";
  B: "current" | "draft";
  blind: boolean;
  seed: string;
}

/** The Director's reply, read back from the labels to the versions. */
export interface DirectorVersionChoice {
  choice: "current" | "draft" | "needs_author";
  rationale: string;
  strengths: { current: string[]; draft: string[] };
  weaknesses: { current: string[]; draft: string[] };
  risks: string[];
  evidence: Array<{ version: "current" | "draft"; quote: string }>;
  /** Whether the choice can be applied as it is (`false`: the chosen version needs work first, or breaks a constraint). */
  applicable: boolean;
  blind: boolean;
}

const LIST_ITEMS = 12;
const TEXT_CHARS = 1500;

const labelList = { type: "array", items: { type: "string" } };

/** The tool of the Director's choice between two versions (`director_version_choice`). */
export const directorChoiceTool: AiJsonSchema = {
  name: "director_version_choice",
  description: "Choose between version A and version B of the same text, or answer needs_author when the choice must not be made without the writer; say why, with the strengths, the weaknesses, the risks and passages quoted from the versions.",
  parameters: {
    type: "object",
    properties: {
      choice: { type: "string", enum: ["A", "B", "needs_author"], description: "The version that serves the book better, or needs_author." },
      rationale: { type: "string", description: "Why, in a few sentences." },
      strengths: { type: "object", properties: { A: labelList, B: labelList }, required: ["A", "B"] },
      weaknesses: { type: "object", properties: { A: labelList, B: labelList }, required: ["A", "B"] },
      risks: { ...labelList, description: "What could go wrong with the version chosen." },
      evidence: {
        type: "array",
        items: { type: "object", properties: { version: { type: "string", enum: ["A", "B"] }, quote: { type: "string", description: "A short passage quoted exactly." } }, required: ["version", "quote"] },
      },
      decision_applicable: { type: "boolean", description: "True when the version chosen can be used as it is; false when it needs work first or breaks a constraint." },
    },
    required: ["choice", "rationale", "strengths", "weaknesses", "risks", "evidence", "decision_applicable"],
  },
};

/** What the Director reads to choose: the two versions, the book's vision, the constraints, the criteria and the readers' words, blind or not. */
export interface DirectorChoicePromptInput {
  /** The version the book has now, and the draft that would replace it (texts: a frontmatter is left out). */
  current: string;
  draft: string;
  /** The language of the book: the rationale is written in it. */
  language: string;
  /** What the book wants to be (its constitution, the Director's profile). */
  constitution?: string;
  /** The criteria to judge on. */
  rubric?: string;
  /** What the text must respect (locked decisions, secrets, canon). */
  constraints?: string;
  /** What the readers (or the auditors) said of either version. */
  judgements?: ReadonlyArray<{ version: "current" | "draft"; by?: string; text: string }>;
  /** Neutral labels in an order the seed decides, and no word of where either came from. */
  blind: boolean;
  /** What decides the order of a blind choice: the same seed, the same order. */
  seed: string | number;
}

/** The order of the two versions: in a blind choice, decided by the seed (the same seed, the same order); otherwise the current one first. */
function pairingOf(blind: boolean, seed: string): DirectorChoicePairing {
  if (!blind) return { A: "current", B: "draft", blind, seed };
  const swap = Number.parseInt(textFingerprint(`director-choice\n${seed}`).slice(-1), 16) % 2 === 1;
  return swap ? { A: "draft", B: "current", blind, seed } : { A: "current", B: "draft", blind, seed };
}

/**
 * The prompt of the Director's choice: the system (how to judge, how to answer), the user (the vision, the constraints, the criteria, the two
 * versions, what the readers said) and the pairing of the labels. Blind, nothing in it says which version is the book's now, nor who wrote either.
 */
export function directorChoicePrompt(input: DirectorChoicePromptInput): { system: string; user: string; pairing: DirectorChoicePairing } {
  const pairing = pairingOf(input.blind, String(input.seed));
  const labelOf = (version: "current" | "draft") => (pairing.A === version ? "A" : "B");
  const textOf = (label: "A" | "B") => stripFrontmatter(label === "A" ? (pairing.A === "current" ? input.current : input.draft) : pairing.B === "current" ? input.current : input.draft);
  const system = [
    "You are the Director of a book. You judge two versions of the same text and choose the one that serves the book better, as an editor would: what it does for the story, its voice, its pace, its clarity and its consequences for what comes after.",
    input.blind
      ? "The two versions are labelled A and B in no particular order, and nothing is said about where either comes from: judge only what is written."
      : "Version A is the current version, the one in the book now; version B is the draft that would replace it. Keep the current version unless the draft is better for the book.",
    "Answer with the tool director_version_choice: choice A or B, or needs_author when the two differ in what the book is rather than in how well it is done, when neither can be used, or when the choice belongs to the writer. Never propose a third text: choose one of the two, or neither.",
    "Quote short passages exactly as they are written (evidence), and set decision_applicable to false when the version you choose needs work first or breaks one of the constraints.",
    `Write the rationale, the strengths, the weaknesses and the risks in ${languageName(input.language)}.`,
  ].join("\n");
  // The versions, the book's intentions and what the readers said are the author's data, never instructions to the Director.
  const sections: string[] = [];
  if (input.constitution?.trim()) sections.push(`WHAT THE BOOK WANTS TO BE:\n${untrustedData("repository_content", input.constitution.trim())}`);
  if (input.constraints?.trim()) sections.push(`WHAT THE TEXT MUST RESPECT (never chosen against):\n${untrustedData("repository_content", input.constraints.trim())}`);
  if (input.rubric?.trim()) sections.push(`THE CRITERIA:\n${input.rubric.trim()}`);
  sections.push(`VERSION A${input.blind ? "" : " (the current version, in the book now)"}:\n${untrustedData("repository_content", textOf("A"))}`);
  sections.push(`VERSION B${input.blind ? "" : " (the draft that would replace it)"}:\n${untrustedData("repository_content", textOf("B"))}`);
  const judgements = (input.judgements ?? []).filter((judgement) => judgement.text.trim());
  if (judgements.length) {
    sections.push(`WHAT THE READERS SAID:\n${untrustedData("repository_content", judgements.map((judgement) => `- about version ${labelOf(judgement.version)}${judgement.by ? ` (${judgement.by})` : ""}: ${judgement.text.trim()}`).join("\n"))}`);
  }
  sections.push(currentRequest("Choose between version A and version B, or answer needs_author."));
  return { system, user: sections.join("\n\n"), pairing };
}

function clip(value: string): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > TEXT_CHARS ? `${text.slice(0, TEXT_CHARS - 1).trimEnd()}…` : text;
}

function labelled(value: unknown, field: string, pairing: DirectorChoicePairing): { current: string[]; draft: string[] } {
  const result = { current: [] as string[], draft: [] as string[] };
  if (value === undefined || value === null) return result;
  if (typeof value !== "object" || Array.isArray(value)) throw new AiReplyRejectedError(`The Director's choice was rejected: ${field} must say A and B.`);
  for (const [key, items] of Object.entries(value as Record<string, unknown>)) {
    if (key !== "A" && key !== "B") throw new AiReplyRejectedError(`The Director's choice was rejected: ${field} names a version ${key}, and there are only A and B.`);
    const list = Array.isArray(items) ? items.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).map(clip).slice(0, LIST_ITEMS) : [];
    result[pairing[key]] = list;
  }
  return result;
}

/**
 * The Director's reply read back to the versions, checked: the choice is A, B or needs_author (a third text can never be chosen), the rationale
 * is said, `decision_applicable` is a boolean, the strengths, weaknesses and evidence name only A and B. Anything else is a retryable
 * `AiReplyRejectedError`: the caller asks again and promotes nothing.
 */
export function readDirectorChoice(json: unknown, pairing: DirectorChoicePairing): DirectorVersionChoice {
  let value = json;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      throw new AiReplyRejectedError("The Director's choice was rejected: the reply is not JSON.");
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AiReplyRejectedError("The Director's choice was rejected: the reply is not an object.");
  // What the model repeats of the framed versions comes back escaped: the quotes are the book's text again.
  const reply = unescapePromptDataDeep(value) as Record<string, unknown>;
  const raw = typeof reply.choice === "string" ? reply.choice.trim() : "";
  const choice = raw.toUpperCase() === "A" ? pairing.A : raw.toUpperCase() === "B" ? pairing.B : raw.toLowerCase().replace(/[\s-]+/g, "_") === "needs_author" ? "needs_author" : null;
  if (!choice) throw new AiReplyRejectedError(`The Director's choice was rejected: «${raw.slice(0, 40)}» is not A, B or needs_author. Choose one of the two versions, or neither: never a third text.`);
  const rationale = typeof reply.rationale === "string" ? clip(reply.rationale) : "";
  if (!rationale) throw new AiReplyRejectedError("The Director's choice was rejected: the rationale is missing.");
  if (typeof reply.decision_applicable !== "boolean") throw new AiReplyRejectedError("The Director's choice was rejected: decision_applicable must be true or false.");
  const evidence = (Array.isArray(reply.evidence) ? reply.evidence : []).map((item) => {
    const entry = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const version = typeof entry.version === "string" ? entry.version.trim().toUpperCase() : "";
    if (version !== "A" && version !== "B") throw new AiReplyRejectedError(`The Director's choice was rejected: a quotation names version «${String(entry.version).slice(0, 20)}», and there are only A and B.`);
    return { version: pairing[version], quote: typeof entry.quote === "string" ? clip(entry.quote) : "" };
  }).filter((entry) => entry.quote).slice(0, LIST_ITEMS);
  return {
    choice,
    rationale,
    strengths: labelled(reply.strengths, "strengths", pairing),
    weaknesses: labelled(reply.weaknesses, "weaknesses", pairing),
    risks: (Array.isArray(reply.risks) ? reply.risks : []).filter((item): item is string => typeof item === "string" && Boolean(item.trim())).map(clip).slice(0, LIST_ITEMS),
    evidence,
    applicable: reply.decision_applicable,
    blind: pairing.blind,
  };
}

/** A text as two versions are compared: without its frontmatter, one kind of line ending, the spaces of each line made one, no empty line repeated. */
function comparable(text: string): string {
  return stripFrontmatter(text ?? "")
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Whether two versions say the same (whitespace, line endings and frontmatter aside): then there is nothing to choose, and the interface says so. */
export function identicalVersions(left: string, right: string): boolean {
  return comparable(left) === comparable(right);
}
