import assert from "node:assert/strict";
import test from "node:test";
import en from "../src/i18n/locales/authorChoices.en.ts";
import it from "../src/i18n/locales/authorChoices.it.ts";
import autopilotEn from "../src/i18n/locales/autopilot.en.ts";
import autopilotIt from "../src/i18n/locales/autopilot.it.ts";
import eagerEn from "../src/i18n/locales/en.ts";

function leaves(tree, prefix = "") {
  return Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));
}

const placeholders = (text) => [...String(text).matchAll(/\{\{\s*([\w]+)/g)].map((match) => match[1]).sort();

test("the director's choices speak both languages, with the same keys and the same placeholders", () => {
  const english = new Map(leaves(en));
  const italian = new Map(leaves(it));
  assert.deepEqual([...italian.keys()].sort(), [...english.keys()].sort());
  for (const [key, value] of english) {
    assert.equal(typeof value, "string", key);
    assert.ok(value.trim(), `${key} is not empty`);
    assert.deepEqual(placeholders(italian.get(key)), placeholders(value), `${key}: placeholders`);
  }
});

test("the Italian is written in Italian", () => {
  const italian = new Map(leaves(it));
  assert.deepEqual(leaves(en).filter(([key, value]) => italian.get(key) === value).map(([key]) => key), []);
});

test("every stage, mode and kind the engine knows has a text, and the planning mode has its own wording", () => {
  const keys = new Set(leaves(en).map(([key]) => key));
  for (const stage of ["planning", "scripting", "writing"]) {
    assert.ok(keys.has(`autopilot.authorChoices.setting.stages.${stage}`), stage);
    assert.ok(keys.has(`autopilot.authorChoices.setting.stageHint.${stage}`), stage);
    assert.ok(keys.has(`autopilot.authorChoices.panel.stage.${stage}`), stage);
  }
  for (const mode of ["off", "loop", "chapterPlanning", "chapterScripting", "chapterWriting"]) {
    assert.ok(keys.has(`autopilot.authorChoices.setting.modes.${mode}`), mode);
    assert.ok(keys.has(`autopilot.authorChoices.setting.help.${mode}`), mode);
  }
  for (const kind of ["recommended", "valid", "bold"]) assert.ok(keys.has(`autopilot.authorChoices.panel.kind.${kind}`), kind);
  for (const kind of ["recommended", "valid", "bold", "free"]) assert.ok(keys.has(`autopilot.authorChoices.history.kind.${kind}`), kind);
  for (const trigger of ["loop", "chapter"]) assert.ok(keys.has(`autopilot.authorChoices.panel.trigger.${trigger}`), trigger);
});

test("the texts that the dock and the insights show without loading the panel are in the autopilot catalogue, in both languages", () => {
  assert.ok(leaves(autopilotEn).some(([key]) => key === "autopilot.authorChoicesDock"));
  assert.ok(leaves(autopilotIt).some(([key]) => key === "autopilot.authorChoicesDock"));
  assert.equal(leaves(autopilotEn).some(([key]) => key === "autopilot.task.author-choices"), false, "the ask is an ordinary editorial step: no task kind of its own");
});

test("the app entry does not carry the texts of the choices: they travel with the settings and the panel", () => {
  assert.equal(leaves(eagerEn).some(([key]) => key.startsWith("autopilot.authorChoices.")), false);
});
