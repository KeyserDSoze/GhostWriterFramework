import { describe, expect, it } from "vitest";
import i18n from "@/i18n";
import "@/i18n/shell";
import "@/i18n/outline";
import { bookMenuEntryOf, bookMenuGroupOf, bookMenuGroups, bookMenuMemberOf, bookMenuPages } from "@/components/layout/bookMenu";

const ROOT = "/app/books/book-1";
const groups = bookMenuGroups("book-1", { sagaHref: `${ROOT}/saga` });
const pages = bookMenuPages(groups);
const en = i18n.getFixedT("en");
const it_ = i18n.getFixedT("it");

describe("the model of the menu of a book", () => {
  it("reaches every page from exactly one entry: no address twice, no name twice", () => {
    const hrefs = pages.map((page) => page.href);
    expect(new Set(hrefs).size, "an address in two places").toBe(hrefs.length);
    for (const language of [en, it_]) {
      const names = pages.map((page) => language(page.labelKey));
      expect(new Set(names).size, `a name given to two pages (${language("nav.groupBook")})`).toBe(names.length);
    }
  });

  it("names every page, every group and every member in both languages, and the Italian is not an untranslated key", () => {
    const keys = [...new Set([...pages.map((page) => page.labelKey), ...groups.map((group) => group.titleKey)])];
    for (const key of keys) {
      expect(en(key), `en ${key}`).not.toBe(key);
      expect(it_(key), `it ${key}`).not.toBe(key);
      expect(en(key).length, `en ${key} is short`).toBeLessThanOrEqual(26);
      expect(it_(key).length, `it ${key} is short`).toBeLessThanOrEqual(26);
    }
  });

  it("gives one name to the environments wherever they appear: the group, the switcher and the page", () => {
    expect([en("nav.groupDesign"), it_("nav.groupDesign")]).toEqual(["Design", "Progettazione"]);
    expect([en("outline.title"), it_("outline.title")]).toEqual([en("nav.groupDesign"), it_("nav.groupDesign")]);
    expect([en("nav.groupScripting"), en("nav.groupWriting"), it_("nav.groupWriting")]).toEqual(["Scripting", "Writing", "Scrittura"]);
  });

  it("opens with the groups of every day and keeps the other two closed", () => {
    expect(groups.map((group) => [group.id, group.collapsedByDefault === true])).toEqual([
      ["book", false], ["design", false], ["scripting", false], ["writing", false], ["autopilot", false], ["team", false], ["check", true], ["materials", true],
    ]);
  });

  it("holds the nine members of the team under one entry, and the presets under the Studio", () => {
    const team = groups.find((group) => group.id === "team")?.items[0];
    expect(team?.href).toBe(`${ROOT}/team`);
    expect(team?.members?.map((member) => member.id)).toEqual(["director", "brainstormer", "ghostwriters", "researchers", "provocateurs", "guardians", "auditors", "evaluation-style", "simulated-readers"]);
    const studio = groups.find((group) => group.id === "design")?.items.find((item) => item.href === `${ROOT}/planning/studio`);
    expect(studio?.members?.map((member) => member.href)).toEqual([`${ROOT}/planning/presets`]);
  });

  it.each<[string, string, string]>([
    [ROOT, "book", ROOT],
    [`${ROOT}/memory`, "book", `${ROOT}/memory`],
    [`${ROOT}/planning/memory`, "design", `${ROOT}/planning/memory`],
    [`${ROOT}/planning/presets`, "design", `${ROOT}/planning/studio`],
    [`${ROOT}/scripting/003-the-wreck`, "scripting", `${ROOT}/scripting`],
    [`${ROOT}/chapters/003-the-wreck/paragraphs/2/workspace/draft`, "writing", `${ROOT}/writing`],
    [`${ROOT}/director`, "team", `${ROOT}/team`],
    [`${ROOT}/simulated-readers`, "team", `${ROOT}/team`],
    [`${ROOT}/research/rome`, "materials", `${ROOT}/research`],
    [`${ROOT}/researchers`, "team", `${ROOT}/team`],
    [`${ROOT}/audit`, "check", `${ROOT}/audit`],
  ])("puts %s under %s, current on the entry %s", (path, group, entry) => {
    expect(bookMenuGroupOf(groups, path)).toBe(group);
    expect(bookMenuEntryOf(groups, path)?.item.href).toBe(entry);
  });

  it("holds no page the menu does not know: a canon entry or a paragraph is in no group", () => {
    expect(bookMenuGroupOf(groups, `${ROOT}/canon/characters/mira`)).toBeNull();
    expect(bookMenuGroupOf(groups, "/app/settings")).toBeNull();
  });

  it("tells a member from an entry, for the trail", () => {
    expect(bookMenuMemberOf(groups, `${ROOT}/guardians`)).toMatchObject({ item: { href: `${ROOT}/team` }, member: { id: "guardians" } });
    expect(bookMenuMemberOf(groups, `${ROOT}/team`)).toBeNull();
    expect(bookMenuMemberOf(groups, `${ROOT}/planning/presets`)).toMatchObject({ item: { href: `${ROOT}/planning/studio` } });
  });

  it("lists the pages for the quick jump with the group each is in, and the entry above a member", () => {
    const director = pages.find((page) => page.href === `${ROOT}/director`);
    expect(director).toMatchObject({ groupId: "team", parentLabelKey: "nav.team" });
    expect(pages.find((page) => page.href === `${ROOT}/planning`)).toMatchObject({ groupId: "design" });
    expect(pages.some((page) => page.href === `${ROOT}/saga`)).toBe(true);
    expect(bookMenuPages(bookMenuGroups("book-1")).some((page) => page.href === `${ROOT}/saga`)).toBe(false);
  });
});
