import "@/i18n/teamHub";
import "@/i18n/squads";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowRight, UsersRound } from "lucide-react";
import { BookPageHeader } from "@/components/book/BookPageHeader";
import { bookMenuGroups, type BookMenuMember } from "@/components/layout/bookMenu";
import { StageCards } from "@/components/squads/StageCards";
import { useBookStructure } from "@/hooks/useBookStructure";
import { useSquadRoster } from "@/squads/roster";
import { useSquads } from "@/squads/useSquads";
import { teamActive } from "@/team/active";
import { useToast } from "@/components/ui/use-toast";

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
  const { toast } = useToast();
  const { structure } = useBookStructure(bookId);
  const { roster } = useSquadRoster(bookId);
  const store = useSquads(bookId);
  const loaded = store.loaded;
  const members = new Map<string, BookMenuMember>(bookMenuGroups(bookId).flatMap((group) => group.items).flatMap((item) => item.members ?? []).filter((member) => member.id !== "squads").map((member) => [member.id, member]));
  const active = roster && loaded ? teamActive({ roster, squads: loaded.squads, defaults: loaded.defaults }) : null;
  const use = async (family: Parameters<typeof store.setDefault>[0], id: string) => {
    try {
      await store.setDefault(family, id);
      toast({ title: t("squads.page.messages.defaultSet") });
    } catch (error) {
      toast({ title: t("squads.page.saveFailed", { reason: error instanceof Error ? error.message : String(error) }), variant: "destructive" });
    }
  };
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <BookPageHeader title={t("teamHub.title")} description={t("teamHub.description")} icon={<UsersRound className="h-5 w-5" aria-hidden="true" />} />
      <section aria-labelledby="team-squads" className="space-y-3" data-team-squads="">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="min-w-0">
            <h2 id="team-squads" className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{t("squads.card.title")}</h2>
            <p className="max-w-3xl text-sm text-muted-foreground">{t("squads.card.description")}</p>
          </div>
          <Link to={`/app/books/${bookId}/team/squads`} data-team-squads-link="" className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {t("squads.card.all")}<ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
        {roster && loaded ? <StageCards bookId={bookId} roster={roster} loaded={loaded} units={Math.max(1, structure?.chapters.length ?? 1)} onUse={use} /> : <p role="status" className="text-sm text-muted-foreground">{t("squads.card.loading")}</p>}
      </section>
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
                    {active && (
                      <span data-team-active={id} className="mt-auto flex flex-col gap-0.5 border-t border-layer pt-2 text-sm">
                        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("teamHub.activeLabel")}</span>
                        <span>{t(`teamHub.active.${active[id as keyof typeof active].key}`, active[id as keyof typeof active].values)}</span>
                      </span>
                    )}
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
