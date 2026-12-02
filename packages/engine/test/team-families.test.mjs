import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";

// The two families of voices of the editorial team (mandate 2 §4): the Provocateurs (divergent ideas; the Devil's Advocate is one) and the Guardians
// (they defend what works, contest what makes it worse, answer the Provocateurs and propose coherent innovations — they are not auditors, they give no
// findings). Their role names and constants, built-in profiles in English and Italian, files that round-trip, layers by id, and the old names read only to
// migrate (D10). Ported from the profiles of the old container (wildcards-profiles), whose behaviour is kept.

const {
  BUILTIN_TEAM_SLUGS, DEFAULT_TEAM_PARTICIPANTS, EDITORIAL_ROLES, GUARDIAN_ROLE, PROVOCATEUR_ROLE, TEAM_FAMILIES, TEAM_FAMILY_CAPABILITIES, TEAM_FAMILY_DIRECTORIES,
  TEAM_MAX_VOICES, TEAM_OUTPUT_FORMATS, TEAM_PROFILE_FORMAT_VERSION, TEAM_ROOM_PRESETS, builtinTeamProfiles, emptyTeamProfile, findTeamProfile, isValidTeamSlug,
  mergeTeamProfiles, parseTeamProfile, pickTeamVoices, resolveTeamRef, serializeTeamProfile, teamCapabilityOf, teamFamilyOf, teamFilePaths, teamPersonaPrompt,
  teamProfilePath, teamProfileUnavailability, teamTemperatureOf,
} = engine;

const PROVOCATEURS = ["subversive", "devils-advocate", "cliche-hunter", "twist-engineer", "genre-guest", "naive", "antagonist", "chaos-maker", "poet"];
const GUARDIANS = ["authors-advocate", "weaver", "ledger-keeper", "continuity-keeper", "secrets-guardian", "domain-expert", "moral-stress-test"];

test("the role names and family constants the engine publishes: provocateur and guardian, no sentinel, no fixed weaver", () => {
  assert.equal(PROVOCATEUR_ROLE, "provocateur");
  assert.equal(GUARDIAN_ROLE, "guardian");
  assert.deepEqual([...TEAM_FAMILIES], ["provocateur", "guardian"]);
  assert.deepEqual(TEAM_FAMILY_DIRECTORIES, { provocateur: "provocateurs", guardian: "guardians" });
  assert.deepEqual(TEAM_FAMILY_CAPABILITIES, { provocateur: "provocateurs", guardian: "guardians" });
  assert.ok(EDITORIAL_ROLES.includes("provocateur") && EDITORIAL_ROLES.includes("guardian"));
  assert.ok(!EDITORIAL_ROLES.includes("sentinel") && !EDITORIAL_ROLES.includes("weaver"), "the old roles are not roles of a run any more");
  // The old names are read as aliases only.
  assert.equal(teamFamilyOf("sentinel"), "guardian");
  assert.equal(teamFamilyOf("weaver"), "guardian");
  assert.equal(teamFamilyOf("wildcard"), undefined);
});

test("nine Provocateurs and seven Guardians, the Devil's Advocate a Provocateur, every Guardian a defender and never a giver of findings (B37, A53)", () => {
  assert.deepEqual([...BUILTIN_TEAM_SLUGS.provocateur], PROVOCATEURS);
  assert.deepEqual([...BUILTIN_TEAM_SLUGS.guardian], GUARDIANS);
  for (const language of ["en", "it"]) {
    const team = builtinTeamProfiles(language);
    assert.equal(team.length, 16);
    for (const profile of team) {
      assert.equal(profile.id, `${profile.family}:${profile.slug}`);
      assert.ok(profile.name && profile.mandate && profile.temperament && profile.body, `${language} ${profile.slug}`);
      assert.ok(TEAM_OUTPUT_FORMATS[profile.family].includes(profile.outputFormat), `${profile.slug} gives what its family gives`);
      assert.notEqual(profile.outputFormat, "findings");
      assert.equal(profile.builtin, true);
      assert.equal(profile.enabled, true);
      assert.deepEqual(profile.workflows, [], "every workflow by default");
    }
    assert.equal(team.find((profile) => profile.slug === "devils-advocate").family, "provocateur");
  }
  const en = builtinTeamProfiles("en");
  const guardians = en.filter((profile) => profile.family === "guardian");
  assert.ok(guardians.every((profile) => /defend/i.test(profile.mandate) || /threads|weav/i.test(profile.mandate)), "a Guardian's mandate defends");
  assert.ok(guardians.filter((profile) => profile.slug !== "weaver").every((profile) => /contest/i.test(profile.mandate)), "and contests what makes the work worse");
  assert.ok(guardians.filter((profile) => profile.slug !== "weaver").every((profile) => /propos/i.test(profile.mandate)), "and proposes");
  // No name of a Guardian collides with a Custodian's (the Custodians are auditors).
  assert.equal(en.find((profile) => profile.slug === "continuity-keeper").name, "The Continuity Guardian");
  assert.equal(builtinTeamProfiles("it").find((profile) => profile.slug === "continuity-keeper").name, "Il Guardiano della continuità");
  assert.equal(en.find((profile) => profile.slug === "weaver").name, "The Plot Weaver");
  assert.equal(en.find((profile) => profile.slug === "weaver").outputFormat, "connections");
  assert.equal(en.find((profile) => profile.slug === "authors-advocate").name, "The Author's Advocate");
  assert.deepEqual([...DEFAULT_TEAM_PARTICIPANTS.provocateurs], ["devils-advocate", "cliche-hunter"]);
});

test("a Guardian's prompt says it is not an auditor; a Provocateur's that it proposes; each family has its router task and its temperature from audacity", () => {
  const guardian = teamPersonaPrompt(builtinTeamProfiles("en").find((profile) => profile.slug === "continuity-keeper"));
  assert.match(guardian, /a Guardian of the editorial team/);
  assert.match(guardian, /not an auditor/);
  assert.match(guardian, /never give findings/);
  const provocateur = teamPersonaPrompt(builtinTeamProfiles("en")[0]);
  assert.match(provocateur, /«The Subversive», a Provocateur/);
  assert.match(provocateur, /Audacity: 9\/10/);
  assert.match(provocateur, /change the canon itself/);
  assert.equal(teamCapabilityOf({ family: "guardian" }), "guardians");
  assert.equal(teamCapabilityOf({ family: "provocateur" }), "provocateurs");
  assert.equal(teamCapabilityOf({ family: "guardian", capability: "review" }), "review", "a profile may name its own task");
  assert.equal(teamTemperatureOf({ audacity: 1 }), 0.46);
  assert.equal(teamTemperatureOf({ audacity: 10 }), 1);
});

test("the rooms name built-in voices: a creative room of Provocateurs, a pre-mortem, a defence of Guardians; the old check of quality is the defence", () => {
  assert.deepEqual(TEAM_ROOM_PRESETS.map((preset) => preset.id), ["creative-room", "pre-mortem", "defence"]);
  for (const preset of TEAM_ROOM_PRESETS) for (const id of preset.ids) assert.ok(builtinTeamProfiles("en").some((profile) => profile.id === id), id);
  assert.ok(TEAM_ROOM_PRESETS.find((preset) => preset.id === "defence").ids.every((id) => id.startsWith("guardian:")));
  assert.deepEqual(pickTeamVoices(builtinTeamProfiles("en"), { preset: "quality-check" }).map((profile) => profile.slug), ["authors-advocate", "continuity-keeper", "ledger-keeper", "secrets-guardian"]);
});

test("a profile file round-trips: every field, the workflows, its router task, its old id, and the keys this version does not know", () => {
  const profile = { ...emptyTeamProfile("guardian", "en"), id: "guardian:custom:lawyer", slug: "lawyer", name: "The Lawyer", mandate: "Defends the plausibility of the trials.", temperament: "Exact.", audacity: 3, canonRespect: "faithful", outputFormat: "objections", domain: "criminal law", secrets: "author", workflows: ["writing", "review"], capability: "review", legacyId: "wildcard:custom:lawyer", body: "Think like a judge.", extra: { mood: "stern", future_key: { nested: [1, 2] } } };
  const text = serializeTeamProfile(profile);
  assert.match(text, /^---\ntype: guardian\n/);
  assert.match(text, /legacy_id: wildcard:custom:lawyer/);
  assert.match(text, /mood: stern/);
  const read = parseTeamProfile("guardian", "lawyer", text);
  assert.deepEqual(read.warnings, []);
  for (const key of ["id", "slug", "family", "name", "mandate", "temperament", "audacity", "canonRespect", "outputFormat", "domain", "secrets", "enabled", "workflows", "capability", "legacyId", "body"]) assert.deepEqual(read[key], profile[key], key);
  assert.deepEqual(read.extra, { mood: "stern", future_key: { nested: [1, 2] } });
  assert.equal(read.version, TEAM_PROFILE_FORMAT_VERSION);
  assert.equal(serializeTeamProfile(read), text);
});

test("a file read tolerantly: values out of range or of the other family are warnings naming the file, and only a Guardian may know the secrets as the author does", () => {
  const read = parseTeamProfile("provocateur", "odd", "---\nname: Odd\naudacity: '12'\ncanonRespect: wild\noutputFormat: defence\nsecrets: author\nenabled: maybe\nworkflows: [writing, dreaming]\n---\n\nBody.\n");
  assert.equal(read.family, "provocateur");
  assert.equal(read.audacity, 10);
  assert.equal(read.canonRespect, "flexible");
  assert.equal(read.outputFormat, "ideas", "a Guardian's format is not a Provocateur's");
  assert.equal(read.secrets, "threshold");
  assert.equal(read.enabled, true);
  assert.deepEqual(read.workflows, ["writing"]);
  assert.ok(read.warnings.every((warning) => warning.startsWith("provocateurs/odd.md:")));
  assert.ok(read.warnings.some((warning) => /secrets: author is for a Guardian only/.test(warning)));
  assert.ok(read.warnings.some((warning) => /dreaming/.test(warning)));
  const guardian = parseTeamProfile("guardian", "spoilers", "---\nname: Spoilers\nsecrets: author\n---\n");
  assert.equal(guardian.secrets, "author");
  assert.equal(guardian.outputFormat, "defence");
  const broken = parseTeamProfile("guardian", "broken", "---\nname: [unclosed\n---\nBody");
  assert.equal(broken.warnings.length, 1);
  assert.match(broken.warnings[0], /not valid YAML/);
});

test("the built-in ones, then the account's, the saga's and the book's: a layer changes a profile by its id and adds its own; a short file changes only what it says", () => {
  const poetOff = parseTeamProfile("provocateur", "poet", "---\nenabled: false\n---\n");
  assert.equal(poetOff.id, "provocateur:poet");
  assert.deepEqual(poetOff.fields, ["enabled"]);
  const merged = mergeTeamProfiles("en", {
    account: [{ ...emptyTeamProfile("provocateur", "en"), id: "provocateur:custom:hacker", slug: "hacker", name: "The Hacker", order: 5 }],
    saga: [parseTeamProfile("guardian", "domain-expert", "---\ndomain: maritime law\n---\n\nAlso check the insurance of the ships.\n")],
    book: [poetOff, { ...emptyTeamProfile("guardian", "en"), id: "guardian:custom:lawyer", slug: "lawyer", name: "The Lawyer" }],
  });
  assert.equal(merged.length, 18, "sixteen built-in, the account's Hacker and the book's Lawyer");
  const poet = merged.find((profile) => profile.slug === "poet");
  const builtinPoet = builtinTeamProfiles("en").find((profile) => profile.slug === "poet");
  assert.equal(poet.builtin, true);
  assert.equal(poet.enabled, false);
  assert.equal(poet.name, builtinPoet.name);
  assert.equal(poet.body, builtinPoet.body);
  assert.equal(poet.source, "book");
  const domain = merged.find((profile) => profile.slug === "domain-expert");
  assert.equal(domain.domain, "maritime law");
  assert.equal(domain.source, "saga");
  assert.equal(domain.family, "guardian");
  assert.equal(merged.find((profile) => profile.slug === "hacker").source, "account");
  // Provocateurs first, then Guardians.
  const firstGuardian = merged.findIndex((profile) => profile.family === "guardian");
  assert.ok(merged.slice(firstGuardian).every((profile) => profile.family === "guardian"));
  // A file of another name without an id is one of the author's own; a profile of one family never changes one of the other.
  assert.equal(parseTeamProfile("provocateur", "hacker", "---\nname: The Hacker\n---\n").id, "provocateur:custom:hacker");
  assert.equal(mergeTeamProfiles("en", { book: [{ ...builtinPoet, id: "provocateur:poet", family: "guardian" }] }).find((profile) => profile.slug === "poet").family, "provocateur");
});

test("the voices of a consultation: a room or the author's choice, enabled ones of the workflow only, in the order asked, each once, never more than the cap", () => {
  const team = builtinTeamProfiles("en").map((profile) => (profile.slug === "poet" ? { ...profile, enabled: false } : profile.slug === "naive" ? { ...profile, workflows: ["design"] } : profile));
  assert.deepEqual(pickTeamVoices(team, { preset: "creative-room" }).map((profile) => profile.slug), ["subversive", "cliche-hunter", "twist-engineer"]);
  assert.deepEqual(pickTeamVoices(team, { ids: ["naive", "naive", "provocateur:antagonist", "wildcard:chaos-maker", "unknown"] }).map((profile) => profile.slug), ["naive", "antagonist"]);
  assert.deepEqual(pickTeamVoices(team, { ids: ["naive", "antagonist"], workflow: "writing" }).map((profile) => profile.slug), ["antagonist"], "a voice of another workflow is left out");
  assert.ok(pickTeamVoices(team, { family: "guardian" }).every((profile) => profile.family === "guardian"));
  assert.equal(pickTeamVoices(team, { ids: team.map((profile) => profile.id), max: 50 }).length, TEAM_MAX_VOICES);
  assert.deepEqual(teamProfileUnavailability(team.find((profile) => profile.slug === "poet"))?.code, "disabled");
  assert.deepEqual(teamProfileUnavailability(team.find((profile) => profile.slug === "naive"), "writing")?.code, "workflow");
  assert.equal(teamProfileUnavailability(team.find((profile) => profile.slug === "naive"), "design"), null);
  assert.equal(findTeamProfile(team, "subversive").id, "provocateur:subversive");
});

test("the old ids are read as the new ones (D10): built-in voices by their family, the author's own by their old group, the old weaver as the Plot weaver", () => {
  assert.deepEqual(resolveTeamRef("wildcard:poet"), { id: "provocateur:poet", family: "provocateur", key: "poet", custom: false, legacy: true });
  assert.equal(resolveTeamRef("wildcard:continuity-keeper").id, "guardian:continuity-keeper");
  assert.equal(resolveTeamRef("wildcard:custom:abc", "guardian").id, "guardian:custom:abc");
  assert.equal(resolveTeamRef("wildcard:custom:abc").id, "provocateur:custom:abc");
  assert.equal(resolveTeamRef("weaver").id, "guardian:weaver");
  assert.equal(resolveTeamRef("guardian:custom:x").legacy, false);
  assert.equal(resolveTeamRef("nonsense"), null);
  assert.equal(teamProfilePath({ slug: "hacker", name: "x", family: "provocateur" }), "provocateurs/hacker.md");
  assert.equal(teamProfilePath({ slug: "../evil", name: "The Lawyer", family: "guardian" }), "guardians/the-lawyer.md");
  assert.equal(isValidTeamSlug("a/b"), false);
  assert.deepEqual(teamFilePaths(["guardians/b.md", "provocateurs/a.md", "guardians/sub/c.md", "wildcards/x.md", "personas/x.md"]), ["guardians/b.md", "provocateurs/a.md"]);
});
