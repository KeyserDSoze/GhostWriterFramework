import { describe, expect, it } from "vitest";
import { builtinTeamProfiles, emptyTeamProfile, mergeTeamProfiles, parseTeamProfile, serializeTeamProfile, teamFamilyProfiles, type TeamProfile } from "narrarium-engine";
import { planTeamChanges, selectTeamProfiles, teamFileContent, teamFilePath, type TeamDraft } from "@/assistant/pages/teamChanges";
import { checkNewProfiles, teamStateText } from "@/assistant/pages/team";
import { isValidAssistantActionShape, isWholeProposal } from "@/assistant/actionValidation";
import { pageIdForPrompt, pageIdForRoute } from "@/assistant/pages/registry";
import { parseAppRoute } from "@/assistant/context";

// The batch of the page of the Provocateurs, or of the Guardians: what it does to every profile of the family, and the files it writes. A built-in or
// account profile is changed in the book with a file of its own, and removing it turns it off there; only the book's own profiles are deleted; a profile
// still read from the old container is changed once it is moved.

function bookFile(family: TeamProfile["family"], name: string, patch: Partial<TeamProfile> = {}): TeamProfile {
  const slug = name.toLowerCase().replace(/\W+/g, "-");
  const folder = family === "guardian" ? "guardians" : "provocateurs";
  const profile = { ...emptyTeamProfile(family, "en"), id: `${family}:custom:${slug}`, slug, name, mandate: `${name}'s mandate.`, body: `Think like ${name}.`, ...patch };
  return { ...parseTeamProfile(family, slug, serializeTeamProfile(profile), `${folder}/${slug}.md`), source: "book" };
}
const accountOne = (): TeamProfile => ({ ...emptyTeamProfile("guardian", "en"), id: "guardian:custom:lawyer", slug: "lawyer", name: "The Lawyer", domain: "maritime law", source: "account" });
const team = () => mergeTeamProfiles("en", { account: [accountOne()], book: [bookFile("provocateur", "The Hacker", { audacity: 8 })] });
const family = (which: TeamProfile["family"]) => teamFamilyProfiles(team(), which);

const draft = (name: string, outputFormat: TeamDraft["outputFormat"] = "ideas"): TeamDraft => ({ name, mandate: `${name} finds the exploit.`, temperament: "Laconic.", audacity: 8, canonRespect: "subversive", outputFormat, domain: "computer security", prompt: `Think like ${name}.` });

describe("a batch of changes to the Provocateurs or the Guardians", () => {
  it("creates new profiles of the family and shows every profile of the family with its state, what changes first", () => {
    const plan = planTeamChanges("provocateur", family("provocateur"), { create: [draft("The Phreaker")] }, { language: "en" });
    expect(plan.rows).toHaveLength(9 + 1 + 1);
    expect(plan.rows[0]).toMatchObject({ name: "The Phreaker", change: "created", before: null, after: true, kind: "provocateur" });
    expect(plan.write).toHaveLength(1);
    expect(plan.write[0]).toMatchObject({ id: "provocateur:custom:the-phreaker", slug: "the-phreaker", family: "provocateur", audacity: 8, canonRespect: "subversive", domain: "computer security", body: "Think like The Phreaker.", secrets: "threshold" });
    expect(teamFilePath(plan.write[0])).toBe("provocateurs/the-phreaker.md");
    expect(plan.problems).toEqual([]);
  });

  it("never deletes a built-in or an account profile: removing one turns it off in the book; the book's own is removed", () => {
    const guardians = planTeamChanges("guardian", family("guardian"), { remove: ["The Plot Weaver", "The Lawyer"] }, { language: "en" });
    expect(guardians.rows.find((row) => row.id === "guardian:weaver")).toMatchObject({ change: "turned-off", kept: true, builtin: true, kind: "guardian" });
    expect(guardians.rows.find((row) => row.id === "guardian:custom:lawyer")).toMatchObject({ change: "turned-off", kept: true });
    expect(guardians.write.map(teamFilePath).sort()).toEqual(["guardians/lawyer.md", "guardians/weaver.md"]);
    // The account's profile gets a file of its own in the book, with its id: it is changed for this book only.
    expect(parseTeamProfile("guardian", "lawyer", teamFileContent(guardians.write.find((profile) => profile.slug === "lawyer")!, null)).id).toBe("guardian:custom:lawyer");
    const provocateurs = planTeamChanges("provocateur", family("provocateur"), { remove: ["The Hacker"] }, { language: "en" });
    expect(provocateurs.rows.find((row) => row.name === "The Hacker")).toMatchObject({ change: "removed", after: null });
    expect(provocateurs.remove.map(teamFilePath)).toEqual(["provocateurs/the-hacker.md"]);
  });

  it("edits a profile or a group, keeps the choices to the family's values, and leaves a profile of the old container to its move", () => {
    const plan = planTeamChanges("guardian", family("guardian"), { update: [{ voice: "The Lawyer", set: { audacity: 14, outputFormat: "ideas" } }, { voice: "@custom", set: { canonRespect: "nonsense" as never } }] }, { language: "en" });
    expect(plan.write.find((profile) => profile.name === "The Lawyer")).toMatchObject({ audacity: 10, outputFormat: "defence" });
    expect(plan.rows.find((row) => row.name === "The Lawyer")).toMatchObject({ change: "edited", fields: ["audacity"] });
    const old = { ...builtinTeamProfiles("en", "provocateur").find((profile) => profile.slug === "poet")!, source: "book" as const, path: "wildcards/poet.md", enabled: false };
    const legacy = planTeamChanges("provocateur", [old], { enable: ["The Poet"] }, { language: "en" });
    expect(legacy.write).toEqual([]);
    expect(legacy.problems[0]).toMatch(/still in the old container/);
  });

  it("names profiles by name, id, slug or group, and says what it could not find", () => {
    const provocateurs = family("provocateur");
    expect(selectTeamProfiles("@custom", provocateurs)?.map((profile) => profile.slug)).toEqual(["the-hacker"]);
    expect(selectTeamProfiles("poet", provocateurs)?.[0].id).toBe("provocateur:poet");
    expect(selectTeamProfiles("hacker", provocateurs)?.[0].name).toBe("The Hacker");
    const plan = planTeamChanges("provocateur", provocateurs, { disable: ["@all"], enable: ["The Poet", "Nobody"] }, { language: "en" });
    expect(plan.rows.filter((row) => row.after === true).map((row) => row.name)).toEqual(["The Poet"]);
    expect(plan.problems).toEqual(["No profile is called «Nobody»."]);
    expect(planTeamChanges("provocateur", provocateurs, { create: [draft("The Poet")] }, { language: "en" }).problems[0]).toMatch(/already exists/);
  });

  it("writes a file that keeps the keys it does not know, and is a proposal applied whole that may delete the book's files", () => {
    const existing = "---\ntype: provocateur\nid: provocateur:poet\nname: The Poet\nmood: nocturnal\n---\n\nOld prompt.\n";
    const poet = { ...builtinTeamProfiles("en", "provocateur").find((profile) => profile.slug === "poet")!, enabled: false };
    expect(teamFileContent(poet, existing)).toMatch(/mood: nocturnal/);
    const action = { kind: "apply-file-updates" as const, bookId: "b", toolId: "edit-page", owner: "o", repo: "r", branch: "main", sourceRevision: "x", sourceRevisions: { "provocateurs/poet.md": null, "guardians/lawyer.md": "sha" }, generatedAt: "2026-11-28T00:00:00.000Z", updates: [{ path: "provocateurs/poet.md", content: "---\n---\n" }, { path: "guardians/lawyer.md", content: null }] };
    expect(isWholeProposal(action as never)).toBe(true);
    expect(isValidAssistantActionShape(action as never)).toBe(true);
  });

  it("checks that new profiles are as many as asked, named apart, and give what their family gives", () => {
    expect(checkNewProfiles("provocateur", [draft("A"), draft("A")], 3, ["The Poet"])).toEqual(["2 profiles instead of 3", "two profiles have the same name"]);
    expect(checkNewProfiles("provocateur", [draft("The Poet")], 1, ["The Poet"])).toEqual(["«the poet» is the name of a profile the book has"]);
    expect(checkNewProfiles("guardian", [draft("The Keeper", "ideas")], 1, [])).toEqual(["«The Keeper»: a Guardian gives defence, objections, connections"]);
  });
});

describe("the pages with the Copilot", () => {
  it("are the pages of their routes, and a request that names Provocateurs or Guardians (or the old sentinels) is about them", () => {
    expect(pageIdForRoute(parseAppRoute("/app/books/book-1/provocateurs"))).toBe("provocateurs");
    expect(pageIdForRoute(parseAppRoute("/app/books/book-1/guardians"))).toBe("guardians");
    expect(pageIdForPrompt("create a provocateur who thinks like a hacker")).toBe("provocateurs");
    expect(pageIdForPrompt("crea un provocatore che pensa come un hacker")).toBe("provocateurs");
    expect(pageIdForPrompt("spegni i guardiani")).toBe("guardians");
    expect(pageIdForPrompt("spegni le sentinelle")).toBe("guardians");
    expect(pageIdForPrompt("turn off all the readers")).toBe("readers");
  });

  it("tells the model every profile of the family on one line, with its origin, what it gives, its workflows and its router task", () => {
    const text = teamStateText("provocateur", family("provocateur"), { scope: "book", selected: "The Poet (provocateur:poet)" });
    expect(text).toMatch(/^Provocateurs: 10 \(1 custom\); 10 on\./);
    expect(text).toContain("- on · The Hacker · provocateur:custom:the-hacker · custom (provocateurs/the-hacker.md) · audacity 8/10");
    expect(text).toContain("router task provocateurs");
    expect(text).toContain("selected: The Poet (provocateur:poet)");
    expect(teamStateText("guardian", family("guardian"), null)).toContain("The Lawyer · guardian:custom:lawyer · custom (account)");
  });
});
