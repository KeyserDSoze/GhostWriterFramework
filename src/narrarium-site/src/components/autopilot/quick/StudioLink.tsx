import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BookOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { studioHref } from "@/autopilot/proposalsResolution";
import type { QuickModel } from "@/components/autopilot/quick/model";

/**
 * The way to the Studio, where the proposals of an editorial run wait next to the active version. It is always in the «More» of the bar, whatever the autopilot is doing: the Studio is a
 * page of every book, and a link that appears and goes is harder to find than one that stays where it was. It is a link, not a command of the run, so it is never held back.
 */
export function StudioLink({ model }: { model: QuickModel }) {
  const { t } = useTranslation();
  return (
    <Button asChild size="sm" variant="outline" className="justify-start [@media(pointer:coarse)]:h-11">
      <Link to={studioHref(model.bookId)} aria-label={model.named(t("autopilot.quick.studio"))}>
        <BookOpen className="h-4 w-4" aria-hidden />{t("autopilot.quick.studio")}
      </Link>
    </Button>
  );
}
