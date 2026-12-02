import { isAutopilotRuleErrorCode, type AutopilotRuleErrorCode } from "narrarium-engine";

/**
 * Why a rule was refused, when it was: the code of the engine's `AutopilotRuleError` in this browser, the same code in the answer of the
 * personal server (`ServerRequestError`). `null` for every other failure. Never throws.
 */
export function ruleErrorCode(error: unknown): AutopilotRuleErrorCode | null {
  const code = error && typeof error === "object" ? (error as { code?: unknown }).code : undefined;
  return isAutopilotRuleErrorCode(code) ? code : null;
}
