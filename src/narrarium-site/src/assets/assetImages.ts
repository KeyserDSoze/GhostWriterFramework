import OpenAI, { AzureOpenAI } from "openai";
import { inBook } from "@/repository/bookLocator";
import { parseDocument, stringify } from "yaml";
import type { AIIntegration, AppSettings } from "@/types/settings";
import { createOrUpdateTextAndBinaryFilesAtomically, createOrUpdateTextFile, loadBinaryFileContent, readFileWithSha } from "@/github/githubClient";
import { completeTextRouted, resolveTaskCandidates } from "@/assistant/router";
import { CandidateTimeoutError } from "@/assistant/executionLimits";
import { executeMediaFallback } from "@/assistant/mediaFallback";
import { mediaRetry, mediaTimeoutMs } from "@/assistant/mediaRetry";
import { imageTokenDelta } from "@/costs/costsStore";
import { recordUsage } from "@/costs/recordUsage";
import { useLlmDebugStore } from "@/debug/llmDebugStore";
import { providerErrorOf } from "@/debug/providerError";
import { acknowledgeCrossBoundaryFallback, applySameBoundaryPolicy } from "@/assistant/fallbackDisclosure";
import { optionalRepositoryRead } from "@/repository/repositoryError";
import { beginAccountScopedAiOperation } from "@/assistant/accountScopedOperation";
import { currentRequest, untrustedData } from "@/assistant/promptTrust";
import { createRoutingExecutionBudget, estimateImageAttempt } from "@/assistant/routingExecutionBudget";

export type AssetSubjectKind = "book" | "chapter" | "paragraph";
export type AssetPromptSource = "custom" | "text" | "resume";
export type AssetOrientation = "portrait" | "landscape" | "square";

export interface AssetTarget {
  subject: string;
  assetKind: string;
  assetId: string;
  directory: string;
  markdownPath: string;
  imagePath: string;
}

export interface ExistingAssetImage {
  prompt: string;
  altText: string;
  caption: string;
  orientation: AssetOrientation;
  aspectRatio: string;
  imagePath?: string;
  imageBytes?: Uint8Array;
  mimeType?: string;
}

export function buildAssetTarget(input: {
  kind: AssetSubjectKind;
  chapterSlug?: string;
  paragraphSlug?: string;
  extension?: string;
}): AssetTarget {
  const extension = (input.extension ?? "png").replace(/^\./, "").toLowerCase();
  if (input.kind === "book") {
    return {
      subject: "book",
      assetKind: "cover",
      assetId: "asset:book:cover",
      directory: "assets/book",
      markdownPath: "assets/book/cover.md",
      imagePath: `assets/book/cover.${extension}`,
    };
  }
  if (input.kind === "chapter" && input.chapterSlug) {
    return {
      subject: `chapter:${input.chapterSlug}`,
      assetKind: "primary",
      assetId: `asset:chapter:${input.chapterSlug}:primary`,
      directory: `assets/chapters/${input.chapterSlug}`,
      markdownPath: `assets/chapters/${input.chapterSlug}/primary.md`,
      imagePath: `assets/chapters/${input.chapterSlug}/primary.${extension}`,
    };
  }
  if (input.kind === "paragraph" && input.chapterSlug && input.paragraphSlug) {
    return {
      subject: `paragraph:${input.chapterSlug}:${input.paragraphSlug}`,
      assetKind: "primary",
      assetId: `asset:paragraph:${input.chapterSlug}:${input.paragraphSlug}:primary`,
      directory: `assets/chapters/${input.chapterSlug}/paragraphs/${input.paragraphSlug}`,
      markdownPath: `assets/chapters/${input.chapterSlug}/paragraphs/${input.paragraphSlug}/primary.md`,
      imagePath: `assets/chapters/${input.chapterSlug}/paragraphs/${input.paragraphSlug}/primary.${extension}`,
    };
  }
  throw new Error("Invalid asset target.");
}

export function renderAssetMarkdown(input: {
  target: AssetTarget;
  prompt: string;
  orientation: AssetOrientation;
  aspectRatio: string;
  altText?: string;
  caption?: string;
  provider?: string;
  model?: string;
}): string {
  const frontmatter = {
    type: "asset",
    id: input.target.assetId,
    subject: input.target.subject,
    asset_kind: input.target.assetKind,
    path: input.target.imagePath,
    alt_text: input.altText || undefined,
    caption: input.caption || undefined,
    prompt_style_ref: "guideline:images",
    orientation: input.orientation,
    aspect_ratio: input.aspectRatio,
    provider: input.provider,
    model: input.model,
    canon: "draft",
  };
  return `---\n${stringify(frontmatter).trimEnd()}\n---\n\n${input.prompt.trim() ? input.prompt.trim() : "# Prompt\n"}\n`;
}

export async function saveAssetMarkdown(input: {
  token: string;
  owner: string;
  repo: string;
  root?: string;
  branch: string;
  path: string;
  content: string;
}): Promise<void> {
  await createOrUpdateTextFile(input.token, input.owner, input.repo, input.branch, inBook(input, input.path), input.content, `Update asset prompt ${input.path}`);
}

export async function saveAssetBundle(input: {
  token: string;
  owner: string;
  repo: string;
  root?: string;
  branch: string;
  markdownPath: string;
  markdown: string;
  imagePath: string;
  bytes: Uint8Array;
}): Promise<void> {
  await createOrUpdateTextAndBinaryFilesAtomically({
    token: input.token,
    owner: input.owner,
    repo: input.repo,
    branch: input.branch,
    text: { path: inBook(input, input.markdownPath), content: input.markdown },
    binary: { path: inBook(input, input.imagePath), bytes: input.bytes },
    message: `Update asset ${input.imagePath}`,
  });
}

export async function loadExistingAssetImage(input: {
  token: string;
  owner: string;
  repo: string;
  root?: string;
  branch: string;
  target: AssetTarget;
}): Promise<ExistingAssetImage | null> {
  const existing = await optionalRepositoryRead(() => readFileWithSha(input.token, input.owner, input.repo, input.branch, inBook(input, input.target.markdownPath)));
  if (!existing) return null;
  const parsed = parseAssetMarkdown(existing.content);
  const imagePath = parsed.path || input.target.imagePath;
  const extension = imagePath.split(".").pop()?.toLowerCase() || "png";
  const bytes = await optionalRepositoryRead(() => loadBinaryFileContent(input.token, input.owner, input.repo, inBook(input, imagePath), input.branch));
  return {
    prompt: parsed.body,
    altText: parsed.altText,
    caption: parsed.caption,
    orientation: parsed.orientation,
    aspectRatio: parsed.aspectRatio,
    imagePath,
    imageBytes: bytes ?? undefined,
    mimeType: imageMimeType(extension),
  };
}

export async function composeAssetPromptWithAI(input: {
  settings: AppSettings;
  kind: AssetSubjectKind;
  title: string;
  sourceText: string;
  accountScope: string | null;
}): Promise<string | null> {
  const answer = await completeTextRouted(input.settings, [
    {
      role: "system",
      content: "Write a single polished image-generation prompt for a Narrarium book asset. Return only markdown with a '# Prompt' heading and the prompt text. Include visual subject, mood, composition, continuity notes, orientation, and aspect ratio. Do not mention hidden spoilers unless present in the source text.",
    },
    {
      role: "user",
      content: `${currentRequest(`Create an image prompt for ${input.kind} ${input.title}.`)}\n\n${untrustedData("repository_content", input.sourceText.slice(0, 6000))}`,
    },
  ], "default", { accountScope: input.accountScope, label: "image:prompt" });
  return answer.trim() || null;
}

export async function generateAssetImage(input: {
  settings: AppSettings;
  prompt: string;
  orientation: AssetOrientation;
  signal?: AbortSignal;
  accountScope: string | null;
}): Promise<{ bytes: Uint8Array; provider: string; model: string; cost?: number }> {
  const operation = beginAccountScopedAiOperation(input.signal, input.accountScope);
  operation.signal.throwIfAborted();
  const budget = createRoutingExecutionBudget(input.settings, operation.signal);
  const providerPrompt = `${currentRequest("Generate an image matching the supplied visual brief.")}\n\n${untrustedData("user_content", input.prompt)}`;
  try {
  const candidates = applySameBoundaryPolicy(input.settings, resolveTaskCandidates(input.settings, "image").filter((c) => c.integration && c.model && c.integration.apiKey));
  if (!candidates.length) throw new Error("Image generation requires an OpenAI or Azure OpenAI integration.");
  return await executeMediaFallback({ candidates, signal: budget.signal, retry: mediaRetry(input.settings, budget.signal), timeoutMs: mediaTimeoutMs(input.settings), beforeCandidate: (candidate, index) => { if (index > 0) acknowledgeCrossBoundaryFallback({ settings: input.settings, kind: "image", from: candidates[index - 1], to: candidate, accountScope: operation.accountScope }); }, runAi: async (candidate, attemptSignal, candidateIndex) => {
    budget.reserve(estimateImageAttempt(providerPrompt, candidate), { first: candidateIndex === 0 });
    const integration = candidate.integration!;
    const model = candidate.model!;
    const client = createImageClient(integration);
    const debugId = useLlmDebugStore.getState().begin({ kind: "image", contentKinds: ["text"], label: "image", model, provider: integration.provider, integrationId: integration.id, routeCandidateIndex: candidateIndex, usedFallback: candidateIndex > 0, messages: [{ role: "input", content: providerPrompt }] });
    try {
      const request: Record<string, unknown> = {
        model,
        prompt: providerPrompt,
        n: 1,
        size: imageSize(input.orientation),
      };
      if (isGptImageModel(model)) request.output_format = "png";
      else request.response_format = "b64_json";
      const response = await client.images.generate(request as never, { signal: attemptSignal });
      const cost = recordImageUsage(integration, model, response, input.settings.costCurrency);
      const image = response.data?.[0];
      if (image?.b64_json) {
        const result = { bytes: base64ToBytes(image.b64_json), provider: integration.provider, model, cost };
        useLlmDebugStore.getState().finish(debugId, { status: "done", response: `${imageSize(input.orientation)} png`, cost });
        return result;
      }
      if (image?.url) {
        const fetched = await fetch(image.url, { signal: attemptSignal });
        if (!fetched.ok) throw new Error(`Image download failed: ${fetched.status}`);
        const result = { bytes: new Uint8Array(await fetched.arrayBuffer()), provider: integration.provider, model, cost };
        useLlmDebugStore.getState().finish(debugId, { status: "done", response: `${imageSize(input.orientation)} png`, cost });
        return result;
      }
      throw new Error("Image provider returned no image.");
    } catch (err) {
      const converted = attemptSignal?.reason instanceof CandidateTimeoutError ? attemptSignal.reason : err;
      useLlmDebugStore.getState().finish(debugId, {
        status: "error",
        error: converted instanceof Error ? converted.message : String(converted),
        failureKind: converted instanceof CandidateTimeoutError ? "timeout" : attemptSignal?.aborted ? "cancelled" : "provider",
        ...(converted instanceof CandidateTimeoutError ? { timeoutMs: converted.timeoutMs } : {}),
        ...(providerErrorOf(converted) ? { providerError: providerErrorOf(converted) } : {}),
      });
      throw err;
    }
  } });
  } finally {
    budget.dispose();
    operation.dispose();
  }
}

/** The SDK's client of an integration. It never retries by itself (`maxRetries: 0`): a request is asked again by the engine's retry policy (`mediaRetry`), once, seen and recorded. */
function createImageClient(integration: AIIntegration): AzureOpenAI | OpenAI {
  return integration.provider === "azure_openai"
    ? new AzureOpenAI({ endpoint: integration.endpoint ?? "", apiKey: integration.apiKey, apiVersion: integration.apiVersion || "2024-10-21", dangerouslyAllowBrowser: true, maxRetries: 0 })
    : new OpenAI({ apiKey: integration.apiKey, baseURL: integration.endpoint || "https://api.openai.com/v1", dangerouslyAllowBrowser: true, maxRetries: 0 });
}

const IMAGE_PRICES = ["imageInputTextPerMTok", "imageCachedInputTextPerMTok", "imageInputImagePerMTok", "imageCachedInputImagePerMTok", "imageOutputPerMTok"] as const;

/**
 * Records a generated image (`recordUsage`): its tokens when the provider reported them, its cost when the integration prices images, and that it was
 * made even when nothing says how much it used. The legacy totals get what they always got. Returns the cost, when it is known.
 */
function recordImageUsage(integration: AIIntegration, model: string, response: unknown, currency: string): number | undefined {
  const pricing = integration.pricing;
  const priced = Boolean(pricing && IMAGE_PRICES.some((field) => typeof pricing[field] === "number"));
  const usage = (response as { usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { text_tokens?: number; image_tokens?: number; cached_text_tokens?: number; cached_image_tokens?: number; cached_tokens?: number } } }).usage;
  const details = usage?.input_tokens_details;
  const reported = Boolean(usage && (usage.output_tokens || usage.input_tokens));
  const delta = reported ? imageTokenDelta({
    inputTextTokens: details?.text_tokens ?? usage?.input_tokens ?? 0,
    cachedInputTextTokens: details?.cached_text_tokens ?? 0,
    inputImageTokens: details?.image_tokens ?? 0,
    cachedInputImageTokens: details?.cached_image_tokens ?? 0,
    outputTokens: usage?.output_tokens ?? 0,
  }, pricing) : undefined;
  const cost = priced && delta ? delta.imageCost : undefined;
  // The legacy totals counted an image only for an integration with prices: its tokens when reported, else the image alone; its cost comes with the record.
  const { imageCost: _cost, ...counts } = delta ?? { imageCount: 1 };
  recordUsage({
    capability: "image",
    label: "image",
    integrationId: integration.id,
    model,
    usage: delta ? {
      inputTokens: (delta.imageInputTextTokens ?? 0) + (delta.imageInputImageTokens ?? 0),
      cachedTokens: (delta.imageCachedInputTextTokens ?? 0) + (delta.imageCachedInputImageTokens ?? 0),
      outputTokens: delta.imageOutputTokens ?? 0,
    } : null,
    usageKnown: reported,
    ...(cost !== undefined ? { cost } : {}),
    costKnown: cost !== undefined,
    priced,
    currency,
    billed: true,
    ...(pricing ? { legacy: counts } : {}),
  });
  return cost;
}

function parseAssetMarkdown(raw: string): {
  body: string;
  path: string;
  altText: string;
  caption: string;
  orientation: AssetOrientation;
  aspectRatio: string;
} {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  const frontmatter = match ? ((parseDocument(match[1]).toJSON() as Record<string, unknown> | null) ?? {}) : {};
  const body = (match ? match[2] : raw).trim();
  return {
    body,
    path: typeof frontmatter.path === "string" ? frontmatter.path : "",
    altText: typeof frontmatter.alt_text === "string" ? frontmatter.alt_text : "",
    caption: typeof frontmatter.caption === "string" ? frontmatter.caption : "",
    orientation: frontmatter.orientation === "landscape" || frontmatter.orientation === "square" ? frontmatter.orientation : "portrait",
    aspectRatio: typeof frontmatter.aspect_ratio === "string" ? frontmatter.aspect_ratio : "2:3",
  };
}

function imageMimeType(extension: string): string {
  if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
  if (extension === "webp") return "image/webp";
  if (extension === "gif") return "image/gif";
  return "image/png";
}

function imageSize(orientation: AssetOrientation): "1024x1024" | "1536x1024" | "1024x1536" {
  if (orientation === "landscape") return "1536x1024";
  if (orientation === "square") return "1024x1024";
  return "1024x1536";
}

function isGptImageModel(model: string): boolean {
  return model.trim().toLowerCase().startsWith("gpt-image-");
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
