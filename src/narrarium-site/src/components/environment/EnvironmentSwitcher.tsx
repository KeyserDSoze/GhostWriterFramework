import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FileText, ListTree, PenLine } from "lucide-react";
import { cn } from "@/lib/utils";
import { useBooksStore } from "@/store/booksStore";
import { useOutlineFocusStore } from "@/store/outlineFocusStore";
import { ENVIRONMENTS, chapterSlugOf, environmentHref, environmentOfPath, type EnvironmentId } from "@/environment/routes";
import "@/i18n/environmentSwitcher";

const LABELS: Record<EnvironmentId, string> = { design: "environmentSwitcher.design", scripting: "environmentSwitcher.scripting", writing: "environmentSwitcher.writing" };
const ICONS = { design: ListTree, scripting: FileText, writing: PenLine } as const;

/**
 * The three environments of the book, on every page of one of them (mandate 2 §2): Design, Scripting, Writing, the current one marked, each link keeping
 * the chapter the page is about (the entry of the Synopsis that has the focus, the chapter of a Script or of a page of prose). Three equal columns on a
 * phone, never wider than the screen; reached with the keyboard as any link.
 */
export function EnvironmentSwitcher() {
  const { t } = useTranslation();
  const location = useLocation();
  const place = environmentOfPath(location.pathname, location.search);
  const focused = useOutlineFocusStore((state) => (place && state.bookId === place.bookId ? state.number : null));
  const chapters = useBooksStore((state) => (place ? state.structures[place.bookId]?.chapters : undefined));
  if (!place) return null;
  const number = place.chapterNumber ?? (place.environment === "design" ? focused ?? undefined : undefined);
  const slug = place.chapterSlug ?? chapterSlugOf(chapters ?? [], number);
  const chapter = { ...(slug ? { slug } : {}), ...(number ? { number } : {}) };
  return (
    <nav aria-label={t("environmentSwitcher.label")} data-environment={place.environment} className="mb-4 flex flex-wrap items-center gap-2">
      <ul className="grid w-full grid-cols-3 gap-1 rounded-xl border border-layer bg-card p-1 shadow-sm sm:inline-grid sm:w-auto">
        {ENVIRONMENTS.map((environment) => {
          const Icon = ICONS[environment];
          const current = environment === place.environment;
          return (
            <li key={environment} className="min-w-0">
              <Link
                to={environmentHref(place.bookId, environment, chapter)}
                aria-current={current ? "true" : undefined}
                data-environment-link={environment}
                className={cn(
                  "flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11",
                  current ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{t(LABELS[environment])}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      {number ? <span className="text-xs text-muted-foreground">{t("environmentSwitcher.chapter", { number })}</span> : null}
    </nav>
  );
}
