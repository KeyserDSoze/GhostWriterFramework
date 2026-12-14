import { resolveGitHubCredentialValue, type ResolvedGitHubCredential } from "@/github/githubCredentialRuntime";
import type { AiApiProtocol, AiLoopPolicy, AiRetryPolicyOverride, AiTimeouts, AutopilotPresetId } from "narrarium-engine";
import type { AnnotationAccountSettings } from "@/annotations/accountTags";
import type { WildcardAccountSettings } from "@/wildcards/accountWildcards";
import type { TeamAccountSettings } from "narrarium-engine";
import type { ResearcherAccountSettings } from "@/research/accountResearchers";

// ─── Azure OpenAI ────────────────────────────────────────────────────────────

export interface AzureOpenAIConfig {
  endpoint: string;
  apiKey: string;
  model: string;
  apiVersion: string;
}

export type AIProviderType = "azure_openai" | "openai" | "m365_copilot" | "github_models";

/**
 * Roles a chat model can fulfil. A task picks the model tagged with its capability,
 * falling back to the model tagged "default".
 * - default: universal fallback for any chat task
 * - copilot: the interactive assistant / live voice conversation
 * - voice: the spoken turns of the Copilot (it follows the Copilot's route while it has no route of its own: a fast model makes the dialogue fluid)
 * - voice-commands: the spoken approvals and «go to…» commands the rules did not catch. It follows no task: WITHOUT a route of its own no model is called at all (rules only);
 *   with one, a model reads the short utterances the rules left over
 * - brainstorming: Brainstorm, the Copilot's mode on the Planning pages (it follows the Copilot while it has no route of its own)
 * - simple-tasks: cheap micro-decisions (yes/no confirmation, tiny classifications)
 * - review: evaluations and editorial scoring
 * - wildcards: the route of the old container of the voices, before the Provocateurs and the Guardians: they follow it while they have no route of their own
 * - provocateurs, guardians, brainstormer, ghostwriter, researchers, auditors: the families of the editorial team, each with a route of its own; while it has none, each
 *   follows the task it used before (`CAPABILITY_FOLLOWS`)
 * - script, merge: the Ghostwriter in Scripting and the merge of two versions; while they have no route of their own they follow the Default route, which they used
 */
export type ChatCapability = "default" | "editor-actions" | "copilot" | "brainstorming" | "simple-tasks" | "review" | "wildcards" | "chat-resume" | "reader-evaluation" | "reader-evaluation-summary" | "rewrite-from-reader-feedback" | "deep-research" | "create-from-research" | "audit" | "autopilot" | "director" | "provocateurs" | "guardians" | "brainstormer" | "ghostwriter" | "researchers" | "auditors" | "script" | "merge" | "repository-merge" | "voice" | "voice-commands";

export const CHAT_CAPABILITIES: ChatCapability[] = ["default", "editor-actions", "copilot", "brainstorming", "simple-tasks", "review", "wildcards", "chat-resume", "reader-evaluation", "reader-evaluation-summary", "rewrite-from-reader-feedback", "deep-research", "create-from-research", "audit", "autopilot", "director", "provocateurs", "guardians", "brainstormer", "ghostwriter", "researchers", "auditors", "script", "merge", "repository-merge", "voice", "voice-commands"];

/**
 * The router's task of Brainstorm: the engine's `BRAINSTORMING_CAPABILITY` (a test compares the two). Its name is stable, for whatever classifies a call by its
 * task (the debug history, the costs).
 */
export const BRAINSTORMING_CAPABILITY: ChatCapability & "brainstorming" = "brainstorming";

/** The router's task of the wildcards' room: the engine's `WILDCARDS_CAPABILITY` (a test compares the two). Its calls have a line of their own in the costs. */
export const WILDCARDS_CAPABILITY: ChatCapability & "wildcards" = "wildcards";

/**
 * The task a task follows while it has no route of its own: the engine's `AI_CAPABILITY_FOLLOWS` (a test compares the two). Brainstorm follows the Copilot's route;
 * without that it goes where the Copilot goes (the models tagged for it, then those tagged for the Copilot, then the Default route's endpoint); and a model allowed the
 * Copilot is allowed Brainstorming too, not the other way round. The wildcards follow the review in the same way. The families of the editorial team follow the task they
 * used before they had their own, in a chain (the Provocateurs follow the wildcards, which follow the review), and Scripting and the merge follow the Default route.
 */
export const CAPABILITY_FOLLOWS: Readonly<Partial<Record<ChatCapability, ChatCapability>>> = {
  brainstorming: "copilot",
  wildcards: "review",
  provocateurs: "wildcards",
  guardians: "wildcards",
  brainstormer: "autopilot",
  ghostwriter: "autopilot",
  researchers: "deep-research",
  auditors: "review",
  script: "default",
  merge: "default",
  "repository-merge": "copilot",
  voice: "copilot",
};

/** Task kinds the configurable router can target: the 4 chat capabilities plus media tasks. */
export type RoutingTaskKind = ChatCapability | "tts" | "stt" | "image";

export const ROUTING_TASKS: RoutingTaskKind[] = ["default", "editor-actions", "copilot", "brainstorming", "simple-tasks", "review", "wildcards", "chat-resume", "reader-evaluation", "reader-evaluation-summary", "rewrite-from-reader-feedback", "deep-research", "create-from-research", "audit", "autopilot", "director", "provocateurs", "guardians", "brainstormer", "ghostwriter", "researchers", "auditors", "script", "merge", "repository-merge", "voice", "voice-commands", "tts", "stt", "image"];

/**
 * How much a chat model is asked to think before it answers (by default the provider's `reasoning_effort`; see `ReasoningParameter`).
 * `automatic` is a choice of its own: the parameter is not sent, even if an integration names a level.
 */
export type ThinkingLevel = "automatic" | "low" | "medium" | "high" | "xhigh";

export const THINKING_LEVELS: readonly ThinkingLevel[] = ["automatic", "low", "medium", "high", "xhigh"];

/**
 * How the level of thinking reaches a model: the "Thinking parameter" of the model, which the engine's `AI_REASONING_PARAMETERS` pins (a test compares the two). `reasoning_effort` is the
 * OpenAI field and what a model that says nothing gets; `chat_template_kwargs.reasoning_strength` is the argument of the chat template that Muse Glimmer takes (llama.cpp ignores
 * `reasoning_effort`); `none` sends no level, and it does not turn thinking off.
 */
export const REASONING_PARAMETERS = ["reasoning_effort", "chat_template_kwargs.reasoning_strength", "none"] as const;
export type ReasoningParameter = (typeof REASONING_PARAMETERS)[number];

/** How a model's requests are made: Chat Completions (what a model that says nothing gets) or the Responses API. The engine says which there are (`AI_API_PROTOCOLS`). */
export type ApiProtocol = AiApiProtocol;

/** A concrete integration+model target the router points a task at. */
export interface RoutingTarget {
  /** References AIIntegration.id */
  integrationId: string;
  /** Chat: ChatModel.name. Media: the integration's tts/stt/image model string. */
  model: string;
  /** Chat only. Absent: the level of the integration (and, without one, nothing is sent). It belongs to this target: the primary and each fallback have their own. */
  thinking?: ThinkingLevel;
}

/** Primary target + ordered fallbacks tried when the primary errors (e.g. 429/network). */
export interface TaskRoute {
  primary?: RoutingTarget;
  fallbacks: RoutingTarget[];
}

export interface FallbackDisclosurePolicy {
  /** Never send fallback content outside the primary integration/account boundary. */
  sameBoundaryOnly: boolean;
  /** Ask once, durably scoped by content kind and boundary pair, before crossing a boundary. */
  requireAcknowledgement: boolean;
}

/**
 * The safety limits of a routed call, each `null` for «No limit»: the longest route (models), the estimated tokens of all the fallbacks after the first attempt together (NOT the size of the
 * prompt) and their estimated cost. There is no limit of time: a call follows the router to the end.
 */
export interface RoutingExecutionLimits {
  maxCandidates: number | null;
  maxTokenAttempts: number | null;
  maxEstimatedCost: number | null;
  /**
   * The values the author had before a limit was raised from a refusal (the chat's or the autopilot's «Raise the limit and send»), and when: what «Restore» puts back. Absent
   * when no limit was raised that way, or it was put back.
   */
  raisedFrom?: { maxTokenAttempts?: number; maxEstimatedCost?: number; at: string };
}

/** A single chat model entry inside an integration, with its own price and roles. */
export interface ChatModel {
  id: string;
  /** Provider deployment or model name (e.g. "gpt-4o", "gpt-4o-mini"). */
  name: string;
  /** Actual model family behind an Azure deployment, used for provider-specific request parameters. */
  underlyingModel?: string;
  /** Roles this model is allowed to serve. */
  capabilities: ChatCapability[];
  /** False when this model cannot execute OpenAI-compatible forced function calls. */
  supportsToolCalls?: boolean;
  /**
   * What the endpoint declares of the model, kept as the author's own data: the model streams, reasons, reads images. They are read from `/models/details` and stored only when they are
   * `true` (a gateway says `false` for everything it has not declared, which is no restriction), and the engine takes them from the model as it takes `supportsToolCalls`.
   */
  supportsStreaming?: boolean;
  supportsReasoning?: boolean;
  supportsVision?: boolean;
  /**
   * How the level of thinking is sent to this model (see `ReasoningParameter`). Absent: `reasoning_effort`, as it always was. It is the author's word and is never set by itself:
   * the card of the integration only suggests it for the names the engine's `suggestedReasoningParameter` knows. A value this version does not know is kept as it is, and not used.
   */
  reasoningParameter?: ReasoningParameter;
  /**
   * The model refuses a thinking level when the request carries function tools («Function tools with reasoning_effort are not supported for gpt-6-luna…»): a request with tools goes without thinking (a
   * request without tools keeps its level). `true` leaves the level out of the request; `"none"` sends `reasoning_effort: "none"`, for a model that refuses a request with tools that leaves it out. The author
   * sets it (the checkbox of the model's row sets `true`), and the page sets it when the provider says so (the engine's `model-learned`, which says which). Any other value has no effect.
   */
  noThinkingWithTools?: true | "none";
  /**
   * The tier of the context ladder that worked for this model after a reply of it was cut, by the kind of call (the engine's `learnedContextTiers`): the next call of that kind starts there. The page sets it
   * when the engine says it learned it (`AiContextTierLearning`), and the model's row lists it with a way to forget it. Any other value has no effect.
   */
  learnedContextTiers?: Record<string, { tier: "extended" | "compact" | "minimal"; reduced?: boolean }>;
  /**
   * Whether the model searches the web on its own, as the author declares it (the engine's `webAccess`): `native` (an online or «search» model), `none`. Absent:
   * what the engine knows of its name. An AI-only research never uses a model that searches the web on its own, fallbacks included (B40, B41).
   */
  webAccess?: "native" | "none";
  /**
   * Whether the model caches the start of the prompts it is sent (the engine's `AiPromptCaching`): `supported` and `unsupported` are the author's word (`unsupported`: no hint is sent to the provider and
   * no saving is counted on); `learned` is what a host that keeps its own configuration (a personal server) may set when a response of the model reported tokens served from its cache. This page never sets it:
   * it shows a model that said nothing as learned when its ledger has cached tokens for it. Absent: not known. Any other value has no effect.
   */
  promptCaching?: "supported" | "unsupported" | "learned";
  /**
   * The API version this model's requests carry (Azure OpenAI's `api-version`): each deployment may need its own. Absent or empty: the integration's `apiVersion` (the default of
   * its models that do not name one), else the engine's default. `effectiveApiVersion` of the engine says which is used.
   */
  apiVersion?: string;
  /**
   * How this model's requests are made (see `ApiProtocol`): absent or `chat-completions`, Chat Completions, as always; `responses`, the Responses API, which takes a thinking level and function tools together.
   * It is the author's word and is never set by itself: the page only offers it (in the notice of a model that refused thinking with tools, and for an address that ends with `/responses`).
   */
  apiProtocol?: ApiProtocol;
  /**
   * The address this model's requests go to, used exactly as it was written (its query included), for a gateway whose address is not the one built from the integration: an http or https address with no user name
   * or password, and no key in it (it is saved with the settings, and travels to a personal server). Absent: the address is built from the integration. While it is set, the API versions are not used for this model.
   */
  endpointUrl?: string;
  /** Provider-specific tier label. Currently populated from GitHub Models rate_limit_tier. */
  tier?: string;
  /** Total model context window; prompt budgeting reserves output and a safety margin within it. */
  maxInputTokens?: number;
  /** Maximum output tokens this model can generate. */
  maxOutputTokens?: number;
  /** Optional per-model unit prices; falls back to the integration pricing when absent. */
  pricing?: AIPricing;
}

/** «1 `from` is `rate` `to`»: an exchange rate for the display of costs (`AppSettings.costRates`). Codes of three capital letters. */
export interface CostExchangeRate {
  from: string;
  to: string;
  rate: number;
}

/**
 * «The amounts recorded as `from` up to `until` were really `to`»: a display alias for costs priced in a currency the setting named by mistake (`AppSettings.costRelabels`). It
 * changes how they are shown, marked «relabelled», never what is recorded; removing it shows them as recorded again. `until` is the moment it was set (ISO 8601).
 */
export interface CostRelabel {
  from: string;
  to: string;
  until: string;
}

/** What a budget allows in one currency: per calendar month and/or in all. Absent: no limit of that kind. */
export interface CostBudgetLimit {
  month?: number;
  total?: number;
}

/**
 * The budgets of the costs (`AppSettings.costBudgets`, spec point 5): limits per currency, for all the books together (`global`) and for each book (`books`), per month
 * and in total. They count what the ledger recorded; the autopilot of a book is stopped at what is left of them by the engine's own cap (`costs/budgets.ts`).
 */
export interface CostBudgets {
  /** The share of a budget (percent) at which it is warned about. Default 80. */
  warnAt?: number;
  /** What counts: every use that was recorded (default), or what the autopilot spent only. */
  counts?: "all" | "autopilot";
  global?: Record<string, CostBudgetLimit>;
  books?: Record<string, Record<string, CostBudgetLimit>>;
}

/** Optional unit prices used to track spend, in the currency of the settings (`AppSettings.costCurrency`). Token prices are per 1,000,000 tokens. */
export interface AIPricing {
  /** Per 1M input tokens (chat) */
  inputPerMTok?: number;
  /** Per 1M cached input tokens (chat) */
  cachedPerMTok?: number;
  /** Per 1M input tokens that the provider writes to its cache (chat), for the providers that charge more for the write than for the input (Anthropic, GPT-5.6 and later). Absent: they cost like any input. */
  cacheWritePerMTok?: number;
  /** Per 1M output tokens (chat) */
  outputPerMTok?: number;
  /** Token-based image pricing (gpt-image style), per 1M tokens */
  imageInputTextPerMTok?: number;
  imageCachedInputTextPerMTok?: number;
  imageInputImagePerMTok?: number;
  imageCachedInputImagePerMTok?: number;
  imageOutputPerMTok?: number;
  /** Per 1M TTS characters */
  ttsPerMChar?: number;
  /** Per hour of STT audio */
  sttPerHour?: number;
}

export interface AIIntegration {
  id: string;
  name: string;
  provider: AIProviderType;
  /** Required for Azure OpenAI; optional base URL for OpenAI-compatible providers. */
  endpoint?: string;
  /** Not used by Microsoft 365 Copilot. */
  apiKey: string;
  /**
   * Autopilot: whether replies are asked for in pieces. Empty or `auto` (recommended): every request streams, the structured ones
   * included, so a slow model is never silent. `off` is for a provider that refuses streamed replies with function calls (HTTP 400
   * that mentions stream); the reply then arrives whole, within the start timeout of the AI Router.
   */
  streamMode?: "auto" | "off";
  /**
   * Chat models offered by this integration, each with its own roles and pricing.
   * Replaces the single modelWriting/modelReview fields (kept below for back-compat).
   */
  chatModels?: ChatModel[];
  /** Chat/writing deployment or model. @deprecated migrated into chatModels */
  modelWriting?: string;
  /** Review/evaluation deployment or model. @deprecated migrated into chatModels */
  modelReview?: string;
  /** Speech-to-text deployment/model, used when browser STT is not enough. */
  modelSpeechToText?: string;
  /** Text-to-speech deployment/model. */
  modelTextToSpeech?: string;
  /** Image generation deployment/model. */
  modelImageGeneration?: string;
  /** Azure API version when provider is azure_openai. */
  apiVersion?: string;
  /** Optional unit prices for spend tracking. */
  pricing?: AIPricing;
  /** The thinking level of this integration's chat models, unless a routing target names its own. */
  thinking?: ThinkingLevel;
}

// ─── GitHub token entry ───────────────────────────────────────────────────────

export interface GitHubToken {
  /** Human-readable label shown in the UI */
  label: string;
  token: string;
}

export type BookExportScope = "full" | "draft";
export type BookExportPageSize = "letter" | "a4";
export type BookExportAlignment = "left" | "justified";
export type BookExportFontFamily = "serif" | "sans" | "mono";
export type ParagraphSeparator = "none" | "star" | "asterisks" | "custom";
export type AuditDepth = "quick" | "standard" | "deep";
export type AuditSeverityThreshold = "critical" | "high" | "medium" | "low" | "informational";
export type AuditReportLanguage = "book" | "en" | "it";
export type BookStorageMode = "local-only" | "github";
export const LOCAL_BOOK_TOKEN = "narrarium-local-repository";

export interface AuditSettings {
  enabled: boolean;
  reportLanguage: AuditReportLanguage;
  defaultDepth: AuditDepth;
  severityThreshold: AuditSeverityThreshold;
  includeTimeline: boolean;
  includeSecrets: boolean;
  includeCharacters: boolean;
  includeLocations: boolean;
  includeItems: boolean;
  includeFactions: boolean;
  includeGhostwriter: boolean;
  includeSummary: boolean;
  includePreviousContext: boolean;
  includeNextContext: boolean;
  generateFixSuggestions: boolean;
  maxFindings: number;
  customPrompt: string;
}

export interface BookMetadataVisibility {
  /** Frontmatter keys rendered as reader/export metadata for the book file. */
  book: string[];
  /** Frontmatter keys rendered as reader/export metadata for chapter files. */
  chapter: string[];
  /** Frontmatter keys rendered as reader/export metadata for paragraph files. */
  paragraph: string[];
}

export interface BookExportSettings {
  defaultScope: BookExportScope;
  sampleChapters: number;
  includeTitlePage: boolean;
  includeImages: boolean;
  includeFrontmatter: boolean;
  showParagraphTitles: boolean;
  showChapterSummary: boolean;
  fontFamily: BookExportFontFamily;
  fontName: string;
  fontSize: number;
  lineSpacing: number;
  marginInches: number;
  paragraphIndentInches: number;
  pageSize: BookExportPageSize;
  paragraphAlignment: BookExportAlignment;
  lineBreakMode: ReaderLineBreakMode;
  sceneBreak: string;
  metadataVisibility: BookMetadataVisibility;
  paragraphSeparator: ParagraphSeparator;
  customParagraphSeparator: string;
  googleDriveFolderId?: string;
  googleDriveFolderName?: string;
  microsoftDriveFolderPath?: string;
}

export interface BookExportProfile {
  id: string;
  name: string;
  settings: Partial<BookExportSettings>;
}

export const DEFAULT_BOOK_EXPORT_SETTINGS: BookExportSettings = {
  defaultScope: "draft",
  sampleChapters: 5,
  includeTitlePage: true,
  includeImages: true,
  includeFrontmatter: false,
  showParagraphTitles: false,
  showChapterSummary: false,
  fontFamily: "serif",
  fontName: "Times New Roman",
  fontSize: 12,
  lineSpacing: 2,
  marginInches: 1,
  paragraphIndentInches: 0.5,
  pageSize: "letter",
  paragraphAlignment: "left",
  lineBreakMode: "book",
  sceneBreak: "#",
  metadataVisibility: {
    book: ["title", "author", "date"],
    chapter: ["title", "date", "summary"],
    paragraph: ["title", "date"],
  },
  paragraphSeparator: "star",
  customParagraphSeparator: "*",
};

export const DEFAULT_AUDIT_SETTINGS: AuditSettings = {
  enabled: true,
  reportLanguage: "book",
  defaultDepth: "standard",
  severityThreshold: "low",
  includeTimeline: true,
  includeSecrets: true,
  includeCharacters: true,
  includeLocations: true,
  includeItems: true,
  includeFactions: true,
  includeGhostwriter: true,
  includeSummary: true,
  includePreviousContext: true,
  includeNextContext: true,
  generateFixSuggestions: true,
  maxFindings: 50,
  customPrompt: "",
};

// ─── Book entry (one GitHub repository = one book) ───────────────────────────

export type ReaderPasswordStatus = "pending" | "active" | "removing";

/** A password of a book's protected reader, kept so that it can be shown again: `secretName` is the repository secret that carries it to the build. */
export interface ReaderPasswordRecord {
  id: string;
  label: string;
  value: string;
  createdAt: string;
  secretName: string;
  /** `pending`: saved here, not yet fully on GitHub. `active`: published. `removing`: a removal that has started and is not finished. */
  status: ReaderPasswordStatus;
}

export interface BookEntry {
  /** Unique local ID (crypto.randomUUID()) */
  id: string;
  /** Legacy entries without this field are GitHub-backed. */
  storageMode?: BookStorageMode;
  /** Stable local repository identity for books that have no remote target. */
  localRepositoryId?: string;
  /** GitHub repository owner (user or org) */
  owner: string;
  /** GitHub repository name */
  repo: string;
  /** Display name – defaults to repo name */
  name: string;
  /**
   * Index into `extraGitHubTokens` array.
   * null means use `defaultGitHubToken` (unless `bookToken` is set).
   */
  tokenIndex: number | null;
  /**
   * Optional repository-specific PAT, stored inline on the book.
   * When present it takes priority over both the saved extra token and the
   * default token, so a book can use a dedicated PAT created just for it.
   */
  bookToken?: string;
  /** Optional label for the inline book PAT. */
  bookTokenLabel?: string;
  /**
   * The owner moved this book to the GitHub connection («Use the GitHub connection»): it uses the connection's token ahead of the default token. It never
   * outranks a token typed for the book or a named one, and it is dropped when the owner picks a token for the book.
   */
  useGitHubConnection?: boolean;
  /** Optional active branch selected for this book. Undefined = use the personal dev branch. */
  activeBranch?: string;
  /** When this device chose its branch, or took the one chosen last on another device (`branchMemory`). Kept on this device only, like `activeBranch`. */
  activeBranchAt?: string;
  /**
   * Set while the branch chosen last on another device is being opened here: the branch this device had before (`""` for the personal branch). The book
   * goes back to it when that branch cannot be opened on this device. Kept on this device only.
   */
  adoptedFrom?: string;
  /** The name of the branch of a book kept on this device (default `main`): a new or empty repository it is published to gets it as its default branch. */
  localBranchName?: string;
  /** The size the book was created from ("Parti da una misura"): the review options its first autopilot configuration starts with, until the autopilot has a state. */
  startPreset?: AutopilotPresetId;
  /** Optional export settings and saved Drive target for this book. */
  exportSettings?: Partial<BookExportSettings>;
  /** Per-book audit behavior. The model/provider is selected by the fixed audit router task. */
  auditSettings?: Partial<AuditSettings>;
  /** Optional named export presets for this book. */
  exportProfiles?: BookExportProfile[];
  /** Optional default preset id for export dialogs. */
  defaultExportProfileId?: string;
  /** Where the autopilot of this book runs: in the browser (default) or on the personal server. */
  autopilotHost?: "browser" | "server";
  /** Where the records of the autopilot's AI calls are also copied, besides this device: the book's GitHub repository, Google Drive or OneDrive. Absent: nowhere. Saved with the account's settings. */
  aiCallsCopy?: "github" | "google-drive" | "onedrive";
  /**
   * What the project is. Absent or `book`: a book, as every entry was before sagas. `saga`: a project stored like a book (the same working copy, sync and
   * GitHub machinery) whose `saga.md` lists its volumes by `book:<uid>` and whose folders hold the canon they share; its `book.md` says `kind: saga`.
   */
  kind?: "book" | "saga";
  /**
   * The `id` of the entry of the saga this book belongs to: a cache for the library, written when the book joins or leaves a saga. The saga's `saga.md` and
   * the book's `book.md` (`saga: saga:<uid>`) are the truth, and the saga's page says where the three disagree. Never an address or a credential.
   */
  sagaId?: string;
  /**
   * The folder of the book inside its repository: `""` (absent) for a repository whose root is the book (schema 1), `books/book_001` for a book of a project
   * (`project.md`, schema 2). A cache of `project.md`, which is the truth: it is re-resolved by `bookUid` when it is stale. Every book path is relative to it.
   */
  root?: string;
  /**
   * The `id` of the entry that owns the working copy of the repository, when this entry shares it with the other books and sagas of one project. Absent: the
   * entry owns its own working copy (its `id`), as every entry did before projects.
   */
  projectId?: string;
  /** The uid in the book's `book.md` (or the saga's `saga.md`): how an entry finds its folder again in `project.md` when its `root` is stale. */
  bookUid?: string;
  /** The title of the project the entry belongs to, a cache of `project.md` (the library's card of a project); absent for a repository that is not a project. */
  projectTitle?: string;
  addedAt: string; // ISO-8601
}

export function resolveBookAuditSettings(book: BookEntry): AuditSettings {
  const raw = (book.auditSettings ?? {}) as Record<string, unknown>;
  const resolved = { ...DEFAULT_AUDIT_SETTINGS };
  const booleanKeys = [
    "enabled",
    "includeTimeline",
    "includeSecrets",
    "includeCharacters",
    "includeLocations",
    "includeItems",
    "includeFactions",
    "includeGhostwriter",
    "includeSummary",
    "includePreviousContext",
    "includeNextContext",
    "generateFixSuggestions",
  ] as const;

  for (const key of booleanKeys) {
    const value = raw[key];
    if (typeof value === "boolean") resolved[key] = value;
  }

  const reportLanguage = typeof raw.reportLanguage === "string" ? raw.reportLanguage.toLowerCase() : "";
  if (reportLanguage === "book" || reportLanguage === "en" || reportLanguage === "it") resolved.reportLanguage = reportLanguage;

  const defaultDepth = typeof raw.defaultDepth === "string" ? raw.defaultDepth.toLowerCase() : "";
  if (defaultDepth === "quick" || defaultDepth === "standard" || defaultDepth === "deep") resolved.defaultDepth = defaultDepth;

  const severityThreshold = typeof raw.severityThreshold === "string" ? raw.severityThreshold.toLowerCase() : "";
  if (severityThreshold === "critical" || severityThreshold === "high" || severityThreshold === "medium" || severityThreshold === "low" || severityThreshold === "informational") {
    resolved.severityThreshold = severityThreshold;
  }

  if (typeof raw.maxFindings === "number" && Number.isFinite(raw.maxFindings)) {
    resolved.maxFindings = Math.max(1, Math.min(500, Math.round(raw.maxFindings)));
  }
  if (typeof raw.customPrompt === "string") resolved.customPrompt = raw.customPrompt;

  return resolved;
}

export function resolveBookExportProfiles(book: BookEntry): BookExportProfile[] {
  if (book.exportProfiles?.length) return book.exportProfiles;
  return [{ id: "default", name: "Default", settings: book.exportSettings ?? {} }];
}

export function resolveBookExportSettings(book: BookEntry, profileId?: string): BookExportSettings {
  const profiles = resolveBookExportProfiles(book);
  const selected = profiles.find((entry) => entry.id === (profileId ?? book.defaultExportProfileId)) ?? profiles[0];
  const bookPresentation = book.exportSettings ?? {};
  const profileSettings = selected?.settings ?? {};
  return {
    ...DEFAULT_BOOK_EXPORT_SETTINGS,
    ...bookPresentation,
    ...profileSettings,
    metadataVisibility: {
      ...DEFAULT_BOOK_EXPORT_SETTINGS.metadataVisibility,
      // These are book-level editorial presentation settings. A legacy profile
      // must not silently replace values saved from Book Settings.
      ...(profileSettings.metadataVisibility ?? {}),
      ...(bookPresentation.metadataVisibility ?? {}),
    },
    paragraphSeparator: bookPresentation.paragraphSeparator ?? profileSettings.paragraphSeparator ?? DEFAULT_BOOK_EXPORT_SETTINGS.paragraphSeparator,
    customParagraphSeparator: bookPresentation.customParagraphSeparator ?? profileSettings.customParagraphSeparator ?? DEFAULT_BOOK_EXPORT_SETTINGS.customParagraphSeparator,
  };
}

/**
 * Resolve the effective GitHub token for a book, in priority order:
 * 1. inline per-book PAT (`bookToken`)
 * 2. a named extra token referenced by `tokenIndex`
 * 3. the default GitHub token
 */
/**
 * The GitHub credential of a GitHub book (empty without one), the local token of a book kept on this device: for the pages that manage how a book reaches
 * GitHub. The working-copy services take `resolveWorkingCopyToken`, and what may reach GitHub is decided by `githubRemoteAvailability`.
 */
export function resolveBookToken(book: BookEntry, settings: AppSettings): string {
  if (book.storageMode === "local-only") return LOCAL_BOOK_TOKEN;
  return resolveGitHubRemoteToken(book, settings);
}

/**
 * The token the working-copy services take for a book: its GitHub credential when it has one, the local token otherwise (a book kept on this device, or a
 * GitHub book without a credential). Reading, writing and committing need nothing more; the local token never reaches GitHub.
 */
export function resolveWorkingCopyToken(book: BookEntry, settings: AppSettings): string {
  return resolveBookToken(book, settings) || LOCAL_BOOK_TOKEN;
}

export function resolveGitHubRemoteToken(book: BookEntry, settings: AppSettings): string {
  return resolveGitHubCredential(book, settings)?.token ?? "";
}

export function resolveGitHubCredential(book: BookEntry, settings: AppSettings): ResolvedGitHubCredential | null {
  return resolveGitHubCredentialValue({ bookToken: book.bookToken, tokenIndex: book.tokenIndex, extraTokens: settings.extraGitHubTokens, defaultToken: settings.defaultGitHubToken, preferConnection: settings.githubPreferConnection, useConnection: book.useGitHubConnection });
}

export function bookStorageMode(book: BookEntry): BookStorageMode {
  return book.storageMode ?? "github";
}

// ─── Root settings object stored in Google Drive ─────────────────────────────

export type SpeechProvider = "browser" | "ai";

export type SpeechInputMode = "push" | "autoSend" | "handsFree";

export interface SpeechSettings {
  sttProvider: SpeechProvider;
  ttsProvider: SpeechProvider;
  ttsVoice: string;
  ttsRate: number;
  /** The voice dialogue. Absent, or a field absent: on. */
  voice?: {
    /** Read the (short, spoken) answer aloud in voice mode. */
    autoSpeak?: boolean;
    /** A witty line, in the browser's voice, while the Copilot is busy. */
    waitingPhrases?: boolean;
    /**
     * How the author talks: `push` (tap to talk, tap to send; the default), `autoSend` (tap to talk, the silence sends) or `handsFree` (always listening while the voice is
     * open, also over the assistant's voice: only with an AI speech-to-text route).
     */
    mode?: SpeechInputMode;
    /** The author read where their voice goes (the note on the first use of the microphone): shown once. */
    privacyAccepted?: boolean;
    /** The «use headphones» note of hands-free was dismissed. */
    headphonesNoteDismissed?: boolean;
  };
}

export type RepositorySyncCadence = "five-minutes" | "manual" | "off";

export interface RepositorySettings {
  /** Lightweight remote-head check when opening a local repository. Superseded by `autoSync`, which an older client does not know: kept for it. */
  autoFetchOnOpen: boolean;
  /** Periodic lightweight remote-head check. 0 disables the interval. Superseded by `autoSync`. */
  autoFetchIntervalMinutes: number;
  /** Apply remote changes automatically only when the local repo is clean. Superseded by `autoSync`. */
  autoPullWhenClean: boolean;
  /** Legacy branch-sync mode. Repository publishing is scheduled separately by `syncCadence`. */
  autoSync?: AutoSyncMode;
  /** When local work is published while the page is open. Absent keeps the new five-minute default. */
  syncCadence?: RepositorySyncCadence;
  /** Publish once after an official editorial checkpoint. */
  publishOnOfficialCheckpoints?: boolean;
}

/**
 * Automatic sync of a GitHub book: never (`off`), when the book is opened and when the window comes back (`open-focus`), or also every few minutes
 * (`periodic`). It only ever pulls into a clean working copy and pushes when GitHub did not move: everything else waits for the person.
 */
export type AutoSyncMode = "off" | "open-focus" | "periodic";

/** A branch of a book the person worked on: chosen, created or opened, on any device. */
export interface KnownBranchRecord {
  name: string;
  /** When it was last chosen or opened (ISO). */
  lastUsedAt: string;
  /** Created in Narrarium, from the switcher or the book settings. */
  createdHere?: boolean;
  /** A name of the person's for the list; the branch itself keeps its name. */
  label?: string;
  /** Kept in sync automatically even beyond the most recent ones (`true`), or never (`false`). Absent: by how recently it was used. */
  sync?: boolean;
}

/**
 * The branches of one GitHub book, in the account data that syncs (`AppSettings.branchMemory`): the last one the person worked on, on any device, and every
 * branch they worked on. Branch names and dates only, never a token. Two copies that both changed keep, for each book, the record changed last.
 */
export interface BookBranchMemory {
  lastWorkingBranch?: string;
  lastWorkingAt?: string;
  knownBranches: KnownBranchRecord[];
  /** The automatic sync of this book; absent: the default of the settings (`RepositorySettings.autoSync`). */
  autoSync?: AutoSyncMode;
  /** Per-book override of the batched repository publishing cadence. */
  syncCadence?: RepositorySyncCadence;
  /** Per-book override for publishing after official editorial checkpoints. */
  publishOnOfficialCheckpoints?: boolean;
  /** When this record last changed (ISO): the newer record wins when two copies of the account data meet. */
  updatedAt: string;
}

export type ResearchIntent = "auto" | "news" | "encyclopedia" | "internet";
export type ResearchRoutableIntent = Exclude<ResearchIntent, "auto">;
export type ResearchProviderId = "gdelt" | "wikipedia" | "wikidata" | "brave" | "duckduckgo_instant" | "tavily";

export interface DeepSearchIntentRoute {
  primary?: ResearchProviderId;
  fallbacks: ResearchProviderId[];
}

export interface DeepSearchProviderSettings {
  braveApiKey: string;
  tavilyApiKey: string;
  /** Existing Cloudflare content proxy base URL, if configured. */
  /**
   * @deprecated The address of a proxy that read result pages for the browser. The research no longer uses one (D17: the pages are read by the personal
   * server, never through a third party) and Settings no longer shows it; it is kept, empty, so that the settings of an older client keep their shape.
   */
  contentProxyBaseUrl: string;
  routes: Record<ResearchRoutableIntent, DeepSearchIntentRoute>;
}

export interface ReaderBookmark {
  id: string;
  bookId: string;
  chapterSlug: string;
  paragraphNumber: string;
  /** Logical character offset inside the paragraph text. Re-resolved after pagination changes. */
  offset: number;
  label: string;
  preview?: string;
  createdAt: string;
}

export type ReaderLineBreakMode = "book" | "dialogue" | "source";

export interface ReaderSettings {
  showImages: boolean;
  /** Frontmatter stays hidden by default; this is a reader/debug preference. */
  showFrontmatter: boolean;
  showRichEntityLinks: boolean;
  fullScreen: boolean;
  fontSize: number;
  fontFamily: "serif" | "sans" | "mono";
  lineHeight: number;
  pageMargin: number;
  /** How Markdown line/paragraph breaks are translated into the ebook reading flow. */
  lineBreakMode: ReaderLineBreakMode;
  /** Show a persistent exit-fullscreen button overlay while in full-screen mode. Off by default. */
  showExitFullscreenButton: boolean;
  bookmarks: ReaderBookmark[];
  /** Whether the reader draws the marks of the annotations. Absent: it does. */
  showAnnotations?: boolean;
}

export type CustomActionActivation = "selection" | "element";
export type CustomActionOutputMode = "show" | "replace";

export interface CustomActionContextInjection {
  includeBody: boolean;
  includeFrontmatter: boolean;
  includeContext: boolean;
  includeGhostwriter: boolean;
}

export interface CustomAction {
  id: string;
  name: string;
  prompt: string;
  /** Router capability used for the chat request. Never stores a concrete model. */
  capability: ChatCapability;
  /** "*" means every supported target type. Other values are semantic target names such as paragraph, chapter, character. */
  targetTypes: string[];
  activation: CustomActionActivation;
  injections: CustomActionContextInjection;
  outputMode: CustomActionOutputMode;
  enabled: boolean;
}

export interface CopilotToolOverride {
  enabled?: boolean;
}

export interface CopilotToolSettings {
  schemaVersion: 1;
  toolOverrides: Record<string, CopilotToolOverride>;
}

/**
 * The compaction of the context of a chat of the Copilot and of Brainstorming (#122): when the next request would reach `threshold`% of its model's window (or the room the window
 * leaves for a request, if that comes first), the older part of the conversation is summarised, and the requests carry the summary and the recent messages. Every message stays
 * in the chat. `auto: false` leaves it to the author (`/compact`, «Compact now»).
 */
export interface ContextCompactionSettings {
  auto: boolean;
  /** In % of the window, from `CONTEXT_THRESHOLD_MIN` to `CONTEXT_THRESHOLD_MAX`. */
  threshold: number;
}

export const CONTEXT_THRESHOLD_MIN = 50;
export const CONTEXT_THRESHOLD_MAX = 95;
export const DEFAULT_CONTEXT_COMPACTION: ContextCompactionSettings = { auto: true, threshold: 90 };

/** Connection to a personal Narrarium server started with `npx narrarium-server`. */
export interface PersonalServerSettings {
  /** Server address, e.g. http://127.0.0.1:24242 or the server's public HTTPS address. */
  url: string;
  /** Client token, received by pairing or created in the server's admin panel. */
  token: string;
  /** Identity pinned when this device paired or first connected: a server with another key is refused. */
  serverId?: string;
  /** SHA-256 fingerprint (hex) of the server's Ed25519 public key. */
  fingerprint?: string;
  /** Name of this device in the server's admin panel. */
  clientLabel?: string;
}

export interface AppSettings {
  /** Schema version for future migrations */
  version: 2;
  defaultGitHubToken: string;
  extraGitHubTokens: GitHubToken[];
  /**
   * Use the GitHub connection (the app sign-in) ahead of the default token for the books that have no token of their own. Absent: the default
   * token goes first, as it always did. It is only a preference: the token of the app itself is never in the settings.
   */
  githubPreferConnection?: boolean;
  /**
   * The passwords of the protected reader of each GitHub book, by repository (`owner/repo`, lower case). GitHub's secrets are write-only, so the passwords the
   * owner can see again live here: in the account data that already syncs (and nowhere else on this device). An older client keeps the field as it is.
   */
  readerAccess?: Record<string, ReaderPasswordRecord[]>;
  /**
   * The branches of each GitHub book, by repository (`owner/repo`, lower case): the last one worked on and all those worked on, so that another device
   * opens the same branch and syncs the same ones. In the account data that already syncs; an older client keeps the field as it is.
   */
  branchMemory?: Record<string, BookBranchMemory>;
  /**
   * The annotations of the reader that belong to the account: the tags for every book (name, mark, the instruction of the AI), in the order of Settings,
   * and the GitHub books whose notice about a public repository was shown. The annotations themselves are in each book. In the account data that already
   * syncs; an older client keeps the field as it is.
   */
  annotations?: AnnotationAccountSettings;
  /**
   * The author's old voices (the container before the Provocateurs and the Guardians), for every book: read and moved into `team` (D10), each left as a
   * tombstone marked `migratedTo`. An older client keeps the field as it is.
   */
  wildcards?: WildcardAccountSettings;
  /**
   * The author's Provocateurs and Guardians, for every book: for each family the text of each profile's file (`provocateurs/<slug>.md`,
   * `guardians/<slug>.md`), with tombstones for the deleted ones. Absent: none of the author's own. An older client keeps the field as it is.
   */
  team?: TeamAccountSettings;
  /**
   * The researchers of the account, for every book: each the text of its file (`researchers/<slug>.md`), with tombstones for the deleted ones. A saga's and a
   * book's own change them in turn (built-in → account → saga → book). Absent: none of the author's own. An older client keeps the field as it is.
   */
  researchers?: ResearcherAccountSettings;
  /** The author's old run presets («Giri preimpostati»), dropped by the squads: left untouched in the account data, ignored by the app, removed by a later cleanup. */
  editorialTemplates?: unknown;
  azureOpenAI: AzureOpenAIConfig;
  aiIntegrations: AIIntegration[];
  defaultWritingIntegrationId?: string;
  defaultReviewIntegrationId?: string;
  /** Optional configurable router: per task, a primary integration+model and ordered fallbacks. */
  taskRouting?: Partial<Record<RoutingTaskKind, TaskRoute>>;
  fallbackDisclosure: FallbackDisclosurePolicy;
  routingExecution: RoutingExecutionLimits;
  /**
   * "Tools only" (the engine reads it as `toolsOnly`): every agent of the autopilot answers by calling its own function, models marked as without tool calls are skipped,
   * and a reply in text instead of the call is refused. Absent means on; it is stored as a flag when the author switches it, and anything else is dropped.
   */
  aiToolsOnly?: boolean;
  /**
   * The one retry policy of the AI Router (the engine reads it as `retryPolicy`): how many times, and how long apart, a failure of the moment is asked again of the same model before the
   * next one of the route is, which gets the same policy. Only the values it says override the engine's defaults (3 retries, 5 s apart, fixed). Absent: the defaults.
   */
  aiRetryPolicy?: AiRetryPolicyOverride;
  /**
   * The start and idle timeouts of the AI Router (the engine reads them as `timeouts`), applied to every attempt of every model of every integration. Only the values it says override the
   * engine's defaults (600 s each). Absent: the defaults.
   */
  aiTimeouts?: Partial<AiTimeouts>;
  /**
   * The loop over the whole route (the engine reads it as `loop`): when every model failed with a failure of the moment, wait and start again from the first one. Absent: off.
   */
  aiLoop?: AiLoopPolicy;
  /**
   * The currency of the prices and of every display of costs (e.g. "USD", "EUR", "GBP"). Default: "USD". Prices are entered in it, so a call is priced in the currency it
   * had when the call was made: changing it changes the unit of the prices from then on and how costs are shown at once, never what was recorded (see `costs/money.ts`).
   */
  costCurrency: string;
  /**
   * Exchange rates the person gave, used only to show costs recorded in another currency in `costCurrency` (marked «≈» and «converted at …»): never to record, never to price.
   * Absent: costs in other currencies are shown in their own, as subtotals. An older client keeps the field as it is.
   */
  costRates?: CostExchangeRate[];
  /** Amounts recorded in a currency that was not the one of the prices, shown in the right one (see `CostRelabel`). Absent: none. An older client keeps the field as it is. */
  costRelabels?: CostRelabel[];
  /** The budgets of the costs (see `CostBudgets`). Absent: none. An older client keeps the field as it is. */
  costBudgets?: CostBudgets;
  ui: {
    language: "en" | "it";
    theme: "light" | "dark" | "system";
    /** The colours the author chose for the app, for every device of the account (Settings › Appearance): `#rrggbb`. Absent: the default colours. A device can have its own (`@/theme/paletteStore`). */
    palette?: { primary?: string; secondary?: string };
  };
  speech: SpeechSettings;
  repository: RepositorySettings;
  deepSearch: DeepSearchProviderSettings;
  copilotTools: CopilotToolSettings;
  /** Absent in settings saved before it: the defaults (`DEFAULT_CONTEXT_COMPACTION`). */
  contextCompaction?: ContextCompactionSettings;
  reader: ReaderSettings;
  customActionsSchemaVersion: 1;
  customActions: CustomAction[];
  books: BookEntry[];
  /** Optional personal server for the autopilot and the director. */
  personalServer?: PersonalServerSettings;
}

export const SETTINGS_FILE_NAME = "settings.json";

export const DEFAULT_SETTINGS: AppSettings = {
  version: 2,
  defaultGitHubToken: "",
  extraGitHubTokens: [],
  azureOpenAI: {
    endpoint: "",
    apiKey: "",
    model: "gpt-4o",
    apiVersion: "2024-10-21",
  },
  aiIntegrations: [],
  defaultWritingIntegrationId: undefined,
  defaultReviewIntegrationId: undefined,
  fallbackDisclosure: {
    sameBoundaryOnly: false,
    requireAcknowledgement: false,
  },
  routingExecution: {
    maxCandidates: 4,
    maxTokenAttempts: 200_000,
    maxEstimatedCost: 5,
  },
  costCurrency: "USD",
  ui: {
    language: "en",
    theme: "system",
  },
  speech: {
    sttProvider: "browser",
    ttsProvider: "browser",
    ttsVoice: "nova",
    ttsRate: 0.95,
  },
  repository: {
    autoFetchOnOpen: false,
    autoFetchIntervalMinutes: 0,
    autoPullWhenClean: false,
    syncCadence: "five-minutes",
    publishOnOfficialCheckpoints: true,
  },
  deepSearch: {
    braveApiKey: "",
    tavilyApiKey: "",
    contentProxyBaseUrl: "",
    routes: {
      news: { primary: "gdelt", fallbacks: [] },
      encyclopedia: { primary: "wikipedia", fallbacks: ["wikidata"] },
      internet: { primary: "brave", fallbacks: ["duckduckgo_instant"] },
    },
  },
  copilotTools: {
    schemaVersion: 1,
    toolOverrides: {},
  },
  contextCompaction: { ...DEFAULT_CONTEXT_COMPACTION },
  reader: {
    showImages: true,
    showFrontmatter: false,
    showRichEntityLinks: true,
    fullScreen: false,
    fontSize: 19,
    fontFamily: "serif",
    lineHeight: 1.75,
    pageMargin: 48,
    lineBreakMode: "book",
    showExitFullscreenButton: false,
    bookmarks: [],
  },
  customActionsSchemaVersion: 1,
  customActions: [],
  books: [],
};
