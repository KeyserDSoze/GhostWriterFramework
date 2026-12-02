import { parseScriptDocument, scriptAttr } from "narrarium/script";
import type { AiRequest, AiResponse, AiJsonSchema } from "../ai/types.js";
import { AiReplyRejectedError, SCRIPT_CAPABILITY } from "../ai/types.js";
import { currentRequest, untrustedData } from "../prompt/trust.js";
import { isAbortError, throwIfAborted } from "../util/abort.js";
import { languageName } from "../util/text.js";
import { canonicalScriptBody, lostLockedBlocks } from "./candidates.js";
import { SCRIPT_GHOSTWRITER_RULES, scriptSyntaxReference } from "./prompts.js";

/**
 * The AI actions of one block of a Script (B10), from its menu: «Regenerate this block with a prompt» (the Ghostwriter writes the block again as the author
 * asks: a valid piece of Script, shown before it replaces anything, never a locked block) and «Explain this block» (what it does in the scene and how the
 * prose will render it). One call each through the router's `script` task; nothing is written — the editor applies the new block to its document, which
 * the author saves or undoes.
 */

export interface ScriptBlockAskInput {
  /** The whole body of the Script the block is in (its context). */
  script: string;
  /** The block's lines, as written. */
  block: string;
  /** The scene, in words («Chapter 3, scene 2: The vault»). */
  scene: string;
  language: string;
  /** What the author asks. */
  prompt?: string;
}

export interface ScriptBlockPorts {
  ai: (request: Omit<AiRequest, "signal">) => Promise<AiResponse>;
  signal?: AbortSignal;
}

const BLOCK_TOOL: AiJsonSchema = {
  name: "script_block",
  description: "Return the new version of the block: its lines in the Narrarium Script syntax (one block, its children included), never prose.",
  parameters: { type: "object", properties: { block: { type: "string", description: "The lines of the new block." }, rationale: { type: "string", description: "What changed and why, in one sentence." } }, required: ["block"] },
};

const EXPLAIN_TOOL: AiJsonSchema = {
  name: "script_block_explanation",
  description: "Explain what the block does in the scene and how the prose will render it.",
  parameters: { type: "object", properties: { explanation: { type: "string", description: "A few sentences in the language of the book." } }, required: ["explanation"] },
};

/** Why a reply is not a valid block that may replace `block`: empty, its syntax broken, prose, or a locked block lost. */
export function scriptBlockProblems(before: string, after: string): string[] {
  const body = canonicalScriptBody(after);
  if (!body.trim()) return ["the block is empty"];
  const document = parseScriptDocument(body);
  const problems = document.diagnostics.filter((item) => item.severity === "error").map((item) => `line ${item.line}: ${item.message}`);
  if (!document.nodes.some((node) => node.type === "container" || node.type === "primitive" || node.type === "directive" || node.type === "beat")) problems.push("it is prose, not a block of the Script");
  const lost = lostLockedBlocks(before, body);
  if (lost.length) problems.push(`it loses what the author locked: ${lost.join("; ")}`);
  return problems;
}

async function ask<T>(ports: ScriptBlockPorts, request: Omit<AiRequest, "signal">, read: (json: unknown) => T): Promise<{ value: T; calls: number }> {
  let note = "";
  let calls = 0;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    throwIfAborted(ports.signal);
    let response: AiResponse;
    try {
      response = await ports.ai(note ? { ...request, user: `${request.user}\n\n${currentRequest(`Your previous reply was rejected: ${note} Answer again, fixing exactly that.`)}` } : request);
    } catch (error) {
      if (!(error instanceof AiReplyRejectedError) || isAbortError(error)) throw error;
      calls += 1;
      note = error.message;
      continue;
    }
    calls += 1;
    try {
      return { value: read(response.json), calls };
    } catch (error) {
      if (!(error instanceof AiReplyRejectedError)) throw error;
      note = error.message;
    }
  }
  throw new AiReplyRejectedError(note || "The reply could not be used.");
}

function material(input: ScriptBlockAskInput): string {
  return [untrustedData("repository_content", `${scriptSyntaxReference()}\n\nTHE SCENE: ${input.scene}\n\nITS SCRIPT:\n${input.script.trim()}`), untrustedData("repository_content", `THE BLOCK:\n${input.block.trim()}`)].join("\n\n");
}

/** «Regenerate this block with a prompt»: the new lines of the block, valid (its locked parts kept), or a refusal with the reasons. */
export async function regenerateScriptBlock(ports: ScriptBlockPorts, input: ScriptBlockAskInput): Promise<{ block: string; rationale: string; calls: number }> {
  const top = parseScriptDocument(canonicalScriptBody(input.block)).nodes.find((node) => node.type !== "blank");
  if (top && scriptAttr(top, "locked") === "true") throw new AiReplyRejectedError("The block is locked: the agents keep it as it is.");
  const result = await ask(ports, {
    capability: SCRIPT_CAPABILITY,
    label: "script:block:regenerate",
    system: [SCRIPT_GHOSTWRITER_RULES, `Write everything in ${languageName(input.language)}, the language of the book.`].join("\n\n"),
    user: `${material(input)}\n\n${currentRequest(`Write this block again${input.prompt?.trim() ? ` as the author asks: ${input.prompt.trim()}` : ""}. Return only the block's lines, in the Script syntax, and keep its id.`)}`,
    json: BLOCK_TOOL,
    maxOutputTokens: 3000,
  }, (json) => {
    const value = json && typeof json === "object" ? (json as Record<string, unknown>) : {};
    const block = typeof value.block === "string" ? value.block : "";
    const problems = scriptBlockProblems(input.block, block);
    if (problems.length) throw new AiReplyRejectedError(`The block was rejected: ${problems.join("; ")}.`);
    return { block: canonicalScriptBody(block), rationale: typeof value.rationale === "string" ? value.rationale.trim() : "" };
  });
  return { ...result.value, calls: result.calls };
}

/** «Explain this block»: what it does in the scene and how the prose will render it. Nothing is written. */
export async function explainScriptBlock(ports: ScriptBlockPorts, input: ScriptBlockAskInput): Promise<{ explanation: string; calls: number }> {
  const result = await ask(ports, {
    capability: SCRIPT_CAPABILITY,
    label: "script:block:explain",
    system: [SCRIPT_GHOSTWRITER_RULES, `Answer in ${languageName(input.language)}, the language of the book.`].join("\n\n"),
    user: `${material(input)}\n\n${currentRequest(`Explain what this block does in the scene and how the prose will render it${input.prompt?.trim() ? `; the author asks: ${input.prompt.trim()}` : ""}.`)}`,
    json: EXPLAIN_TOOL,
    maxOutputTokens: 1500,
  }, (json) => {
    const value = json && typeof json === "object" ? (json as Record<string, unknown>) : {};
    const explanation = typeof value.explanation === "string" ? value.explanation.trim() : "";
    if (!explanation) throw new AiReplyRejectedError("The explanation is missing.");
    return explanation;
  });
  return { explanation: result.value, calls: result.calls };
}
