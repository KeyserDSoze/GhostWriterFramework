import { abortableSleep } from "@/repository/resilientTransport";
import { assertGitHubCredential, recordGitHubCredentialAnswer } from "@/repository/githubRequest";
import { classifyRepositoryError, RepositoryError } from "@/repository/repositoryError";
import { RepositoryByteMeter, assertRepositoryAggregateBytes, assertRepositoryFileBytes, repositoryFileLimit, type RepositoryContentKind } from "@/repository/repositoryLimits";

const BLOB_BODY_ATTEMPTS = 3;

function blobUrl(owner: string, repo: string, sha: string): string {
  return `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${encodeURIComponent(sha)}`;
}

async function fetchRepositoryBlobBytesOnce(input: {
  token: string;
  owner: string;
  repo: string;
  path: string;
  sha: string;
  kind: RepositoryContentKind;
  meter: RepositoryByteMeter;
  signal?: AbortSignal;
  /** The `fetch` to ask GitHub with: a recovery gives its own, with deadlines and tries. */
  fetchImpl?: typeof fetch;
}): Promise<Uint8Array> {
  input.signal?.throwIfAborted();
  assertGitHubCredential(input.token);
  let response: Response;
  try {
    response = await (input.fetchImpl ?? fetch)(blobUrl(input.owner, input.repo, input.sha), {
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${input.token}`,
        Accept: "application/vnd.github.raw+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: input.signal,
    });
  } catch (error) {
    throw classifyRepositoryError(error, "read", input.path);
  }
  recordGitHubCredentialAnswer(input.token, response.status);
  if (!response.ok) throw classifyRepositoryError({ status: response.status, response: { status: response.status, headers: Object.fromEntries(response.headers) } }, "read", input.path);
  if ((response.headers.get("content-type") ?? "").toLowerCase().includes("application/json")) throw new RepositoryError("GitHub returned JSON instead of raw blob content.", "malformed", "read", 200);

  return readBoundedRepositoryResponse(response, input.kind, input.meter, input.signal);
}

/** A blob that was cut off on the way (a connection that dropped, a body that stopped) is asked again a bounded number of times, but only when the caller has its own transport. */
export async function fetchRepositoryBlobBytes(input: Parameters<typeof fetchRepositoryBlobBytesOnce>[0]): Promise<Uint8Array> {
  if (!input.fetchImpl) return fetchRepositoryBlobBytesOnce(input);
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fetchRepositoryBlobBytesOnce(input);
    } catch (error) {
      const kind = error instanceof RepositoryError ? error.kind : undefined;
      if (attempt >= BLOB_BODY_ATTEMPTS || (kind !== "timeout" && kind !== "network") || input.signal?.aborted) throw error;
      await abortableSleep(1_000 * attempt, input.signal);
    }
  }
}

export async function readBoundedRepositoryResponse(response: Response, kind: RepositoryContentKind, meter: RepositoryByteMeter, signal?: AbortSignal, allowedBytes = repositoryFileLimit(kind)): Promise<Uint8Array> {
  const fileLimit = allowedBytes;
  const advertised = Number(response.headers.get("content-length"));
  if (Number.isFinite(advertised) && advertised >= 0) {
    assertRepositoryFileBytes(kind, advertised, fileLimit);
    assertRepositoryAggregateBytes(meter.measuredBytes + advertised, meter.scope, meter.allowedBytes);
  }

  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    meter.add(kind, bytes.byteLength, fileLimit);
    return bytes;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let fileBytes = 0;
  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;
      fileBytes += value.byteLength;
      meter.addChunk(kind, value.byteLength, fileBytes, fileLimit);
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel(error).catch(() => undefined);
    throw error;
  }
  const bytes = new Uint8Array(fileBytes);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}
