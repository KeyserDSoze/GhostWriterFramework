import { AiReplyRejectedError } from "../../ai/types.js";
import type { BookStore } from "../../book/store.js";
import { parseMarkdown } from "../../markdown/frontmatter.js";
import { SCRIPT_LEGEND, scriptForReaders, splitScriptFile } from "narrarium/script";
import {
  canonicalScriptBody,
  loadScriptCandidate,
  lostLockedBlocks,
  sceneScriptTarget,
  scriptBodyProblems,
  scriptCandidateHash,
  supersedeScriptCandidateChanges,
  writeScriptCandidate,
  type ScriptCandidateSource,
} from "../../script/candidates.js";
import { SCRIPT_READING_CRITERIA, type ScriptReadingCriterion } from "../../script/editorial.js";
import { VersionOperationError, provenanceRecord, versionTextFingerprint, type LoadedVersion, type VersionCriterion, type VersionLevelAdapter, type VersionPart, type VersionUnit } from "./version-model.js";

/**
 * The Scripting level of the universal comparison: the Scripts of a chapter (or of some of its scenes), `scripts/<chapter>/<slot>.md`, and the Scripting's
 * proposals (`editorial/candidates/script/<id>/`, the Scripting's own model). A merged or regenerated version is a VALID Script for each scene — read by
 * the one lossless parser, with no error, structured, never prose (`scriptBodyProblems`) — that keeps every block the author locked (`locked=true`): a reply
 * that is not is asked again, and a version that loses a locked block is invalid whatever the Director says. A simulated reader reads a Script without
 * what the scene may not know (`scriptForReaders`).
 */

const SCRIPT_FILE = /^(\d{3}(?:-[^/]*)?)\.md$/;

function scriptingUnit(unit: VersionUnit): Extract<VersionUnit, { level: "scripting" }> {
  if (unit.level !== "scripting") throw new VersionOperationError("invalid", `The Scripting cannot read a unit of the ${unit.level}.`);
  return unit;
}

function partText(title: string, slot: string, body: string): string {
  return `### ${title.trim() || slot} (${slot})\n${body.trimEnd()}`;
}

async function currentScripts(store: BookStore, chapter: string, only?: readonly string[]): Promise<VersionPart[]> {
  const folder = `scripts/${chapter}/`;
  const paths = (await store.list()).map((entry) => entry.path).filter((path) => path.startsWith(folder) && SCRIPT_FILE.test(path.slice(folder.length)));
  const parts: VersionPart[] = [];
  for (const path of paths.sort()) {
    const slot = SCRIPT_FILE.exec(path.slice(folder.length))![1];
    if (only?.length && !only.includes(slot)) continue;
    const file = await store.read(path);
    if (!file) continue;
    const frontmatter = parseMarkdown(file.content).frontmatter;
    const body = canonicalScriptBody(splitScriptFile(file.content).body);
    const title = typeof frontmatter.title === "string" ? frontmatter.title : "";
    parts.push({ key: slot, title, number: Number(slot.slice(0, 3)), ...(typeof frontmatter.scene_uid === "string" ? { uid: frontmatter.scene_uid } : {}), text: body, data: { script: body, path, hash: file.hash } });
  }
  return parts;
}

/** The first line of each block the author locked in some Scripts (what a merged version must keep). */
function lockedOf(parts: readonly VersionPart[]): string[] {
  return parts.flatMap((part) => lostLockedBlocks(String(part.data?.script ?? part.text), "").map((line) => `${part.key}: ${line}`));
}

/** What each criterion of the Scripting's rubric (`SCRIPT_READING_CRITERIA`, B14) asks a reader of a Script. */
const CRITERION_WORDS: Record<ScriptReadingCriterion, { label: string; question: string }> = {
  events: { label: "Events", question: "Are the events of the scene interesting, and do they develop?" },
  staging: { label: "Staging", question: "Can you see who does what, where, and how?" },
  coherence: { label: "Coherence", question: "Do the events and the motivations hold together?" },
  rhythm: { label: "Designed rhythm", question: "Does the planned rhythm fit what happens?" },
  clarity: { label: "Clarity", question: "Is it clear what happens and why?" },
  tension: { label: "Tension", question: "Does the scene build tension?" },
  dialogue_intent: { label: "Dialogue as intention", question: "Do the dialogues say what each wants and what passes between them?" },
  credibility: { label: "Credibility", question: "Is it believable for these people in this world?" },
  emotional_progression: { label: "Emotional progression", question: "Does the scene move the people, and you, somewhere?" },
};

/** The rubric of a Script (the Scripting's criteria): the direction, never the polish of a prose it does not have yet. */
const SCRIPT_RUBRIC: VersionCriterion[] = SCRIPT_READING_CRITERIA.map((key) => ({ key, ...CRITERION_WORDS[key] }));

/** The Scripting (see the module). */
export const scriptingVersionLevel: VersionLevelAdapter = {
  level: "scripting",
  describe(unit) {
    const scripting = scriptingUnit(unit);
    return scripting.scenes?.length ? `the Script${scripting.scenes.length === 1 ? "" : "s"} of the scene${scripting.scenes.length === 1 ? "" : "s"} ${scripting.scenes.join(", ")} of the chapter ${scripting.chapter}` : `the Scripts of the scenes of the chapter ${scripting.chapter}`;
  },
  rules() {
    return [
      "A version is the SCRIPT of each scene: its structured direction, not its prose — the events in order, actions, reactions, the dialogue as intentions (exact lines only where the author fixed them), the point of view and the setting, what is learned and what is kept hidden, the obligations (must / must not / may), the state at the start and at the end.",
      "Write it in the Narrarium Script format: one construct per line, blocks that close, valid attributes. Keep every block marked locked=true exactly as it is, and the ids of the blocks (id=…). Never prose.",
      SCRIPT_LEGEND,
    ].join("\n\n");
  },
  rubric() {
    return SCRIPT_RUBRIC;
  },
  async load(store, unit, ref) {
    const scripting = scriptingUnit(unit);
    if (ref.kind === "current") {
      const parts = await currentScripts(store, scripting.chapter, scripting.scenes);
      if (!parts.length) throw new VersionOperationError("not_found", `The chapter ${scripting.chapter} has no Script${scripting.scenes?.length ? ` for ${scripting.scenes.join(", ")}` : ""}.`);
      return { ref, label: "the current Scripts (in the book now)", parts, text: parts.map((part) => partText(part.title, part.key, part.text)).join("\n\n"), fingerprint: versionTextFingerprint(JSON.stringify(parts.map((part) => [part.key, part.text]))), locked: lockedOf(parts) };
    }
    if (ref.kind === "run") throw new VersionOperationError("unsupported", "The versions of a run's Scripts are compared through its proposal.");
    const loaded = await loadScriptCandidate((path) => store.read(path), ref.id);
    if (!loaded) throw new VersionOperationError("not_found", `There is no readable proposal ${ref.id} of the Scripts.`);
    const candidate = loaded.candidate;
    if (candidate.chapter.slug !== scripting.chapter) throw new VersionOperationError("invalid", `The proposal ${ref.id} is about the chapter ${candidate.chapter.slug}, not ${scripting.chapter}.`);
    if (candidate.status === "generating" || candidate.status === "failed" || candidate.scenes.length !== candidate.slots.length) throw new VersionOperationError("invalid", `The proposal ${ref.id} is not complete: it cannot be merged.`);
    const scenes = candidate.scenes.filter((scene) => !scripting.scenes?.length || scripting.scenes.includes(scene.slot));
    if (!scenes.length) throw new VersionOperationError("not_found", `The proposal ${ref.id} has none of the scenes ${scripting.scenes?.join(", ")}.`);
    const parts: VersionPart[] = scenes.map((scene) => ({ key: scene.slot, title: scene.title, number: scene.number, ...(scene.sceneUid ? { uid: scene.sceneUid } : {}), text: canonicalScriptBody(scene.body), data: { script: canonicalScriptBody(scene.body) } }));
    return { ref, label: `a proposal (${candidate.origin})`, parts, text: parts.map((part) => partText(part.title, part.key, part.text)).join("\n\n"), fingerprint: scriptCandidateHash(candidate), path: candidate.path, ...(candidate.hash ? { hash: candidate.hash } : {}), origin: candidate.origin, locked: lockedOf(parts), source: candidate };
  },
  async base(store, unit) {
    const scripting = scriptingUnit(unit);
    const folder = `scripts/${scripting.chapter}/`;
    const hashes: Record<string, string | null> = {};
    for (const entry of await store.list()) {
      const name = entry.path.startsWith(folder) ? entry.path.slice(folder.length) : "";
      const match = SCRIPT_FILE.exec(name);
      if (match && (!scripting.scenes?.length || scripting.scenes.includes(match[1]))) hashes[entry.path] = entry.hash;
    }
    for (const slot of scripting.scenes ?? []) if (!(sceneScriptTarget(scripting.chapter, slot) in hashes)) hashes[sceneScriptTarget(scripting.chapter, slot)] = null;
    let current: LoadedVersion | null = null;
    try {
      current = await this.load(store, unit, { kind: "current" });
    } catch {
      current = null;
    }
    return { hashes, current };
  },
  mergeParts(a, b) {
    const byKey = new Map<string, { key: string; title: string; number?: number; uid?: string; a?: VersionPart; b?: VersionPart }>();
    for (const part of b.parts) byKey.set(part.key, { key: part.key, title: part.title, ...(part.number ? { number: part.number } : {}), ...(part.uid ? { uid: part.uid } : {}), b: part });
    for (const part of a.parts) {
      const entry = byKey.get(part.key);
      if (entry) {
        entry.a = part;
        if (!entry.title) entry.title = part.title;
      } else if (a.ref.kind !== "current") byKey.set(part.key, { key: part.key, title: part.title, ...(part.number ? { number: part.number } : {}), ...(part.uid ? { uid: part.uid } : {}), a: part });
    }
    return [...byKey.values()].sort((left, right) => (left.number ?? 0) - (right.number ?? 0) || left.key.localeCompare(right.key));
  },
  partSchema() {
    return { type: "object", properties: { script: { type: "string", description: "The whole Script of the scene in the Narrarium Script format (blocks, elements, directives): its direction, never prose." } }, required: ["script"] };
  },
  readPart(value) {
    const script = canonicalScriptBody(value && typeof value === "object" && typeof (value as Record<string, unknown>).script === "string" ? (value as { script: string }).script : "");
    const problems = scriptBodyProblems(script);
    if (problems.length) throw new AiReplyRejectedError(`The Script was rejected: ${problems.join("; ")}.`);
    return { script };
  },
  render(version) {
    return version.parts.map((part) => partText(part.title, part.key, String(part.value.script ?? ""))).join("\n\n");
  },
  async check(_store, _unit, version, context) {
    const problems: string[] = [];
    const current = new Map((context.base.current?.parts ?? []).map((part) => [part.key, String(part.data?.script ?? part.text)]));
    for (const part of version.parts) {
      const body = String(part.value.script ?? "");
      problems.push(...scriptBodyProblems(body).map((problem) => `${part.key}: ${problem}`));
      // A block the author locked in the Script the book has now stays, word for word.
      const before = current.get(part.key);
      if (before) problems.push(...lostLockedBlocks(before, body).map((line) => `${part.key}: the locked block «${line}» is lost or changed`));
    }
    return problems;
  },
  async locks(_store, _unit, version, context) {
    if (version.ref.kind === "current") return [];
    const current = new Map((context.base.current?.parts ?? []).map((part) => [part.key, String(part.data?.script ?? part.text)]));
    return version.parts.flatMap((part) => {
      const before = current.get(part.key);
      return before ? lostLockedBlocks(before, String(part.data?.script ?? part.text)).map((line) => `${part.key}: the locked block «${line}» is lost or changed`) : [];
    });
  },
  async write(store, unit, version, input) {
    const scripting = scriptingUnit(unit);
    const chapterFile = await store.read(`chapters/${scripting.chapter}/chapter.md`);
    const chapter = chapterFile ? parseMarkdown(chapterFile.content).frontmatter : {};
    const written = await writeScriptCandidate({
      read: (path) => store.read(path),
      chapter: { slug: scripting.chapter, ...(typeof chapter.uid === "string" ? { uid: chapter.uid } : {}), ...(typeof chapter.number === "number" ? { number: chapter.number } : {}), ...(typeof chapter.title === "string" ? { title: chapter.title } : {}) },
      scenes: version.parts.map((part) => ({
        slug: part.key,
        number: part.number ?? Number(part.key.slice(0, 3)),
        title: part.title,
        body: String(part.value.script ?? ""),
        ...(part.uid ? { sceneUid: part.uid } : {}),
        // Made on the Scripts as they were when the operation began: a change since makes the proposal stale.
        base: input.base.hashes[sceneScriptTarget(scripting.chapter, part.key)] ?? null,
      })),
      origin: input.provenance.origin === "merge" ? "merge" : "ghostwriter",
      ...(input.provenance.prompt ? { prompt: input.provenance.prompt } : {}),
      sources: input.provenance.parents.map((parent): ScriptCandidateSource => (parent.ref.kind === "candidate" ? { kind: "candidate", id: parent.ref.id, hash: parent.fingerprint } : { kind: "script", hash: parent.fingerprint })),
      parents: input.provenance.parents.flatMap((parent) => (parent.ref.kind === "candidate" ? [parent.ref.id] : [])),
      status: "proposed",
      note: version.note,
      extra: { version_op: provenanceRecord(input.provenance) },
      now: input.now,
    });
    return { id: written.id, path: written.candidate.path, changes: written.changes };
  },
  async supersede(store, _unit, candidateId, next, now) {
    const loaded = await loadScriptCandidate((path) => store.read(path), candidateId);
    if (!loaded || loaded.candidate.status === "applied" || loaded.candidate.status === "superseded") return [];
    return supersedeScriptCandidateChanges(loaded.candidate, "author", now, next);
  },
  readerText(version, _unit, context) {
    return version.parts.map((part) => partText(part.title, part.key, scriptForReaders(String(part.data?.script ?? part.text), context.chapterNumber !== undefined ? { chapterNumber: context.chapterNumber } : {}))).join("\n\n");
  },
};
