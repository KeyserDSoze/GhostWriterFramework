import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ResolveProposalsRequest } from "narrarium-engine";
import { loadAutopilotRuntime } from "@/autopilot/loader";
import type { HandoverSide } from "@/autopilot/handover";
import { consentFrom, type JobProblem } from "@/autopilot/jobProblem";
import { useServerConnection } from "@/autopilot/serverConnection";
import { serverNeedsUpdate } from "@/autopilot/serverUpdate";
import { useAutopilotActions } from "@/autopilot/useAutopilotActions";
import { useSettingsStore } from "@/store/settingsStore";
import { bookStorageMode, type BookEntry } from "@/types/settings";

/** What the start of a job goes through, in order: the book's host is changed (checking the server, moving the book), the server's copy is made current, the job starts. */
export type DirectorStep = "checking" | "moving" | "syncing" | "starting";

/** Why the server cannot be chosen as the place to run now: no server is configured, it did not prove who it is (or cannot be reached), or it is too old to run the Director. */
export type ServerReason = "no-server" | "unverified" | "outdated" | null;

/**
 * Where a Director job runs, chosen where the job is started (the Director's two dialogs), and the start itself: when the author chooses the other side the book moves there first —
 * with the checks, the sync and the conflict resolution of the Autopilot's own move —, then the job starts, and each step is said. The choice follows where the book is until the author
 * changes it. A server that cannot be chosen says why; a consent the server needs (AI configuration, the book's GitHub token) is asked here, never sent by itself.
 */
export function useDirectorStart(bookId: string, given?: BookEntry) {
  const { commands, busy } = useAutopilotActions(bookId);
  const stored = useSettingsStore((store) => store.settings.books.find((entry) => entry.id === bookId));
  const book = given ?? stored;
  const host: HandoverSide = book?.autopilotHost === "server" ? "server" : "browser";
  const github = book ? bookStorageMode(book) === "github" : false;
  const server = useServerConnection();
  const [choice, setChoice] = useState<HandoverSide>(host);
  const [returnBack, setReturnBack] = useState(true);
  const [step, setStep] = useState<DirectorStep | null>(null);
  const [problem, setProblem] = useState<JobProblem | null>(null);
  const [consent, setConsent] = useState({ ai: false, github: false });
  const [starting, setStarting] = useState(false);
  const last = useRef<ResolveProposalsRequest | null>(null);
  /** Where the book was before this start moved it: a start that stopped on conflicts after the move and is tried again still puts the book back there. */
  const movedFrom = useRef<HandoverSide | null>(null);
  useEffect(() => setChoice(host), [host]);

  const reason: ServerReason = server.status === "disabled" ? "no-server" : server.status !== "online" ? "unverified" : serverNeedsUpdate(server.info) ? "outdated" : null;
  // A book that is on the server stays choosable there (it runs, or says why it cannot), except for a server too old to run the job; any other book can go to a server that is there and recent.
  const serverChoosable = reason === null || (host === "server" && reason !== "outdated");

  const start = useCallback(async (request: ResolveProposalsRequest): Promise<boolean> => {
    last.current = request;
    setStarting(true);
    setProblem(null);
    let said: Promise<void> | null = null;
    const handle = (error: unknown) => {
      said = loadAutopilotRuntime().then((runtime) => {
        const found = runtime.problemOf(error);
        // What the server lacks is never sent unasked: the box that asks for it comes ticked, and the next start sends it.
        if (found.kind === "consent" && found.missing !== "github-connection") setConsent((previous) => ({ ...previous, [found.missing]: true }));
        setProblem(found);
      });
      return true;
    };
    let started = false;
    const moving = choice !== host;
    try {
      let there = true;
      if (moving) there = await commands.moveForJob(choice, { consent: consentFrom({ ai: consent.ai, github: consent.github, viaConnection: false }, github), onStep: setStep, onError: handle });
      const origin = moving ? host : movedFrom.current;
      if (moving && there) movedFrom.current = host;
      if (there) started = await commands.resolveProposals(request, { onStep: setStep, onError: handle, ...(origin && returnBack ? { returnTo: origin } : {}) });
      if (started) movedFrom.current = null;
    } finally {
      if (said) await said;
      setStep(null);
      setStarting(false);
    }
    return started;
  }, [choice, host, commands, consent, github, returnBack]);

  /** The author settled what stopped the start (conflicts): it is tried again, with the same request. */
  const retry = useCallback(async (): Promise<boolean> => (last.current ? start(last.current) : false), [start]);

  return useMemo(() => ({
    host,
    choice,
    setChoice: (next: HandoverSide) => { setChoice(next); setProblem(null); },
    reason,
    serverChoosable,
    github,
    returnBack,
    setReturnBack,
    step,
    problem,
    clearProblem: () => setProblem(null),
    consent,
    setConsent: (change: Partial<{ ai: boolean; github: boolean }>) => setConsent((previous) => ({ ...previous, ...change })),
    starting,
    /** Another operation of the book is in progress (a move, a sync…): nothing is started. */
    busy: busy !== null && !starting,
    start,
    retry,
  }), [host, choice, reason, serverChoosable, github, returnBack, step, problem, consent, starting, busy, start, retry]);
}

export type DirectorStart = ReturnType<typeof useDirectorStart>;
