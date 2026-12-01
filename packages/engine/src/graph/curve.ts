import { FrontmatterError } from "../markdown/frontmatter.js";
import { formatRef, readRef } from "../refs/refs.js";
import { FieldReader, describe, isMapping, withExtra, type RawMapping } from "./shared.js";
import { compareGraphPositions, type GraphReadingOrder } from "./resolve.js";

/**
 * The planned emotional curve of a chapter (`design.curve` of its entry of the Synopsis): tension, curiosity, surprise, engagement and impact from 1 to 10,
 * each optional, and the axes the author adds (`custom`). What simulated or real readers perceive is kept apart, by source, with who said it; every value
 * is indicative (a plan, an impression), never a measurement.
 */

export const EMOTIONAL_CURVE_AXES = Object.freeze(["tension", "curiosity", "surprise", "engagement", "impact"] as const);
/** An axis of the planned curve. */
export type EmotionalCurveAxis = (typeof EMOTIONAL_CURVE_AXES)[number];
export const EMOTIONAL_CURVE_MIN = 1;
export const EMOTIONAL_CURVE_MAX = 10;

/** The planned curve of a chapter, each value from 1 to 10. */
export interface EmotionalCurve {
  tension?: number;
  curiosity?: number;
  surprise?: number;
  engagement?: number;
  impact?: number;
  /** The author's own axes (`dread: 7`). */
  custom?: Record<string, number>;
  extra?: Record<string, unknown>;
}

const CURVE_KEYS: ReadonlySet<string> = new Set([...EMOTIONAL_CURVE_AXES, "custom"]);

/** The planned curve of a design (the value of `design:`), as far as it can be read; absent when the design has none. */
export function readEmotionalCurve(design: unknown): { value?: EmotionalCurve; problems: string[] } {
  const problems: string[] = [];
  if (!isMapping(design) || design.curve === undefined || design.curve === null) return { problems };
  if (!isMapping(design.curve)) return { problems: [`design.curve must be a mapping of values (${describe(design.curve)} is not): it is not read`] };
  const reader = new FieldReader(design.curve, "design.curve", problems);
  const curve: EmotionalCurve = {};
  for (const axis of EMOTIONAL_CURVE_AXES) {
    const value = reader.number(axis, EMOTIONAL_CURVE_MIN, EMOTIONAL_CURVE_MAX);
    if (value !== undefined) curve[axis] = value;
  }
  const custom = reader.mapping("custom");
  if (custom) {
    const values: Record<string, number> = {};
    const inner = new FieldReader(custom, "design.curve.custom", problems);
    for (const axis of Object.keys(custom)) {
      const value = inner.number(axis, EMOTIONAL_CURVE_MIN, EMOTIONAL_CURVE_MAX);
      if (value !== undefined) values[axis] = value;
    }
    if (Object.keys(values).length) curve.custom = values;
  }
  const extra = reader.extra(CURVE_KEYS);
  if (extra) curve.extra = extra;
  return Object.keys(curve).length ? { value: curve, problems } : { problems };
}

/** The planned curve as a value an agent may trust: a problem is a refusal naming the entry (`path`). */
export function requireEmotionalCurve(design: unknown, path: string, language?: string): EmotionalCurve | undefined {
  const reading = readEmotionalCurve(design);
  if (reading.problems.length) throw new FrontmatterError(path, reading.problems.join("; "), undefined, language);
  return reading.value;
}

/** The value of `design.curve` for a curve (the keys it had that the format does not manage are kept). */
export function curveDesignValue(curve: EmotionalCurve): RawMapping {
  return withExtra({
    tension: curve.tension,
    curiosity: curve.curiosity,
    surprise: curve.surprise,
    engagement: curve.engagement,
    impact: curve.impact,
    custom: curve.custom && Object.keys(curve.custom).length ? { ...curve.custom } : undefined,
  }, curve.extra);
}

/** The values of a curve on one level: its axes and the author's own. */
export function emotionalCurveValues(curve: EmotionalCurve | Readonly<Record<string, unknown>>): Record<string, number> {
  const values: Record<string, number> = {};
  for (const [axis, value] of Object.entries(curve)) {
    if (axis === "extra") continue;
    if (axis === "custom" && isMapping(value)) {
      for (const [name, item] of Object.entries(value)) if (typeof item === "number" && Number.isFinite(item) && values[name] === undefined) values[name] = item;
    } else if (typeof value === "number" && Number.isFinite(value)) values[axis] = value;
  }
  return values;
}

/** Who perceived a chapter: a simulated reader of the engine, or a real one. */
export type CurvePerceptionSource = "simulated" | "real";

/** What a reader perceived of a chapter: a simulated reader of the engine, or a real one. */
export interface CurvePerception {
  chapter: string;
  source: CurvePerceptionSource;
  reader: string;
  values: Readonly<Record<string, number>>;
}

/** The perceived curve of a chapter from one source: the average of each axis, and who it comes from. */
export interface CurvePerceived {
  values: Record<string, number>;
  readers: string[];
  count: number;
}

/** One chapter of the series: the planned values and the perceived ones by source, never mixed. */
export interface CurveSeriesPoint {
  chapter: string;
  planned?: Record<string, number>;
  perceivedSimulated?: CurvePerceived;
  perceivedReal?: CurvePerceived;
  indicative: true;
}

/** The curve of a book chapter by chapter (`curveSeries`). */
export interface CurveSeries {
  chapters: CurveSeriesPoint[];
  /** Always true: the values are a plan and impressions, never measurements. */
  indicative: true;
  note: string;
}

const CURVE_NOTE = "Values are indicative: a plan and readers' impressions on a scale from 1 to 10, never a measurement.";

function chapterKeyOf(ref: string): string {
  const reading = readRef(ref);
  return reading.ref ? formatRef(reading.ref) : ref.trim();
}

function average(perceptions: readonly CurvePerception[]): CurvePerceived {
  const sums = new Map<string, { total: number; count: number }>();
  const readers: string[] = [];
  for (const perception of perceptions) {
    if (!readers.includes(perception.reader)) readers.push(perception.reader);
    for (const [axis, value] of Object.entries(perception.values)) {
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      const sum = sums.get(axis) ?? { total: 0, count: 0 };
      sums.set(axis, { total: sum.total + value, count: sum.count + 1 });
    }
  }
  const values: Record<string, number> = {};
  for (const [axis, sum] of sums) values[axis] = Math.round((sum.total / sum.count) * 100) / 100;
  return { values, readers, count: perceptions.length };
}

/**
 * The curve of a book chapter by chapter: what is planned, what simulated readers perceived (averaged) and what real readers perceived (averaged), never
 * mixed, with who said it. Chapters in reading order when `order` is given, else the planned ones first, then the others as they come.
 */
export function curveSeries(input: { planned: ReadonlyArray<{ chapter: string; values: EmotionalCurve | Readonly<Record<string, unknown>> }>; perceived: readonly CurvePerception[]; order?: GraphReadingOrder }): CurveSeries {
  const chapters: string[] = [];
  const add = (chapter: string) => {
    if (!chapters.includes(chapter)) chapters.push(chapter);
  };
  const planned = new Map<string, Record<string, number>>();
  for (const entry of input.planned) {
    const chapter = chapterKeyOf(entry.chapter);
    add(chapter);
    planned.set(chapter, emotionalCurveValues(entry.values));
  }
  for (const perception of input.perceived) add(chapterKeyOf(perception.chapter));
  if (input.order) {
    const order = input.order;
    chapters.sort((left, right) => {
      const a = order.position(left);
      const b = order.position(right);
      return a && b ? compareGraphPositions(a, b) : a ? -1 : b ? 1 : 0;
    });
  }
  return {
    chapters: chapters.map((chapter) => {
      const mine = input.perceived.filter((perception) => chapterKeyOf(perception.chapter) === chapter);
      const simulated = mine.filter((perception) => perception.source === "simulated");
      const real = mine.filter((perception) => perception.source === "real");
      const values = planned.get(chapter);
      return {
        chapter,
        ...(values && Object.keys(values).length ? { planned: values } : {}),
        ...(simulated.length ? { perceivedSimulated: average(simulated) } : {}),
        ...(real.length ? { perceivedReal: average(real) } : {}),
        indicative: true as const,
      };
    }),
    indicative: true,
    note: CURVE_NOTE,
  };
}
