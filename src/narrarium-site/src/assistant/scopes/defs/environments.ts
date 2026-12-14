import { defineScope } from "../define.ts";
import type { ScopeDefinition } from "../types.ts";

/**
 * The Scripting and Writing hubs. Owned by the book work package (texts: `copilotScopes.book.*`). Everything that changes something is a tool of the
 * environments with the card the author confirms (and the cost it shows); the pack only reads where the chapters stand.
 */
export const environmentScopes: readonly ScopeDefinition[] = [
  defineScope({
    id: "scripting",
    routes: [{ kind: "book-scripting" }],
    pack: "environments",
    capabilities: [
      { id: "status", kind: "read", tools: ["read_environment_units", "unit-status"], example: true },
      { id: "script-proposals", kind: "run", tools: ["generate-script-proposal", "start-editorial-run"], example: true },
      { id: "consolidate", kind: "propose", tools: ["consolidate-units", "reopen-units"], example: true },
      { id: "instructions", kind: "propose", tools: ["set-instruction"], example: true },
      { id: "compare", kind: "read", tools: ["compare-versions"] },
      { id: "decide", kind: "propose", tools: ["decide-proposal"] },
      { id: "merge", kind: "run", tools: ["merge-versions", "regenerate-with-prompt"] },
      { id: "ask", kind: "run", tools: ["ask-readers", "ask-director"] },
      { id: "read-aloud", kind: "read", tools: ["read-aloud", "repeat-strofe"], example: true },
      { id: "voice-rewrite", kind: "run", tools: ["rewrite-strofe"] },
      { id: "explain-scripting", kind: "explain", example: true },
    ],
    starters: ["scripts", "consolidate", "status", "instruct"],
    context: ["units"],
  }),
  defineScope({
    id: "writing",
    routes: [{ kind: "book-writing" }],
    pack: "environments",
    capabilities: [
      { id: "status", kind: "read", tools: ["read_environment_units", "unit-status"], example: true },
      { id: "prose-proposals", kind: "run", tools: ["generate-prose-proposal", "start-editorial-run"], example: true },
      { id: "consolidate", kind: "propose", tools: ["consolidate-units", "reopen-units"], example: true },
      { id: "instructions", kind: "propose", tools: ["set-instruction"], example: true },
      { id: "compare", kind: "read", tools: ["compare-versions"] },
      { id: "decide", kind: "propose", tools: ["decide-proposal"] },
      { id: "merge", kind: "run", tools: ["merge-versions", "regenerate-with-prompt"] },
      { id: "ask", kind: "run", tools: ["ask-readers", "ask-director"] },
      { id: "read-aloud", kind: "read", tools: ["read-aloud", "repeat-strofe"], example: true },
      { id: "voice-rewrite", kind: "run", tools: ["rewrite-strofe"] },
      { id: "explain-writing", kind: "explain", example: true },
    ],
    starters: ["prose", "consolidate", "status", "instruct"],
    context: ["units"],
  }),
];
