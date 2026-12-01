import type { AiJsonSchema } from "../ai/types.js";
import { AiReplyRejectedError } from "../ai/types.js";
import { clipText, truncate } from "../util/text.js";
import type { EditorialDirectorDecision, EditorialIdea, EditorialIdeaDecision, EditorialReaderJudgement, EditorialRole, EditorialVerdict } from "./types.js";

/**
 * The tools and the strict readers of the replies of the participants of an editorial round (all but the materializer, see `payloads.ts`):
 * the provocateurs give ideas, the sentinels say what to preserve, what is wrong and how to improve, the weaver proposes links of the network,
 * the readers read (and, separately, vote the ideas), the Director decides. A reply that misses what its tool requires is rejected with the
 * reason (the step asks again); nothing is invented to fill it.
 */

export const IDEAS_PER_VOICE_MAX = 6;
const FIELD_MAX = 1500;
const TITLE_MAX = 160;

const text = (description: string) => ({ type: "string", description });
const list = (description: string) => ({ type: "array", items: { type: "string" }, description });

export const EDITORIAL_IDEAS_TOOL: AiJsonSchema = {
  name: "editorial_ideas",
  description: "Return your own ideas about the version: new, bold, contextual; never ideas the room already rejected unless you bring new evidence.",
  parameters: {
    type: "object",
    properties: {
      ideas: {
        type: "array",
        description: `At most ${IDEAS_PER_VOICE_MAX}, the best first.`,
        items: { type: "object", properties: { title: text("A headline."), idea: text("The idea."), why: text("Why it works."), impact: text("What it changes in the work (chapters, scenes, threads)."), risk: text("What could go wrong."), refs: list("References it touches, when you know them."), kind: { type: "string", enum: ["idea", "objection"] }, reopens: text("The id of a rejected idea this one reopens, with the new evidence in why.") }, required: ["title", "idea", "why", "impact"] },
      },
    },
    required: ["ideas"],
  },
};

export const EDITORIAL_SENTINEL_TOOL: AiJsonSchema = {
  name: "editorial_sentinel",
  description: "Defend the coherence, the strengths and the values of the work: what must be preserved, what is wrong (with evidence), and how to improve, also with new ideas.",
  parameters: {
    type: "object",
    properties: {
      preserve: { type: "array", items: { type: "object", properties: { title: text("What."), why: text("Why it must stay."), evidence: text("Where it is.") }, required: ["title", "why"] } },
      findings: { type: "array", items: { type: "object", properties: { title: text("The problem."), problem: text("What is wrong."), evidence: text("Quoted or located."), severity: { type: "string", enum: ["minor", "major", "critical"] }, suggestion: text("How to fix it.") }, required: ["title", "problem", "evidence", "severity"] } },
      improvements: { type: "array", items: { type: "object", properties: { title: text("A headline."), idea: text("The improvement."), why: text("Why."), impact: text("What it changes.") }, required: ["title", "idea", "why"] } },
    },
    required: ["preserve", "findings", "improvements"],
  },
};

export const EDITORIAL_WEAVE_TOOL: AiJsonSchema = {
  name: "editorial_weave",
  description: "Weave the narrative network: propose links, setups, clues, callbacks, payoffs and micro-callbacks across chapters (and books), and say what is missing. Proposals are not canon until the Director and the author decide.",
  parameters: {
    type: "object",
    properties: {
      connections: {
        type: "array",
        items: { type: "object", properties: { title: text("A headline."), idea: text("The connection."), why: text("What it gives the story."), kind: { type: "string", enum: ["setup", "clue", "red_herring", "callback", "payoff", "motif", "promise", "consequence", "motivation", "parallel"] }, from: text("Where it is planted (chapter, scene, element)."), to: text("Where it pays off or is recalled."), impact: text("What it changes elsewhere.") }, required: ["title", "idea", "why", "kind", "from", "to"] },
      },
      gaps: { type: "array", items: { type: "object", properties: { title: text("What is missing."), problem: text("The gap (a promise without payoff, a payoff without setup)."), evidence: text("Where."), severity: { type: "string", enum: ["minor", "major", "critical"] } }, required: ["title", "problem", "severity"] } },
    },
    required: ["connections", "gaps"],
  },
};

export const EDITORIAL_READING_TOOL: AiJsonSchema = {
  name: "editorial_reading",
  description: "Your spontaneous reading of the version, as the reader you are: what you felt, where you were lost, whether you want to go on. You have not seen what anyone else thinks.",
  parameters: {
    type: "object",
    properties: {
      score: { type: "number", minimum: 1, maximum: 10, description: "How much you liked it, 1-10." },
      reaction: text("Your reaction in a few sentences."),
      emotions: list("What you felt."),
      confusion: list("Where you were lost or confused."),
      rhythm: text("How the rhythm felt."),
      interest: text("What kept (or lost) your interest."),
      continue: { type: "boolean", description: "Would you go on reading?" },
    },
    required: ["score", "reaction"],
  },
};

export const EDITORIAL_IDEA_VOTES_TOOL: AiJsonSchema = {
  name: "editorial_idea_votes",
  description: "As a reader, say which of the proposed ideas you would like to read, and why. This is separate from your reading.",
  parameters: { type: "object", properties: { votes: { type: "array", items: { type: "object", properties: { id: text("The id of the idea."), vote: { type: "string", enum: ["for", "against", "unsure"] }, why: text("Why.") }, required: ["id", "vote", "why"] } } }, required: ["votes"] },
};

export const EDITORIAL_DECISION_TOOL: AiJsonSchema = {
  name: "editorial_decision",
  description: "Decide the round as the author's editorial representative: every relevant idea and finding, what the next version must do, what it must preserve, the best version so far, and whether research or the author is needed.",
  parameters: {
    type: "object",
    properties: {
      verdict: { type: "string", enum: ["approve", "revise", "blocked", "needs_author"], description: "approve: the version is good enough; revise: another version; blocked: a lock or conflict only the author can settle; needs_author: a question only the author can answer." },
      score: { type: "number", minimum: 1, maximum: 10, description: "Your vote of the version, 1-10. Leave it out only when you cannot judge, and then set no_score." },
      no_score: { type: "boolean", description: "True when you cannot give a vote (say why in the summary): an unknown vote is never a zero." },
      summary: text("The decision in a few sentences."),
      decisions: { type: "array", description: "One for every relevant idea and finding, by id.", items: { type: "object", properties: { id: text("The id."), verdict: { type: "string", enum: ["accept", "adapt", "reject", "defer", "refine", "research", "needs_author"] }, reason: text("Why (always)."), adaptation: text("For adapt: the version kept.") }, required: ["id", "verdict", "reason"] } },
      instructions: list("What the next version must do, in order: the materializer integrates exactly this."),
      preserve: list("What must be preserved of the current version."),
      best_candidate: text("The id of the best valid version so far (it may be an earlier one, or the base)."),
      criteria: { type: "array", items: { type: "object", properties: { criterion: text("Criterion."), score: { type: "number", minimum: 1, maximum: 10 }, evidence: text("Why.") }, required: ["criterion"] } },
      research: { type: "array", description: "Real research to ask the Researcher (facts of the world, never the plot): only when it matters.", items: { type: "object", properties: { query: text("The question."), questions: list("Sub-questions."), context: text("Historical/geographical/social context, no plot."), reason: text("Why it matters."), depth: { type: "string", enum: ["low", "medium", "high"] } }, required: ["query", "reason"] } },
      questions: list("Questions for the author, when only the author can answer."),
      blocking: list("Blocking problems that remain (locks, conflicts, unverified facts that matter)."),
    },
    required: ["verdict", "summary", "decisions", "instructions", "preserve"],
  },
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function str(value: unknown, max = FIELD_MAX): string {
  return typeof value === "string" ? clipText(value.replace(/\s+/g, " ").trim(), max) : typeof value === "number" ? String(value) : "";
}

function strings(value: unknown, max = 20, chars = FIELD_MAX): string[] {
  const items = Array.isArray(value) ? value : typeof value === "string" ? value.split("\n") : [];
  return items.map((item) => str(item, chars).replace(/^[-*•]\s+/, "")).filter(Boolean).slice(0, max);
}

/** A stable fingerprint of an idea: its title and text, normalized (what the memory compares to never propose a rejected idea again). */
export function ideaFingerprintOf(title: string, idea: string): string {
  const normalized = `${title} ${idea}`.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  let hash = 0x811c9dc5;
  for (let index = 0; index < normalized.length; index += 1) {
    hash ^= normalized.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function newIdea(input: { stepKey: string; index: number; role: EditorialRole; participant: string; name: string; kind: EditorialIdea["kind"]; title: string; idea: string; why: string; impact?: string; risk?: string; refs?: string[]; severity?: EditorialIdea["severity"]; evidence?: string; graph?: Record<string, unknown> }): EditorialIdea {
  const fingerprint = ideaFingerprintOf(input.title, input.idea);
  return {
    id: `${input.stepKey}#${input.index + 1}`,
    by: { role: input.role, participant: input.participant, name: input.name },
    title: input.title,
    idea: input.idea,
    why: input.why,
    impact: input.impact ?? "",
    ...(input.risk ? { risk: input.risk } : {}),
    refs: input.refs ?? [],
    ...(input.graph ? { graph: input.graph } : {}),
    kind: input.kind,
    ...(input.severity ? { severity: input.severity } : {}),
    ...(input.evidence ? { evidence: input.evidence } : {}),
    fingerprint,
  };
}

function severityOf(value: unknown): EditorialIdea["severity"] {
  return value === "critical" || value === "major" ? value : "minor";
}

export interface ParticipantIdentity {
  stepKey: string;
  role: EditorialRole;
  participant: string;
  name: string;
}

/** The ideas of a provocateur. At least one idea, or the reply is rejected; more than the limit are cut and said. */
export function readIdeasReply(value: unknown, who: ParticipantIdentity): EditorialIdea[] {
  const items = Array.isArray(record(value).ideas) ? (record(value).ideas as unknown[]).map(record) : [];
  const ideas = items.map((item, index) => {
    const title = str(item.title, TITLE_MAX);
    const idea = str(item.idea);
    if (!title || !idea) return null;
    return newIdea({ stepKey: who.stepKey, index, role: who.role, participant: who.participant, name: who.name, kind: item.kind === "objection" ? "objection" : "idea", title, idea, why: str(item.why), impact: str(item.impact), risk: str(item.risk), refs: strings(item.refs, 12, 200) });
  }).filter((idea): idea is EditorialIdea => idea !== null);
  if (!ideas.length) throw new AiReplyRejectedError("The reply was rejected: it gave no idea with a title and a text.");
  return ideas.slice(0, IDEAS_PER_VOICE_MAX);
}

/** What a sentinel defends, finds and improves: three lists of records (a sentinel that finds nothing to say is a valid reply). */
export function readSentinelReply(value: unknown, who: ParticipantIdentity): { ideas: EditorialIdea[]; findings: EditorialIdea[] } {
  const reply = record(value);
  const ideas: EditorialIdea[] = [];
  const findings: EditorialIdea[] = [];
  let index = 0;
  for (const item of (Array.isArray(reply.preserve) ? reply.preserve : []).map(record)) {
    const title = str(item.title, TITLE_MAX);
    if (title) ideas.push(newIdea({ stepKey: who.stepKey, index: index++, role: who.role, participant: who.participant, name: who.name, kind: "preservation", title, idea: title, why: str(item.why), evidence: str(item.evidence) }));
  }
  for (const item of (Array.isArray(reply.improvements) ? reply.improvements : []).map(record)) {
    const title = str(item.title, TITLE_MAX);
    const idea = str(item.idea);
    if (title && idea) ideas.push(newIdea({ stepKey: who.stepKey, index: index++, role: who.role, participant: who.participant, name: who.name, kind: "idea", title, idea, why: str(item.why), impact: str(item.impact) }));
  }
  for (const item of (Array.isArray(reply.findings) ? reply.findings : []).map(record)) {
    const title = str(item.title, TITLE_MAX);
    const problem = str(item.problem);
    if (title && problem) findings.push(newIdea({ stepKey: who.stepKey, index: index++, role: who.role, participant: who.participant, name: who.name, kind: "finding", title, idea: problem, why: str(item.suggestion), evidence: str(item.evidence), severity: severityOf(item.severity) }));
  }
  if (!Array.isArray(reply.preserve) || !Array.isArray(reply.findings) || !Array.isArray(reply.improvements)) throw new AiReplyRejectedError("The reply was rejected: preserve, findings and improvements must all be lists (empty when there is nothing).");
  return { ideas: ideas.slice(0, IDEAS_PER_VOICE_MAX * 2), findings: findings.slice(0, IDEAS_PER_VOICE_MAX * 2) };
}

/** The connections and gaps the weaver proposes. Connections are proposals (kind `connection`, with the link in `graph`), never canon. */
export function readWeaveReply(value: unknown, who: ParticipantIdentity): { ideas: EditorialIdea[]; findings: EditorialIdea[] } {
  const reply = record(value);
  if (!Array.isArray(reply.connections) || !Array.isArray(reply.gaps)) throw new AiReplyRejectedError("The reply was rejected: connections and gaps must be lists (empty when there is nothing).");
  let index = 0;
  const ideas = (reply.connections as unknown[]).map(record).map((item) => {
    const title = str(item.title, TITLE_MAX);
    const idea = str(item.idea);
    if (!title || !idea) return null;
    return newIdea({ stepKey: who.stepKey, index: index++, role: who.role, participant: who.participant, name: who.name, kind: "connection", title, idea, why: str(item.why), impact: str(item.impact), graph: { kind: str(item.kind, 40) || "callback", from: str(item.from, 300), to: str(item.to, 300) } });
  }).filter((idea): idea is EditorialIdea => idea !== null);
  const findings = (reply.gaps as unknown[]).map(record).map((item) => {
    const title = str(item.title, TITLE_MAX);
    const problem = str(item.problem);
    if (!title || !problem) return null;
    return newIdea({ stepKey: who.stepKey, index: index++, role: who.role, participant: who.participant, name: who.name, kind: "finding", title, idea: problem, why: "", evidence: str(item.evidence), severity: severityOf(item.severity) });
  }).filter((idea): idea is EditorialIdea => idea !== null);
  return { ideas: ideas.slice(0, IDEAS_PER_VOICE_MAX * 2), findings: findings.slice(0, IDEAS_PER_VOICE_MAX) };
}

function scoreOf(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.round(Math.min(10, Math.max(1, number)) * 10) / 10;
}

/** A reader's spontaneous reading. A reading without a reaction is rejected; a score out of range is brought into 1–10, a missing one stays unknown. */
export function readReadingReply(value: unknown, reader: { slug: string; name: string }): EditorialReaderJudgement {
  const reply = record(value);
  const reaction = str(reply.reaction, 2500);
  if (!reaction) throw new AiReplyRejectedError("The reading was rejected: the reaction is missing.");
  const notes = [
    ...strings(reply.emotions, 8, 300).map((entry) => `emotion: ${entry}`),
    ...strings(reply.confusion, 8, 300).map((entry) => `confusion: ${entry}`),
    ...(str(reply.rhythm, 400) ? [`rhythm: ${str(reply.rhythm, 400)}`] : []),
    ...(str(reply.interest, 400) ? [`interest: ${str(reply.interest, 400)}`] : []),
    ...(typeof reply.continue === "boolean" ? [`would go on: ${reply.continue ? "yes" : "no"}`] : []),
  ];
  return { reader: reader.slug, name: reader.name, kind: "reading", score: scoreOf(reply.score), reaction, notes };
}

/** A reader's votes on the ideas of the round: only ids the round has are kept. */
export function readIdeaVotesReply(value: unknown, reader: { slug: string; name: string }, ids: ReadonlySet<string>): EditorialReaderJudgement {
  const votes = (Array.isArray(record(value).votes) ? (record(value).votes as unknown[]) : []).map(record).map((vote) => ({ id: str(vote.id, 200), vote: vote.vote === "for" || vote.vote === "against" ? vote.vote : "unsure", why: str(vote.why, 600) } as const)).filter((vote) => ids.has(vote.id));
  if (!votes.length && ids.size) throw new AiReplyRejectedError("The votes were rejected: none names an idea of the round.");
  return { reader: reader.slug, name: reader.name, kind: "ideas", score: null, reaction: "", notes: [], ideaVotes: votes };
}

const VERDICTS: readonly EditorialVerdict[] = ["accept", "adapt", "reject", "defer", "refine", "research", "needs_author"];

/**
 * The Director's decision read strictly: a verdict, a vote (or an explicit null), a summary, a decision with a reason for every id it names
 * (ids the round does not have are left out and said), and the best candidate only among the versions that exist.
 */
export function readDecisionReply(value: unknown, input: { round: number; phase: EditorialDirectorDecision["phase"]; ids: ReadonlySet<string>; candidates: ReadonlySet<string> }): { decision: EditorialDirectorDecision; research: Array<Record<string, unknown>>; criteria: Array<{ criterion: string; score: number | null; evidence: string }>; problems: string[] } {
  const reply = record(value);
  const problems: string[] = [];
  const verdict = reply.verdict === "approve" || reply.verdict === "revise" || reply.verdict === "blocked" || reply.verdict === "needs_author" ? reply.verdict : null;
  if (!verdict) throw new AiReplyRejectedError("The decision was rejected: the verdict must be approve, revise, blocked or needs_author.");
  const summary = str(reply.summary, 3000);
  if (!summary) throw new AiReplyRejectedError("The decision was rejected: the summary is missing.");
  if (scoreOf(reply.score) === null && reply.no_score !== true) throw new AiReplyRejectedError("The decision was rejected: the score is missing (set no_score when you cannot judge).");
  const decisions: EditorialIdeaDecision[] = [];
  for (const item of (Array.isArray(reply.decisions) ? reply.decisions : []).map(record)) {
    const id = str(item.id, 200);
    const choice = VERDICTS.includes(item.verdict as EditorialVerdict) ? (item.verdict as EditorialVerdict) : null;
    if (!id || !choice) continue;
    if (!input.ids.has(id)) {
      problems.push(`the decision names ${id}, which the round does not have: left out`);
      continue;
    }
    const reason = str(item.reason, 1200);
    if (!reason) throw new AiReplyRejectedError(`The decision was rejected: the decision on ${id} has no reason.`);
    decisions.push({ id, verdict: choice, reason, ...(choice === "adapt" && str(item.adaptation) ? { adaptation: str(item.adaptation) } : {}) });
  }
  const best = str(reply.best_candidate, 100);
  if (best && !input.candidates.has(best)) problems.push(`the best version «${best}» does not exist: ignored`);
  const criteria = (Array.isArray(reply.criteria) ? reply.criteria : []).map(record).map((item) => ({ criterion: str(item.criterion, 80), score: scoreOf(item.score), evidence: str(item.evidence, 600) })).filter((item) => item.criterion).slice(0, 20);
  return {
    decision: {
      round: input.round,
      phase: input.phase,
      verdict,
      score: scoreOf(reply.score),
      summary,
      decisions,
      instructions: strings(reply.instructions, 30),
      preserve: strings(reply.preserve, 30),
      ...(best && input.candidates.has(best) ? { bestCandidate: best } : {}),
      research: [],
      questions: strings(reply.questions, 10),
      blocking: strings(reply.blocking, 10),
    },
    research: (Array.isArray(reply.research) ? reply.research : []).map(record).slice(0, 6),
    criteria,
    problems,
  };
}

/** The list of the ideas and findings of a round as the Director (and the readers' vote) reads them: with their ids, authors and evidence. */
export function ideasBlock(ideas: readonly EditorialIdea[], options: { maxChars?: number; withAuthors?: boolean } = {}): string {
  if (!ideas.length) return "";
  return truncate(ideas.map((idea) => `- [${idea.id}] (${idea.kind}${idea.severity ? `, ${idea.severity}` : ""}${options.withAuthors === false ? "" : `, by ${idea.by.name} — ${idea.by.role}`}) ${idea.title}: ${idea.idea}${idea.why ? ` — why: ${idea.why}` : ""}${idea.impact ? ` — impact: ${idea.impact}` : ""}${idea.evidence ? ` — evidence: ${idea.evidence}` : ""}`).join("\n"), options.maxChars ?? 24_000);
}
