import type { AssistantAction, AssistantFileUpdate, ContextCompaction, ContextLastRequest, PageChangesReview, AssistantAttachment, AssistantLosslessArchiveManifest, AssistantLosslessSegment, AssistantLosslessSegmentRef, AssistantMessage, AssistantNoteSaveOperation, AssistantQuarantinedAction, AssistantSession, AssistantSessionArchive, AssistantSessionProvenance } from "./store.ts";
import { emptyAssistantArchiveRollup, emptyAssistantSessionArchive, normalizeAssistantSession } from "./store.ts";
import { hasAssistantActionProvenance, isDeletableProposalPath } from "./actionValidation.ts";
import { isEnvironmentActionShape } from "./environment/ids.ts";
import { isCreateSagaShape, isPilotEditShape, isProjectActionShape, isRouteChangeShape } from "./settingsActions.ts";

export const ASSISTANT_SESSION_SCHEMA_VERSION = 1 as const;
export const MAX_ASSISTANT_SESSION_BYTES = 8 * 1024 * 1024;
export const MAX_ASSISTANT_LOSSLESS_SEGMENTS = 256;
export const MAX_ASSISTANT_LOSSLESS_SEGMENT_BYTES = 2 * 1024 * 1024;
export const MAX_ASSISTANT_LOSSLESS_ARCHIVE_BYTES = 24 * 1024 * 1024;
export const MAX_ASSISTANT_QUARANTINED_ACTIONS = 256;
export const MAX_ASSISTANT_QUARANTINED_ACTION_BYTES = 4 * 1024;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SLUG = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}._:-]{0,127}$/u;
const BRANCH = /^(?![./])(?!.*(?:\.\.|\/\/|[~^:?*[\\\x00-\x20\x7f]))(?!.*(?:\.|\/|\.lock)$).{1,255}$/;

export class AssistantSessionValidationError extends Error {
  readonly code = "INVALID_ASSISTANT_SESSION";
  constructor(message: string) { super(message); this.name = "AssistantSessionValidationError"; }
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AssistantSessionValidationError(`${label} must be an object.`);
  return value as Record<string, unknown>;
}

function text(value: unknown, label: string, max = 1024 * 1024): string {
  if (typeof value !== "string" || new TextEncoder().encode(value).length > max) throw new AssistantSessionValidationError(`${label} is invalid.`);
  return value;
}

function identifier(value: unknown, label: string): string {
  const result = text(value, label, 128);
  if (!ID.test(result)) throw new AssistantSessionValidationError(`${label} is invalid.`);
  return result;
}

/** The name of a chapter folder or a scene file: an identifier whose letters may be in any script. */
function slugIdentifier(value: unknown, label: string): string {
  const result = text(value, label, 512);
  if (!SLUG.test(result)) throw new AssistantSessionValidationError(`${label} is invalid.`);
  return result;
}

function timestamp(value: unknown, label: string): string {
  const result = text(value, label, 64);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(result) || !Number.isFinite(Date.parse(result))) throw new AssistantSessionValidationError(`${label} is invalid.`);
  return result;
}

export function isSafeAssistantRepositoryPath(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 1024 && !value.startsWith("/") && !value.includes("\\")
    && !/[\x00-\x1f\x7f]/.test(value) && value.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

function repositoryPath(value: unknown, label: string): string {
  if (!isSafeAssistantRepositoryPath(value)) throw new AssistantSessionValidationError(`${label} is unsafe.`);
  return value;
}

function branch(value: unknown, label: string): string {
  const result = text(value, label, 255);
  if (!BRANCH.test(result)) throw new AssistantSessionValidationError(`${label} is unsafe.`);
  return result;
}

function provenance(value: unknown, label: string): AssistantSessionProvenance {
  const raw = object(value, label);
  return { bookId: identifier(raw.bookId, `${label}.bookId`), owner: identifier(raw.owner, `${label}.owner`), repo: identifier(raw.repo, `${label}.repo`), branch: branch(raw.branch, `${label}.branch`), ...(raw.noteTargetPath === undefined ? {} : { noteTargetPath: repositoryPath(raw.noteTargetPath, `${label}.noteTargetPath`) }) };
}

function update(value: unknown, label: string) {
  const raw = object(value, label);
  if (raw.status !== undefined && raw.status !== "pending" && raw.status !== "applied" && raw.status !== "failed") throw new AssistantSessionValidationError(`${label}.status is invalid.`);
  const path = repositoryPath(raw.path, `${label}.path`);
  // Only an entry of the outline, or the file of a reader or of a wildcard of the author, is deleted by a proposal (`content: null`), and only then is there no
  // hash of what was written.
  // The Undo of a write of the chat that deleted a file (`recreatesFile`) holds the update that puts it back: no content now, no hash, and the text it had.
  const deletion = raw.content === null && (isDeletableProposalPath(path) || (raw.appliedHash === null && typeof raw.previousContent === "string"));
  return { path, content: deletion ? null : text(raw.content, `${label}.content`), ...(raw.reason === undefined ? {} : { reason: text(raw.reason, `${label}.reason`, 10_000) }), ...(raw.previousContent === undefined ? {} : { previousContent: raw.previousContent === null ? null : text(raw.previousContent, `${label}.previousContent`) }), ...(raw.status === undefined ? {} : { status: raw.status }), ...(raw.appliedHash === undefined ? {} : { appliedHash: deletion && raw.appliedHash === null ? null : text(raw.appliedHash, `${label}.appliedHash`, 256) }), ...(raw.error === undefined ? {} : { error: text(raw.error, `${label}.error`, 10_000) }) };
}

const PAGE_CHANGES = new Set(["created", "edited", "turned-on", "turned-off", "removed", "unchanged"]);

/** The review of a proposal for a page, as the chat keeps it: at most 200 rows of short texts, switches and field names. */
function pageReview(value: unknown, label: string): PageChangesReview {
  const raw = object(value, label);
  if (!Array.isArray(raw.rows) || raw.rows.length > 200) throw new AssistantSessionValidationError(`${label}.rows is invalid.`);
  return {
    page: identifier(raw.page, `${label}.page`),
    rows: raw.rows.map((item, index) => {
      const where = `${label}.rows[${index}]`;
      const row = object(item, where);
      const out: Record<string, unknown> = {};
      for (const key of ["id", "name", "change", "kind", "from", "to"]) if (row[key] !== undefined) out[key] = text(row[key], `${where}.${key}`, 2_000);
      for (const key of ["builtin", "kept", "before", "after"]) if (typeof row[key] === "boolean" || (row[key] === null && (key === "before" || key === "after"))) out[key] = row[key];
      if (Array.isArray(row.fields) && row.fields.length <= 40) out.fields = row.fields.map((field, position) => text(field, `${where}.fields[${position}]`, 80));
      if (typeof out.id !== "string" || typeof out.name !== "string" || !PAGE_CHANGES.has(out.change as string)) throw new AssistantSessionValidationError(`${where} is invalid.`);
      return out as unknown as PageChangesReview["rows"][number];
    }),
    ...(raw.optional === undefined ? {} : { optional: optionalUpdates(raw.optional, `${label}.optional`) }),
  };
}

/** What a review keeps aside for the author to add (the edits of the author's own entries): their rows, files and the versions they were made on. */
function optionalUpdates(value: unknown, label: string): NonNullable<PageChangesReview["optional"]> {
  const raw = object(value, label);
  if (!Array.isArray(raw.rows) || raw.rows.length > 200 || !Array.isArray(raw.updates) || raw.updates.length > 100) throw new AssistantSessionValidationError(`${label} is invalid.`);
  const updates = raw.updates.map((item, index) => update(item, `${label}.updates[${index}]`)) as AssistantFileUpdate[];
  const revisions = Object.fromEntries(Object.entries(object(raw.sourceRevisions, `${label}.sourceRevisions`)).map(([path, revision]) => [repositoryPath(path, `${label}.sourceRevisions path`), revision === null ? null : text(revision, `${label}.sourceRevisions revision`, 256)]));
  if (updates.some((entry) => !(entry.path in revisions))) throw new AssistantSessionValidationError(`${label}.sourceRevisions is invalid.`);
  return { rows: raw.rows.map((row, index) => text(row, `${label}.rows[${index}]`, 2_000)), updates, sourceRevisions: revisions };
}

function action(value: unknown, label: string): AssistantAction {
  const raw = object(value, label);
  const kind = text(raw.kind, `${label}.kind`, 64);
  const common: Record<string, unknown> = {};
  if (raw.toolId !== undefined) common.toolId = identifier(raw.toolId, `${label}.toolId`);
  if (raw.owner !== undefined) common.owner = identifier(raw.owner, `${label}.owner`);
  if (raw.repo !== undefined) common.repo = identifier(raw.repo, `${label}.repo`);
  if (raw.branch !== undefined) common.branch = branch(raw.branch, `${label}.branch`);
  if (raw.sourceRevision !== undefined) common.sourceRevision = text(raw.sourceRevision, `${label}.sourceRevision`, 256);
  if (raw.generatedAt !== undefined) common.generatedAt = timestamp(raw.generatedAt, `${label}.generatedAt`);
  if (raw.sourceRevisions !== undefined) common.sourceRevisions = Object.fromEntries(Object.entries(object(raw.sourceRevisions, `${label}.sourceRevisions`)).map(([path, revision]) => [repositoryPath(path, `${label}.sourceRevisions path`), revision === null ? null : text(revision, `${label}.sourceRevisions revision`, 256)]));
  const bookId = () => identifier(raw.bookId, `${label}.bookId`);
  switch (kind) {
    case "apply-paragraph-rewrite": return { ...common, kind, bookId: bookId(), chapterSlug: slugIdentifier(raw.chapterSlug, `${label}.chapterSlug`), paragraphPath: repositoryPath(raw.paragraphPath, `${label}.paragraphPath`), proposedBody: text(raw.proposedBody, `${label}.proposedBody`) } as AssistantAction;
    case "apply-file-updates":
    case "undo-file-updates": {
      if (!Array.isArray(raw.updates) || raw.updates.length > 100) throw new AssistantSessionValidationError(`${label}.updates is invalid.`);
      return { ...common, kind, bookId: bookId(), updates: raw.updates.map((item, index) => update(item, `${label}.updates[${index}]`)), ...(raw.review === undefined ? {} : { review: pageReview(raw.review, `${label}.review`) }) } as AssistantAction;
    }
    case "switch-book-branch": return { ...common, kind, bookId: bookId(), branchName: branch(raw.branchName, `${label}.branchName`), ...(typeof raw.createIfMissing === "boolean" ? { createIfMissing: raw.createIfMissing } : {}), ...(raw.baseBranch === undefined ? {} : { baseBranch: branch(raw.baseBranch, `${label}.baseBranch`) }) } as AssistantAction;
    case "confirm-create-pull-request": {
      if (!Array.isArray(raw.changedFiles) || raw.changedFiles.length > 1000 || !Array.isArray(raw.existingPullRequests) || raw.existingPullRequests.length > 100) throw new AssistantSessionValidationError(`${label} pull request summary is invalid.`);
      const changedFiles = raw.changedFiles.map((item, index) => { const file = object(item, `${label}.changedFiles[${index}]`); if (!Number.isSafeInteger(file.additions) || !Number.isSafeInteger(file.deletions)) throw new AssistantSessionValidationError(`${label}.changedFiles[${index}] is invalid.`); return { filename: repositoryPath(file.filename, `${label}.changedFiles[${index}].filename`), status: text(file.status, `${label}.changedFiles[${index}].status`, 32), additions: file.additions as number, deletions: file.deletions as number }; });
      const existingPullRequests = raw.existingPullRequests.map((item, index) => { const pull = object(item, `${label}.existingPullRequests[${index}]`); if (!Number.isSafeInteger(pull.number) || (pull.number as number) < 1) throw new AssistantSessionValidationError(`${label}.existingPullRequests[${index}] is invalid.`); return { number: pull.number as number, title: text(pull.title, `${label}.existingPullRequests[${index}].title`, 500), htmlUrl: text(pull.htmlUrl, `${label}.existingPullRequests[${index}].htmlUrl`, 2048), state: text(pull.state, `${label}.existingPullRequests[${index}].state`, 32) }; });
      return { ...common, kind, bookId: bookId(), base: branch(raw.base, `${label}.base`), head: branch(raw.head, `${label}.head`), title: text(raw.title, `${label}.title`, 500), body: text(raw.body, `${label}.body`), baseRevision: text(raw.baseRevision, `${label}.baseRevision`, 256), headRevision: text(raw.headRevision, `${label}.headRevision`, 256), changedFiles, existingPullRequests } as AssistantAction;
    }
    case "raise-routing-limit": {
      const number = (value: unknown, where: string) => {
        if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new AssistantSessionValidationError(`${label}.${where} is invalid.`);
        return value;
      };
      if (raw.key !== "maxTokenAttempts" && raw.key !== "maxEstimatedCost") throw new AssistantSessionValidationError(`${label}.key is invalid.`);
      return { kind, key: raw.key, from: number(raw.from, "from"), to: number(raw.to, "to"), estimated: number(raw.estimated, "estimated"), ...(raw.raised === true ? { raised: true } : {}) } as AssistantAction;
    }
    case "navigate": {
      const to = text(raw.to, `${label}.to`, 2048);
      if (!to.startsWith("/app/") || to.includes("\\") || /[\x00-\x1f]/.test(to)) throw new AssistantSessionValidationError(`${label}.to is unsafe.`);
      return { ...common, kind, to, ...(raw.label === undefined ? {} : { label: text(raw.label, `${label}.label`, 500) }) } as AssistantAction;
    }
    case "read-aloud": {
      if (!Array.isArray(raw.paths) || raw.paths.length > 100) throw new AssistantSessionValidationError(`${label}.paths is invalid.`);
      return { ...common, kind, bookId: bookId(), title: text(raw.title, `${label}.title`, 500), paths: raw.paths.map((item, index) => repositoryPath(item, `${label}.paths[${index}]`)), ...(typeof raw.includeFrontmatter === "boolean" ? { includeFrontmatter: raw.includeFrontmatter } : {}) } as AssistantAction;
    }
    case "confirm-delete": {
      if (raw.target !== "note" && raw.target !== "paragraph" && raw.target !== "entity" && raw.target !== "reader-evaluation") throw new AssistantSessionValidationError(`${label}.target is invalid.`);
      return { ...common, kind, bookId: bookId(), target: raw.target, path: repositoryPath(raw.path, `${label}.path`), title: text(raw.title, `${label}.title`, 500), ...(raw.chapterSlug === undefined ? {} : { chapterSlug: slugIdentifier(raw.chapterSlug, `${label}.chapterSlug`) }) } as AssistantAction;
    }
    case "confirm-create-from-research": {
      const entityKind = text(raw.entityKind, `${label}.entityKind`, 32);
      if (entityKind !== "character" && entityKind !== "item" && entityKind !== "location" && entityKind !== "faction" && entityKind !== "secret" && entityKind !== "timeline-event") throw new AssistantSessionValidationError(`${label}.entityKind is invalid.`);
      return { ...common, kind, bookId: bookId(), researchPath: repositoryPath(raw.researchPath, `${label}.researchPath`), entityKind, label: text(raw.label, `${label}.label`, 500), body: text(raw.body, `${label}.body`), extraFrontmatter: object(raw.extraFrontmatter, `${label}.extraFrontmatter`), destinationPath: repositoryPath(raw.destinationPath, `${label}.destinationPath`) } as AssistantAction;
    }
    case "confirm-cancel-feedback-rewrite": {
      if (raw.scope !== "chapter" && raw.scope !== "paragraph") throw new AssistantSessionValidationError(`${label}.scope is invalid.`);
      if (!Number.isSafeInteger(raw.workflowRequestId) || (raw.workflowRequestId as number) < 0) throw new AssistantSessionValidationError(`${label}.workflowRequestId is invalid.`);
      return { ...common, kind, bookId: bookId(), operationId: identifier(raw.operationId, `${label}.operationId`), scope: raw.scope, chapterSlug: slugIdentifier(raw.chapterSlug, `${label}.chapterSlug`), ...(raw.paragraphSlug === undefined ? {} : { paragraphSlug: slugIdentifier(raw.paragraphSlug, `${label}.paragraphSlug`) }), workflowRequestId: raw.workflowRequestId as number, ownerSessionId: identifier(raw.ownerSessionId, `${label}.ownerSessionId`), ownerRequestId: identifier(raw.ownerRequestId, `${label}.ownerRequestId`) } as AssistantAction;
    }
    case "confirm-environment-action": {
      // A change of the environments keeps its arguments and its card as the tool wrote them: checked again (the tool's own schema) before it runs.
      const kept = { kind, bookId: bookId(), tool: raw.tool, args: raw.args, preview: raw.preview, ...(raw.outcome === undefined ? {} : { outcome: raw.outcome }) };
      if (!isEnvironmentActionShape(kept)) throw new AssistantSessionValidationError(`${label} is not a change of the environments.`);
      return { ...common, ...kept } as AssistantAction;
    }
    case "confirm-route-change": {
      // The route of one task, as the tool wrote it: an integration and a model, never anything else (a key in it is refused).
      const kept = { kind, bookId: bookId(), task: raw.task, level: raw.level, target: raw.target, before: raw.before, preview: raw.preview, ...(raw.outcome === undefined ? {} : { outcome: raw.outcome }) };
      if (!isRouteChangeShape(kept)) throw new AssistantSessionValidationError(`${label} is not a change of a route.`);
      return { ...common, ...kept } as AssistantAction;
    }
    case "confirm-pilot-edit": {
      // A pilot edit has no field for the author's consent: one that carries it is refused.
      const kept = { kind, bookId: bookId(), edit: raw.edit, preview: raw.preview, ...(raw.outcome === undefined ? {} : { outcome: raw.outcome }) };
      if (!isPilotEditShape(kept)) throw new AssistantSessionValidationError(`${label} is not a change of the pilot.`);
      return { ...common, ...kept } as AssistantAction;
    }
    case "confirm-create-saga": {
      // A saga proposal keeps what the «New saga» form asks and the card the author read: nothing else (no repository, no token) is part of it.
      const kept = { kind, title: raw.title, language: raw.language, description: raw.description, preview: raw.preview, ...(raw.outcome === undefined ? {} : { outcome: raw.outcome }) };
      if (!isCreateSagaShape(kept)) throw new AssistantSessionValidationError(`${label} is not a new saga.`);
      return { ...common, ...kept } as AssistantAction;
    }
    case "confirm-project-action": {
      // An operation on a project keeps the operation and the card the author read: nothing else (no repository, no token, no path) is part of it.
      const kept = { kind, op: raw.op, language: raw.language, preview: raw.preview, ...(raw.outcome === undefined ? {} : { outcome: raw.outcome }) };
      if (!isProjectActionShape(kept)) throw new AssistantSessionValidationError(`${label} is not an operation on a project.`);
      return { ...common, ...kept } as AssistantAction;
    }
    default: throw new AssistantSessionValidationError(`${label}.kind is unknown.`);
  }
}

function message(value: unknown, index: number, quarantine: AssistantQuarantinedAction[]): AssistantMessage {
  const label = `messages[${index}]`;
  const raw = object(value, label);
  const messageId = identifier(raw.id, `${label}.id`);
  if (raw.role !== "user" && raw.role !== "assistant" && raw.role !== "system") throw new AssistantSessionValidationError(`${label}.role is invalid.`);
  let safeAction: AssistantAction | undefined;
  if (raw.action !== undefined) {
    try {
      safeAction = action(raw.action, `${label}.action`);
      if (!hasAssistantActionProvenance(safeAction)) throw new AssistantSessionValidationError(`${label}.action is missing required provenance.`);
    }
    catch (error) {
      safeAction = undefined;
      appendQuarantinedAction(quarantine, { messageId, reason: error instanceof Error ? error.message : "Invalid action", action: raw.action });
    }
  }
  let mutation: AssistantMessage["mutation"];
  if (raw.mutation !== undefined) {
    const source = object(raw.mutation, `${label}.mutation`);
    if (!Array.isArray(source.changedPaths) || source.changedPaths.length > 100 || source.refresh !== "book-structure-and-context") throw new AssistantSessionValidationError(`${label}.mutation is invalid.`);
    mutation = { changedPaths: source.changedPaths.map((item, pathIndex) => repositoryPath(item, `${label}.mutation.changedPaths[${pathIndex}]`)), refresh: source.refresh };
  }
  return { id: messageId, role: raw.role, text: text(raw.text, `${label}.text`), ...(safeAction ? { action: safeAction } : {}), ...(raw.branch === undefined ? {} : { branch: branch(raw.branch, `${label}.branch`) }), ...(mutation ? { mutation } : {}), ...voiceFields(raw) };
}

/** The optional fields of a voice turn: an old chat has none, and one that is not what it should be is left out rather than refused. */
function voiceFields(raw: Record<string, unknown>): Pick<AssistantMessage, "spoken" | "via" | "interrupted" | "interruptedBy" | "audioStopped" | "awaiting" | "narrated"> {
  return {
    ...(typeof raw.spoken === "string" && raw.spoken.length <= 2_000 ? { spoken: raw.spoken } : {}),
    ...(raw.via === "voice" ? { via: "voice" as const } : {}),
    ...(raw.interrupted === true ? { interrupted: true } : {}),
    ...(raw.interruptedBy === "author" ? { interruptedBy: "author" as const } : {}),
    ...(raw.audioStopped === true ? { audioStopped: true } : {}),
    ...(raw.awaiting === "choice" ? { awaiting: "choice" as const } : {}),
    ...(raw.narrated === true ? { narrated: true } : {}),
  };
}

function attachment(value: unknown, label: string): AssistantAttachment {
  const raw = object(value, label);
  if (raw.kind !== "text" && raw.kind !== "image") throw new AssistantSessionValidationError(`${label}.kind is invalid.`);
  if (!Number.isSafeInteger(raw.sizeBytes) || (raw.sizeBytes as number) < 0 || (raw.sizeBytes as number) > MAX_ASSISTANT_SESSION_BYTES) throw new AssistantSessionValidationError(`${label}.sizeBytes is invalid.`);
  for (const key of ["extractedBytes", "extractedPages", "estimatedTokens"] as const) {
    if (raw[key] !== undefined && (!Number.isSafeInteger(raw[key]) || (raw[key] as number) < 0)) throw new AssistantSessionValidationError(`${label}.${key} is invalid.`);
  }
  if (raw.truncated !== undefined && typeof raw.truncated !== "boolean") throw new AssistantSessionValidationError(`${label}.truncated is invalid.`);
  if (raw.material !== undefined && typeof raw.material !== "boolean") throw new AssistantSessionValidationError(`${label}.material is invalid.`);
  return { id: identifier(raw.id, `${label}.id`), name: text(raw.name, `${label}.name`, 255), mimeType: text(raw.mimeType, `${label}.mimeType`, 255), kind: raw.kind, sizeBytes: raw.sizeBytes as number, ...(raw.textContent === undefined ? {} : { textContent: text(raw.textContent, `${label}.textContent`) }), ...(raw.imageDataUrl === undefined ? {} : { imageDataUrl: text(raw.imageDataUrl, `${label}.imageDataUrl`, MAX_ASSISTANT_SESSION_BYTES) }), ...(raw.extractedBytes === undefined ? {} : { extractedBytes: raw.extractedBytes as number }), ...(raw.extractedPages === undefined ? {} : { extractedPages: raw.extractedPages as number }), ...(raw.estimatedTokens === undefined ? {} : { estimatedTokens: raw.estimatedTokens as number }), ...(raw.truncated === undefined ? {} : { truncated: raw.truncated as boolean }), ...(raw.truncationReason === undefined ? {} : { truncationReason: text(raw.truncationReason, `${label}.truncationReason`, 10_000) }), ...(raw.material === true ? { material: true } : {}) };
}

function losslessSegment(value: unknown, index: number, quarantine: AssistantQuarantinedAction[]): AssistantLosslessSegment {
  const label = `losslessSegments[${index}]`;
  const raw = object(value, label);
  if (!Array.isArray(raw.messages) || raw.messages.length > 10_000 || !Array.isArray(raw.attachments) || raw.attachments.length > 20) throw new AssistantSessionValidationError(`${label} is invalid.`);
  return {
    format: raw.format === undefined ? "narrarium-assistant-chat-segment" : raw.format === "narrarium-assistant-chat-segment" ? raw.format : (() => { throw new AssistantSessionValidationError(`${label}.format is invalid.`); })(),
    version: raw.version === undefined ? 1 : raw.version === 1 ? raw.version : (() => { throw new AssistantSessionValidationError(`${label}.version is invalid.`); })(),
    id: identifier(raw.id, `${label}.id`),
    createdAt: timestamp(raw.createdAt, `${label}.createdAt`),
    ...(raw.previous === undefined ? {} : { previous: segmentRef(raw.previous, `${label}.previous`) }),
    messages: raw.messages.map((item, messageIndex) => message(item, messageIndex, quarantine)),
    attachments: raw.attachments.map((item, attachmentIndex) => attachment(item, `${label}.attachments[${attachmentIndex}]`)),
  };
}

export function parseAssistantLosslessSegment(value: unknown): AssistantLosslessSegment {
  const quarantine: AssistantQuarantinedAction[] = [];
  const segment = losslessSegment(value, 0, quarantine);
  if (quarantine.length) throw new AssistantSessionValidationError("Lossless segment contains an invalid action.");
  return segment;
}

export function serializeAssistantLosslessSegment(segment: AssistantLosslessSegment): string {
  return JSON.stringify(parseAssistantLosslessSegment(segment));
}

function segmentRef(value: unknown, label: string): AssistantLosslessSegmentRef {
  const raw = object(value, label);
  const sha256 = text(raw.sha256, `${label}.sha256`, 64);
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw new AssistantSessionValidationError(`${label}.sha256 is invalid.`);
  return { id: identifier(raw.id, `${label}.id`), sha256 };
}

function losslessManifest(value: unknown, legacyCount: number): AssistantLosslessArchiveManifest {
  if (value === undefined) return { version: 1, segmentCount: 0, messageCount: 0, attachmentCount: 0, actionCount: 0, complete: legacyCount === 0, missingRanges: legacyCount ? [{ from: 0, to: legacyCount - 1, reason: "Legacy compaction did not preserve original records." }] : [] };
  const raw = object(value, "losslessArchive");
  const actionCount = raw.actionCount ?? 0;
  if (raw.version !== 1 || !Number.isSafeInteger(raw.segmentCount) || (raw.segmentCount as number) < 0 || (raw.segmentCount as number) > MAX_ASSISTANT_LOSSLESS_SEGMENTS || !Number.isSafeInteger(raw.messageCount) || (raw.messageCount as number) < 0 || !Number.isSafeInteger(raw.attachmentCount) || (raw.attachmentCount as number) < 0 || !Number.isSafeInteger(actionCount) || (actionCount as number) < 0 || typeof raw.complete !== "boolean" || !Array.isArray(raw.missingRanges) || raw.missingRanges.length > 100) throw new AssistantSessionValidationError("losslessArchive is invalid.");
  const missingRanges = raw.missingRanges.map((item, index) => { const range = object(item, `losslessArchive.missingRanges[${index}]`); if (!Number.isSafeInteger(range.from) || !Number.isSafeInteger(range.to) || (range.from as number) < 0 || (range.to as number) < (range.from as number)) throw new AssistantSessionValidationError("losslessArchive missing range is invalid."); return { from: range.from as number, to: range.to as number, reason: text(range.reason, `losslessArchive.missingRanges[${index}].reason`, 1000) }; });
  let origin: AssistantLosslessArchiveManifest["origin"];
  if (raw.origin !== undefined) { const entry = object(raw.origin, "losslessArchive.origin"); if (!(["local", "github", "google", "microsoft"] as unknown[]).includes(entry.provider) || typeof entry.account !== "string" || !entry.account.trim() || (entry.fileId !== undefined && typeof entry.fileId !== "string")) throw new AssistantSessionValidationError("losslessArchive.origin is invalid."); origin = { provider: entry.provider as "local" | "github" | "google" | "microsoft", account: entry.account, ...(typeof entry.fileId === "string" && entry.fileId ? { fileId: entry.fileId } : {}) }; }
  return { version: 1, ...(raw.head === undefined ? {} : { head: segmentRef(raw.head, "losslessArchive.head") }), segmentCount: raw.segmentCount as number, messageCount: raw.messageCount as number, attachmentCount: raw.attachmentCount as number, actionCount: actionCount as number, complete: raw.complete, missingRanges, ...(origin ? { origin } : {}) };
}

function archive(value: unknown): AssistantSessionArchive {
  if (value === undefined) return emptyAssistantSessionArchive();
  const raw = object(value, "archive");
  if (!Number.isSafeInteger(raw.messageCount) || (raw.messageCount as number) < 0 || !Array.isArray(raw.actions) || !Array.isArray(raw.attachments)) throw new AssistantSessionValidationError("archive is invalid.");
  const rollup = raw.rollup === undefined ? emptyAssistantArchiveRollup() : (() => {
    const entry = object(raw.rollup, "archive.rollup");
    if (entry.algorithm !== "SHA-256-chain-v1" || !Number.isSafeInteger(entry.actionCount) || (entry.actionCount as number) < 0 || !Number.isSafeInteger(entry.attachmentCount) || (entry.attachmentCount as number) < 0) throw new AssistantSessionValidationError("archive.rollup is invalid.");
    const actionDigest = text(entry.actionDigest, "archive.rollup.actionDigest", 64);
    const attachmentDigest = text(entry.attachmentDigest, "archive.rollup.attachmentDigest", 64);
    if (((entry.actionCount as number) > 0) !== /^[a-f0-9]{64}$/.test(actionDigest) || ((entry.attachmentCount as number) > 0) !== /^[a-f0-9]{64}$/.test(attachmentDigest)) throw new AssistantSessionValidationError("archive.rollup digest is invalid.");
    return { algorithm: "SHA-256-chain-v1" as const, actionCount: entry.actionCount as number, actionDigest, attachmentCount: entry.attachmentCount as number, attachmentDigest };
  })();
  return { summary: text(raw.summary, "archive.summary"), messageCount: raw.messageCount as number, actions: raw.actions.map((item, index) => {
    const entry = object(item, `archive.actions[${index}]`);
    if (!Array.isArray(entry.paths)) throw new AssistantSessionValidationError(`archive.actions[${index}].paths is invalid.`);
    return { messageId: identifier(entry.messageId, `archive.actions[${index}].messageId`), kind: text(entry.kind, `archive.actions[${index}].kind`, 64) as AssistantAction["kind"], ...(entry.bookId === undefined ? {} : { bookId: identifier(entry.bookId, `archive.actions[${index}].bookId`) }), ...(entry.toolId === undefined ? {} : { toolId: identifier(entry.toolId, `archive.actions[${index}].toolId`) }), ...(entry.owner === undefined ? {} : { owner: identifier(entry.owner, `archive.actions[${index}].owner`) }), ...(entry.repo === undefined ? {} : { repo: identifier(entry.repo, `archive.actions[${index}].repo`) }), ...(entry.branch === undefined ? {} : { branch: branch(entry.branch, `archive.actions[${index}].branch`) }), ...(entry.sourceRevision === undefined ? {} : { sourceRevision: text(entry.sourceRevision, `archive.actions[${index}].sourceRevision`, 256) }), ...(entry.sourceRevisions === undefined ? {} : { sourceRevisions: Object.fromEntries(Object.entries(object(entry.sourceRevisions, `archive.actions[${index}].sourceRevisions`)).map(([path, revision]) => [repositoryPath(path, `archive.actions[${index}].sourceRevisions path`), revision === null ? null : text(revision, `archive.actions[${index}].sourceRevisions revision`, 256)])) }), ...(entry.generatedAt === undefined ? {} : { generatedAt: timestamp(entry.generatedAt, `archive.actions[${index}].generatedAt`) }), paths: entry.paths.map((path, pathIndex) => repositoryPath(path, `archive.actions[${index}].paths[${pathIndex}]`)) };
  }), attachments: raw.attachments.map((item, index) => {
    const entry = object(item, `archive.attachments[${index}]`);
    if (entry.kind !== "text" && entry.kind !== "image" || !Number.isSafeInteger(entry.sizeBytes) || (entry.sizeBytes as number) < 0) throw new AssistantSessionValidationError(`archive.attachments[${index}] is invalid.`);
    return { id: identifier(entry.id, `archive.attachments[${index}].id`), name: text(entry.name, `archive.attachments[${index}].name`, 255), mimeType: text(entry.mimeType, `archive.attachments[${index}].mimeType`, 255), kind: entry.kind, sizeBytes: entry.sizeBytes as number };
  }), rollup };
}

function operation(value: unknown): AssistantNoteSaveOperation {
  const raw = object(value, "noteSaveOperation");
  const destination = provenance(raw.destination, "noteSaveOperation.destination");
  if (!destination.noteTargetPath || (raw.mode !== "full" && raw.mode !== "reply-summary") || (raw.status !== "pending" && raw.status !== "note-saved" && raw.status !== "complete" && raw.status !== "delete-failed") || typeof raw.deleteAfter !== "boolean") throw new AssistantSessionValidationError("noteSaveOperation is invalid.");
  return { id: identifier(raw.id, "noteSaveOperation.id"), mode: raw.mode, destination: destination as AssistantNoteSaveOperation["destination"], status: raw.status, deleteAfter: raw.deleteAfter, updatedAt: timestamp(raw.updatedAt, "noteSaveOperation.updatedAt") };
}

export function parseAssistantSession(value: unknown, byteLength?: number): AssistantSession {
  if (byteLength !== undefined && byteLength > MAX_ASSISTANT_SESSION_BYTES) throw new AssistantSessionValidationError("Chat session exceeds the size limit.");
  const raw = object(value, "session");
  if (raw.schemaVersion !== undefined && raw.schemaVersion !== ASSISTANT_SESSION_SCHEMA_VERSION) throw new AssistantSessionValidationError(`Unsupported chat schema version: ${String(raw.schemaVersion)}.`);
  if (raw.schemaVersion === ASSISTANT_SESSION_SCHEMA_VERSION && (!Array.isArray(raw.messages) || !Array.isArray(raw.attachments) || !Array.isArray(raw.quarantinedActions))) throw new AssistantSessionValidationError("Versioned session arrays are required.");
  const messages = raw.messages ?? [];
  const attachments = raw.attachments ?? [];
  if (!Array.isArray(messages) || messages.length > 10_000 || !Array.isArray(attachments) || attachments.length > 20) throw new AssistantSessionValidationError("Session arrays are invalid or too large.");
  const quarantinedActions: AssistantQuarantinedAction[] = Array.isArray(raw.quarantinedActions) && raw.quarantinedActions.length <= MAX_ASSISTANT_QUARANTINED_ACTIONS ? raw.quarantinedActions.map((item, index) => {
    const entry = object(item, `quarantinedActions[${index}]`);
    return { messageId: identifier(entry.messageId, `quarantinedActions[${index}].messageId`), reason: text(entry.reason, `quarantinedActions[${index}].reason`, 10_000), action: boundedQuarantinedAction(entry.action) };
  }) : raw.quarantinedActions === undefined ? [] : (() => { throw new AssistantSessionValidationError("quarantinedActions is invalid."); })();
  const parsedArchive = archive(raw.archive);
  const legacyCount = raw.compactedMessageCount === undefined ? parsedArchive.messageCount : raw.compactedMessageCount;
  const contentRevision = raw.contentRevision ?? 0;
  if (!Number.isSafeInteger(contentRevision) || (contentRevision as number) < 0) throw new AssistantSessionValidationError("contentRevision is invalid.");
  if (!Number.isSafeInteger(legacyCount) || (legacyCount as number) < 0) throw new AssistantSessionValidationError("compactedMessageCount is invalid.");
  const parsedMessages = messages.map((item, index) => message(item, index, quarantinedActions));
  const parsedAttachments = attachments.map((item, index) => attachment(item, `attachments[${index}]`));
  const segments = raw.losslessSegments === undefined ? [] : Array.isArray(raw.losslessSegments) && raw.losslessSegments.length <= MAX_ASSISTANT_LOSSLESS_SEGMENTS
    ? parseLosslessSegments(raw.losslessSegments, quarantinedActions)
    : (() => { throw new AssistantSessionValidationError("losslessSegments is invalid."); })();
  const allMessageIds = [...segments.flatMap((segment) => segment.messages), ...parsedMessages].map((item) => item.id);
  const allAttachmentIds = [...segments.flatMap((segment) => segment.attachments), ...parsedAttachments].map((item) => item.id);
  if (new Set(allMessageIds).size !== allMessageIds.length || new Set(allAttachmentIds).size !== allAttachmentIds.length || new Set(segments.map((segment) => segment.id)).size !== segments.length) throw new AssistantSessionValidationError("Session IDs must be unique.");
  const manifest = losslessManifest(raw.losslessArchive, legacyCount as number);
  const sensitiveSecretPaths = raw.sensitiveSecretPaths === undefined ? [] : Array.isArray(raw.sensitiveSecretPaths) && raw.sensitiveSecretPaths.length <= 32
    ? raw.sensitiveSecretPaths.map((item, index) => repositoryPath(item, `sensitiveSecretPaths[${index}]`)).filter((path) => path.startsWith("secrets/"))
    : (() => { throw new AssistantSessionValidationError("sensitiveSecretPaths is invalid."); })();
  return normalizeAssistantSession({ schemaVersion: 1, id: identifier(raw.id, "session.id"), title: text(raw.title, "session.title", 500), contextTitle: text(raw.contextTitle, "session.contextTitle", 500), updatedAt: timestamp(raw.updatedAt, "session.updatedAt"), contentRevision: contentRevision as number, ...sessionMode(raw), messages: parsedMessages, attachments: parsedAttachments, losslessSegments: segments, losslessArchive: manifest, ...(raw.archive === undefined ? {} : { archive: parsedArchive }), compactSummary: raw.compactSummary === undefined ? parsedArchive.summary : text(raw.compactSummary, "session.compactSummary"), compactedMessageCount: legacyCount as number, ...(raw.provenance === undefined ? {} : { provenance: provenance(raw.provenance, "provenance") }), ...(raw.noteSaveOperation === undefined ? {} : { noteSaveOperation: operation(raw.noteSaveOperation) }), quarantinedActions, sensitiveSecretPaths, ...contextFields(raw) });
}

/**
 * The context of a chat (#122): its compactions and the shape of its last request. What does not read as one is dropped, never the chat: the messages are what the chat is, and
 * the ring measures again from the next request.
 */
function contextFields(raw: Record<string, unknown>): Pick<AssistantSession, "contextCompactions" | "contextLast"> {
  const count = (value: unknown, max = 100_000_000) => (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max ? value : null);
  const compactions = Array.isArray(raw.contextCompactions) ? raw.contextCompactions.slice(-50).flatMap((item): ContextCompaction[] => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const entry = item as Record<string, unknown>;
    try {
      const messageCount = count(entry.messageCount, 10_000);
      const coveredCount = count(entry.coveredCount, 10_000);
      const beforeTokens = count(entry.beforeTokens);
      const afterTokens = count(entry.afterTokens);
      if (messageCount === null || coveredCount === null || beforeTokens === null || afterTokens === null) return [];
      if (entry.source !== "model" && entry.source !== "fallback") return [];
      if (entry.trigger !== "auto" && entry.trigger !== "manual") return [];
      return [{ id: identifier(entry.id, "contextCompactions.id"), throughMessageId: identifier(entry.throughMessageId, "contextCompactions.throughMessageId"), messageCount, coveredCount, summary: text(entry.summary, "contextCompactions.summary", 64_000), source: entry.source, trigger: entry.trigger, at: timestamp(entry.at, "contextCompactions.at"), beforeTokens, afterTokens, ...(entry.skipNext === true ? { skipNext: true } : {}) }];
    } catch {
      return [];
    }
  }) : [];
  let contextLast: ContextLastRequest | undefined;
  if (raw.contextLast && typeof raw.contextLast === "object" && !Array.isArray(raw.contextLast)) {
    const entry = raw.contextLast as Record<string, unknown>;
    try {
      const shapeSource = object(entry.shape, "contextLast.shape");
      const keys = ["system", "tools", "files", "pageState", "attachments", "summary", "conversation", "request", "results", "other"] as const;
      const shape = Object.fromEntries(keys.map((key) => [key, count(shapeSource[key]) ?? 0])) as ContextLastRequest["shape"];
      const usageOf = (value: unknown) => {
        if (!value || typeof value !== "object") return undefined;
        const usage = value as Record<string, unknown>;
        const inputTokens = count(usage.inputTokens);
        const cachedInputTokens = count(usage.cachedInputTokens);
        const outputTokens = count(usage.outputTokens);
        return inputTokens === null || cachedInputTokens === null || outputTokens === null ? undefined : { inputTokens, cachedInputTokens, outputTokens };
      };
      const usage = usageOf(entry.usage);
      const turn = usageOf(entry.turn);
      const key = (value: unknown, label: string) => (typeof value === "string" ? { [label]: text(value, `contextLast.${label}`, 20_000) } : {});
      contextLast = {
        integrationId: text(entry.integrationId, "contextLast.integrationId", 255),
        model: text(entry.model, "contextLast.model", 500),
        shape,
        ...(usage ? { usage } : {}),
        ...(turn ? { turn } : {}),
        ...key(entry.attachmentsKey, "attachmentsKey"),
        ...key(entry.summaryKey, "summaryKey"),
        ...(entry.pasted === true ? { pasted: true } : {}),
        at: timestamp(entry.at, "contextLast.at"),
      };
    } catch {
      contextLast = undefined;
    }
  }
  return { ...(compactions.length ? { contextCompactions: compactions } : {}), ...(contextLast ? { contextLast } : {}) };
}

/** A chat of Brainstorming keeps its mode and its book; a mode this version does not know is a chat of the Copilot. */
function sessionMode(raw: Record<string, unknown>): { mode?: "brainstorming"; bookId?: string } {
  if (raw.mode !== "brainstorming") return {};
  return { mode: "brainstorming", bookId: identifier(raw.bookId, "session.bookId") };
}

function parseLosslessSegments(values: unknown[], quarantine: AssistantQuarantinedAction[]): AssistantLosslessSegment[] {
  let aggregateBytes = 0;
  return values.map((item, index) => {
    let serialized: string;
    try { serialized = JSON.stringify(item); } catch { throw new AssistantSessionValidationError("losslessSegments contain unserializable data."); }
    const bytes = new TextEncoder().encode(serialized).length;
    if (bytes > MAX_ASSISTANT_LOSSLESS_SEGMENT_BYTES || aggregateBytes + bytes > MAX_ASSISTANT_LOSSLESS_ARCHIVE_BYTES) throw new AssistantSessionValidationError("losslessSegments exceed the archive size limit.");
    aggregateBytes += bytes;
    return losslessSegment(item, index, quarantine);
  });
}

function appendQuarantinedAction(quarantine: AssistantQuarantinedAction[], entry: AssistantQuarantinedAction): void {
  if (quarantine.length >= MAX_ASSISTANT_QUARANTINED_ACTIONS) return;
  quarantine.push({ ...entry, action: boundedQuarantinedAction(entry.action) });
}

function boundedQuarantinedAction(value: unknown): unknown {
  let serialized: string;
  try { serialized = JSON.stringify(value); } catch { return { omitted: true, reason: "unserializable action payload" }; }
  if (new TextEncoder().encode(serialized ?? "").length <= MAX_ASSISTANT_QUARANTINED_ACTION_BYTES) return value;
  const kind = value && typeof value === "object" && !Array.isArray(value) && typeof (value as Record<string, unknown>).kind === "string" ? (value as Record<string, unknown>).kind : "unknown";
  return { kind, omitted: true, reason: "action payload exceeded quarantine limit" };
}

export function parseAssistantSessionJson(json: string): AssistantSession {
  const bytes = new TextEncoder().encode(json).length;
  if (bytes > MAX_ASSISTANT_SESSION_BYTES) throw new AssistantSessionValidationError("Chat session exceeds the size limit.");
  try { return parseAssistantSession(JSON.parse(json), bytes); } catch (error) { if (error instanceof AssistantSessionValidationError) throw error; throw new AssistantSessionValidationError("Chat session is not valid JSON."); }
}

export function serializeAssistantSession(session: AssistantSession): string {
  const parsed = parseAssistantSession(session);
  const { fileId: _fileId, revision: _revision, losslessSegments: _hydratedSegments, ...persisted } = parsed;
  const result = JSON.stringify(persisted, null, 2);
  if (new TextEncoder().encode(result).length > MAX_ASSISTANT_SESSION_BYTES) throw new AssistantSessionValidationError("Chat session exceeds the size limit.");
  return result;
}
