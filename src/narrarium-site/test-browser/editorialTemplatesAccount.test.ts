import { describe, expect, it } from "vitest";
import { ACCOUNT_SYNC_SCHEMA_VERSION, type LocalAccountSnapshot } from "@/account/types";
import { initialAccountManifest } from "@/account/vectorClock";
import { parseAccountRepositoryFiles, serializeAccountRepository } from "@/account/serialization";
import { reconciledAccountData } from "@/account/accountSync";
import { assertOfflineSettingsPatchAllowed, projectSafeSettings, OFFLINE_EDITABLE_SETTINGS_KEYS, SAFE_SETTINGS_KEYS } from "@/drive/settingsCache";
import { migrateSettings } from "@/drive/cloudSettingsClient";
import { emptyCostsFile } from "@/costs/model";
import { EDITORIAL_TEMPLATE_TOMBSTONE_DAYS, liveAccountTemplates, mergeAccountTemplates, newTemplateId, removeAccountTemplate, upsertAccountTemplate, type EditorialTemplateAccountSettings, type StoredEditorialTemplate } from "@/editorial/accountTemplates";
import { accountTemplatesOf, allTemplates } from "@/editorial/runTemplates";
import { DEFAULT_SETTINGS, type AppSettings } from "@/types/settings";

// The author's run presets in the account's settings (`settings.editorialTemplates`): written one by one, deleted as tombstones, merged when two copies diverged (the
// newest version of each, a deletion not brought back), carried by the settings that sync and the offline cache, read by the page and the launcher.

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 2, 8, minutes));
const template = (id: string, name = id): StoredEditorialTemplate => ({ id, name, description: "", kinds: ["chapter-design"], request: { rounds: { count: 2 } } });

describe("the account's run presets", () => {
  it("are added at the end, replaced where they are, and a removal is a tombstone", () => {
    let settings = upsertAccountTemplate(undefined, template("tpl-a"), at(0));
    settings = upsertAccountTemplate(settings, template("tpl-b"), at(1));
    settings = upsertAccountTemplate(settings, template("tpl-a", "Renamed"), at(2));
    expect(settings.version).toBe(1);
    expect(settings.entries?.map((entry) => [entry.id, entry.template?.name])).toEqual([["tpl-a", "Renamed"], ["tpl-b", "tpl-b"]]);
    settings = removeAccountTemplate(settings, "tpl-a", at(3));
    expect(settings.entries?.[0]).toEqual({ id: "tpl-a", updatedAt: at(3).toISOString(), deletedAt: at(3).toISOString() });
    expect(liveAccountTemplates(settings).map((entry) => entry.id)).toEqual(["tpl-b"]);
  });

  it("drop old tombstones when written, and keep an entry this app cannot read as it was", () => {
    const old = new Date(at(0).getTime() - (EDITORIAL_TEMPLATE_TOMBSTONE_DAYS + 1) * 86_400_000);
    const stored = { version: 1 as const, entries: [{ id: "tpl-old", updatedAt: old.toISOString(), deletedAt: old.toISOString() }, { id: "tpl-future", updatedAt: at(0).toISOString(), template: { shape: "newer" } } as never] };
    const next = upsertAccountTemplate(stored, template("tpl-new"), at(1));
    expect(next.entries?.map((entry) => entry.id)).toEqual(["tpl-future", "tpl-new"]);
    expect(next.entries?.[0]).toEqual(stored.entries[1]);
  });

  it("two copies that diverged keep every preset in its newest version, a deletion is not brought back, and what this app does not know is kept", () => {
    const base = upsertAccountTemplate(undefined, template("tpl-a", "Base"), at(0));
    const here = { ...removeAccountTemplate(base, "tpl-a", at(5)), future: { kept: true } } as EditorialTemplateAccountSettings;
    const there = upsertAccountTemplate(upsertAccountTemplate(base, template("tpl-a", "Edited"), at(3)), template("tpl-b"), at(4));
    const merged = mergeAccountTemplates(here, there)!;
    expect(merged.entries?.map((entry) => [entry.id, Boolean(entry.deletedAt)])).toEqual([["tpl-a", true], ["tpl-b", false]]);
    expect((merged as Record<string, unknown>).future).toEqual({ kept: true });
    // The same moment: a deletion wins; the order of the copies does not change the result.
    const deleted = removeAccountTemplate(base, "tpl-a", at(9));
    const edited = upsertAccountTemplate(base, template("tpl-a", "Edited"), at(9));
    expect(mergeAccountTemplates(deleted, edited)!.entries?.[0].deletedAt).toBeTruthy();
    expect(mergeAccountTemplates(edited, deleted)!.entries?.[0].deletedAt).toBeTruthy();
    expect(mergeAccountTemplates(undefined, undefined)).toBeUndefined();
    expect(mergeAccountTemplates(undefined, there)!.entries).toHaveLength(2);
  });

  it("new ids are valid ids of a template, and differ", () => {
    const ids = new Set(Array.from({ length: 20 }, () => newTemplateId()));
    expect(ids.size).toBe(20);
    for (const id of ids) expect(id).toMatch(/^tpl-[a-z0-9]{12}$/);
  });

  it("are read by the interface as templates, after the built-in ones; what is not a template is left out", () => {
    const settings: AppSettings = { ...DEFAULT_SETTINGS, editorialTemplates: { version: 1, entries: [{ id: "tpl-a", updatedAt: at(0).toISOString(), template: template("tpl-a", "Mine") }, { id: "tpl-bad", updatedAt: at(0).toISOString(), template: "nope" as never }, { id: "tpl-gone", updatedAt: at(1).toISOString(), deletedAt: at(1).toISOString() }] } };
    expect(accountTemplatesOf(settings).map((entry) => entry.id)).toEqual(["tpl-a"]);
    expect(allTemplates(settings, "it").map((entry) => entry.name)).toEqual(["Completa", "Leggera", "Minima", "Mine"]);
    expect(allTemplates({}, "en").map((entry) => entry.name)).toEqual(["Complete", "Light", "Minimal"]);
  });
});

describe("the run presets in the settings that sync and the offline cache", () => {
  const withTemplates = (): AppSettings => ({ ...DEFAULT_SETTINGS, editorialTemplates: upsertAccountTemplate(undefined, template("tpl-a"), at(0)) });
  const snapshot = (settings: AppSettings, clock: Record<string, number> = { "device-a": 1 }): LocalAccountSnapshot => ({ dirty: true, manifest: { ...initialAccountManifest("device-a"), vectorClock: clock }, data: { schemaVersion: ACCOUNT_SYNC_SCHEMA_VERSION, settings, costs: emptyCostsFile(), clipboard: [], chats: [] } });

  it("travel in settings.json and come back as they were", async () => {
    const serialized = await serializeAccountRepository(snapshot(withTemplates()));
    expect(JSON.parse(serialized.files.get("settings.json")!).editorialTemplates).toEqual(withTemplates().editorialTemplates);
    expect(parseAccountRepositoryFiles(serialized.files).data.settings.editorialTemplates).toEqual(withTemplates().editorialTemplates);
  });

  it("are merged when the account diverged, whichever copy the author keeps", async () => {
    const mine = withTemplates();
    const theirs: AppSettings = { ...DEFAULT_SETTINGS, editorialTemplates: upsertAccountTemplate(undefined, template("tpl-b"), at(1)) };
    const data = await reconciledAccountData({ local: snapshot(mine), remotes: [{ backend: "github", manifest: { ...initialAccountManifest("device-b"), vectorClock: { "device-b": 1 } }, data: snapshot(theirs).data }] as never }, "local");
    expect(data.settings.editorialTemplates?.entries?.map((entry) => entry.id)).toEqual(["tpl-a", "tpl-b"]);
  });

  it("survive the settings' migration and the offline cache, and can be changed offline", () => {
    expect(migrateSettings(withTemplates()).editorialTemplates).toEqual(withTemplates().editorialTemplates);
    expect(migrateSettings({ ...DEFAULT_SETTINGS }).editorialTemplates).toBeUndefined();
    expect(SAFE_SETTINGS_KEYS).toContain("editorialTemplates");
    expect(OFFLINE_EDITABLE_SETTINGS_KEYS).toContain("editorialTemplates");
    expect(projectSafeSettings(withTemplates()).editorialTemplates).toEqual(withTemplates().editorialTemplates);
    expect("editorialTemplates" in projectSafeSettings(DEFAULT_SETTINGS)).toBe(false);
    const current = DEFAULT_SETTINGS;
    expect(() => assertOfflineSettingsPatchAllowed(current, { editorialTemplates: withTemplates().editorialTemplates })).not.toThrow();
  });
});
