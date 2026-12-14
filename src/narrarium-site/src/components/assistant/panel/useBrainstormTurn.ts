import { type AssistantMessage, type AssistantSession, useAssistantStore } from "@/assistant/store";
import { type BookEntry, resolveWorkingCopyToken } from "@/types/settings";
import { attachedMaterial } from "@/assistant/attachmentText";
import { conversationToSend } from "@/assistant/contextCompaction";
import { loadWriterContext } from "@/assistant/context";
import { useBooksStore } from "@/store/booksStore";
import { SentKeys, conversationBefore } from "./shared";
import type { PanelCtx } from "./ctx";
import type { SpokenTurnEvents } from "@/assistant/spokenTurn";

export function useBrainstormTurn(c: PanelCtx) {
  const { branch, location, prepareContext, scope, sentKeysOf, setDraft, setRequestStatus, setTooLarge, settings, t } = c;


  /**
   * A request to Brainstorming: its own runner (loaded with its first request), with only its own tools and the Synopsis of its book as its context.
   * None of the Copilot's tools or the commands of the live reading is reached from here; it speaks and listens as the Copilot does.
   */
  async function askBrainstorming(prompt: string, session: AssistantSession, signal: AbortSignal, ownsRequest: () => boolean, accountScope: string | null, stream: { onText: (text: string) => void; streamedId: () => string | null; finish: (text: string) => string; sent: (keys: SentKeys) => void; voice?: { onSpoken?: SpokenTurnEvents["onSpoken"]; onToolCall?: SpokenTurnEvents["onToolCall"] } | undefined }, again?: string): Promise<AssistantMessage | null> {
    const book = session.bookId ? settings.books.find((entry) => entry.id === session.bookId) ?? null : null;
    const userMessage: AssistantMessage = { id: again ?? crypto.randomUUID(), role: "user", text: prompt };
    if (!again) useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, updatedAt: new Date().toISOString(), messages: [...current.messages, userMessage] }));
    setDraft("");
    // As the Copilot: compacted first when the request would reach the threshold, and not sent when it would not fit even then (#122).
    if (!(await prepareContext(userMessage.id, prompt, signal))) {
      if (!ownsRequest()) return null;
      if (!again) useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, messages: current.messages.filter((message) => message.id !== userMessage.id) }));
      setDraft(prompt);
      setRequestStatus(t("pageCopilot.context.tooLarge.title"));
      return null;
    }
    setTooLarge(null);
    const { runBrainstormPrompt } = await import("@/assistant/brainstorm/runner");
    const latest = useAssistantStore.getState().currentSession;
    if (!ownsRequest() || !latest || latest.id !== session.id) return null;
    const toSend = conversationToSend(latest);
    stream.sent(sentKeysOf(latest, prompt));
    // What the Design tools of the Studio work on, as the Copilot's tools have it: the book of the request. Without it (no book, an unreadable one) only Brainstorming's own tools are there.
    const pageEnv = book ? await brainstormPageEnv(book, prompt, accountScope, signal) : null;
    const reply = await runBrainstormPrompt({
      prompt,
      settings,
      book,
      branch,
      structure: book ? useBooksStore.getState().structures[book.id] : undefined,
      history: conversationBefore(toSend.messages, userMessage.id, Boolean(again)),
      ...(toSend.summary ? { summary: toSend.summary } : {}),
      signal,
      accountScope,
      onText: stream.onText,
      ...(attachedMaterial(latest.attachments) ? { material: attachedMaterial(latest.attachments) } : {}),
      scope,
      pageEnv,
      // A voice turn, as the Copilot's: the answer also carries what is said, told apart from what is written.
      ...(stream.voice ? { voice: true, ...(stream.voice.onSpoken ? { onSpoken: stream.voice.onSpoken } : {}), ...(stream.voice.onToolCall ? { onToolCall: stream.voice.onToolCall } : {}) } : {}),
    });
    if (!ownsRequest()) return null;
    // A turn that said what it was doing (the chapters of a pasted synopsis it read) ends in the same message.
    const streamed = stream.streamedId();
    const owned: AssistantMessage = { ...reply, text: stream.finish(reply.text), ...(streamed ? { id: streamed } : {}), branch, ...(reply.action ? { action: { ...reply.action, branch: reply.action.branch ?? branch } } : {}) };
    if (streamed) useAssistantStore.getState().updateSessionMessage(session.id, streamed, { text: owned.text, action: owned.action, branch, ...(owned.via ? { via: owned.via } : {}), ...(owned.spoken ? { spoken: owned.spoken } : {}), ...(owned.awaiting ? { awaiting: owned.awaiting } : {}) });
    else useAssistantStore.getState().updateSession(session.id, (current) => ({ ...current, updatedAt: new Date().toISOString(), messages: [...current.messages, owned] }));
    setRequestStatus("");
    return owned;
  }

  async function brainstormPageEnv(book: BookEntry, prompt: string, accountScope: string | null, signal: AbortSignal) {
    try {
      const booksState = useBooksStore.getState();
      const [context, { bookEnv }] = await Promise.all([
        loadWriterContext(location.pathname, settings, settings.books, booksState.structures, booksState.workingBranches, branch),
        import("@/assistant/pages/registry"),
      ]);
      return bookEnv({ context, settings, book, branch, token: resolveWorkingCopyToken(book, settings), prompt, accountScope, signal });
    } catch {
      return null;
    }
  }
  Object.assign(c, { askBrainstorming });
}
