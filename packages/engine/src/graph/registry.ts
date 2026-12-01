import type { NarrativeArc } from "./arcs.js";
import type { CausalLink } from "./causality.js";
import type { ScenePlanItem } from "./contracts.js";
import type { NarrativeProposition } from "./knowledge.js";
import type { GraphCanonSource, GraphOutlineSource, GraphProvenance, GraphSecretSource, GraphSources, GraphTimelineSource, GraphVoiceSource } from "./model.js";
import { NARRATIVE_CAUSALITY_FILE } from "./causality.js";
import { NARRATIVE_KNOWLEDGE_FILE } from "./knowledge.js";
import type { NarrativeThread, NarrativeThreadPoint } from "./threads.js";
import type { GlossaryTerm } from "./voices.js";

/**
 * The lookups the graph's services share over one set of sources (not part of the public API): every thread, point, arc, proposition, link, term, planned
 * scene, secret and canon entry by its id, made once for a sources object and kept as long as it is.
 */

/** A scene of a chapter's plan, not necessarily written yet. */
export interface GraphPlannedScene {
  entry: GraphOutlineSource;
  item: ScenePlanItem;
  /** Its place in the plan, from 0. */
  index: number;
}

/** The lookups of one set of sources. */
export interface GraphRegistry {
  threads: Map<string, NarrativeThread>;
  /** Every record of a point by its id (more than one: a duplicate). */
  points: Map<string, Array<{ thread: NarrativeThread; point: NarrativeThreadPoint }>>;
  /** The points of other threads that a thread shares (`threads:` of the point), by the id of the thread. */
  sharedPoints: Map<string, NarrativeThreadPoint[]>;
  arcs: Map<string, NarrativeArc>;
  /** The propositions of `bible/knowledge.md`, then the ones the ledgers of the secrets give. */
  propositions: Array<{ proposition: NarrativeProposition; provenance: GraphProvenance }>;
  propositionById: Map<string, NarrativeProposition>;
  /** The links of `bible/causality.md`, then the ones the timeline events give. */
  links: Array<{ link: CausalLink; provenance: GraphProvenance }>;
  linkById: Map<string, CausalLink>;
  terms: Map<string, GlossaryTerm>;
  decisions: Set<string>;
  voices: Map<string, GraphVoiceSource>;
  planned: Map<string, GraphPlannedScene[]>;
  outlineByNumber: Map<number, GraphOutlineSource>;
  secrets: Map<string, GraphSecretSource>;
  timeline: Map<string, GraphTimelineSource>;
  /** By `<kind>:<slug>`. */
  canon: Map<string, GraphCanonSource>;
}

const registries = new WeakMap<GraphSources, GraphRegistry>();

/** The lookups of a sources object, made once and kept with it. */
export function graphRegistry(sources: GraphSources): GraphRegistry {
  const known = registries.get(sources);
  if (known) return known;
  const registry: GraphRegistry = {
    threads: new Map(),
    points: new Map(),
    sharedPoints: new Map(),
    arcs: new Map(),
    propositions: [],
    propositionById: new Map(),
    links: [],
    linkById: new Map(),
    terms: new Map(),
    decisions: new Set(sources.decisions),
    voices: new Map(),
    planned: new Map(),
    outlineByNumber: new Map(),
    secrets: new Map(),
    timeline: new Map(),
    canon: new Map(),
  };
  for (const thread of sources.threads.value.threads) {
    registry.threads.set(thread.id, thread);
    for (const point of thread.points) {
      const records = registry.points.get(point.id) ?? [];
      records.push({ thread, point });
      registry.points.set(point.id, records);
      for (const other of point.threads) {
        if (other === thread.id) continue;
        const shared = registry.sharedPoints.get(other);
        if (shared) shared.push(point);
        else registry.sharedPoints.set(other, [point]);
      }
    }
  }
  for (const arc of sources.arcs.value.arcs) registry.arcs.set(arc.id, arc);
  sources.knowledge.value.propositions.forEach((proposition, index) => registry.propositions.push({ proposition, provenance: { path: NARRATIVE_KNOWLEDGE_FILE, field: `propositions[${index}]` } }));
  for (const secret of sources.secrets) for (const proposition of secret.propositions) registry.propositions.push({ proposition, provenance: { path: secret.path, field: "ledger" } });
  for (const { proposition } of registry.propositions) if (!registry.propositionById.has(proposition.id)) registry.propositionById.set(proposition.id, proposition);
  sources.causality.value.links.forEach((link, index) => registry.links.push({ link, provenance: { path: NARRATIVE_CAUSALITY_FILE, field: `links[${index}]` } }));
  for (const event of sources.timeline) for (const link of event.links) registry.links.push({ link, provenance: { path: event.path, field: link.kind } });
  for (const { link } of registry.links) if (!registry.linkById.has(link.id)) registry.linkById.set(link.id, link);
  for (const term of sources.glossary.value.terms) registry.terms.set(term.id, term);
  for (const voice of sources.voices) registry.voices.set(voice.slug, voice);
  for (const entry of sources.outline) {
    registry.outlineByNumber.set(entry.number, entry);
    entry.scenePlan.forEach((item, index) => {
      const plans = registry.planned.get(item.id) ?? [];
      plans.push({ entry, item, index });
      registry.planned.set(item.id, plans);
    });
  }
  for (const secret of sources.secrets) registry.secrets.set(secret.slug, secret);
  for (const event of sources.timeline) registry.timeline.set(event.slug, event);
  for (const entry of sources.canon) registry.canon.set(`${entry.kind}:${entry.slug}`, entry);
  registries.set(sources, registry);
  return registry;
}
