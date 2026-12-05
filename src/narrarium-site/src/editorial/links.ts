import type { EditorialMode, EditorialPresetId } from "narrarium-engine";

/**
 * The link that opens the launcher of an editorial run in the Studio, prefilled: what other pages use to start a run on what they show (a chapter,
 * an issue of the narrative network, an idea of the memory, the findings of the Audit). It has no dependency at run time, so that any page can import
 * it at once: the Studio checks what the link asks against the engine, and ignores what it cannot use.
 */

/** The id of the Studio's section of the editorial runs: the anchor of the link. */
export const EDITORIAL_LINK_ANCHOR = "studio-editorial";
/** The most characters of an objective a link carries. */
export const EDITORIAL_LINK_OBJECTIVE_MAX = 600;
/** The parameters of the address the link uses: the Studio removes them once it has opened the launcher. */
export const EDITORIAL_LINK_PARAMS = ["editorial", "chapter", "objective", "mode", "template"] as const;

/** What a link asks, as read from an address: the preset is any text here, checked by the Studio against the engine's presets. */
export interface EditorialLink {
  preset: string;
  chapter?: number;
  objective?: string;
  mode?: string;
  /** A run preset of the author's or a built-in one (`EditorialRunTemplate.id`): the launcher fills its fields from it. */
  template?: string;
}

/** The text cut to `max` characters, never in the middle of one (an emoji is one character, not two halves). */
function cap(text: string, max: number): string {
  const characters = Array.from(text);
  return characters.length > max ? characters.slice(0, max).join("") : text;
}

function objectiveOf(value: string | null | undefined): string {
  return cap((value ?? "").trim(), EDITORIAL_LINK_OBJECTIVE_MAX).trim();
}

const TEMPLATE_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;

function templateOf(value: string | null | undefined): string {
  const text = (value ?? "").trim();
  return TEMPLATE_ID.test(text) ? text : "";
}

function chapterOf(value: unknown): number | undefined {
  const number = typeof value === "number" ? value : typeof value === "string" && /^\d{1,6}$/.test(value.trim()) ? Number(value.trim()) : Number.NaN;
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}

/**
 * `/app/books/<id>/planning/studio?editorial=<preset>&chapter=<n>&objective=<text>&mode=<mode>&template=<id>#studio-editorial`: each value encoded, the objective cut to
 * 600 characters, and what is not given (or is not a chapter number, or is empty) left out.
 */
export function editorialRunHref(bookId: string, input: { preset: EditorialPresetId; chapter?: number; objective?: string; mode?: EditorialMode; template?: string }): string {
  const chapter = chapterOf(input.chapter);
  const objective = objectiveOf(input.objective);
  const params: Array<[string, string]> = [
    ["editorial", input.preset],
    ...(chapter !== undefined ? [["chapter", String(chapter)] as [string, string]] : []),
    ...(objective ? [["objective", objective] as [string, string]] : []),
    ...(input.mode ? [["mode", input.mode] as [string, string]] : []),
    ...(templateOf(input.template) ? [["template", templateOf(input.template)] as [string, string]] : []),
  ];
  const query = params.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("&");
  return `/app/books/${encodeURIComponent(bookId)}/planning/studio?${query}#${EDITORIAL_LINK_ANCHOR}`;
}

/** What a link asks (the search of an address, or its parameters); `null` when it names no preset. A chapter that is not a chapter number is left out. */
export function readEditorialLink(search: string | URLSearchParams): EditorialLink | null {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  const preset = params.get("editorial")?.trim() ?? "";
  if (!preset) return null;
  const chapter = chapterOf(params.get("chapter"));
  const objective = objectiveOf(params.get("objective"));
  const mode = params.get("mode")?.trim() ?? "";
  const template = templateOf(params.get("template"));
  return { preset, ...(chapter !== undefined ? { chapter } : {}), ...(objective ? { objective } : {}), ...(mode ? { mode } : {}), ...(template ? { template } : {}) };
}

/** The search of an address without the parameters of the link (the others kept, in their order): `""` when nothing is left. */
export function withoutEditorialLink(search: string): string {
  const params = new URLSearchParams(search);
  for (const key of EDITORIAL_LINK_PARAMS) params.delete(key);
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

/** The parameter of the address that opens one run's detail in the Studio (the link of a research report to the run that asked it). */
export const EDITORIAL_RUN_LINK_PARAM = "run";
const RUN_ID = /^run-[A-Za-z0-9][A-Za-z0-9-]{0,95}$/;

/** `/app/books/<id>/planning/studio?run=<runId>#studio-editorial`: the Studio with that run's detail open. */
export function editorialRunDetailHref(bookId: string, runId: string): string {
  return `/app/books/${encodeURIComponent(bookId)}/planning/studio?${EDITORIAL_RUN_LINK_PARAM}=${encodeURIComponent(runId)}#${EDITORIAL_LINK_ANCHOR}`;
}

/** The run a link asks to open (the search of an address, or its parameters); `null` when it names none, or something that is not a run id. */
export function readEditorialRunLink(search: string | URLSearchParams): string | null {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  const runId = params.get(EDITORIAL_RUN_LINK_PARAM)?.trim() ?? "";
  return RUN_ID.test(runId) ? runId : null;
}

/** The search of an address without the run's parameter (the others kept, in their order): `""` when nothing is left. */
export function withoutEditorialRunLink(search: string): string {
  const params = new URLSearchParams(search);
  params.delete(EDITORIAL_RUN_LINK_PARAM);
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}
