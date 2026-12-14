import { describe, expect, it } from "vitest";
import { classifyMicError, MIC_CONSTRAINTS, MicError, pickRecordingMime, VoiceInput, type AudioContextLike, type InputClock, type RecorderLike, type VoiceInputEvent, type VoiceInputOptions, type VoiceInputPorts } from "@/assistant/voice/voiceInput";

// The microphone controller with fakes for everything it touches: a clock that runs the sampler by hand, a recorder, an analyser whose level the test sets, an
// audio context and the media devices. Nothing here waits for real time.

class FakeClock implements InputClock {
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

class FakeRecorder implements RecorderLike {
  static all: FakeRecorder[] = [];
  state = "inactive";
  mimeType: string;
  ondataavailable: RecorderLike["ondataavailable"] = null;
  onstop: RecorderLike["onstop"] = null;
  onerror: RecorderLike["onerror"] = null;
  started = 0;
  constructor(readonly requested: string | undefined, mimeType = requested ?? "audio/webm") {
    this.mimeType = mimeType;
    FakeRecorder.all.push(this);
  }
  start() { this.state = "recording"; this.started += 1; }
  stop() {
    if (this.state === "inactive") return;
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([`audio-${FakeRecorder.all.indexOf(this)}`], { type: this.mimeType }) });
    this.onstop?.();
  }
}

class FakeStream {
  stopped = false;
  endedListeners: Array<() => void> = [];
  getAudioTracks() { return [{ addEventListener: (_type: string, listener: () => void) => { this.endedListeners.push(listener); } }]; }
  getTracks() { return [{ stop: () => { this.stopped = true; } }]; }
}

interface Rig {
  input: VoiceInput;
  clock: FakeClock;
  events: VoiceInputEvent[];
  state: { level: number; getUserMediaCalls: MediaStreamConstraints[]; contexts: number; resumed: number; closed: number; deny: string | null; stream: FakeStream; recorderMime: string | undefined };
  run(ms: number, level: number): void;
  names(): string[];
}

function rig(options: VoiceInputOptions = {}, supported: string[] = ["audio/webm;codecs=opus", "audio/mp4"]): Rig {
  FakeRecorder.all = [];
  const clock = new FakeClock();
  const state: Rig["state"] = { level: 0.002, getUserMediaCalls: [], contexts: 0, resumed: 0, closed: 0, deny: null, stream: new FakeStream(), recorderMime: undefined };
  const context: AudioContextLike = {
    state: "suspended",
    resume: async () => { state.resumed += 1; },
    close: async () => { state.closed += 1; },
    meter: () => ({ read: () => state.level, dispose: () => undefined }),
  };
  const ports: VoiceInputPorts = {
    async getUserMedia(constraints) {
      state.getUserMediaCalls.push(constraints);
      if (state.deny) throw Object.assign(new Error("x"), { name: state.deny });
      state.stream = new FakeStream();
      return state.stream as unknown as MediaStream;
    },
    createRecorder: (_stream, mime) => new FakeRecorder(mime),
    isTypeSupported: (mime) => supported.includes(mime),
    createAudioContext: () => { state.contexts += 1; return context; },
    stopTracks: (stream) => (stream as unknown as FakeStream).getTracks().forEach((track) => track.stop()),
    clock,
  };
  const input = new VoiceInput(ports, options);
  const events: VoiceInputEvent[] = [];
  input.subscribe((event) => events.push(event));
  return {
    input,
    clock,
    events,
    state,
    run(ms, level) { state.level = level; clock.advance(ms); },
    names: () => events.filter((event) => event.type !== "phase").map((event) => (event.type === "utterance" ? `utterance:${event.reason}` : event.type === "duck" ? `duck:${event.on}` : event.type)),
  };
}

const QUIET = 0.002;
const SPEECH = 0.2;

describe("opening the microphone", () => {
  it("asks for echo cancellation, noise suppression and gain control explicitly, once, and keeps the stream between takes", async () => {
    const r = rig();
    await r.input.open();
    await r.input.open();
    expect(r.state.getUserMediaCalls).toEqual([MIC_CONSTRAINTS]);
    expect(MIC_CONSTRAINTS.audio).toMatchObject({ echoCancellation: true, noiseSuppression: true, autoGainControl: true });
    await r.input.startRecording();
    await r.input.finish();
    await r.input.startRecording();
    await r.input.finish();
    expect(r.state.getUserMediaCalls).toHaveLength(1);
    expect(r.state.stream.stopped).toBe(false);
    r.input.close();
    expect(r.state.stream.stopped).toBe(true);
    expect(r.input.phase).toBe("closed");
    expect(r.state.closed).toBe(1);
  });

  it.each([
    ["NotAllowedError", "denied"],
    ["SecurityError", "denied"],
    ["NotFoundError", "unavailable"],
    ["NotReadableError", "unavailable"],
    ["TypeError", "unsupported"],
    ["AbortError", "failed"],
  ])("classifies %s as %s and rejects with a MicError", async (name, kind) => {
    expect(classifyMicError(Object.assign(new Error("x"), { name }))).toBe(kind);
    const r = rig();
    r.state.deny = name;
    await expect(r.input.open()).rejects.toMatchObject({ name: "MicError", kind });
    await expect(r.input.open()).rejects.toBeInstanceOf(MicError);
    expect(r.input.isOpen).toBe(false);
  });

  it("starts the audio context synchronously from a tap, before anything is awaited", () => {
    const r = rig();
    r.input.prime();
    expect(r.state.contexts).toBe(1);
    expect(r.state.resumed).toBe(1);
    r.input.prime();
    expect(r.state.contexts).toBe(1);
  });

  it("tells when the device goes away by itself", async () => {
    const r = rig();
    await r.input.open();
    r.state.stream.endedListeners.forEach((listener) => listener());
    expect(r.names()).toContain("streamEnded");
    expect(r.input.isOpen).toBe(false);
  });
});

describe("MIME negotiation", () => {
  it("takes the first supported type of the list, or lets the recorder choose", () => {
    expect(pickRecordingMime((mime) => mime.startsWith("audio/webm"))).toBe("audio/webm;codecs=opus");
    expect(pickRecordingMime((mime) => mime === "audio/mp4")).toBe("audio/mp4");
    expect(pickRecordingMime(() => false)).toBeUndefined();
    expect(pickRecordingMime(undefined)).toBeUndefined();
    expect(pickRecordingMime(() => { throw new Error("no"); })).toBeUndefined();
  });

  it("records in the negotiated type and names the clip from what the recorder produced (Safari: mp4)", async () => {
    const r = rig({}, ["audio/mp4"]);
    await r.input.startRecording();
    expect(FakeRecorder.all[0].requested).toBe("audio/mp4");
    r.run(500, SPEECH);
    await r.input.finish();
    const utterance = r.events.find((event) => event.type === "utterance");
    expect(utterance).toMatchObject({ type: "utterance", reason: "manual", clip: { mimeType: "audio/mp4", durationMs: 500 } });
    expect((utterance as { clip: { blob: Blob } }).clip.blob.type).toBe("audio/mp4");
  });
});

describe("push to talk", () => {
  it("tap = talk, tap = send: no silence detection decides anything", async () => {
    const r = rig();
    await r.input.startRecording();
    expect(r.input.phase).toBe("recording");
    r.run(2000, SPEECH);
    r.run(3000, QUIET);
    expect(r.names()).toEqual([]);
    await r.input.finish();
    expect(r.names()).toEqual(["utterance:manual"]);
    expect(r.input.phase).toBe("ready");
  });

  it("a take that recorded nothing is not an utterance", async () => {
    const r = rig();
    await r.input.startRecording();
    FakeRecorder.all[0].stop = function stop() { this.state = "inactive"; this.onstop?.(); };
    await r.input.finish();
    expect(r.names()).toEqual(["noSpeech"]);
  });

  it("cancel throws the take away", async () => {
    const r = rig();
    await r.input.startRecording();
    r.input.cancel();
    expect(r.input.phase).toBe("ready");
    expect(FakeRecorder.all[0].state).toBe("inactive");
    expect(r.names()).toEqual([]);
  });

  it("the longest take ends by itself", async () => {
    const r = rig({ maxTakeMs: 5000 });
    await r.input.startRecording();
    r.run(5100, QUIET);
    await Promise.resolve();
    await Promise.resolve();
    expect(r.names()).toEqual(["utterance:max-length"]);
  });
});

describe("auto-send", () => {
  it("sends after the silence that follows speech", async () => {
    const r = rig();
    r.input.setMode("autoSend");
    await r.input.startRecording();
    r.run(300, QUIET);
    r.run(600, SPEECH);
    expect(r.names()).toEqual([]);
    r.run(1000, QUIET);
    await Promise.resolve();
    await Promise.resolve();
    expect(r.names()).toEqual(["utterance:silence"]);
  });

  it("a cough is not an utterance and does not end the take; nothing said for a while gives up", async () => {
    const r = rig({ noSpeechMs: 4000 });
    r.input.setMode("autoSend");
    await r.input.startRecording();
    r.run(300, QUIET);
    r.run(150, SPEECH);
    r.run(1500, QUIET);
    expect(r.names()).toEqual([]);
    expect(r.input.phase).toBe("recording");
    r.run(3000, QUIET);
    expect(r.names()).toEqual(["noSpeech"]);
    expect(r.input.phase).toBe("ready");
    expect(FakeRecorder.all[0].state).toBe("inactive");
  });
});

describe("hands-free", () => {
  async function armed(options: VoiceInputOptions = {}) {
    const r = rig(options);
    r.input.setMode("handsFree");
    await r.input.arm();
    r.run(600, QUIET);
    return r;
  }

  it("listens from the moment it is armed, with a recorder already running so the first word is not lost", async () => {
    const r = await armed();
    expect(r.input.phase).toBe("armed");
    expect(FakeRecorder.all).toHaveLength(1);
    expect(FakeRecorder.all[0].state).toBe("recording");
  });

  it("speech starts the utterance, the silence sends it, the pre-roll is part of it, and it listens again", async () => {
    const r = await armed();
    r.run(500, SPEECH);
    expect(r.input.phase).toBe("recording");
    r.run(1200, QUIET);
    await Promise.resolve();
    await Promise.resolve();
    expect(r.names()).toEqual(["utterance:silence"]);
    expect(r.input.phase).toBe("armed");
    expect(FakeRecorder.all[0].state).toBe("inactive");
    expect(FakeRecorder.all[1].state).toBe("recording");
  });

  it("renews the pre-roll while nobody speaks, and a noise too short to be speech is dropped without a word", async () => {
    const r = await armed({ prerollMs: 3000 });
    r.run(3200, QUIET);
    expect(FakeRecorder.all).toHaveLength(2);
    expect(FakeRecorder.all[0].state).toBe("inactive");
    r.run(150, SPEECH);
    r.run(1500, QUIET);
    expect(r.names().filter((name) => name === "utterance:silence")).toEqual([]);
    expect(r.input.phase).toBe("armed");
  });

  it("a tap while it waits begins a take by hand, and a tap sends it", async () => {
    const r = await armed();
    await r.input.startRecording();
    expect(r.input.phase).toBe("recording");
    expect(FakeRecorder.all).toHaveLength(1);
    await r.input.finish();
    expect(r.names()).toEqual(["utterance:manual"]);
  });

  it("the pre-roll is dropped while the assistant works (it would record the speaker) and comes back when it is silent", async () => {
    const r = await armed();
    r.input.setOutput("busy");
    expect(FakeRecorder.all[0].state).toBe("inactive");
    r.input.setOutput("silent");
    expect(FakeRecorder.all).toHaveLength(2);
    expect(FakeRecorder.all[1].state).toBe("recording");
  });

  it("disarming goes back to rest and gives the recorder up", async () => {
    const r = await armed();
    r.input.disarm();
    expect(r.input.phase).toBe("ready");
    expect(FakeRecorder.all[0].state).toBe("inactive");
  });

  it("switching to another mode disarms", async () => {
    const r = await armed();
    r.input.setMode("push");
    expect(r.input.phase).toBe("ready");
  });
});

describe("barge-in over the assistant's voice", () => {
  async function speaking(options: VoiceInputOptions = {}) {
    const r = rig(options);
    r.input.setMode("handsFree");
    await r.input.arm();
    r.run(600, QUIET);
    r.input.setOutput("sound");
    r.run(600, QUIET);
    return r;
  }

  it("the author's voice ducks the assistant at the first suspected onset, then interrupts it once it holds, and the new utterance is recorded and sent", async () => {
    const r = await speaking();
    const before = FakeRecorder.all.length;
    r.run(100, SPEECH);
    expect(r.names()).toEqual(["duck:true"]);
    expect(FakeRecorder.all.length).toBe(before + 1);
    expect(FakeRecorder.all[before].state).toBe("recording");
    r.run(500, SPEECH);
    expect(r.names()).toEqual(["duck:true", "duck:false", "bargeIn"]);
    expect(r.input.phase).toBe("recording");
    r.input.setOutput("silent");
    r.run(1500, QUIET);
    await Promise.resolve();
    await Promise.resolve();
    expect(r.names()).toContain("utterance:silence");
    expect(r.events.filter((event) => event.type === "bargeIn")).toHaveLength(1);
  });

  it("a burst too short to be speech ducks and then restores: no interruption, nothing recorded", async () => {
    const r = await speaking();
    r.run(150, SPEECH);
    r.run(300, QUIET);
    expect(r.names()).toEqual(["duck:true", "duck:false"]);
    expect(r.names()).not.toContain("bargeIn");
    expect(FakeRecorder.all[FakeRecorder.all.length - 1].state).toBe("inactive");
    expect(r.input.phase).toBe("armed");
  });

  it("its own voice at the microphone does not interrupt it: the level is measured as the playback starts and the threshold goes over it", async () => {
    const r = rig();
    r.input.setMode("handsFree");
    await r.input.arm();
    r.run(600, QUIET);
    r.input.setOutput("sound");
    r.run(5000, 0.06);
    expect(r.names()).toEqual([]);
    r.run(700, 0.6);
    expect(r.names()).toContain("bargeIn");
  });

  it("without the measure a speaker that loud would interrupt it (the measure is what holds it back)", async () => {
    const r = rig({ settleMs: 0, echoMargin: 0 });
    r.input.setMode("handsFree");
    await r.input.arm();
    r.run(600, QUIET);
    r.input.setOutput("sound");
    r.run(1000, 0.06);
    expect(r.names()).toContain("bargeIn");
  });

  it("nothing interrupts it in the first moments of its voice, while its level is being measured", async () => {
    const r = rig();
    r.input.setMode("handsFree");
    await r.input.arm();
    r.run(600, QUIET);
    r.input.setOutput("sound");
    r.run(400, 0.5);
    expect(r.names()).toEqual([]);
  });

  it("only hands-free listens over the assistant: auto-send and push never interrupt on their own", async () => {
    const r = rig();
    r.input.setMode("autoSend");
    await r.input.startRecording();
    r.input.setOutput("sound");
    r.run(2000, SPEECH);
    expect(r.names()).not.toContain("bargeIn");
  });
});
