/**
 * Spoken commands of the voice dialogue, carried out without a model: «yes, apply» / «no» / «apply all» on the proposal cards the Copilot read aloud, «go to chapter 3», «read chapter 3»
 * and «repeat the last two stanzas». The cards that remove files, switch the branch or cancel an operation are confirmed in TWO steps (see `armConfirmation`).
 * The recognition is `assistant/voice/commands.ts` (rules; a model only when the author gave the Voice commands task a route); this file is the panel's side of it: which cards wait,
 * the application through the same function as the card's button, and what is said back. It is loaded on the first transcript, never at boot.
 */
import i18next, { type TFunction } from "i18next";
import { type AssistantMessage, useAssistantStore } from "@/assistant/store";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { promptIsItalian } from "@/assistant/writers/messages";
import { buildNavigationTargets } from "@/assistant/voice/navigationTargets";
import { type CommandResult, type DestructiveKind, type NavigationTarget, type PendingCards, type PendingConfirmation, recognizeCommand } from "@/assistant/voice/commands";
import { loadWriterContext } from "@/assistant/context";
import { resolveReadAloudAction } from "@/assistant/planner";
import { useBooksStore } from "@/store/booksStore";
import { resolveWorkingCopyToken } from "@/types/settings";
import type { MediaOperation } from "./shared";
import { interpretCommandRouted, shouldAskCommandModel } from "@/assistant/voice/commandsRouted";
import { fallbackSpoken } from "@/assistant/voice/spokenStream";
import "@/i18n/voice";
import type { PanelCtx } from "./ctx";

/** What an explicit second confirmation is about, by the card's kind: the cards that remove files, switch the branch (the app reloads) or cancel an operation. */
export function destructiveKindOf(message: AssistantMessage): DestructiveKind | null {
  if (message.role !== "assistant") return null;
  switch (message.action?.kind) {
    case "confirm-delete": return "delete";
    case "switch-book-branch": return "switch";
    case "confirm-cancel-feedback-rewrite": return "stop";
    // Taking a volume out of a saga changes what the book inherits: the first «yes» only asks, the explicit one applies it (the book and its files stay).
    case "confirm-project-action": return message.action.op.type === "remove-volume" && !message.action.outcome ? "remove" : null;
    default: return null;
  }
}

/** A card the voice can answer: the ones whose button is one plain «apply» (applied at the first «yes»), the settings cards, and the destructive ones (a first «yes» only asks «are you sure?»). */
export function isVoiceAppliable(message: AssistantMessage): boolean {
  const action = message.action;
  if (message.role !== "assistant" || !action) return false;
  if (destructiveKindOf(message)) return true;
  switch (action.kind) {
    case "apply-file-updates": return action.updates.some((update) => update.status !== "applied");
    case "apply-paragraph-rewrite":
    case "confirm-create-from-research":
    case "confirm-create-pull-request": return true;
    case "confirm-environment-action":
    case "confirm-route-change":
    case "confirm-pilot-edit":
    case "confirm-create-saga":
    case "confirm-project-action": return !action.outcome;
    default: return false;
  }
}

export function pendingCardsOf(messages: readonly AssistantMessage[]): PendingCards {
  const cards = messages.filter(isVoiceAppliable);
  return { cards: cards.map((message) => message.id), narrated: cards.filter((message) => message.narrated).map((message) => message.id) };
}

type Outcome = "applied" | "conflict" | "hold" | "failed" | "off";

function outcomeOf(before: AssistantMessage, after: AssistantMessage | undefined): Outcome {
  if (!after) return "failed";
  const action = after.action;
  switch (before.action?.kind) {
    case "apply-file-updates":
      if (action?.kind === "apply-file-updates") {
        if (action.held?.length) return "hold";
        return action.updates.some((update) => update.conflict) ? "conflict" : "failed";
      }
      return after.mutation !== before.mutation ? "applied" : "failed";
    case "apply-paragraph-rewrite":
    case "confirm-create-from-research":
      return after.mutation !== before.mutation ? "applied" : "failed";
    case "confirm-create-pull-request":
      return !action && /pull request #\d+/i.test(after.text) ? "applied" : "failed";
    case "confirm-environment-action":
      return action?.kind === "confirm-environment-action" && action.outcome?.status === "done" ? "applied" : "failed";
    case "confirm-route-change":
    case "confirm-pilot-edit":
    case "confirm-create-saga":
    case "confirm-project-action":
      return action?.kind === before.action.kind && (action as { outcome?: { status: string } }).outcome?.status === "done" ? "applied" : "failed";
    case "confirm-delete":
    case "confirm-cancel-feedback-rewrite":
      return action ? "failed" : "applied";
    default:
      return "failed";
  }
}

const messageOf = (id: string): { index: number; message: AssistantMessage } | null => {
  const messages = useAssistantStore.getState().currentSession?.messages ?? [];
  const index = messages.findIndex((entry) => entry.id === id);
  return index < 0 ? null : { index, message: messages[index] };
};

/** The card's own button, by the card's kind: the same function the click calls (its conflict, hold, frozen and undo rules are in it). */
async function applyCard(c: PanelCtx, index: number, message: AssistantMessage): Promise<void> {
  switch (message.action?.kind) {
    case "apply-file-updates": return c.applySelectedFileUpdates(index);
    case "apply-paragraph-rewrite": return c.applyRewrite(index);
    case "confirm-create-from-research": return c.confirmCreateFromResearch(index);
    case "confirm-create-pull-request": return c.confirmCreatePullRequest(index);
    case "confirm-environment-action": return c.confirmEnvironmentAction(index);
    case "confirm-route-change":
    case "confirm-pilot-edit": {
      if (!c.isAssistantActionEnabled(message.action)) return undefined;
      const { confirmSettingsAction } = await import("@/assistant/pages/settingsActionConfirm");
      await confirmSettingsAction(message as AssistantMessage & { action: Extract<NonNullable<AssistantMessage["action"]>, { kind: "confirm-route-change" | "confirm-pilot-edit" }> }, { branch: c.branch });
      return undefined;
    }
    case "confirm-create-saga": {
      if (!c.isAssistantActionEnabled(message.action)) return undefined;
      const { confirmCreateSaga } = await import("@/assistant/pages/sagaConfirm");
      await confirmCreateSaga(message as AssistantMessage & { action: Extract<NonNullable<AssistantMessage["action"]>, { kind: "confirm-create-saga" }> });
      return undefined;
    }
    case "confirm-project-action": {
      if (!c.isAssistantActionEnabled(message.action)) return undefined;
      const { confirmProjectAction } = await import("@/assistant/pages/projectConfirm");
      await confirmProjectAction(message as AssistantMessage & { action: Extract<NonNullable<AssistantMessage["action"]>, { kind: "confirm-project-action" }> });
      return undefined;
    }
    case "confirm-delete": return c.confirmDeleteAction(index);
    case "switch-book-branch": return c.applyBranchSwitch(index);
    case "confirm-cancel-feedback-rewrite": return c.confirmFeedbackRewriteCancellation(index);
    default: return undefined;
  }
}

/** A card the author's button cannot run (its tool is switched off): said, not forced. */
const isSwitchedOff = (c: PanelCtx, message: AssistantMessage): boolean => (message.action?.kind === "confirm-route-change" || message.action?.kind === "confirm-pilot-edit" || message.action?.kind === "confirm-create-saga" || message.action?.kind === "confirm-project-action") && !c.isAssistantActionEnabled(message.action);

// ─── The two steps of a destructive card ─────────────────────────────────────────

/** How long the author has to say the explicit confirmation; after it the question is dropped (the card stays on screen with its buttons). */
export const CONFIRMATION_WINDOW_MS = 30_000;
interface Armed extends PendingConfirmation { at: number; sessionId: string; }
let armed: Armed | null = null;

/** The voice was closed or the chat changed: no question waits. */
export function disarmConfirmation(): void {
  armed = null;
}

/** The question that waits, once: it is taken out (every utterance, whatever it says, ends it) and only returned while it is fresh and its card is still the same one on screen. */
function takeConfirmation(now = Date.now()): PendingConfirmation | null {
  const waiting = armed;
  armed = null;
  if (!waiting || now - waiting.at > CONFIRMATION_WINDOW_MS) return null;
  const session = useAssistantStore.getState().currentSession;
  if (!session || session.id !== waiting.sessionId) return null;
  const message = session.messages.find((entry) => entry.id === waiting.id);
  return message && destructiveKindOf(message) === waiting.kind ? { id: waiting.id, kind: waiting.kind } : null;
}

/** What will happen, in the author's words, exactly: it is both spoken and written in the chat. */
function describeDestructive(message: AssistantMessage, say: TFunction): string {
  const action = message.action;
  switch (action?.kind) {
    case "confirm-delete": return say("voice.command.confirmDelete", { title: action.title, path: action.path });
    case "switch-book-branch": return action.createIfMissing ? say("voice.command.confirmSwitchNew", { branch: action.branchName, base: action.baseBranch ?? "main" }) : say("voice.command.confirmSwitch", { branch: action.branchName });
    case "confirm-cancel-feedback-rewrite": return say("voice.command.confirmStop", { operation: action.operationId });
    case "confirm-project-action": return action.op.type === "remove-volume" ? say("voice.command.confirmRemoveVolume", { title: action.op.title }) : "";
    default: return "";
  }
}

/**
 * Looks at a transcript as a command. Returns true when it was one and has been carried out and answered (the caller does nothing more); false when it is an ordinary request,
 * which goes to the model as ever. Never calls a model unless the author gave the «Voice commands» task a route.
 */
export async function runVoiceCommand(c: PanelCtx, transcript: string, signal: AbortSignal, operation?: MediaOperation): Promise<boolean> {
  const state = useAssistantStore.getState();
  if (state.busy) return false;
  const pending = pendingCardsOf(state.currentSession?.messages ?? []);
  const targets: NavigationTarget[] = buildNavigationTargets({ bookId: c.bookId, chapters: c.bookId ? c.structures[c.bookId]?.chapters : undefined, t: (key) => String(c.t(key)) });
  // A destructive card was read back and waits for its explicit second confirmation: it is the only thing this utterance can be (or it ends the question).
  const confirmation = takeConfirmation();
  let result: CommandResult = recognizeCommand(transcript, { pending, navigation: { targets } });
  if (confirmation) {
    const second = recognizeCommand(transcript, { confirmation });
    // A plain yes, or a no: the question ends and nothing was changed. Anything else ends the question too, and is understood as it would have been.
    if (second.kind === "confirm-destructive") result = second;
    else if (second.reason === "confirmation-bare" || second.reason === "confirmation-no") return answerOnly(c, transcript, signal, second.reason === "confirmation-bare" ? "voice.command.confirmBare" : "voice.command.confirmCancelled");
  }
  if (result.kind === "none" && shouldAskCommandModel(c.settings, transcript, result, pending)) {
    const asked = await interpretCommandRouted(c.settings, transcript, { pending, targets, accountScope: localWorkspaceScope(), signal });
    // A model that finds nothing leaves the rules' answer («I don't know that page») as it was.
    if (asked.kind !== "none") result = asked;
  }
  if (result.kind === "none" || signal.aborted) return false;

  const italian = promptIsItalian(transcript, c.settings);
  const say = i18next.getFixedT(italian ? "it" : "en");
  const turn = c.voice.beginTurn(c.settings, transcript, signal);
  turn.markSent();
  const session = c.ensureSession();
  const append = (...messages: AssistantMessage[]) => useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, updatedAt: new Date().toISOString(), messages: [...current.messages, ...messages] }));
  append({ id: crypto.randomUUID(), role: "user", text: transcript, via: "voice" });
  let text = "";
  let readCardId: string | null = null;
  let afterSpeech: (() => Promise<void>) | null = null;

  if (result.kind === "read" || result.kind === "repeat") {
    await runReading(c, result, transcript, say, turn, session.id, operation ?? c.currentMediaOperation(), signal);
    return true;
  }
  if (result.kind === "navigate") {
    const target = result.target;
    if (target?.type === "page") {
      text = say("voice.command.goingTo", { page: target.label });
      await c.executeNavigationAction({ kind: "navigate", to: target.to, label: target.label });
    } else text = say("voice.command.unknownPage", { phrase: target?.type === "unknown-page" ? target.phrase : "" });
  } else if (result.target?.type === "cards") {
    const { ids, unread } = result.target;
    if (!ids.length) {
      // Not read to the author yet: it is read now, and the next «yes» applies it.
      const found = messageOf(unread[0]);
      readCardId = found?.message.id ?? null;
      const body = found ? found.message.spoken?.trim() || fallbackSpoken(found.message.text, { language: italian ? "it" : "en" }).text : "";
      text = [say("voice.command.notRead"), body].filter(Boolean).join(" ");
    } else if (result.kind === "reject") {
      const found = messageOf(ids[0]);
      if (found?.message.action?.kind === "confirm-environment-action") c.cancelEnvironmentAction(found.index);
      else if (found) useAssistantStore.getState().updateMessage(found.message.id, { action: undefined, text: `${found.message.text}\n\n${say("voice.command.rejected")}` });
      text = say("voice.command.rejected");
    } else if (result.kind === "confirm-destructive") {
      const found = messageOf(ids[0]);
      const kind = found ? destructiveKindOf(found.message) : null;
      if (!found || !kind) text = say("voice.command.failed");
      else if (kind === "switch") {
        // The app reloads: it is said first, and the switch is made once the sentence has been spoken.
        text = say("voice.command.switching", { branch: found.message.action?.kind === "switch-book-branch" ? found.message.action.branchName : "" });
        const { index, message } = found;
        afterSpeech = async () => { if (!signal.aborted) await applyCard(c, index, message); };
      } else {
        await applyCard(c, found.index, found.message);
        const done = !signal.aborted && outcomeOf(found.message, messageOf(ids[0])?.message) === "applied";
        text = say(done ? (kind === "delete" ? "voice.command.deleted" : kind === "remove" ? "voice.command.removed" : "voice.command.stopped") : "voice.command.failed");
      }
    } else {
      // A destructive card is never applied by the first «yes»: it is read back and asked about (the explicit second confirmation applies it).
      const destructive = ids.filter((id) => { const found = messageOf(id); return found && destructiveKindOf(found.message); });
      const plain = ids.filter((id) => !destructive.includes(id));
      if (result.kind === "approve" && destructive.length) {
        const found = messageOf(destructive[0])!;
        const kind = destructiveKindOf(found.message)!;
        text = describeDestructive(found.message, say);
        armed = { id: found.message.id, kind, at: Date.now(), sessionId: session.id };
      } else if (!plain.length) {
        text = say("voice.command.leftDestructive", { count: destructive.length });
      } else {
        const outcomes: Outcome[] = [];
        for (const id of plain) {
          const found = messageOf(id);
          if (!found) continue;
          if (isSwitchedOff(c, found.message)) { outcomes.push("off"); continue; }
          await applyCard(c, found.index, found.message);
          if (signal.aborted) break;
          outcomes.push(outcomeOf(found.message, messageOf(id)?.message));
        }
        const failure = outcomes.find((outcome) => outcome !== "applied");
        const done = outcomes.filter((outcome) => outcome === "applied").length;
        if (failure) text = [done ? say("voice.command.appliedMany", { count: done }) : "", say(`voice.command.${failure === "off" ? "toolOff" : failure}`)].filter(Boolean).join(" ");
        else if (done > 1) text = say("voice.command.appliedMany", { count: done });
        else text = say(pending.cards.length > 1 && result.kind === "approve" ? "voice.command.appliedLatest" : "voice.command.applied");
        if (unread.length && !failure) text = `${text} ${say("voice.command.leftUnread", { count: unread.length })}`;
        if (destructive.length) text = `${text} ${say("voice.command.leftDestructive", { count: destructive.length })}`;
      }
    }
  }

  const reply: AssistantMessage = { id: crypto.randomUUID(), role: "assistant", text, via: "voice", spoken: text };
  append(reply);
  turn.onSpoken(text, true);
  const outcome = await turn.finish({});
  // What was read to the author, to the end, can be answered with a «yes».
  if (readCardId && outcome.status === "ended" && outcome.clips > 0) useAssistantStore.getState().updateMessage(readCardId, { narrated: true });
  await afterSpeech?.();
  return true;
}

/** The author's words ended a question and changed nothing: said and written, no card touched. */
async function answerOnly(c: PanelCtx, transcript: string, signal: AbortSignal, key: string): Promise<boolean> {
  if (signal.aborted) return false;
  const say = i18next.getFixedT(promptIsItalian(transcript, c.settings) ? "it" : "en");
  const turn = c.voice.beginTurn(c.settings, transcript, signal);
  turn.markSent();
  const session = c.ensureSession();
  const text = say(key);
  useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, updatedAt: new Date().toISOString(), messages: [...current.messages, { id: crypto.randomUUID(), role: "user", text: transcript, via: "voice" }, { id: crypto.randomUUID(), role: "assistant", text, via: "voice", spoken: text }] }));
  turn.onSpoken(text, true);
  await turn.finish({});
  return true;
}

/**
 * «Read chapter 3» and «repeat the last two stanzas», by rules: the SAME handlers the model's tools reach (`resolveReadAloudAction` + `speakReadAloud` for read-aloud;
 * `runLiveVoiceCommand` with the `live-voice` action for repeat-strofe), so that the reading, its provenance, its stanzas and its sound are one implementation.
 */
async function runReading(c: PanelCtx, result: CommandResult, transcript: string, say: TFunction, turn: ReturnType<PanelCtx["voice"]["beginTurn"]>, sessionId: string, operation: MediaOperation, signal: AbortSignal): Promise<void> {
  const append = (message: AssistantMessage) => useAssistantStore.getState().updateSession(sessionId, (current) => ({ ...current, updatedAt: new Date().toISOString(), messages: [...current.messages, message] }));
  let text = "";
  let spokenAfter = true;
  c.localAudioHandledRef.current = false;
  if (result.target?.type === "read") {
    const booksState = useBooksStore.getState();
    const routeContext = await loadWriterContext(c.location.pathname, c.settings, c.settings.books, booksState.structures, booksState.workingBranches, c.branch);
    const book = routeContext.book;
    const token = book ? resolveWorkingCopyToken(book, c.settings) : "";
    const action = book ? resolveReadAloudAction(result.target.prompt, routeContext, book.id) : null;
    if (!book || !token) text = say("voice.command.readNoBook");
    else if (!action) text = say("voice.command.readNotFound", { phrase: transcript });
    else if (!c.isAssistantActionEnabled(action)) text = say("voice.command.toolOff");
    else {
      const message: AssistantMessage = { id: crypto.randomUUID(), role: "assistant", text: say("voice.command.reading", { title: action.title }), via: "voice", spoken: "", action: { ...action, branch: routeContext.structure?.loadedBranch ?? c.branch } };
      append(message);
      turn.handOver();
      const spokenAction = await c.speakReadAloud(action, book, token, routeContext.structure?.loadedBranch ?? c.branch, operation);
      if (spokenAction) useAssistantStore.getState().updateSessionMessage(sessionId, message.id, { action: spokenAction });
      else useAssistantStore.getState().updateSessionMessage(sessionId, message.id, { text: say("voice.command.readNotFound", { phrase: transcript }) });
      spokenAfter = false;
    }
  } else if (result.target?.type === "repeat") {
    turn.handOver();
    const reply = await c.runLiveVoiceCommand({ kind: "live-voice", op: "repeat", window: result.target.window }, transcript, operation);
    if (c.localAudioHandledRef.current) {
      if (reply?.text) append({ ...reply, via: "voice", spoken: "" });
      spokenAfter = false;
    } else text = reply?.text ?? "";
  }
  if (spokenAfter) {
    if (text) append({ id: crypto.randomUUID(), role: "assistant", text, via: "voice", spoken: text });
    turn.onSpoken(text, true);
    await turn.finish({});
    return;
  }
  // The reading took the sound: the turn waits for it to end, as the model's turn does.
  turn.handOver();
  await c.localAudioDoneRef.current?.catch(() => undefined);
  if (signal.aborted) return;
  c.localAudioHandledRef.current = false;
  c.localAudioDoneRef.current = null;
  if (c.voiceModeRef.current) c.voice.session.setInput("idle");
}

/** After a turn: the cards of its answer were read to the author when the spoken part played to the end. */
export function markNarrated(messageId: string | undefined, outcome: { status: string; clips: number } | undefined): void {
  if (!messageId || !outcome || outcome.status !== "ended" || outcome.clips < 1) return;
  const found = messageOf(messageId);
  if (found && isVoiceAppliable(found.message)) useAssistantStore.getState().updateMessage(messageId, { narrated: true });
}
