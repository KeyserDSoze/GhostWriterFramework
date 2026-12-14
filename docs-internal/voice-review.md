# Voice: review, gap analysis and design

Status: review + design (no code changed). Tree read: site 0.173.2, engine/server 0.2.2, `main` at `a82e5650`. Paths are under `src/narrarium-site/src/` unless said otherwise. Line numbers refer to the tree **before** the WP-H refactor of `components/assistant/AssistantPanel.tsx` (3,785 lines at the time of reading); after WP-H the voice code will live in smaller modules, so every line range below is also a *function name* you can grep.

---------------------------------------------------------------------

## 1. Summary of findings (severity-ranked)

**Verdict.** The voice that exists is a *read-aloud* feature with a push-to-talk front end, not the dialogue the author describes. Input works (record → transcribe → send). Output waits for the *whole* reply, then reads it, sentence by sentence, with a naive splitter, and says exactly what is written. There are no waiting phrases, no streaming speech, no hands-free mode, no barge-in, and no spoken/written split.

### Blockers (the author's feature does not exist without these)

| # | Finding | Evidence |
|---|---|---|
| B1 | **No streaming TTS.** The voice turn awaits the full `sendPrompt(...)`, only then calls `readText(reply.text)`. Time to first sound = the whole model call + tool rounds + the first TTS request. The text *does* stream into the chat (`onText`), but nothing listens to it for speech. | `AssistantPanel.tsx:1494-1519` (`handleVoiceTranscript`), `:1205-1257` (`readText`) |
| B2 | **No pre-made waiting phrases.** The only waiting cue is a 660 Hz, 120 ms tick every 1.5 s (`startWaitingTone`). No i18n text, no browser-voice phrase exists anywhere. | `:664-707`, grep of `i18n/locales/assistant.*.ts` |
| B3 | **Spoken = written.** `spokenMode` only appends one prompt sentence («be conversational…») to the system message; the same text is displayed *and* read, markdown stripped. No `spoken` field, no narration of tool work, no way to say «I'm looking at chapter 3» while a tool runs (the progress line `_Running tool…_` is written text only). | `assistant/service.ts:2331-2336`, `assistant/copilotLoop.ts:233,263` |
| B4 | **No barge-in, no hands-free.** The big button is a toggle: while `thinking`/`speaking`, a click only *cancels everything* and returns to `idle`; the author must click again to talk. There is no voice-activity detection during playback, no continuous listening. The only «automatic» thing is the silence auto-stop of the recorder (1.8 s, AI-STT path only). | `:1537-1581` (`startVoiceTurn`, `interruptLiveVoice`), `:1008-1040` (`monitorSilence`) |

### Majors

| # | Finding | Evidence |
|---|---|---|
| M1 | **Audio bypasses the engine's AI client.** STT and TTS call the `openai` SDK directly from the site (`createAudioClient`), with the SDK's `dangerouslyAllowBrowser`. AGENTS.md says every AI call goes through the engine's client. The engine has **no audio task kind**: `packages/engine/src/ai/catalog.ts` only *describes* model types (`speech`, `transcription`, `realtime`) for the catalog. The retry/deadline/fallback/«same boundary» policies are re-applied by hand through `mediaFallback.ts`/`mediaRetry.ts`. It works, but it is a second path (and a second HTTP stack, and ~the whole `openai` SDK in the bundle for two endpoints). | `assistant/speech.ts:107-111,151-153`; `packages/engine/src` (no `audio/speech`, `audio/transcriptions`) |
| M2 | **iOS Safari playback is not unlocked.** AI TTS creates a `new Audio(url)` per clip, started from an async chain far from the tap that began the turn. iOS refuses `play()` outside a user gesture (and a *new* element needs its own unlock). First clip fails with `NotAllowedError` → `finish(error)` → toast «TTS failed». Same for the browser engine on iOS if the first `speak()` is not in a gesture. Fix: one persistent `<audio>` element (and an `AudioContext`) primed on the mic tap, reused for every clip. | `speech.ts:441-470` |
| M3 | **iOS/Safari recording is sent labelled as webm.** `MediaRecorder` on Safari produces `audio/mp4`; the code always builds `new File([blob], "speech.webm", { type: blob.type \|\| "audio/webm" })`. OpenAI-compatible endpoints decide the format partly from the file name; a name/format mismatch is a known source of «Invalid file format». Name must follow the MIME type (`.m4a`/`.mp4`, `.webm`, `.ogg`, `.wav`). | `speech.ts:113` |
| M4 | **The sentence splitter is naive.** `splitIntoStrofe` splits on every `. ! ? … ;`: it breaks «3.5», «Dr. Rossi», «es.», «cap. 3», «e.g.», URLs, «…» inside quotes, and cuts on `;`. `markdownToSpeechText` has a hard-coded Italian «Tabella omessa.» even for English replies, skips whole tables and fenced code silently, and keeps URLs/paths (read letter by letter). Over-splitting also multiplies TTS requests (one per fragment) and costs. | `speech.ts:46-110` |
| M5 | **A failing clip ends the dialogue.** In `speakWithOpenAICompatible`, a later clip failure (`nextPromise` error) calls `finish(result.error)`: the rest is never read, even though the browser engine is available. Only *the first* clip falls back to the browser for the whole text. | `speech.ts:426-429` |
| M6 | **Interrupt loses information.** `cancelMediaOperations` aborts the model call (right) but leaves the streamed partial in the chat as if complete: no «interrupted» mark, no way to tell it from a finished answer; nothing records that the turn was by voice or what was actually *heard*. After the click the panel is `idle`, not `listening`: the author's new audio is not taken. | `:816-871`, `:1844-1856` |
| M7 | **The voice view hides the written answer.** In voice mode the Dialog shows `liveVoicePanel` only (a ghost, a status line, the last transcript, `strofa 3/9`). The written answer the author wants to keep reading is not on screen; «Back to chat» is the only way, and it turns voice off (`voiceMode=false`). | `:3688-3770,3782` |
| M8 | **Voice settings are mostly missing/vestigial.** `settings.speech` holds `sttProvider`, `ttsProvider` (never read, except by `pages/appState.ts:72` to print them), `ttsVoice` (default `"nova"`, an OpenAI name that the *browser* picker also tries as a name), `ttsRate` (applied to the browser engine **only**; AI TTS ignores speed). `manualEnd` («I decide when I'm done talking») and `autoSend` are React state, lost on reload. No auto-speak, hands-free, waiting-phrases, or per-language voice settings. | `types/settings.ts:609-615,921-924`, `SettingsPage.tsx:425-465`, `:414-419` |

### Minors

| # | Finding | Evidence |
|---|---|---|
| m1 | The STT cost is estimated from the blob size (`size / (16000 × 3600)` hours, i.e. assumes 16 kB/s). Opus/webm is ~3-6 kB/s, so STT is over-counted ×3-5. The recorder knows the real duration. | `speech.ts:123` |
| m2 | `detectSpeechLang` guesses IT/EN from 14+14 stop-words on the first 600 chars; for AI TTS no language/`instructions` is passed (OpenAI auto-detects; fine, but mixed IT/EN sentences can switch accent). Recognition language is the UI language only (`it-IT`/`en-US`): a book written in English by an Italian-UI author is mis-recognised. | `speech.ts:162-171`, `:1130` |
| m3 | The silence auto-stop is fixed (RMS 0.012, 1,800 ms): too slow for dialogue, no noise-floor calibration, no «has spoken» minimum length, so a cough sends an empty/garbage clip. `getUserMedia({ audio: true })` does not ask for `echoCancellation`/`noiseSuppression` explicitly (browsers default to on, but not on every device/OS). | `:1008-1040`, `:1057` |
| m4 | One TTS request per sentence, serial prefetch of **one** clip ahead (`nextPromise`). With 600-900 ms per request a short sentence can end before the next is ready → audible gap. Needs a 2-3 deep prefetch. | `speech.ts:433-437` |
| m5 | A11y/motion: the big ghost uses `animate-ping`/`animate-pulse` with no `motion-reduce:` (0 occurrences in the panel; the global `prefers-reduced-motion` in `index.css:49,206` may already neutralise animations: verify, then add `motion-reduce:animate-none` anyway). «Back to chat» / «Close» are `size="sm"` = 36 px high (< 44 px). The pause button is 64 px (fine). Composer mic is 36 px. The status `role="status" aria-live="polite"` is good; there is no live announcement for «interrupted». `text-xs` (12 px) hints are at the floor, OK. | `:3688-3770`, `ui/button.tsx:23` |
| m6 | No privacy disclosure for the mic recording: the audio goes to the STT provider (and each sentence of the reply to the TTS provider). The cross-boundary fallback *is* disclosed (`fallbackDisclosure.ts`), the plain «your voice leaves the browser» is not stated at the point of use. | `settings.speech.*` texts |
| m7 | There is no guide for voice (`content/guides/` has nothing on it; `ai-router.*.md` lists the TTS/STT tables only). | `content/guides/` |
| m8 | `splitSpeechText` (legacy paragraph chunking, 1,200 chars) is exported but not used by the voice path any more (`segments` is always passed). Dead-ish code, to delete when the new segmenter lands (no legacy rule). | `speech.ts:90-109` |

### What works (verified by reading)

* The router resolves `stt`/`tts` per task with fallbacks and the browser as a candidate (`assistant/router.ts:140-160,230-243,332-363,660-690`; `router/routerTableModel.ts:19-60,160-190`). `sttMode()` picks browser/AI. `BrowserSpeechFallbackRequired` moves from AI STT to browser recognition (and back by index).
* Costs: STT and TTS are recorded in the ledger (`recordUsage({ capability: "stt" | "tts" … })`, `speech.ts:119-124,372-376`) with the router's per-hour / per-M-char prices; the debug panel logs each call (`kind: "stt" | "tts"`).
* Abort is propagated: one `AbortSignal` per «media operation» (`beginMediaOperation`, generation counter `ownsMediaOperation`) cancels recorder, recognition, model call (`sendPrompt` links `options.signal`), TTS requests and playback; late results are discarded. Good foundation for barge-in.
* Cross-boundary (different provider) fallback of audio is disclosed (`applySameBoundaryPolicy`, `acknowledgeCrossBoundaryFallback`).
* The Copilot turn already **streams** the `reply` field of `copilot_turn` (`copilotLoop.ts:62-86,209`), so the raw material for streaming speech exists.
* Live strofe commands (repeat / quote / rewrite / confirm with «yes»/«no», `liveVoiceRewrite.ts`) are a coherent read-aloud-an-edit feature, well covered by tests. Keep; it is orthogonal to this work (see §6, WP-V6).

---------------------------------------------------------------------

## 2. Inventory: how voice works today, end to end

### 2.1 Entry points
* **Floating launcher:** a ghost button next to the Copilot button, `launch("voice")` (`components/assistant/AssistantLauncher.tsx:53`) → `openAssistantVoice()` (`:1583-1590`): voice mode on, panel opens full-screen (`voiceMode ? … 96dvh/98vw`).
* **Panel header** ghost button toggles `voiceMode` (`:3475`, `toggleVoiceMode`, `:1521`), absent in Brainstorm scope headers per the scope spec (`copilot-scope-spec.md:95`: «attachments, voice, autopilot tab» are Copilot-only).
* **Composer mic** (dictation, not voice mode): `startSpeechToText()` fills the draft (or sends if `autoSend`), disabled while `busy || voiceMode` (`:3649`).

### 2.2 Input: record → transcribe
1. `startVoiceTurn()` (`:1537`): if listening → stop (submit); if `paused` → listen over the pause; if `thinking|speaking` → **interrupt only**; else turn voice on and `startSpeechToText()`.
2. `sttMode(settings, candidateIndex)` (`router.ts:682`): first candidate of the `stt` route: `browser` → Web Speech `SpeechRecognition`/`webkitSpeechRecognition`; `ai` → `MediaRecorder`; `none` → toast «STT unavailable». With no configured route the legacy resolution takes the default writing integration's `modelSpeechToText` (OpenAI/Azure only). `github_models`, `m365_copilot` never (`getSpeechIntegration`, `router.ts:236`: only `openai`/`azure_openai` carry audio candidates).
3. **AI STT:** `getUserMedia({audio:true})` → `MediaRecorder(stream)` (default MIME) → chunks → on stop a `Blob` → `transcribeAudio()` → `executeMediaFallback` over route candidates, `mediaRetry` (the engine's retry policy), `mediaTimeoutMs` (router «start timeout»), `budget.reserve(estimateSttAttempt)`, then `client.audio.transcriptions.create({file, model})`. Silence auto-stop: `monitorSilence` (AnalyserNode RMS ≥ 0.012 = speech; 1.8 s of quiet after speech = stop), disabled when `manualEnd`. A failure that is `BrowserSpeechFallbackRequired` re-enters with the browser path at the next candidate index.
4. **Browser STT:** `recognition.lang = it-IT|en-US` (UI language), `continuous = manualEnd`, `interimResults = voiceMode`. In voice mode the first *final* result stops recognition and sends; on `onend` with text not yet sent it sends; empty → status `not-heard` (1.8 s then `idle`). `onerror` → next AI candidate if any, else toast.
5. **Send:** `handleVoiceTranscript` → `setLastVoiceTranscript`, `thinking`, `startWaitingTone()`, `sendPrompt(transcript, { spokenMode: true, signal })`. Slash commands are disabled in spoken mode (`:1765`). Before the model: `tryHandleStrofaCommand` (repeat/quote/rewrite/confirm of the strofe being read) and `tryHandleLocalVoiceTool` («read chapter 3» → read-aloud action) answer locally without a model.

### 2.3 The request
`runAssistantPrompt` (`assistant/service.ts`) → for a route whose model calls tools: `runWithTools` → `runCopilotLoop`: each round is one forced call of `copilot_turn {reply, calls[]}` through `completeToolRouted(…, "copilot", …, { onStructuredText })`; `onText(turnReplySoFar(json))` streams the `reply` into the message (`updateStreamedReply`, `:1844`). Between rounds `onCall` shows `reply + «_Running tool…_»`. Otherwise (model without tool calls) the keyword/plain path answers with `completeTextRouted` and its `onText`. `spokenMode` adds the «answer will be read aloud» sentence to the system message (`service.ts:2331`). Voice and text turns share the same orchestration; this is already «voice is a mode of the same Copilot» at the model layer (`docs/guides/copilot-tools.en.md:3`).

### 2.4 Output: read the reply
* After the request resolves, if `voiceMode`: `readText(reply.text)` → `splitIntoStrofe` (markdown → plain, split on terminators) → `speakText(text, settings, { segments, signal, onSegment, onError })`.
* `speakText` resolves the `tts` route (`applySameBoundaryPolicy`). Per candidate: **browser** → `speakWithBrowser` (one `SpeechSynthesisUtterance` per strofa, chained on `onend`, `speechSynthesis.cancel()` first, voice chosen by `pickVoice(name, lang)`, `rate = ttsRate`); **AI** → `speakWithOpenAICompatible`: synthesises strofa *i*, plays it with a fresh `Audio`, prefetches *i+1* while *i* plays (one ahead), mp3, one `audio.speech.create` per strofa, `voice = ttsVoice || "nova"`, **no speed**. The first clip is synthesised with `allowFallback=false`; if it fails the whole text goes to the browser engine. A later clip failing ends playback with an error toast (M5).
* Pause/resume: freezes audio *and* prefetch; the big button while `paused` lets the author talk over the pause for strofe commands.
* Status machine in the panel: `idle | listening | thinking | speaking | paused | not-heard` (`:417`). After speaking the state is `idle`: the author must press again (no turn-taking loop).
* Read-aloud of book text (`ReadAloudAction`, «Read» button on a message, `speakReadAloud`) reuses the same `readText`/`speakText`.

### 2.5 Cross-cutting
| Aspect | Today |
|---|---|
| **Languages** | UI language drives recognition and the browser TTS fallback hint; `detectSpeechLang` (hint words) picks the TTS language per reply; AI TTS is language-agnostic. The hard-coded Italian «Tabella omessa.» ignores language. EN/IT i18n exist for the panel's status texts (`assistant.voiceStatus*`, `assistant.liveReady`, hints), the toasts, the settings card. |
| **iOS Safari** | SpeechRecognition exists (prefixed, limited, needs network); MediaRecorder gives mp4/aac (M3); autoplay/gesture rules not handled (M2); `speechSynthesis` works but is cancelled when the tab is backgrounded; the screen lock kills audio. |
| **Android Chrome** | Everything works; the OS keeps the mic indicator on; MediaRecorder gives webm/opus. |
| **Desktop Chrome/Edge** | Works; Chrome desktop's `speechSynthesis` stops after ~15 s for a single long utterance (not an issue with per-sentence utterances). **Firefox**: no `SpeechRecognition` (AI STT or nothing; the code toasts «does not support SpeechRecognition»). Safari desktop: prefixed recognition. |
| **Permissions** | `getUserMedia` prompt on first use; `NotAllowedError` → toast «Microphone unavailable» with `String(err)`; no «how to re-enable» help; browser recognition shows its own prompt. |
| **Errors/fallbacks** | STT: AI candidates → next candidate → browser → toast. TTS: first clip candidate chain → browser for the rest; later clips: stop (M5). Offline: AI calls fail; browser recognition needs network in Chrome; browser TTS works offline if a local voice exists. |
| **Costs** | STT/TTS recorded per call in the ledger and the debug panel with the price from the router entry; browser engines are free and unrecorded; the Costs page already has `stt`/`tts` capabilities (`costs/*`, `i18n/locales/costs.*.ts`). Voice turns are part of the Copilot task usage via `beginUsageTask` (model calls only). |
| **Persistence** | The transcript becomes a normal user message; the reply a normal assistant message. Not stored: that it was spoken, the audio, what was heard. `lastVoiceTranscript` is UI state. |
| **A11y** | Status `role=status aria-live=polite`; big mic button has an sr-only label; keyboard works (native buttons). Missing: reduced motion class, 44 px on two buttons, announcement of interruption, written answer not visible in the voice view. |
| **Tests** | `test-browser/speech.test.ts` (AI playback: prefetch, failure → next candidate, stop aborts and revokes URLs, TTS/STT timeouts; FakeAudio + mocked OpenAI SDK), `test-browser/liveVoiceRewrite.test.ts` (rewrite flow), `test-browser/routerSettings*.test.*`/`routerTableModel.test.ts` (rows tts/stt), `test/routerI18nKeys.test.mjs`, `fallbackDisclosure.test.ts`, costs tests. **None** for the voice panel state machine, the waiting tone, `startVoiceTurn`/`cancelMediaOperations`, the silence monitor, the segmenter, the browser engine's queue, nor any e2e (`e2e/` has no voice spec). |
| **Docs/guides** | None for voice; `ai-router.*.md` mentions the TTS/STT tables; `copilot-tools.*.md` says Copilot and voice share the orchestration. |

---------------------------------------------------------------------

## 3. Gap analysis against the six requirements

Legend: ✅ done · 🟡 partly · ❌ missing.

### (a) Request by voice through the AI Router, click-to-stop and send — 🟡 mostly there
* ✅ STT through the router with fallbacks, browser as a candidate, BrowserSpeechFallbackRequired hop; click while listening stops and sends (`startVoiceTurn` first branch).
* 🟡 The recorder path works but: no iOS MIME/name handling (M3), a slow, fixed silence detector (m3), cost estimate off (m1), `manualEnd` not persisted (M8), audio never leaves through the engine client (M1).
* ❌ «When I click again the audio is transcribed and sent»: holds only while `listening`; the same button means *cancel* when thinking/speaking (B4).
* Needed: iOS-safe recorder (MIME → extension), UI that persists mode, explicit "Send now" semantics, the shared `VoiceTurn` controller (§4).

### (b) Playful waiting phrases — ❌
* Nothing exists but a beep. Needs: phrase catalogue in i18n (EN+IT, kinds: *wait*, *still*, *tool*, *decide*), a no-immediate-repeat picker, a scheduler (first phrase after ~700 ms of silence, then every 7-9 s, never during a real clip), spoken by the **browser voice** (zero cost, zero network) even when the TTS route is AI, plus a completeness test. Set proposed in §5.

### (c) Streaming TTS from the first complete sentence — ❌
* Whole-reply TTS only (B1). Needs: an incremental **sentence segmenter** fed by the streamed text (abbreviation/decimal/«…»/markdown/code/URL aware, IT+EN), a **speech queue controller** with a max clip length, a prefetch window of 2-3 clips, per-clip failure isolation (a failed clip is retried once/fall back to the browser voice for that clip; never ends the dialogue), engine choice per the router's `tts` route (AI or browser), unlock for iOS. The `copilot_turn` already streams text through `onStructuredText`, so the producer exists; the consumer is the queue.
* Latency budget in §4.6.

### (d) Barge-in — ❌ (mic click: 🟡)
* Mic click interrupts today but cancels *everything* and leaves the app idle; nothing marks the partial answer as interrupted; hands-free has no VAD during playback.
* Needed: precise abort semantics (§4.5), mic-click → «stop speaking + abort model call + keep partial (marked) + start listening at once», hands-free VAD barge-in with echo mitigation, ducking, headphones advice.

### (e) Spoken ≠ written — ❌
* Needs the turn contract `{ spoken, reply, calls }` (§4.3), streamed `spoken` first, narration between tool rounds, the decision case with options. Currently only a prompt hint.

### (f) Unification with Copilot-with-scope — 🟡 good base, two leaks
* ✅ One orchestration (`runAssistantPrompt` → `runCopilotLoop`); the page scope, packs and `tools_of` already apply to a voice turn (the system message and tools come from the scope as for text).
* ❌ Leaks to remove: (1) `tryHandleStrofaCommand` and `tryHandleLocalVoiceTool` run **before** the model in `sendPrompt` as voice-only shortcuts (keyword-driven local handlers). They must become *tools of the Copilot catalogue* (`read-aloud`, `repeat-last-strofe`, `rewrite-strofe`) selected by the model/scope, or stay as a thin, mode-gated pre-router explicitly listed in the scope spec; (2) the voice panel is a separate full-screen component with its own status; it should be a *presentation* of the same panel (see WP-V5). Voice stays out of Brainstorm only if the scope spec says so: the author's request is generic, so recommend voice in **both** modes (Brainstorm is the most natural for a spoken dialogue; its isolation allowlist is unaffected, it is just I/O).

---------------------------------------------------------------------

## 4. Target design

### 4.1 Principles
1. **Voice is an I/O mode of the one Copilot.** One `sendPrompt`; the voice layer wraps it (input before, output after/while). No second orchestration, no second set of tools. The prompt gets an extra output contract (`spoken`), nothing else.
2. **One router.** Recognition and synthesis go through the AI Router tasks `stt` and `tts` (browser is a legitimate candidate in each). Waiting phrases are the single exception: they are local, free, browser voice, by design (author's request).
3. **Everything is cancellable by one signal tree**, owned by a *voice session* object (not scattered refs).
4. **Pure core, thin shell.** The decisions (segmenting, queueing, phrase choice, state transitions, spoken-field parsing) are pure/functional with injected timers and ports and are unit-tested with fakes; the React layer only renders the state and forwards gestures.

### 4.2 State machine of a voice turn

```
            ┌────────────────────────── barge-in (mic click | VAD) ───────────────────────────┐
            ▼                                                                                  │
 idle ──tap/VAD──▶ listening ──tap/silence/final──▶ transcribing ──text──▶ waiting ──first text──▶ streaming ──first clip ready──▶ speaking ──queue empty & model done──▶ ended ──▶ idle (or listening, hands-free)
   ▲                  │ empty/too short                │ STT fails (all candidates)    │ model error      │                          │
   └── not-heard ◀────┘                                └──▶ error (toast + idle)       └──▶ error         └── (text only, TTS off/fails) ──▶ ended
                                           interrupted = barge-in from waiting | streaming | speaking
```

States (`VoiceState`): `idle`, `listening`, `transcribing`, `waiting`, `streaming` (text arrives, no clip playable yet), `speaking`, `interrupted` (transient: executes the abort, then moves to `listening`/`idle`), `ended`, `error`, plus the existing `paused` (user pause: freeze playback and prefetch, as today) and `not-heard`.

**Events and owners**

| Event | Emitted by | Handled by |
|---|---|---|
| `tap` (big/mic button) | UI | `VoiceSession` (maps to start / send / barge-in by state) |
| `speechStart`, `speechEnd` (VAD) | recorder VAD (§4.7) | `VoiceSession` (hands-free: start/stop turn; while speaking: barge-in candidate) |
| `transcript(text)` / `transcriptEmpty` / `sttError` | STT adapter (AI or browser) | `VoiceSession` → `waiting` or `idle` |
| `sent` | `sendPrompt` wrapper | `VoiceSession` → starts the **phrase scheduler** |
| `textDelta({written, spoken})` | the turn's stream parser (§4.4) | `SentenceSegmenter` → `SpeechQueue` |
| `toolStart(toolId)` / `toolEnd` | `copilotLoop` `onCall` + tool progress | `NarrationPolicy` (§4.4) |
| `needsDecision(options[])` | the turn result (proposal / choice) | `NarrationPolicy` |
| `clipReady(i)`, `clipStart(i)`, `clipEnd(i)`, `clipFailed(i, err)` | `SpeechQueue` | `VoiceSession` (state, UI highlight, fallbacks) |
| `modelDone`, `modelError` | `sendPrompt` | `VoiceSession` (close the segmenter: flush the last sentence) |
| `abort(reason)` | `VoiceSession` only | signal tree |

**Owner of everything:** a `VoiceSession` (a plain TS class/store in `assistant/voice/`, not a component) created per voice mode activation. It owns: the root `AbortController`, the per-turn child controller, the `SpeechQueue`, the `PhraseScheduler`, the recorder/VAD, the audio unlock element. The panel holds a ref/hook to it.

### 4.3 Data contract of a turn with `spoken`

`copilot_turn` (`assistant/copilotLoop.ts:36-54`) becomes (property order matters: models stream in schema order, so `spoken` is declared **first**):

```ts
{
  spoken: string,   // voice mode only. ≤ 2 short sentences, ≤ 220 chars, in the author's language, plain text.
                    // Rounds with calls: what you are doing now ("Sto guardando il capitolo tre…").
                    // Final round: the gist of the reply, and if the author must choose: the options, briefly, and the question.
  reply: string,    // unchanged: full written answer, Markdown.
  calls: [...]      // unchanged
}
```

* `spoken` is **required in voice mode, absent from the schema in text mode** (the tool definition is built per turn: `copilotTurnTool({ voice })`), so a text turn pays nothing.
* Instruction block added in voice mode only (replaces the current `spokenInstruction` sentence, ~120 tokens, once per round; cached prefix if the provider caches):
  > «VOICE MODE. Also fill `spoken`: what the author will hear, in 1-2 short plain sentences, no markdown, no lists, no URLs, no code, no file paths, numbers as words when short. While you call tools, say what you are doing now. When you answer, say the essence, not the details: the written `reply` keeps all of them. If the author must choose, say the options in one breath («first…, second…, third…») and end by asking which one. Never read the reply aloud again.»
* **Message model** (`assistant/store.ts` `AssistantMessage`): optional additions, no migration needed (all optional): `spoken?: string` (what was said, kept for the transcript), `via?: "voice"`, `interrupted?: boolean`. Reading old messages ignores them.
* **Plain (non-tool) route** (a model without tool calls, `completeTextRouted`): no JSON to stream. Use a leading block in the text: `<spoken>…</spoken>` then the written answer; the stream parser (§4.4) extracts it incrementally and the displayed text never shows the block. If a model ignores the block: rule fallback below.
* **Rule fallback** (`spoken` missing/empty, or TTS-only read of an old message): speak the first one or two sentences of the cleaned `reply` (cap 220 chars), then the fixed i18n line «The details are on screen.» Cheap, deterministic, no extra call.
* **Rejected alternative: a second cheap call** to summarise after the reply. It adds a round trip *after* the answer (the opposite of fluidity), costs a second request per turn and cannot narrate *during* the work. Only worth it as a *post-hoc* «summarise this message aloud» button on old messages (task `chat-resume`, already routed).
* **Rejected alternative: rules only.** Cannot say what it is doing or phrase the options as a question.

**Prompt budget impact.** Output: +25-60 tokens per round (one or two sentences; a tool round's `reply` is already «one sentence on what you are doing», which `spoken` supersedes in voice mode: ask for `reply` to be empty/short when `calls` is non-empty to keep the net near +0). Input: +~120 tokens of instruction per round in voice mode only; text mode unchanged. For a 3-round turn: ≈ +250 output tokens, +360 input tokens: negligible against the context bundle, well inside the router's budgets (`routingExecutionBudget`). The TTS cost is *lower* than today because only `spoken` is synthesised, not the full reply.

### 4.4 Streaming: from the model to the ear

**Parser.** Generalise `turnReplySoFar(json)` into `turnFieldSoFar(json, "spoken" | "reply")` (same incremental JSON-string reader, same unescape). `onStructuredText` feeds both: `reply` → chat message (as today), `spoken` → `SentenceSegmenter.push(delta)`. For the plain route, an incremental `<spoken>` tag reader does the same.

**Sentence segmenter** (`assistant/voice/sentenceSegmenter.ts`, pure, no DOM):
* `push(chunk) → string[]` (complete sentences now ready), `flush() → string[]` (the remainder at the end of the turn). Keeps a tail buffer.
* Cleaning first (streaming-safe, on complete lines/spans): strip fenced code (replace with a fixed «code omitted» *in the turn's language*, from i18n, not hard-coded), inline code → text, links `[t](u)` → `t`, bare URLs → «link» (i18n), markdown emphasis/headers/bullets/blockquote, table rows → dropped (one «table omitted» per table, i18n), HTML tags, emoji kept/stripped by setting, `**` etc.
* Boundary = `. ! ? … ?! !!` **followed by whitespace/EOL/quote** and the next token not lower-case-continuing; **never** a boundary after: a digit-dot-digit (`3.5`, `1.200,50`), a known abbreviation (IT: `sig. sig.ra dott. dr. prof. ing. avv. es. cap. par. pag. ecc. vs. ca. n. art. fig. S. [single capital letter]`; EN: `Mr. Mrs. Ms. Dr. Prof. St. vs. etc. e.g. i.e. No. Fig. Ch. p. pp.`), an initial («J. K. Rowling»), inside a URL/domain/file name (`file.md`, `3.1.2`), inside `«…»` / `"…"` quoted speech until the quote closes unless the clip would exceed the max, an ellipsis `...` or `…` followed by lower-case. `;` and `:` are *not* boundaries (but are allowed split points inside the length rule). A trailing sentence still being typed (no whitespace after the dot yet) is **held** until the next chunk shows a space/EOL (a dot at the very end of the buffer might be `3.` of `3.5`).
* **Clip rules:** min 20 chars (merge a short sentence with the next, so «Sì.» + «Ho trovato…» is one clip), **first clip may be as short as 12 chars** (latency), max 280 chars (break at the last `, ; : — –` or space before the cap; never mid-word), at most one clip per 450 chars of text.
* Language of each clip: from the turn (`promptIsItalian` / the language instruction already computed), so the TTS hint is stable per turn, not guessed per clip.

**Speech queue controller** (`assistant/voice/speechQueue.ts`, pure with injected ports):
* Ports: `synthesize(text, signal) → Promise<ClipHandle>` (AI engine: fetch audio blob; returns an object URL) and `play(clip, signal) → Promise<void>` (resolves at end) — for the browser engine `synthesize` is a no-op and `play` is `speechSynthesis.speak(utterance)`; `now()`, `setTimeout` injectable.
* `enqueue(sentence)`, `close()` (no more input), `interrupt()` (§4.5), `pause()/resume()`.
* **Prefetch window** = 2 clips ahead for AI TTS (3 if the measured synthesis time > clip duration/2), 0 for the browser engine (the browser queues natively; but feed one utterance at a time to keep `onSegment` and abort exact).
* **Isolation:** `clipFailed` → retry once (the router's `mediaRetry`, already per-clip) → for *that clip only* fall back to the browser voice if allowed by the same-boundary policy, else skip it with a subtle «audio skipped» marker; **the queue never stops** on one failure; after 3 consecutive failures switch the rest of the turn to the browser engine and tell the author once (toast, deduped).
* **Soft stop of waiting phrases:** a waiting phrase in progress is allowed to finish (≤ 2.5 s) if the first real clip is ready, up to a 600 ms grace; then it is cancelled and the clip starts.
* Emits `clipStart(i)` (the panel highlights the sentence in the written text when it appears there; otherwise only a counter) and `drained` (queue empty *and* closed).

**Narration policy** (`assistant/voice/narration.ts`): when a round has `calls` and a `spoken` arrives, it is enqueued immediately (it is the narration). If a tool starts and the model gave **no** `spoken` (rule fallback), enqueue a templated line from the tool's i18n label (`copilotTools.*`: e.g. «Sto leggendo il capitolo tre.») — one per tool, deduped; if the tool runs > 6 s emit a *tool-kind* waiting phrase. Never narrate more than one line per 4 s.

**Decision case.** A turn is a *decision turn* when the result carries a proposal (`action.kind` of a page tool/proposal the author must confirm), or the model's `spoken` ends in a question. The final `spoken` lists the options (the instruction above); the written reply has the cards/buttons. The **next** voice request is interpreted as the choice: the Copilot already receives the conversation history including the previous assistant `reply` and options; add to the model's context (voice mode only) a one-line marker «The author's last turn was a decision: options were [A: …; B: …]; interpret the next request as a choice among them (by number, ordinal, or words); if unclear, ask again» when the previous assistant message has `awaiting: "choice"` (set from `needsDecision`). Applying a confirmed proposal still goes through the existing confirm UI/tool (`apply`), never silently: the model answers «I'll apply option 2, confirm?» and a spoken «yes» is classified by the existing `classifyConfirmationRouted` (already used for rewrite confirmation).

### 4.5 Abort semantics (barge-in, precisely)

> **AMENDED (the author's later decision; supersedes the table below where they differ).** The table below was the first design («a tap or a barge-in aborts the model call»). The author changed it: *an interruption before the text has fully arrived must not abort the request.* The rule now is:
>
> 1. **Tap on the microphone during `waiting|streaming|speaking`, or hands-free barge-in by voice, stops the AUDIO ONLY** (playback, pending TTS syntheses, waiting phrases, the sentences not yet spoken: `VoiceTurn.stopAudio()`, its own `audioController`; the turn's `signal`, the one of the model call, is untouched). The model call, its tool rounds and any proposal it produces **run to completion**, and the written answer arrives in full. The message may show a subtle «voice stopped» chip (`audioStopped: true`); no interruption marker is added to the next prompt (the answer completed in writing).
> 2. **The new utterance is recorded, transcribed at once and QUEUED** (`assistant/voice/voiceQueue.ts`, `useVoiceQueue`): it is shown in the chat as a dimmed queued message («will be sent when the previous answer is complete») with a small cancel control, announced in a polite live region. It is **sent automatically as soon as the request in progress has completed**, whatever its end (written answer, proposal card, refusal, error) and once the author has stopped talking (hands-free: if the request completes while the author is still talking, the message waits for the speech end). Rule: **order of the recordings is kept; at most 2 messages wait** (the one being transcribed counts; its place is taken when the recording ends, so a short clip never overtakes a long one); a third one is not taken (no STT is spent on it) and the author is asked to wait. Closing the voice or the panel drops what waits.
> 3. **«Stop the request»** is the one act that **aborts the model call** (`VoiceTurn.interrupt()` for a voice turn, the prompt's controller for a typed one): a small secondary button (visible only while a request runs; ≥ 44 px target, EN+IT name), in the voice view and beside «Thinking…» in the chat. The partial written text stays in the chat with `interrupted: true, interruptedBy: "author"`; if it is pressed **before any text arrived** an assistant message with empty text is created and marked interrupted (so the marker has a message to attach to; the empty bubble is not drawn, only the chip). The queued message, if any, is then sent next.
> 4. **The NEXT request after a deliberate stop carries a marker** in its system message, typed or spoken (`interruptedMarkerFor`): «The author deliberately interrupted your previous answer; it was cut at: «<end of the written text so far, ≤ 280 chars, or "before you said anything">». Answer their new request; do not simply repeat what is already above.»
> 5. The session's `setInput(...)` never aborts or changes a request in progress (it used to interrupt the turn on `idle`); a new turn only silences an earlier one.
>
> Costs of an aborted call are kept as before. Rows of the table below that say «Aborted» for the model call now apply to **«Stop the request» only**.


| Thing | On barge-in (tap or VAD while `waiting|streaming|speaking`) |
|---|---|
| Playback (`audio`, `speechSynthesis`, waiting phrase) | **Stopped immediately** (≤ 100 ms: `audio.pause()`, `speechSynthesis.cancel()`), URLs revoked |
| Pending TTS requests (queued/prefetch) | **Aborted** (signal) |
| Sentence queue not yet spoken | **Dropped** (kept only as written text) |
| In-flight model call and running tools | **Aborted** (the turn's `AbortController`, as author asked). A tool that already completed keeps its effect (reads are free; writes are proposals, never applied by the loop). |
| Streamed **written** text so far | **Kept** in the chat, marked `interrupted: true` (a quiet «interrupted» chip + `aria-label`), not retried, **not** treated as a failed message |
| Messages already persisted (user msg, earlier rounds) | **Kept** |
| Costs of calls already made | **Kept** in the ledger (aborted calls are recorded as the engine does today) |
| Phrase scheduler | Stopped |
| Recorder | **Starts immediately** (hands-free: it was already running; tap: `getUserMedia` stream is *kept open* between turns while voice mode is on, to avoid the prompt and the 300-800 ms start latency) |
| The new audio | Recorded → transcribed → sent as the next user message (with `interruptedPrevious: true` hint in the request context: «the author interrupted your previous answer after: "<spoken heard so far>"») |

Two interruptions: **tap** while `speaking|waiting|streaming` = stop + abort + *start listening* (one gesture, not two). **Tap while `listening`** = stop recording and send (today). Add an explicit Stop-only control (square, secondary) for the author who only wants silence.

### 4.6 Latency budget (target: first sound ≤ ~1.2 s after the transcript, first real sentence ≤ ~2.5-3.5 s typical)

| Step | Budget | How |
|---|---|---|
| End of speech → STT result (AI) | 600-900 ms | VAD end-of-speech 900 ms (down from 1.8 s); short clip; start the request at `speechEnd`, not at recorder `onstop` finalisation |
| Transcript → first waiting phrase | 700 ms after `sent` (not at all if the first real clip starts earlier) | scheduler, browser voice (instant) |
| Transcript → first `spoken` delta | model TTFT 0.5-1.5 s | `spoken` is the first field of the tool call; no «thinking» models for the voice route (advice in the Router hint) |
| First sentence → first audio | AI TTS 400-900 ms (small first clip ≤ 120 chars); browser ≈ 0 | first clip min length 12; synthesise as soon as `push` returns the sentence |
| Gap between clips | ≤ 150 ms | prefetch window 2, `audio` element reused (also iOS) |
| Barge-in → silence | ≤ 150 ms | local stop, no network |

### 4.7 Hands-free, echo and feedback
* **Modes** (settings + panel toggle, persisted): `push-to-talk` (tap to start, tap to send; default), `auto-send` (tap to start, silence sends), `hands-free` (always listening while voice mode is open; speech starts a turn, silence sends; mic stays open during playback for barge-in).
* **VAD** (`assistant/voice/vad.ts`, pure over an energy stream + injectable analyser): adaptive noise floor (median of the last 1.5 s while no speech), speech = energy > floor × 3 (min absolute RMS 0.015) for ≥ 250 ms; end = ≤ floor × 1.6 for 900 ms; minimum utterance 400 ms; maximum 60 s. During **playback** the speech threshold is multiplied ×2 and requires 400 ms of sustained speech (a cough or a clap does not interrupt); on first suspected onset **duck** the output to 25 % volume (`audio.volume`, utterance volume cannot be changed once started: for the browser engine use `pause()`), confirm after 400 ms → barge-in, else restore.
* **Echo:** `getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })` explicitly. Browsers' AEC works with `<audio>`/WebAudio playback in the same page; it is **unreliable with `speechSynthesis`** on several platforms (the OS synthesiser is outside the AEC reference). Rules: hands-free with the browser TTS engine requires headphones (show the advice, and default hands-free off); hands-free with AI TTS (audio element) is allowed on speakers with the stricter ×2 threshold; the browser **SpeechRecognition** cannot be used for hands-free barge-in (it cannot be paused while the synthesiser plays and it hears the speaker), so hands-free requires the AI STT route (MediaRecorder + VAD) and shows why when the STT route is the browser.
* **Headphones advice** (one dismissible line, EN/IT): «Hands-free works best with headphones.»
* **Mobile:** keep the screen awake while voice mode is open (`navigator.wakeLock`, best effort); stop everything when the tab is hidden (`visibilitychange`), as iOS would anyway.

### 4.8 iOS / Android / desktop
* **iOS Safari:** on the first tap create/resume the shared `AudioContext` and play a 0.1 s silent buffer through the single reusable `<audio>` element (`audio.src = silentWav; await audio.play()`), keep that element for all clips (swap `src`); recorder: pick the first supported MIME of `["audio/webm;codecs=opus","audio/mp4","audio/ogg;codecs=opus","audio/wav"]`, name the file from it; browser recognition works but is not offered for hands-free; speechSynthesis needs the first `speak()` inside a gesture: call a zero-volume `speak("")` on the first tap. Background/lock = playback stops: say so in the guide.
* **Android Chrome:** OK; prefer AI STT for accuracy (recognition language follows the UI language only today → add «recognition language» below).
* **Desktop:** Chrome/Edge best; Firefox has no recognition → AI STT route required (hide the browser option and say why in the settings row).

### 4.9 Privacy and disclosure
* Before the first voice use per device/account: a one-time dialog or inline note: «When you use an AI route for voice, your recording is sent to <provider of the route>, and the sentences to be spoken are sent to <provider of the TTS route>. With the Browser engine, recognition may be done by your browser vendor (Chrome sends the audio to Google).» Stored as a dismissed flag in settings (not per call). The existing cross-boundary fallback disclosure stays.
* No audio is stored by Narrarium; transcripts only as messages. The recorder stream is stopped when voice mode closes (`stopMediaStreamTracks`; with the new «keep the stream open between turns» it must also stop on `visibilitychange` and on close).
* Mic permission denied: a persistent inline help («Allow the microphone in the site settings», with the browser's wording) instead of the toast with `String(err)`.

### 4.10 Settings and Router changes
* **AI Router:** rows `tts` and `stt` already exist with the browser candidate; keep. Add: (1) a **«Voice»** hint on the `copilot` row (a thinking model delays the first word: «for voice choose a fast model»; optionally a separate task `voice` that *follows* `copilot` (`CAPABILITY_FOLLOWS`, as Brainstorming does) so the author can give the voice dialogue a fast model without touching the Copilot, recommended for the MVP follow-up); (2) STT/TTS rows show which models are audio-capable (the AI Integrations page already has the `modelSpeechToText`/`modelTextToSpeech` fields).
* **`settings.speech`** (replace the vestigial fields; no migration: the defaults cover absent values and old keys are ignored):
  ```ts
  interface SpeechSettings {
    ttsVoice: string;            // browser voice name OR provider voice id: split into two fields:
    browserVoice: string;        //   browser engine
    aiVoice: string;             //   AI engine, default "nova" (provider voices)
    ttsRate: number;             // applies to both engines (AI: `speed` param, 0.25-4)
    sttLanguage: "ui" | "book" | string; // recognition language, default "ui"
    voice: {
      autoSpeak: boolean;        // read the reply aloud in voice mode (default true)
      mode: "push" | "auto-send" | "hands-free"; // default "push"
      waitingPhrases: boolean;   // default true
      narrate: boolean;          // speak `spoken` (default true); false = read the written reply (old behaviour)
      emoji: "skip" | "say";
    };
    voiceDisclosureSeen: boolean;
  }
  ```
  Remove `sttProvider`/`ttsProvider` (unused; `pages/appState.ts:72` stops printing them). No back-compat code.
* **Settings UI** (`/app/settings/speech`, `SettingsPage.tsx` `SpeechCardBody`): voice pickers per engine (the AI voice list from the model when known, otherwise a text field), speed (slider with preview that uses the **current** route's engine), mode radio (push / auto-send / hands-free with the headphones note), auto-speak, waiting phrases (with a «Try one» button), the disclosure text, the permissions status. All ≥ 12 px, targets ≥ 44 px, `border-layer` on raised surfaces, `motion-reduce:` on animations.
* **Panel (voice view):** show the live written answer under the orb (same message component as the chat, so the written answer is always readable); a «Sentence being spoken» caption; mode chip; Stop-only button; interrupted chip; headphones note.

### 4.11 Offline / no-model fallback
* No STT route and no browser recognition: voice button hidden (Firefox) with the reason in settings. No TTS route: browser voice; no browser voice (`getVoices()` empty): text only, a quiet banner «No voice available on this device».
* Offline: AI calls fail fast (the router's error), the panel says so, speech falls back to browser voice for the part that can; the written answer remains.
* A model without tool calls uses the plain route + `<spoken>` block, or the rule fallback if ignored.

---------------------------------------------------------------------

## 5. Waiting phrases (paste-ready)

**Where:** new locale files `i18n/locales/voice.en.ts` / `voice.it.ts` (registered as the other `*.en/it.ts`), key `voice.phrases.{wait|still|tool|decide}: Array<{ id: string; tone: "warm"|"dry"|"cheeky"; text: string }>`. Arrays in i18n need the project's `returnObjects` pattern or a plain exported const per language; keep a plain exported const in the locale file and one lookup by language.

**Rules (the `PhrasePicker`, pure, seedable RNG):**
1. Pick *kind* by situation: `wait` (first phrase after `sent`), `still` (a later phrase, ≥ 8 s since the last), `tool` (a tool is running ≥ 1.5 s with no `spoken` narration), `decide` (a decision turn: **only** if the first real clip is delayed; the options themselves come from `spoken`).
2. **Shuffle-bag**: draw without replacement from the kind's bag; refill when empty; **the last drawn id is never first of the new bag**; never the same phrase twice in a row across kinds either (global `lastId`).
3. Tone rotation: avoid the same tone 3 times in a row.
4. Max 3 phrases per turn; min 6 s between phrases; none while a real clip plays or is ready; the first phrase waits 700 ms after `sent`.
5. Each ≤ 6 words ideally, ≤ 60 chars, ≤ 2.5 s spoken. No names, no insults, no sarcasm about the author or the work, nothing that can offend; humour is about the ghost/writing process.
6. Spoken in the **language of the request** (the turn's language: `promptIsItalian`), by the browser voice, at `ttsRate`.
7. **Completeness test** (`test/voicePhrases.test.mjs`, in the style of `routerI18nKeys.test.mjs`): EN and IT have the same kinds; each kind has ≥ 5 phrases and the totals ≥ 20 each language; ids identical across languages; no duplicates (case-insensitive); every text 8-60 chars; no `{{` placeholders; a blocklist of words (profanity, «idiot», «stupid», «scemo»…) never appears; the picker over 1,000 draws never repeats a phrase twice in a row and uses every phrase.

### English (26)

`wait` (8)
1. `w1` warm — "Hold on, the ghost is thinking."
2. `w2` warm — "One second, sharpening my quill."
3. `w3` cheeky — "Let me shuffle my notes."
4. `w4` cheeky — "Consulting the oracle. It's me."
5. `w5` cheeky — "The muse is on a coffee break. Back in a sec."
6. `w6` dry — "Thinking cap on."
7. `w7` warm — "Stand by, the words are walking over."
8. `w8` dry — "Waiting for the answer. Riveting stuff."

`still` (6)
9. `s1` warm — "Still on it. Good prose takes its time."
10. `s2` cheeky — "The answer is taking the scenic route."
11. `s3` warm — "I haven't forgotten you. Finishing a paragraph."
12. `s4` cheeky — "The words are getting dressed. Almost there."
13. `s5` dry — "Patience. The plot is thickening."
14. `s6` cheeky — "Pretend you're in an elevator. Nice music."

`tool` (7)
15. `t1` cheeky — "Rummaging through your chapters."
16. `t2` warm — "Flipping through your pages, gently."
17. `t3` cheeky — "Checking the canon. No spoilers, promise."
18. `t4` dry — "Digging in the archive. Dusty but useful."
19. `t5` cheeky — "Looking something up. Don't touch anything."
20. `t6` warm — "Opening the filing cabinet."
21. `t7` dry — "Reading the small print so you don't have to."

`decide` (5)
22. `d1` cheeky — "Plot twist: you get to choose."
23. `d2` warm — "Your call. I'll wait."
24. `d3` cheeky — "Crossroads ahead. Pick a path."
25. `d4` dry — "I'd rather not guess. Your word counts."
26. `d5` warm — "Over to you. The pen is in your hand."

### Italiano (26)

`wait` (8)
1. `w1` warm — "Un attimo, il fantasma sta pensando."
2. `w2` warm — "Un secondo, sto temperando la penna."
3. `w3` cheeky — "Fammi rimestare gli appunti."
4. `w4` cheeky — "Consulto l'oracolo. Sono io."
5. `w5` cheeky — "La musa è in pausa caffè. Torno subito."
6. `w6` dry — "Metto il cervello in moto."
7. `w7` warm — "Resta in linea, le parole stanno arrivando."
8. `w8` dry — "Aspetto la risposta. Emozionante, eh."

`still` (6)
9. `s1` warm — "Ci sono ancora. La buona prosa vuole il suo tempo."
10. `s2` cheeky — "La risposta fa il giro panoramico."
11. `s3` warm — "Non ti ho dimenticato, finisco un paragrafo."
12. `s4` cheeky — "Le parole si stanno vestendo. Quasi pronte."
13. `s5` dry — "Pazienza. La trama si infittisce."
14. `s6` cheeky — "Fai finta di essere in ascensore. Musichetta."

`tool` (7)
15. `t1` cheeky — "Rovisto tra i tuoi capitoli."
16. `t2` warm — "Sfoglio le tue pagine, con delicatezza."
17. `t3` cheeky — "Controllo il canone. Niente spoiler, giuro."
18. `t4` dry — "Scavo nell'archivio. Polveroso ma utile."
19. `t5` cheeky — "Cerco una cosa. Non toccare niente."
20. `t6` warm — "Apro lo schedario."
21. `t7` dry — "Leggo le note a piè di pagina al posto tuo."

`decide` (5)
22. `d1` cheeky — "Colpo di scena: tocca a te scegliere."
23. `d2` warm — "Decidi tu, io aspetto."
24. `d3` cheeky — "Bivio in vista. Scegli la strada."
25. `d4` dry — "Preferisco non tirare a indovinare. La parola è tua."
26. `d5` warm — "Passo la penna a te."

(The author asked for «goliardiche»: tones `cheeky` are the majority (13 of 26 per language); if the author wants more, bump `cheeky` weight in the picker, not new text. A `playfulness: "low" | "normal" | "high"` setting can later filter by tone; not in the MVP.)

---------------------------------------------------------------------

## 6. Prioritised plan

**Sequencing rule.** WP-H (refactor of `AssistantPanel.tsx` and `assistant/service.ts`) is in flight with local commits, no behaviour change; the voice code is expected to move to `components/assistant/panel/*` hooks. **WP-V1..V3 touch only new files** (and tests), so they can start *now* in parallel. **WP-V4 onward touches panel/service files and must start only after WP-H is merged to `main`** (rebase first). Target modules below assume WP-H names; the exact names must be confirmed from the merged tree (suggested: `components/assistant/panel/useVoiceInput.ts` (recorder/recognition/VAD hook), `useVoiceOutput.ts` (speech controller/read aloud), `useVoiceTurn.ts` (the status machine and `handleVoiceTranscript`), `VoiceModePanel.tsx` (the `liveVoicePanel` JSX)). If WP-H keeps them elsewhere, the *roles* stay.

Release hygiene for every site WP: version bump + EN/IT patch note (user-visible), no local full test runs, `Fast-Track` only for pure text fixes; every WP touching `src/narrarium-site/src/**` follows the full lane.

### WP-V1 — Pure core: segmenter, queue controller, phrase picker, spoken-field parsers (no UI)  — MVP, start now
* **Owns (new):** `assistant/voice/sentenceSegmenter.ts`, `assistant/voice/speechQueue.ts`, `assistant/voice/phrasePicker.ts`, `assistant/voice/spokenStream.ts` (`turnFieldSoFar`, `<spoken>` tag reader, fallback summary rules), `assistant/voice/vad.ts` (pure energy→event), `assistant/voice/narration.ts`; tests `test-browser/voice/*.test.ts` (or `test/*.test.mjs` for the pure ones).
* **Touches existing:** none (`turnReplySoFar` is re-exported by `turnFieldSoFar` in WP-V3, not here).
* **Depends on:** nothing. **Risk:** low. 
* **Acceptance:** table-driven segmenter tests (IT+EN: decimals, abbreviations, `…`, quotes, URLs, markdown, code fences, lists, tables, streaming split at every possible chunk boundary gives the same clips as the whole text); queue tests with fake timers/ports (prefetch depth, ordering, one failing clip does not stop, `interrupt()` aborts pending and drops the rest and resolves `drained`, `pause/resume`, waiting-phrase grace); picker property test (no repeat, bag coverage); VAD tests with synthetic energy; ≥ 90 % branch coverage of the new files; `tsc` clean; no DOM globals in the pure files.

### WP-V2 — Phrases and voice settings texts (EN+IT) + completeness test  — MVP, start now (parallel with V1)
* **Owns (new):** `i18n/locales/voice.en.ts`, `voice.it.ts` (phrases §5, panel strings: statuses `waiting`, `streaming`, `interrupted`, hints, headphones, disclosure, permissions help, settings labels), `test/voicePhrases.test.mjs`.
* **Touches existing (tiny, additive):** the locale index file that registers namespaces (`i18n/locales/en.ts` / `it.ts`/ index): add one import. Conflict risk with WP-H: none unless WP-H edits the same index; rebase trivial.
* **Depends on:** nothing. **Risk:** low. **Acceptance:** completeness test green (rules in §5); strings reviewed by the author (the phrases are *his* taste: send them for a read before merge).

### WP-V3 — Spoken contract in the Copilot turn (model side)  — MVP, after WP-H
* **Owns/edits:** `assistant/copilotLoop.ts` (`copilotTurnTool({ voice })`, `spoken` first property, `instructionFor` voice block, `onSpoken` callback next to `onText`, `turnFieldSoFar`), `assistant/service.ts` (`buildSystemMessage`: replace the `spokenInstruction` sentence; pass `voice` and `onSpoken` through `PromptInput`; plain-route `<spoken>` block and the parser; decision marker), `assistant/store.ts` (`AssistantMessage.spoken?/via?/interrupted?/awaiting?`), tests `test-browser/copilotLoop*.test.ts` (extend, never weaken).
* **Depends on:** WP-H (service.ts/panel), WP-V1 (`spokenStream.ts`). **Risk:** medium: model compliance (spoken missing, too long); quality measured with a small eval: 10 prompts × 3 models, assert `spoken` present, ≤ 220 chars, no markdown, and ≠ `reply`; the rule fallback covers misses.
* **Acceptance:** text turns byte-identical to before (same tool schema, same prompt) — a snapshot test; voice turns carry `spoken` first in the schema; streamed `spoken` deltas arrive before `reply` completes (fake stream test); a non-tool route yields `spoken` from the tag or the fallback; prompt-size delta ≤ 150 input tokens, measured.

### WP-V4 — Voice session + streaming speech (output): the dialogue  — MVP core, after WP-H, V1, V3
* **Owns (new):** `assistant/voice/voiceSession.ts` (state machine, signal tree, phrase scheduler glue), `assistant/voice/engines.ts` (adapters: AI TTS clip synthesiser over `speech.ts`, browser voice engine with native queue, **shared unlocked `<audio>` element**, silent unlock), `assistant/voice/useVoiceSession.ts`.
* **Edits:** `assistant/speech.ts` (extract `synthesizeChunk`/`speakWithBrowser` into reusable single-clip functions; add `speed`; MIME → extension; real STT duration for cost; delete `splitSpeechText`; segment-level language), the voice hooks of WP-H (`useVoiceTurn.ts`: `handleVoiceTranscript` calls the session instead of `readText` after the end; `startVoiceTurn`/`interruptLiveVoice` replaced by session events), `AssistantPanel.tsx` only where it wires the session.
* **Depends on:** WP-H merged, V1, V2 (texts), V3 (spoken stream). **Risk:** high (timing, iOS, abort races). Mitigate with the V1 fakes and a feature flag `settings.speech.voice.narrate` (off = old read-the-whole-reply path kept only until V4 is verified on GitHub; remove the flag when stable, no legacy kept).
* **Acceptance:** with fake timers: transcript → waiting phrase at 700 ms → first `spoken` sentence plays and cancels/overlaps phrases per the grace rule → next clips prefetched, no gap > 150 ms in the fake clock → a failing clip is skipped → turn ends in `ended`; real-device checklist (iOS Safari, Android Chrome, desktop Chrome, Firefox AI-STT) passed and recorded in the PR note; costs ledger shows only `spoken` TTS characters.

### WP-V5 — Input and barge-in: record, VAD, hands-free, interruption UX  — after V4
* **Owns/edits:** `components/assistant/panel/useVoiceInput.ts` (persistent mic stream, VAD, explicit audio constraints, MIME negotiation, recorder/recognition adapters behind one interface), `VoiceModePanel.tsx` (written answer visible, interrupted chip, Stop-only, mode chip, headphones note, `motion-reduce:`, 44 px targets, `border-layer`), `assistant/voice/voiceSession.ts` (barge-in transitions per §4.5), `pages/SettingsPage.tsx` speech card + `types/settings.ts` (`SpeechSettings` §4.10) + `i18n` strings from V2.
* **Depends on:** V4. **Risk:** high (echo/false barge-in; mitigations §4.7; default off for hands-free). 
* **Acceptance:** tap while `speaking|waiting|streaming` → stops audio, aborts TTS + model, keeps the partial marked `interrupted`, starts listening (test with fake VAD/recorder); hands-free off by default; threshold tests; a11y: `role=status` announces «interrupted»; axe-style check on the panel; reduced-motion respected; persisted mode.

### WP-V6 — Copilot unification: voice shortcuts become tools, decision-by-voice  — after V4 (parallel with V5 where files do not overlap)
* **Owns/edits:** `assistant/tools/builtinTools.ts` + `assistant/scopes/*` (tools `read-aloud`, `repeat-strofe`, `rewrite-strofe` registered in the catalogue and in the scope table), `components/assistant/panel/useVoiceTurn.ts` (remove the pre-model `tryHandleStrofaCommand`/`tryHandleLocalVoiceTool` shortcuts from `sendPrompt` once the model can call them; keep `liveVoiceRewrite.ts` untouched), `assistant/service.ts` (the decision marker, `awaiting: "choice"`), `docs-internal/copilot-scope-spec.md` (voice in Copilot **and** Brainstorm).
* **Depends on:** V3, V4. **Risk:** medium (behaviour change of the rewrite/read commands: keep the same tests, add model-driven ones). 
* **Acceptance:** «read chapter 3», «repeat the last two stanzas», «rewrite that» still work by voice via tools; decision test: assistant lists 3 options in `spoken`, the next transcript «the second» is resolved to option 2 (stubbed model) and a spoken «yes» confirms via `classifyConfirmationRouted`.

### WP-V7 — Engine audio port (STT/TTS through the engine's client)  — later, optional but recommended
* **Owns:** `packages/engine/src/ai/` (new `audio.ts`: `transcribe(blob, {model, signal})`, `synthesize(text, {model, voice, speed, signal})` with the same retry/deadline/cost record/«boundary» rules as chat; task kinds `stt`/`tts` in the client's capability list; `AiPort` extension), site `assistant/speech.ts` (replace `createAudioClient`/`openai` SDK; drop the dependency where nothing else uses it: `assets/assetImages.ts` also imports it for images, so it may stay), tests in `packages/engine`. Engine/server version bump + release per AGENTS.md (the server's updater only installs attested tags).
* **Depends on:** V4 stable. **Risk:** medium; a *package* change = full lane, tag flow for the server only if the server uses it (not needed). Not a prerequisite for the MVP: the current direct SDK path works and is isolated behind `speech.ts`.
* **Acceptance:** no `new OpenAI(` / `new AzureOpenAI(` in voice code; engine tests for retry, abort, deadlines, a Whisper-style multipart request; costs ledger unchanged.

### WP-V8 — Docs, guide, privacy disclosure, e2e  — with V5, finish after V6
* **Owns (new):** `content/guides/voice.en.md` / `voice.it.md` (+ registration in the guides index and the help), `e2e/voice.spec.ts` (Chromium with `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream --use-file-for-fake-audio-capture=<wav>`; `speechSynthesis` and the AI endpoints stubbed via the existing LlmProxy fakes `test-browser/helpers/llmProxyFakes.ts`: assert phrase spoken, first clip before model end, barge-in aborts the request, written answer kept), patch notes.
* **Depends on:** V4, V5. **Risk:** low-medium (e2e flake: no real audio; assert on stubbed `Audio`/`speechSynthesis` call logs, not on sound).

### Order and parallelism
```
WP-H (in flight) ─────────────────────────────┐
V1 ─┬─ (now, new files only)                  ├─▶ V3 ─▶ V4 ─┬─▶ V5 ─┐
V2 ─┘                                         ┘             ├─▶ V6 ─┼─▶ V8
                                                            └─▶ V7 (later)
```
**MVP = V1 + V2 + V3 + V4** (waiting phrases, streaming spoken narration, queue, tap interrupt via session, spoken ≠ written, rule fallback). **Then V5** (hands-free/barge-in/VAD, settings UX, iOS unlock polish: the iOS unlock itself belongs in V4 because without it iOS plays nothing). **Later:** V6 (full unification), V7 (engine port), V8 (guide + e2e: write the guide with V4/V5 so it ships with the feature).

### Stub-based test strategy (for the whole thing)
* **Pure units (V1):** `vi.useFakeTimers()`, a `FakeClock`, `FakeClipPort { synthesize(text) → resolves after `latency` ms, `play(clip)` → resolves after `duration` ms, both honour `AbortSignal` }`. Scenarios as data: `[{ at: 0, push: "Prima frase. Seco" }, { at: 300, push: "nda frase." }, { at: 400, close: true }]` → expected event log (`clipStart`, `clipEnd`, `drained`) at exact fake times. Streaming-invariance property test: any chunking of a text yields the same clips.
* **Browser fakes (V4/V5):** `FakeSpeechSynthesis` (queue, `speak`, `cancel` firing `onend`/`onerror` per spec, `getVoices`), `FakeAudio` (exists in `speech.test.ts`: promote to `test-browser/helpers/fakeAudio.ts`), `FakeMediaRecorder` (state, `ondataavailable`, `onstop`, `mimeType`), `FakeMediaStream`, `FakeAnalyser` feeding scripted RMS to the VAD, `FakeSpeechRecognition`. Fake STT/TTS endpoints through the existing `helpers/llmProxyFakes.ts` or mocked `speech.ts` adapters.
* **State-machine tests (V4/V5):** drive `VoiceSession` with events and assert state sequences + that every abort path calls `signal.abort` on the right children (assert on `AbortSignal.aborted` of the TTS request, the model call, the recorder).
* **e2e (V8):** Playwright Chromium flags for the fake mic (a WAV with speech then silence), stub the speech APIs with `addInitScript`, route the model call to a slow SSE; assertions on the stubs' logs and on the DOM (written text kept, `interrupted` chip), never on real audio. Not feasible: real recognition, real TTS audio, iOS/Safari (cover by the manual device checklist).
* Never weaken `speech.test.ts` / `liveVoiceRewrite.test.ts`; extend.

---------------------------------------------------------------------

## 7. Open questions for the author (only decisions)

1. **Interrupting the model call.** You said a barge-in interrupts the call and keeps the written text. Confirm for *tool rounds that already cost money* (an audit, a deep search started by the Copilot): the loop is aborted and what was not finished is lost (reads are free; writes are only proposals, never applied by the loop). *Recommendation:* yes, abort always; the partial text is kept, marked «interrupted», and the next turn is told it was interrupted.
2. **Hands-free default and echo.** Browser speech synthesis can be heard by the microphone and trigger false interruptions; it is reliable only with headphones. *Recommendation:* ship **push-to-talk** (tap to talk, tap to send, tap to interrupt) as the default; hands-free is opt-in, requires the AI speech-to-text route and recommends headphones; with the browser voice it is allowed only with a warning.
3. **The voice model.** A «thinking» model delays the first word by seconds, which kills the dialogue. Do you want a separate AI Router task **«Voice»** (follows the Copilot's route until you give it its own, e.g. a fast small model)? *Recommendation:* yes, add it in WP-V5 (one extra row; default = follows Copilot).
4. **Voice in Brainstorm too?** The scope spec currently keeps voice out of Brainstorm. For a spoken dialogue Brainstorm is the most natural place. *Recommendation:* yes, voice in both (it is only input/output; Brainstorm's isolation rules are untouched).
5. **Playfulness and the phrases.** The 26+26 phrases in §5 are my proposal (half «cheeky», the rest warm or dry, nothing offensive). Please read them: tell me the ones to cut and the register you want (more goliardic? less?). *Recommendation:* ship as is with a «Waiting phrases: on/off» setting; a «playfulness» slider later if you want it.
6. **Spoken confirmation of changes.** For a decision you will answer by voice («the second»). Should a *write* (a proposal that changes the book) also be applicable by voice («yes, apply»), or only by tapping the card? *Recommendation:* by voice too, but always after the Copilot repeats what it will change and you say «yes» (the same confirmation path as the strofe rewrite today); never on the first utterance.

---------------------------------------------------------------------

## 8. Riepilogo per l'autore (italiano)

**Come funziona oggi la voce.** Premi il pulsante grande, parli, premi ancora: la registrazione viene trascritta dal router AI (modello STT) o dal browser, e la richiesta parte come una richiesta normale al Copilot, con streaming del testo scritto. Ma la voce risponde solo **dopo che la risposta è finita**: la legge tutta, frase per frase, con la voce del router (modello TTS) o del browser. Mentre aspetti senti solo un "tic" ogni secondo e mezzo. Il parlato è **identico** allo scritto (solo un suggerimento al modello di essere più colloquiale).

**Cosa manca o non va, rispetto a quello che vuoi.**
1. Nessuna frase d'attesa (niente di goliardico, solo un beep).
2. Nessun parlato in streaming: non parte alla prima frase completa, non mette in coda le successive.
3. Nessuna differenza scritto/parlato e nessuna narrazione di ciò che sta facendo mentre usa gli strumenti.
4. Nessuna modalità a mani libere e nessuna interruzione "alla ChatGPT": oggi un clic durante la risposta annulla tutto e ti lascia fermo, devi cliccare di nuovo per parlare; la risposta parziale resta nella chat ma non è segnata come interrotta.
5. Difetti concreti: su iPhone/Safari l'audio può non partire (serve "sbloccarlo" al primo tocco) e la registrazione viene inviata con nome `.webm` anche se è mp4; il divisore di frasi spezza su "3.5", "Dr.", "es.", link; se una frase fallisce la lettura si ferma; il costo STT è sovrastimato; le chiamate audio non passano dal client del motore (regola di AGENTS.md); nessuna guida, nessun test del pannello voce, nessun e2e; impostazioni voce quasi assenti e non salvate.

**Il design in parole semplici.** La voce resta una *modalità* dello stesso Copilot (stesse pagine/scope, stessi strumenti). Il turno del modello ha un campo in più, `spoken` (1–2 frasi: cosa sto facendo, cosa ho trovato, quali opzioni scegliere), messo **per primo** così arriva in streaming; `reply` resta la risposta scritta completa. Un segmentatore di frasi robusto (IT/EN, abbreviazioni, decimali, markdown, link) consegna la prima frase completa a una coda audio che sintetizza in anticipo 2 clip, riproduce senza buchi e salta un clip rotto senza fermarsi. Intanto un picker di frasi d'attesa (26 EN + 26 IT, categorie: attesa, ancora in corso, strumento in esecuzione, serve una tua decisione; mai la stessa due volte di fila, massimo 3 a richiesta) le dice con la voce del browser. Interruzione: un tocco (o, a mani libere, la tua voce) ferma subito l'audio, annulla le richieste TTS e la chiamata al modello, **tiene** il testo scritto marcandolo "interrotto" e comincia già ad ascoltare. Per le decisioni, `spoken` elenca le opzioni ("prima…, seconda…") e chiede quale; la tua risposta vocale successiva è interpretata come scelta, e una modifica al libro si applica solo dopo un "sì" esplicito. Mani libere: opzionale, richiede STT del router e cuffie (l'eco dell'altoparlante può far scattare falsi stop).

**Il piano (8 pacchetti, dopo il refactor WP-H di AssistantPanel/service).**
- V1 (subito, solo file nuovi): segmentatore, coda audio, picker, parser di `spoken`, VAD, con test a timer finti.
- V2 (subito): frasi e testi EN/IT + test di completezza.
- V3 (dopo WP-H): campo `spoken` in `copilot_turn` e nel percorso senza strumenti, con fallback a regole.
- V4 (dopo V1–V3): sessione vocale, parlato in streaming, sblocco iOS, voce a coda: **qui nasce il dialogo**.
- V5: ascolto, VAD, mani libere, barge-in, impostazioni, pannello voce che mostra anche lo scritto.
- V6: comandi vocali (leggi, ripeti, riscrivi) diventano strumenti del Copilot; scelta a voce.
- V7 (dopo, facoltativo): porta audio nel motore (STT/TTS dal client del motore).
- V8: guida, informativa privacy, e2e Playwright con microfono finto.
MVP = V1+V2+V3+V4.

**Domande per te (con la mia raccomandazione).** (1) Interrompere sempre anche le chiamate/strumenti in corso: sì. (2) Mani libere di default o push-to-talk: push-to-talk, mani libere opzionale con cuffie. (3) Un task "Voce" separato nel router, per dargli un modello veloce: sì. (4) Voce anche nel Brainstorm: sì. (5) Leggi le 26+26 frasi e dimmi cosa tagliare o quanto più goliardiche le vuoi. (6) Applicare una modifica anche a voce ("sì, applica"): sì, ma solo dopo che ripete cosa cambierà.
