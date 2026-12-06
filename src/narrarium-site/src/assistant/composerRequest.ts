import type { ChatCapability } from "@/types/settings";

/**
 * A request for the Copilot made outside its panel — from the menu of a selection («Ask the Copilot about this», «Explain this», «Edit with a prompt…») —
 * that the panel takes when it opens (or at once, when it is open) and puts in its composer, for the author to complete and send: the request then goes
 * through the Copilot as any other, with its tools, their switches and their confirmations. A plain module of the Copilot's chunks, never of the shell.
 */

export interface CopilotComposerRequest {
  id: string;
  /** What the composer is filled with. */
  text: string;
  /** A routing task used for this request only, without changing later turns. */
  capability?: ChatCapability;
}

let pending: CopilotComposerRequest | null = null;
const listeners = new Set<() => void>();

/** Leaves a request for the panel (a later one replaces one it has not taken yet). */
export function requestCopilot(text: string, options: { capability?: ChatCapability } = {}): void {
  pending = { id: crypto.randomUUID(), text, ...(options.capability ? { capability: options.capability } : {}) };
  for (const listener of listeners) listener();
}

/** The request waiting, taken (the next call returns `null` until another is made). */
export function takeCopilotRequest(): CopilotComposerRequest | null {
  const request = pending;
  pending = null;
  return request;
}

/** Called each time a request is made; returns what stops it. */
export function onCopilotRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
