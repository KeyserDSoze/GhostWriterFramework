import type { TFunction } from "i18next";
import { IDEA_ROLES, statusOfDecision, type IdeaStatus } from "narrarium-engine";
import { formatLocalDateTime } from "@/lib/formatDateTime";
import type { MemoryRunInfo } from "@/memory/memoryData";
import type { MemoryItem } from "@/memory/memoryModel";

/**
 * How the records of the editorial memory are said in words (the status, who gave a record, who decided it, its history), in the view and in the
 * Markdown the author exports. The engine's roles and statuses each have their words; anything else is said as the file says it.
 */

const ROLES: ReadonlySet<string> = new Set(IDEA_ROLES);
const ACTORS: ReadonlySet<string> = new Set(["author", "director", "editorial"]);

const fold = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** The status of a record in words: a reopened idea says so. */
export function statusWords(t: TFunction, item: Pick<MemoryItem, "status" | "reopened">): string {
  return item.reopened && item.status === "proposed" ? t("editorialMemory.reopenedStatus") : t(`editorialMemory.status.${item.status}`);
}

/** The short name of a status, for a sentence. */
export function statusName(t: TFunction, status: IdeaStatus): string {
  return t(`editorialMemory.statusName.${status}`);
}

/** The words of an agent's role (or of the group of a wildcard voice). */
export function roleWords(t: TFunction, role: string | undefined): string {
  return role && ROLES.has(role) ? t(`editorialMemory.role.${role}`) : role ?? "";
}

/** Who made a change (`by` of the history: the author, the Director, an editorial run, an agent's role or a voice's slug). */
export function actorWords(t: TFunction, by: string): string {
  if (ACTORS.has(by)) return t(`editorialMemory.actor.${by}`);
  if (ROLES.has(by)) return t(`editorialMemory.role.${by}`);
  return by;
}

/** Who gave a record: the profile and its role, or the role alone when the profile is only named after it. */
export function givenBy(t: TFunction, item: Pick<MemoryItem, "persona" | "role">): string {
  const role = roleWords(t, item.role);
  const name = item.persona?.name?.trim() ?? "";
  if (!name || fold(name) === fold(role) || fold(name) === fold(item.role ?? "")) return role || name;
  return role ? t("editorialMemory.provenance.byRole", { name, role }) : name;
}

/** The other agents that gave the same idea (exact duplicates are one record that keeps every author). */
export function otherAuthors(t: TFunction, item: Pick<MemoryItem, "authors" | "persona" | "role">): string[] {
  const own = fold(item.persona?.slug ?? "");
  return item.authors
    .filter((author) => !(fold(author.slug ?? "") === own && (!author.role || author.role === item.role)))
    .map((author) => givenBy(t, { persona: author.name || author.slug ? { name: author.name || author.slug || "", slug: author.slug ?? "" } : undefined, role: author.role }))
    .filter(Boolean);
}

/** An editorial run as the view names it: what it worked on, else its id. */
export function runWords(runs: Readonly<Record<string, MemoryRunInfo>>, runId: string): string {
  return runs[runId]?.label || runId;
}

/** One thing that happened to a record, in the order of time. */
export interface MemoryEvent {
  kind: "change" | "reopened" | "decision" | "archived";
  at: string;
  by: string;
  from?: IdeaStatus;
  to?: IdeaStatus;
  reason: string;
  evidence?: string;
}

/**
 * The history of a record: every change of status (a reopening with its new evidence), a decision the history does not hold (written before the
 * memory existed), and the decisions the archive kept of it.
 */
export function memoryEvents(item: MemoryItem): MemoryEvent[] {
  const events: MemoryEvent[] = [];
  const reopenings = [...item.reopenings];
  for (const change of item.history) {
    const index = change.to === "proposed" ? reopenings.findIndex((reopening) => reopening.at === change.at && reopening.by === change.by) : -1;
    const reopening = index >= 0 ? reopenings.splice(index, 1)[0] : undefined;
    events.push({ kind: reopening ? "reopened" : "change", at: change.at, by: change.by, from: change.from, to: change.to, reason: change.reason || reopening?.reason || "", ...(reopening?.evidence ? { evidence: reopening.evidence } : {}) });
  }
  for (const reopening of reopenings) events.push({ kind: "reopened", at: reopening.at, by: reopening.by, reason: reopening.reason, ...(reopening.evidence ? { evidence: reopening.evidence } : {}) });
  const decision = item.decision;
  if (decision && !item.history.some((change) => change.at === decision.at && change.to === statusOfDecision(decision))) {
    events.push({ kind: "decision", at: decision.at, by: decision.by, to: statusOfDecision(decision), reason: decision.reason });
  }
  for (const record of item.archived) events.push({ kind: "archived", at: record.at, by: record.by, to: record.status, reason: record.reason });
  if (item.source === "archive" && item.decidedAt) events.push({ kind: "archived", at: item.decidedAt, by: item.decidedBy, to: item.status, reason: item.reason });
  return events.map((event, index) => ({ event, index })).sort((left, right) => (left.event.at < right.event.at ? -1 : left.event.at > right.event.at ? 1 : left.index - right.index)).map((entry) => entry.event);
}

/** The title of one event of the history. */
export function eventTitle(t: TFunction, event: MemoryEvent): string {
  switch (event.kind) {
    case "change":
      return t("editorialMemory.history.change", { from: event.from ? statusName(t, event.from) : "", to: event.to ? statusName(t, event.to) : "" });
    case "reopened":
      return t("editorialMemory.history.reopened");
    case "decision":
      return t("editorialMemory.history.decision", { status: event.to ? statusName(t, event.to) : "" });
    case "archived":
      return t("editorialMemory.history.archived", { status: event.to ? statusName(t, event.to) : "" });
  }
}

/** The chapters of a record in words («Chapter 3», «Chapters 3, 9»). */
export function chaptersWords(t: TFunction, chapters: readonly number[]): string {
  return chapters.length ? t("editorialMemory.provenance.chapters", { count: chapters.length, list: chapters.join(", ") }) : "";
}

/**
 * The records as a Markdown document the author downloads (nothing is written to the book): for each, its status in words, who gave it and when, the
 * run and round, what it is about, its text, why it stands where it stands, and its history.
 */
export function memoryMarkdown(items: readonly MemoryItem[], input: { t: TFunction; book: string; language: string; now: Date; runs: Readonly<Record<string, MemoryRunInfo>> }): string {
  const { t } = input;
  const date = (iso: string) => formatLocalDateTime(iso, input.language);
  const lines: string[] = [`# ${t("editorialMemory.export.title", { book: input.book })}`, "", t("editorialMemory.export.exported", { date: date(input.now.toISOString()) })];
  for (const item of items) {
    lines.push("", `## ${item.title}`, "");
    lines.push(`- ${t("editorialMemory.export.status")}: ${statusWords(t, item)}`);
    const by = givenBy(t, item);
    if (by) lines.push(`- ${t("editorialMemory.export.by")}: ${[by, ...otherAuthors(t, item)].join("; ")}`);
    lines.push(`- ${[item.askedBy ? t(`editorialMemory.askedBy.${item.askedBy}`) : "", t("editorialMemory.provenance.recorded", { date: date(item.recordedAt) })].filter(Boolean).join(" · ")}`);
    if (item.run) lines.push(`- ${t("editorialMemory.export.run")}: ${runWords(input.runs, item.run)}${item.round ? `, ${t("editorialMemory.provenance.round", { round: item.round })}` : ""}`);
    const about = [item.target?.label ?? "", chaptersWords(t, item.chapters)].filter(Boolean).join(" · ");
    if (about) lines.push(`- ${t("editorialMemory.export.about")}: ${about}`);
    if (item.targetRefs.length) lines.push(`- ${t("editorialMemory.export.refs")}: ${item.targetRefs.map((ref) => `\`${ref}\``).join(", ")}`);
    lines.push(`- ${t("editorialMemory.export.where")}: ${t(item.source === "archive" ? "editorialMemory.source.archive" : "editorialMemory.source.journal")}`);
    lines.push("", item.text);
    const notes = [
      item.why ? t("editorialMemory.body.why", { text: item.why }) : "",
      item.risk ? t("editorialMemory.body.risk", { text: item.risk }) : "",
      item.evidence ? t("editorialMemory.body.evidence", { text: item.evidence }) : "",
      item.changes ? t("editorialMemory.body.changes", { text: item.changes }) : "",
      item.adaptation ? t("editorialMemory.body.adaptation", { text: item.adaptation }) : "",
      item.reason ? t("editorialMemory.body.reason", { text: item.reason }) : "",
      item.implementedBy?.changeset ? t("editorialMemory.implementedBy.changeset", { id: item.implementedBy.changeset }) : "",
      item.implementedBy?.candidate ? t("editorialMemory.implementedBy.candidate", { id: item.implementedBy.candidate }) : "",
      item.verifiedBy ? t("editorialMemory.verifiedBy", { who: actorWords(t, item.verifiedBy.by), date: date(item.verifiedBy.at) }) : "",
    ].filter(Boolean);
    if (notes.length) lines.push("", ...notes.map((note) => `${note}  `));
    const events = memoryEvents(item);
    if (events.length) {
      lines.push("", `### ${t("editorialMemory.export.history")}`, "");
      for (const event of events) {
        const parts = [eventTitle(t, event), t("editorialMemory.history.meta", { who: actorWords(t, event.by), date: date(event.at) })];
        if (event.reason) parts.push(t("editorialMemory.history.reason", { text: event.reason }));
        if (event.evidence) parts.push(t("editorialMemory.history.evidence", { text: event.evidence }));
        lines.push(`- ${parts.join(" — ")}`);
      }
    }
  }
  return `${lines.join("\n")}\n`;
}
