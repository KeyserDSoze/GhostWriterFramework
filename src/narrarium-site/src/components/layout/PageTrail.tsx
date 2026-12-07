import "@/i18n/shell";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import { bookMenuGroups, bookMenuMemberOf } from "@/components/layout/bookMenu";

/**
 * «Where am I» for the pages that sit under another one in the menu (a member of the team under Team, the run presets under the Studio): the page above, as a link, then this page. Every other
 * page is a row of the menu, which marks it, and shows nothing here.
 */
export function PageTrail() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const bookId = /^\/app\/books\/([^/]+)\//.exec(pathname)?.[1];
  if (!bookId) return null;
  const found = bookMenuMemberOf(bookMenuGroups(decodeURIComponent(bookId)), pathname);
  if (!found) return null;
  return (
    <nav aria-label={t("nav.trail")} className="mb-3">
      <ol className="flex flex-wrap items-center gap-x-1 text-sm text-muted-foreground">
        <li className="flex items-center">
          <Link to={found.item.href} className="inline-flex min-h-9 items-center rounded-md px-1 underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11">{t(found.item.labelKey)}</Link>
          <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
        </li>
        <li aria-current="page" className="px-1 font-medium text-foreground">{t(found.member.labelKey)}</li>
      </ol>
    </nav>
  );
}
