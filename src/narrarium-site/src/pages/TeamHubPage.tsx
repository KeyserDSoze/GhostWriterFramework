import "@/i18n/teamHub";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowRight, UsersRound } from "lucide-react";
import { BookPageHeader } from "@/components/book/BookPageHeader";
import { bookMenuGroups, type BookMenuMember } from "@/components/layout/bookMenu";

/** The members of the team, in the order the sections tell them: what steers the book, what writes it, what challenges and defends it, what judges it. */
const SECTIONS: ReadonlyArray<{ id: "steering" | "writing" | "challenge" | "evaluation"; members: readonly string[] }> = [
  { id: "steering", members: ["director", "brainstormer"] },
  { id: "writing", members: ["ghostwriters", "researchers"] },
  { id: "challenge", members: ["provocateurs", "guardians"] },
  { id: "evaluation", members: ["auditors", "evaluation-style", "simulated-readers"] },
];

/**
 * The Team of a book: one page from which each member opens (the Director, the Brainstormer, the Ghostwriters, the Researchers, the Provocateurs, the Guardians, the Auditors, the evaluation
 * style and the simulated readers). The members are the ones the menu model lists under Team, so the page and the menu cannot disagree; each member keeps its own page and its own address.
 */
export function TeamHubPage() {
  const { bookId = "" } = useParams<{ bookId: string }>();
  const { t } = useTranslation();
  const members = new Map<string, BookMenuMember>(bookMenuGroups(bookId).flatMap((group) => group.items).flatMap((item) => item.members ?? []).map((member) => [member.id, member]));
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <BookPageHeader title={t("teamHub.title")} description={t("teamHub.description")} icon={<UsersRound className="h-5 w-5" aria-hidden="true" />} />
      {SECTIONS.map((section) => (
        <section key={section.id} aria-labelledby={`team-${section.id}`} className="space-y-3">
          <h2 id={`team-${section.id}`} className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{t(`teamHub.sections.${section.id}`)}</h2>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-3">
            {section.members.map((id) => {
              const member = members.get(id);
              if (!member) return null;
              const Icon = member.icon;
              return (
                <li key={id}>
                  <Link
                    to={member.href}
                    data-team-member={id}
                    className="group flex h-full min-h-11 flex-col gap-2 rounded-xl border border-layer bg-card p-4 shadow-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="flex items-center gap-2 text-base font-semibold">
                      <Icon className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                      <span className="min-w-0 flex-1">{t(member.labelKey)}</span>
                      <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-safe:group-hover:translate-x-0.5" aria-hidden="true" />
                    </span>
                    <span className="text-sm text-muted-foreground">{t(`teamHub.members.${id}`)}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
