import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import {
  ARC_STAGE_KINDS,
  CAUSAL_LINK_KINDS,
  EMOTIONAL_CURVE_AXES,
  KNOWLEDGE_STATES,
  NARRATIVE_ARC_KINDS,
  NARRATIVE_DESIGN_STATUSES,
  NARRATIVE_PROSE_STATUSES,
  NARRATIVE_THREAD_KINDS,
  NARRATIVE_THREAD_PRIORITIES,
  NARRATIVE_THREAD_STATUSES,
  THREAD_POINT_ROLES,
} from "narrarium-engine";
import en from "../src/i18n/locales/en.ts";
import it from "../src/i18n/locales/it.ts";
import networkEn from "../src/i18n/locales/network.en.ts";
import networkIt from "../src/i18n/locales/network.it.ts";

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}

const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();
const SITE = new URL("../", import.meta.url);
const source = (path) => readFileSync(new URL(path, SITE), "utf8");
const english = new Map(leaves(networkEn));
const italian = new Map(leaves(networkIt));
// A key with a plural is written once for each form: the code asks for the key without it.
const asked = (key) => english.has(key) || english.has(`${key}_one`) || english.has(`${key}_other`);
const branch = (path) => path.split(".").reduce((node, part) => (node && typeof node === "object" ? node[part] : undefined), networkEn);

const COMPONENTS = readdirSync(new URL("src/components/network/", SITE)).filter((file) => file.endsWith(".tsx")).map((file) => `src/components/network/${file}`);
const MODULES = readdirSync(new URL("src/network/", SITE)).filter((file) => file.endsWith(".ts")).map((file) => `src/network/${file}`);
// The same word in both languages, said on purpose.
const SAME_WORD = new Set(["network.nodeKinds.saga"]);
// A text made only of its placeholders and punctuation has no word to translate.
const wordless = (text) => !/\p{L}/u.test(String(text).replace(/\{\{\s*\w+\s*\}\}/g, ""));

test("the network speaks both languages, with the same keys and the same placeholders, and no text is empty", () => {
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.equal(typeof value, "string", key);
    assert.ok(value.trim(), `${key} is not empty`);
    assert.ok(String(italian.get(key)).trim(), `${key} is not empty in Italian`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
});

test("the Italian is written in Italian, not copied from English", () => {
  const copied = [...english].filter(([key, value]) => italian.get(key) === value && !SAME_WORD.has(key) && !wordless(value)).map(([key]) => key);
  assert.deepEqual(copied, []);
});

test("every count has both plural forms in both languages", () => {
  for (const [name, tree] of Object.entries({ en: networkEn, it: networkIt })) {
    const keys = leaves(tree).map(([key]) => key);
    for (const key of keys.filter((entry) => entry.endsWith("_one"))) assert.ok(keys.includes(key.replace(/_one$/, "_other")), `${name}: ${key}`);
    for (const key of keys.filter((entry) => entry.endsWith("_other"))) assert.ok(keys.includes(key.replace(/_other$/, "_one")), `${name}: ${key}`);
  }
});

test("the texts travel with the network, not with the shell, and every component imports them", () => {
  for (const tree of [en, it]) assert.equal("network" in tree, false);
  assert.match(source("src/i18n/network.ts"), /registerTranslations\(networkEn, networkIt\)/);
  assert.ok(COMPONENTS.length >= 3, "the components of the network exist");
  for (const file of COMPONENTS) assert.match(source(file), /import "@\/i18n\/network";/, file);
});

test("every network key the code asks for exists, and every family composed from a value exists", () => {
  for (const file of [...COMPONENTS, ...MODULES]) {
    const text = source(file);
    for (const match of text.matchAll(/["'](network\.[A-Za-z0-9._-]+)["']/g)) assert.ok(asked(match[1]) || branch(match[1]), `${file}: ${match[1]}`);
    for (const match of text.matchAll(/`(network\.[A-Za-z0-9._-]+)\.\$\{/g)) {
      const family = branch(match[1]);
      assert.ok(family && typeof family === "object", `${file}: ${match[1]}`);
    }
  }
});

test("every role, status, kind, priority, state and axis of the engine has its words", () => {
  const families = {
    "network.roles": THREAD_POINT_ROLES,
    "network.stageKinds": ARC_STAGE_KINDS,
    "network.designStatus": NARRATIVE_DESIGN_STATUSES,
    "network.proseStatus": NARRATIVE_PROSE_STATUSES,
    "network.threadKinds": NARRATIVE_THREAD_KINDS,
    "network.arcKinds": NARRATIVE_ARC_KINDS,
    "network.priorities": NARRATIVE_THREAD_PRIORITIES,
    "network.threadStatuses": NARRATIVE_THREAD_STATUSES,
    "network.knowledgeStates": KNOWLEDGE_STATES,
    "network.causalKinds": CAUSAL_LINK_KINDS,
    "network.curve.axes": EMOTIONAL_CURVE_AXES,
  };
  for (const [family, values] of Object.entries(families)) for (const value of values) assert.ok(english.has(`${family}.${value}`), `${family}.${value}`);
  const nodeKinds = ["book", "saga", "chapter", "scene", "thread", "arc", "character", "location", "faction", "item", "secret", "timeline-event", "knowledge", "contract", "decision", "glossary", "voice", "other"];
  for (const kind of nodeKinds) assert.ok(english.has(`network.nodeKinds.${kind}`), kind);
  const edgeKinds = [
    "setup", "foreshadowing", "clue", "red_herring", "callback", "payoff", "reveal", "consequence", "cause", "motivation", "dependency", "contrast", "parallel", "theme",
    "emotional", "promise", "subplot", "relationship", "cross_book", "knowledge", "contract", "arc_stage", "enables", "prevents", "requires",
  ];
  for (const kind of edgeKinds) assert.ok(english.has(`network.edgeKinds.${kind}`), kind);
  for (const severity of ["error", "warning", "info"]) assert.ok(english.has(`network.severities.${severity}`), severity);
  for (const kind of ["thread", "point", "arc", "contract", "knowledge", "causal", "glossary", "voice"]) assert.ok(english.has(`network.impact.kinds.${kind}`), kind);
  for (const severity of ["blocking", "warning", "info"]) assert.ok(english.has(`network.impact.severities.${severity}`), severity);
  for (const tab of ["matrix", "graph", "timelines", "issues", "curve", "impact"]) assert.ok(english.has(`network.tabs.${tab}`), tab);
});

test("the curve says it is indicative, in both languages", () => {
  assert.match(english.get("network.curve.indicative"), /indicative/i);
  assert.match(english.get("network.curve.indicative"), /never a measurement/);
  assert.match(italian.get("network.curve.indicative"), /indicativi/i);
  assert.match(italian.get("network.curve.indicative"), /mai una misura/);
});
