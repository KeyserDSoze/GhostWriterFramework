import { describe, expect, it, vi } from "vitest";
import { VOICE_QUEUE_LIMIT, VoiceQueue } from "@/assistant/voice/voiceQueue";

describe("VoiceQueue: the author's spoken messages that wait for the request in progress", () => {
  it("holds two, in order; a third is refused", () => {
    const queue = new VoiceQueue<string>();
    expect(VOICE_QUEUE_LIMIT).toBe(2);
    const a = queue.reserve("op");
    const b = queue.reserve("op");
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(queue.full).toBe(true);
    expect(queue.reserve("op")).toBeNull();
    expect(queue.length).toBe(2);
  });

  it("a place is taken before the transcription: a short clip written down first never overtakes the one before it", () => {
    const queue = new VoiceQueue<string>();
    const first = queue.reserve("op")!;
    const second = queue.reserve("op")!;
    queue.fill(second, "second");
    expect(queue.peek()).toBeNull();
    expect(queue.take()).toBeNull();
    queue.fill(first, "first");
    expect(queue.take()?.text).toBe("first");
    expect(queue.take()?.text).toBe("second");
    expect(queue.take()).toBeNull();
  });

  it("a place that was given up (nothing heard, cancelled) frees room and is not sent; filling it afterwards does nothing", () => {
    const queue = new VoiceQueue<string>();
    const a = queue.reserve("op")!;
    const b = queue.reserve("op")!;
    expect(queue.drop(a)).toBe(true);
    expect(queue.drop(a)).toBe(false);
    expect(queue.fill(a, "late")).toBe(false);
    expect(queue.reserve("op")).not.toBeNull();
    queue.fill(b, "b");
    expect(queue.take()?.text).toBe("b");
  });

  it("the snapshot is a new array on every change (for useSyncExternalStore) and listeners are told; clear empties it", () => {
    const queue = new VoiceQueue<string>();
    const listener = vi.fn();
    const off = queue.subscribe(listener);
    const empty = queue.snapshot();
    const id = queue.reserve("op")!;
    const one = queue.snapshot();
    expect(one).not.toBe(empty);
    expect(queue.snapshot()).toBe(one);
    queue.fill(id, "hello");
    expect(queue.snapshot()[0]).toMatchObject({ id, text: "hello", operation: "op" });
    queue.clear();
    expect(queue.snapshot()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(3);
    off();
    queue.reserve("op");
    expect(listener).toHaveBeenCalledTimes(3);
  });
});
