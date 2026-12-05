import { editorialTemplateRequest, placeholderEditorialScope, type EditorialRunTemplate } from "narrarium-engine";

/**
 * A run preset as the autopilot's own review of chapters can use it. The autopilot reviews chapters its own way (the Director's vote, the rounds of a chapter, the rounds in
 * which the simulated readers read, whether they and the specialists read at all, and how many readers), so only those settings of a preset have an equivalent; the others are
 * said and left out. A preset says nothing it does not fix: what it does not fix stays as the configuration has it.
 */

/** The settings of a preset that the autopilot's review has an equivalent for, and the ones that it ignores, by the key of their words (`editorialTemplates.autopilot.fields.<key>`). */
export interface AutopilotTemplateMapping {
  /** The fields of the review form to set (texts, as the author types them). */
  review: { target?: string; rounds?: string; readerRounds?: string };
  /** The options of the run to set. */
  options: { readers?: boolean; maxReaders?: number; specialists?: boolean };
  used: Array<"target" | "rounds" | "readerRounds" | "readers" | "specialists">;
  ignored: Array<"provocateurs" | "guardians" | "researcher" | "limits" | "apply" | "objective" | "mode" | "inputs">;
  /** How many readers the preset names, when it names the readers. */
  readers?: number;
}

/** The most readers a panel of the autopilot has (its field's own maximum). */
const MAX_READERS = 20;

/** The kind of work an autopilot's chapter is: written, then reviewed. */
export const AUTOPILOT_TEMPLATE_KIND = "chapter-writing" as const;

export function autopilotMappingOfTemplate(template: EditorialRunTemplate): AutopilotTemplateMapping {
  const request = editorialTemplateRequest(template, AUTOPILOT_TEMPLATE_KIND, placeholderEditorialScope(AUTOPILOT_TEMPLATE_KIND));
  const mapping: AutopilotTemplateMapping = { review: {}, options: {}, used: [], ignored: [] };
  const score = request.targets?.score;
  if (score !== undefined) {
    mapping.review.target = String(score);
    mapping.used.push("target");
  }
  if (request.rounds?.count !== undefined) {
    mapping.review.rounds = String(request.rounds.count);
    mapping.used.push("rounds");
  }
  const readers = request.participants?.readers;
  if (readers !== undefined) {
    mapping.options.readers = readers.length > 0;
    if (readers.length > 0) mapping.options.maxReaders = Math.min(MAX_READERS, readers.length);
    mapping.readers = readers.length;
    mapping.used.push("readers");
    // The rounds in which the readers read: from the first, at least one (the autopilot has no «never» for a panel that is on).
    const readerRounds = request.rounds?.readerRounds;
    if (readers.length > 0 && readerRounds !== undefined && readerRounds >= 1) {
      mapping.review.readerRounds = String(readerRounds);
      mapping.used.push("readerRounds");
    }
  }
  if (request.participants?.auditors !== undefined) {
    mapping.options.specialists = request.participants.auditors.length > 0;
    mapping.used.push("specialists");
  }
  const said = request.participants;
  if (said?.provocateurs?.length) mapping.ignored.push("provocateurs");
  if (said?.guardians?.length) mapping.ignored.push("guardians");
  if (said?.researcher || request.research?.enabled) mapping.ignored.push("researcher");
  if (request.limits) mapping.ignored.push("limits");
  if (request.apply !== undefined) mapping.ignored.push("apply");
  if (request.objective) mapping.ignored.push("objective");
  if (request.mode) mapping.ignored.push("mode");
  if (request.inputs?.annotations) mapping.ignored.push("inputs");
  return mapping;
}
