import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { VoiceQueue, type QueuedUtterance } from "@/assistant/voice/voiceQueue";
import type { MediaOperation } from "./shared";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";
import "@/i18n/voice";

/** What the panel shows and does about the author's spoken messages that wait for the request in progress (see `voiceQueue.ts` for the rule). */
export interface VoiceQueueApi {
  /** The messages waiting, in the order they will be sent (one being written down has `text: null`). */
  items: readonly QueuedUtterance<MediaOperation>[];
  /** How many are waiting right now (not the render's snapshot). */
  count(): number;
  /** Takes the place of a recording that ended, before its transcription. `null`: the queue is full and the author was told to wait. */
  reserve(operation: MediaOperation): string | null;
  /** The transcription of a reserved place. */
  fill(id: string, text: string): boolean;
  /** Gives the place up (nothing was heard, or the transcription failed). */
  drop(id: string): void;
  /** The author's small cancel control of a queued message. */
  cancel(id: string): void;
  /** Queues a transcript that is already text (the browser recognition). */
  submit(text: string, operation: MediaOperation): boolean;
}

/**
 * The queue of the author's spoken messages, and what sends them. A message waits while a request runs (the sound was stopped, not the request) or while the author is still
 * talking, and goes out as soon as neither is true: after the written answer, a proposal, a refusal or a failure alike. Also: «Stop the request», the one act that aborts the model call.
 */
export function useVoiceQueue(c: PanelCtx) {
  const ref = useRef<VoiceQueue<MediaOperation> | null>(null);
  ref.current ??= new VoiceQueue<MediaOperation>();
  const queue = ref.current;
  const items = useSyncExternalStore(queue.subscribe.bind(queue), queue.snapshot);
  const latest = useRef(c);
  latest.current = c;
  const stoppedRef = useRef(new Set<string>());
  const sendingRef = useRef(false);
  const [tick, setTick] = useState(0);

  const announce = (key: string) => latest.current.setRequestStatus(latest.current.t(key));

  const api: VoiceQueueApi = {
    items,
    count: () => queue.length,
    reserve(operation) {
      const id = queue.reserve(operation);
      if (!id) {
        const now = latest.current;
        now.toast({ title: now.t("voice.queue.fullTitle"), description: now.t("voice.queue.full") });
        announce("voice.queue.full");
      }
      return id;
    },
    fill(id, text) {
      const filled = queue.fill(id, text);
      if (filled && (latest.current.busy || sendingRef.current)) announce("voice.queue.announce");
      return filled;
    },
    drop(id) {
      queue.drop(id);
    },
    cancel(id) {
      if (queue.drop(id)) announce("voice.queue.cancelled");
    },
    submit(text, operation) {
      const id = api.reserve(operation);
      if (!id) return false;
      return api.fill(id, text);
    },
  };

  // The voice is closed, or the panel goes away: what waited is not sent.
  useEffect(() => {
    if (!c.voiceMode) queue.clear();
  }, [c.voiceMode]);
  useEffect(() => () => queue.clear(), []);

  // Sends the first queued message once nothing runs and the author is not talking: the speech end of an utterance in progress is waited for.
  useEffect(() => {
    const now = latest.current;
    if (sendingRef.current) return;
    for (;;) {
      const head = queue.peek();
      if (!head) return;
      if (now.ownsMediaOperation(head.operation.generation, head.operation.signal)) break;
      queue.take();
    }
    if (now.busy || now.listening) return;
    const item = queue.take();
    if (!item || item.text === null) return;
    sendingRef.current = true;
    void Promise.resolve(now.runVoiceTranscript(item.text, item.operation)).finally(() => {
      sendingRef.current = false;
      setTick((value) => value + 1);
    });
  }, [items, c.busy, c.listening, tick]);

  Object.assign(c, { voiceQueue: api, stoppedRequestsRef: stoppedRef });
}
