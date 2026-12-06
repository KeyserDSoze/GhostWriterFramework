import type { HandoverConsent } from "@/autopilot/handover";

/**
 * Why something the author asked for (moving the book, starting the Director) did not go on, as far as the author can do something about it right where it stopped: the two kinds of
 * conflicts (GitHub and the server both changed files; this device and the server both changed files), a consent the server still needs, a server that is too old. Anything else is a
 * sentence (`other`). The runtime classifies the errors (`BrowserAutopilotRuntime.problemOf`); the notices and dialogs draw them, with the action next to them.
 */
export type JobProblem =
  /** `files`: how many files, when the server said. */
  | { kind: "github-conflict"; files: number | null }
  | { kind: "file-conflicts"; paths: string[] }
  | { kind: "consent"; missing: "ai" | "github" | "github-connection" }
  | { kind: "server-old" }
  | { kind: "other"; message: string };

/** What the author consented to send, from the boxes of a dialog: the same shape the move to the server takes. */
export function consentFrom(input: { ai: boolean; github: boolean; viaConnection: boolean }, githubBook: boolean): HandoverConsent {
  return {
    sendAiConfiguration: input.ai,
    sendGitHubToken: githubBook && !input.viaConnection && input.github,
    ...(githubBook && input.viaConnection ? { githubAuth: "connection" as const } : {}),
  };
}
