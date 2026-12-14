/**
 * The queue of the author's spoken messages that wait for the request in progress.
 *
 * While a request runs, the author may talk again (a tap on the microphone, or their voice over the answer in hands-free): that stops the SOUND only, the request keeps
 * running (voice-review.md §4.5). What they say is recorded and transcribed at once, shown in the chat as a queued message, and SENT as soon as the request in progress has
 * completed (in writing, a proposal, a refusal or an error alike).
 *
 * Rule (documented in the guide): the queue keeps the order of the recordings and holds at most `VOICE_QUEUE_LIMIT` (2) messages, counting the one being written down. A third
 * one is not taken: the author is asked to wait, and nothing is recorded for it. The slot of a recording is reserved when the recording ends, before its transcription, so
 * that a short clip transcribed faster never overtakes the longer one before it.
 *
 * Pure: no timers, no DOM, no React. `snapshot()` is a new array on every change (for `useSyncExternalStore`).
 */

export const VOICE_QUEUE_LIMIT = 2;

export interface QueuedUtterance<Operation = unknown> {
  id: string;
  /** What was said, once transcribed; `null` while it is still being written down. */
  text: string | null;
  /** What the panel needs to send it (the media operation of the dialogue it belongs to). */
  operation: Operation;
}

export class VoiceQueue<Operation = unknown> {
  private items: QueuedUtterance<Operation>[] = [];
  private view: readonly QueuedUtterance<Operation>[] = [];
  private readonly listeners = new Set<() => void>();
  private counter = 0;

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  snapshot = (): readonly QueuedUtterance<Operation>[] => this.view;

  get length(): number {
    return this.items.length;
  }

  get full(): boolean {
    return this.items.length >= VOICE_QUEUE_LIMIT;
  }

  /** Takes the next place for a message that is being transcribed. `null` when the queue is full: the author is asked to wait. */
  reserve(operation: Operation): string | null {
    if (this.full) return null;
    this.counter += 1;
    const id = `voice-queued-${this.counter}`;
    this.items.push({ id, text: null, operation });
    this.changed();
    return id;
  }

  /** The transcription of a reserved place arrived. A place that is gone (cancelled) is left alone: returns whether it was filled. */
  fill(id: string, text: string): boolean {
    const index = this.items.findIndex((item) => item.id === id);
    if (index < 0) return false;
    this.items[index] = { ...this.items[index], text };
    this.changed();
    return true;
  }

  /** Gives a place up (nothing was heard, the transcription failed, or the author cancelled the queued message). Returns whether it was there. */
  drop(id: string): boolean {
    const before = this.items.length;
    this.items = this.items.filter((item) => item.id !== id);
    if (this.items.length === before) return false;
    this.changed();
    return true;
  }

  /** Empties the queue (the voice was closed). */
  clear(): void {
    if (!this.items.length) return;
    this.items = [];
    this.changed();
  }

  /** The first message, when it is written down: it is taken out of the queue to be sent. A first message still being transcribed holds the ones behind it. */
  take(): QueuedUtterance<Operation> | null {
    const head = this.items[0];
    if (!head || head.text === null) return null;
    this.items = this.items.slice(1);
    this.changed();
    return head;
  }

  /** The first message when it is ready, without taking it. */
  peek(): QueuedUtterance<Operation> | null {
    const head = this.items[0];
    return head && head.text !== null ? head : null;
  }

  private changed(): void {
    this.view = [...this.items];
    for (const listener of [...this.listeners]) listener();
  }
}
