import { requireStructuredFields } from "../ai/structured.js";
import { AI_CAPABILITIES, AiReplyRejectedError } from "../ai/types.js";
import { designText, readOutlineDesign } from "../book/design.js";
import { readDesignSnapshot } from "../book/design-history.js";
import { parseOutline, type OutlineChapterEntry } from "../book/outline.js";
import { outlineChoiceChange, outlineChoicePath, outlinePromptDigest, readOutlineChoice, type OutlineChoice } from "../book/outline-review.js";
import { asRecord, asString } from "../util/json.js";
import { clipText, isItalian, languageName, truncate } from "../util/text.js";
import { nextMergeChapter } from "./synopsis-merge-state.js";
import { SYNOPSIS_MERGE_TOOL } from "./synopsis-merge-tool.js";
import { authorRules, bookHeader, data, outlineOf, outputLimit, request, type TaskContext, type TaskResult } from "./tasks.js";

/**
 * The prompts of «Before and after» carried out by the AI (#131, Phase 2): for each chapter the author asked it of, the AI reads the entry as the version had it, the entry
 * now, the author's prompt and the book, and proposes a whole entry, which is kept with the choice of the chapter (`OutlineChoice.result`) and never written into the
 * Synopsis: the author applies it, or lets it go. A run of its own (`StartOptions.merge`, `AutopilotState.merge`): one chapter a step, nothing else meanwhile, and it stops
 * when the prompts are done; one that was cut short is finished by the next start, whoever makes it, and is never the go-ahead to anything that writes the book.
 */

/** Characters of an entry, of each of the two versions, the AI reads at most. */
const ENTRY_CHARS = 12_000;

const MERGE_SYSTEM = [
  "You are the editor of the Synopsis of a book: the author's chapter-by-chapter plan, never its prose.",
  "A chapter has two versions: the one the author had before a run of the design (THE VERSION BEFORE) and the one the run left (THE VERSION NOW). The author tells you, in THE AUTHOR'S PROMPT, what to make of them: merge the two, take parts of one and parts of the other, or change them as the prompt says.",
  "Write the whole entry that results: its hypothetical title, what happens in it, and its design. Keep what the prompt does not ask you to change, from the version it names or, when it names none, from the version now. Never invent events the two versions and the prompt do not give, and never contradict the chapters around it.",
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

/** One step of the run of the prompts: the chapter the planner named, carried out, its result kept with its choice. */
export async function runSynopsisMerge(ctx: TaskContext): Promise<TaskResult> {
  const merge = ctx.state.merge;
  const italian = isItalian(ctx.language);
  const chapter = ctx.task.chapterNumber ?? (merge ? nextMergeChapter(ctx.state) : undefined);
  if (!merge || chapter === undefined) return { changes: [], summary: italian ? "Nessun prompt da eseguire." : "No prompt to carry out." };
  const finish = (summary: string): TaskResult => {
    merge.done = [...new Set([...merge.done, chapter])].sort((left, right) => left - right);
    return { changes: [], summary };
  };
  const [versionFile, choiceFile, all] = await Promise.all([ctx.store.read(merge.version), ctx.store.read(outlineChoicePath(merge.version, chapter)), outlineOf(ctx).chapters()]);
  const version = readDesignSnapshot(versionFile?.content);
  const choice: OutlineChoice | null = readOutlineChoice(choiceFile?.content);
  if (!version) {
    ctx.insight("warning", italian ? `La versione con cui confrontare il capitolo ${chapter} non si legge più: il suo prompt è saltato.` : `The version chapter ${chapter} is compared with cannot be read any more: its prompt is skipped.`);
    return finish(italian ? "Versione illeggibile." : "Version unreadable.");
  }
  const before = (await parseOutline(Object.entries(version.files).map(([path, content]) => ({ path, content })))).chapters.find((entry) => entry.number === chapter) ?? null;
  const now = all.find((entry) => entry.number === chapter) ?? null;
  if (!choice || choice.version !== merge.version || choice.choice !== "prompt" || !choice.prompt.trim() || choice.after !== (now?.contentDigest ?? "")) {
    ctx.insight("info", italian ? `Il capitolo ${chapter} non ha più un prompt che valga per la Sinossi di adesso: saltato.` : `Chapter ${chapter} no longer has a prompt that holds for the Synopsis now: skipped.`);
    return finish(italian ? "Prompt saltato." : "Prompt skipped.");
  }
  const response = await ctx.ai({
    capability: AI_CAPABILITIES.writer,
    label: `autopilot:synopsis-merge:${chapter}`,
    system: MERGE_SYSTEM,
    user: `${request([
      `Write the entry of chapter ${chapter} as THE AUTHOR'S PROMPT asks, from THE VERSION BEFORE and THE VERSION NOW, in ${languageName(ctx.language)}.`,
      "Return the whole entry: its title, what happens, its design, and a note of what you did.",
      authorRules(ctx),
    ])}\n\n${data([
      bookHeader(ctx),
      `THE VERSION BEFORE (the Synopsis the author had before the run):\n${entryText(before)}`,
      `THE VERSION NOW (what the run left):\n${entryText(now)}`,
      neighbours(all, chapter),
    ])}\n\nTHE AUTHOR'S PROMPT (the author's own instruction for this chapter):\n${clipText(choice.prompt, 4000)}`,
    json: SYNOPSIS_MERGE_TOOL,
    maxOutputTokens: outputLimit(ctx, 2600),
    temperature: 0.5,
  });
  const output = requireStructuredFields(response.json, { title: "text", body: "text", note: "text" }, "The entry of the chapter");
  const body = asString(output.body).trim();
  if (!body) throw new AiReplyRejectedError("The entry has no text of what happens: write what happens in the chapter.");
  const design = readOutlineDesign(asRecord(output).design).design;
  const at = ctx.now().toISOString();
  const ghostwriter = now?.ghostwriter ?? before?.ghostwriter;
  const result = {
    at,
    title: clipText(asString(output.title), 300).trim(),
    body: clipText(body, 20_000),
    ...(ghostwriter ? { ghostwriter } : {}),
    ...(design ? { design } : {}),
    note: clipText(asString(output.note), 600).trim(),
    from: { prompt: await outlinePromptDigest(choice.prompt), before: before?.contentDigest ?? "", after: now?.contentDigest ?? "" },
  };
  const change = outlineChoiceChange({ ...choice, result }, choiceFile ? { hash: choiceFile.hash } : null);
  merge.done = [...new Set([...merge.done, chapter])].sort((left, right) => left - right);
  ctx.insight("ok", italian ? `Capitolo ${chapter}: la versione dell'AI ti aspetta in Prima e dopo.` : `Chapter ${chapter}: the AI's version waits for you in Before and after.`, result.note || undefined);
  return { changes: [change], summary: result.note || (italian ? `La versione dell'AI del capitolo ${chapter}.` : `The AI's version of chapter ${chapter}.`) };
}
