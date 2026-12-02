// ─── Deep Research – the types the pages of the app use ──────────────────────
// The research itself (providers, router, modes, archive) is the engine's (`narrarium-engine`): these are its names, and the frontmatter the page
// reads of a report (the keys of before and the v2 ones).

import type { ResearchIntent, ResearchMode, ResearchProviderUsage, ResearchSourceRecord } from "narrarium-engine";

export type { ResearchIntent, ResearchMode, ResearchProviderId, ResearchRoutableIntent } from "narrarium-engine";

// Legacy source mode kept for backward compatibility with saved research files.
export type ResearchSourceMode = "wikipedia" | "internet";
export type ResearchDepth = "low" | "medium" | "high";

/** The frontmatter of a report of `research/` as the page shows it: the keys of the reports of before, and those of the engine's schema 2. */
export interface ResearchFrontmatter {
  id?: string;
  title: string;
  createdAt: string;
  updatedAt?: string;
  query: string;
  sourceMode?: ResearchSourceMode;
  depth?: ResearchDepth;
  language?: string;
  providers?: string[];
  intents?: ResearchIntent[];
  providerUsage?: ResearchProviderUsage[];
  relatedEntityId?: string;
  relatedEntityType?: string;
  /** The cost of the research's model calls, in the currency of the settings (whatever the name of the key says). */
  costEur?: number;
  currency?: string;
  sources?: ResearchSourceRecord[];
  correlationId?: string;
  schema?: number;
  mode?: ResearchMode;
  status?: "done" | "insufficient" | "failed";
  verified?: boolean;
  researcher?: string;
  researcher_version?: number;
  researcher_name?: string;
  origin?: string;
  request_id?: string;
  run_id?: string;
  round?: number;
  scope_refs?: string[];
  reason?: string;
  questions?: string[];
  queries?: string[];
  providers_allowed?: string[];
  deepened_from?: string;
  calls?: number;
}
