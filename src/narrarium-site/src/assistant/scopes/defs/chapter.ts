import { defineScope } from "../define.ts";
import type { ScopeDefinition } from "../types.ts";

/**
 * The chapter and paragraph pages. Owned by the book work package (texts: `copilotScopes.book.*`). The Copilot manages a chapter's title, summary and ghostwriter
 * through its pack (reviewed, with the frozen-chapter notice) and writes or polishes prose through the tools that own it; in a scene it keeps the scenes around it consistent.
 */
export const chapterScopes: readonly ScopeDefinition[] = [
  defineScope({
    id: "chapter",
    routes: [{ kind: "chapter" }, { kind: "chapter-workspace" }, { kind: "chapter-reader-evaluations" }, { kind: "chapter-audit" }],
    pack: "chapter",
    capabilities: [
      { id: "write-chapter", kind: "run", tools: ["generate-prose-proposal", "create-chapter"], example: true },
      { id: "add-scenes", kind: "propose", tools: ["create-paragraph"], example: true },
      { id: "edit-chapter", kind: "propose", tools: ["propose_chapter_changes"], example: true },
      { id: "resume-evaluation", kind: "run", tools: ["write-resume", "write-evaluation", "evaluate-with-readers", "ask-provocateurs", "ask-guardians"], example: true },
      { id: "where-it-stands", kind: "read", tools: ["unit-status", "read_chapter"], example: true },
      { id: "audit", kind: "run", tools: ["run-audit"], example: true },
      { id: "open-audit", kind: "read", tools: ["open-audit"] },
      { id: "read-aloud", kind: "read", tools: ["read-aloud", "repeat-strofe"], example: true },
      { id: "voice-rewrite", kind: "run", tools: ["rewrite-strofe"] },
      { id: "explain-chapter", kind: "explain", example: true },
    ],
    starters: ["write", "status", "resume", "retitle"],
    context: ["chapter", "core:book"],
  }),
  defineScope({
    id: "paragraph",
    routes: [{ kind: "paragraph" }, { kind: "paragraph-workspace" }, { kind: "paragraph-reader-evaluations" }, { kind: "paragraph-audit" }],
    pack: "chapter",
    inherits: "chapter",
    capabilities: [
      { id: "polish", kind: "run", tools: ["rewrite-current-paragraph"], example: true },
      { id: "scene-context", kind: "read", tools: ["read_paragraph_context"], example: true },
      { id: "script", kind: "run", tools: ["create-script"], example: true },
      { id: "draft", kind: "propose", tools: ["create-draft"] },
      { id: "evaluate-scene", kind: "run", tools: ["evaluate-with-readers"] },
      { id: "split", kind: "navigate", tools: ["navigate-app"] },
      { id: "delete-scene", kind: "propose", tools: ["delete-current-paragraph"] },
      { id: "explain-paragraph", kind: "explain", example: true },
    ],
    starters: ["polish", "continue", "tone", "script"],
    context: ["scene", "core:book"],
  }),
];
