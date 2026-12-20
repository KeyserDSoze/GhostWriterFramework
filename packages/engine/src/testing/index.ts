import type { AiPort, AiRequest, AiResponse } from "../ai/types.js";
import { AutopilotSession, TESTING_PLANNING_CONTROL, type AutopilotSessionConfig } from "../autopilot/session.js";
import type { AutopilotSnapshot, StartOptions } from "../autopilot/types.js";
import { BookConflictError, type BookCommitResult, type BookFileChange, type BookFileContent, type BookFileEntry, type BookStore } from "../book/store.js";
export * from "../autopilot/pilot-fixtures.js";
import { sha256Hex } from "../util/hash.js";

export interface TestingAutopilotSessionConfig extends AutopilotSessionConfig {
  /** Keep Planning gates manual in a test that asserts the real planning contract. */
  manualPlanning?: boolean;
}

/**
 * Test-only session for runs whose subject is not author approval. It records deterministic author decisions with the same CAS
 * transitions so the test can exercise later work without weakening production behavior. A start with `manualPlanning: true` keeps the
 * Planning gates for the author from that start on (`false` gives them back to the session), as the session's own `manualPlanning` does.
 */
export class TestingAutopilotSession extends AutopilotSession {
  private autoPlanning: boolean;
  private keepGates = false;
  private neutralizeQuality = true;
  private planningControl: { enabled: boolean; neutralizeQuality: boolean };
  private readonly snapshotHost: AutopilotSessionConfig["host"];
  private readonly snapshotHostLabel: string;
  private readonly snapshotHostId: string | undefined;

  constructor(config: TestingAutopilotSessionConfig) {
    const { manualPlanning, ...session } = config;
    const planningControl = { enabled: manualPlanning !== true, neutralizeQuality: true };
    super({ ...session, [TESTING_PLANNING_CONTROL]: planningControl });
    this.autoPlanning = manualPlanning !== true;
    this.planningControl = planningControl;
    this.snapshotHost = session.host;
    this.snapshotHostLabel = session.hostLabel;
    this.snapshotHostId = session.hostId;
  }

  override async start(options: StartOptions & { force?: boolean; afterRestart?: boolean; manualPlanning?: boolean } = {}): Promise<void> {
    const { manualPlanning, ...start } = options;
    if (typeof manualPlanning === "boolean") this.keepGates = manualPlanning;
    if (start.options && "review" in start.options) {
      const review = start.options.review;
      this.neutralizeQuality = !(review && typeof review === "object" && "quality" in review);
    }
    this.planningControl.enabled = this.autoPlanning && !this.keepGates && start.afterRestart !== true;
    this.planningControl.neutralizeQuality = this.neutralizeQuality;
    await super.start(start);
  }

  /** A held test step is live even while the file still has the gate the same run has already resolved in memory. */
  override async snapshot(): Promise<AutopilotSnapshot> {
    const snapshot = await super.snapshot();
    const activity = snapshot.live?.activity;
    if (!snapshot.running || !activity || !snapshot.state || !snapshot.summary) return snapshot;
    const runner = snapshot.summary.runner ?? {
      host: this.snapshotHost,
      label: this.snapshotHostLabel,
      ...(this.snapshotHostId ? { hostId: this.snapshotHostId } : {}),
      runId: activity.runId,
      startedAt: activity.startedAt,
      heartbeatAt: new Date().toISOString(),
    };
    const state = { ...snapshot.state, status: "running" as const, runner };
    const summary = { ...snapshot.summary, status: "running" as const, runner };
    return { ...snapshot, state, summary };
  }
}

/** In-memory `BookStore` with the same compare-and-swap rules as the real hosts. */
export class MemoryBookStore implements BookStore {
  readonly files = new Map<string, string>();
  readonly commits: Array<{ message: string; paths: string[] }> = [];
  /** Optional hook to simulate concurrent edits right before a commit is validated. */
  beforeCommit?: (changes: BookFileChange[]) => void | Promise<void>;
  /** The hash of a file is computed once per content, like a real host that keeps it with the file. */
  private readonly hashes = new Map<string, { content: string; hash: string }>();

  constructor(initial: Record<string, string> = {}) {
    for (const [path, content] of Object.entries(initial)) this.files.set(path, content);
  }

  private async hashOf(path: string, content: string): Promise<string> {
    const known = this.hashes.get(path);
    if (known?.content === content) return known.hash;
    const hash = await sha256Hex(content);
    this.hashes.set(path, { content, hash });
    return hash;
  }

  async list(): Promise<BookFileEntry[]> {
    const entries = await Promise.all([...this.files.entries()].map(async ([path, content]) => ({ path, hash: await this.hashOf(path, content) })));
    return entries.sort((left, right) => left.path.localeCompare(right.path));
  }

  async read(path: string): Promise<BookFileContent | null> {
    const content = this.files.get(path);
    return content === undefined ? null : { path, content, hash: await this.hashOf(path, content) };
  }

  async readMany(paths: string[]): Promise<BookFileContent[]> {
    const files: BookFileContent[] = [];
    for (const path of new Set(paths)) {
      const file = await this.read(path);
      if (file) files.push(file);
    }
    return files;
  }

  async commit(changes: BookFileChange[], message: string): Promise<BookCommitResult> {
    await this.beforeCommit?.(changes);
    for (const change of changes) {
      if (change.expectedHash === undefined) continue;
      const current = this.files.get(change.path);
      const hash = current === undefined ? null : await this.hashOf(change.path, current);
      if (hash !== change.expectedHash) throw new BookConflictError(`File changed since it was read: ${change.path}`, change.path);
    }
    for (const change of changes) {
      if (change.content === null) {
        this.files.delete(change.path);
        this.hashes.delete(change.path);
      } else this.files.set(change.path, change.content);
    }
    this.commits.push({ message, paths: changes.map((change) => change.path) });
    return { revision: String(this.commits.length) };
  }

  /** Direct write that bypasses CAS, to simulate an author editing the book. */
  write(path: string, content: string | null): void {
    if (content === null) {
      this.files.delete(path);
      this.hashes.delete(path);
    } else this.files.set(path, content);
  }

  toObject(): Record<string, string> {
    return Object.fromEntries([...this.files.entries()].sort(([left], [right]) => left.localeCompare(right)));
  }
}

/** Minimal Narrarium book, like the one the web app scaffolds. */
/** The outline entries of `count` chapters, as the author writes them: a title and what happens, no ghostwriter, origin `author`. */
export function outlineEntryFiles(count: number): Record<string, string> {
  return Object.fromEntries(Array.from({ length: count }, (_, index) => {
    const number = index + 1;
    return [`outline/chapters/${String(number).padStart(3, "0")}.md`, `---\ntype: outline-chapter\nid: outline-chapter:${String(number).padStart(3, "0")}\nnumber: ${number}\ntitle: Chapter Title ${number}\norigin: author\n---\n\nEvent ${number} happens and the story turns.\n`];
  }));
}

/**
 * Runs `work` with deterministic random ids: `crypto.randomUUID` (what every random id of the engine is made from, the stable uids of the chapters,
 * scenes and entries it creates included) answers a sequence (`00000001-0000-4000-8000-000000000000`, then 2, 3…), and the random one again once
 * `work` is over. For the tests that compare whole runs byte for byte: the same run makes the same uids, so the same files and the same hashes of
 * them. The sequence is the whole process's while `work` runs: never around work that runs at the same time as other work.
 */
export async function withDeterministicUids<T>(work: () => Promise<T>): Promise<T> {
  const crypto = globalThis.crypto as Crypto & { randomUUID: Crypto["randomUUID"] };
  const own = Object.prototype.hasOwnProperty.call(crypto, "randomUUID") ? crypto.randomUUID : undefined;
  let next = 0;
  crypto.randomUUID = () => `${(next += 1).toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;
  try {
    return await work();
  } finally {
    if (own) crypto.randomUUID = own;
    else delete (crypto as { randomUUID?: unknown }).randomUUID;
  }
}

export function seedBookFiles(input: { title?: string; language?: string; chapters?: number } = {}): Record<string, string> {
  const title = input.title ?? "The Glass Harbor";
  const language = input.language ?? "en";
  return {
    ...(input.chapters ? outlineEntryFiles(input.chapters) : {}),
    "book.md": `---\ntype: book\nid: book\ntitle: ${title}\nlanguage: ${language}\ncanon: draft\nghostwriter: default\n---\n\n# Book\n\nDescribe the book here.\n`,
    "context.md": "---\ntype: context\nid: context:book\ntitle: Book Context\n---\n\n# Historical And Temporal Frame\n\n- Record the time period.\n",
    "story-design.md": "---\ntype: note\nid: note:story-design\ntitle: Story Design\nscope: story-design\nbucket: story-design\n---\n\n# Story Design\n\n## Premise\n\n## Main Conflict\n\n## Character Arcs\n\n## Structure\n",
    "plot.md": "---\ntype: plot\nid: plot:main\ntitle: Story Plot\n---\n\n# Plot Overview\n\nNo chapters yet.\n",
    "resumes/total.md": "---\ntype: resume\nid: resume:total\ntitle: Total Resume\n---\n\n# Book So Far\n\nKeep an up-to-date summary of the entire book here.\n",
    "ghostwriters/default.md": "---\ntype: ghostwriter\nid: ghostwriter:default\nname: Default Ghostwriter\nlanguage: English\ntone: Natural\ntemperature: 0.8\n---\n\nWrite clean, professional narrative prose.\n",
  };
}

export interface FakeAiOptions {
  /** Chapters returned by the plan schema (default: as many as requested, else 2). */
  chapters?: number;
  /** Scenes returned by the scene-plan schema (default 2). */
  scenes?: number;
  /** Words of every prose reply (default 220). */
  words?: number;
  /** Director verdict per review round (default: revise in round 1, approve later). */
  reviewVerdict?: (round: number) => "approve" | "revise";
  /** Delay of every reply, to test interruptions (ms). */
  delayMs?: number;
  /** Fail the n-th call (1-based) with this error. */
  failOn?: { call: number; error: Error };
  /** The director's corrections of the whole book (a review of the book in a book-level round), by the number of the request (default: one correction of chapter 1, citing the first point). */
  bookCorrections?: (call: number, user: string) => Record<string, unknown>;
  /**
   * The reply of a voice of the editorial team, by its name and family (`editorial_ideas` for a Provocateur, `editorial_guardian` or `editorial_weave` for a
   * Guardian); default: the replies below.
   */
  teamVoice?: (name: string, family: "provocateur" | "guardian", user: string, tool: string) => unknown;
  /** The Director's triage of the voices' contributions, by their ids (default: the first adopted, the second adapted, the others rejected). */
  wildcardTriage?: (ids: string[], user: string) => unknown;
  /** The reply to a request, before the defaults (return `undefined` to leave it to them): a test says what a step gets. */
  answer?: (request: AiRequest) => unknown;
  /** The version an editorial run's materializer returns (default: a version of the kind the schema asks, deterministic). */
  editorialVersion?: (request: AiRequest) => Record<string, unknown>;
  /** The Director's decision of an editorial round (default: revise in round 1, approve from round 2). */
  editorialDecision?: (request: AiRequest) => Record<string, unknown>;
  /** The Director's choice between two versions (default: the second, B). */
  versionChoice?: (request: AiRequest) => Record<string, unknown>;
  /** The reply of an auditor (`submit_audit_findings`) of the quality engine; none by default. */
  auditFindings?: (request: AiRequest) => Record<string, unknown>;
}

function prose(words: number, seed: string): string {
  const vocabulary = ["the", "harbor", "light", "glass", "she", "walked", "slowly", "toward", "silent", "boats", "while", "wind", "carried", "salt", "and", "memory", "across", "stone", "steps", "of", "old", "town"];
  const output: string[] = [];
  for (let index = 0; index < words; index += 1) output.push(vocabulary[(index * 7 + seed.length) % vocabulary.length]);
  const sentences: string[] = [];
  for (let index = 0; index < output.length; index += 12) {
    const sentence = output.slice(index, index + 12).join(" ");
    sentences.push(sentence.charAt(0).toUpperCase() + sentence.slice(1) + ".");
  }
  return sentences.join(" ");
}

function requestedRange(user: string): [number, number] | null {
  const match = /numbered (\d+) to (\d+)/.exec(user) ?? /chapters (\d+)-(\d+)/.exec(user);
  return match ? [Number(match[1]), Number(match[2])] : null;
}

function firstQuote(user: string): string {
  const scene = /=== SCENE 1:[^\n]*\n([^\n]{30,})/.exec(user)?.[1] ?? "";
  return scene.slice(0, 40);
}

/** A valid Script of a scene (format 4), for the Scripting's requests and runs. */
function fakeScript(title: string, round: number): string {
  return `{section title="${title.replace(/"/g, "'")}" id=b-scene\n  [event id=b-arrive] Round ${round}: Mira reaches the harbour.\n  [reaction id=b-stop] She stops at the empty moorings.\n  {dialogue speakers="character:mira character:orrin" aim="make him talk"\n    [line speaker=character:orrin] The tide keeps its own accounts.\n  }\n}\n`;
}

/** A version of the kind an editorial run asks (`editorial_version`), read from the schema of the request. */
function fakeEditorialVersion(request: AiRequest): Record<string, unknown> {
  const properties = ((request.json?.parameters?.properties as Record<string, { properties?: Record<string, unknown> }> | undefined)?.version?.properties ?? {}) as Record<string, unknown>;
  const round = Number(/Round (\d+) of/.exec(request.user)?.[1] ?? "1");
  const rationale = `The version of round ${round}: it integrates the decisions and keeps what works.`;
  if ("chapters" in properties) return { unchanged: false, rationale, version: { chapters: [1, 2, 3].map((number) => ({ number, title: `Chapter ${number}`, text: `Round ${round}: in chapter ${number} Mira learns what the tide hides.` })) } };
  if ("logline" in properties) return { unchanged: false, rationale, version: { description: "A harbour town of glassmakers waits for a father who drowned; his daughter reads the tide and finds the lie the town lives on.", logline: "A daughter reads the tide.", premise: "The tide tells the truth.", genre: "Literary mystery", audience: "Adult readers", themes: ["inheritance", "truth"], messages_primary: ["Truth has a cost."], messages_secondary: [], experience: "Unease, then relief.", tone: "Melancholic", conflicts: ["Mira against the council."], characters: ["Mira Vale, the daughter"], development: "From silence to confession.", ending: "The wall breaks and the town listens.", constraints: [], assumptions: ["A literary mystery, since the author said nothing of the genre."], questions: ["Is the father alive?"] } };
  if ("design" in properties) return { unchanged: false, rationale, version: { title: "The harbour", text: "Mira returns to the harbour and finds the ledger.", design: { goal: "Mira finds the ledger.", pov: ["Mira Vale"], events: ["Mira returns.", "She finds the ledger."], ending: "She hides it.", dialogue_intents: [{ speakers: ["Mira", "Orrin"], aim: "Orrin wants to know what she found.", hides: "Mira hides the ledger." }], contract: { objective: "The ledger enters the story.", must: ["Mira finds the ledger"], must_not: ["Reveal what the ledger says"], may: ["A storm"], results: ["Mira has the ledger"], freedom: "The setting of the scene." } } } };
  if ("scenes" in properties && !("fixes" in properties)) {
    const items = (properties.scenes as { items?: { properties?: Record<string, unknown> } }).items?.properties ?? {};
    if ("beats" in items) return { unchanged: false, rationale, version: { scenes: [{ id: "s1", title: "The return", goal: "Mira comes back.", beats: ["Arrival", "The ledger"] }, { id: "s2", title: "The council", goal: "Orrin tests her.", beats: ["A question", "A lie"] }] } };
    const keys = [...request.user.matchAll(/=== SCENE (\d+) \[([^\]]+)\]: ([^\n]*)/g)].map((match) => ({ number: Number(match[1]), key: match[2], title: match[3] }));
    // A version of Scripts (the Scripting presets): each scene of the version it starts from, written again as a valid Script.
    if ("script" in items) {
      const scenes = keys.length ? [...new Map(keys.map((scene) => [scene.key, scene])).values()] : [{ number: 1, key: "new-1", title: "The return" }];
      return { unchanged: false, rationale, version: { scenes: scenes.map((scene) => ({ key: scene.key, number: scene.number, title: scene.title, mode: "rewrite", script: fakeScript(scene.title, round) })) } };
    }
    const scenes = keys.length ? keys : [{ number: 1, key: "new-1", title: "The return" }];
    return { unchanged: false, rationale, version: { scenes: scenes.map((scene) => ({ key: scene.key, number: scene.number, title: scene.title, mode: "rewrite", text: prose(180, `${scene.key}-${round}`) })) } };
  }
  if ("fixes" in properties) return { unchanged: false, rationale, version: { fixes: [] } };
  if ("corrections" in properties) return { unchanged: false, rationale, version: { summary: "The middle sags.", corrections: [{ target: "chapter 2", what: "Cut the second council scene.", why: "It repeats the first.", priority: "medium", refs: [] }] } };
  return { unchanged: false, rationale, version: { title: "A proposal", summary: "Move the reveal to chapter 3.", proposals: [{ target: "chapter 3", change: "The reveal moves here.", why: "Tension." }] } };
}

/** A part of a version as a merge or a regeneration asks it (`version` of `merge_version` / `regenerated_version`), from the schema of the request. */
function fakeVersionPart(request: AiRequest): Record<string, unknown> {
  const properties = ((request.json?.parameters?.properties as Record<string, { properties?: Record<string, unknown> }> | undefined)?.version?.properties ?? {}) as Record<string, unknown>;
  if ("script" in properties) return { script: "{section title=\"The merged scene\"\n  [event] Mira reaches the harbour.\n  [reaction] She stops at the empty moorings.\n}\n" };
  if ("prose" in properties) return { prose: prose(160, request.label), summary: "Mira reaches the harbour and finds it changed." };
  if ("proposals" in properties) return { title: "Both ideas", summary: "The keeper lies, and the tide tells it.", proposals: [{ target: "chapter 3", change: "The tide reveals the keeper's lie.", why: "Both ideas at once." }] };
  if ("design" in properties) return { title: "The Harbour at Night", text: "Mira reaches the harbour at night and finds the boats gone.", design: { goal: "Reach the harbour unseen.", events: ["Mira arrives at night.", "The boats are gone."], ending: "She hides." } };
  return { title: "The Glass Harbor", text: "A harbour town built on glass hides a lie that the tide will tell." };
}

/** Deterministic AI answering every autopilot and director schema, for tests and demos. */
export function createFakeAutopilotAi(options: FakeAiOptions = {}): AiPort & { calls: AiRequest[] } {
  const calls: AiRequest[] = [];
  const respond = (request: AiRequest): unknown => {
    const custom = options.answer?.(request);
    return custom !== undefined ? custom : answerOf(request);
  };
  const answerOf = (request: AiRequest): unknown => {
    const user = request.user;
    switch (request.json?.name) {
      case "book_concept":
        return {
          logline: "A glassmaker's daughter must expose the harbor's oldest lie before the tide takes the town.",
          premise: "In a harbor town built on glass, Mira discovers the lighthouse keeps a secret.",
          themes: ["truth", "inheritance"],
          tone: "Melancholic, tense",
          conflict: "Mira against the council that profits from the lie.",
          storyDesign: "# Story Design\n\n## Premise\n\nMira, a glassmaker's daughter, uncovers the harbor's oldest lie.\n\n## Main Conflict\n\nThe council hides the failing sea wall.\n\n## Character Arcs\n\nMira learns to speak.\n\n## Structure\n\nThree movements.",
          context: "# World\n\nA cold northern harbor in an age of sail, where glass is the only trade that matters and the council controls the light.",
          characters: [
            { name: "Mira Vale", roleTier: "main", storyRole: "protagonist", description: "A stubborn young glassmaker.", desire: "The truth", fear: "Silence", arc: "From silence to voice", voice: "Short, exact sentences" },
            { name: "Orrin Hale", roleTier: "main", storyRole: "antagonist", description: "The harbor master.", desire: "Control", fear: "Exposure", arc: "Falls", voice: "Smooth and patient" },
          ],
          locations: [{ name: "Glass Harbor", description: "A town of glass workshops.", atmosphere: "Cold light" }],
          factions: [],
          secrets: [{ title: "The Wall Is Failing", truth: "The sea wall cracked years ago.", holders: ["Orrin Hale"], stakes: "The town floods", revealChapter: 2 }],
        };
      case "chapter_plan": {
        const range = requestedRange(user);
        const count = options.chapters ?? (range ? range[1] - range[0] + 1 : 2);
        const start = range ? range[0] : 1;
        return {
          chapters: Array.from({ length: count }, (_, index) => ({
            number: start + index,
            title: `Chapter Title ${start + index}`,
            summary: `Summary of chapter ${start + index}.`,
            goal: `Goal of chapter ${start + index}.`,
            pov: ["Mira Vale"],
            keyEvents: [`Event ${start + index}`],
            reveals: start + index === 2 ? ["The Wall Is Failing"] : [],
          })),
        };
      }
      case "plan_reaction":
        return { interest: 7, reaction: "I would read it.", concerns: ["Slow start?"], wishes: ["More of the harbor"] };
      case "plan_review":
        return { verdict: "approve", score: 8, summary: "A solid plan.", strengths: ["Clear stakes"], changes: [], guidance: ["Keep every chapter ending on a turn."] };
      case "scene_plan":
        return {
          scenes: Array.from({ length: options.scenes ?? 2 }, (_, index) => ({
            title: `Scene ${index + 1} Title`,
            goal: `Goal of scene ${index + 1}.`,
            beats: ["Arrival", "Conflict", "Turn"],
            pov: "Mira Vale",
            location: "Glass Harbor",
            characters: ["Mira Vale", "Orrin Hale"],
            summary: `Outcome of scene ${index + 1}.`,
          })),
        };
      case "scene_summary":
        return { summary: "Mira confronts Orrin at the harbor." };
      case "author_choices":
        return {
          questions: [{
            question: "Does Mira trust Orrin at the end of the chapter?",
            context: "The next turn of the story depends on it.",
            options: [
              { label: "She does not trust him", kind: "recommended", rationale: "It keeps the tension." },
              { label: "She trusts him for now", kind: "valid", rationale: "It sets up a betrayal." },
              { label: "She trusts him and tells him everything", kind: "bold", rationale: "It breaks the scheme: the antagonist becomes an ally." },
            ],
          }],
        };
      case "chapter_summary":
        return { summary: `Summary of imported chapter ${/chapter (\d+)/i.exec(user)?.[1] ?? "?"}.` };
      case "plan_reader":
      case "reader_evaluation":
        return { generalImpression: "Engaging.", strengths: ["Atmosphere"], weaknesses: ["Pacing"], mostEffectiveMoment: "The confrontation.", mainProblem: "The middle drags.", prioritySuggestion: "Tighten the middle.", score: 7 };
      case "reader_evaluation_summary":
        return { consensus: ["Strong atmosphere"], disagreements: [], recurringStrengths: ["Voice"], recurringProblems: ["The middle drags"], prioritySuggestions: ["Tighten the middle"], isolatedObservations: [], revisionPriorities: ["Tighten the middle"], overallScore: 7 };
      case "chapter_findings": {
        const quote = firstQuote(user);
        return { summary: "One issue.", findings: quote ? [{ sceneNumber: 1, category: "pacing", severity: "major", evidence: quote, problem: "The opening is slow.", remediation: "Start in motion." }] : [] };
      }
      case "director_review": {
        const round = Number(/review round (\d+)/.exec(user)?.[1] ?? "1");
        const verdict = options.reviewVerdict?.(round) ?? (round === 1 ? "revise" : "approve");
        const ids = [...user.matchAll(/\[([A-Z]\d+-\d+)\]/g)].map((match) => match[1]);
        return {
          verdict,
          score: verdict === "approve" ? 8 : 6,
          summary: verdict === "approve" ? "The chapter works." : "Tighten the opening.",
          strengths: ["Voice"],
          decisions: ids.map((id, index) => ({ findingId: id, action: verdict === "revise" && index === 0 ? "accept" : "reject", rationale: "Because.", remediation: "Open with Mira already running.", sceneNumber: 1 })),
          extraFixes: [],
          guidance: ["Keep Orrin calm on the surface."],
        };
      }
      case "chapter_consolidation":
        return { summary: "Mira confronts Orrin.", recap: "- Scene 1: arrival.\n- Scene 2: confrontation.", stateChanges: { open_loops_add: ["the wall"] }, storySoFar: "Mira has started to uncover the lie." };
      case "revision_impact":
        return { summary: "Only the first scene changes.", targets: [{ chapterNumber: 1, sceneNumber: 1, instruction: "Apply the author's revision." }] };
      case "book_corrections":
        return options.bookCorrections?.(calls.filter((entry) => entry.json?.name === "book_corrections").length, user) ?? { summary: "The ending needs its setup.", corrections: [{ chapterNumber: 1, change: "Plant the setup of the ending in the first scene.", reason: "The ending pays off a promise the book never made.", cites: [1] }] };
      case "team_triage":
      case "wildcard_triage": {
        const ids = [...new Set([...user.matchAll(/\[(idea-[0-9a-f]{16})\]/g)].map((match) => match[1]))];
        if (options.wildcardTriage) return options.wildcardTriage(ids, user);
        return {
          decisions: ids.map((id, index) => (index === 0
            ? { id, verdict: "adopted", reason: "It lifts the chapter where it sags." }
            : index === 1
              ? { id, verdict: "adapted", reason: "The core is right, the form too loud.", adaptation: "Keep the idea, in one paragraph only." }
              : { id, verdict: "rejected", reason: "It breaks the tone the author set." })),
          summary: "One idea adopted, one adapted.",
        };
      }
      case "director_opinion":
        return { verdict: "revise", score: 7, summary: "Good, but the middle drags.", answer: user.includes("asks you") ? "Yes, keep it." : undefined, strengths: ["Atmosphere"], concerns: [{ severity: "major", issue: "Pacing", suggestion: "Cut a scene" }], decisions: ["Keep the ending"], nextSteps: ["Tighten chapter 2"], questionsForAuthor: [] };
      // The editorial engine (`editorial/`): a version of each kind, the ideas of a Provocateur (or of the Brainstormer), the defence of a Guardian, the
      // weaving of the Plot weaver, a reading, the votes and the Director. A voice of the team is named in its prompt («You are «Name», a Guardian…»).
      case "editorial_version":
        return options.editorialVersion?.(request) ?? fakeEditorialVersion(request);
      case "editorial_ideas": {
        const voice = /You are «([^»]+)», a (Provocateur|Guardian) of the editorial team/.exec(user);
        if (voice && options.teamVoice) return options.teamVoice(voice[1], voice[2] === "Guardian" ? "guardian" : "provocateur", user, "editorial_ideas");
        return { ideas: [{ title: "The keeper lies", idea: "The lighthouse keeper has kept a second ledger all along.", why: "It turns the middle.", impact: "Chapters 2 and 3." }] };
      }
      case "editorial_guardian": {
        const name = /You are «([^»]+)», a Guardian/.exec(user)?.[1] ?? "A Guardian";
        if (options.teamVoice) return options.teamVoice(name, "guardian", user, "editorial_guardian");
        // A Guardian that answers the Provocateurs contests the first proposal it is given, by its id.
        const answered = /THE PROPOSALS OF THIS ROUND YOU ANSWER[^\n]*\n- \[([^\]]+)\]/.exec(user)?.[1];
        return {
          preserve: [{ title: "The opening image", why: "It sets the tone.", evidence: "Chapter 1" }],
          contest: answered ? [{ title: "Not at the cost of the voice", target: answered, argument: "It would break the voice the book has built.", evidence: "Chapter 1", alternative: "Keep the idea in the keeper's silence." }] : [],
          improvements: [{ title: "A clearer stake", idea: "Say early what the town loses.", why: "The reader needs it." }],
        };
      }
      case "editorial_weave":
        return options.teamVoice?.(/You are «([^»]+)», a Guardian/.exec(user)?.[1] ?? "The Plot Weaver", "guardian", user, "editorial_weave") ?? { connections: [{ title: "The bell", idea: "The bell of chapter 1 rings again at the end.", why: "A payoff for a detail already there.", kind: "callback", from: "chapter 1", to: "the last chapter" }], gaps: [] };
      case "editorial_reading": {
        // A reading with a rubric (a plan, prose): every criterion the tool names, each scored with a reason.
        const criteria = (request.json?.parameters as { properties?: { criteria?: { items?: { properties?: { criterion?: { enum?: unknown } } } } } } | undefined)?.properties?.criteria?.items?.properties?.criterion?.enum;
        return { score: 7.5, reaction: "I wanted to know what the tide would tell.", emotions: ["curiosity"], confusion: [], continue: true, ...(Array.isArray(criteria) ? { criteria: criteria.map((criterion, index) => ({ criterion, score: 6 + (index % 4), why: "As I read it." })) } : {}) };
      }
      // A reader of a Script (the Scripting presets): every criterion of the Script's rubric.
      case "editorial_script_reading":
        return { score: 7.5, reaction: "The scenes promise a cold, tense return.", criteria: ["events", "staging", "coherence", "rhythm", "clarity", "tension", "dialogue_intent", "credibility", "emotional_progression"].map((criterion, index) => ({ criterion, score: 6 + (index % 4), why: "As planned." })), confusion: [], continue: true };
      // The block actions of the Script editor: a block written again (its id kept), and an explanation.
      case "script_block": {
        const id = /THE BLOCK:\n[^\n]*\bid=([A-Za-z0-9_-]+)/.exec(user)?.[1] ?? "b-new";
        return { block: `[event id=${id}] The tide rises over the empty moorings.\n`, rationale: "As the author asked." };
      }
      case "script_block_explanation":
        return { explanation: "The block plants the empty moorings: the reader sees the boats are gone before Mira says it." };
      // «Generate scene scripts» (the Scripting's request): each scene asked (`- [key] scene N: title`), or two new scenes for a chapter that has none.
      case "script_scenes": {
        const asked = [...user.matchAll(/^- \[([^\]]+)\] scene (\d+): ([^\n(]+?)(?: \(|$)/gm)].map((match) => ({ key: match[1], number: Number(match[2]), title: match[3].trim() }));
        const scenes = asked.length ? asked : [{ key: "new-1", number: 1, title: "The return" }, { key: "new-2", number: 2, title: "The council" }];
        return { rationale: "The scenes realise the entry of the Synopsis.", assumptions: [], scenes: scenes.map((scene) => ({ key: scene.key, number: scene.number, title: scene.title, mode: "rewrite", script: fakeScript(scene.title, 1) })) };
      }
      case "editorial_idea_votes": {
        const ids = [...user.matchAll(/\[([^\]]+#\d+)\]/g)].map((match) => match[1]);
        return { votes: ids.map((id) => ({ id, vote: "for", why: "I would read it." })) };
      }
      case "editorial_decision": {
        if (options.editorialDecision) return options.editorialDecision(request);
        const round = Number(/Round (\d+) of/.exec(user)?.[1] ?? "1");
        const ids = [...user.matchAll(/- \[([^\]]+#\d+)\]/g)].map((match) => match[1]);
        const approve = round >= 2 || /final version/.test(request.label + user.slice(-200));
        return { verdict: approve ? "approve" : "revise", score: approve ? 8.5 : 6.5, summary: approve ? "The version holds: approved." : "Promising; sharpen the middle.", decisions: ids.map((id, index) => ({ id, verdict: index === 0 ? "accept" : "defer", reason: index === 0 ? "It strengthens the middle." : "Later." })), instructions: approve ? [] : ["Sharpen the middle."], preserve: ["The opening image"] };
      }
      case "director_version_choice":
        return options.versionChoice?.(request) ?? { choice: "B", rationale: "The second version keeps the voice and fixes the pacing.", strengths: { A: ["The voice"], B: ["The pacing", "The voice"] }, weaknesses: { A: ["A slow middle"], B: [] }, risks: [], evidence: [], decision_applicable: true };
      case "submit_audit_findings":
        return options.auditFindings?.(request) ?? { findings: [], proposals: [] };
      // The universal comparison (`editorial/versions/`): a merge's Director and Ghostwriter, a regeneration, a reader of a blind comparison.
      case "merge_director_instructions":
        return { verdict: "merge", summary: "Keep the strongest of both.", keep_from_a: ["What already works"], keep_from_b: ["What the proposal adds"], instructions: ["Combine the two as asked.", "Keep every locked part as it is."], constraints: [], conflicts: [], rationale: "Together they serve the book better." };
      case "merge_brainstormer_ideas":
        return { ideas: [{ idea: "Let one image carry both versions.", why: "It ties them together." }] };
      case "merge_version":
      case "regenerated_version":
        return { rationale: "As instructed.", kept_from_a: [], kept_from_b: [], version: fakeVersionPart(request) };
      case "merge_validation":
        return { valid: true, problems: [], repair: [], fix_parts: [], rationale: "It follows the instructions and keeps every constraint." };
      // One scene of a chapter (the Writing's request, and the first round of a prose run written scene by scene): its prose and its summary.
      case "ghostwriter_scene":
        return { prose: prose(160, request.label), summary: `Summary of ${/:([^:]+)$/.exec(request.label)?.[1] ?? "the scene"}.` };
      case "version_reader_judgement":
        return { preferred: "2", scores: [], reasons: "The second version reads better.", evidence: [] };
      default:
        return {};
    }
  };
  return {
    calls,
    async complete(request: AiRequest): Promise<AiResponse> {
      calls.push(request);
      if (options.failOn && options.failOn.call === calls.length) throw options.failOn.error;
      if (options.delayMs) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, options.delayMs);
          request.signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(request.signal?.reason ?? new DOMException("Aborted", "AbortError"));
          }, { once: true });
        });
      }
      request.signal?.throwIfAborted();
      const usage = { inputTokens: 100, outputTokens: 50, cachedInputTokens: 0 };
      if (request.json) {
        const json = respond(request);
        return { text: JSON.stringify(json), json, usage, model: "fake-model", provider: "fake", cost: 0.001, currency: "USD" };
      }
      const text = prose(options.words ?? 220, request.label);
      request.onText?.(text.slice(0, Math.floor(text.length / 2)));
      request.onText?.(text);
      return { text, usage, model: "fake-model", provider: "fake", cost: 0.002, currency: "USD" };
    },
  };
}
export * from "./layoutMatrix.js";
export * from "./rootedStoreConformance.js";
