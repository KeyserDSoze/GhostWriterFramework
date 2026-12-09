import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CircleCheck, CircleDashed, TriangleAlert, UserCog } from "lucide-react";
import { brainstormerProfilePath, directorProfilePath, evaluationStylePath, parseBrainstormer, parseDirector, parseEvaluationStyle, parseGhostwriter, parseReaderPersona, type AutopilotStateSummary, type BookFileContent } from "narrarium-engine";
import "@/i18n/pilot";
import { Card } from "@/components/autopilot/Card";
import { PILOT_STAGE_ORDER } from "@/autopilot/pilotModel";
import { usePilot } from "@/autopilot/usePilot";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { isProblemLine, isProfileProblemStop, problemLines } from "@/autopilot/stopReason";
import type { BookStructure } from "@/types/book";
import type { BookEntry } from "@/types/settings";
import { cn } from "@/lib/utils";

/** In the book (its file is there and can be read), the defaults (no file: the autopilot uses its own), or with problems (a file it cannot read as written). */
export type ProfileStatus = "present" | "default" | "problems";

type ProfileKey = "director" | "brainstormer" | "ghostwriters" | "evaluationStyle" | "readers";

const PROFILES: Array<{ key: ProfileKey; titleKey: string; path: string; files?: RegExp }> = [
  { key: "director", titleKey: "director.title", path: "director", files: /^(?:director\.md|directors\/)/ },
  { key: "brainstormer", titleKey: "nav.brainstormer", path: "brainstormer", files: /^(?:brainstormer\.md|brainstormers\/)/ },
  { key: "ghostwriters", titleKey: "ghostwriters.title", path: "ghostwriters", files: /^ghostwriters\// },
  { key: "evaluationStyle", titleKey: "evaluationStyle.title", path: "evaluation-style", files: /^(?:evaluation-guidelines\.md|evaluation-styles\/)/ },
  { key: "readers", titleKey: "readerPersonas.title", path: "simulated-readers", files: /^personas\// },
];

const STATUS_ICON = { present: CircleCheck, default: CircleDashed, problems: TriangleAlert } as const;
const STATUS_TONE = {
  present: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  default: "bg-muted text-muted-foreground",
  problems: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
} as const;

/** Which profiles have files that the engine cannot read as they are written: the warnings of its own parsers, read from the working copy of the book. */
function useProfileWarnings(book: BookEntry, branch: string, structure: BookStructure | undefined): ReadonlySet<ProfileKey> {
  const [warned, setWarned] = useState<ReadonlySet<ProfileKey>>(() => new Set());
  const directorPath = directorProfilePath(structure?.directorProfileId);
  const brainstormerPath = brainstormerProfilePath(structure?.brainstormerProfileId);
  const evaluationPath = evaluationStylePath(structure?.evaluationStyleId);
  const paths = useMemo(() => [
    ...(directorPath ? [directorPath] : []),
    ...(brainstormerPath ? [brainstormerPath] : []),
    ...(evaluationPath ? [evaluationPath] : []),
    ...(structure?.ghostwriters ?? []).map((entry) => entry.path),
    ...(structure?.readerPersonas ?? []).map((entry) => entry.path),
  ], [directorPath, brainstormerPath, evaluationPath, structure?.ghostwriters, structure?.readerPersonas]);
  const pathsKey = paths.join("\n");
  const language = structure?.language;
  // The settings are replaced whenever they reload, so the `book` object is new each time: the files are read again only for another book or branch.
  const latestBook = useRef(book);
  latestBook.current = book;
  const { id, owner, repo } = book;
  useEffect(() => {
    if (!pathsKey) {
      setWarned(new Set());
      return undefined;
    }
    let cancelled = false;
    const store = createBrowserBookStore(latestBook.current, branch);
    const wanted = pathsKey.split("\n");
    const reading = store.readMany ? store.readMany(wanted) : Promise.all(wanted.map((path) => store.read(path))).then((files) => files.filter((file): file is BookFileContent => Boolean(file)));
    reading
      .then((files) => {
        if (cancelled) return;
        const next = new Set<ProfileKey>();
        for (const file of files) {
          const ghostwriter = /^ghostwriters\/(.+)\.md$/.exec(file.path);
          const persona = /^personas\/(.+)\.md$/.exec(file.path);
          if (file.path === directorPath && parseDirector(file.content, language, { path: file.path, id: structure?.directorProfileId }).warnings?.length) next.add("director");
          if (file.path === brainstormerPath && parseBrainstormer(file.content, language, { path: file.path, id: structure?.brainstormerProfileId }).warnings?.length) next.add("brainstormer");
          if (file.path === evaluationPath && parseEvaluationStyle(file.content, { path: file.path, id: structure?.evaluationStyleId }).warnings.length) next.add("evaluationStyle");
          if (ghostwriter && parseGhostwriter(ghostwriter[1], file.content).warnings?.length) next.add("ghostwriters");
          if (persona && parseReaderPersona(persona[1], file.content).warnings?.length) next.add("readers");
        }
        setWarned(next);
      })
      // A book whose working copy is not ready yet says what its structure says: present or defaults.
      .catch(() => { if (!cancelled) setWarned(new Set()); });
    return () => { cancelled = true; };
  }, [id, owner, repo, branch, pathsKey, language, directorPath, brainstormerPath, evaluationPath, structure?.directorProfileId, structure?.brainstormerProfileId, structure?.evaluationStyleId]);
  return warned;
}

/**
 * The profiles the autopilot follows, each with the way to the page that edits it and its state: in the book, the defaults, or with problems
 * (a file the engine cannot read as written, or one that the autopilot stopped for). The director is one of them: it stays with the profiles
 * of the menu, and this is the way to it from the configuration.
 */
export function ProfilesUsed({ book, branch, structure, summary }: { book: BookEntry; branch: string; structure: BookStructure | undefined; summary: AutopilotStateSummary | null }) {
  const { t } = useTranslation();
  const warned = useProfileWarnings(book, branch, structure);
  const stopped = useMemo(() => (isProfileProblemStop(summary) ? problemLines(summary?.message).filter(isProblemLine) : []), [summary]);
  const root = `/app/books/${encodeURIComponent(book.id)}`;
  const selectedDirectorPath = directorProfilePath(structure?.directorProfileId);
  const selectedBrainstormerPath = brainstormerProfilePath(structure?.brainstormerProfileId);
  const selectedEvaluationPath = evaluationStylePath(structure?.evaluationStyleId);
  const knownPaths = new Set([
    ...(structure?.rootFiles ?? []).map((file) => file.path),
    ...(structure?.firstClassFiles ?? []).map((file) => file.path),
    ...(structure?.directorProfiles ?? []).map((entry) => entry.path),
    ...(structure?.brainstormerProfiles ?? []).map((entry) => entry.path),
    ...(structure?.evaluationStyles ?? []).map((entry) => entry.path),
  ]);
  const present: Record<ProfileKey, boolean> = {
    director: Boolean(selectedDirectorPath && knownPaths.has(selectedDirectorPath)),
    brainstormer: Boolean(selectedBrainstormerPath && knownPaths.has(selectedBrainstormerPath)),
    ghostwriters: Boolean(structure?.ghostwriters.length),
    evaluationStyle: Boolean(selectedEvaluationPath && knownPaths.has(selectedEvaluationPath)),
    readers: Boolean(structure?.readerPersonas.length),
  };
  const statusOf = (key: ProfileKey, files?: RegExp): ProfileStatus | null => {
    if (!structure) return null;
    if (warned.has(key) || (files && stopped.some((line) => files.test(line)))) return "problems";
    return present[key] ? "present" : "default";
  };

  const pilot = usePilot(book.id);
  const fielded = pilot?.plan ?? null;

  return (
    <Card id="autopilot-profiles" title={t("autopilot.config.sections.profiles")} icon={<UserCog className="h-4 w-4 text-primary" aria-hidden="true" />}>
      <section aria-labelledby="autopilot-fielded-title" data-fielded-now="" className="space-y-2 rounded-lg border p-3">
        <h3 id="autopilot-fielded-title" className="text-sm font-semibold">{t("pilot.fielded.title")}</h3>
        <p className="text-xs text-muted-foreground">{fielded ? t("pilot.fielded.hint") : t("pilot.fielded.none")}</p>
        {fielded && (
          <ul className="grid gap-1 sm:grid-cols-2">
            {PILOT_STAGE_ORDER.map((stage) => (
              <li key={stage} data-fielded-stage={stage} className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm">
                <span className="font-medium">{t(`pilot.stage.${stage}`)}</span>
                <span className="min-w-0 break-words text-muted-foreground">{fielded.stages[stage].on ? (fielded.resolved[stage]?.squadName ?? fielded.stages[stage].squad) : t("pilot.state.off")}</span>
              </li>
            ))}
          </ul>
        )}
        <Link to={`/app/books/${encodeURIComponent(book.id)}/team/squads`} className="inline-flex min-h-6 items-center text-sm font-medium underline underline-offset-4 [@media(pointer:coarse)]:min-h-11">{t("pilot.fielded.link")}</Link>
      </section>
      <p className="text-sm text-muted-foreground">{t("autopilot.config.profiles.description")}</p>
      <ul className="divide-y rounded-lg border">
        {PROFILES.map(({ key, titleKey, path, files }) => {
          const status = statusOf(key, files);
          const Icon = status ? STATUS_ICON[status] : null;
          return (
            <li key={key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
              <div className="min-w-0 flex-1">
                <Link to={`${root}/${path}`} className="inline-flex min-h-6 items-center rounded-sm text-sm font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t(titleKey)}</Link>
                <p className="text-xs text-muted-foreground">{t(`autopilot.config.profiles.about.${key}`)}</p>
              </div>
              {status && Icon && (
                <span data-profile-status={status} className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", STATUS_TONE[status])}>
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {t(`autopilot.config.profiles.status.${status}`)}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
