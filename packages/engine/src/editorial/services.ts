import type { AiRequest, AiResponse } from "../ai/types.js";
import type { BookFileChange, BookStore } from "../book/store.js";
import type { EditorialContextProviders, EditorialMaterial } from "./material.js";
import type { EditorialPlannerContext } from "./planner.js";
import type { ResearchPort } from "./research.js";
import type { EditorialAuditor } from "./steps.js";
import type { EditorialRunState } from "./types.js";

/**
 * What a host lends the editorial runs the autopilot drives: its Deep Research (the browser has one; the personal server has none and says so),
 * the auditors of the book, the context the other modules know (saga, network, memory), what the planner cannot know (participants that cannot
 * be called) and the finalization of a run that ended (its candidates as drafts, and the choice when the run's policy delegates it). The engine
 * keeps one registry; a host registers once where it starts, for every book or for the books `applies` says.
 */

export interface EditorialFinalizeInput {
  store: BookStore;
  state: EditorialRunState;
  ai: (request: Omit<AiRequest, "signal">) => Promise<AiResponse>;
  now: () => Date;
  language: string;
}

export interface EditorialServices {
  research?: ResearchPort;
  auditors?: (state: EditorialRunState, material: EditorialMaterial) => ReadonlyMap<string, EditorialAuditor>;
  providers?: EditorialContextProviders;
  plannerContext?: (state: EditorialRunState, material: EditorialMaterial) => EditorialPlannerContext;
  /** Turns the result of a run that ended into its drafts (and applies it when the policy allows): the changes are committed with the run's end. */
  finalize?: (input: EditorialFinalizeInput) => Promise<{ state: EditorialRunState; changes: BookFileChange[] } | null>;
}

interface Registration {
  services: EditorialServices | ((bookId: string) => EditorialServices);
  applies?: (bookId: string) => boolean;
}

const registrations: Registration[] = [];

/**
 * Registers services for the editorial runs — an object, or a function that makes them for a book (a host whose Deep Research needs the book's
 * settings) —; returns the function that takes them away. Later registrations win, field by field.
 */
export function registerEditorialServices(services: EditorialServices | ((bookId: string) => EditorialServices), options: { applies?: (bookId: string) => boolean } = {}): () => void {
  const registration: Registration = { services, ...(options.applies ? { applies: options.applies } : {}) };
  registrations.push(registration);
  return () => {
    const index = registrations.indexOf(registration);
    if (index >= 0) registrations.splice(index, 1);
  };
}

/** The services of a book: every registration that applies to it, the later ones winning field by field. */
export function editorialServicesFor(bookId: string): EditorialServices {
  const merged: EditorialServices = {};
  for (const registration of registrations) {
    let applies = true;
    try {
      applies = registration.applies ? registration.applies(bookId) : true;
    } catch {
      applies = false;
    }
    if (!applies) continue;
    let services: EditorialServices;
    try {
      services = typeof registration.services === "function" ? registration.services(bookId) : registration.services;
    } catch {
      continue;
    }
    Object.assign(merged, Object.fromEntries(Object.entries(services).filter(([, value]) => value !== undefined)));
  }
  return merged;
}
