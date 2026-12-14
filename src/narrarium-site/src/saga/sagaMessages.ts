import { sagaMembershipProblemText } from "narrarium-engine";
import type { SagaOutcome, SagaRefusal } from "@/saga/sagaActions";
import type { SagaIssue } from "@/saga/sagaView";

/**
 * The words of the saga's operations and disagreements, in the language of the interface. A membership problem is said with the engine's own words
 * (`sagaMembershipProblemText`), after the title of the book it is about.
 */

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** Which operation an outcome is of: it decides the words of a done or a half-done one. */
export type SagaActionKind = "add" | "create" | "remove" | "repair-add" | "repair-remove" | "move" | "update" | "rename" | "manifest";

export interface SagaMessage {
  tone: "success" | "warning" | "error";
  text: string;
  /** The saga changed elsewhere: reloading shows it as it is. */
  reload?: boolean;
  /** The operation stopped half-way: running it again completes it. */
  repair?: boolean;
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function sagaRefusalText(t: Translate, refusal: SagaRefusal, title: string): string {
  switch (refusal.reason) {
    case "is-saga":
      return t("saga.page.refusal.isSaga");
    case "other-saga":
      return refusal.saga ? t("saga.page.refusal.otherSaga", { book: title, saga: refusal.saga }) : t("saga.page.refusal.otherSagaUnknown", { book: title });
    case "other-repository":
      return t("saga.page.refusal.otherRepository", { book: title });
    case "already":
      return t("saga.page.refusal.already", { book: title });
    case "book-not-here":
      return t("saga.page.refusal.bookNotHere", { book: title });
    case "book-unreadable":
      return t("saga.page.refusal.bookUnreadable", { book: title, reason: refusal.detail });
    case "manifest":
      return t("saga.page.refusal.manifest", { reason: refusal.detail });
    case "no-manifest":
      return t("saga.page.refusal.noManifest");
    case "no-title":
      return t("saga.page.refusal.noTitle");
  }
}

export function sagaOutcomeMessage(t: Translate, action: SagaActionKind, outcome: SagaOutcome): SagaMessage {
  const book = outcome.title;
  switch (outcome.status) {
    case "conflict":
      return { tone: "error", text: t("saga.page.result.conflict"), reload: true };
    case "failed":
      return { tone: "error", text: t("saga.page.result.failed", { reason: outcome.detail }) };
    case "refused":
      return { tone: "error", text: sagaRefusalText(t, outcome.refusal, book) };
    case "half-done": {
      const removing = action === "remove" || action === "repair-remove";
      if (outcome.missing === "catalog") return { tone: "warning", text: t(removing ? "saga.page.result.removedHalfCatalog" : "saga.page.result.addedHalfCatalog", { book, reason: outcome.detail }), repair: true };
      if (removing && outcome.notHere) return { tone: "warning", text: t("saga.page.result.removedNotHere", { book }) };
      return { tone: "warning", text: t(removing ? "saga.page.result.removedHalfBook" : "saga.page.result.addedHalfBook", { book, reason: outcome.detail }), repair: true };
    }
    case "done":
      switch (action) {
        case "add":
          return { tone: "success", text: t("saga.page.result.added", { book, order: outcome.order ?? "" }) };
        case "create":
          return { tone: "success", text: t("saga.page.result.bookCreated", { book }) };
        case "remove":
          return { tone: "success", text: t("saga.page.result.removed", { book }) };
        case "repair-add":
        case "repair-remove":
          return { tone: "success", text: t("saga.page.result.repaired", { book }) };
        case "move":
          return { tone: "success", text: t("saga.page.result.moved") };
        case "update":
          return { tone: "success", text: t("saga.page.result.updated", { book }) };
        case "rename":
          return outcome.warning ? { tone: "warning", text: t("saga.page.result.renamedCatalog", { reason: outcome.warning }) } : { tone: "success", text: t("saga.page.result.renamed") };
        case "manifest":
          return { tone: "success", text: t("saga.page.result.manifestCreated") };
      }
  }
}

/** An error thrown by an operation (not an outcome it returned): nothing was written. */
export function sagaErrorMessage(t: Translate, error: unknown): SagaMessage {
  return { tone: "error", text: t("saga.page.result.failed", { reason: reasonOf(error) }) };
}

/** A disagreement between the saga, a book and the library, in words. */
export function sagaIssueText(t: Translate, issue: SagaIssue, language: string): string {
  const book = issue.title ?? issue.book?.name ?? issue.problem?.book ?? "";
  if (issue.kind === "catalog_missing") return t("saga.page.issues.catalogMissing", { book });
  if (issue.kind === "catalog_stale") return t("saga.page.issues.catalogStale", { book });
  const text = issue.problem ? sagaMembershipProblemText(issue.problem, language) : "";
  return book ? t("saga.page.issues.about", { book, text }) : text;
}
