import { isFrozenChapterErrorCode, type FrozenChapterErrorCode } from "narrarium-engine";

/**
 * Why a decision about a frozen chapter was refused, when it was: the code of the engine's `FrozenChapterError` in this browser, the same code
 * in the answer of the personal server (`ServerRequestError`). `null` for every other failure. Never throws.
 */
export function frozenErrorCode(error: unknown): FrozenChapterErrorCode | null {
  const code = error && typeof error === "object" ? (error as { code?: unknown }).code : undefined;
  return isFrozenChapterErrorCode(code) ? code : null;
}
