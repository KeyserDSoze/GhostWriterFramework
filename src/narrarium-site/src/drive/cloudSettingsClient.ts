import { normalizeAiLoopPolicy, normalizeAiTimeouts } from "narrarium-engine";
import { sanitizePalette } from "@/theme/palette";
import { CHAT_CAPABILITIES, CONTEXT_THRESHOLD_MAX, CONTEXT_THRESHOLD_MIN, DEFAULT_CONTEXT_COMPACTION, DEFAULT_SETTINGS, type AIIntegration, type AppSettings, type ChatCapability, type ChatModel, type ContextCompactionSettings, type CustomAction, type RoutingTarget } from "@/types/settings";
import type { AuthProvider } from "@/store/authStore";
import { BROWSER_ROUTING_ID, sanitizeTaskRouting } from "@/assistant/router";
import { normalizeThinking } from "@/router/thinking";
import { ensureGoogleAppFolder, listVerifiedGoogleAppFolders, selectCanonicalGoogleAppFolder } from "@/drive/googleAppFolder";
import { assertCloudReadAllowed, beginCloudWrite, fencedCloudMutation } from "@/drive/cloudWriteBarrier";
import { ensureMicrosoftAppMarker, graphPath, ONE_DRIVE_APP_FOLDER, verifyMicrosoftAppFolder } from "@/drive/microsoftAppFolder";
import { fetchMicrosoftGraph } from "@/drive/microsoftGraph";
import { normalizeRates, normalizeRelabels } from "@/costs/rates";

export class TokenExpiredError extends Error {
  constructor() {
    super("Cloud access token expired");
    this.name = "TokenExpiredError";
  }
}

const GOOGLE_DRIVE_API = "https://www.googleapis.com/drive/v3";
const GOOGLE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const GRAPH_DRIVE_API = "https://graph.microsoft.com/v1.0/me/drive";
const SETTINGS_FILE_NAME = "settings.json";
const MIME_JSON = "application/json";
export interface CloudSettingsHandle { settings: AppSettings; fileId: string; revision: string; diagnostics: string[] }

export async function loadCloudSettings(
  provider: AuthProvider,
  accessToken: string,
  knownFileId?: string | null,
): Promise<CloudSettingsHandle> {
  if (knownFileId) {
    await assertCloudReadAllowed(provider, accessToken);
    const direct = await (provider === "microsoft" ? loadMicrosoftSettingsById(accessToken, knownFileId) : loadGoogleSettingsById(accessToken, knownFileId));
    if (direct) return direct;
  }
  const release = await beginCloudWrite(provider, accessToken);
  try {
    return await (provider === "microsoft" ? loadMicrosoftSettings(accessToken) : loadGoogleSettings(accessToken));
  } finally { await release(); }
}

export async function loadCloudSettingsForMigration(provider: AuthProvider, accessToken: string): Promise<CloudSettingsHandle> {
  const release = await beginCloudWrite(provider, accessToken);
  try {
    return await (provider === "microsoft" ? loadMicrosoftSettings(accessToken, true) : loadGoogleSettings(accessToken, true));
  } finally { await release(); }
}

export async function saveCloudSettings(
  provider: AuthProvider,
  accessToken: string,
  settings: AppSettings,
  expected?: { fileId: string | null; revision: string | null },
): Promise<{ fileId: string; revision: string }> {
  const endWrite = await beginCloudWrite(provider, accessToken);
  try {
    return await (provider === "microsoft"
      ? saveMicrosoftSettings(accessToken, settings, expected)
      : saveGoogleSettings(accessToken, settings, expected));
  } finally {
    await endWrite();
  }
}

function assertOk(response: Response, context: string): void {
  if (response.status === 401) throw new TokenExpiredError();
  if (!response.ok) throw new Error(`${context}: ${response.status}`);
}

function authHeaders(accessToken: string) {
  return { Authorization: `Bearer ${accessToken}` };
}

async function googleFindSettingsFile(accessToken: string, folderId: string): Promise<{ id: string } | null> {
  const query = new URLSearchParams({
    q: `name='${SETTINGS_FILE_NAME}' and '${folderId}' in parents and trashed=false`,
    spaces: "drive",
    fields: "files(id,name,parents,trashed,ownedByMe,mimeType,createdTime)",
  });
  const response = await fetch(`${GOOGLE_DRIVE_API}/files?${query}`, {
    headers: authHeaders(accessToken),
  });
  assertOk(response, "Google Drive settings lookup");
  const data = (await response.json()) as { files?: Array<GoogleFileMetadata & { createdTime?: string }> };
  const file = [...(data.files ?? [])]
    .filter((entry) => entry.name === SETTINGS_FILE_NAME && entry.parents?.length === 1 && entry.parents[0] === folderId && entry.trashed === false && entry.ownedByMe === true && entry.mimeType === MIME_JSON)
    .sort((a, b) => (a.createdTime ?? "").localeCompare(b.createdTime ?? "") || a.id.localeCompare(b.id))[0];
  return file ? { id: file.id } : null;
}

interface GoogleFileMetadata { id: string; name?: string; parents?: string[]; trashed?: boolean; ownedByMe?: boolean; mimeType?: string; version: string; modifiedTime?: string; md5Checksum?: string }

function googleRevisionToken(metadata: GoogleFileMetadata): string {
  if (typeof metadata.id !== "string" || !metadata.id || typeof metadata.version !== "string" || !metadata.version.trim()) {
    throw new Error("Google Drive did not provide a valid settings version.");
  }
  return `gdrive:${btoa(JSON.stringify([metadata.id, metadata.version])).replace(/=+$/, "")}`;
}

async function googleFileRevision(accessToken: string, fileId: string, folderId: string): Promise<{ metadata: GoogleFileMetadata; revision: string }> {
  const fields = "id,name,parents,trashed,ownedByMe,mimeType,version,modifiedTime,md5Checksum";
  const response = await fetch(`${GOOGLE_DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=${fields}`, { headers: authHeaders(accessToken) });
  assertOk(response, "Google Drive settings revision");
  const metadata = await response.json() as GoogleFileMetadata;
  if (metadata.id !== fileId) throw new Error("Google Drive returned metadata for a different settings file.");
  if (metadata.name !== SETTINGS_FILE_NAME || metadata.parents?.length !== 1 || metadata.parents[0] !== folderId || metadata.trashed !== false || metadata.ownedByMe !== true || metadata.mimeType !== MIME_JSON) throw new Error("Google Drive settings identity is invalid.");
  return { metadata, revision: googleRevisionToken(metadata) };
}

async function loadGoogleSettingsById(accessToken: string, fileId: string, strict = false): Promise<CloudSettingsHandle | null> {
  const folder = selectCanonicalGoogleAppFolder(await listVerifiedGoogleAppFolders(accessToken));
  if (!folder) return null;
  const fields = "id,name,parents,trashed,ownedByMe,mimeType,version,modifiedTime,md5Checksum";
  const beforeResponse = await fetch(`${GOOGLE_DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=${fields}`, { headers: authHeaders(accessToken) });
  if (beforeResponse.status === 404) return null;
  assertOk(beforeResponse, "Google Drive settings revision");
  const beforeMetadata = await beforeResponse.json() as GoogleFileMetadata;
  if (beforeMetadata.id !== fileId) throw new Error("Google Drive returned metadata for a different settings file.");
  if (beforeMetadata.name !== SETTINGS_FILE_NAME || beforeMetadata.trashed !== false || beforeMetadata.ownedByMe !== true || beforeMetadata.mimeType !== MIME_JSON || beforeMetadata.parents?.length !== 1 || beforeMetadata.parents[0] !== folder.id) return null;
  const beforeRevision = googleRevisionToken(beforeMetadata);
  const response = await fetch(`${GOOGLE_DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, { headers: authHeaders(accessToken) });
  assertOk(response, "Google Drive settings download");
  const raw = await response.json();
  const afterResponse = await fetch(`${GOOGLE_DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=${fields}`, { headers: authHeaders(accessToken) });
  assertOk(afterResponse, "Google Drive settings revision");
  const afterMetadata = await afterResponse.json() as GoogleFileMetadata;
  if (afterMetadata.id !== fileId || afterMetadata.name !== SETTINGS_FILE_NAME || afterMetadata.trashed !== false || afterMetadata.ownedByMe !== true || afterMetadata.mimeType !== MIME_JSON || afterMetadata.parents?.length !== 1 || afterMetadata.parents[0] !== folder.id) throw new Error("Google Drive settings identity changed while they were downloading. Reload and retry.");
  const afterRevision = googleRevisionToken(afterMetadata);
  if (afterRevision !== beforeRevision) throw new Error("Google Drive settings changed while they were downloading. Reload and retry.");
  const afterFolder = selectCanonicalGoogleAppFolder(await listVerifiedGoogleAppFolders(accessToken));
  if (!afterFolder || afterFolder.id !== folder.id) throw new Error("Google Drive app folder identity changed while settings were downloading. Reload and retry.");
  await assertCloudReadAllowed("google", accessToken);
  if (strict && !isValidSettingsSource(raw)) throw new Error("Source settings are malformed.");
  return { ...migrateSettingsWithDiagnostics(raw), fileId, revision: afterRevision };
}

async function loadGoogleSettings(accessToken: string, strict = false): Promise<CloudSettingsHandle> {
  const folderId = await ensureGoogleAppFolder(accessToken);
  const file = await googleFindSettingsFile(accessToken, folderId);
  if (!file) {
    if (strict) throw new Error("Source settings file is missing.");
    const created = await saveGoogleSettings(accessToken, DEFAULT_SETTINGS, { fileId: null, revision: null });
    return { settings: DEFAULT_SETTINGS, ...created, diagnostics: [] };
  }

  return (await loadGoogleSettingsById(accessToken, file.id, strict))!;
}

async function saveGoogleSettings(accessToken: string, settings: AppSettings, expected?: { fileId: string | null; revision: string | null }): Promise<{ fileId: string; revision: string }> {
  const folderId = await ensureGoogleAppFolder(accessToken);
  const file = await googleFindSettingsFile(accessToken, folderId);
  const json = JSON.stringify(settings, null, 2);

  if (file) {
    if (!expected?.fileId || expected.fileId !== file.id || !expected.revision) throw new Error("Cloud settings changed or were not loaded. Reload before saving.");
    const before = await googleFileRevision(accessToken, file.id, folderId);
    if (before.revision !== expected.revision) throw new Error("Cloud settings changed since they were loaded. Reload before saving.");
    let response: Response;
    try {
      response = await fencedCloudMutation("google", accessToken, `${GOOGLE_UPLOAD_API}/files/${file.id}?uploadType=media&fields=id`, {
        method: "PATCH",
        headers: { ...authHeaders(accessToken), "Content-Type": MIME_JSON },
        body: json,
      });
    } catch (error) {
      const reconciled = await reconcileAmbiguousGoogleUpdate(accessToken, file.id, folderId, before.revision, settings);
      if (reconciled) return { fileId: file.id, revision: reconciled };
      throw error;
    }
    if (!response.ok && response.status !== 401) {
      const reconciled = await reconcileAmbiguousGoogleUpdate(accessToken, file.id, folderId, before.revision, settings);
      if (reconciled) return { fileId: file.id, revision: reconciled };
    }
    assertOk(response, "Google Drive settings update");
    const after = await googleFileRevision(accessToken, file.id, folderId);
    if (after.revision === before.revision) throw new Error("Google Drive settings update did not advance the file version.");
    return { fileId: file.id, revision: after.revision };
  }
  if (expected?.fileId) throw new Error("Cloud settings were deleted. Reload before saving.");

  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify({ name: SETTINGS_FILE_NAME, parents: [folderId] })], { type: MIME_JSON }));
  form.append("file", new Blob([json], { type: MIME_JSON }));
  const response = await fencedCloudMutation("google", accessToken, `${GOOGLE_UPLOAD_API}/files?uploadType=multipart&fields=id`, {
    method: "POST",
    headers: authHeaders(accessToken),
    body: form,
  });
  assertOk(response, "Google Drive settings create");
  const data = (await response.json()) as { id: string };
  const canonical = await googleFindSettingsFile(accessToken, folderId);
  if (!canonical) throw new Error("Google Drive settings create could not be reconciled.");
  if (canonical.id !== data.id) {
    const canonicalContent = await fetch(`${GOOGLE_DRIVE_API}/files/${canonical.id}?alt=media`, { headers: authHeaders(accessToken) });
    assertOk(canonicalContent, "Google Drive canonical settings download");
    const same = JSON.stringify(await canonicalContent.json()) === JSON.stringify(settings);
    await fencedCloudMutation("google", accessToken, `${GOOGLE_DRIVE_API}/files/${data.id}`, { method: "DELETE", headers: authHeaders(accessToken) });
    if (!same) throw new Error("A concurrent Google settings creation contains different data. Reload before saving.");
  }
  const { revision } = await googleFileRevision(accessToken, canonical.id, folderId);
  return { fileId: canonical.id, revision };
}

async function reconcileAmbiguousGoogleUpdate(accessToken: string, fileId: string, folderId: string, previousRevision: string, settings: AppSettings): Promise<string | null> {
  const beforeDownload = await googleFileRevision(accessToken, fileId, folderId);
  if (beforeDownload.revision === previousRevision) return null;
  const content = await fetch(`${GOOGLE_DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, { headers: authHeaders(accessToken) });
  assertOk(content, "Google Drive ambiguous settings update reconciliation");
  const matches = JSON.stringify(await content.json()) === JSON.stringify(settings);
  const afterDownload = await googleFileRevision(accessToken, fileId, folderId);
  return matches && afterDownload.revision === beforeDownload.revision ? afterDownload.revision : null;
}

async function ensureMicrosoftFolderPath(accessToken: string, folderPath: string): Promise<void> {
  const parts = folderPath.split("/").filter(Boolean);
  let currentPath = "";
  for (const part of parts) {
    const nextPath = currentPath ? `${currentPath}/${part}` : part;
    const exists = await fetchMicrosoftGraph(`${GRAPH_DRIVE_API}/root:/${graphPath(nextPath)}`, {
      headers: authHeaders(accessToken),
    });
    if (exists.status === 401) throw new TokenExpiredError();
    if (exists.ok) {
      currentPath = nextPath;
      continue;
    }
    if (exists.status !== 404) throw new Error(`OneDrive folder lookup: ${exists.status}`);

    const createUrl = currentPath
      ? `${GRAPH_DRIVE_API}/root:/${graphPath(currentPath)}:/children`
      : `${GRAPH_DRIVE_API}/root/children`;
    const created = await fencedCloudMutation("microsoft", accessToken, createUrl, {
      method: "POST",
      headers: { ...authHeaders(accessToken), "Content-Type": MIME_JSON },
      body: JSON.stringify({ name: part, folder: {}, "@microsoft.graph.conflictBehavior": "fail" }),
    });
    if (created.status !== 409) assertOk(created, "OneDrive folder create");
    currentPath = nextPath;
  }
  if (folderPath === ONE_DRIVE_APP_FOLDER) await ensureMicrosoftAppMarker(accessToken);
}

async function loadMicrosoftSettings(accessToken: string, strict = false): Promise<CloudSettingsHandle> {
  await ensureMicrosoftFolderPath(accessToken, ONE_DRIVE_APP_FOLDER);
  const meta = await fetchMicrosoftGraph(`${GRAPH_DRIVE_API}/root:/${graphPath(ONE_DRIVE_APP_FOLDER)}/${encodeURIComponent(SETTINGS_FILE_NAME)}`, {
    headers: authHeaders(accessToken),
  });

  if (meta.status === 404) {
    if (strict) throw new Error("Source settings file is missing.");
    const created = await saveMicrosoftSettings(accessToken, DEFAULT_SETTINGS, { fileId: null, revision: null });
    return { settings: DEFAULT_SETTINGS, ...created, diagnostics: [] };
  }
  assertOk(meta, "OneDrive settings lookup");
  const metaData = (await meta.json()) as MicrosoftDriveItem;
  const revision = microsoftRevision(metaData, meta);
  if (!metaData.id || !revision) throw new Error("OneDrive did not provide a settings revision.");
  const file = await fetchMicrosoftGraph(`${GRAPH_DRIVE_API}/items/${metaData.id}/content`, {
    headers: authHeaders(accessToken),
  });
  assertOk(file, "OneDrive settings download");
  const raw = await file.json();
  if (strict && !isValidSettingsSource(raw)) throw new Error("Source settings are malformed.");
  const migrated = migrateSettingsWithDiagnostics(raw);
  return { ...migrated, fileId: metaData.id, revision };
}

async function loadMicrosoftSettingsById(accessToken: string, fileId: string, strict = false): Promise<CloudSettingsHandle | null> {
  const folder = await verifyMicrosoftAppFolder(accessToken);
  const child = folder?.children.find((entry) => entry.id === fileId);
  if (!folder || child?.name !== SETTINGS_FILE_NAME || !child.file || child.folder) return null;
  const meta = await fetchMicrosoftGraph(`${GRAPH_DRIVE_API}/items/${encodeURIComponent(fileId)}?$select=id,name,eTag,file,parentReference`, { headers: authHeaders(accessToken) });
  if (meta.status === 404) return null;
  assertOk(meta, "OneDrive settings lookup");
  const metaData = await meta.json() as MicrosoftDriveItem & { name?: string; file?: object; parentReference?: { id?: string } };
  const revision = microsoftRevision(metaData, meta);
  if (metaData.id !== fileId || metaData.name !== SETTINGS_FILE_NAME || !metaData.file || metaData.parentReference?.id !== folder.id || !revision) return null;
  const file = await fetchMicrosoftGraph(`${GRAPH_DRIVE_API}/items/${encodeURIComponent(fileId)}/content`, { headers: authHeaders(accessToken) });
  assertOk(file, "OneDrive settings download");
  const raw = await file.json();
  const after = await microsoftMetadataRevision(accessToken, fileId, "");
  if (after.fileId !== fileId || after.revision !== revision) throw new Error("OneDrive settings changed while they were downloading. Reload and retry.");
  const afterFolder = await verifyMicrosoftAppFolder(accessToken);
  const afterChild = afterFolder?.children.find((entry) => entry.id === fileId);
  if (!afterFolder || afterFolder.id !== folder.id || afterChild?.name !== SETTINGS_FILE_NAME || !afterChild.file || afterChild.folder) throw new Error("OneDrive settings identity changed while they were downloading. Reload and retry.");
  await assertCloudReadAllowed("microsoft", accessToken);
  if (strict && !isValidSettingsSource(raw)) throw new Error("Source settings are malformed.");
  return { ...migrateSettingsWithDiagnostics(raw), fileId, revision: after.revision };
}

interface MicrosoftDriveItem { id?: string; eTag?: string; "@odata.etag"?: string }

function microsoftRevision(item: MicrosoftDriveItem, response?: Response): string | null {
  for (const value of [item.eTag, item["@odata.etag"], response?.headers.get("etag")]) {
    if (typeof value === "string" && value.trim()) return value;
  }
  return null;
}

async function microsoftMetadataRevision(accessToken: string, itemId: string | undefined, itemUrl: string): Promise<{ fileId: string; revision: string }> {
  const url = itemId ? `${GRAPH_DRIVE_API}/items/${encodeURIComponent(itemId)}` : itemUrl;
  const response = await fetchMicrosoftGraph(url, { headers: authHeaders(accessToken) });
  assertOk(response, "OneDrive settings metadata");
  const item = await response.json() as MicrosoftDriveItem;
  const revision = microsoftRevision(item, response);
  if (!item.id || !revision) throw new Error("OneDrive did not provide a settings revision.");
  return { fileId: item.id, revision };
}

async function saveMicrosoftSettings(accessToken: string, settings: AppSettings, expected?: { fileId: string | null; revision: string | null }): Promise<{ fileId: string; revision: string }> {
  await ensureMicrosoftFolderPath(accessToken, ONE_DRIVE_APP_FOLDER);
  const itemUrl = `${GRAPH_DRIVE_API}/root:/${graphPath(ONE_DRIVE_APP_FOLDER)}/${encodeURIComponent(SETTINGS_FILE_NAME)}`;
  const current = await fetchMicrosoftGraph(itemUrl, { headers: authHeaders(accessToken) });
  if (!(current.ok || current.status === 404)) assertOk(current, "OneDrive settings revision");
  const item = current.ok ? await current.json() as MicrosoftDriveItem : null;
  if (item) {
    if (!expected?.fileId || expected.fileId !== item.id || !expected.revision) throw new Error("Cloud settings changed or were not loaded. Reload before saving.");
    const currentRevision = microsoftRevision(item, current);
    if (!currentRevision) throw new Error("OneDrive did not provide a settings revision.");
    if (currentRevision !== expected.revision) throw new Error("Cloud settings changed since they were loaded. Reload before saving.");
  } else if (expected?.fileId) throw new Error("Cloud settings were deleted. Reload before saving.");
  const response = await fencedCloudMutation("microsoft", accessToken, `${itemUrl}:/content`, {
    method: "PUT",
    headers: { ...authHeaders(accessToken), "Content-Type": MIME_JSON, ...(item ? { "If-Match": expected!.revision! } : { "If-None-Match": "*" }) },
    body: JSON.stringify(settings, null, 2),
  });
  assertOk(response, "OneDrive settings save");
  let data: MicrosoftDriveItem = {};
  try { data = await response.json() as MicrosoftDriveItem; } catch { /* Metadata lookup below handles an empty provider response. */ }
  const revision = microsoftRevision(data, response);
  if (data.id && revision) return { fileId: data.id, revision };
  return microsoftMetadataRevision(accessToken, data.id ?? item?.id, itemUrl);
}

export function migrateSettings(raw: unknown): AppSettings {
  return migrateSettingsWithDiagnostics(raw).settings;
}

export function migrateSettingsWithDiagnostics(raw: unknown): { settings: AppSettings; diagnostics: string[] } {
  const diagnostics: string[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    diagnostics.push("Cloud settings were malformed and reset to defaults.");
    return { settings: DEFAULT_SETTINGS, diagnostics };
  }
  const source = raw as Partial<AppSettings> & { version?: number };
  const azureOpenAI = {
    ...DEFAULT_SETTINGS.azureOpenAI,
    ...(typeof source.azureOpenAI === "object" && source.azureOpenAI ? source.azureOpenAI : {}),
  };

  const migratedAzureIntegration: AIIntegration | null =
    source.aiIntegrations?.length || (!azureOpenAI.endpoint && !azureOpenAI.apiKey)
      ? null
      : {
          id: "default-azure-openai",
          name: "Azure OpenAI",
          provider: "azure_openai",
          endpoint: azureOpenAI.endpoint,
          apiKey: azureOpenAI.apiKey,
          modelWriting: azureOpenAI.model,
          modelReview: azureOpenAI.model,
          apiVersion: azureOpenAI.apiVersion,
        };

  const aiIntegrations = [
    ...(Array.isArray(source.aiIntegrations) ? source.aiIntegrations : []),
    ...(migratedAzureIntegration ? [migratedAzureIntegration] : []),
  ].map(ensureChatModels).map(sanitizeIntegrationThinking);
  const sourceReader = typeof source.reader === "object" && source.reader ? source.reader : {};

  const customActions = source.customActionsSchemaVersion !== undefined && source.customActionsSchemaVersion !== 1
    ? (diagnostics.push("Custom actions use an unsupported schema version and were quarantined."), [])
    : normalizeCustomActions(source.customActions, diagnostics);
  const settings: AppSettings = {
    ...DEFAULT_SETTINGS,
    ...source,
    version: 2,
    defaultGitHubToken: typeof source.defaultGitHubToken === "string" ? source.defaultGitHubToken : "",
    extraGitHubTokens: Array.isArray(source.extraGitHubTokens) ? source.extraGitHubTokens : [],
    azureOpenAI,
    aiIntegrations,
    defaultWritingIntegrationId: aiIntegrations.some((entry) => entry.id === source.defaultWritingIntegrationId) ? source.defaultWritingIntegrationId : aiIntegrations[0]?.id,
    defaultReviewIntegrationId: aiIntegrations.some((entry) => entry.id === source.defaultReviewIntegrationId) ? source.defaultReviewIntegrationId : aiIntegrations[0]?.id,
    ui: normalizeUi(source.ui),
    speech: {
      ...DEFAULT_SETTINGS.speech,
      ...(typeof source.speech === "object" && source.speech ? source.speech : {}),
    },
    repository: {
      ...DEFAULT_SETTINGS.repository,
      ...(typeof source.repository === "object" && source.repository ? source.repository : {}),
    },
    reader: {
      ...DEFAULT_SETTINGS.reader,
      ...sourceReader,
      bookmarks: Array.isArray((sourceReader as Partial<AppSettings["reader"]>).bookmarks) ? (sourceReader as Partial<AppSettings["reader"]>).bookmarks! : [],
    },
    copilotTools: normalizeCopilotTools(source.copilotTools, diagnostics),
    contextCompaction: normalizeContextCompaction(source.contextCompaction),
    customActionsSchemaVersion: 1,
    customActions,
    books: Array.isArray(source.books) ? source.books : [],
    taskRouting: normalizeTaskRouting(source.taskRouting, aiIntegrations),
    fallbackDisclosure: {
      ...DEFAULT_SETTINGS.fallbackDisclosure,
      ...(typeof source.fallbackDisclosure === "object" && source.fallbackDisclosure ? source.fallbackDisclosure : {}),
    },
    routingExecution: normalizeRoutingExecution(source.routingExecution),
    personalServer: normalizePersonalServer(source.personalServer),
  };
  // «Tools only» is a flag, and anything else is no value (the engine ignores it too): it is never turned off by accident, and it is not made up.
  if (typeof settings.aiToolsOnly !== "boolean") delete settings.aiToolsOnly;
  // The retries before the fallback: an object, or nothing (the defaults). Its values are read by the engine, which keeps only the valid ones (`normalizeAiRetryPolicy`).
  if (settings.aiRetryPolicy !== undefined && !isPlainObject(settings.aiRetryPolicy)) {
    diagnostics.push("The retries before the fallback were not readable and use the defaults again.");
    delete settings.aiRetryPolicy;
  }
  // The timeouts and the loop of the AI Router: the valid values the engine keeps, and no key at all without them (the defaults).
  const aiTimeouts = normalizeAiTimeouts(source.aiTimeouts);
  if (aiTimeouts) settings.aiTimeouts = aiTimeouts; else delete settings.aiTimeouts;
  const aiLoop = normalizeAiLoopPolicy(source.aiLoop);
  if (aiLoop) settings.aiLoop = aiLoop; else delete settings.aiLoop;
  if (typeof settings.githubPreferConnection !== "boolean") delete settings.githubPreferConnection;
  // The exchange rates for the display of costs: the valid ones, and no key at all without them (settings that never had any read as they were).
  const costRates = normalizeRates(source.costRates);
  if (costRates.length) settings.costRates = costRates;
  else delete settings.costRates;
  const costRelabels = normalizeRelabels(source.costRelabels);
  if (costRelabels.length) settings.costRelabels = costRelabels;
  else delete settings.costRelabels;
  return { settings, diagnostics };
}

/** The compaction of a chat's context: a switch and a threshold within its range, else the defaults. */
export function normalizeContextCompaction(raw: unknown): ContextCompactionSettings {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const threshold = typeof source.threshold === "number" && Number.isFinite(source.threshold)
    ? Math.min(CONTEXT_THRESHOLD_MAX, Math.max(CONTEXT_THRESHOLD_MIN, Math.round(source.threshold)))
    : DEFAULT_CONTEXT_COMPACTION.threshold;
  return { auto: typeof source.auto === "boolean" ? source.auto : DEFAULT_CONTEXT_COMPACTION.auto, threshold };
}

/** The interface settings of the account. The colours chosen for the app come from the cloud (or another client): only valid colours are kept, and none at all means the default colours. */
function normalizeUi(raw: unknown): AppSettings["ui"] {
  const source = typeof raw === "object" && raw ? (raw as Record<string, unknown>) : {};
  const { palette: stored, ...rest } = source;
  const palette = sanitizePalette(stored);
  return { ...DEFAULT_SETTINGS.ui, ...rest, ...(palette ? { palette } : {}) } as AppSettings["ui"];
}

function normalizePersonalServer(raw: unknown): AppSettings["personalServer"] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const source = raw as Record<string, unknown>;
  const url = typeof source.url === "string" ? source.url.trim() : "";
  const token = typeof source.token === "string" ? source.token.trim() : "";
  if (!url && !token) return undefined;
  const serverId = typeof source.serverId === "string" && /^[0-9a-f-]{36}$/i.test(source.serverId) ? source.serverId : undefined;
  const fingerprint = typeof source.fingerprint === "string" && /^[0-9a-f]{64}$/.test(source.fingerprint) ? source.fingerprint : undefined;
  const clientLabel = typeof source.clientLabel === "string" && source.clientLabel.trim() ? source.clientLabel.trim().slice(0, 80) : undefined;
  return { url, token, ...(serverId ? { serverId } : {}), ...(fingerprint ? { fingerprint } : {}), ...(clientLabel ? { clientLabel } : {}) };
}

function normalizeRoutingExecution(raw: unknown): AppSettings["routingExecution"] {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  // A number within the bounds, `null` for «No limit», the default for what is missing or is neither.
  const bounded = (key: "maxCandidates" | "maxTokenAttempts" | "maxEstimatedCost", min: number, max: number): number | null => {
    const value = source[key];
    if (value === null) return null;
    return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : DEFAULT_SETTINGS.routingExecution[key];
  };
  const whole = (value: number | null): number | null => (value === null ? null : Math.floor(value));
  const raised = source.raisedFrom && typeof source.raisedFrom === "object" && !Array.isArray(source.raisedFrom) ? source.raisedFrom as Record<string, unknown> : null;
  const previous = (key: "maxTokenAttempts" | "maxEstimatedCost", min: number, max: number) => {
    const value = raised?.[key];
    return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? { [key]: key === "maxTokenAttempts" ? Math.floor(value) : value } : {};
  };
  const raisedFrom = raised && typeof raised.at === "string" && !Number.isNaN(Date.parse(raised.at)) ? { ...previous("maxTokenAttempts", 1_000, 2_000_000), ...previous("maxEstimatedCost", 0.01, 1_000), at: raised.at } : null;
  return {
    maxCandidates: whole(bounded("maxCandidates", 1, 8)),
    maxTokenAttempts: whole(bounded("maxTokenAttempts", 1_000, 2_000_000)),
    maxEstimatedCost: bounded("maxEstimatedCost", 0.01, 1_000),
    ...(raisedFrom && Object.keys(raisedFrom).length > 1 ? { raisedFrom } : {}),
  };
}

function normalizeCopilotTools(raw: unknown, diagnostics: string[]): AppSettings["copilotTools"] {
  if (raw == null) return { ...DEFAULT_SETTINGS.copilotTools, toolOverrides: {} };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    diagnostics.push("Copilot tool settings were malformed and reset to defaults.");
    return { ...DEFAULT_SETTINGS.copilotTools, toolOverrides: {} };
  }
  if ("schemaVersion" in raw && (raw as { schemaVersion?: unknown }).schemaVersion !== 1) {
    diagnostics.push("Copilot tool settings use an unsupported schema version and were reset to defaults.");
    return { ...DEFAULT_SETTINGS.copilotTools, toolOverrides: {} };
  }
  const overrides = (raw as Record<string, unknown>).toolOverrides;
  if (overrides == null) return { ...DEFAULT_SETTINGS.copilotTools, toolOverrides: {} };
  if (typeof overrides !== "object" || Array.isArray(overrides)) {
    diagnostics.push("Copilot tool overrides were malformed and reset to defaults.");
    return { ...DEFAULT_SETTINGS.copilotTools, toolOverrides: {} };
  }
  const toolOverrides: AppSettings["copilotTools"]["toolOverrides"] = {};
  for (const [id, value] of Object.entries(overrides)) {
    if (!id.trim() || !value || typeof value !== "object" || Array.isArray(value) || ("enabled" in value && typeof (value as { enabled?: unknown }).enabled !== "boolean")) {
      diagnostics.push(`Copilot tool override "${id || "(empty)"}" was ignored because it is malformed.`);
      continue;
    }
    toolOverrides[id] = "enabled" in value ? { enabled: (value as { enabled: boolean }).enabled } : {};
  }
  return { schemaVersion: 1, toolOverrides };
}

function normalizeCustomActions(raw: unknown, diagnostics: string[]): CustomAction[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) {
    diagnostics.push("Custom actions were malformed and quarantined.");
    return [];
  }
  const actions: CustomAction[] = [];
  const ids = new Set<string>();
  raw.forEach((value, index) => {
    const action = normalizeCustomAction(value);
    if (!action || ids.has(action.id)) {
      diagnostics.push(`Custom action ${index + 1} was quarantined because it is malformed or has a duplicate ID.`);
      return;
    }
    ids.add(action.id);
    actions.push(action);
  });
  return actions;
}

function normalizeCustomAction(value: unknown): CustomAction | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !raw.id.trim() || typeof raw.name !== "string" || typeof raw.prompt !== "string") return null;
  if (raw.capability !== undefined && !CHAT_CAPABILITIES.includes(raw.capability as ChatCapability)) return null;
  if (raw.activation !== undefined && raw.activation !== "selection" && raw.activation !== "element") return null;
  if (raw.outputMode !== undefined && raw.outputMode !== "show" && raw.outputMode !== "replace") return null;
  if (raw.enabled !== undefined && typeof raw.enabled !== "boolean") return null;
  if (raw.targetTypes !== undefined && (!Array.isArray(raw.targetTypes) || raw.targetTypes.some((target) => typeof target !== "string" || !target.trim()))) return null;
  if (raw.injections !== undefined && (!raw.injections || typeof raw.injections !== "object" || Array.isArray(raw.injections))) return null;
  const injections = (raw.injections ?? {}) as Record<string, unknown>;
  const injectionKeys = ["includeBody", "includeFrontmatter", "includeContext", "includeGhostwriter"] as const;
  if (injectionKeys.some((key) => injections[key] !== undefined && typeof injections[key] !== "boolean")) return null;
  return {
    id: raw.id,
    name: raw.name,
    prompt: raw.prompt,
    capability: (raw.capability as ChatCapability | undefined) ?? "default",
    targetTypes: (raw.targetTypes as string[] | undefined) ?? ["*"],
    activation: (raw.activation as CustomAction["activation"] | undefined) ?? "selection",
    injections: {
      includeBody: (injections.includeBody as boolean | undefined) ?? true,
      includeFrontmatter: (injections.includeFrontmatter as boolean | undefined) ?? false,
      includeContext: (injections.includeContext as boolean | undefined) ?? true,
      includeGhostwriter: (injections.includeGhostwriter as boolean | undefined) ?? true,
    },
    outputMode: (raw.outputMode as CustomAction["outputMode"] | undefined) ?? "show",
    enabled: (raw.enabled as boolean | undefined) ?? true,
  };
}

export function isValidSettingsSource(raw: unknown): boolean {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const source = raw as Record<string, unknown>;
  const ui = source.ui as Record<string, unknown> | undefined;
  return (source.version === 1 || source.version === 2)
    && Array.isArray(source.books)
    && typeof source.defaultGitHubToken === "string"
    && Boolean(ui && (ui.language === "en" || ui.language === "it"));
}

/** Drop router targets pointing at integrations/models that no longer exist. */
function normalizeTaskRouting(
  raw: unknown,
  integrations: AIIntegration[],
): AppSettings["taskRouting"] {
  if (!raw || typeof raw !== "object") return undefined;
  const byId = new Map(integrations.map((i) => [i.id, i]));
  const validTarget = (t: unknown, task: string): t is RoutingTarget => {
    if (!t || typeof t !== "object") return false;
    const target = t as RoutingTarget;
    if (target.integrationId === BROWSER_ROUTING_ID) {
      return task === "stt" || task === "tts";
    }
    const integration = byId.get(target.integrationId);
    if (!integration || !target.model) return false;
    return true;
  };
  const normalizeTarget = (target: RoutingTarget, task: string): RoutingTarget => {
    if (target.integrationId === BROWSER_ROUTING_ID) {
      return { integrationId: BROWSER_ROUTING_ID, model: "browser" };
    }
    // Thinking belongs to chat targets: a value that is not a level, or one on a media target, is not kept.
    const thinking = (CHAT_CAPABILITIES as string[]).includes(task) ? normalizeThinking(target.thinking) : undefined;
    return { integrationId: target.integrationId, model: target.model.trim(), ...(thinking ? { thinking } : {}) };
  };
  const out: NonNullable<AppSettings["taskRouting"]> = {};
  for (const [task, route] of Object.entries(raw as Record<string, unknown>)) {
    if (!route || typeof route !== "object") continue;
    const r = route as { primary?: unknown; fallbacks?: unknown };
    const primary = validTarget(r.primary, task) ? normalizeTarget(r.primary as RoutingTarget, task) : undefined;
    const fallbacks = Array.isArray(r.fallbacks)
      ? r.fallbacks.filter((target) => validTarget(target, task)).map((target) => normalizeTarget(target as RoutingTarget, task))
      : [];
    if (primary || fallbacks.length) out[task as keyof typeof out] = { primary, fallbacks };
  }
  return sanitizeTaskRouting(Object.keys(out).length ? out : undefined, integrations);
}

/** The thinking level of an integration is one of the five values, or it is not there. */
function sanitizeIntegrationThinking(integration: AIIntegration): AIIntegration {
  if (!("thinking" in integration)) return integration;
  const { thinking, ...rest } = integration;
  const level = normalizeThinking(thinking);
  return level ? { ...rest, thinking: level } : rest;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Backward-compatible upgrade: give every integration a chatModels[] list.
 * If it already has one, keep it. Otherwise synthesise entries from the legacy
 * modelWriting/modelReview fields, tagging capabilities so routing keeps working.
 */
function ensureChatModels(integration: AIIntegration): AIIntegration {
  if (Array.isArray(integration.chatModels) && integration.chatModels.length) return integration;
  const chatModels: ChatModel[] = [];
  const writing = integration.modelWriting?.trim();
  const review = integration.modelReview?.trim();
  if (writing) {
    const caps: ChatCapability[] = ["default", "copilot", "simple-tasks"];
    if (!review || review === writing) caps.push("review");
    chatModels.push({ id: "legacy-writing", name: writing, capabilities: caps, pricing: integration.pricing });
  }
  if (review && review !== writing) {
    chatModels.push({ id: "legacy-review", name: review, capabilities: ["review"], pricing: integration.pricing });
  }
  if (!chatModels.length) return integration;
  return { ...integration, chatModels };
}
