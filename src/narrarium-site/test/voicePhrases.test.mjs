import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import voiceEn, { voicePhrasesEn } from "../src/i18n/locales/voice.en.ts";
import voiceIt, { voicePhrasesIt } from "../src/i18n/locales/voice.it.ts";
import entryEn from "../src/i18n/locales/en.ts";
import entryIt from "../src/i18n/locales/it.ts";

const GROUPS = ["wait", "still", "tool", "decide", "ack"];
const TONES = new Set(["warm", "dry", "cheeky"]);
const MIN_PER_GROUP = 6;
const MIN_TOTAL = 26;
const MAX_LENGTH = 90;
const MIN_LENGTH = 6;
const BLOCKLIST = [/\bidiot/i, /\bstupid/i, /\bdumb\b/i, /\bshit/i, /\bfuck/i, /\bdamn\b/i, /\bscem[oia]\b/i, /\bstupid[oia]\b/i, /\bcretin/i, /\bcazz/i, /\bmerd/i, /\bporc/i];
const MARKUP = /[<>*_`#\[\]{}|\\]|https?:|&\w+;/;

const leaves = (tree, prefix = "") => Object.entries(tree).flatMap(([key, child]) => (child && typeof child === "object" ? leaves(child, `${prefix}${key}.`) : [[`${prefix}${key}`, child]]));
const placeholders = (text) => [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((match) => match[1]).sort();
const all = (phrases) => GROUPS.flatMap((group) => phrases[group].map((phrase) => ({ group, ...phrase })));

test("the phrases have the same groups, ids and tones in English and in Italian", () => {
  assert.deepEqual(Object.keys(voicePhrasesEn).sort(), [...GROUPS].sort());
  assert.deepEqual(Object.keys(voicePhrasesIt).sort(), [...GROUPS].sort());
  for (const group of GROUPS) {
    assert.deepEqual(voicePhrasesEn[group].map((p) => p.id), voicePhrasesIt[group].map((p) => p.id), group);
    assert.deepEqual(voicePhrasesEn[group].map((p) => p.tone), voicePhrasesIt[group].map((p) => p.tone), group);
  }
});

test("each group has enough phrases for the picker to vary, and the totals reach the target", () => {
  for (const [language, phrases] of [["en", voicePhrasesEn], ["it", voicePhrasesIt]]) {
    for (const group of GROUPS) assert.ok(phrases[group].length >= MIN_PER_GROUP, `${language}/${group}: ${phrases[group].length} phrases`);
    assert.ok(all(phrases).length >= MIN_TOTAL, `${language}: ${all(phrases).length} phrases`);
  }
});

test("every phrase is short, plain speech, with a known tone and no placeholder", () => {
  for (const [language, phrases] of [["en", voicePhrasesEn], ["it", voicePhrasesIt]]) {
    for (const phrase of all(phrases)) {
      const where = `${language}/${phrase.id}`;
      assert.ok(TONES.has(phrase.tone), `${where}: tone`);
      assert.ok(typeof phrase.text === "string" && phrase.text.trim() === phrase.text, `${where}: text is trimmed`);
      assert.ok(phrase.text.length >= MIN_LENGTH && phrase.text.length <= MAX_LENGTH, `${where}: ${phrase.text.length} characters`);
      assert.ok(!MARKUP.test(phrase.text), `${where}: no markup, link or placeholder`);
      assert.ok(!/\p{Extended_Pictographic}/u.test(phrase.text), `${where}: no emoji`);
      assert.ok(/[.!?]$/.test(phrase.text), `${where}: ends like a sentence, so the voice closes it`);
      for (const word of BLOCKLIST) assert.ok(!word.test(phrase.text), `${where}: offensive word ${word}`);
    }
  }
});

test("no id and no phrase is repeated, within a language or across groups", () => {
  for (const [language, phrases] of [["en", voicePhrasesEn], ["it", voicePhrasesIt]]) {
    const list = all(phrases);
    const ids = list.map((p) => p.id);
    assert.equal(new Set(ids).size, ids.length, `${language}: ids`);
    for (const phrase of list) assert.ok(phrase.id.startsWith(phrase.group[0]) && /^[a-z]\d+$/.test(phrase.id), `${language}/${phrase.id}: id is the group's letter and a number`);
    const texts = list.map((p) => p.text.toLowerCase());
    assert.equal(new Set(texts).size, texts.length, `${language}: texts`);
  }
});

test("the Italian phrases are Italian, not the English ones", () => {
  for (const group of GROUPS) {
    voicePhrasesIt[group].forEach((phrase, index) => {
      const english = voicePhrasesEn[group][index];
      assert.notEqual(phrase.text.toLowerCase(), english.text.toLowerCase(), phrase.id);
      assert.ok(!/\b(the|you|your|and|with|is|are|my|it's)\b/i.test(phrase.text), `${phrase.id}: English words in "${phrase.text}"`);
    });
  }
});

test("the panel texts exist in both languages, none empty, with the same placeholders", () => {
  const english = new Map(leaves(voiceEn));
  const italian = new Map(leaves(voiceIt));
  assert.deepEqual([...english.keys()].sort(), [...italian.keys()].sort());
  assert.ok(english.size >= 80, `${english.size} texts`);
  for (const [key, text] of english) {
    assert.ok(typeof text === "string" && text.trim(), `en ${key}`);
    assert.ok(typeof italian.get(key) === "string" && italian.get(key).trim(), `it ${key}`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(text), `${key}: placeholders`);
    assert.ok(!/[<>]|\*\*/.test(text) && !/[<>]|\*\*/.test(italian.get(key)), `${key}: no markup`);
  }
});

test("the Italian panel texts are not copies of the English, apart from the words that are the same in both", () => {
  const english = new Map(leaves(voiceEn));
  const SAME = new Set(["voice.settings.speedValue", "voice.settings.emoji", "voice.settings.browserVoice"]);
  for (const [key, text] of leaves(voiceIt)) {
    if (SAME.has(key)) continue;
    assert.notEqual(text, english.get(key), key);
  }
});

test("the narration notices the segmenter and the narration module use are all there", () => {
  for (const tree of [voiceEn, voiceIt]) {
    for (const key of ["codeOmitted", "tableOmitted", "link", "image", "detailsOnScreen", "toolRunning", "audioSkipped", "fallbackBrowser", "optionsIntro"]) {
      assert.ok(tree.voice.narration[key], key);
    }
    for (const key of ["idle", "listening", "transcribing", "waiting", "streaming", "speaking", "paused", "interrupted", "notHeard", "ended", "error"]) assert.ok(tree.voice.status[key], key);
  }
});

test("the voice texts are not in the entry, and their module registers them for the panel only", async () => {
  assert.equal(entryEn.voice, undefined);
  assert.equal(entryIt.voice, undefined);
  const module = await readFile(new URL("../src/i18n/voice.ts", import.meta.url), "utf8");
  assert.match(module, /registerTranslations\(voiceEn, voiceIt\)/);
});
