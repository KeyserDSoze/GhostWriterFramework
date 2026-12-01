import test from "node:test";
import assert from "node:assert/strict";
import * as quality from "../dist/quality/index.js";
import { builtinWildcards } from "../dist/profiles/wildcards.js";
import { parseEvaluationStyle } from "../dist/profiles/evaluation-style.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

// The auditors of the Editorial Quality Engine: twenty-one built-in specialised checks (the «Custodi» among them), in English and Italian, that a book or the
// author's account changes or adds to; the legacy evaluation styles mapped to the editorial-evaluation auditor without touching their files; and the
// selection of the auditors of a run, which never spends twenty calls on a micro-fix.

const {
  AUDITOR_MAX_FINDINGS,
  AUDITOR_LOOP_MAX_CALLS,
  AUDITOR_WILDCARD_COVERS,
  BUILTIN_AUDITORS,
  BUILTIN_AUDITOR_SLUGS,
  auditorFilePaths,
  auditorPath,
  auditorsWithEvaluationStyles,
  builtinAuditors,
  cloneAuditor,
  evaluationStyleAuditor,
  mergeAuditors,
  parseAuditor,
  resetAuditor,
  selectAuditors,
  serializeAuditor,
} = quality;

const SLUGS = [
  "show-dont-tell", "grammar-syntax", "punctuation-typography", "dialogue-subtext", "repetition-redundancy", "pacing-structure-tension", "pov-narrator",
  "plot-keeper", "continuity-keeper", "secrets-knowledge-keeper", "timeline-causality-keeper", "characters-arcs-keeper", "voices-keeper", "author-identity-keeper",
  "universe-saga-keeper", "ghostwriter-style", "originality-cliche", "themes-symbolism", "fact-check-sources", "narrative-contracts", "editorial-evaluation",
];

const reasonOf = (selection, id) => selection.skipped.find((entry) => entry.id === id)?.reason;

test("twenty-one built-in auditors in English and Italian, each with its own mandate, criteria, method, scopes and content types", () => {
  assert.deepEqual([...BUILTIN_AUDITOR_SLUGS], SLUGS);
  assert.equal(BUILTIN_AUDITORS.length, 21);
  const en = builtinAuditors("en");
  const it = builtinAuditors("it-IT");
  for (const [language, panel] of [["en", en], ["it", it]]) {
    assert.deepEqual(panel.map((profile) => profile.slug), SLUGS);
    for (const profile of panel) {
      const label = `${language} ${profile.slug}`;
      assert.equal(profile.id, `auditor:${profile.slug}`);
      assert.equal(profile.builtin, true);
      assert.equal(profile.enabled, true);
      assert.equal(profile.language, language);
      assert.ok(Number.isInteger(profile.version) && profile.version >= 1, label);
      assert.ok(profile.name && profile.description && profile.methodology, label);
      assert.ok(profile.mandate.length > 400, `${label}: a specific mandate`);
      assert.ok(profile.criteria.length >= 3, `${label}: criteria`);
      for (const criterion of profile.criteria) assert.ok(/^[a-z0-9_-]+$/.test(criterion.id) && criterion.name && criterion.description, `${label} ${criterion.id}`);
      assert.ok(profile.categories.length >= 1, label);
      assert.ok(profile.scopes.length >= 1 && profile.contentTypes.length >= 1, label);
      assert.equal(profile.capability, "review");
      assert.equal(profile.blocking, false, "an auditor blocks only when a policy says so");
      assert.equal(profile.scoring, profile.slug === "editorial-evaluation", `${label}: most auditors do not score`);
      assert.equal(profile.mode, profile.slug === "plot-keeper" ? "verify_and_propose" : "verify", label);
      assert.equal(profile.secrets, profile.slug === "secrets-knowledge-keeper" ? "author" : "threshold", label);
      assert.ok(profile.maxFindings >= 1 && profile.maxFindings <= AUDITOR_MAX_FINDINGS, label);
      assert.deepEqual(profile.warnings ?? [], [], label);
    }
  }
  for (let index = 0; index < SLUGS.length; index += 1) {
    assert.deepEqual(en[index].criteria.map((criterion) => criterion.id), it[index].criteria.map((criterion) => criterion.id), SLUGS[index]);
    assert.notEqual(en[index].mandate, it[index].mandate, SLUGS[index]);
    assert.notEqual(en[index].name, it[index].name, SLUGS[index]);
  }
  const of = (panel, slug) => panel.find((profile) => profile.slug === slug);
  assert.match(of(en, "show-dont-tell").mandate, /redundant/i);
  assert.match(of(en, "show-dont-tell").mandate, /never ask to turn every summary into a scene/i);
  assert.match(of(en, "grammar-syntax").mandate, /dialect/i);
  assert.match(of(en, "punctuation-typography").mandate, /caporali/i);
  assert.match(of(en, "repetition-redundancy").mandate, /leitmotif/i);
  assert.match(of(en, "originality-cliche").mandate, /conventions of the genre/i);
  assert.match(of(en, "plot-keeper").mandate, /proposal/i);
  assert.match(of(en, "author-identity-keeper").mandate, /Constitution/);
  assert.match(of(en, "fact-check-sources").mandate, /research/i);
  assert.equal(of(it, "plot-keeper").name, "Custode della trama");
  assert.equal(of(it, "show-dont-tell").language, "it");
});

test("the Custodi cover the sentinels' jobs, as the mapping documents, and the Devil's Advocate stays a provocateur: it is not an auditor", () => {
  assert.deepEqual(AUDITOR_WILDCARD_COVERS, {
    "plot-keeper": ["ledger-keeper"],
    "continuity-keeper": ["continuity-keeper"],
    "secrets-knowledge-keeper": ["secrets-guardian"],
    "fact-check-sources": ["domain-expert"],
    "themes-symbolism": ["moral-stress-test"],
  });
  const sentinels = builtinWildcards("en").filter((profile) => profile.group === "sentinel").map((profile) => profile.slug).sort();
  assert.deepEqual(builtinAuditors("en").flatMap((profile) => profile.covers ?? []).sort(), sentinels, "every sentinel's job has its auditor");
  for (const profile of builtinAuditors("en")) assert.deepEqual(profile.covers ?? [], AUDITOR_WILDCARD_COVERS[profile.slug] ?? [], profile.slug);
  assert.ok(!BUILTIN_AUDITOR_SLUGS.includes("devils-advocate"));
  assert.ok(builtinAuditors("en").every((profile) => !(profile.covers ?? []).includes("devils-advocate")));
  assert.equal(builtinWildcards("en").find((profile) => profile.slug === "devils-advocate").group, "provocateur");
  assert.equal(parseAuditor("---\nname: Devil\n---\n\nObject to everything.\n", { path: "auditors/devils-advocate.md" }).id, "auditor:custom:devils-advocate", "a file named after it is one of the author's own");
});

test("an auditor file round-trips: every field, the mandate as its body, the keys this version does not know, and its version", () => {
  const profile = {
    ...cloneAuditor(builtinAuditors("en")[0], "sensory-detail"),
    name: "Sensory detail",
    description: "Checks that each scene engages more than sight.",
    mandate: "Find the scenes that rely on sight alone and suggest one concrete detail of another sense.",
    categories: ["sensory-detail"],
    criteria: [{ id: "senses", name: "Senses", description: "At least two senses in a scene." }],
    methodology: "Scene by scene.",
    evidence: "quote",
    severity: { default: "low", blockingFrom: "high" },
    scopes: ["chapter", "scene"],
    contentTypes: ["prose"],
    secrets: "threshold",
    activation: { standalone: true, loop: false },
    mode: "verify",
    capability: "review",
    maxFindings: 6,
    blocking: false,
    scoring: false,
    weight: 2,
    genres: ["fantasy"],
    order: 500,
    version: 3,
    extra: { mood: "curious", future_key: { nested: [1, 2] } },
  };
  const text = serializeAuditor(profile);
  assert.match(text, /^---\ntype: auditor\nid: auditor:custom:sensory-detail\n/);
  assert.match(text, /\n---\n\nFind the scenes that rely on sight alone/);
  assert.match(text, /mood: curious/);
  assert.match(text, /content_types:/);
  const read = parseAuditor(text, { path: "auditors/sensory-detail.md" });
  assert.deepEqual(read.warnings, []);
  for (const key of ["id", "slug", "version", "name", "description", "mandate", "categories", "criteria", "methodology", "evidence", "severity", "scopes", "contentTypes", "secrets", "activation", "mode", "capability", "maxFindings", "blocking", "scoring", "weight", "genres", "order", "enabled", "builtin"]) {
    assert.deepEqual(read[key], profile[key], key);
  }
  assert.deepEqual(read.extra, profile.extra);
  assert.equal(serializeAuditor(read, text), text, "written again over itself, the same file");
});

test("a file is read tolerantly: what it cannot use is a warning naming the file, both spellings of a key are read, and nothing throws", () => {
  const read = parseAuditor("---\nname: Odd\nscopes: [chapter, galaxy]\ncontentTypes: prose\nmode: wild\nmax_findings: 500\nsecrets: everything\nseverity: urgent\nenabled: maybe\nactivation: { loop: no }\n---\n\nCheck things.\n", { path: "auditors/odd.md" });
  assert.equal(read.id, "auditor:custom:odd");
  assert.equal(read.slug, "odd");
  assert.deepEqual(read.scopes, ["chapter"]);
  assert.deepEqual(read.contentTypes, ["prose"]);
  assert.equal(read.mode, "verify");
  assert.equal(read.maxFindings, AUDITOR_MAX_FINDINGS);
  assert.equal(read.secrets, "threshold");
  assert.equal(read.severity.default, "medium");
  assert.equal(read.enabled, true);
  assert.deepEqual(read.activation, { standalone: true, loop: false });
  assert.equal(read.mandate, "Check things.");
  assert.equal(read.warnings.length, 6, read.warnings.join(" | "));
  assert.ok(read.warnings.every((warning) => warning.startsWith("auditors/odd.md:")));
  const broken = parseAuditor("---\nname: [unclosed\n---\nBody", { path: "auditors/broken.md" });
  assert.equal(broken.warnings.length, 1);
  assert.match(broken.warnings[0], /not valid YAML/);
  for (const raw of [undefined, null, "", "no frontmatter at all", "---\n- a list\n---\n", "---\ncriteria: 7\nscopes: { a: 1 }\n---\n"]) assert.doesNotThrow(() => parseAuditor(raw), String(raw));
  const criteria = parseAuditor("---\ncriteria:\n  - id: a\n    name: A\n    description: First.\n  - b: Second.\n  - Third one\n  - 42\n---\n", { path: "auditors/list.md" });
  assert.deepEqual(criteria.criteria.map((criterion) => criterion.id), ["a", "b", "third-one", "42"]);
  assert.equal(parseAuditor("---\nid: auditor:custom:other\n---\n", { path: "auditors/mine.md" }).id, "auditor:custom:mine", "the name of the file wins over an id that names another file");
  assert.equal(parseAuditor("---\nid: auditor:custom:other\n---\n", { path: "auditors/mine.md" }).warnings.length, 1);
});

test("the version goes up with every edit of what an auditor checks, and stays when nothing changed", () => {
  const builtins = builtinAuditors("en");
  const builtin = builtins.find((profile) => profile.slug === "voices-keeper");
  const effective = (text) => mergeAuditors({ builtins, book: [parseAuditor(text, { path: "auditors/voices-keeper.md" })] }).find((profile) => profile.slug === "voices-keeper");
  const firstText = serializeAuditor({ ...builtin, mandate: `${builtin.mandate} Also check the swearing.` });
  assert.match(firstText, /^---\ntype: auditor\nid: auditor:voices-keeper\nversion: 2\n---\n\n/, "an override of a built-in says only what it changes");
  const first = effective(firstText);
  assert.equal(first.version, builtin.version + 1);
  assert.match(first.mandate, /swearing/);
  assert.equal(first.name, builtin.name);
  assert.equal(serializeAuditor(first, firstText), firstText, "nothing changed: the same version, the same file");
  const offText = serializeAuditor({ ...first, enabled: false }, firstText);
  assert.equal(effective(offText).enabled, false);
  assert.equal(effective(offText).version, first.version, "turning it off is not an edit of what it checks");
  const cappedText = serializeAuditor({ ...first, maxFindings: 3, capability: "director" }, firstText);
  assert.equal(effective(cappedText).maxFindings, 3);
  assert.equal(effective(cappedText).version, first.version, "its limit and its model task are settings, not edits of what it checks");
  const secondText = serializeAuditor({ ...first, criteria: [...first.criteria, { id: "swearing", name: "Swearing", description: "Who swears, and how." }] }, firstText);
  assert.equal(effective(secondText).version, first.version + 1);
  assert.equal(serializeAuditor(builtin), "---\ntype: auditor\nid: auditor:voices-keeper\n---\n", "an unchanged built-in is a file of two lines");
  assert.equal(effective("---\nname: Voices\n---\n\nOnly the dialogue.\n").version, builtin.version + 1, "a hand-written override is a new version too");
  assert.equal(effective("---\nenabled: false\n---\n").version, builtin.version);
  const custom = cloneAuditor(builtin, "voices-strict");
  const customText = serializeAuditor(custom);
  assert.match(customText, /\nversion: 1\n/);
  assert.match(serializeAuditor({ ...custom, mandate: "Stricter." }, customText), /\nversion: 2\n/);
  assert.match(serializeAuditor(custom, customText), /\nversion: 1\n/);
});

test("built-in, then account, then book: an override by id changes only what its file says, a disabled auditor stays off, custom ones are added; reset drops the override, clone copies", () => {
  const builtins = builtinAuditors("en");
  const builtinShow = builtins.find((profile) => profile.slug === "show-dont-tell");
  const off = parseAuditor("---\nenabled: false\n---\n", { path: "auditors/grammar-syntax.md", hash: "h-off" });
  assert.equal(off.id, "auditor:grammar-syntax");
  assert.deepEqual(off.fields, ["enabled"]);
  const accountShow = parseAuditor("---\nmax_findings: 4\n---\n\nAccount mandate.\n", { path: "auditors/show-dont-tell.md" });
  const bookShow = parseAuditor("---\nmax_findings: 3\n---\n", { path: "auditors/show-dont-tell.md", hash: "h-show" });
  const custom = parseAuditor("---\nname: Sea terms\ncategories: [terminology]\nscopes: [chapter, scene]\ncontent_types: [prose]\n---\n\nCheck the nautical terms.\n", { path: "auditors/sea-terms.md" });
  const merged = mergeAuditors({ builtins, account: [accountShow], book: [off, bookShow, custom] });
  assert.equal(merged.length, 22);
  const grammar = merged.find((profile) => profile.id === "auditor:grammar-syntax");
  assert.equal(grammar.enabled, false);
  assert.equal(grammar.mandate, builtins.find((profile) => profile.slug === "grammar-syntax").mandate);
  assert.equal(grammar.builtin, true);
  assert.equal(grammar.source, "book");
  const show = merged.find((profile) => profile.id === "auditor:show-dont-tell");
  assert.equal(show.maxFindings, 3, "the book wins over the account");
  assert.equal(show.mandate, "Account mandate.", "what the book does not say comes from the account");
  assert.deepEqual(show.criteria, builtinShow.criteria, "what neither says comes from the built-in");
  assert.ok(show.version > builtinShow.version, "a new mandate is a new version");
  const sea = merged.find((profile) => profile.id === "auditor:custom:sea-terms");
  assert.equal(sea.builtin, false);
  assert.equal(sea.source, "book");
  assert.equal(sea.mandate, "Check the nautical terms.");

  const reset = resetAuditor([off, bookShow, custom], "auditor:show-dont-tell");
  assert.deepEqual(reset.problems, []);
  assert.deepEqual(reset.changes, [{ path: "auditors/show-dont-tell.md", content: null, expectedHash: "h-show" }]);
  assert.deepEqual(reset.layer.map((profile) => profile.id), ["auditor:grammar-syntax", "auditor:custom:sea-terms"]);
  const afterReset = mergeAuditors({ builtins, account: [accountShow], book: reset.layer });
  assert.equal(afterReset.find((profile) => profile.id === "auditor:show-dont-tell").maxFindings, 4, "the account's override is what is left");
  assert.match(resetAuditor([custom], "auditor:custom:sea-terms").problems.join(" "), /not an override/);
  assert.match(resetAuditor([custom], "auditor:pov-narrator").problems.join(" "), /no override/);

  const clone = cloneAuditor(show, "show-dont-tell-strict");
  assert.equal(clone.id, "auditor:custom:show-dont-tell-strict");
  assert.equal(clone.builtin, false);
  assert.equal(clone.version, 1);
  assert.equal(clone.path, "auditors/show-dont-tell-strict.md");
  assert.deepEqual(clone.criteria, show.criteria);
  assert.notEqual(clone.criteria, show.criteria, "a copy, not the same list");
  assert.equal(clone.mandate, show.mandate);
  const reserved = cloneAuditor(show, "show-dont-tell");
  assert.notEqual(reserved.slug, "show-dont-tell", "a copy never takes the file of a built-in");
  assert.ok(reserved.path.startsWith("auditors/show-dont-tell-"));
  assert.doesNotMatch(cloneAuditor(show, "../evil").path, /\.\./);
  const withCustom = mergeAuditors({ builtins, book: [clone] });
  assert.equal(withCustom.length, 22);
});

test("the paths of the auditors are safe: a traversal or an id of another kind is refused", () => {
  assert.equal(auditorPath("auditor:show-dont-tell"), "auditors/show-dont-tell.md");
  assert.equal(auditorPath("auditor:custom:mine"), "auditors/mine.md");
  for (const id of ["auditor:custom:../x", "auditor:../../etc/passwd", "auditor:custom:a/b", "auditor:", "auditor:custom:", "director:custom:x", "auditor:custom:Mine", 42, null, undefined, "auditor:evaluation-style:harsh"]) {
    assert.equal(auditorPath(id), null, String(id));
  }
  assert.deepEqual(auditorFilePaths(["auditors/b.md", "auditors/a.md", "auditors/sub/c.md", "wildcards/x.md", "auditors/readme.txt"]), ["auditors/a.md", "auditors/b.md"]);
});

/** The evaluation style as the site writes it (`defaultGuidelines.ts`, `EvaluationStylePage.tsx`). */
function siteStyle({ title = "Evaluation Style", criteria, body, id = "guideline:evaluation-style" } = {}) {
  const entries = criteria ?? [
    ["harbor_logic", "Every harbor scene obeys the tides and the trade of glass."],
    ["canon_coherence", "How well the text stays coherent with canon, chronology and reveals."],
  ];
  const yaml = entries.map(([key, description]) => `  ${key}:\n    description: ${JSON.stringify(description)}`).join("\n");
  return `---\ntype: guideline\nid: ${id}\ntitle: ${title}\nscope: evaluation-style\ncriteria:\n${yaml}\n---\n\n${body ?? "# Evaluation Style\n\nBe severe, exact and critical (SEVERITY-MARK).\n\n## Discursive evaluation structure\n\n- `## Verdict`"}\n`;
}

test("the legacy evaluation styles become the editorial-evaluation auditors: criteria, method and title intact, the selected one on, no file moved or rewritten", async () => {
  const main = siteStyle();
  const harsh = siteStyle({ title: "Harsh", id: "evaluation-style:custom:harsh", criteria: [["brutality", "No mercy."]], body: "Be brutal." });
  const store = new MemoryBookStore({ ...seedBookFiles({ chapters: 1 }), "evaluation-guidelines.md": main, "evaluation-styles/harsh.md": harsh });
  const before = new Map(store.files);
  const styles = [
    parseEvaluationStyle((await store.read("evaluation-guidelines.md")).content),
    parseEvaluationStyle((await store.read("evaluation-styles/harsh.md")).content, { path: "evaluation-styles/harsh.md", id: "evaluation-style:custom:harsh" }),
  ];

  const single = evaluationStyleAuditor(styles[0], { selected: true });
  assert.equal(single.id, "auditor:editorial-evaluation", "the main style is the book's editorial evaluation");
  assert.equal(single.name, "Evaluation Style");
  assert.deepEqual(single.criteria.slice(0, 2), styles[0].criteria.map((criterion) => ({ id: criterion.name, name: criterion.name, description: criterion.description })));
  assert.equal(single.criteria[2].id, "critical_evaluation", "the method is a criterion too, as the autopilot reads it");
  assert.equal(single.methodology, styles[0].body);
  assert.match(single.methodology, /SEVERITY-MARK/);
  assert.equal(single.scoring, true);
  assert.equal(single.source, "evaluation-style");
  assert.equal(single.path, "evaluation-guidelines.md");
  assert.deepEqual(single.evaluationStyle, { id: "evaluation-style:main", path: "evaluation-guidelines.md", selected: true });
  assert.equal(single.mandate, builtinAuditors("en").find((profile) => profile.slug === "editorial-evaluation").mandate);

  const panel = auditorsWithEvaluationStyles(builtinAuditors("en"), styles, "evaluation-style:custom:harsh");
  assert.equal(panel.length, 22);
  const evaluations = panel.filter((profile) => profile.evaluationStyle);
  assert.deepEqual(evaluations.map((profile) => [profile.id, profile.enabled, profile.name]), [
    ["auditor:editorial-evaluation", false, "Evaluation Style"],
    ["auditor:evaluation-style:harsh", true, "Harsh"],
  ]);
  assert.ok(!panel.some((profile) => profile.slug === "editorial-evaluation" && !profile.evaluationStyle), "the built-in one is replaced by the book's styles");
  assert.deepEqual(evaluations[1].criteria[0], { id: "brutality", name: "brutality", description: "No mercy." });
  assert.equal(evaluations[1].methodology, "Be brutal.");
  assert.equal(evaluations[1].path, "evaluation-styles/harsh.md");
  assert.equal(auditorPath(evaluations[1].id), null, "a style is never saved as an auditor file");
  assert.deepEqual(auditorsWithEvaluationStyles(panel, styles, "evaluation-style:custom:harsh").map((profile) => profile.id), panel.map((profile) => profile.id), "mapping twice changes nothing");
  // The default selection is the main style, and a book that turned the editorial evaluation off keeps it off.
  assert.deepEqual(auditorsWithEvaluationStyles(builtinAuditors("en"), styles).filter((profile) => profile.evaluationStyle).map((profile) => profile.enabled), [true, false]);
  const disabled = builtinAuditors("en").map((profile) => (profile.slug === "editorial-evaluation" ? { ...profile, enabled: false } : profile));
  assert.ok(auditorsWithEvaluationStyles(disabled, styles, "evaluation-style:main").filter((profile) => profile.evaluationStyle).every((profile) => !profile.enabled));
  // Without styles the built-in one stays.
  assert.deepEqual(auditorsWithEvaluationStyles(builtinAuditors("en"), []).map((profile) => profile.id), builtinAuditors("en").map((profile) => profile.id));

  // A change of the style is a new version (its findings become stale); the same style is the same version.
  assert.equal(evaluationStyleAuditor(parseEvaluationStyle(main)).version, single.version);
  assert.notEqual(evaluationStyleAuditor(parseEvaluationStyle(main.replace("SEVERITY-MARK", "SEVERITY-CHANGED"))).version, single.version);
  // A style that cannot be read makes an auditor that is never run.
  const broken = evaluationStyleAuditor(parseEvaluationStyle("---\ntitle: Style\ncriteria:\n  clarity: [unclosed\n---\n\nBe severe.\n"));
  assert.equal(broken.warnings.length, 1);
  assert.equal(reasonOf(selectAuditors([broken], { scope: "chapter", contentType: "prose", mode: "standalone" }), broken.id), "invalid");

  // Nothing was written: the files are byte for byte what they were.
  assert.deepEqual(new Map(store.files), before);
  assert.equal(store.files.get("evaluation-guidelines.md"), main);
});

test("the auditors of a run: applicability first (scope, content type, genre), then the mode, the covered sentinels and the budget; each one left out says why", () => {
  const panel = builtinAuditors("en").map((profile) => (profile.slug === "grammar-syntax" ? { ...profile, enabled: false } : profile.slug === "voices-keeper" ? { ...profile, activation: { standalone: true, loop: false } } : profile));
  const micro = selectAuditors(panel, { scope: "paragraph", contentType: "prose", mode: "loop", maxCalls: 3 });
  assert.equal(micro.selected.length, 3, "never twenty calls for a micro-fix");
  assert.equal(reasonOf(micro, "auditor:grammar-syntax"), "disabled");
  assert.equal(reasonOf(micro, "auditor:voices-keeper"), "not_in_mode");
  assert.equal(reasonOf(micro, "auditor:universe-saga-keeper"), "not_applicable");
  assert.equal(reasonOf(micro, "auditor:narrative-contracts"), "not_applicable");
  assert.ok(micro.skipped.some((entry) => entry.reason === "budget"));
  assert.equal(micro.selected.length + micro.skipped.length, panel.length, "every auditor is accounted for");
  for (const profile of micro.selected) assert.ok(profile.scopes.includes("paragraph") && profile.contentTypes.includes("prose") && profile.activation.loop, profile.slug);
  const unbounded = selectAuditors(panel, { scope: "chapter", contentType: "prose", mode: "loop" });
  assert.equal(unbounded.selected.length, AUDITOR_LOOP_MAX_CALLS, "a loop has a cap of its own");

  const synopsis = selectAuditors(panel, { scope: "chapter", contentType: "synopsis", mode: "standalone", maxCalls: 40 });
  assert.ok(synopsis.selected.length > 0);
  assert.ok(synopsis.selected.every((profile) => profile.contentTypes.includes("synopsis")));
  assert.equal(reasonOf(synopsis, "auditor:show-dont-tell"), "not_applicable");
  const standalone = selectAuditors(panel, { scope: "chapter", contentType: "prose", mode: "standalone", maxCalls: 40 });
  assert.ok(standalone.selected.some((profile) => profile.slug === "voices-keeper"), "what is off in loops runs in a standalone audit");

  const genrePanel = [...panel, { ...cloneAuditor(panel[0], "romance-beats"), genres: ["Romance"] }];
  assert.equal(reasonOf(selectAuditors(genrePanel, { scope: "chapter", contentType: "prose", mode: "standalone", genre: "thriller", maxCalls: 40 }), "auditor:custom:romance-beats"), "not_applicable");
  assert.ok(selectAuditors(genrePanel, { scope: "chapter", contentType: "prose", mode: "standalone", genre: "romance", maxCalls: 40 }).selected.some((profile) => profile.slug === "romance-beats"));

  const covered = selectAuditors(panel, { scope: "chapter", contentType: "prose", mode: "loop", maxCalls: 40, coveredWildcards: ["continuity-keeper", "secrets-guardian"] });
  assert.equal(reasonOf(covered, "auditor:continuity-keeper"), "covered");
  assert.equal(reasonOf(covered, "auditor:secrets-knowledge-keeper"), "covered");
  assert.deepEqual(covered.droppedWildcards, []);
  const preferred = selectAuditors(panel, { scope: "chapter", contentType: "prose", mode: "loop", maxCalls: 40, coveredWildcards: ["continuity-keeper", "secrets-guardian"], preferAuditors: true });
  assert.ok(preferred.selected.some((profile) => profile.slug === "continuity-keeper"));
  assert.deepEqual(preferred.droppedWildcards.map((entry) => [entry.slug, entry.by]).sort(), [["continuity-keeper", "auditor:continuity-keeper"], ["secrets-guardian", "auditor:secrets-knowledge-keeper"]]);
  const cut = selectAuditors(panel, { scope: "chapter", contentType: "prose", mode: "loop", maxCalls: 0, coveredWildcards: ["secrets-guardian"], preferAuditors: true });
  assert.deepEqual(cut.droppedWildcards, [], "a sentinel is dropped only for an auditor that runs");

  const explicit = selectAuditors(panel, { scope: "chapter", contentType: "prose", mode: "loop", explicitIds: ["auditor:voices-keeper", "show-dont-tell", "auditor:custom:nope", "auditor:grammar-syntax"] });
  assert.deepEqual(explicit.selected.map((profile) => profile.id), ["auditor:voices-keeper", "auditor:show-dont-tell"], "in the order asked, also outside its default mode");
  assert.equal(reasonOf(explicit, "auditor:custom:nope"), "unknown");
  assert.equal(reasonOf(explicit, "auditor:grammar-syntax"), "disabled");
});
