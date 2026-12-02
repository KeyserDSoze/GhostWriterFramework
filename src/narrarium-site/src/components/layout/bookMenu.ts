import type { ComponentType } from "react";
import { BookOpen, BookOpenText, BrainCircuit, ClipboardCheck, Clapperboard, Download, Feather, Images, LayoutDashboard, Library, ListTree, Network, Plane, Search, ShieldAlert, ShieldCheck, SlidersHorizontal, Sparkles, Users } from "lucide-react";
import { HighlighterIcon } from "@/components/layout/HighlighterIcon";

/**
 * Planning is a group of direct book pages: the Synopsis, its shared Bible and the Studio of the design. `outlineReady: false` leaves it out, as the menu
 * was before these pages existed.
 */
export const OUTLINE_PAGE_READY = true;

export type BookMenuGroupId = "book" | "planning" | "autopilot" | "profiles" | "evaluation" | "tools";

export interface BookMenuItem {
  /** The key of its label in the always-loaded texts: the menu is drawn before any page loads its own. */
  labelKey: string;
  href: string;
  /** Legacy addresses that identify the same page without changing its canonical menu link. */
  aliases?: string[];
  /** A Lucide icon, or any component that takes a `className` (the highlighter is drawn by the menu itself). */
  icon: ComponentType<{ className?: string }>;
  /** The pages under this address belong to the entry too (one research is a page of Research): its group opens on them. */
  ownsSubpages?: boolean;
}

export interface BookMenuGroup {
  id: BookMenuGroupId;
  titleKey: string;
  items: BookMenuItem[];
}

/**
 * The menu of a book, as the owner chose it: Book (overview, dashboard, outline, reader, annotations, export), Autopilot (live, configuration), Profiles
 * (director, Brainstormer, ghostwriters, evaluation style, simulated readers, wildcards) and Tools (audit, research, assets). The canon and the settings of the book
 * are drawn apart by the sidebar.
 */
export function bookMenuGroups(bookId: string, { outlineReady = OUTLINE_PAGE_READY, sagaHref }: { outlineReady?: boolean; sagaHref?: string } = {}): BookMenuGroup[] {
  const root = `/app/books/${bookId}`;
  return [
    {
      id: "book",
      titleKey: "nav.groupBook",
      items: [
        { labelKey: "nav.bookOverview", href: root, icon: BookOpen },
        { labelKey: "dashboard.title", href: `${root}/dashboard`, icon: LayoutDashboard },
        // The saga the book belongs to (or the saga itself): only for a book that has one.
        ...(sagaHref ? [{ labelKey: "nav.saga", href: sagaHref, icon: Library }] : []),
      ],
    },
    ...(outlineReady ? [{
      id: "planning" as const,
      titleKey: "nav.groupPlanning",
      items: [
        { labelKey: "nav.outline", href: `${root}/planning`, icon: ListTree },
        { labelKey: "nav.bible", href: `${root}/planning/bible`, icon: BookOpenText },
        { labelKey: "nav.studio", href: `${root}/planning/studio`, icon: Sparkles },
        { labelKey: "nav.network", href: `${root}/planning/network`, icon: Network },
        { labelKey: "nav.memory", href: `${root}/planning/memory`, icon: BrainCircuit },
      ],
    }] : []),
    {
      id: "autopilot",
      titleKey: "autopilot.title",
      items: [
        { labelKey: "nav.autopilotLive", href: `${root}/autopilot`, icon: Plane },
        { labelKey: "nav.autopilotSettings", href: `${root}/autopilot/settings`, icon: SlidersHorizontal },
      ],
    },
    {
      id: "profiles",
      titleKey: "nav.groupProfiles",
      items: [
        { labelKey: "director.title", href: `${root}/director`, icon: Clapperboard },
        { labelKey: "nav.brainstormer", href: `${root}/brainstormer`, icon: Sparkles },
        { labelKey: "ghostwriters.title", href: `${root}/ghostwriters`, icon: Feather },
      ],
    },
    {
      id: "evaluation",
      titleKey: "nav.groupEvaluation",
      items: [
        { labelKey: "nav.auditors", href: `${root}/auditors`, icon: ShieldCheck },
        { labelKey: "evaluationStyle.title", href: `${root}/evaluation-style`, icon: ClipboardCheck },
        { labelKey: "readerPersonas.title", href: `${root}/simulated-readers`, icon: Users },
        { labelKey: "nav.wildcards", href: `${root}/wildcards`, icon: Sparkles },
      ],
    },
    {
      id: "tools",
      titleKey: "nav.groupTools",
      items: [
        { labelKey: "reader.title", href: `${root}/reader`, icon: BookOpenText },
        { labelKey: "nav.bookAnnotations", href: `${root}/annotations`, icon: HighlighterIcon },
        { labelKey: "export.title", href: `${root}/export`, icon: Download },
        { labelKey: "audit.title", href: `${root}/audit`, icon: ShieldAlert },
        { labelKey: "research.title", href: `${root}/research`, icon: Search, ownsSubpages: true },
        { labelKey: "assets.title", href: `${root}/assets`, icon: Images },
      ],
    },
  ];
}

/** The group that holds the page at `pathname`: the one of the entry with that address, or of an entry that owns the pages under it. */
export function bookMenuGroupOf(groups: readonly BookMenuGroup[], pathname: string): BookMenuGroupId | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  for (const group of groups) {
    if (group.items.some((item) => item.href === path || item.aliases?.includes(path) || (item.ownsSubpages && path.startsWith(`${item.href}/`)))) return group.id;
  }
  return null;
}
