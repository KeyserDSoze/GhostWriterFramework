import { vi } from "vitest";
import type { InputClock } from "@/assistant/voice/voiceInput";

// The microphone as the browser gives it, with nothing real behind: `getUserMedia` returns a stream, `MediaRecorder` records «audio-N», `AudioContext` has an analyser
// whose level the test sets, and the clock of the voice input is run by hand (`mic.advance`), so that the detector's seconds are not seconds.

export class FakeMicClock implements InputClock {
  time = 0;
  private timers: Array<{ id: number; every: number; next: number; callback: () => void }> = [];
  private ids = 0;
  now() { return this.time; }
  setInterval(callback: () => void, ms: number) {
    const id = ++this.ids;
    this.timers.push({ id, every: ms, next: this.time + ms, callback });
    return id;
  }
  clearInterval(handle: unknown) { this.timers = this.timers.filter((timer) => timer.id !== handle); }
  advance(ms: number) {
    const end = this.time + ms;
    for (;;) {
      const due = this.timers.filter((timer) => timer.next <= end).sort((a, b) => a.next - b.next)[0];
      if (!due) break;
      this.time = due.next;
      due.next += due.every;
      due.callback();
    }
    this.time = end;
  }
}

export const micClock = new FakeMicClock();

export class FakeMicRecorder {
  static isTypeSupported(mime: string) { return mic.supported.includes(mime); }
  state = "inactive";
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  index: number;
  constructor(readonly stream: unknown, readonly options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType ?? "audio/webm";
    this.index = mic.recorders.length;
    mic.recorders.push(this);
  }
  start() { this.state = "recording"; }
  stop() {
    if (this.state === "inactive") return;
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([`audio-${this.index}`], { type: this.mimeType }) });
    this.onstop?.();
  }
}

export class FakeMicStream {
  stopped = false;
  getAudioTracks() { return [{ addEventListener: () => undefined }]; }
  getTracks() { return [{ stop: () => { this.stopped = true; } }]; }
}

export const mic = {
  level: 0.002,
  supported: ["audio/webm;codecs=opus", "audio/mp4"],
  recorders: [] as FakeMicRecorder[],
  streams: [] as FakeMicStream[],
  constraints: [] as unknown[],
  deny: null as string | null,
  contexts: 0,
  advance: (ms: number) => micClock.advance(ms),
  reset() {
    micClock.time = 0;
    mic.level = 0.002;
    mic.supported = ["audio/webm;codecs=opus", "audio/mp4"];
    mic.recorders = [];
    mic.streams = [];
    mic.constraints = [];
    mic.deny = null;
    mic.contexts = 0;
  },
};

class FakeAudioContext {
  state = "suspended";
  constructor() { mic.contexts += 1; }
  resume() { this.state = "running"; return Promise.resolve(); }
  close() { this.state = "closed"; return Promise.resolve(); }
  createMediaStreamSource() { return { connect: () => undefined, disconnect: () => undefined }; }
  createAnalyser() {
    return {
      fftSize: 1024,
      getByteTimeDomainData(buffer: Uint8Array) {
        const amplitude = Math.round(mic.level * 128);
        for (let index = 0; index < buffer.length; index += 1) buffer[index] = 128 + (index % 2 === 0 ? amplitude : -amplitude);
      },
    };
  }
}

/** Puts the fake microphone in place of the browser's: call after `mic.reset()`. */
export function installFakeMic(): void {
  vi.stubGlobal("MediaRecorder", FakeMicRecorder);
  vi.stubGlobal("AudioContext", FakeAudioContext);
  Object.defineProperty(window, "AudioContext", { configurable: true, writable: true, value: FakeAudioContext });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      async getUserMedia(constraints: unknown) {
        mic.constraints.push(constraints);
        if (mic.deny) throw Object.assign(new Error("denied"), { name: mic.deny });
        const stream = new FakeMicStream();
        mic.streams.push(stream);
        return stream;
      },
    },
  });
}
