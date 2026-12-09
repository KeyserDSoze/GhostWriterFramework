import type { ComponentType } from "react";
import { BookOpen, BookOpenText, Brain, BrainCircuit, ClipboardCheck, Clapperboard, Download, Feather, FileText, Images, LayoutDashboard, Library, ListChecks, ListTree, Network, PenLine, Plane, Search, ShieldAlert, ShieldCheck, ShieldHalf, Settings, SlidersHorizontal, Sparkles, Telescope, UsersRound, Users } from "lucide-react";
import { HighlighterIcon } from "@/components/layout/HighlighterIcon";

/** The groups of the menu of a book. The ones an author reaches for every day are open; `check` and `materials` stay closed until opened (and then stay as left). */
export type BookMenuGroupId = "book" | "design" | "scripting" | "writing" | "autopilot" | "team" | "check" | "materials";

export interface BookMenuPage {
  /** What the page is called, in the always-loaded texts: the menu is drawn before any page loads its own. */
  labelKey: string;
  href: string;
  /** A Lucide icon, or any component that takes a `className` (the highlighter is drawn by the menu itself). */
  icon: ComponentType<{ className?: string }>;
}

export interface BookMenuItem extends BookMenuPage {
  /** The pages that live under this entry (the members of the team): the entry is current on them and its group opens. They are rows of the menu only when `expandable`, else they open from the entry's own page. */
  members?: BookMenuMember[];
  /** The members are drawn as sub-rows under the entry, which opens and closes them (the Team and its Squads, Director, Ghostwriters…). */
  expandable?: boolean;
  /** The pages under this address belong to the entry too (one research is a page of Research): its group opens on them. */
  ownsSubpages?: boolean;
  /** Other addresses whose pages belong to the entry (every page of a chapter is Writing). */
  ownsPrefixes?: string[];
}

export interface BookMenuMember extends BookMenuPage {
  id: string;
}

export interface BookMenuGroup {
  id: BookMenuGroupId;
  titleKey: string;
  items: BookMenuItem[];
  /** Closed until the author opens it (and then as the author leaves it). */
  collapsedByDefault?: boolean;
}

/**
 * The menu of a book, in the order an author works: the Book itself; the three environments (Design with its pages, then Scripting and Writing, each one page); the
 * Autopilot (live, configuration); the Team (one page, from which each member of the team opens); and two groups that stay closed until needed, Check & publish and
 * Materials. Every page of a book is reached from exactly one entry: a row of the menu, or a member of an entry (`members`). The canon and the settings of the book are drawn
 * apart by the sidebar. A group of one entry is drawn as that entry, under its own name, with no title above it.
 */
export function bookMenuGroups(bookId: string, { sagaHref }: { sagaHref?: string } = {}): BookMenuGroup[] {
  const root = `/app/books/${bookId}`;
  const team: BookMenuMember[] = [
    { id: "squads", labelKey: "nav.squads", href: `${root}/team/squads`, icon: ListChecks },
    { id: "director", labelKey: "director.title", href: `${root}/director`, icon: Clapperboard },
    { id: "brainstormer", labelKey: "nav.brainstormer", href: `${root}/brainstormer`, icon: Sparkles },
    { id: "ghostwriters", labelKey: "ghostwriters.title", href: `${root}/ghostwriters`, icon: Feather },
    { id: "researchers", labelKey: "nav.researchers", href: `${root}/researchers`, icon: Telescope },
    { id: "provocateurs", labelKey: "routing.task.provocateurs", href: `${root}/provocateurs`, icon: Sparkles },
    { id: "guardians", labelKey: "routing.task.guardians", href: `${root}/guardians`, icon: ShieldHalf },
    { id: "auditors", labelKey: "nav.auditors", href: `${root}/auditors`, icon: ShieldCheck },
    { id: "evaluation-style", labelKey: "evaluationStyle.title", href: `${root}/evaluation-style`, icon: ClipboardCheck },
    { id: "simulated-readers", labelKey: "readerPersonas.title", href: `${root}/simulated-readers`, icon: Users },
  ];
  return [
    {
      id: "book",
      titleKey: "nav.groupBook",
      items: [
        { labelKey: "nav.bookOverview", href: root, icon: BookOpen },
        { labelKey: "dashboard.title", href: `${root}/dashboard`, icon: LayoutDashboard },
        { labelKey: "nav.bookMemory", href: `${root}/memory`, icon: Brain },
        // The saga the book belongs to (or the saga itself): only for a book that has one.
        ...(sagaHref ? [{ labelKey: "nav.saga", href: sagaHref, icon: Library }] : []),
        { labelKey: "bookPage.bookSettings", href: `${root}/settings`, icon: Settings },
      ],
    },
    {
      id: "design",
      titleKey: "nav.groupDesign",
      items: [
        { labelKey: "nav.outline", href: `${root}/planning`, icon: ListTree },
        { labelKey: "nav.bible", href: `${root}/planning/bible`, icon: BookOpenText },
        { labelKey: "nav.studio", href: `${root}/planning/studio`, icon: Sparkles },
        { labelKey: "nav.network", href: `${root}/planning/network`, icon: Network },
        { labelKey: "nav.memory", href: `${root}/planning/memory`, icon: BrainCircuit },
      ],
    },
    { id: "scripting", titleKey: "nav.groupScripting", items: [{ labelKey: "nav.groupScripting", href: `${root}/scripting`, icon: FileText, ownsSubpages: true }] },
    { id: "writing", titleKey: "nav.groupWriting", items: [{ labelKey: "nav.groupWriting", href: `${root}/writing`, icon: PenLine, ownsSubpages: true, ownsPrefixes: [`${root}/chapters/`] }] },
    {
      id: "autopilot",
      titleKey: "autopilot.title",
      items: [
        { labelKey: "nav.autopilotLive", href: `${root}/autopilot`, icon: Plane },
        { labelKey: "nav.autopilotSettings", href: `${root}/autopilot/settings`, icon: SlidersHorizontal },
      ],
    },
    { id: "team", titleKey: "nav.team", items: [{ labelKey: "nav.team", href: `${root}/team`, icon: UsersRound, members: team, expandable: true }] },
    {
      id: "check",
      titleKey: "nav.groupCheck",
      collapsedByDefault: true,
      items: [
        { labelKey: "reader.title", href: `${root}/reader`, icon: BookOpenText },
        { labelKey: "audit.title", href: `${root}/audit`, icon: ShieldAlert },
        { labelKey: "export.title", href: `${root}/export`, icon: Download },
      ],
    },
    {
      id: "materials",
      titleKey: "nav.groupMaterials",
      collapsedByDefault: true,
      items: [
        { labelKey: "research.title", href: `${root}/research`, icon: Search, ownsSubpages: true },
        { labelKey: "nav.bookAnnotations", href: `${root}/annotations`, icon: HighlighterIcon },
        { labelKey: "assets.title", href: `${root}/assets`, icon: Images },
      ],
    },
  ];
}

function normalized(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}

/** Whether the page at `path` is the entry's own page, one of its members, or under it. */
function owns(item: BookMenuItem, path: string): boolean {
  return item.href === path
    || (item.members?.some((member) => member.href === path) ?? false)
    || (item.ownsSubpages === true && path.startsWith(`${item.href}/`))
    || (item.ownsPrefixes?.some((prefix) => path.startsWith(prefix)) ?? false);
}

/** The entry of the menu the page at `pathname` belongs to, with its group: the one marked current. `null` for a page the menu does not hold (a canon entry, a paragraph). */
export function bookMenuEntryOf(groups: readonly BookMenuGroup[], pathname: string): { group: BookMenuGroup; item: BookMenuItem } | null {
  const path = normalized(pathname);
  for (const group of groups) {
    const exact = group.items.find((item) => item.href === path);
    if (exact) return { group, item: exact };
  }
  for (const group of groups) {
    const item = group.items.find((entry) => owns(entry, path));
    if (item) return { group, item };
  }
  return null;
}

/** The group that holds the page at `pathname`. */
export function bookMenuGroupOf(groups: readonly BookMenuGroup[], pathname: string): BookMenuGroupId | null {
  return bookMenuEntryOf(groups, pathname)?.group.id ?? null;
}

/** The page at `pathname` when it is a member of an entry (a member of the team): where it sits, for the trail above it. */
export function bookMenuMemberOf(groups: readonly BookMenuGroup[], pathname: string): { item: BookMenuItem; member: BookMenuMember } | null {
  const path = normalized(pathname);
  for (const group of groups) {
    for (const item of group.items) {
      const member = item.members?.find((entry) => entry.href === path);
      if (member) return { item, member };
    }
  }
  return null;
}

/** Every page of the book the menu knows, with the group it is under and the entry it belongs to: the pages the quick jump offers. */
export function bookMenuPages(groups: readonly BookMenuGroup[]): Array<BookMenuPage & { groupId: BookMenuGroupId; groupTitleKey: string; parentLabelKey?: string }> {
  return groups.flatMap((group) => group.items.flatMap((item) => [
    { labelKey: item.labelKey, href: item.href, icon: item.icon, groupId: group.id, groupTitleKey: group.titleKey },
    ...(item.members ?? []).map((member) => ({ labelKey: member.labelKey, href: member.href, icon: member.icon, groupId: group.id, groupTitleKey: group.titleKey, parentLabelKey: item.labelKey })),
  ]));
}
