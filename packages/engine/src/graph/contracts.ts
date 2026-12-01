import { FrontmatterError } from "../markdown/frontmatter.js";
import { NARRATIVE_LIST_MAX, NARRATIVE_POINTS_MAX, type NarrativeTexts } from "./model.js";
import { curveDesignValue, type EmotionalCurve } from "./curve.js";
import { FieldReader, describe, isMapping, quoteInText, scalarText, textFor, withExtra, type RawMapping } from "./shared.js";

/**
 * The narrative contract of a chapter (`design.contract` of its entry of the Synopsis) and of a planned scene (`design.scene_plan[i].contract`): what it is
 * for, what must hold before, what it must do, must not do and may do, what holds at its end, what the ghostwriter is free to decide, what it is about, and
 * the evidence that the prose keeps it. The scene plan says the intentions of a scene (its goal, its beats, what each exchange aims at and hides), never
 * whole dialogues: a line is exact only when the author gives it (`exact_line`, binding or not).
 *
 * The outline writer keeps the keys of a design the engine does not know, so these are written by giving their value (`contractDesignValue`,
 * `scenePlanDesignValue`, `withNarrativeDesign`) to the design of the entry.
 */

export type ContractClause = "must" | "must_not" | "may";
/** How the evidence of a contract stands against the text. */
export type ContractEvidenceStatus = "implemented" | "verified" | "missing" | "stale";
export const CONTRACT_EVIDENCE_STATUSES: readonly ContractEvidenceStatus[] = Object.freeze(["implemented", "verified", "missing", "stale"]);

/** Something the prose must (or must not) do. `locked`: the author's, never relaxed by an agent. */
export interface ContractRequirement {
  id: string;
  text: string;
  refs: string[];
  locked?: boolean;
  extra?: Record<string, unknown>;
}

/** Something the prose may do. */
export interface ContractOption {
  id: string;
  text: string;
  extra?: Record<string, unknown>;
}

/** The proof that a requirement is kept: a quote of the text, where it is, and how it stands against the text now. */
export interface ContractEvidence {
  requirement: string;
  quote: string;
  target: string;
  status: ContractEvidenceStatus;
  checkedAt?: string;
  textHash?: string;
  extra?: Record<string, unknown>;
}

/** The contract of a chapter or of a scene. */
export interface NarrativeContract {
  objective: string;
  preconditions: string[];
  must: ContractRequirement[];
  mustNot: ContractRequirement[];
  may: ContractOption[];
  /** What holds at the end. */
  results: string[];
  /** What the ghostwriter may decide. */
  freedom: string;
  /** What it is about: themes, arcs, secrets, threads, decisions, research. */
  refs: string[];
  evidence: ContractEvidence[];
  extra?: Record<string, unknown>;
}

/** A line the author gives for a dialogue: `binding` when it must be written as it is. */
export interface DialogueExactLine {
  text: string;
  binding: boolean;
  extra?: Record<string, unknown>;
}

/** What an exchange is for: who speaks, what it aims at, what it hides, its subtext, what it tells, what it does. Never the dialogue itself. */
export interface DialogueIntent {
  speakers: string[];
  aim: string;
  hides?: string;
  subtext?: string;
  information?: string;
  effect?: string;
  exactLine?: DialogueExactLine;
  extra?: Record<string, unknown>;
}

/** A scene of a chapter's plan (`design.scene_plan`): its intentions, never its prose. */
export interface ScenePlanItem {
  /** A stable id: the uid the scene will keep once written (`newUid("scene")`). */
  id: string;
  title: string;
  pov?: string;
  goal: string;
  beats: string[];
  dialogueIntents: DialogueIntent[];
  tension?: number | string;
  transition?: string;
  contract?: NarrativeContract;
  extra?: Record<string, unknown>;
}

const CONTRACT_KEYS: ReadonlySet<string> = new Set(["objective", "preconditions", "must", "must_not", "may", "results", "freedom", "refs", "evidence"]);
const REQUIREMENT_KEYS: ReadonlySet<string> = new Set(["id", "text", "refs", "locked"]);
const OPTION_KEYS: ReadonlySet<string> = new Set(["id", "text"]);
const EVIDENCE_KEYS: ReadonlySet<string> = new Set(["requirement", "quote", "target", "status", "checked_at", "text_hash"]);
const PLAN_KEYS: ReadonlySet<string> = new Set(["id", "title", "pov", "goal", "beats", "dialogue_intents", "tension", "transition", "contract"]);
const INTENT_KEYS: ReadonlySet<string> = new Set(["speakers", "aim", "hides", "subtext", "information", "effect", "exact_line"]);
const CLAUSE_PREFIX: Readonly<Record<ContractClause, string>> = { must: "must", must_not: "not", may: "may" };

function readItems(reader: FieldReader, key: ContractClause, problems: string[]): Array<{ raw: RawMapping; id: string; reader: FieldReader }> {
  const items: Array<{ raw: RawMapping; id: string; reader: FieldReader }> = [];
  const seen = new Set<string>();
  reader.list(key, NARRATIVE_POINTS_MAX).forEach((raw, index) => {
    if (!isMapping(raw)) {
      reader.say(`${key} ${index + 1} is not a mapping of fields: it is not read`);
      return;
    }
    let id = scalarText(raw.id);
    if (!id) {
      id = `${CLAUSE_PREFIX[key]}-${index + 1}`;
      reader.say(`${key} ${index + 1} has no id: it is read as ${id}`);
    }
    if (seen.has(id)) {
      reader.say(`${key} has the id ${id} twice: the second is not read`);
      return;
    }
    seen.add(id);
    items.push({ raw, id, reader: new FieldReader(raw, `${reader.where}, ${key} ${id}`, problems) });
  });
  return items;
}

function readRequirements(reader: FieldReader, key: "must" | "must_not", problems: string[]): ContractRequirement[] {
  return readItems(reader, key, problems).map(({ id, reader: item }) => {
    const text = item.text("text", true);
    const refs = item.refs("refs");
    const locked = item.flag("locked");
    const extra = item.extra(REQUIREMENT_KEYS);
    return { id, text, refs, ...(locked !== undefined ? { locked } : {}), ...(extra ? { extra } : {}) };
  });
}

function readEvidenceList(reader: FieldReader, problems: string[]): ContractEvidence[] {
  const evidence: ContractEvidence[] = [];
  reader.list("evidence", NARRATIVE_POINTS_MAX).forEach((raw, index) => {
    if (!isMapping(raw)) {
      reader.say(`evidence ${index + 1} is not a mapping of fields: it is not read`);
      return;
    }
    const item = new FieldReader(raw, `${reader.where}, evidence ${index + 1}`, problems);
    const requirement = item.text("requirement", true);
    const status = item.choice("status", CONTRACT_EVIDENCE_STATUSES, "implemented");
    const missing = status === "missing";
    const quote = item.text("quote", !missing);
    const target = item.ref("target", { required: !missing, kinds: ["chapter", "scene"], allowNumber: true });
    const checkedAt = item.optionalText("checked_at");
    const textHash = item.optionalText("text_hash");
    const extra = item.extra(EVIDENCE_KEYS);
    if (!requirement || (!missing && (!quote || !target))) return;
    evidence.push({ requirement, quote, target: target ?? "", status, ...(checkedAt ? { checkedAt } : {}), ...(textHash ? { textHash } : {}), ...(extra ? { extra } : {}) });
  });
  return evidence;
}

/** A contract from its value (the mapping of `contract:`), as far as it can be read; `where` names it in the problems. */
export function readContractValue(value: unknown, where: string, problems: string[]): NarrativeContract | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isMapping(value)) {
    problems.push(`${where} must be a mapping of fields (${describe(value)} is not): it is not read`);
    return undefined;
  }
  const reader = new FieldReader(value, where, problems);
  const contract: NarrativeContract = {
    objective: reader.text("objective"),
    preconditions: reader.texts("preconditions"),
    must: readRequirements(reader, "must", problems),
    mustNot: readRequirements(reader, "must_not", problems),
    may: readItems(reader, "may", problems).map(({ id, reader: item }) => {
      const text = item.text("text", true);
      const extra = item.extra(OPTION_KEYS);
      return { id, text, ...(extra ? { extra } : {}) };
    }),
    results: reader.texts("results"),
    freedom: reader.text("freedom"),
    refs: reader.refs("refs"),
    evidence: readEvidenceList(reader, problems),
  };
  const extra = reader.extra(CONTRACT_KEYS);
  return extra ? { ...contract, extra } : contract;
}

/** The contract of a chapter from the value of its `design:` (absent when it has none), and what could not be read of it. */
export function readChapterContract(design: unknown): { value?: NarrativeContract; problems: string[] } {
  const problems: string[] = [];
  if (!isMapping(design)) return { problems };
  const value = readContractValue(design.contract, "design.contract", problems);
  return value ? { value, problems } : { problems };
}

/** The contract of a chapter as a constraint an agent may trust: a problem is a refusal naming the entry (`path`), never a shorter contract. */
export function requireChapterContract(design: unknown, path: string, language?: string): NarrativeContract | undefined {
  const reading = readChapterContract(design);
  if (reading.problems.length) throw new FrontmatterError(path, reading.problems.join("; "), undefined, language);
  return reading.value;
}

function readIntent(raw: unknown, where: string, index: number, problems: string[]): DialogueIntent | null {
  if (!isMapping(raw)) {
    problems.push(`${where}, dialogue intent ${index + 1} is not a mapping of fields: it is not read`);
    return null;
  }
  const reader = new FieldReader(raw, `${where}, dialogue intent ${index + 1}`, problems);
  const speakers = reader.texts("speakers");
  const aim = reader.text("aim", true);
  const hides = reader.optionalText("hides");
  const subtext = reader.optionalText("subtext");
  const information = reader.optionalText("information");
  const effect = reader.optionalText("effect");
  let exactLine: DialogueExactLine | undefined;
  const line = reader.mapping("exact_line");
  if (line) {
    const inner = new FieldReader(line, `${reader.where}, exact_line`, problems);
    const text = inner.text("text", true);
    const binding = inner.flag("binding") ?? false;
    const extra = inner.extra(new Set(["text", "binding"]));
    if (text) exactLine = { text, binding, ...(extra ? { extra } : {}) };
  }
  const extra = reader.extra(INTENT_KEYS);
  return {
    speakers,
    aim,
    ...(hides ? { hides } : {}),
    ...(subtext ? { subtext } : {}),
    ...(information ? { information } : {}),
    ...(effect ? { effect } : {}),
    ...(exactLine ? { exactLine } : {}),
    ...(extra ? { extra } : {}),
  };
}

function readPlanItem(raw: unknown, index: number, problems: string[]): ScenePlanItem | null {
  if (!isMapping(raw)) {
    problems.push(`design.scene_plan ${index + 1} is not a mapping of fields: it is not read`);
    return null;
  }
  let id = scalarText(raw.id);
  if (!id) {
    id = `plan-${index + 1}`;
    problems.push(`design.scene_plan ${index + 1} has no id: it is read as ${id}`);
  }
  const where = `design.scene_plan ${id}`;
  const reader = new FieldReader(raw, where, problems);
  const title = reader.text("title");
  const pov = reader.optionalText("pov");
  const goal = reader.text("goal");
  const beats = reader.texts("beats");
  const dialogueIntents = reader.list("dialogue_intents", NARRATIVE_LIST_MAX).map((intent, position) => readIntent(intent, where, position, problems)).filter((intent): intent is DialogueIntent => intent !== null);
  const rawTension = raw.tension;
  const tension = typeof rawTension === "number" && Number.isFinite(rawTension) ? rawTension : reader.optionalText("tension");
  const transition = reader.optionalText("transition");
  const contract = readContractValue(raw.contract, `${where}, contract`, problems);
  const extra = reader.extra(PLAN_KEYS);
  return {
    id,
    title,
    ...(pov ? { pov } : {}),
    goal,
    beats,
    dialogueIntents,
    ...(tension !== undefined && tension !== "" ? { tension } : {}),
    ...(transition ? { transition } : {}),
    ...(contract ? { contract } : {}),
    ...(extra ? { extra } : {}),
  };
}

/** The scene plan of a chapter from the value of its `design:` (empty when it has none), and what could not be read of it. */
export function readScenePlan(design: unknown): { value: ScenePlanItem[]; problems: string[] } {
  const problems: string[] = [];
  if (!isMapping(design) || design.scene_plan === undefined || design.scene_plan === null) return { value: [], problems };
  if (!Array.isArray(design.scene_plan)) return { value: [], problems: [`design.scene_plan must be a list (${describe(design.scene_plan)} is not): it is not read`] };
  if (design.scene_plan.length > NARRATIVE_POINTS_MAX) problems.push(`design.scene_plan has more than ${NARRATIVE_POINTS_MAX} scenes: the rest is not read`);
  const seen = new Set<string>();
  const value: ScenePlanItem[] = [];
  design.scene_plan.slice(0, NARRATIVE_POINTS_MAX).forEach((raw, index) => {
    const item = readPlanItem(raw, index, problems);
    if (!item) return;
    if (seen.has(item.id)) {
      problems.push(`design.scene_plan has the scene ${item.id} twice: the second is not read`);
      return;
    }
    seen.add(item.id);
    value.push(item);
  });
  return { value, problems };
}

/** The scene plan of a chapter as a constraint an agent may trust: a problem is a refusal naming the entry (`path`), never a shorter plan. */
export function requireScenePlan(design: unknown, path: string, language?: string): ScenePlanItem[] {
  const reading = readScenePlan(design);
  if (reading.problems.length) throw new FrontmatterError(path, reading.problems.join("; "), undefined, language);
  return reading.value;
}

function requirementMapping(item: ContractRequirement): RawMapping {
  return withExtra({ id: item.id, text: item.text, refs: item.refs?.length ? [...item.refs] : undefined, locked: item.locked }, item.extra);
}

/** The value of `design.contract` (or of a scene's `contract`) for a contract; the keys it had that the format does not manage are kept. */
export function contractDesignValue(contract: NarrativeContract): RawMapping {
  return withExtra({
    objective: contract.objective || undefined,
    preconditions: contract.preconditions?.length ? [...contract.preconditions] : undefined,
    must: contract.must?.length ? contract.must.map(requirementMapping) : undefined,
    must_not: contract.mustNot?.length ? contract.mustNot.map(requirementMapping) : undefined,
    may: contract.may?.length ? contract.may.map((item) => withExtra({ id: item.id, text: item.text }, item.extra)) : undefined,
    results: contract.results?.length ? [...contract.results] : undefined,
    freedom: contract.freedom || undefined,
    refs: contract.refs?.length ? [...contract.refs] : undefined,
    evidence: contract.evidence?.length
      ? contract.evidence.map((item) => withExtra({ requirement: item.requirement, quote: item.quote || undefined, target: item.target || undefined, status: item.status, checked_at: item.checkedAt, text_hash: item.textHash }, item.extra))
      : undefined,
  }, contract.extra);
}

function intentMapping(intent: DialogueIntent): RawMapping {
  return withExtra({
    speakers: intent.speakers?.length ? [...intent.speakers] : undefined,
    aim: intent.aim || undefined,
    hides: intent.hides,
    subtext: intent.subtext,
    information: intent.information,
    effect: intent.effect,
    exact_line: intent.exactLine ? withExtra({ text: intent.exactLine.text, binding: intent.exactLine.binding }, intent.exactLine.extra) : undefined,
  }, intent.extra);
}

/** The value of `design.scene_plan` for these scenes; the keys they had that the format does not manage are kept. */
export function scenePlanDesignValue(items: readonly ScenePlanItem[]): RawMapping[] {
  return items.map((item) => withExtra({
    id: item.id,
    title: item.title || undefined,
    pov: item.pov,
    goal: item.goal || undefined,
    beats: item.beats?.length ? [...item.beats] : undefined,
    dialogue_intents: item.dialogueIntents?.length ? item.dialogueIntents.map(intentMapping) : undefined,
    tension: item.tension,
    transition: item.transition,
    contract: item.contract ? contractDesignValue(item.contract) : undefined,
  }, item.extra));
}

/**
 * The value of `design:` with the contract, the scene plan or the planned curve set (`null` takes one away; a key not given stays), and every other key as it
 * was: what the caller gives the outline writer (`frontmatter.design`). `undefined` when nothing is left.
 */
export function withNarrativeDesign(base: unknown, patch: { contract?: NarrativeContract | null; scenePlan?: readonly ScenePlanItem[] | null; curve?: EmotionalCurve | null }): RawMapping | undefined {
  const next: RawMapping = isMapping(base) ? { ...base } : {};
  const set = (key: string, value: unknown) => {
    if (value === undefined || value === null) delete next[key];
    else next[key] = value;
  };
  if (patch.contract !== undefined) set("contract", patch.contract ? contractDesignValue(patch.contract) : null);
  if (patch.scenePlan !== undefined) set("scene_plan", patch.scenePlan && patch.scenePlan.length ? scenePlanDesignValue(patch.scenePlan) : null);
  if (patch.curve !== undefined) set("curve", patch.curve ? curveDesignValue(patch.curve) : null);
  return Object.keys(next).length ? next : undefined;
}

/** The next free id of a requirement of a clause (`must-3`, `not-2`, `may-1`). */
export function nextContractRequirementId(contract: Pick<NarrativeContract, "must" | "mustNot" | "may">, clause: ContractClause): string {
  const prefix = CLAUSE_PREFIX[clause];
  const items = clause === "must" ? contract.must : clause === "must_not" ? contract.mustNot : contract.may;
  const pattern = new RegExp(`^${prefix}-(\\d+)$`);
  const highest = items.reduce((most, item) => {
    const match = pattern.exec(item.id);
    return match ? Math.max(most, Number(match[1])) : most;
  }, 0);
  return `${prefix}-${highest + 1}`;
}

/** How a `must` requirement of a contract stands (`contractEvidenceStatus`). */
export interface ContractRequirementStatus {
  id: string;
  clause: "must";
  status: ContractEvidenceStatus;
}

/**
 * The evidence of a contract against the texts given (by the reference of the chapter or scene), deterministic: a quote no longer found (spacing aside) is
 * `stale` (and stays: evidence is never deleted), a stale quote found again is `implemented`, a found one keeps `implemented` or `verified`, and evidence whose
 * text is not given stays as it is. Each `must` requirement is then verified, implemented, stale, or missing when it has no evidence.
 */
export function contractEvidenceStatus(contract: NarrativeContract, texts: NarrativeTexts): { evidence: ContractEvidence[]; requirements: ContractRequirementStatus[] } {
  const evidence = contract.evidence.map((entry) => {
    if (entry.status === "missing" || !entry.target) return entry;
    const text = textFor(texts, entry.target);
    if (!text) return entry;
    const found = quoteInText(text.text, entry.quote);
    if (!found) return entry.status === "stale" ? entry : { ...entry, status: "stale" as const };
    return entry.status === "stale" ? { ...entry, status: "implemented" as const } : entry;
  });
  const requirements = contract.must.map((item): ContractRequirementStatus => {
    const mine = evidence.filter((entry) => entry.requirement === item.id);
    const status: ContractEvidenceStatus = mine.some((entry) => entry.status === "verified")
      ? "verified"
      : mine.some((entry) => entry.status === "implemented")
        ? "implemented"
        : mine.some((entry) => entry.status === "stale")
          ? "stale"
          : "missing";
    return { id: item.id, clause: "must", status };
  });
  return { evidence, requirements };
}
