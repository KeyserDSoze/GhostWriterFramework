import test from "node:test";
import assert from "node:assert/strict";
import { parseDocument, stringify } from "yaml";
import * as quality from "../dist/quality/index.js";
import { FrontmatterError } from "../dist/markdown/frontmatter.js";

// The reports of the Audit (`audit/book.md`, `audit/chapters/<chapter>/chapter.md`, `audit/chapters/<chapter>/paragraphs/<scene>.md`) are the same files the
// site writes today: the engine reads every file the site writes, writes files the site still reads, keeps the keys it does not know, and puts the findings
// of the editorial loops in the report of their target, beside those of the standalone Audit.

const {
  auditReportFileChange,
  auditReportPath,
  createQualityFinding,
  parseAuditReportFile,
  quoteAnchor,
  renderAuditReportBody,
  requireAuditReportFile,
  serializeAuditReportFile,
  transitionFinding,
  upsertLoopFindings,
} = quality;

// ─── The site's format, copied faithfully from src/narrarium-site/src/narrarium/audit.ts ─────────────────────────────────────────────────────────────

const SEVERITIES = ["critical", "high", "medium", "low", "informational"];
const CERTAINTIES = ["confirmed", "probable", "possible", "needs-context"];
const FINDING_STATUSES = ["open", "resolved", "ignored", "false-positive", "needs-review"];
const RESULTS = ["passed", "passed-with-warnings", "needs-review", "failed"];

function siteFrontmatterRecord(report) {
  const count = (severity) => report.findings.filter((finding) => finding.severity === severity).length;
  return {
    schemaVersion: report.schemaVersion,
    type: report.type,
    id: report.id,
    scope: report.scope,
    bookId: report.bookId,
    chapterId: report.chapterId,
    paragraphId: report.paragraphId,
    paragraphNum: report.paragraphNum,
    targetId: report.targetId,
    targetTitle: report.targetTitle,
    reportPath: report.reportPath,
    sourcePath: report.sourcePath,
    href: report.href,
    sourceHref: report.sourceHref,
    language: report.language,
    depth: report.depth,
    auditDepth: report.depth,
    severityThreshold: report.contextSettings.severityThreshold,
    status: report.status,
    createdAt: report.createdAt,
    updatedAt: report.updatedAt,
    sourceManifest: report.sourceManifest,
    sourceHash: report.sourceHash,
    sourceContentHash: report.sourceHash,
    sourceContentVersion: report.sourceHash,
    sourceUpdatedAt: report.updatedAt,
    gitCommit: "",
    timelineVersion: report.timelineVersion,
    secretsVersion: report.secretsVersion,
    entityContextHash: report.entityContextHash,
    contextSettings: report.contextSettings,
    strategy: report.strategy,
    passCount: report.passCount,
    chunkCount: report.chunkCount,
    maxChunkCharacters: report.maxChunkCharacters,
    routerTask: "audit",
    generationRuns: report.generationRuns,
    requestIds: report.requestIds,
    providers: report.providers,
    integrationIds: report.integrationIds,
    models: report.models,
    provider: report.providers[0] ?? "",
    model: report.models[0] ?? "",
    inputTokens: report.inputTokens,
    cachedInputTokens: report.cachedInputTokens,
    outputTokens: report.outputTokens,
    estimatedCost: report.cost,
    finalCost: report.cost,
    currency: report.currency,
    findings: report.findings,
    executiveSummary: report.executiveSummary,
    recommendedFixOrder: report.recommendedFixOrder,
    finalAssessment: report.finalAssessment,
    auditResult: report.auditResult,
    missingContext: report.missingContext,
    issueCount: report.findings.length,
    criticalCount: count("critical"),
    highCount: count("high"),
    mediumCount: count("medium"),
    lowCount: count("low"),
    informationalCount: count("informational"),
    passed: report.auditResult === "passed" || report.auditResult === "passed-with-warnings",
    stale: report.stale ?? false,
  };
}

function removeUndefined(value) {
  if (Array.isArray(value)) return value.map(removeUndefined);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined).map(([key, entry]) => [key, removeUndefined(entry)]));
}

function siteLabels(language) {
  return language.toLocaleLowerCase().startsWith("it")
    ? { summary: "Sintesi esecutiva", result: "Esito audit", critical: "Problemi critici", high: "Problemi ad alta priorita", other: "Altri problemi", categories: "Sezioni per categoria", missing: "Contesto mancante/insufficiente", fixOrder: "Ordine di correzione consigliato", assessment: "Valutazione finale", none: "Nessuno.", strategy: "Strategia", passes: "passaggi" }
    : { summary: "Executive Summary", result: "Audit Result", critical: "Critical Issues", high: "High Priority Issues", other: "Other Issues", categories: "Category Sections", missing: "Missing/Insufficient Context", fixOrder: "Recommended Fix Order", assessment: "Final Assessment", none: "None.", strategy: "Strategy", passes: "passes" };
}

const CATEGORY_LABELS = {
  en: { timeline: "Timeline Findings", secret: "Secret Findings", character: "Character Findings", "character-voice": "Character Voice Findings", "character-knowledge": "Character Knowledge Findings", relationship: "Relationship Findings", location: "Location Findings", item: "Item Findings", faction: "Faction Findings", worldbuilding: "Worldbuilding", plot: "Plot Findings", "spatial-continuity": "Spatial Continuity Findings", "narrative-continuity": "Narrative Continuity Findings", "point-of-view": "Point of View Findings", "writing-style": "Style and Voice Findings", terminology: "Terminology Findings", metadata: "Metadata Findings", "missing-information": "Missing Information", "punctuation-consistency": "Punctuation Consistency Findings", other: "Other" },
  it: { timeline: "Finding Timeline", secret: "Finding Segreti", character: "Finding Personaggi", "character-voice": "Finding Voce dei personaggi", "character-knowledge": "Finding Conoscenze dei personaggi", relationship: "Finding Relazioni", location: "Finding Luoghi", item: "Finding Oggetti", faction: "Finding Fazioni", worldbuilding: "Worldbuilding", plot: "Finding Trama", "spatial-continuity": "Finding Continuita spaziale", "narrative-continuity": "Finding Continuita narrativa", "point-of-view": "Finding Punto di vista", "writing-style": "Finding Stile e voce", terminology: "Finding Terminologia", metadata: "Finding Metadati", "missing-information": "Informazioni mancanti", "punctuation-consistency": "Finding Coerenza della punteggiatura", other: "Altro" },
};

function siteCategoryLabel(category, language) {
  const locale = language.toLocaleLowerCase().startsWith("it") ? "it" : "en";
  return category in CATEGORY_LABELS[locale] ? CATEGORY_LABELS[locale][category] : category;
}

const summaryLine = (finding) => `- **${finding.severity} / ${finding.certainty}** [${finding.structuredSourceRef.path}] ${finding.description}`;

function findingDetail(finding) {
  return [
    `#### ${finding.description}`,
    `- ID: \`${finding.id}\``,
    `- Severity: ${finding.severity}`,
    `- Certainty: ${finding.certainty}`,
    `- Status: ${finding.status}`,
    `- Source: \`${finding.structuredSourceRef.path}\`${finding.structuredSourceRef.heading ? ` / ${finding.structuredSourceRef.heading}` : ""}`,
    `\n**Evidence**\n\n${finding.evidence}`,
    finding.conflictExplanation ? `\n**Conflict**\n\n${finding.conflictExplanation}` : "",
    finding.correctionSuggestion ? `\n**Correction suggestion**\n\n${finding.correctionSuggestion}` : "",
    finding.authorNote ? `\n**Author note**\n\n${finding.authorNote}` : "",
  ].filter(Boolean).join("\n");
}

function siteRenderAuditBody(report) {
  const labels = siteLabels(report.language);
  const critical = report.findings.filter((finding) => finding.severity === "critical");
  const high = report.findings.filter((finding) => finding.severity === "high");
  const other = report.findings.filter((finding) => finding.severity !== "critical" && finding.severity !== "high");
  const categories = [...new Set(report.findings.map((finding) => finding.category))];
  const list = (findings) => (findings.length ? findings.map(summaryLine).join("\n") : labels.none);
  return [
    "# Audit",
    `\n## ${labels.summary}\n\n${report.executiveSummary || labels.none}`,
    `\n## ${labels.result}\n\n**${report.auditResult}**\n\n${labels.strategy}: ${report.strategy}; ${report.passCount} ${labels.passes}; ${report.chunkCount} chunks.`,
    `\n## ${labels.critical}\n\n${list(critical)}`,
    `\n## ${labels.high}\n\n${list(high)}`,
    `\n## ${labels.other}\n\n${list(other)}`,
    `\n## ${labels.categories}\n\n${categories.length ? categories.map((category) => `### ${siteCategoryLabel(category, report.language)}\n\n${report.findings.filter((finding) => finding.category === category).map(findingDetail).join("\n\n")}`).join("\n\n") : labels.none}`,
    `\n## ${labels.missing}\n\n${report.missingContext.length ? report.missingContext.map((entry) => `- ${entry}`).join("\n") : labels.none}`,
    `\n## ${labels.fixOrder}\n\n${report.recommendedFixOrder.length ? report.recommendedFixOrder.map((entry, index) => `${index + 1}. ${entry}`).join("\n") : labels.none}`,
    `\n## ${labels.assessment}\n\n${report.finalAssessment || labels.none}`,
  ].join("\n").trim() + "\n";
}

const siteSerializeAuditReport = (report) => `---\n${stringify(removeUndefined(siteFrontmatterRecord(report))).trimEnd()}\n---\n\n${siteRenderAuditBody(report).trim()}\n`;

function siteParseMarkdownDocument(raw) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  return match ? { frontmatter: record(parseDocument(match[1]).toJSON()), body: match[2] } : { frontmatter: {}, body: raw };
}

/** What `runAudit` and `updateAuditFinding` commit: the generated frontmatter merged over the existing one (`mergeManagedFrontmatter`). */
function siteWrite(report, existing) {
  const generated = siteParseMarkdownDocument(siteSerializeAuditReport(report));
  const existingFrontmatter = existing ? siteParseMarkdownDocument(existing).frontmatter : {};
  const managedKeys = Object.keys(generated.frontmatter);
  const preserved = Object.fromEntries(Object.entries(existingFrontmatter).filter(([key]) => !managedKeys.includes(key)));
  return `---\n${stringify({ ...preserved, ...generated.frontmatter }).trimEnd()}\n---\n\n${generated.body.replace(/^\n+/, "")}`;
}

function record(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
const normalizedText = (value) => String(value ?? "").trim();
function normalizedEnum(value, allowed, fallback) {
  const normalized = String(value ?? "").trim().toLocaleLowerCase().replace(/[ _]+/g, "-");
  return allowed.includes(normalized) ? normalized : fallback;
}
const stringArray = (value) => (Array.isArray(value) ? value.map(String).filter(Boolean) : []);

function siteParseFinding(value, fallbackBookId) {
  const entry = record(value);
  const id = normalizedText(entry.id);
  if (!id) return null;
  const position = record(entry.position);
  const source = record(entry.structuredSourceRef);
  const sourcePath = normalizedText(source.path || position.sourcePath);
  return {
    id,
    stableKey: normalizedText(entry.stableKey) || id,
    category: normalizedText(entry.category) || "other",
    severity: normalizedEnum(entry.severity, SEVERITIES, "medium"),
    certainty: normalizedEnum(entry.certainty, CERTAINTIES, "possible"),
    status: normalizedEnum(entry.status, FINDING_STATUSES, "open"),
    position: {
      bookId: normalizedText(position.bookId) || fallbackBookId,
      chapterId: normalizedText(position.chapterId) || undefined,
      paragraphId: normalizedText(position.paragraphId) || undefined,
      textOffset: typeof position.textOffset === "number" ? position.textOffset : undefined,
      excerpt: normalizedText(position.excerpt) || undefined,
      heading: normalizedText(position.heading) || undefined,
      sourcePath,
    },
    description: normalizedText(entry.description),
    evidence: normalizedText(entry.evidence),
    structuredSourceRef: {
      path: sourcePath,
      chapterId: normalizedText(source.chapterId) || undefined,
      paragraphId: normalizedText(source.paragraphId) || undefined,
      heading: normalizedText(source.heading) || undefined,
      textOffset: typeof source.textOffset === "number" ? source.textOffset : undefined,
    },
    conflictExplanation: normalizedText(entry.conflictExplanation),
    correctionSuggestion: normalizedText(entry.correctionSuggestion),
    authorNote: normalizedText(entry.authorNote),
    createdAt: normalizedText(entry.createdAt),
    updatedAt: normalizedText(entry.updatedAt),
  };
}

/** The site's `parseAuditReport`, but for `contextSettings`, which it resolves against the settings of the book (here: as written). */
function siteParseAuditReport(path, raw) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!match) return null;
  const frontmatter = record(parseDocument(match[1]).toJSON());
  if (frontmatter.type !== "audit") return null;
  const bookId = normalizedText(frontmatter.bookId);
  const findings = Array.isArray(frontmatter.findings) ? frontmatter.findings.map((entry) => siteParseFinding(entry, bookId)).filter(Boolean) : [];
  const generationRuns = Array.isArray(frontmatter.generationRuns) ? frontmatter.generationRuns.map(record).filter((entry) => normalizedText(entry.requestId)) : [];
  const result = normalizedText(frontmatter.auditResult).toLocaleLowerCase().replace(/[ _]+/g, "-");
  return {
    schemaVersion: Number(frontmatter.schemaVersion ?? 1),
    type: "audit",
    id: normalizedText(frontmatter.id) || path,
    scope: normalizedEnum(frontmatter.scope, ["book", "chapter", "paragraph"], "book"),
    bookId,
    chapterId: normalizedText(frontmatter.chapterId) || undefined,
    paragraphId: normalizedText(frontmatter.paragraphId) || undefined,
    paragraphNum: normalizedText(frontmatter.paragraphNum) || undefined,
    targetId: normalizedText(frontmatter.targetId),
    targetTitle: normalizedText(frontmatter.targetTitle),
    reportPath: normalizedText(frontmatter.reportPath) || path,
    sourcePath: normalizedText(frontmatter.sourcePath),
    href: normalizedText(frontmatter.href),
    sourceHref: normalizedText(frontmatter.sourceHref),
    language: normalizedText(frontmatter.language) || "en",
    depth: normalizedEnum(frontmatter.depth, ["quick", "standard", "deep"], "standard"),
    status: "completed",
    createdAt: normalizedText(frontmatter.createdAt),
    updatedAt: normalizedText(frontmatter.updatedAt),
    sourceManifest: Array.isArray(frontmatter.sourceManifest) ? frontmatter.sourceManifest.map(record).map((entry) => ({ path: normalizedText(entry.path), hash: normalizedText(entry.hash), role: normalizedText(entry.role) })).filter((entry) => entry.path && entry.hash) : [],
    sourceHash: normalizedText(frontmatter.sourceHash),
    timelineVersion: normalizedText(frontmatter.timelineVersion),
    secretsVersion: normalizedText(frontmatter.secretsVersion),
    entityContextHash: normalizedText(frontmatter.entityContextHash),
    contextSettings: record(frontmatter.contextSettings),
    strategy: "hierarchical-complete-coverage",
    passCount: Number(frontmatter.passCount ?? generationRuns.length),
    chunkCount: Number(frontmatter.chunkCount ?? 0),
    maxChunkCharacters: Number(frontmatter.maxChunkCharacters ?? 45000),
    generationRuns,
    requestIds: stringArray(frontmatter.requestIds),
    providers: stringArray(frontmatter.providers),
    integrationIds: stringArray(frontmatter.integrationIds),
    models: stringArray(frontmatter.models),
    inputTokens: Number(frontmatter.inputTokens ?? 0),
    cachedInputTokens: Number(frontmatter.cachedInputTokens ?? 0),
    outputTokens: Number(frontmatter.outputTokens ?? 0),
    cost: typeof frontmatter.finalCost === "number" ? frontmatter.finalCost : typeof frontmatter.estimatedCost === "number" ? frontmatter.estimatedCost : undefined,
    currency: normalizedText(frontmatter.currency) || undefined,
    findings,
    executiveSummary: normalizedText(frontmatter.executiveSummary),
    recommendedFixOrder: stringArray(frontmatter.recommendedFixOrder),
    finalAssessment: normalizedText(frontmatter.finalAssessment),
    auditResult: RESULTS.includes(result) ? result : findings.length ? "needs-review" : "passed",
    missingContext: stringArray(frontmatter.missingContext),
    body: match[2].trim(),
  };
}

// ─── A report as the site writes it ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const PATH = "audit/chapters/001-the-gate/chapter.md";
const SCENE = "chapters/001-the-gate/002-the-night.md";
const SETTINGS = { enabled: true, reportLanguage: "book", defaultDepth: "standard", severityThreshold: "low", includeTimeline: true, includeSecrets: true, includeCharacters: true, includeLocations: true, includeItems: true, includeFactions: true, includeGhostwriter: true, includeSummary: true, includePreviousContext: true, includeNextContext: true, generateFixSuggestions: true, maxFindings: 50, customPrompt: "" };

function siteFinding(id, status, overrides = {}) {
  return {
    id,
    stableKey: `key-${id}`,
    category: "timeline",
    severity: "high",
    certainty: "probable",
    status,
    position: { bookId: "book-1", chapterId: "001-the-gate", paragraphId: undefined, textOffset: 120, excerpt: "the third night", heading: undefined, sourcePath: SCENE },
    description: `The third night contradicts the timeline (${id}).`,
    evidence: "«the third night» while the timeline says two nights.",
    structuredSourceRef: { path: SCENE, chapterId: "001-the-gate", paragraphId: undefined, heading: undefined, textOffset: 120 },
    conflictExplanation: "The departure is on the second night.",
    correctionSuggestion: "Write «the second night».",
    authorNote: "",
    createdAt: "2026-11-20T10:00:00.000Z",
    updatedAt: "2026-11-20T10:00:00.000Z",
    ...overrides,
  };
}

const SITE_REPORT = {
  schemaVersion: 1,
  type: "audit",
  id: "audit:chapter:001-the-gate",
  scope: "chapter",
  bookId: "book-1",
  chapterId: "001-the-gate",
  paragraphId: undefined,
  paragraphNum: undefined,
  targetId: "chapter:001-the-gate",
  targetTitle: "The Gate",
  reportPath: PATH,
  sourcePath: "chapters/001-the-gate/chapter.md",
  href: "/app/books/book-1/chapters/001-the-gate/audit",
  sourceHref: "/app/books/book-1/chapters/001-the-gate",
  language: "en",
  depth: "standard",
  status: "completed",
  createdAt: "2026-11-20T10:00:00.000Z",
  updatedAt: "2026-11-21T09:30:00.000Z",
  sourceManifest: [{ path: "chapters/001-the-gate/chapter.md", hash: "aaa111", role: "chapter" }, { path: SCENE, hash: "bbb222", role: "paragraph" }],
  sourceHash: "abc123",
  timelineVersion: "t1",
  secretsVersion: "s1",
  entityContextHash: "e1",
  contextSettings: SETTINGS,
  strategy: "hierarchical-complete-coverage",
  passCount: 2,
  chunkCount: 1,
  maxChunkCharacters: 45000,
  generationRuns: [{ requestId: "req-1", task: "audit", provider: "openai", integrationId: "int-1", model: "gpt-x", inputTokens: 1000, cachedInputTokens: 0, outputTokens: 200, cost: 0.012, currency: "USD" }],
  requestIds: ["req-1"],
  providers: ["openai"],
  integrationIds: ["int-1"],
  models: ["gpt-x"],
  inputTokens: 1000,
  cachedInputTokens: 0,
  outputTokens: 200,
  cost: 0.012,
  currency: "USD",
  findings: [
    siteFinding("audit-0001", "open"),
    siteFinding("audit-0002", "resolved"),
    siteFinding("audit-0003", "ignored", { authorNote: "The narrator miscounts on purpose." }),
    siteFinding("audit-0004", "false-positive", { severity: "low" }),
    siteFinding("audit-0005", "needs-review", { severity: "critical", category: "secret", description: "The wreck is named too early." }),
  ],
  executiveSummary: "Two chronology problems and one early reveal.",
  recommendedFixOrder: ["Fix the night count.", "Hide the wreck."],
  finalAssessment: "Needs a pass on chronology.",
  auditResult: "failed",
  missingContext: ["timelines/events/departure.md: not found"],
  body: "",
  stale: false,
  currentSourceHash: "abc123",
};

const FIXTURE = siteWrite(SITE_REPORT, "---\ntype: audit\nmy_key: kept by the engine\nreview:\n  by: Anna\n---\n\nAn old body.\n");

test("a report the site wrote is read: every field, the statuses of the site mapped, the keys the engine does not know kept", () => {
  assert.match(FIXTURE, /^---\nmy_key: kept by the engine\nreview:\n  by: Anna\nschemaVersion: 1\ntype: audit\n/, "the site keeps the author's keys first");
  const { value, problems } = parseAuditReportFile(PATH, FIXTURE);
  assert.deepEqual(problems, []);
  assert.equal(value.type, "audit");
  assert.equal(value.scope, "chapter");
  assert.equal(value.targetId, "chapter:001-the-gate");
  assert.equal(value.reportPath, PATH);
  assert.equal(value.cost, 0.012);
  assert.deepEqual(value.sourceManifest, SITE_REPORT.sourceManifest);
  assert.deepEqual(value.contextSettings, SETTINGS);
  assert.deepEqual(value.generationRuns, SITE_REPORT.generationRuns);
  assert.equal(value.auditResult, "failed");
  assert.deepEqual(value.missingContext, SITE_REPORT.missingContext);
  assert.deepEqual(value.extra, { my_key: "kept by the engine", review: { by: "Anna" } });
  assert.deepEqual(value.findings.map((finding) => [finding.id, finding.status, finding.needsReview ?? false]), [
    ["audit-0001", "open", false],
    ["audit-0002", "resolved", false],
    ["audit-0003", "dismissed", false],
    ["audit-0004", "false_positive", false],
    ["audit-0005", "open", true],
  ]);
  const [first] = value.findings;
  assert.equal(first.stableKey, "key-audit-0001");
  assert.deepEqual(first.position, { bookId: "book-1", chapterId: "001-the-gate", textOffset: 120, excerpt: "the third night", sourcePath: SCENE });
  assert.deepEqual(first.structuredSourceRef, { path: SCENE, chapterId: "001-the-gate", textOffset: 120 });
  assert.equal(first.kind, "semantic");
  assert.deepEqual(first.origin, { kind: "audit" });
  assert.deepEqual(first.history, []);
  assert.equal(value.findings[2].authorNote, "The narrator miscounts on purpose.");
  assert.equal(renderAuditReportBody(value), siteRenderAuditBody(SITE_REPORT), "the body the site writes");
});

test("written back, a report of the site is the file it was, byte for byte; and the site still reads what the engine writes", () => {
  const { value } = parseAuditReportFile(PATH, FIXTURE);
  assert.equal(serializeAuditReportFile(value), FIXTURE, "nothing lost, nothing added");

  const scene = "The third night came. Mara counted the boats.";
  const target = { bookId: "book-1", chapterId: "001-the-gate", sourcePath: SCENE, hash: "h0" };
  const anchor = quoteAnchor(scene, "The third night came.").anchor;
  const made = (overrides) => createQualityFinding({ category: "timeline", severity: "medium", certainty: "probable", description: "Loop finding.", evidence: "The night.", target, auditor: { id: "auditor:timeline-causality-keeper", version: 1 }, origin: { kind: "loop", runId: "run-3", round: 1 }, ...overrides }, "2026-12-01T10:00:00.000Z");
  const accepted = transitionFinding(made({ description: "Accepted.", anchor }), "accepted", { by: "director", at: "2026-12-01T10:05:00.000Z" }).finding;
  const pending = transitionFinding(made({ description: "Pending." }), "fixed_pending_verification", { by: "agent", at: "2026-12-01T10:06:00.000Z" }).finding;
  const claimed = transitionFinding(made({ description: "Verified." }), "fixed_pending_verification", { by: "agent", at: "2026-12-01T10:06:00.000Z" }).finding;
  const verified = transitionFinding(claimed, "verified", { by: "auditor", at: "2026-12-01T10:07:00.000Z", currentTextHash: "h1", verification: { at: "2026-12-01T10:07:00.000Z", by: "auditor", result: "verified", textHash: "h1" } }).finding;
  const intentional = transitionFinding(made({ description: "Intentional.", kind: "style" }), "intentional", { by: "author", at: "2026-12-01T10:08:00.000Z", reason: "The voice." }).finding;
  const engineReport = { ...value, findings: [...value.findings, accepted, pending, verified, intentional] };
  const written = serializeAuditReportFile(engineReport);
  assert.match(written, /^---\nmy_key: kept by the engine\n/, "the author's keys stay");

  const site = siteParseAuditReport(PATH, written);
  assert.deepEqual(site.findings.map((finding) => finding.status), ["open", "resolved", "ignored", "false-positive", "needs-review", "open", "needs-review", "resolved", "ignored"]);
  assert.deepEqual(site.findings.slice(5).map((finding) => finding.description), ["Accepted.", "Pending.", "Verified.", "Intentional."]);
  assert.equal(site.findings[5].position.textOffset, 0);
  assert.equal(site.findings[5].structuredSourceRef.path, SCENE);

  const back = parseAuditReportFile(PATH, written);
  assert.deepEqual(back.problems, []);
  assert.deepEqual(back.value.findings.map((finding) => finding.status), engineReport.findings.map((finding) => finding.status));
  for (let index = 5; index < engineReport.findings.length; index += 1) {
    const [read, original] = [back.value.findings[index], engineReport.findings[index]];
    for (const key of ["id", "anchor", "auditor", "criteria", "kind", "targetHash", "origin", "history", "verification", "sources", "graphRefs"]) assert.deepEqual(read[key], original[key], `${index} ${key}`);
  }
  assert.equal(serializeAuditReportFile(back.value), written, "the engine's own file round-trips too");

  // What the site writes back after a change of its own loses the new fields but never the findings: their statuses are the site's.
  const afterSite = siteWrite({ ...site, findings: site.findings.map((finding, index) => (index === 0 ? { ...finding, status: "ignored" } : finding)) }, written);
  const reread = parseAuditReportFile(PATH, afterSite);
  assert.deepEqual(reread.problems, []);
  assert.deepEqual(reread.value.findings.map((finding) => finding.status), ["dismissed", "resolved", "dismissed", "false_positive", "open", "open", "open", "resolved", "dismissed"]);
  assert.deepEqual(reread.value.extra, value.extra);
});

test("what cannot be read is said and kept: an entry without an id is written back as it was, and a file whose YAML cannot be read is refused", () => {
  const withOdd = FIXTURE.replace("findings:\n", "findings:\n  - description: An entry without an id.\n    status: open\n");
  const reading = parseAuditReportFile(PATH, withOdd);
  assert.equal(reading.value.findings.length, 5);
  assert.deepEqual(reading.value.unreadableFindings, [{ description: "An entry without an id.", status: "open" }]);
  assert.ok(reading.problems.some((problem) => /without an id/.test(problem)));
  assert.match(serializeAuditReportFile(reading.value), /- description: An entry without an id\.\n {4}status: open\n/);
  assert.throws(() => requireAuditReportFile(PATH, withOdd), FrontmatterError);
  const unknownStatus = FIXTURE.replace("status: resolved", "status: archived");
  const unknown = parseAuditReportFile(PATH, unknownStatus);
  assert.equal(unknown.value.findings[1].status, "open");
  assert.ok(unknown.problems.some((problem) => /archived/.test(problem)));
  assert.match(serializeAuditReportFile(unknown.value), /status: archived/, "a status of a newer app is written back as it was");

  const broken = "---\ntype: audit\nfindings: [\n---\n\nBody\n";
  const reading2 = parseAuditReportFile(PATH, broken);
  assert.equal(reading2.value, null);
  assert.match(reading2.problems.join(" "), /YAML/);
  assert.throws(() => requireAuditReportFile(PATH, broken), /Correct the frontmatter of audit\/chapters\/001-the-gate\/chapter\.md/);
  assert.equal(parseAuditReportFile(PATH, "---\ntype: note\n---\n").value, null);
  assert.equal(parseAuditReportFile(PATH, "plain text").value, null);
  assert.deepEqual(requireAuditReportFile(PATH, FIXTURE).findings.length, 5);
});

test("the paths of the reports are the site's, and an unsafe target is refused", () => {
  assert.equal(auditReportPath({ scope: "book" }), "audit/book.md");
  assert.equal(auditReportPath({ scope: "chapter", chapterId: "001-the-gate" }), "audit/chapters/001-the-gate/chapter.md");
  assert.equal(auditReportPath({ scope: "paragraph", chapterId: "001-the-gate", paragraphId: "002-the-night" }), "audit/chapters/001-the-gate/paragraphs/002-the-night.md");
  for (const target of [{ scope: "chapter" }, { scope: "chapter", chapterId: "../x" }, { scope: "paragraph", chapterId: "001", paragraphId: "a/b" }, { scope: "paragraph", chapterId: "001" }, { scope: "galaxy" }, { scope: "chapter", chapterId: ".git" }]) {
    assert.equal(auditReportPath(target), null, JSON.stringify(target));
  }
});

test("loop findings go into the report of their target, beside the standalone ones: decisions stay, duplicates merge, and the site reads the file", () => {
  const report = requireAuditReportFile(PATH, FIXTURE);
  const target = { scope: "chapter", bookId: "book-1", chapterId: "001-the-gate", title: "The Gate", sourcePath: "chapters/001-the-gate/chapter.md", language: "en" };
  const now = "2026-12-01T12:00:00.000Z";
  const loopTarget = { bookId: "book-1", chapterId: "001-the-gate", sourcePath: SCENE, hash: "h0" };
  const ignored = report.findings[2];
  const again = createQualityFinding({ category: ignored.category, severity: "high", description: ignored.description, evidence: ignored.evidence, target: loopTarget, auditor: { id: "auditor:timeline-causality-keeper", version: 1 } }, now);
  const fresh = createQualityFinding({ category: "plot", severity: "medium", description: "The boats are never paid off.", evidence: "Mara counted the boats.", target: loopTarget, auditor: { id: "auditor:plot-keeper", version: 1 } }, now);
  const twin = createQualityFinding({ category: "plot", severity: "high", description: "The boats are never paid off.", evidence: "Mara counted the boats.", target: loopTarget, auditor: { id: "auditor:continuity-keeper", version: 1 } }, now);
  const origin = { kind: "loop", runId: "run-9", round: 2 };
  const updated = upsertLoopFindings(report, target, [again, fresh, twin], origin, now);
  assert.equal(updated.findings.length, 6, "one list: five of the Audit, one new of the loop");
  assert.equal(updated.findings[2].status, "dismissed", "the author's decision stands");
  assert.equal(updated.findings[2].authorNote, "The narrator miscounts on purpose.");
  const added = updated.findings[5];
  assert.deepEqual(added.origin, origin);
  assert.equal(added.severity, "high");
  assert.deepEqual(added.cluster.map((member) => member.auditor), ["auditor:plot-keeper", "auditor:continuity-keeper"]);
  assert.equal(updated.updatedAt, now);
  assert.equal(updated.createdAt, report.createdAt);
  assert.equal(updated.auditResult, "failed", "the critical finding of the Audit is still open");
  assert.equal(report.findings.length, 5, "the report given is not changed");
  const site = siteParseAuditReport(PATH, serializeAuditReportFile(updated));
  assert.equal(site.findings.length, 6);
  assert.equal(site.findings[5].description, "The boats are never paid off.");

  const created = upsertLoopFindings(null, { scope: "paragraph", bookId: "book-1", chapterId: "001-the-gate", paragraphId: "002-the-night", title: "The Night", sourcePath: SCENE, language: "it" }, [fresh], origin, now);
  assert.equal(created.reportPath, "audit/chapters/001-the-gate/paragraphs/002-the-night.md");
  assert.equal(created.targetId, "paragraph:001-the-gate:002-the-night");
  assert.equal(created.id, "audit:paragraph:001-the-gate:002-the-night");
  assert.equal(created.scope, "paragraph");
  assert.equal(created.language, "it");
  assert.equal(created.auditResult, "needs-review");
  assert.equal(created.createdAt, now);
  const text = serializeAuditReportFile(created);
  assert.match(text, /## Sintesi esecutiva/);
  const siteCreated = siteParseAuditReport(created.reportPath, text);
  assert.equal(siteCreated.targetId, "paragraph:001-the-gate:002-the-night");
  assert.equal(siteCreated.findings[0].status, "open");
  assert.deepEqual(parseAuditReportFile(created.reportPath, text).problems, []);
  assert.deepEqual(auditReportFileChange(created, "hash-1"), { path: created.reportPath, content: text, expectedHash: "hash-1" });
  assert.deepEqual(auditReportFileChange(created, null), { path: created.reportPath, content: text, expectedHash: null });
  assert.throws(() => upsertLoopFindings(report, { ...target, chapterId: "002-other" }, [fresh], origin, now), /another target/);
  assert.throws(() => upsertLoopFindings(null, { ...target, chapterId: "../x" }, [fresh], origin, now), /unsafe/i);
});
