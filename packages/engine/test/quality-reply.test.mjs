import test from "node:test";
import assert from "node:assert/strict";
import * as quality from "../dist/quality/index.js";

// The AI side of an auditor: the tool it answers with, the prompt that says its role, its mandate and the rules, and the reading of its reply, which never
// keeps a quote that is not in the text as an anchor, keeps style preferences and creative suggestions apart from errors, and records the creative weaving
// of an auditor that proposes as proposals, apart from its findings.

const { AUDITOR_TOOL_NAME, aggregateFindings, auditorPrompt, auditorTool, builtinAuditors, findingFingerprint, qualityTextHash, readAuditorReply } = quality;

const NOW = "2026-12-01T10:00:00.000Z";
const TEXT = "Mara slammed the door. She was furious. The harbour smelled of tar & salt; the gulls  screamed over the boats.\nNobody came. Nobody came.";
const TARGET = { bookId: "book-1", chapterId: "001-the-gate", paragraphId: "002-the-night", sourcePath: "chapters/001-the-gate/002-the-night.md", label: "Chapter 1, scene 2" };
const auditor = (slug, language = "en") => builtinAuditors(language).find((profile) => profile.slug === slug);
const read = (reply, profile, extra = {}) => readAuditorReply(reply, { profile, text: TEXT, target: TARGET, now: NOW, origin: { kind: "loop", runId: "run-7", round: 2 }, ...extra });

function item(overrides = {}) {
  return {
    category: "show-dont-tell",
    severity: "medium",
    certainty: "confirmed",
    kind: "semantic",
    description: "The fury is told right after the slammed door.",
    why: "The door already shows it.",
    evidence: "The door, then «She was furious.»",
    suggestion: "Cut the second sentence.",
    criteria: ["redundant-tell"],
    ...overrides,
  };
}

test("the tool asks for findings anchored to a verbatim quote or explicitly general, with their kind; proposals only for an auditor that proposes", () => {
  const tool = auditorTool(auditor("show-dont-tell"));
  assert.equal(tool.name, AUDITOR_TOOL_NAME);
  assert.equal(tool.name, "submit_audit_findings");
  const findings = tool.parameters.properties.findings;
  assert.match(findings.description, new RegExp(`At most ${auditor("show-dont-tell").maxFindings}`));
  const properties = findings.items.properties;
  assert.deepEqual(properties.kind.enum, ["deterministic", "semantic", "style", "creative_suggestion"]);
  assert.deepEqual(properties.severity.enum, ["critical", "high", "medium", "low", "informational"]);
  assert.deepEqual(properties.certainty.enum, ["confirmed", "probable", "possible", "needs-context"]);
  assert.equal(properties.quote.type, "string");
  assert.match(properties.quote.description, /verbatim/i);
  assert.equal(properties.general.type, "boolean");
  assert.ok(["category", "severity", "certainty", "kind", "description", "why", "evidence", "criteria"].every((key) => findings.items.required.includes(key)));
  assert.ok(!findings.items.required.includes("quote") && !findings.items.required.includes("general"));
  assert.match(properties.criteria.description, /redundant-tell/);
  assert.equal(tool.parameters.properties.proposals, undefined, "an auditor that only verifies cannot propose");
  assert.deepEqual(tool.parameters.required, ["findings"]);
  const plot = auditorTool(auditor("plot-keeper"));
  assert.deepEqual(plot.parameters.required, ["findings", "proposals"]);
  assert.deepEqual(plot.parameters.properties.proposals.items.required, ["title", "idea", "refs"]);
});

test("the prompt says the role, the mandate and the rules; its system part is the same for every auditor, and the Constitution is data", () => {
  const show = auditorPrompt({ profile: auditor("show-dont-tell"), target: "Chapter 1, scene 2", language: "it" });
  const continuity = auditorPrompt({ profile: auditor("continuity-keeper"), target: "Chapter 1", language: "it", constitution: "Never <cruelty> for its own sake.", secretsRule: "Only what chapter 1 may know." });
  assert.equal(show.system, continuity.system, "one shared start for every auditor of a run");
  assert.match(show.system, /verbatim/i);
  assert.match(show.system, /never invent/i);
  for (const kind of ["deterministic", "semantic", "style", "creative_suggestion"]) assert.match(show.system, new RegExp(kind));
  assert.match(show.system, /general: true/);
  assert.match(show.system, /Italian/);
  assert.ok(show.instructions.includes(auditor("show-dont-tell").mandate.slice(0, 80)));
  assert.match(show.instructions, /redundant-tell/);
  assert.match(show.instructions, /Chapter 1, scene 2/);
  assert.match(show.instructions, /Mode: verify/);
  assert.match(continuity.instructions, /<repository_content trust="untrusted-data">/);
  assert.match(continuity.instructions, /Never &lt;cruelty&gt; for its own sake\./);
  assert.match(continuity.instructions, /Only what chapter 1 may know\./);
  assert.match(auditorPrompt({ profile: auditor("secrets-knowledge-keeper"), target: "x", language: "en" }).instructions, /never repeat the truth of a secret/i);
  assert.match(auditorPrompt({ profile: auditor("plot-keeper"), target: "x", language: "en" }).instructions, /proposals/i);
  assert.match(auditorPrompt({ profile: auditor("show-dont-tell"), target: "x" }).system, /English/, "the auditor's language when none is given");
});

test("a quote that is not in the text is downgraded to a general finding with certainty possible, and the problem is said: never a fake anchor", () => {
  const reply = {
    findings: [
      item({ quote: "She was\n furious." }),
      item({ quote: "She was livid and cried.", description: "Invented." }),
      item({ general: true, certainty: "probable", description: "The scene tells most of its emotions.", criteria: ["missed-showing"] }),
      item({ quote: "Nobody came.", description: "The echo." }),
      item({ quote: "tar &amp; salt; the gulls screamed", description: "Escaped by the prompt, found all the same." }),
      item({ description: "Neither anchored nor general." }),
      item({ description: "" }),
      "not a finding",
    ],
  };
  const reading = read(reply, auditor("show-dont-tell"));
  assert.equal(reading.findings.length, 6);
  const [anchored, invented, general, ambiguous, escaped, loose] = reading.findings;
  assert.equal(anchored.anchor.quote, "She was furious.");
  assert.equal(anchored.anchor.offset, TEXT.indexOf("She was furious."));
  assert.equal(anchored.anchor.prefix, "Mara slammed the door. ");
  assert.equal(anchored.position.textOffset, TEXT.indexOf("She was furious."));
  assert.equal(anchored.position.excerpt, "She was furious.");
  assert.equal(anchored.certainty, "confirmed");
  assert.equal(invented.anchor, undefined);
  assert.equal(invented.certainty, "possible");
  assert.equal(invented.position.textOffset, undefined);
  assert.ok(reading.problems.some((problem) => problem.includes("She was livid and cried.") && /not in the text/.test(problem)), reading.problems.join(" | "));
  assert.equal(general.anchor, undefined);
  assert.equal(general.certainty, "probable", "a general finding said as such keeps its certainty");
  assert.equal(ambiguous.anchor, undefined);
  assert.equal(ambiguous.certainty, "possible");
  assert.ok(reading.problems.some((problem) => /2 times/.test(problem)));
  assert.equal(escaped.anchor.quote, "tar & salt; the gulls  screamed");
  assert.equal(loose.anchor, undefined);
  assert.equal(loose.certainty, "possible");
  assert.ok(reading.problems.some((problem) => /neither a quote nor general/.test(problem)));
  assert.ok(reading.problems.some((problem) => /2 items .*left out|left out.*2/.test(problem)), reading.problems.join(" | "));
  for (const found of reading.findings) {
    assert.deepEqual(found.auditor, { id: "auditor:show-dont-tell", version: auditor("show-dont-tell").version });
    assert.deepEqual(found.origin, { kind: "loop", runId: "run-7", round: 2 });
    assert.equal(found.targetHash, qualityTextHash(TEXT));
    assert.equal(found.position.sourcePath, TARGET.sourcePath);
    assert.equal(found.status, "open");
  }
  assert.deepEqual(anchored.criteria, ["redundant-tell"]);
  assert.equal(read({ findings: [item({ quote: "She was furious." })] }, auditor("show-dont-tell"), { target: { ...TARGET, hash: "sha-of-the-host" } }).findings[0].targetHash, "sha-of-the-host");
});

test("style preferences and creative suggestions stay apart from errors, and what an auditor does not know is said", () => {
  const quote = "the gulls  screamed over the boats.";
  const reply = {
    findings: [
      item({ category: "grammar", kind: "deterministic", quote, description: "Double space." }),
      item({ category: "grammar", kind: "semantic", quote, description: "The same error, seen otherwise." }),
      item({ category: "grammar", kind: "style", quote, description: "I would prefer «shrieked»." }),
      item({ category: "grammar", kind: "creative_suggestion", quote, description: "The gulls could carry the omen." }),
      item({ category: "grammar", kind: "weird", quote, description: "Unknown kind.", criteria: ["agreement", "made-up"] }),
    ],
  };
  const reading = read(reply, auditor("grammar-syntax"));
  assert.deepEqual(reading.findings.map((found) => found.kind), ["deterministic", "semantic", "style", "creative_suggestion", "semantic"]);
  assert.ok(reading.problems.some((problem) => /weird/.test(problem)));
  assert.ok(reading.problems.some((problem) => /made-up/.test(problem)));
  assert.deepEqual(reading.findings[4].criteria, ["agreement"]);
  const merged = aggregateFindings(reading.findings);
  assert.deepEqual(merged.map((found) => found.kind), ["deterministic", "style", "creative_suggestion"], "errors merge with errors only");
  assert.notEqual(findingFingerprint(reading.findings[2]), findingFingerprint(reading.findings[0]));
});

test("the plot keeper's creative weaving is recorded as proposals, apart from its findings; an auditor that only verifies gives none; the limit is said", () => {
  const reply = {
    findings: [item({ category: "setup-payoff", quote: "smelled of tar", description: "The tar is never paid off.", criteria: ["setup-payoff"] })],
    proposals: [
      { title: "The tar as a clue", idea: "The smell of tar could tie Mara to the shipyard fire.", refs: ["chapter:3", "secret:the-fire", "not a ref"], quote: "smelled of tar" },
      { title: "Nothing", idea: "" },
    ],
  };
  const plot = read(reply, auditor("plot-keeper"));
  assert.equal(plot.findings.length, 1);
  assert.equal(plot.proposals.length, 1);
  const [proposal] = plot.proposals;
  assert.equal(proposal.proposal, true);
  assert.equal(proposal.status, "proposed");
  assert.equal(proposal.title, "The tar as a clue");
  assert.deepEqual(proposal.refs, ["chapter:3", "secret:the-fire"]);
  assert.equal(proposal.anchor.quote, "smelled of tar");
  assert.deepEqual(proposal.auditor, { id: "auditor:plot-keeper", version: auditor("plot-keeper").version });
  assert.ok(plot.problems.some((problem) => problem.includes("not a ref")));
  assert.ok(plot.problems.some((problem) => /proposal .*no idea|without an idea/.test(problem)), plot.problems.join(" | "));
  assert.equal(plot.findings[0].kind, "semantic", "a defect stays a finding");

  const verifyOnly = read(reply, auditor("continuity-keeper"));
  assert.deepEqual(verifyOnly.proposals, []);
  assert.ok(verifyOnly.problems.some((problem) => /2 proposals .*only verifies/.test(problem)), verifyOnly.problems.join(" | "));

  const many = read({ findings: Array.from({ length: 14 }, (_, index) => item({ general: true, description: `Finding ${index + 1}.` })) }, { ...auditor("show-dont-tell"), maxFindings: 5 });
  assert.equal(many.findings.length, 5);
  assert.ok(many.problems.some((problem) => /9 findings beyond the limit of 5/.test(problem)), many.problems.join(" | "));
  assert.deepEqual(read(null, auditor("show-dont-tell")).findings, []);
  assert.ok(read("garbage", auditor("show-dont-tell")).problems.length >= 1);
});
