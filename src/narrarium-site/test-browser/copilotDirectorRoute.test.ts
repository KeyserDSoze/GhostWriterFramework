import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { outlineChapterPath, readOutlineChapter, serializeOutlineBook, serializeOutlineChapter, OUTLINE_BOOK_FILE, writeSynopsisCandidate } from "narrarium-engine";
import i18n from "@/i18n";
import { askDirector } from "@/assistant/environment/versions";
import { executeEnvironmentAction, type EnvironmentAction } from "@/assistant/environment/execute";
import type { EnvironmentEnv } from "@/assistant/environment/shared";
import type { LoadedWriterContext } from "@/assistant/context";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";
import { assertProvidersClean } from "./helpers/fakeProvider";
import { OTHER, ROUTED, useRoutedProvider, type RoutedCall, type RoutedProvider } from "./helpers/routedProvider";

// «Ask the Director» from the chat (§10, A25, B51): once the author confirms the card, ONE request of the Director goes through the app's router to the
// integration and the model the Director's route names — the AI faked only at `fetch`, so the route is observed, not assumed (the Copilot's other tests
// replace the app's client with the engine's fake model). The two versions are given blind; the choice is kept with the comparison; nothing else changes.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const ACTIVE = "Mira arrives at the glass harbor.";
const DRAFT = "Mira arrives at the glass harbor at night, and the tide is already wrong.";

let local: LocalFirstBook;
let ai: RoutedProvider;
const store = () => createBrowserBookStore(local.book, local.branch);

/** A draft of the Synopsis for chapter 1, written as an editorial run writes it. */
async function draftOfChapterOne(): Promise<string> {
  const path = outlineChapterPath(1);
  const file = await store().read(path);
  const active = (await readOutlineChapter(path, 1, file!.content, file!.hash)).entry!;
  const change = writeSynopsisCandidate({ id: "cand-night-arrival", target: { kind: "entry", number: 1 }, op: "update", active: { hash: active.hash, contentDigest: active.contentDigest }, origin: "editorial", run: "run-7", round: 1, now: NOW, title: "Arrival by night", body: DRAFT, note: "Sharper stakes." });
  await store().commit([{ path: change.path, content: change.content!, expectedHash: null }], "The draft of an editorial run");
  return "cand-night-arrival";
}

const envOf = (): EnvironmentEnv => ({ settings: ai.settings, book: local.book, branch: local.branch, token: local.token, structure: local.structure, context: {} as LoadedWriterContext, prompt: "Let the Director choose", italian: false, view: null, accountScope: localWorkspaceScope() });

beforeEach(async () => {
  await resetLocalWorkspace();
  await i18n.changeLanguage("en");
  local = await createLocalOnlyBook("The Glass Harbor", [
    { path: OUTLINE_BOOK_FILE, content: serializeOutlineBook({ body: "A harbor town built on glass hides a lie.", origin: "author" }) },
    { path: outlineChapterPath(1), content: serializeOutlineChapter({ number: 1, title: "Arrival", body: ACTIVE, origin: "author", frontmatter: { uid: "ch-arrival-01" } }) },
  ]);
});

afterEach(() => {
  vi.unstubAllGlobals();
  assertProvidersClean();
});

describe("«Ask the Director» from the chat", () => {
  it("proposes a card and calls nothing; once confirmed, one request through the Director's route, blind, the choice kept with the comparison", async () => {
    ai = useRoutedProvider("director", ({ user }: RoutedCall) => {
      const a = /VERSION A:\n([\s\S]*?)\n\nVERSION B:/.exec(user)?.[1] ?? "";
      return { choice: a.includes(DRAFT) ? "A" : "B", rationale: "The night sets the stakes.", strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: true };
    });
    const proposal = await draftOfChapterOne();
    const outcome = await askDirector.run({ kind: "synopsis", proposal } as never, envOf());
    expect(outcome.kind).toBe("proposal");
    expect(ai.calls, "a card is not a call").toEqual([]);
    const action = (outcome as { message: { action: EnvironmentAction } }).message.action;
    const before = new Map((await store().list()).map((entry) => [entry.path, entry.hash]));

    const done = await executeEnvironmentAction({ action, book: local.book, branch: local.branch, settings: ai.settings, accountScope: localWorkspaceScope(), italian: false });
    expect(done.outcome).toMatchObject({ status: "done", text: expect.stringContaining("The night sets the stakes.") });
    expect(ai.calls.map((call) => [call.integration, call.model, call.tool]), "the Director's route, not the Copilot's nor the default").toEqual([[ROUTED.integration, ROUTED.model, "director_version_choice"]]);
    expect(ai.calls.some((call) => call.integration === OTHER.integration)).toBe(false);
    const [{ user }] = ai.calls;
    expect(user).toContain(ACTIVE);
    expect(user).toContain(DRAFT);
    expect(user, "blind: nothing says which is the book's").not.toMatch(/current version|the draft that would replace it/i);
    const after = new Map((await store().list()).map((entry) => [entry.path, entry.hash]));
    expect([...after].filter(([path]) => !path.startsWith("editorial/comparisons/"))).toEqual([...before]);
    expect(done.changedPaths).toEqual([expect.stringMatching(/^editorial\/comparisons\/cmp-[^/]+\.json$/)]);
  });
});
