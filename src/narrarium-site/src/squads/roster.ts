import { useEffect, useMemo, useState } from "react";
import { directorProfilePath, brainstormerProfilePath, serializeTeamProfile, type SquadRoster } from "narrarium-engine";
import { loadEditorialRoom } from "@/editorial/runs";
import { loadBrainstormerProfile } from "@/narrarium/brainstormer";
import { loadDirectorProfile } from "@/narrarium/director";
import { researchersForBook } from "@/research/researchers";
import { accountTeamOf } from "@/team/teamFiles";
import { useBookStructure } from "@/hooks/useBookStructure";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { useSettingsStore } from "@/store/settingsStore";
import type { BookStructure } from "@/types/book";
import type { AppSettings, BookEntry } from "@/types/settings";

/**
 * Who is on the book, as a squad is resolved against it (docs-internal/autopilot-squads-spec.md §3.2): the Director, the Brainstormer, the Ghostwriters, the Researchers, the Provocateurs, the
 * Guardians, the Auditors and the simulated readers, each with the flag that says whether it is switched on. The same stores the member pages read; the account's profiles also travel as text
 * (`teamAccount`) so that an engine with no account data (the personal server) runs the same voices.
 */
export async function loadSquadRoster(input: { book: BookEntry; branch: string; structure: BookStructure | undefined; language: string; settings: AppSettings }): Promise<SquadRoster> {
  const { book, branch, structure, language, settings } = input;
  const directorId = structure?.directorProfileId || "director:main";
  const brainstormerId = structure?.brainstormerProfileId || "brainstormer:main";
  const [room, director, brainstormer, researchers] = await Promise.all([
    loadEditorialRoom(book, branch, language),
    loadDirectorProfile({ book, branch, language, ...(directorProfilePath(directorId) ? { path: directorProfilePath(directorId)! } : {}), id: directorId }).catch(() => null),
    loadBrainstormerProfile({ book, branch, language, ...(brainstormerProfilePath(brainstormerId) ? { path: brainstormerProfilePath(brainstormerId)! } : {}), id: brainstormerId }).catch(() => null),
    researchersForBook(book, branch, language, { settings }).catch(() => ({ researchers: [] })),
  ]);
  const brainstormers = new Map<string, string>([[brainstormerId, brainstormer?.profile.name || "Brainstormer"]]);
  for (const entry of structure?.brainstormerProfiles ?? []) if (!brainstormers.has(entry.id)) brainstormers.set(entry.id, entry.name || entry.slug);
  const writers = structure?.ghostwriters ?? [];
  const chapterWriters = new Set((structure?.chapters ?? []).map((chapter) => chapter.ghostwriter).filter((slug): slug is string => Boolean(slug)));
  return {
    language,
    director: { id: directorId, name: director?.profile.name || "Director", approvalScore: director?.profile.approvalScore, maxReviewRounds: director?.profile.maxReviewRounds },
    brainstormers: [...brainstormers].map(([id, name]) => ({ id, name })),
    ghostwriters: writers.map((writer) => ({ slug: writer.slug, name: writer.name || writer.slug, selected: writer.slug === structure?.ghostwriter ? "book" : chapterWriters.has(writer.slug) ? "chapter" : null })),
    provocateurs: room.team.filter((profile) => profile.family === "provocateur").map((profile) => ({ id: profile.id, name: profile.name, enabled: profile.enabled })),
    guardians: room.team.filter((profile) => profile.family === "guardian").map((profile) => ({ id: profile.id, name: profile.name, enabled: profile.enabled })),
    auditors: room.auditors.map((auditor) => ({ id: auditor.id, name: auditor.name, enabled: auditor.enabled })),
    readers: room.readers.map((reader) => ({ slug: reader.slug, name: reader.name, enabled: reader.enabled })),
    researchers: researchers.researchers.map((researcher) => ({ id: researcher.id, name: researcher.name, enabled: researcher.enabled !== false })),
    teamAccount: accountTeamOf(settings).map((profile) => ({ id: profile.id, slug: profile.slug, text: serializeTeamProfile(profile) })),
  };
}

export interface SquadRosterState {
  roster: SquadRoster | null;
  error: string | null;
  reload: () => void;
}

/** The roster of a book, read from its working copy and the account's settings, and read again when the book or its team changes. */
export function useSquadRoster(bookId: string | undefined, enabled = true): SquadRosterState {
  const { book, structure } = useBookStructure(bookId);
  const { branch } = useWorkingBranch(bookId);
  const settings = useSettingsStore((store) => store.settings);
  const [state, setState] = useState<{ roster: SquadRoster | null; error: string | null }>({ roster: null, error: null });
  const [tick, setTick] = useState(0);
  const language = structure?.language || "en";
  const teamKey = useMemo(() => JSON.stringify([settings.team, settings.wildcards, settings.researchers, structure?.ghostwriter, structure?.directorProfileId, structure?.brainstormerProfileId, structure?.ghostwriters?.map((entry) => entry.slug), structure?.readerPersonas?.map((entry) => entry.slug)]), [settings.team, settings.wildcards, settings.researchers, structure]);
  useEffect(() => {
    if (!enabled || !book) return undefined;
    let cancelled = false;
    loadSquadRoster({ book, branch, structure, language, settings })
      .then((roster) => { if (!cancelled) setState({ roster, error: null }); })
      .catch((error: unknown) => { if (!cancelled) setState((previous) => ({ roster: previous.roster, error: error instanceof Error ? error.message : String(error) })); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, book?.id, branch, language, teamKey, tick]);
  return { ...state, reload: () => setTick((value) => value + 1) };
}
