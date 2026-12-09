import "@/i18n/shell";
import { useMemo } from "react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BellRing } from "lucide-react";
import { useActiveBooks } from "@/autopilot/useActiveBooks";
import { usePilot } from "@/autopilot/usePilot";
import { designEntryState, waitingSynopsisDrafts } from "@/environment/designReadiness";
import { needsYou, type NeedItem } from "@/environment/needsYou";
import { useBookUnits } from "@/environment/useBookUnits";
import { outlineCounts } from "@/outline/entryState";
import { browserOutlineSource } from "@/outline/outlineSource";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { useSettingsStore } from "@/store/settingsStore";

function label(t: ReturnType<typeof useTranslation>["t"], item: NeedItem): string {
  if (item.kind === "pilot") return item.label;
  if (item.kind === "autopilot") return t("nav.needs.autopilot", { state: t(`autopilot.hub.state.${item.state}`) });
  return t(item.kind === "drafts" ? "nav.needs.drafts" : "nav.needs.approve", { count: item.count });
}

/**
 * «Needs you», at the top of the menu of a book: what waits for the author, each with its link, and nothing at all when nothing waits. It reads the saved Synopsis with the same rules as its page
 * (`needsYou`), again after every move to another page and whenever another part of the app changes the book's files.
 */
export function NeedsYou({ bookId, onNavigate }: { bookId: string; onNavigate?: (() => void) | undefined }) {
  const { t, i18n } = useTranslation();
  const pilot = usePilot(bookId);
  const location = useLocation();
  const book = useSettingsStore((state) => state.settings.books.find((entry) => entry.id === bookId));
  const { branch, ready } = useWorkingBranch(bookId);
  const source = useMemo(() => (book && ready ? browserOutlineSource(book, branch) : null), [book, branch, ready]);
  const units = useBookUnits(source, { outline: true, drafts: true, refreshKey: location.pathname });
  const active = useActiveBooks().find((entry) => entry.id === bookId) ?? null;
  const counts = useMemo(() => {
    if (!units.loaded) return null;
    const waiting = waitingSynopsisDrafts(units.synopsisCandidates, units.entries);
    const states = new Map(units.entries.map((entry) => [entry.number, designEntryState(entry, units.ledgers.design, waiting.get(entry.number))]));
    return outlineCounts(units.entries.map((entry) => entry.number), states, new Set());
  }, [units.loaded, units.entries, units.ledgers.design, units.synopsisCandidates]);
  const items = needsYou({ bookId, counts, autopilot: active, pilot, language: i18n.resolvedLanguage ?? i18n.language });
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="needs-you-title" data-needs-you="" className="rounded-lg border border-layer bg-amber-500/10 p-1.5">
      <h2 id="needs-you-title" className="flex items-center gap-1.5 px-1.5 py-1 text-xs font-semibold uppercase tracking-wide text-foreground">
        <BellRing className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{t("nav.needsYou")}
      </h2>
      <ul className="space-y-0.5">
        {items.map((item) => (
          <li key={item.kind}>
            <Link to={item.href} onClick={onNavigate} data-needs={item.kind} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11">
              <span className="min-w-0 flex-1">{label(t, item)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
