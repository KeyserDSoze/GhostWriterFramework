import { type AssistantActionProvenance, type AssistantMessage } from "@/assistant/store";
import { type BookEntry } from "@/types/settings";
import { type EntityKind, buildCanonEntityDocument, buildChapterDocuments, buildParagraphDocument, canonEntityPath } from "@/narrarium/canon";
import { attachmentImportRoute, validateImportAttachments } from "@/assistant/attachmentImport";
import { buildChapterDraftArtifactDocuments, buildParagraphDraftArtifact, buildParagraphScriptArtifact } from "@/narrarium/workspace";
import { captureImmediateMutation, notePriorState } from "@/assistant/immediateMutation";
import { chapterNumberFromSlug } from "@/lib/chapterSlug";
import { chapterOutputSchema, entityOutputSchema, importedDraftOutputSchema, importedScriptOutputSchema, paragraphOutputSchema, scriptOutputSchema } from "@/assistant/structuredOutput";
import { commitScriptWithCanonicalLedger } from "@/narrarium/scriptLedger";
import { currentRequest, untrustedData } from "@/assistant/promptTrust";
import { describeCopilotScriptCreation } from "@/assistant/scriptMutationResult";
import { entityRefusal, isRefusedEntityKind } from "@/assistant/writers/guards";
import { executeDeepResearchFromCopilot } from "@/assistant/deepResearchHandler";
import { frozenWriteProposal } from "@/assistant/writers/frozenWrite";
import { generateEntityFromResearchProposal } from "@/research/createFromResearch";
import { isGitHubFileNotFoundError, readFileWithSha } from "@/github/githubClient";
import { resolveDeepResearchRequest } from "@/assistant/deepResearchRequest";
import { resolveRepositoryHeadForMutation } from "@/repository/safeRepositoryMutation";
import { resolveResearchTarget } from "@/assistant/researchTarget";
import { sourceRevisionFromFiles } from "@/assistant/actionValidation";
import { completeStructuredForTask, type PromptInput } from "./promptInput";
import { buildSystemMessage, buildUserMessage } from "./prompt";
import { commitGeneratedDocuments, frozenWriteMessage } from "./immediate";
import { createContextNote } from "./notes";
import { detectEntityKind } from "./markdown";
import { focusOf, resolveParagraphFromPrompt, resolvedMutationChapter, slugFromPath } from "./targets";
import { makeAssistantMessage, mutationMessage } from "./messages";
import { promptIsItalian } from "./edit";

export async function createChapterFromPrompt(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const structure = input.context.structure;
  if (!structure) return makeAssistantMessage("assistant", "Open a book first so I can create a chapter in the right repository.");
  const remoteHeadSha = await resolveRepositoryHeadForMutation(input);
  const parsed = await completeStructuredForTask(input.settings, [
    buildSystemMessage(input, 'Return ONLY JSON for a new chapter: {"title":"...","summary":"...","body":"..."}. Keep it concise and aligned with the current book context.', "book"),
    buildUserMessage(input, currentRequest(`Create a new chapter. ${input.prompt}${focusOf(input)}`)),
  ], "default", chapterOutputSchema, { accountScope: input.accountScope, signal: input.signal, label: "copilot:create-chapter" });
  const { title, summary, body } = parsed;
  // After the last chapter the book has, whatever its number: a book whose chapters are not numbered 1..n must not be given the number of a chapter it holds.
  const nextNumber = Math.max(structure.chapters.length || 0, ...structure.chapters.map((entry) => chapterNumberFromSlug(entry.slug) ?? 0)) + 1;
  const created = buildChapterDocuments({ number: nextNumber, title, summary, body });
  const proposed = await frozenWriteProposal({ token: input.token, book: input.book, branch: input.branch, italian: promptIsItalian(input.prompt, input.settings) }, created.documents.map((document) => ({ path: document.path, content: document.content })));
  if (proposed) return frozenWriteMessage(input, `Chapter ${created.slug}`, `Capitolo ${created.slug}`, proposed);
  const changedPaths = await commitGeneratedDocuments(input, remoteHeadSha, created.documents, `Add chapter ${created.slug}`);
  return mutationMessage(`I created chapter ${created.slug} at \`${created.chapterFilePath}\`.`, changedPaths);
}

export async function createParagraphFromPrompt(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const resolved = resolvedMutationChapter(input);
  if (resolved.error) return resolved.error;
  const chapter = resolved.chapter;
  if (!chapter) return makeAssistantMessage("assistant", "Open a chapter first so I know where to create the paragraph.");
  const remoteHeadSha = await resolveRepositoryHeadForMutation(input);
  const parsed = await completeStructuredForTask(input.settings, [
    buildSystemMessage(input, 'Return ONLY JSON for a new paragraph: {"title":"...","summary":"...","body":"..."}. Preserve current chapter context.', "book"),
    buildUserMessage(input, currentRequest(`Create a new paragraph in chapter ${chapter.slug}. ${input.prompt}${focusOf(input)}`)),
  ], "default", paragraphOutputSchema, { accountScope: input.accountScope, signal: input.signal, label: "copilot:create-paragraph" });
  const { title, summary, body } = parsed;
  const nextNumber = (chapter.paragraphs.length || 0) + 1;
  const created = buildParagraphDocument({ chapterSlug: chapter.slug, number: nextNumber, title, summary, body });
  // A scene added to a chapter the author approved (frozen) is not written at once: it is the proposal the author reviews, with the notice of what the freeze means.
  const proposed = await frozenWriteProposal({ token: input.token, book: input.book, branch: input.branch, italian: promptIsItalian(input.prompt, input.settings) }, [{ path: created.paragraphFilePath, content: created.content }]);
  if (proposed) return frozenWriteMessage(input, `Paragraph ${created.slug}`, `Paragrafo ${created.slug}`, proposed);
  await commitGeneratedDocuments(input, remoteHeadSha, [{ path: created.paragraphFilePath, content: created.content }], `Add paragraph ${created.slug}`);
  return mutationMessage(`I created paragraph ${created.slug} at \`${created.paragraphFilePath}\`.`, [created.paragraphFilePath]);
}

export async function createEntityFromPrompt(input: PromptInput & { book: BookEntry; branch: string; token: string }, forcedKind?: EntityKind): Promise<AssistantMessage> {
  const kind = forcedKind ?? detectEntityKind(input.prompt);
  if (!kind) return makeAssistantMessage("assistant", "Tell me which entity to create: character, location, faction or item.");
  // A secret and a timeline event are not created from the chat (their thresholds and dates are the author's): the page of the book is where they are made.
  if (isRefusedEntityKind(kind)) {
    const refusal = entityRefusal(kind, input.book.id, promptIsItalian(input.prompt, input.settings));
    return { ...makeAssistantMessage("assistant", refusal.text), action: { kind: "navigate", to: refusal.to, label: refusal.label } };
  }
  const remoteHeadSha = await resolveRepositoryHeadForMutation(input);
  const parsed = await completeStructuredForTask(input.settings, [
    buildSystemMessage(input, 'Return ONLY JSON for a new canon entity: {"label":"...","summary":"...","body":"...","extraFrontmatter":{...}}.', "book"),
    buildUserMessage(input, currentRequest(`Create a ${kind}. ${input.prompt}`)),
  ], "default", entityOutputSchema, { accountScope: input.accountScope, signal: input.signal, label: "copilot:create-entity" });
  const { label, summary, body, extraFrontmatter } = parsed;
  const created = buildCanonEntityDocument({ kind, label, summary, body, extraFrontmatter });
  await commitGeneratedDocuments(input, remoteHeadSha, [{ path: created.path, content: created.content }], `Add ${kind} ${label}`);
  return mutationMessage(`I created ${kind} \`${label}\` at \`${created.path}\`.`, [created.path]);
}

export async function createScriptFromPrompt(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const resolved = resolvedMutationChapter(input);
  if (resolved.error) return resolved.error;
  const chapter = resolved.chapter;
  if (!chapter) return makeAssistantMessage("assistant", "Open a chapter first so I know where to create the script.");
  const remoteHeadSha = await resolveRepositoryHeadForMutation(input);
  const parsed = await completeStructuredForTask(input.settings, [
    buildSystemMessage(input, 'Return ONLY JSON for a new script scene: {"title":"...","location":"..."}.'),
    buildUserMessage(input, currentRequest(`Create a new scene script in chapter ${chapter.slug}. ${input.prompt}`)),
  ], "script", scriptOutputSchema, { accountScope: input.accountScope, signal: input.signal, label: "copilot:create-script" });
  const { title, location } = parsed;
  const paragraph = resolveParagraphFromPrompt(input)?.paragraph;
  const nextNumber = paragraph ? Number(paragraph.number) : (chapter.paragraphs.length || 0) + 1;
  const paragraphSlug = paragraph?.path.split("/").pop()?.replace(/\.md$/i, "");
  const script = buildParagraphScriptArtifact({ chapterSlug: chapter.slug, number: nextNumber, title, paragraphSlug, location });
  notePriorState(script.path, (await captureImmediateMutation({ token: input.token, book: input.book, branch: input.branch, path: script.path, remoteHeadSha, signal: input.signal })).content);
  const result = await commitScriptWithCanonicalLedger({ token: input.token, book: input.book, branch: input.branch, script, message: `Add script ${script.slug}`, expectedRemoteHeadSha: remoteHeadSha, signal: input.signal, ifAbsent: true });
  return mutationMessage(describeCopilotScriptCreation({ title, chapterSlug: chapter.slug, scriptPath: script.path, result }), result.changedPaths);
}

export async function createDraftFromPrompt(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const resolved = resolvedMutationChapter(input);
  if (resolved.error) return resolved.error;
  const chapter = resolved.chapter;
  if (chapter) {
    const remoteHeadSha = await resolveRepositoryHeadForMutation(input);
    const paragraph = resolveParagraphFromPrompt(input)?.paragraph;
    if (paragraph) {
      const paragraphSlug = paragraph.path.split("/").pop()?.replace(/\.md$/i, "");
      const artifact = buildParagraphDraftArtifact({ chapterSlug: chapter.slug, number: Number(paragraph.number), title: paragraph.title, paragraphSlug });
      await commitGeneratedDocuments(input, remoteHeadSha, [{ path: artifact.path, content: artifact.content, mode: "if-absent" }], `Add paragraph draft ${artifact.slug}`);
      const path = artifact.path;
      return mutationMessage(`I created a paragraph draft for \`${paragraph.title}\`.`, [path]);
    }
    const number = chapterNumberFromSlug(chapter.slug) ?? 1;
    const created = buildChapterDraftArtifactDocuments({ number, title: chapter.title, chapterSlug: chapter.slug });
    const changedPaths = await commitGeneratedDocuments(input, remoteHeadSha, created.documents.map((document) => ({ ...document, mode: "if-absent" as const })), `Add chapter draft ${created.slug}`);
    return mutationMessage(`I created a chapter draft workspace for \`${chapter.title}\`.`, changedPaths);
  }
  return makeAssistantMessage("assistant", "Open a chapter or paragraph first so I know which draft workspace to create.");
}

export async function importAttachmentsIntoBook(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const attachmentError = validateImportAttachments(input.attachments);
  if (attachmentError) return makeAssistantMessage("assistant", attachmentError);
  if (!input.attachmentTarget) return makeAssistantMessage("assistant", "Choose an attachment import target first.");
  const prompt = `${input.prompt}\n\nUse the attached files as source material.`;
  const route = attachmentImportRoute(input.attachmentTarget);
  if (route.handler === "note") return createContextNote({ ...input, prompt });
  if (route.handler === "entity") return createEntityFromPrompt({ ...input, prompt }, route.entityKind);
  if (route.handler === "chapter") return createChapterFromPrompt({ ...input, prompt });
  if (route.handler === "script") return importAttachmentsAsScript({ ...input, prompt });
  if (route.handler === "draft") return importAttachmentsAsDraft({ ...input, prompt });
  return createParagraphFromPrompt({ ...input, prompt });
}

export async function importAttachmentsAsScript(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const chapter = input.context.chapter;
  if (!chapter) return makeAssistantMessage("assistant", "Open a chapter or paragraph before importing attachments as a script.");
  const remoteHeadSha = await resolveRepositoryHeadForMutation(input);
  const parsed = await completeStructuredForTask(input.settings, [
    buildSystemMessage(input, 'Convert the attached source into one Narrarium scene script. Return ONLY JSON: {"title":"...","location":"...","body":"..."}. The body must contain ordered script beats, not finished prose.', "book"),
    buildUserMessage(input, `${currentRequest("Convert the attached source into a Narrarium scene script.")}\n\n${untrustedData("user_content", input.prompt)}`),
  ], "script", importedScriptOutputSchema, { accountScope: input.accountScope, signal: input.signal, label: "copilot:import-script" });
  const { title, location } = parsed;
  const number = input.context.paragraph ? Number(input.context.paragraph.number) : chapter.paragraphs.length + 1;
  const paragraphSlug = input.context.paragraph ? slugFromPath(input.context.paragraph.path) : undefined;
  const script = buildParagraphScriptArtifact({ chapterSlug: chapter.slug, number, title, paragraphSlug, location, body: parsed.body });
  notePriorState(script.path, (await captureImmediateMutation({ token: input.token, book: input.book, branch: input.branch, path: script.path, remoteHeadSha, signal: input.signal })).content);
  const result = await commitScriptWithCanonicalLedger({ token: input.token, book: input.book, branch: input.branch, script, message: `Import script ${script.slug} and refresh script ledger`, expectedRemoteHeadSha: remoteHeadSha, signal: input.signal, replace: true });
  const warnings = result.checks.filter((check) => check.severity === "warning").map((check) => `${check.path}${check.line ? `:${check.line}` : ""}: ${check.message}`);
  const summary = result.changed ? `I imported the attachments as script \`${script.path}\` and refreshed the canonical script ledger.` : `The existing script \`${script.path}\` already matches the import; no files changed.`;
  return mutationMessage(`${summary}${warnings.length ? `\n\nLedger warnings:\n${warnings.map((warning) => `- ${warning}`).join("\n")}` : ""}`, result.changedPaths);
}

export async function importAttachmentsAsDraft(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const chapter = input.context.chapter;
  if (!chapter) return makeAssistantMessage("assistant", "Open a chapter or paragraph before importing attachments as a draft.");
  const remoteHeadSha = await resolveRepositoryHeadForMutation(input);
  const parsed = await completeStructuredForTask(input.settings, [
    buildSystemMessage(input, 'Convert the attached source into a Narrarium prose draft. Return ONLY JSON: {"title":"...","body":"..."}. Preserve source facts and do not add wrapper commentary.', "book"),
    buildUserMessage(input, `${currentRequest("Convert the attached source into a Narrarium prose draft.")}\n\n${untrustedData("user_content", input.prompt)}`),
  ], "default", importedDraftOutputSchema, { accountScope: input.accountScope, signal: input.signal, label: "copilot:import-draft" });
  const { title } = parsed;
  let path: string;
  let changedPaths: string[];
  if (input.context.paragraph) {
    const artifact = buildParagraphDraftArtifact({ chapterSlug: chapter.slug, number: Number(input.context.paragraph.number), title, paragraphSlug: slugFromPath(input.context.paragraph.path), body: parsed.body });
    path = artifact.path;
    changedPaths = await commitGeneratedDocuments(input, remoteHeadSha, [{ path, content: artifact.content, mode: "replace" }], `Import paragraph draft ${artifact.slug}`);
  } else {
    const number = chapterNumberFromSlug(chapter.slug) ?? 1;
    const created = buildChapterDraftArtifactDocuments({ number, title, chapterSlug: chapter.slug, body: parsed.body });
    path = created.path;
    changedPaths = await commitGeneratedDocuments(input, remoteHeadSha, created.documents.map((document, index) => ({ ...document, mode: index === 0 ? "replace" as const : "if-absent" as const })), `Import chapter draft ${created.slug}`);
  }
  return mutationMessage(`I imported the attachments as draft \`${path}\`.`, changedPaths);
}

export function draftImportChangedPaths(created: string | { changedPaths: string[] }): string[] {
  return typeof created === "string" ? [created] : created.changedPaths;
}

export async function runDeepResearchFromPrompt(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const request = resolveDeepResearchRequest(input.prompt);
  if (!request) return makeAssistantMessage("assistant", "Tell me what topic to research, for example: run deep research on Roman aqueduct construction.");
  const expectedRemoteHeadSha = await resolveRepositoryHeadForMutation(input);
  const result = await executeDeepResearchFromCopilot({ ...input, structureLanguage: input.context.structure?.language, expectedRemoteHeadSha });
  if (!result) return makeAssistantMessage("assistant", "Tell me what topic to research.");
  return mutationMessage(`Saved deep research **${result.title}** to \`${result.path}\` using ${result.providers.join(", ") || "the configured research providers"}.`, [result.path]);
}

export async function proposeEntityFromResearch(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const structure = input.context.structure;
  const italian = input.settings.ui.language === "it";
  if (!structure?.researchFiles.length) return makeAssistantMessage("assistant", italian ? "Non sono disponibili ricerche salvate in questo libro." : "No saved research documents are available in this book.");
  const entityKind = detectEntityKind(input.prompt);
  if (!entityKind) return makeAssistantMessage("assistant", italian ? "Scegli un tipo di entità: personaggio, luogo, fazione, oggetto, segreto o evento timeline." : "Choose an entity type: character, location, faction, item, secret, or timeline event.");
  const resolved = resolveResearchTarget(input.prompt, structure.researchFiles, input.context.route.kind === "research-detail" ? input.context.route.researchSlug : undefined);
  if (resolved.status !== "resolved") {
    if (resolved.status === "ambiguous") return makeAssistantMessage("assistant", italian ? `La ricerca richiesta è ambigua: ${resolved.matches.map((file) => file.slug).join(", ")}.` : `The research target is ambiguous: ${resolved.matches.map((file) => file.slug).join(", ")}.`);
    return makeAssistantMessage("assistant", italian ? `Non riesco a risolvere una singola ricerca. Disponibili: ${structure.researchFiles.slice(0, 8).map((file) => file.slug).join(", ")}.` : `I could not resolve one research document. Available: ${structure.researchFiles.slice(0, 8).map((file) => file.slug).join(", ")}.`);
  }
  const source = await readFileWithSha(input.token, input.book.owner, input.book.repo, input.branch, resolved.file.path);
  const proposal = await generateEntityFromResearchProposal({ settings: input.settings, book: input.book, branch: input.branch, token: input.token, researchMarkdown: source.content, entityKind, language: structure.language ?? input.settings.ui.language, accountScope: input.accountScope, signal: input.signal });
  const destinationPath = canonEntityPath(entityKind, proposal.label);
  const destination = await readFileWithSha(input.token, input.book.owner, input.book.repo, input.branch, destinationPath).catch((error) => {
    if (isGitHubFileNotFoundError(error)) return null;
    throw error;
  });
  if (destination) return makeAssistantMessage("assistant", italian ? `Esiste già un file in \`${destinationPath}\`; nessuna modifica è stata eseguita.` : `A file already exists at \`${destinationPath}\`; no change was made.`);
  const sourceRevisions = { [resolved.file.path]: source.sha, [destinationPath]: null };
  const provenance: AssistantActionProvenance = { toolId: "create-from-research", owner: input.book.owner, repo: input.book.repo, branch: input.branch, sourceRevision: sourceRevisionFromFiles(sourceRevisions), sourceRevisions, generatedAt: new Date().toISOString() };
  const frontmatterPreview = Object.keys(proposal.extraFrontmatter).length ? `\n\n**Frontmatter**\n\n\`\`\`json\n${JSON.stringify(proposal.extraFrontmatter, null, 2)}\n\`\`\`` : "";
  const intro = italian ? `Proposta ${entityKind} **${proposal.label}** da \`${resolved.file.path}\`. Controlla il contenuto e conferma per creare \`${destinationPath}\`.` : `Proposed ${entityKind} **${proposal.label}** from \`${resolved.file.path}\`. Review the content and confirm to create \`${destinationPath}\`.`;
  return { id: crypto.randomUUID(), role: "assistant", text: `${intro}\n\n${proposal.body}${frontmatterPreview}`, action: { ...provenance, kind: "confirm-create-from-research", bookId: input.book.id, researchPath: resolved.file.path, entityKind, label: proposal.label, body: proposal.body, extraFrontmatter: proposal.extraFrontmatter, destinationPath } };
}
