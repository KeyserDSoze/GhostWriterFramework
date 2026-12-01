import { compareStoryDates, storyDate } from "../book/design-checks.js";
import { FrontmatterError } from "../markdown/frontmatter.js";
import { newUid } from "../refs/refs.js";
import { NARRATIVE_ITEMS_MAX, NARRATIVE_LIST_MAX } from "./model.js";
import { FieldReader, isMapping, readListFile, readReason, refOf, renderBibleFile, scalarText, withExtra, type RawMapping } from "./shared.js";
import type { NarrativeIntentional } from "./threads.js";

/**
 * What causes what in the story (`bible/causality.md`): a cause and an effect (events, chapters, scenes, characters, anything a reference names), how
 * (causes, enables, motivates, prevents, requires) and whether the effect needs it. The timeline events add their own (`causes`, `enables` in their
 * frontmatter: `timelineCausalLinks`, derived, never written here).
 *
 * The order of the story's time comes from the dates (`storyDate`), never from the order of the chapters: a flashback tells later what happened before.
 * And nearness is never causality: two events side by side are linked only when a file says so. A cycle of causes is a finding, unless the world allows it
 * (`world_rule`: a time loop, a prophecy) or the author marks the link as intentional.
 */

export const NARRATIVE_CAUSALITY_FILE = "bible/causality.md";

/** How a cause acts on its effect. */
export type CausalLinkKind = "causes" | "enables" | "motivates" | "prevents" | "requires";
export const CAUSAL_LINK_KINDS: readonly CausalLinkKind[] = Object.freeze(["causes", "enables", "motivates", "prevents", "requires"]);

/** A link of `bible/causality.md`, or one a timeline event gives. */
export interface CausalLink {
  /** A stable id (`cz-…`, `newUid("causal")`; `<event>.<key>.<n>` for the derived ones). */
  id: string;
  cause: string;
  effect: string;
  kind: CausalLinkKind;
  /** Whether the effect cannot happen without the cause. */
  necessary: boolean;
  note?: string;
  /** The rule of the world that allows what would otherwise be impossible (a cycle, an effect before its cause). */
  worldRule?: string;
  intentional?: NarrativeIntentional;
  /** Read from a timeline event, never written to `bible/causality.md`. */
  derived?: true;
  extra?: Record<string, unknown>;
}

/** The links of the file, with its free notes. */
export interface NarrativeCausality {
  links: CausalLink[];
  notes: string;
}

const LINK_KEYS: ReadonlySet<string> = new Set(["id", "cause", "effect", "kind", "necessary", "note", "world_rule", "intentional"]);

function readLink(raw: unknown, problems: string[]): CausalLink | null {
  if (!isMapping(raw)) {
    problems.push("a causal link is not a mapping of fields: it is not read");
    return null;
  }
  const id = scalarText(raw.id);
  if (!id) {
    problems.push("a causal link has no id: it is not read");
    return null;
  }
  const reader = new FieldReader(raw, `the causal link ${id}`, problems);
  const cause = reader.ref("cause", { required: true });
  const effect = reader.ref("effect", { required: true });
  const kind = reader.choice("kind", CAUSAL_LINK_KINDS, "causes");
  const necessary = reader.flag("necessary") ?? false;
  const note = reader.optionalText("note");
  const worldRule = reader.optionalText("world_rule");
  const intentional = readReason(raw.intentional, reader.where, "intentional", problems);
  const extra = reader.extra(LINK_KEYS);
  if (!cause || !effect) return null;
  return { id, cause, effect, kind, necessary, ...(note ? { note } : {}), ...(worldRule ? { worldRule } : {}), ...(intentional ? { intentional } : {}), ...(extra ? { extra } : {}) };
}

/** The links of `bible/causality.md` (empty when the file has none), and what could not be read of it (in English). */
export function readNarrativeCausality(content: string | null | undefined): { value: NarrativeCausality; problems: string[] } {
  const { document, items, problems } = readListFile(content, "links");
  const links: CausalLink[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const link = readLink(item, problems);
    if (!link) continue;
    if (seen.has(link.id)) {
      problems.push(`the causal link ${link.id} appears twice: the second is not read`);
      continue;
    }
    seen.add(link.id);
    links.push(link);
  }
  return { value: { links, notes: document.body }, problems };
}

/** The links as a constraint an agent may trust: a malformed item is a refusal, never a shorter list. */
export function requireNarrativeCausality(content: string | null | undefined, language?: string): NarrativeCausality {
  const reading = readNarrativeCausality(content);
  if (reading.problems.length) throw new FrontmatterError(NARRATIVE_CAUSALITY_FILE, reading.problems.join("; "), undefined, language);
  return reading.value;
}

/** A link as the file writes it. */
export function causalLinkMapping(link: CausalLink): RawMapping {
  return withExtra({
    id: link.id,
    cause: link.cause,
    effect: link.effect,
    kind: link.kind,
    necessary: link.necessary ? true : undefined,
    note: link.note || undefined,
    world_rule: link.worldRule || undefined,
    intentional: link.intentional ? withExtra({ reason: link.intentional.reason }, link.intentional.extra) : undefined,
  }, link.extra);
}

/** `bible/causality.md` with these links (the derived ones are never written); every key the format does not manage is kept. */
export function serializeNarrativeCausality(value: Pick<NarrativeCausality, "links"> & Partial<Pick<NarrativeCausality, "notes">>, existing?: string | null): string {
  requireNarrativeCausality(existing);
  const links = (value.links ?? []).filter((link) => !link.derived);
  if (links.length > NARRATIVE_ITEMS_MAX) throw new RangeError(`${NARRATIVE_CAUSALITY_FILE} takes at most ${NARRATIVE_ITEMS_MAX} links: ${links.length} were given.`);
  return renderBibleFile(NARRATIVE_CAUSALITY_FILE, { id: "bible:causality", title: "Causality", tail: { links: links.length ? links.map(causalLinkMapping) : undefined }, notes: value.notes }, existing);
}

/** What a new link needs (`newCausalLink`): its cause and its effect. */
export interface CausalLinkInput {
  id?: string;
  cause: string;
  effect: string;
  kind?: CausalLinkKind;
  necessary?: boolean;
  note?: string;
  worldRule?: string;
  intentional?: NarrativeIntentional;
}

/** A new link with a new stable uid and the defaults of the format (causes, not necessary). */
export function newCausalLink(input: CausalLinkInput, makeId: () => string = () => newUid("causal")): CausalLink {
  return {
    id: input.id ?? makeId(),
    cause: input.cause,
    effect: input.effect,
    kind: input.kind ?? "causes",
    necessary: input.necessary ?? false,
    ...(input.note ? { note: input.note } : {}),
    ...(input.worldRule ? { worldRule: input.worldRule } : {}),
    ...(input.intentional ? { intentional: input.intentional } : {}),
  };
}

/** What a reader would say of this link as it would be written (an empty list: it is valid). */
export function causalLinkProblems(link: CausalLink): string[] {
  const problems: string[] = [];
  try {
    readLink(causalLinkMapping(link), problems);
  } catch {
    problems.push(`the causal link ${String((link as { id?: unknown })?.id ?? "")} is not a link (its fields are missing or of the wrong kind)`);
  }
  return problems;
}

/**
 * The links the frontmatter of a timeline event gives (`causes`, `enables`: references), derived and never written: `<slug>.causes.<n>` causes what it
 * names. A value that is not a reference is said and left out.
 */
export function timelineCausalLinks(slug: string, frontmatter: Record<string, unknown>): { links: CausalLink[]; problems: string[] } {
  const links: CausalLink[] = [];
  const problems: string[] = [];
  const cause = `timeline-event:${slug}`;
  for (const key of ["causes", "enables"] as const) {
    const value = frontmatter[key];
    if (value === undefined || value === null) continue;
    const items = Array.isArray(value) ? value : [value];
    if (items.length > NARRATIVE_LIST_MAX) problems.push(`${key} has more than ${NARRATIVE_LIST_MAX} references: the rest is not read`);
    items.slice(0, NARRATIVE_LIST_MAX).forEach((item, index) => {
      const reading = refOf(item);
      if (!reading.ref) problems.push(`${key}: ${reading.problem}`);
      else links.push({ id: `${slug}.${key}.${index + 1}`, cause, effect: reading.ref, kind: key, necessary: false, derived: true });
    });
  }
  return { links, problems };
}

/** How two dates of the story compare (`-1` before, `0` the same at the precision both have, `1` after), or `undefined` when one says no date. */
export function compareDiegeticDates(left: string | undefined, right: string | undefined): -1 | 0 | 1 | undefined {
  const a = storyDate(left);
  const b = storyDate(right);
  return a && b ? compareStoryDates(a, b) : undefined;
}
