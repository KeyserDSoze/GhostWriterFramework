import type { AiJsonSchema } from "../ai/types.js";
import { OUTLINE_DESIGN_FIELDS, OUTLINE_DESIGN_LABELS } from "../book/design.js";

/**
 * The reply of a step of the prompts of «Before and after» (#131, `synopsis-merge`), and of a chapter a review on request writes again (`design-review-rewrite`): the whole
 * entry the AI proposes for a chapter. Its own module: the estimates read it too.
 */

const string = { type: "string" } as const;
const strings = { type: "array", items: { type: "string" } } as const;

/** The entry the AI proposes. */
export const SYNOPSIS_MERGE_TOOL: AiJsonSchema = {
  name: "synopsis_merge",
  description: "The entry of the chapter as the author's prompt asks it, made from the two versions.",
  parameters: {
    type: "object",
    properties: {
      title: { ...string, description: "The hypothetical title of the chapter." },
      body: { ...string, description: "What happens in the chapter, as an entry of the Synopsis says it: the events and the turning points, never prose." },
      design: {
        type: "object",
        description: "The design of the chapter: every field the result has (leave out the ones neither version nor the prompt gives anything for).",
        properties: Object.fromEntries(OUTLINE_DESIGN_FIELDS.map(({ key, kind }) => [key, kind === "flag" ? { type: "boolean", description: OUTLINE_DESIGN_LABELS[key] } : kind === "list" ? { ...strings, description: OUTLINE_DESIGN_LABELS[key] } : { ...string, description: OUTLINE_DESIGN_LABELS[key] }])),
      },
      note: { ...string, description: "What you did, in one sentence, in the language of the book: which version each part comes from, and what you changed." },
    },
    required: ["title", "body", "note"],
  },
};


/** The entry a review on request writes again (`design-review-rewrite`): the same entry, asked to reach the review's target. */
export const DESIGN_REVIEW_REWRITE_TOOL: AiJsonSchema = {
  ...SYNOPSIS_MERGE_TOOL,
  name: "design_review_rewrite",
  description: "The entry of the chapter written again so that it reaches the review's target, from the version before and the version now.",
};
