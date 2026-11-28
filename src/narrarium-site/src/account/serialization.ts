import { migrateSettings } from "@/drive/cloudSettingsClient";
import { emptyCostsFile, type CostsFile } from "@/costs/model";
import { normalizeAssistantSession, type AssistantSession } from "@/assistant/store";
import { ACCOUNT_SYNC_SCHEMA_VERSION, type AccountSyncManifest, type LocalAccountSnapshot, type SyncableAccountData } from "@/account/types";
import { accountContentHash, validateAccountManifest } from "@/account/vectorClock";
import { projectSyncableSettings } from "@/account/dataProjection";
import { APP_VERSION } from "@/config/version";

export interface AccountSyncEnvelope {
  manifest: AccountSyncManifest;
  data: SyncableAccountData;
}

export interface AccountRepositoryFiles {
  files: Map<string, string>;
  manifest: AccountSyncManifest;
  data: SyncableAccountData;
}

/**
 * Account data that is not what its manifest describes: a write that did not complete, or files changed by hand. Never a difference between versions,
 * since the hash is checked on what is stored and not on what this version reads from it.
 */
export class AccountContentHashMismatchError extends Error {
  readonly code = "ACCOUNT_CONTENT_HASH_MISMATCH";
  /** Where the copy was found (the revision of the service, and the format of a Drive snapshot): a repair writes over that copy and no other. */
  revision?: string;
  format?: "current" | "repair";
  constructor(message: string, readonly manifest: AccountSyncManifest) {
    super(message);
    this.name = "AccountContentHashMismatchError";
  }
}

const CHAT_FILE = /^chats\/([^/]+)\.json$/;
const SEGMENT_FILE = /^chat-segments\/([^/]+)\/([^/]+)\.json$/;

function portableChat(session: AssistantSession): AssistantSession {
  const { fileId: _fileId, revision: _revision, ...portable } = normalizeAssistantSession(session);
  const losslessArchive = portable.losslessArchive ? { ...portable.losslessArchive, origin: undefined } : portable.losslessArchive;
  return { ...portable, losslessArchive };
}

export function normalizeSyncableAccountData(data: SyncableAccountData): SyncableAccountData {
  return {
    schemaVersion: ACCOUNT_SYNC_SCHEMA_VERSION,
    settings: projectSyncableSettings(data.settings),
    costs: data.costs,
    clipboard: data.clipboard,
    chats: data.chats.map(portableChat).sort((left, right) => left.id.localeCompare(right.id)),
  };
}

/** What a sync writes: the portable data, and the manifest with the hash of that data and the version of Narrarium that wrote it. */
export async function accountSyncEnvelope(snapshot: LocalAccountSnapshot): Promise<AccountSyncEnvelope> {
  const data = normalizeSyncableAccountData(snapshot.data);
  const manifest = { ...snapshot.manifest, writerVersion: APP_VERSION, contentHash: await accountContentHash(data) };
  return { manifest, data };
}

export function parseAccountSyncEnvelope(value: unknown): AccountSyncEnvelope {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Account sync envelope is malformed.");
  const raw = value as { manifest?: unknown; data?: unknown };
  const manifest = validateAccountManifest(raw.manifest);
  if (!raw.data || typeof raw.data !== "object" || Array.isArray(raw.data)) throw new Error("Account sync data is malformed.");
  const source = raw.data as Partial<SyncableAccountData>;
  if (source.schemaVersion !== ACCOUNT_SYNC_SCHEMA_VERSION || !Array.isArray(source.clipboard) || !Array.isArray(source.chats)) throw new Error("Account sync data schema is incompatible.");
  const costs = parseCosts(source.costs);
  const data: SyncableAccountData = {
    schemaVersion: ACCOUNT_SYNC_SCHEMA_VERSION,
    settings: migrateSettings(source.settings),
    costs,
    clipboard: source.clipboard,
    chats: source.chats.map((session) => normalizeAssistantSession(session)),
  };
  return { manifest, data };
}

function parseCosts(value: unknown): CostsFile {
  if (!value || typeof value !== "object" || Array.isArray(value)) return emptyCostsFile();
  const costs = value as Partial<CostsFile>;
  if (costs.version !== 1 || costs.currency !== "EUR" || typeof costs.updatedAt !== "string" || !costs.books || typeof costs.books !== "object" || Array.isArray(costs.books)) throw new Error("Account costs data is malformed.");
  return costs as CostsFile;
}

function safeId(id: string): string {
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(id)) throw new Error(`Unsafe account file identity: ${id}`);
  return id;
}

export async function serializeAccountRepository(snapshot: LocalAccountSnapshot): Promise<AccountRepositoryFiles> {
  const envelope = await accountSyncEnvelope(snapshot);
  const { books, ...settings } = envelope.data.settings;
  const files = new Map<string, string>();
  files.set("manifest.json", `${JSON.stringify(envelope.manifest, null, 2)}\n`);
  files.set("settings.json", `${JSON.stringify(settings, null, 2)}\n`);
  files.set("books.json", `${JSON.stringify(books, null, 2)}\n`);
  files.set("costs.json", `${JSON.stringify(envelope.data.costs, null, 2)}\n`);
  files.set("clipboard.json", `${JSON.stringify(envelope.data.clipboard, null, 2)}\n`);
  for (const session of envelope.data.chats) {
    const { losslessSegments = [], ...chat } = session;
    files.set(`chats/${safeId(session.id)}.json`, `${JSON.stringify(chat, null, 2)}\n`);
    for (const segment of losslessSegments) files.set(`chat-segments/${safeId(session.id)}/${safeId(segment.id)}.json`, `${JSON.stringify(segment, null, 2)}\n`);
  }
  return { files, ...envelope };
}

export function parseAccountRepositoryFiles(files: ReadonlyMap<string, string>): AccountSyncEnvelope {
  const { manifest, content } = storedAccountRepositoryContent(files);
  return parseAccountSyncEnvelope({ manifest, data: content });
}

/**
 * The account data as the files of narrarium.settings hold it, put back together the way `serializeAccountRepository` split it: the settings with their
 * books, the costs, the clipboard and the chats with their segments, in the order the writer hashed them (chats by identity as it sorted them, the
 * segments of a chat by identity as the local store keeps them). Nothing is migrated or completed: it is the content the manifest's hash is of.
 */
export function storedAccountRepositoryContent(files: ReadonlyMap<string, string>): { manifest: AccountSyncManifest; content: Record<string, unknown> } {
  const manifest = validateAccountManifest(parseJson(files, "manifest.json"));
  const settings = parseJson(files, "settings.json");
  const books = parseJson(files, "books.json");
  const costs = parseJson(files, "costs.json");
  const clipboard = parseJson(files, "clipboard.json");
  const segments = new Map<string, Array<{ id: string; segment: unknown }>>();
  for (const [path, text] of files) {
    const match = SEGMENT_FILE.exec(path);
    if (match) segments.set(match[1], [...(segments.get(match[1]) ?? []), { id: match[2], segment: parseJsonText(path, text) }]);
  }
  const chats: Array<Record<string, unknown>> = [];
  for (const [path, text] of files) {
    const match = CHAT_FILE.exec(path);
    if (!match) continue;
    const ordered = (segments.get(match[1]) ?? []).sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
    chats.push({ ...recordOf(parseJsonText(path, text)), losslessSegments: ordered.map((entry) => entry.segment) });
  }
  chats.sort((left, right) => String(left.id).localeCompare(String(right.id)));
  return { manifest, content: { schemaVersion: ACCOUNT_SYNC_SCHEMA_VERSION, settings: { ...recordOf(settings), books }, costs, clipboard, chats } };
}

/**
 * Reads narrarium.settings: what is stored is checked against the hash its writer put in the manifest, then read with this version (its migrations and
 * defaults). Checking this version's reading instead would refuse the data of any other version, older or newer.
 */
export async function readAccountRepositoryFiles(files: ReadonlyMap<string, string>, mismatch: string): Promise<AccountSyncEnvelope> {
  const { manifest, content } = storedAccountRepositoryContent(files);
  const envelope = parseAccountSyncEnvelope({ manifest, data: content });
  await verifyStoredAccountContent(content, manifest, mismatch);
  return envelope;
}

/** The same for a snapshot kept whole in one file (Google Drive, OneDrive): its `data`, as stored, is what the hash of its manifest is of. */
export async function readAccountSyncEnvelope(value: unknown, mismatch: string): Promise<AccountSyncEnvelope> {
  const envelope = parseAccountSyncEnvelope(value);
  await verifyStoredAccountContent((value as { data: unknown }).data, envelope.manifest, mismatch);
  return envelope;
}

/** A manifest without a hash (the earliest ones) is not checked. */
async function verifyStoredAccountContent(content: unknown, manifest: AccountSyncManifest, mismatch: string): Promise<void> {
  if (manifest.contentHash && await accountContentHash(content) !== manifest.contentHash) throw new AccountContentHashMismatchError(mismatch, manifest);
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function parseJson(files: ReadonlyMap<string, string>, path: string): unknown {
  const content = files.get(path);
  if (content === undefined) throw new Error(`Account repository is missing ${path}.`);
  return parseJsonText(path, content);
}

function parseJsonText(path: string, content: string): unknown {
  try { return JSON.parse(content); }
  catch { throw new Error(`Account repository file ${path} is malformed.`); }
}
