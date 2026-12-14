/**
 * Spoken commands of the voice dialogue, carried out without a model: «yes, apply» / «no» / «apply all» on the proposal cards the Copilot read aloud, and «go to chapter 3».
 * The recognition is `assistant/voice/commands.ts` (rules; a model only when the author gave the Voice commands task a route); this file is the panel's side of it: which cards wait,
 * the application through the same function as the card's button, and what is said back. It is loaded on the first transcript, never at boot.
 */
import i18next from "i18next";
import { type AssistantMessage, useAssistantStore } from "@/assistant/store";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { promptIsItalian } from "@/assistant/writers/messages";
import { buildNavigationTargets } from "@/assistant/voice/navigationTargets";
import { type CommandResult, type NavigationTarget, type PendingCards, recognizeCommand } from "@/assistant/voice/commands";
import { interpretCommandRouted, shouldAskCommandModel } from "@/assistant/voice/commandsRouted";
import { fallbackSpoken } from "@/assistant/voice/spokenStream";
import "@/i18n/voice";
import type { PanelCtx } from "./ctx";

/** A card the voice can apply: the kinds whose button is one plain «apply». The destructive ones, the ones that reload the app and the settings cards are confirmed on screen only. */
export function isVoiceAppliable(message: AssistantMessage): boolean {
  const action = message.action;
  if (message.role !== "assistant" || !action) return false;
  switch (action.kind) {
    case "apply-file-updates": return action.updates.some((update) => update.status !== "applied");
    case "apply-paragraph-rewrite":
    case "confirm-create-from-research":
    case "confirm-create-pull-request": return true;
    case "confirm-environment-action": return !action.outcome;
    default: return false;
  }
}

export function pendingCardsOf(messages: readonly AssistantMessage[]): PendingCards {
  const cards = messages.filter(isVoiceAppliable);
  return { cards: cards.map((message) => message.id), narrated: cards.filter((message) => message.narrated).map((message) => message.id) };
}

type Outcome = "applied" | "conflict" | "hold" | "failed";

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
    default: return undefined;
  }
}

/**
 * Looks at a transcript as a command. Returns true when it was one and has been carried out and answered (the caller does nothing more); false when it is an ordinary request,
 * which goes to the model as ever. Never calls a model unless the author gave the «Voice commands» task a route.
 */
export async function runVoiceCommand(c: PanelCtx, transcript: string, signal: AbortSignal): Promise<boolean> {
  const state = useAssistantStore.getState();
  if (state.busy) return false;
  const pending = pendingCardsOf(state.currentSession?.messages ?? []);
  const targets: NavigationTarget[] = buildNavigationTargets({ bookId: c.bookId, chapters: c.bookId ? c.structures[c.bookId]?.chapters : undefined, t: (key) => String(c.t(key)) });
  const options = { pending, navigation: { targets } };
  let result: CommandResult = recognizeCommand(transcript, options);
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
    } else {
      const outcomes: Outcome[] = [];
      for (const id of ids) {
        const found = messageOf(id);
        if (!found) continue;
        await applyCard(c, found.index, found.message);
        if (signal.aborted) break;
        outcomes.push(outcomeOf(found.message, messageOf(id)?.message));
      }
      const failure = outcomes.find((outcome) => outcome !== "applied");
      const done = outcomes.filter((outcome) => outcome === "applied").length;
      if (failure) text = [done ? say("voice.command.appliedMany", { count: done }) : "", say(`voice.command.${failure}`)].filter(Boolean).join(" ");
      else if (done > 1) text = say("voice.command.appliedMany", { count: done });
      else text = say(pending.cards.length > 1 && result.kind === "approve" ? "voice.command.appliedLatest" : "voice.command.applied");
      if (unread.length && !failure) text = `${text} ${say("voice.command.leftUnread", { count: unread.length })}`;
    }
  }

  const reply: AssistantMessage = { id: crypto.randomUUID(), role: "assistant", text, via: "voice", spoken: text };
  append(reply);
  turn.onSpoken(text, true);
  const outcome = await turn.finish({});
  // What was read to the author, to the end, can be answered with a «yes».
  if (readCardId && outcome.status === "ended" && outcome.clips > 0) useAssistantStore.getState().updateMessage(readCardId, { narrated: true });
  return true;
}

/** After a turn: the cards of its answer were read to the author when the spoken part played to the end. */
export function markNarrated(messageId: string | undefined, outcome: { status: string; clips: number } | undefined): void {
  if (!messageId || !outcome || outcome.status !== "ended" || outcome.clips < 1) return;
  const found = messageOf(messageId);
  if (found && isVoiceAppliable(found.message)) useAssistantStore.getState().updateMessage(messageId, { narrated: true });
}
