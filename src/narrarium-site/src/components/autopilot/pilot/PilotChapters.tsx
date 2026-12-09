import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import type { AutopilotStatus } from "narrarium-engine";
import "@/i18n/pilot";
import { ProgressPanel } from "@/components/autopilot/progress/ProgressPanel";
import { cn } from "@/lib/utils";
import type { BookEntry } from "@/types/settings";

/** The chapters one by one — the plan, the Scripts and the prose of each, with the scenes —, under the chips of the pilot and collapsed: the dots are read from the book's ledgers only once they are opened. */
export function PilotChapters({ book, status, slugs }: { book: BookEntry; status: AutopilotStatus | undefined; slugs: ReadonlyMap<number, string> }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <div className="border-t pt-2" data-pilot-chapters-detail="">
      <button type="button" aria-expanded={open} aria-controls="pilot-chapters-body" onClick={() => setOpen((value) => !value)} className="flex min-h-11 w-full items-center gap-2 rounded-md text-left text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9">
        <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden="true" />
        {t("pilot.panel.chapters")}
      </button>
      <div id="pilot-chapters-body" hidden={!open} className="pt-2">
        {open && <ProgressPanel book={book} status={status} slugs={slugs} bare />}
      </div>
    </div>
  );
}
