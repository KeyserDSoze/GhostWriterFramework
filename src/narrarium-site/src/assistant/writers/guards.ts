import { classifyMutationIntent, mutatingToolIds, type MutationIntent } from "../mutationIntent.ts";

/**
 * The tools of the catalogue that write to the book at once, from the chat. Each one gives the author an Undo (an `undo-file-updates` action built from the
 * text the files had before) and runs only on a request that clearly asks for the change (`authorIntentGate`). A change of a frozen chapter's text is not
 * one of them: it becomes a proposal the author reviews.
 */
export const IMMEDIATE_WRITER_IDS = [
  "import-attachments", "create-chapter", "create-paragraph", "create-entity", "create-script", "create-draft", "update-plot", "write-resume",
  "write-evaluation", "evaluate-chapter-paragraphs", "create-note", "create-simulated-reader", "toggle-simulated-reader", "evaluate-with-readers",
  "summarize-reader-evaluations", "set-audit-finding-status", "deep-research",
] as const;

export type ImmediateWriterId = (typeof IMMEDIATE_WRITER_IDS)[number];

/**
 * The other tools that change the repository do not write from the chat: they propose (the author reviews and applies), ask for a confirmation, or send the
 * author to the page that does it. The tools of the three environments confirm on a card too (`ENVIRONMENT_WRITE_TOOL_IDS`).
 */
export const REVIEWED_WRITER_IDS = [
  "switch-branch", "rewrite-current-paragraph", "multi-file-edit", "edit-outline", "edit-page", "create-from-research", "create-pull-request",
  "run-audit", "update-audit", "delete-audit", "delete-current-note", "delete-current-paragraph", "delete-current-entity", "delete-reader-evaluation",
] as const;

export interface AuthorIntentGate {
  /** `true` only when the author's words clearly ask for this change. */
  allow: boolean;
  intent: MutationIntent;
  reason: "asked" | "negated" | "read-only" | "ambiguous" | "not-a-writer";
}

/**
 * The gate of every write of the chat, and what keeps a text of the repository, an attachment or a page from making a writer run: the author's own words
 * must ask for it, with a verb of the tool and not a question, a negation or a deliberation. The verbs are English and Italian: a request in any other
 * language is `ambiguous`, never `asked`, so nothing is written for it (the author is asked to repeat it with an explicit verb).
 */
export function authorIntentGate(prompt: string, toolId: string): AuthorIntentGate {
  if (!mutatingToolIds().includes(toolId)) return { allow: false, intent: "ambiguous", reason: "not-a-writer" };
  const intent = classifyMutationIntent(prompt, toolId);
  return { allow: intent === "positive", intent, reason: intent === "positive" ? "asked" : intent };
}

/** The kinds of canon the chat does not create at once: a secret and a timeline event carry the thresholds (`known_from`, `reveal_in`) of what the reader may know. */
export const REFUSED_ENTITY_KINDS = ["secret", "timeline-event"] as const;
export type RefusedEntityKind = (typeof REFUSED_ENTITY_KINDS)[number];

export function isRefusedEntityKind(kind: string | null | undefined): kind is RefusedEntityKind {
  return (REFUSED_ENTITY_KINDS as readonly string[]).includes(kind ?? "");
}

/** What the Copilot says instead of creating a secret or a timeline event, and the page of the book where the author does it. */
export function entityRefusal(kind: RefusedEntityKind, bookId: string, italian: boolean): { text: string; to: string; label: string } {
  const secret = kind === "secret";
  const to = `/app/books/${bookId}#${secret ? "secrets" : "timelines"}`;
  const text = italian
    ? secret
      ? "Non creo un segreto dalla chat: ha una soglia di rivelazione (`known_from`, `reveal_in`) che decidi tu, e nessun capitolo prima di essa deve saperlo. Non ho scritto nulla. Crealo dalla pagina del libro, nella sezione Segreti."
      : "Non creo un evento della timeline dalla chat: le sue date devono tornare con la trama. Non ho scritto nulla. Crealo dalla pagina del libro, nella sezione Timeline."
    : secret
      ? "I do not create a secret from the chat: it has a reveal threshold (`known_from`, `reveal_in`) that is yours to decide, and no earlier chapter may know it. Nothing was written. Create it from the book page, in the Secrets section."
      : "I do not create a timeline event from the chat: its dates must agree with the plot. Nothing was written. Create it from the book page, in the Timeline section.";
  return { text, to, label: italian ? (secret ? "Segreti" : "Timeline") : (secret ? "Secrets" : "Timeline") };
}
