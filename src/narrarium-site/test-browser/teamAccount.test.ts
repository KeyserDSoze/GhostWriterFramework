import { describe, expect, it } from "vitest";
import { accountTeamProfiles, type TeamAccountSettings } from "narrarium-engine";
import { mergeAccountTeam, removeAccountTeamEntry, upsertAccountTeamEntry } from "@/team/accountTeam";
import { importedTeamProfile, isLegacyTeamProfile } from "@/team/teamFiles";
import { migrateTeamSettings } from "@/team/teamSettings";
import type { AppSettings } from "@/types/settings";

// The account side of the editorial team (mandate 2 §4, D10): `settings.team` keeps each family's profiles as the texts of their files, with tombstones; two
// copies that diverged keep every profile in its newest version (or its deletion); and the settings of the old container (its route, the tag of its models,
// the switch of its Copilot tool) are copied to both families where they have none, once.

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 2, 8, minutes));
const text = (family: "provocateur" | "guardian", name: string) => `---\ntype: ${family}\nid: ${family}:custom:${name}\nname: ${name}\n---\n\nThink like ${name}.\n`;

describe("the account's Provocateurs and Guardians", () => {
  it("are written family by family, and a removal is a tombstone that keeps the old id, even of a profile read from the old container", () => {
    let team = upsertAccountTeamEntry(undefined, "guardian", { id: "guardian:custom:lawyer", slug: "lawyer", text: text("guardian", "lawyer") }, at(0));
    team = upsertAccountTeamEntry(team, "provocateur", { id: "provocateur:custom:hacker", slug: "hacker", text: text("provocateur", "hacker") }, at(1));
    expect(team.version).toBe(1);
    expect(accountTeamProfiles({ team }).map((profile) => [profile.id, profile.family])).toEqual([["provocateur:custom:hacker", "provocateur"], ["guardian:custom:lawyer", "guardian"]]);
    // The old entry is still to move: removing the profile it is read as leaves a tombstone under the new id, with the old one, and the old entry is not read again.
    const legacy = { version: 1 as const, entries: [{ id: "wildcard:custom:poet2", slug: "poet2", text: "---\ntype: wildcard\nid: wildcard:custom:poet2\nname: Poet Two\ngroup: provocateur\n---\n", updatedAt: at(0).toISOString() }] };
    expect(accountTeamProfiles({ team, legacy }).map((profile) => profile.id)).toContain("provocateur:custom:poet2");
    team = removeAccountTeamEntry(team, "provocateur", { id: "provocateur:custom:poet2", slug: "poet2", legacyId: "wildcard:custom:poet2" }, at(2));
    expect(team.provocateurs?.entries?.[(team.provocateurs?.entries?.length ?? 0) - 1]).toEqual({ id: "provocateur:custom:poet2", slug: "poet2", text: "", updatedAt: at(2).toISOString(), deletedAt: at(2).toISOString(), legacyId: "wildcard:custom:poet2" });
    expect(accountTeamProfiles({ team, legacy }).map((profile) => profile.id)).not.toContain("provocateur:custom:poet2");
  });

  it("two copies that diverged keep every profile of each family in its newest version, a deletion is not brought back, and what this app does not know is kept", () => {
    const base = upsertAccountTeamEntry(undefined, "guardian", { id: "guardian:custom:a", slug: "a", text: text("guardian", "a") }, at(0));
    const here = { ...removeAccountTeamEntry(base, "guardian", { id: "guardian:custom:a", slug: "a" }, at(5)), future: { kept: true } } as TeamAccountSettings;
    const there = upsertAccountTeamEntry(upsertAccountTeamEntry(base, "guardian", { id: "guardian:custom:a", slug: "a", text: text("guardian", "a-edited") }, at(3)), "provocateur", { id: "provocateur:custom:b", slug: "b", text: text("provocateur", "b") }, at(4));
    const merged = mergeAccountTeam(here, there)!;
    expect(merged.guardians?.entries?.map((entry) => [entry.id, Boolean(entry.deletedAt)])).toEqual([["guardian:custom:a", true]]);
    expect(merged.provocateurs?.entries?.map((entry) => entry.id)).toEqual(["provocateur:custom:b"]);
    expect((merged as Record<string, unknown>).future).toEqual({ kept: true });
    expect(mergeAccountTeam(undefined, undefined)).toBeUndefined();
  });
});

describe("the settings of the old container", () => {
  const settings = (): Pick<AppSettings, "taskRouting" | "aiIntegrations" | "copilotTools"> => ({
    taskRouting: { wildcards: { primary: { integrationId: "int-1", model: "model-a" }, fallbacks: [] }, guardians: { primary: { integrationId: "int-1", model: "model-g" }, fallbacks: [] } },
    aiIntegrations: [{ id: "int-1", name: "One", provider: "openai", endpoint: "", apiKey: "", chatModels: [{ id: "m1", name: "model-a", capabilities: ["review", "wildcards"] }, { id: "m2", name: "model-b", capabilities: ["default"] }] }] as AppSettings["aiIntegrations"],
    copilotTools: { schemaVersion: 1, toolOverrides: { "ask-wildcards": { enabled: false } } },
  });

  it("are copied to each family that has none of its own, and nothing is removed; a second run copies nothing", () => {
    const before = settings();
    const { patch, changes } = migrateTeamSettings(before);
    expect(changes).toEqual(["route:provocateurs", "tag:int-1/m1", "tool:ask-provocateurs", "tool:ask-guardians"]);
    expect(patch.taskRouting?.provocateurs).toEqual(before.taskRouting?.wildcards);
    expect(patch.taskRouting?.guardians?.primary?.model).toBe("model-g");
    expect(patch.taskRouting?.wildcards).toEqual(before.taskRouting?.wildcards);
    expect(patch.aiIntegrations?.[0].chatModels?.[0].capabilities).toEqual(["review", "wildcards", "provocateurs", "guardians"]);
    expect(patch.aiIntegrations?.[0].chatModels?.[1]).toBe(before.aiIntegrations[0].chatModels?.[1]);
    expect(patch.copilotTools?.toolOverrides).toEqual({ "ask-wildcards": { enabled: false }, "ask-provocateurs": { enabled: false }, "ask-guardians": { enabled: false } });
    expect(migrateTeamSettings({ ...before, ...patch } as typeof before)).toEqual({ patch: {}, changes: [] });
  });
});

describe("a profile file imported into a family", () => {
  it("takes the family of the page, reads an old voice's file by its group, and refuses one of the other family", () => {
    expect(importedTeamProfile("provocateur", "bard.provocateur.md", text("provocateur", "bard"))).toMatchObject({ id: "provocateur:custom:bard", slug: "bard", family: "provocateur" });
    expect(importedTeamProfile("guardian", "lawyer.wildcard.md", "---\ntype: wildcard\nid: wildcard:custom:lawyer\nname: The Lawyer\ngroup: sentinel\n---\n\nRead.\n")).toMatchObject({ id: "guardian:custom:lawyer", family: "guardian", legacyId: "wildcard:custom:lawyer" });
    expect(() => importedTeamProfile("provocateur", "lawyer.wildcard.md", "---\ntype: wildcard\nid: wildcard:custom:lawyer\nname: The Lawyer\ngroup: sentinel\n---\n")).toThrow(/is a Guardian/);
    expect(() => importedTeamProfile("guardian", "bard.md", text("provocateur", "bard"))).toThrow(/is a Provocateur/);
    expect(() => importedTeamProfile("guardian", "huge.md", "x".repeat(70 * 1024))).toThrow(/larger than 64 KB/);
  });

  it("is still the old container's while it is read from there: a book's old file, or an account's entry not moved yet", () => {
    const legacy = { entries: [{ id: "wildcard:custom:hacker", slug: "hacker", text: "x", updatedAt: at(0).toISOString() }] };
    expect(isLegacyTeamProfile({ source: "book", path: "wildcards/poet.md" }, {})).toBe(true);
    expect(isLegacyTeamProfile({ source: "book", path: "provocateurs/poet.md" }, {})).toBe(false);
    expect(isLegacyTeamProfile({ source: "account", legacyId: "wildcard:custom:hacker", id: "provocateur:custom:hacker" } as never, { wildcards: legacy })).toBe(true);
    expect(isLegacyTeamProfile({ source: "account", legacyId: "wildcard:custom:hacker", id: "provocateur:custom:hacker" } as never, { wildcards: { entries: [{ ...legacy.entries[0], migratedTo: "team" } as never] } })).toBe(false);
  });
});
