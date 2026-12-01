import { allowedRewrites } from "./design-review-rounds.js";
import { requireStructuredFields } from "../ai/structured.js";
import { AI_CAPABILITIES, AiReplyRejectedError } from "../ai/types.js";
import { designText, readOutlineDesign } from "../book/design.js";
import { readDesignSnapshot } from "../book/design-history.js";
import { parseOutline, outlineDesignOf, outlineEntryDigest, serializeOutlineChapter, wholeDesignPatch, type OutlineChapterEntry } from "../book/outline.js";
import { appendOutlineJournal, outlineJournalChaptersOf } from "../book/outline-journal.js";
import { outlineReviewVersionChange, outlineReviewVersionPath } from "../book/outline-review.js";
import { OUTLINE_CHANGES_FILE } from "../book/paths.js";
import type { BookFileChange } from "../book/store.js";
import { brainstormerPrompt } from "../profiles/brainstormer.js";
import { asRecord, asString } from "../util/json.js";
import { clipText, isItalian, languageName, truncate } from "../util/text.js";
import { findingNote } from "./design-coherence.js";
import { readReviewRewrite } from "./design-review-rounds.js";
import { rubricProposals, weakCriteria } from "./design-rubric.js";
import { DESIGN_REVIEW_REWRITE_TOOL } from "./synopsis-merge-tool.js";
import { designArchitectSystem } from "./prompts.js";
import { authorRules, bookHeader, data, outlineOf, outputLimit, request, type TaskContext, type TaskResult } from "./tasks.js";
import { designRoomRewriteSection } from "../wildcards/design-room-points.js";

/**
 * A chapter a review on request judged under its target, written again (#131, `design-review-rewrite`, one chapter a step): the AI reads the entry as the version the
 * review starts from had it (`DesignReviewing.from`: what the author had before the last run of the design) and the entry now, what the review said of it and the
 * chapters around it, and writes the whole entry so that it reaches the target. The autopilot's entry is rewritten in place, as a design round rewrites it (with a
 * series of the journal of the Synopsis by the autopilot), and is judged again; the author's entry is never rewritten: the version waits for her in «Before and after»
 * (`OutlineReviewVersion`). Nothing is planned, nothing is written of the book.
 */

/** Characters of an entry, of each of the two versions, the AI reads at most. */
const ENTRY_CHARS = 12_000;

const REWRITE_SYSTEM = [
  "You are the editor of the Synopsis of a book: the author's chapter-by-chapter plan, never its prose.",
  "A review of the design judged a chapter under the vote it must reach. Write the entry of the chapter again so that it reaches it: keep what works, change what the review says falls short, and nothing else.",
  "Start from both versions of the chapter: THE VERSION BEFORE (the Synopsis the author had before the last run of the design) and THE VERSION NOW. Take from each what serves the chapter; when the review does not ask otherwise, keep what the version now settled.",
  "Never invent events that the two versions do not allow, never contradict the chapters around it, and keep the place of the chapter in the book.",
].join("\n");

function entryText(entry: OutlineChapterEntry | null): string {
  if (!entry) return "(the chapter did not exist)";
  return [
    `Title: ${entry.title || "(none)"}`,
    `What happens:\n${truncate(entry.body, ENTRY_CHARS) || "(nothing)"}`,
    entry.ghostwriter ? `Ghostwriter: ${entry.ghostwriter}` : "",
    entry.design ? `Design:\n${designText(entry.design, ENTRY_CHARS)}` : "Design: none",
  ].filter(Boolean).join("\n");
}

function neighbours(all: readonly OutlineChapterEntry[], chapter: number): string {
  const around = all.filter((entry) => entry.number !== chapter && Math.abs(entry.number - chapter) <= 2);
  return around.length ? `THE CHAPTERS AROUND IT (as they are now):\n${around.map((entry) => `- Chapter ${entry.number}${entry.title ? `, «${entry.title}»` : ""}: ${clipText(entry.body.replace(/\s+/g, " "), 400)}`).join("\n")}` : "";
}

async function entryOfVersion(ctx: TaskContext, path: string | undefined, chapter: number): Promise<{ read: boolean; entry: OutlineChapterEntry | null }> {
  if (!path) return { read: false, entry: null };
  const version = readDesignSnapshot((await ctx.store.read(path))?.content);
  if (!version) return { read: false, entry: null };
  const outline = await parseOutline(Object.entries(version.files).map(([file, content]) => ({ path: file, content })));
  return { read: true, entry: outline.chapters.find((entry) => entry.number === chapter) ?? null };
}

/** One step of a review that rewrites: the chapter the planner named, written again. */
export async function runDesignReviewRewrite(ctx: TaskContext): Promise<TaskResult> {
  const design = ctx.state.design;
  const reviewing = design?.reviewing;
  const italian = isItalian(ctx.language);
  const chapter = ctx.task.chapterNumber;
  const rewrite = readReviewRewrite(reviewing?.rewrite);
  if (!design || !reviewing || !rewrite || chapter === undefined) return { changes: [], summary: italian ? "Nessun capitolo da riscrivere." : "No chapter to write again." };
  // What the review did so far, read once and kept back in the state as read (the run saves it with the step).
  reviewing.rewrite = rewrite;
  const key = String(chapter);
  const rounds = allowedRewrites(rewrite) + 1;
  const review = design.reviewed?.[key];
  const target = rewrite.targetScore;
  const all = await outlineOf(ctx).chapters();
  const now = all.find((entry) => entry.number === chapter) ?? null;
  if (!now || now.unreadable) {
    // An entry that is gone, or cannot be read, is not written again: the review goes on with the others.
    rewrite.rewrites = { ...rewrite.rewrites, [key]: Math.max(0, rounds - 1) };
    ctx.insight("info", italian ? `Il capitolo ${chapter} non si legge più nella Sinossi: la revisione non lo riscrive.` : `Chapter ${chapter} cannot be read in the Synopsis any more: the review does not write it again.`);
    return { changes: [], summary: italian ? "Capitolo saltato." : "Chapter skipped." };
  }
  const before = await entryOfVersion(ctx, rewrite.from, chapter);
  const latest = design.rubric?.[`chapter:${chapter}`]?.latest ?? [];
  const weak = weakCriteria(latest).slice(0, 4).map((entry) => `${entry.criterion} ${entry.score}`);
  const proposals = rubricProposals(latest, 4);
  const findings = (design.coherence?.findings ?? []).filter((finding) => (finding.status === "open" || finding.status === "fixing") && (finding.chapters.includes(chapter) || finding.requires.includes(chapter))).slice(0, 6);
  const round = (rewrite.rewrites?.[key] ?? 0) + 1;
  const finalDecision = Boolean(rewrite.forceFinalDecision && round === allowedRewrites(rewrite));
  // What the director accepted of the room of the wildcards before this review (`WildcardsPolicy.review`), when it was asked: material for the chapter written again.
  const room = designRoomRewriteSection(ctx.state);
  const judgement = [
    `THE REVIEW OF THE CHAPTER: ${review?.overall ?? "-"}/10, the vote to reach ${target}.`,
    review?.summary ? `What the review said: ${clipText(review.summary, 1200)}` : "",
    weak.length ? `Its weakest criteria: ${weak.join(", ")}.` : "",
    proposals.length ? `What the review would change:\n${proposals.map((line) => `- ${clipText(line, 400)}`).join("\n")}` : "",
    findings.length ? `What the analysis of the structure found about it:\n${findings.map((finding) => `- ${clipText(findingNote(finding), 500)}`).join("\n")}` : "",
  ].filter(Boolean).join("\n");
  const response = await ctx.ai({
    capability: AI_CAPABILITIES.writer,
    label: `autopilot:design-review-rewrite:${chapter}`,
    system: finalDecision ? `${designArchitectSystem(ctx.language, ctx.brainstormer ? brainstormerPrompt(ctx.brainstormer) : null)}\n\n${REWRITE_SYSTEM}` : REWRITE_SYSTEM,
    user: `${request([
      `Write the entry of chapter ${chapter} again so that it reaches ${target}/10 (time ${round} of at most ${Math.max(1, rounds - 1)}), from THE VERSION BEFORE and THE VERSION NOW, in ${languageName(ctx.language)}.`,
      finalDecision ? "This is the one forced final decision round: choose and apply one coherent final resolution for every problem, instead of offering alternatives. The director judges this exact version next." : "",
      "Return the whole entry: its title, what happens, its design, and a note of what you changed.",
      room.rule,
      authorRules(ctx),
    ])}\n\n${data([
      bookHeader(ctx),
      `THE VERSION BEFORE (the Synopsis the author had before the last run of the design):\n${before.read ? entryText(before.entry) : "(no earlier version: start from the version now)"}`,
      `THE VERSION NOW:\n${entryText(now)}`,
      neighbours(all, chapter),
      room.data,
    ])}\n\n${judgement}`,
    json: DESIGN_REVIEW_REWRITE_TOOL,
    maxOutputTokens: outputLimit(ctx, 2600),
    temperature: 0.5,
  });
  const output = requireStructuredFields(response.json, { title: "text", body: "text", note: "text" }, "The entry of the chapter");
  const body = asString(output.body).trim();
  if (!body) throw new AiReplyRejectedError("The entry has no text of what happens: write what happens in the chapter.");
  const designOut = readOutlineDesign(asRecord(output).design).design;
  const title = clipText(asString(output.title), 300).trim();
  const note = clipText(asString(output.note), 600).trim();
  const at = ctx.now();
  const changes: BookFileChange[] = [];

  if (now.intact) {
    // The autopilot's entry: written again in place, its own still (with the digest of what it wrote), and judged again.
    const content = { title, body: clipText(body, 20_000), ...(now.ghostwriter ? { ghostwriter: now.ghostwriter } : {}) };
    const patch = designOut ? wholeDesignPatch(designOut) : undefined;
    const digest = await outlineEntryDigest({ ...content, design: outlineDesignOf({ design: patch, frontmatter: now.frontmatter }) });
    changes.push({ path: now.path, content: serializeOutlineChapter({ number: chapter, ...content, ...(patch ? { design: patch } : {}), origin: "autopilot", digest, frontmatter: now.frontmatter }), expectedHash: now.hash ?? null });
    const { chapters, more } = outlineJournalChaptersOf(new Map([[chapter, { title: now.title, digest: now.contentDigest }]]), new Map([[chapter, { title, digest }]]), ctx.language);
    if (chapters.length) {
      const journal = await ctx.store.read(OUTLINE_CHANGES_FILE);
      changes.push({
        path: OUTLINE_CHANGES_FILE,
        content: appendOutlineJournal(journal?.content, { id: `autopilot-${at.getTime().toString(36)}`, at: at.toISOString(), by: "autopilot", note: italian ? `Revisione del progetto: capitolo ${chapter} riscritto sotto l'obiettivo ${target}` : `Review of the design: chapter ${chapter} written again under the target ${target}`, chapters, ...(more ? { more } : {}) }, at),
        expectedHash: journal?.hash ?? null,
      });
    }
    rewrite.rewrites = { ...rewrite.rewrites, [key]: round };
    ctx.insight("ok", italian ? `Capitolo ${chapter} riscritto: la revisione lo giudica di nuovo.` : `Chapter ${chapter} written again: the review judges it again.`, note || undefined);
    return { changes, summary: note || (italian ? `Il capitolo ${chapter} riscritto.` : `Chapter ${chapter} written again.`) };
  }

  // The author's entry is never rewritten: the version waits for her, against the version the review kept when it began.
  rewrite.proposed = [...new Set([...(rewrite.proposed ?? []), chapter])].sort((left, right) => left - right);
  if (!reviewing.version) {
    ctx.insight("info", italian ? `Il capitolo ${chapter} è tuo: la revisione non ha una versione della Sinossi a cui legare la sua proposta, e non la conserva.` : `Chapter ${chapter} is yours: the review has no version of the Synopsis to keep its proposal with, and does not keep it.`);
    return { changes: [], summary: italian ? "Proposta non conservata." : "Proposal not kept." };
  }
  const start = await entryOfVersion(ctx, reviewing.version, chapter);
  const path = outlineReviewVersionPath(reviewing.version, chapter);
  const existing = await ctx.store.read(path);
  changes.push(outlineReviewVersionChange({
    version: reviewing.version,
    chapter,
    at: at.toISOString(),
    title,
    body: clipText(body, 20_000),
    ...(now.ghostwriter ? { ghostwriter: now.ghostwriter } : {}),
    ...(designOut ? { design: designOut } : {}),
    ...(note ? { note } : {}),
    overall: review?.overall ?? null,
    target,
    from: { before: start.entry?.contentDigest ?? "", after: now.contentDigest },
  }, existing ? { hash: existing.hash } : null));
  ctx.insight("ok", italian ? `Capitolo ${chapter}: è tuo, e la versione della revisione ti aspetta in Prima e dopo.` : `Chapter ${chapter} is yours: the review's version waits for you in Before and after.`, note || undefined);
  return { changes, summary: note || (italian ? `La versione della revisione del capitolo ${chapter}.` : `The review's version of chapter ${chapter}.`) };
}
